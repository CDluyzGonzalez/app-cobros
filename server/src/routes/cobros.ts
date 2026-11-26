import { Router, Response } from 'express';
import { db } from '../config/firebase.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { computeDashboardData, DatabaseService } from '../services/database.js';
import { getDaysDifference, getNextFixedMonthDate, getTodayColombiaIso } from '../utils/dates.js';
import { noRenewSchema, parseBody, registerPaymentSchema } from '../utils/validation.js';

export const cobrosRouter = Router();
cobrosRouter.use(requireAuth);

/**
 * GET /api/bootstrap
 * Retorna todas las colecciones necesarias en una sola lectura por colección.
 */
cobrosRouter.get('/bootstrap', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const data = await DatabaseService.getBootstrapData(50);
    res.json(data);
  } catch (error) {
    console.error('Error en /bootstrap:', error);
    res.status(500).json({ success: false, message: 'Error cargando datos de la aplicación.' });
  }
});

/**
 * GET /api/dashboard
 */
cobrosRouter.get('/dashboard', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const [services, platformPayments] = await Promise.all([
      DatabaseService.getEnrichedServices(),
      DatabaseService.getPlatformPayments(),
    ]);

    res.json({
      success: true,
      ...computeDashboardData(services, platformPayments),
    });
  } catch (error) {
    console.error('Error en /dashboard:', error);
    res.status(500).json({ success: false, message: 'Error cargando métricas del dashboard.' });
  }
});

/**
 * GET /api/collections?tab=todos|hoy|por_vencer|vencidos|en_espera|cancelacion
 */
cobrosRouter.get('/collections', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const tab = (req.query.tab as string) || 'todos';
    const services = await DatabaseService.getEnrichedServices();
    const todayStr = getTodayColombiaIso();

    let filtered = services.filter((s) => s.estado !== 'CANCELADO');

    switch (tab) {
      case 'hoy':
        filtered = filtered.filter((s) => s.fecha_proximo_pago === todayStr);
        break;
      case 'por_vencer':
        filtered = filtered.filter((s) => {
          const diff = getDaysDifference(s.fecha_proximo_pago, todayStr);
          return diff >= 1 && diff <= 5;
        });
        break;
      case 'vencidos':
        filtered = filtered.filter((s) => getDaysDifference(s.fecha_proximo_pago, todayStr) < 0);
        break;
      case 'en_espera':
        filtered = filtered.filter((s) => s.estado === 'EN_ESPERA');
        break;
      case 'cancelacion':
        filtered = filtered.filter((s) => s.estado === 'CANCELACION_PENDIENTE');
        break;
      case 'todos':
      default:
        break;
    }

    filtered.sort((a, b) => a.fecha_proximo_pago.localeCompare(b.fecha_proximo_pago));
    res.json({ success: true, count: filtered.length, services: filtered });
  } catch (error) {
    console.error('Error en /collections:', error);
    res.status(500).json({ success: false, message: 'Error obteniendo cobros.' });
  }
});

/**
 * POST /api/services/:id/pay
 * Registra el pago de forma atómica preservando el Día Ancla Fijo.
 */
