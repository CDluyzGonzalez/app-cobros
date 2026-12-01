import { Router, Request, Response } from 'express';
import webpush from 'web-push';
import rateLimit from 'express-rate-limit';
import { db } from '../config/firebase.js';
import {
  AuthenticatedRequest,
  requireAdmin,
  requireAuth,
  requireCronOrAdmin,
} from '../middleware/auth.js';
import { DatabaseService } from '../services/database.js';
import { getColombiaTimeParts, getTodayColombiaIso, safeGetDaysDifference } from '../utils/dates.js';
import { parseBody, pushSubscribeSchema, pushTestSchema } from '../utils/validation.js';

export const notificationsRouter = Router();

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@platnex.com';
const APP_URL = process.env.APP_URL || 'https://app-cobros-v2.web.app';

if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
} else {
  console.warn('⚠️ VAPID keys no configuradas en variables de entorno.');
}

const testPushLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Límite de notificaciones de prueba alcanzado. Espera unos minutos.' },
});

function isExpiredOrMismatch(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; body?: unknown };
  if (e.statusCode === 410 || e.statusCode === 404) return true;
  const bodyStr = typeof e.body === 'string' ? e.body : JSON.stringify(e.body || '');
  if (e.statusCode === 400 && bodyStr.includes('VapidPkHashMismatch')) return true;
  return false;
}

/**
 * Ejecuta las transiciones automáticas:
 * - ACTIVO -> VENCIDO cuando fecha_proximo_pago < hoy (Colombia)
 * - EN_ESPERA / PAGO_PENDIENTE -> RECORDATORIO_ENVIADO (24h) -> CANCELACION_PENDIENTE (36h)
 * Nunca cancela automáticamente.
 */
async function runAutoStatusTransitions(
  nowMs: number = Date.now()
): Promise<{ movedToOverdue: number; movedToReminder: number; movedToCancelPending: number }> {
  const servicesSnap = await db
    .collection('servicios')
    .where('estado', 'in', ['ACTIVO', 'EN_ESPERA', 'PAGO_PENDIENTE', 'RECORDATORIO_ENVIADO'])
    .get();

  if (servicesSnap.empty) {
    return { movedToOverdue: 0, movedToReminder: 0, movedToCancelPending: 0 };
  }

  const nowIso = new Date(nowMs).toISOString();
  const todayStr = getTodayColombiaIso(new Date(nowMs));
  const operations: Array<{
    ref: FirebaseFirestore.DocumentReference;
    nextStatus: 'VENCIDO' | 'RECORDATORIO_ENVIADO' | 'CANCELACION_PENDIENTE';
    description: string;
  }> = [];

  for (const doc of servicesSnap.docs) {
    const data = doc.data();

    if (data.estado === 'ACTIVO') {
      const diff = safeGetDaysDifference(data.fecha_proximo_pago, todayStr);
      if (diff !== null && diff < 0) {
        operations.push({
          ref: doc.ref,
          nextStatus: 'VENCIDO',
          description: `Transición automática por vencimiento (${data.fecha_proximo_pago})`,
        });
      }
      continue;
    }

    const refTimeStr = data.fecha_cambio_estado || data.updated_at;
    if (!refTimeStr) continue;

    const refMs = Date.parse(refTimeStr);
    if (Number.isNaN(refMs)) continue;

    const elapsedHours = (nowMs - refMs) / (1000 * 60 * 60);

    if (data.estado === 'EN_ESPERA' || data.estado === 'PAGO_PENDIENTE') {
      if (elapsedHours >= 36) {
        operations.push({
          ref: doc.ref,
          nextStatus: 'CANCELACION_PENDIENTE',
          description: 'Transición automática 36h: pendiente de cancelación manual',
        });
      } else if (elapsedHours >= 24) {
        operations.push({
          ref: doc.ref,
          nextStatus: 'RECORDATORIO_ENVIADO',
          description: 'Transición automática 24h: recordatorio enviado',
        });
      }
    } else if (data.estado === 'RECORDATORIO_ENVIADO' && elapsedHours >= 12) {
      operations.push({
        ref: doc.ref,
        nextStatus: 'CANCELACION_PENDIENTE',
        description: 'Transición automática 36h (24h+12h): pendiente de cancelación manual',
      });
    }
  }

  let movedToOverdue = 0;
  let movedToReminder = 0;
  let movedToCancelPending = 0;

  const chunkSize = 200; // 2 escrituras por operación = 400 ops <= límite 500
  for (let i = 0; i < operations.length; i += chunkSize) {
    const chunk = operations.slice(i, i + chunkSize);
    const batch = db.batch();
    for (const op of chunk) {
      batch.update(op.ref, {
        estado: op.nextStatus,
        fecha_cambio_estado: nowIso,
        updated_at: nowIso,
        updated_by: 'Scheduler',
      });
      batch.set(db.collection('historial').doc(), {
        entidad: 'SERVICIOS',
        entidad_id: op.ref.id,
        accion: 'TRANSICION_AUTOMATICA',
        descripcion: op.description,
        usuario: 'Scheduler',
        created_at: nowIso,
      });

      if (op.nextStatus === 'VENCIDO') movedToOverdue++;
      else if (op.nextStatus === 'RECORDATORIO_ENVIADO') movedToReminder++;
      else movedToCancelPending++;
    }
    await batch.commit();
  }

  return { movedToOverdue, movedToReminder, movedToCancelPending };
}

/**
 * GET /api/notifications/vapid-public-key
 */
notificationsRouter.get('/vapid-public-key', (_req: Request, res: Response) => {
  res.json({ publicKey: VAPID_PUBLIC_KEY });
});

/**
 * POST /api/notifications/subscribe
 * Vincula la suscripción Web Push exclusivamente al usuario autenticado.
 */
notificationsRouter.post('/subscribe', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(pushSubscribeSchema, req.body, res);
    if (!body) return;

    const { subscription } = body;
    const docId = Buffer.from(subscription.endpoint).toString('base64url').slice(-60);

    await db
      .collection('push_subscriptions')
      .doc(docId)
      .set(
        {
          endpoint: subscription.endpoint,
          keys: subscription.keys,
          userId: req.user!.id,
          userAgent: req.headers['user-agent'] || 'Desconocido',
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      );

    res.json({ success: true, message: 'Dispositivo suscrito exitosamente a notificaciones remotas.' });
  } catch (error) {
    console.error('Error guardando suscripción:', error);
    res.status(500).json({ success: false, message: 'Error interno al guardar suscripción.' });
  }
});

/**
 * POST /api/notifications/test
 * Envía una prueba únicamente a los dispositivos del usuario autenticado.
 */
notificationsRouter.post('/test', requireAuth, testPushLimiter, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(pushTestSchema, req.body ?? {}, res);
    if (!body) return;

    if (body.delaySeconds && body.delaySeconds > 0) {
      const waitMs = Math.min(body.delaySeconds, 15) * 1000;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    const snap = await db.collection('push_subscriptions').where('userId', '==', req.user!.id).get();
    if (snap.empty) {
      return res.status(400).json({
        success: false,
        message: 'No hay dispositivos suscritos para tu cuenta. Pulsa "Activar Alertas" en tu celular primero.',
      });
    }

    const payload = JSON.stringify({
      title: '🔔 Platnex — Prueba de Alerta',
      body: '¡Notificación remota entregada desde Google Cloud con sonido!',
      icon: '/logo.png',
      badge: '/logo.png',
      data: { url: APP_URL },
    });

    let successCount = 0;
    const promises = snap.docs.map(async (doc) => {
      const sub = doc.data() as webpush.PushSubscription;
      try {
        await webpush.sendNotification(sub, payload);
        successCount++;
      } catch (err) {
        if (isExpiredOrMismatch(err)) {
          await doc.ref.delete();
        } else {
          console.error('Error enviando push a dispositivo:', err);
        }
      }
    });

    await Promise.all(promises);

    res.json({
      success: true,
      message: `Alerta remota enviada exitosamente a ${successCount} dispositivo(s).`,
      successCount,
    });
  } catch (error) {
    console.error('Error en prueba de notificación remota:', error);
    res.status(500).json({ success: false, message: 'Error enviando notificación de prueba.' });
  }
});