cobrosRouter.post('/services/:id/pay', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de servicio requerido.' });
    }

    const body = parseBody(registerPaymentSchema, req.body, res);
    if (!body) return;

    const actor = req.user!.nombre;
    const todayStr = getTodayColombiaIso();
    const nowIso = new Date().toISOString();

    const nextDateStr = await db.runTransaction(async (tx) => {
      const srvRef = db.collection('servicios').doc(id);
      const srvDoc = await tx.get(srvRef);
      if (!srvDoc.exists) {
        throw new Error('NOT_FOUND');
      }

      const srv = srvDoc.data()!;
      const currentDueDate = (srv.fecha_proximo_pago || todayStr).split('T')[0];
      const diaAncla = Number(srv.dia_ancla) || Number(currentDueDate.split('-')[2]) || 1;
      const computedNextDate = getNextFixedMonthDate(currentDueDate, diaAncla);
      const paidValue = body.valor !== undefined ? body.valor : Number(srv.valor) || 0;

      tx.update(srvRef, {
        fecha_ultimo_pago: todayStr,
        fecha_proximo_pago: computedNextDate,
        dia_ancla: diaAncla,
        estado: 'ACTIVO',
        fecha_cambio_estado: nowIso,
        updated_at: nowIso,
        updated_by: actor,
      });

      const payRef = db.collection('pagos_clientes').doc();
      tx.set(payRef, {
        servicio_id: id,
        cliente_id: srv.cliente_id,
        valor: paidValue,
        fecha_pago_real: todayStr,
        fecha_ciclo_anterior: currentDueDate,
        fecha_ciclo_siguiente: computedNextDate,
        metodo_pago: body.metodo_pago || 'Nequi / Transferencia',
        comprobante_ref: body.comprobante_ref || '',
        usuario_registro: actor,
        created_at: nowIso,
      });

      const historyRef = db.collection('historial').doc();
      tx.set(historyRef, {
        entidad: 'PAGOS',
        entidad_id: payRef.id,
        accion: 'REGISTRAR_PAGO',
        descripcion: `Pago de $${paidValue} registrado. Próximo ciclo fijo: ${computedNextDate}`,
        usuario: actor,
        created_at: nowIso,
      });

      return computedNextDate;
    });

    res.json({
      success: true,
      message: `Pago registrado con éxito. Próximo vencimiento: ${nextDateStr}`,
      fecha_proximo_pago: nextDateStr,
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
    }
    console.error('Error al registrar pago:', error);
    res.status(500).json({ success: false, message: 'Error interno al registrar pago.' });
  }
});

/**
 * POST /api/services/:id/no-renew
 */
cobrosRouter.post('/services/:id/no-renew', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de servicio requerido.' });
    }

    const body = parseBody(noRenewSchema, req.body, res);
    if (!body) return;

    const srvRef = db.collection('servicios').doc(id);
    const srvDoc = await srvRef.get();
    if (!srvDoc.exists) {
      return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
    }

    const actor = req.user!.nombre;
    const nowIso = new Date().toISOString();
    const batch = db.batch();

    batch.update(srvRef, {
      estado: 'CANCELADO',
      notas: body.motivo ? `No renueva: ${body.motivo}` : 'Cliente no renueva el servicio.',
      fecha_cambio_estado: nowIso,
      updated_at: nowIso,
      updated_by: actor,
    });

    batch.set(db.collection('historial').doc(), {
      entidad: 'SERVICIOS',
      entidad_id: id,
      accion: 'NO_RENUEVA',
      descripcion: 'Servicio marcado como No Renueva (Cancelado)',
      usuario: actor,
      created_at: nowIso,
    });

    await batch.commit();
    res.json({ success: true, message: 'Servicio marcado como no renovado.' });
  } catch (error) {
    console.error('Error al cancelar servicio:', error);
    res.status(500).json({ success: false, message: 'Error interno al cancelar servicio.' });
  }
});

/**
 * POST /api/services/:id/wait-24h
 */
cobrosRouter.post('/services/:id/wait-24h', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de servicio requerido.' });
    }

    const srvRef = db.collection('servicios').doc(id);
    const srvDoc = await srvRef.get();
    if (!srvDoc.exists) {
      return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
    }

    const actor = req.user!.nombre;
    const nowIso = new Date().toISOString();
    const batch = db.batch();

    batch.update(srvRef, {
      estado: 'EN_ESPERA',
      fecha_cambio_estado: nowIso,
      updated_at: nowIso,
      updated_by: actor,
    });

    batch.set(db.collection('historial').doc(), {
      entidad: 'SERVICIOS',
      entidad_id: id,
      accion: 'RECORDAR_24H',
      descripcion: 'Servicio puesto en espera (Recordar 24h)',
      usuario: actor,
      created_at: nowIso,
    });

    await batch.commit();
    res.json({ success: true, message: 'Servicio puesto en espera (Recordar 24h).' });
  } catch (error) {
    console.error('Error al poner en espera:', error);
    res.status(500).json({ success: false, message: 'Error interno al poner el servicio en espera.' });
  }
});