/**
 * POST /api/notifications/send-daily
 */
notificationsRouter.post('/send-daily', requireAuth, requireAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const todayStr = getTodayColombiaIso();
    const services = await DatabaseService.getEnrichedServices();

    const cobrosHoy = services.filter((s) => s.fecha_proximo_pago === todayStr && s.estado !== 'CANCELADO');
    const cobrosVencidos = services.filter((s) => {
      if (s.estado === 'CANCELADO') return false;
      const diff = safeGetDaysDifference(s.fecha_proximo_pago, todayStr);
      return diff !== null && diff < 0;
    });
    const totalPendientes = cobrosHoy.length + cobrosVencidos.length;

    const valorTotal = [...cobrosHoy, ...cobrosVencidos].reduce((acc, s) => acc + (s.valor || 0), 0);
    const formattedValor = new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(valorTotal);

    const usersSnap = await db.collection('usuarios').get();
    if (usersSnap.empty) {
      return res.json({ success: true, message: 'No hay usuarios registrados.', totalPendientes, valorTotal });
    }

    const payload = JSON.stringify({
      title: `📋 ${totalPendientes} Cobro${totalPendientes !== 1 ? 's' : ''} Pendiente${totalPendientes !== 1 ? 's' : ''} (${formattedValor})`,
      body: `Tienes ${cobrosHoy.length} cobro(s) de hoy y ${cobrosVencidos.length} vencido(s). Toca para verlos.`,
      icon: '/logo.png',
      badge: '/logo.png',
      data: { url: APP_URL },
    });

    let totalSuccess = 0;

    for (const userDoc of usersSnap.docs) {
      const subsSnap = await db.collection('push_subscriptions').where('userId', '==', userDoc.id).get();
      if (subsSnap.empty) continue;

      const promises = subsSnap.docs.map(async (subDoc) => {
        const sub = subDoc.data() as webpush.PushSubscription;
        try {
          await webpush.sendNotification(sub, payload);
          totalSuccess++;
        } catch (err) {
          if (isExpiredOrMismatch(err)) {
            await subDoc.ref.delete();
          }
        }
      });

      await Promise.all(promises);
    }

    res.json({
      success: true,
      message: `Notificaciones diarias enviadas a ${totalSuccess} dispositivo(s).`,
      totalPendientes,
      valorTotal,
      successCount: totalSuccess,
    });
  } catch (error) {
    console.error('Error enviando notificaciones diarias:', error);
    res.status(500).json({ success: false, message: 'Error enviando notificaciones diarias.' });
  }
});

/**
 * POST /api/notifications/cron-check
 * Ejecutado por Google Cloud Scheduler cada hora (autenticado por x-cron-secret o ADMIN).
 */
notificationsRouter.post('/cron-check', requireCronOrAdmin, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const transitions = await runAutoStatusTransitions();
    const { dateIso: todayKey, hour: currentHour, minute: currentMinute } = getColombiaTimeParts();

    console.log(`[cron-check] Hora Colombia: ${currentHour}:${currentMinute} | Fecha: ${todayKey}`);

    const usersSnap = await db.collection('usuarios').get();
    if (usersSnap.empty) {
      return res.json({ success: true, message: 'No hay usuarios registrados.', skipped: true, transitions });
    }

    const usersToNotify: { id: string; nombre: string }[] = [];

    for (const userDoc of usersSnap.docs) {
      const data = userDoc.data();
      const horaPreferida = data.hora_notificacion || '07:00';
      const [prefHour] = horaPreferida.split(':');

      if (prefHour !== currentHour) continue;

      const logKey = `${todayKey}__${userDoc.id}`;
      const controlDoc = await db.collection('notification_log').doc(logKey).get();
      if (controlDoc.exists && controlDoc.data()?.sent === true) {
        continue;
      }

      usersToNotify.push({ id: userDoc.id, nombre: data.nombre || data.email || userDoc.id });
    }

    if (usersToNotify.length === 0) {
      return res.json({
        success: true,
        message: `No hay usuarios para notificar a las ${currentHour}:${currentMinute}.`,
        skipped: true,
        transitions,
      });
    }

    const services = await DatabaseService.getEnrichedServices();
    const cobrosHoy = services.filter((s) => s.fecha_proximo_pago === todayKey && s.estado !== 'CANCELADO');
    const cobrosVencidos = services.filter((s) => {
      if (s.estado === 'CANCELADO') return false;
      const diff = safeGetDaysDifference(s.fecha_proximo_pago, todayKey);
      return diff !== null && diff < 0;
    });
    const totalPendientes = cobrosHoy.length + cobrosVencidos.length;

    if (totalPendientes === 0) {
      for (const u of usersToNotify) {
        await db.collection('notification_log').doc(`${todayKey}__${u.id}`).set({
          sent: true,
          userId: u.id,
          totalPendientes: 0,
          sentAt: new Date().toISOString(),
        });
      }
      return res.json({
        success: true,
        message: 'Sin cobros pendientes hoy. No se envió notificación.',
        totalPendientes: 0,
        transitions,
      });
    }

    const valorTotal = [...cobrosHoy, ...cobrosVencidos].reduce((acc, s) => acc + (s.valor || 0), 0);
    const formattedValor = new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(valorTotal);

    const payload = JSON.stringify({
      title: `📋 ${totalPendientes} Cobro${totalPendientes !== 1 ? 's' : ''} Pendiente${totalPendientes !== 1 ? 's' : ''} (${formattedValor})`,
      body: `Tienes ${cobrosHoy.length} cobro(s) de hoy y ${cobrosVencidos.length} vencido(s). Toca para verlos.`,
      icon: '/logo.png',
      badge: '/logo.png',
      data: { url: APP_URL },
    });

    let totalSuccess = 0;
    const userResults: string[] = [];

    for (const u of usersToNotify) {
      const subsSnap = await db.collection('push_subscriptions').where('userId', '==', u.id).get();

      if (subsSnap.empty) {
        await db.collection('notification_log').doc(`${todayKey}__${u.id}`).set({
          sent: true,
          userId: u.id,
          totalPendientes,
          noDevices: true,
          sentAt: new Date().toISOString(),
        });
        userResults.push(`${u.nombre}: 0 dispositivos`);
        continue;
      }

      let userSuccess = 0;
      const promises = subsSnap.docs.map(async (subDoc) => {
        const sub = subDoc.data() as webpush.PushSubscription;
        try {
          await webpush.sendNotification(sub, payload);
          userSuccess++;
        } catch (err) {
          if (isExpiredOrMismatch(err)) {
            await subDoc.ref.delete();
          }
        }
      });

      await Promise.all(promises);
      totalSuccess += userSuccess;

      await db.collection('notification_log').doc(`${todayKey}__${u.id}`).set({
        sent: true,
        userId: u.id,
        totalPendientes,
        valorTotal,
        successCount: userSuccess,
        sentAt: new Date().toISOString(),
      });

      userResults.push(`${u.nombre}: ${userSuccess} dispositivo(s)`);
    }

    res.json({
      success: true,
      message: `Alerta diaria enviada: ${userResults.join(' | ')}. ${totalPendientes} cobros pendientes (${formattedValor}).`,
      totalPendientes,
      totalSuccess,
      userResults,
      transitions,
    });
  } catch (error) {
    console.error('[cron-check] Error:', error);
    res.status(500).json({ success: false, message: 'Error ejecutando verificación programada.' });
  }
});
