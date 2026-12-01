import { Router, Response } from 'express';
import { db } from '../config/firebase.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { computeDashboardData, DatabaseService } from '../services/database.js';
import { PaymentServiceError, registerBatchPaymentTransaction } from '../services/paymentService.js';
import { getTodayColombiaIso, safeGetDaysDifference } from '../utils/dates.js';
import { batchPaymentSchema, noRenewSchema, parseBody, registerPaymentSchema } from '../utils/validation.js';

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
          const diff = safeGetDaysDifference(s.fecha_proximo_pago, todayStr);
          return diff !== null && diff >= 1 && diff <= 5;
        });
        break;
      case 'vencidos':
        filtered = filtered.filter((s) => {
          const diff = safeGetDaysDifference(s.fecha_proximo_pago, todayStr);
          return diff !== null && diff < 0;
        });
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

    filtered.sort((a, b) => (a.fecha_proximo_pago || '').localeCompare(b.fecha_proximo_pago || ''));
    res.json({ success: true, count: filtered.length, services: filtered });
  } catch (error) {
    console.error('Error en /collections:', error);
    res.status(500).json({ success: false, message: 'Error obteniendo cobros.' });
  }
});

/**
 * GET /api/payments?cliente_id=&servicio_id=&limit=50
 * Consulta trazable de pagos_clientes.
 */
cobrosRouter.get('/payments', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const rawLimit = Number(req.query.limit) || 50;
    const limit = Math.min(Math.max(rawLimit, 1), 200);
    const clienteId = typeof req.query.cliente_id === 'string' ? req.query.cliente_id.trim() : '';
    const servicioId = typeof req.query.servicio_id === 'string' ? req.query.servicio_id.trim() : '';

    let query: FirebaseFirestore.Query = db.collection('pagos_clientes');
    if (servicioId) {
      query = query.where('servicio_id', '==', servicioId);
    } else if (clienteId) {
      query = query.where('cliente_id', '==', clienteId);
    }

    const snap = await query.orderBy('created_at', 'desc').limit(limit).get();
    const payments = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json({ success: true, count: payments.length, payments });
  } catch (error) {
    console.error('Error en GET /payments:', error);
    res.status(500).json({ success: false, message: 'Error consultando historial de pagos.' });
  }
});

/**
 * POST /api/services/batch-pay
 * Registra el pago de 1 o varios servicios dentro de una sola transacción atómica (todo o nada).
 */
cobrosRouter.post('/services/batch-pay', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(batchPaymentSchema, req.body, res);
    if (!body) return;

    const result = await registerBatchPaymentTransaction({
      items: body.items,
      metodo_pago: body.metodo_pago,
      comprobante_ref: body.comprobante_ref,
      idempotency_key: body.idempotency_key,
      actor: req.user!.nombre,
    });

    res.json({
      success: true,
      idempotent_replay: result.idempotent_replay,
      total_valor: result.total_valor,
      results: result.results,
      fecha_proximo_pago: result.results[result.results.length - 1]?.fecha_proximo_pago || '',
      message:
        result.results.length === 1
          ? `Pago registrado con éxito. Próximo vencimiento: ${result.results[0].fecha_proximo_pago}`
          : `${result.results.length} pagos registrados atómicamente.`,
    });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('Error en /services/batch-pay:', error);
    res.status(500).json({ success: false, message: 'Error interno al registrar el pago grupal.' });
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

    const result = await registerBatchPaymentTransaction({
      items: [{ servicio_id: id, valor: body.valor, cycles: body.cycles }],
      metodo_pago: body.metodo_pago,
      comprobante_ref: body.comprobante_ref,
      idempotency_key: body.idempotency_key,
      actor: req.user!.nombre,
    });

    const single = result.results[0];
    res.json({
      success: true,
      idempotent_replay: result.idempotent_replay,
      message: `Pago registrado con éxito. Próximo vencimiento: ${single?.fecha_proximo_pago || ''}`,
      fecha_proximo_pago: single?.fecha_proximo_pago || '',
      estado_resultante: single?.estado_resultante || 'ACTIVO',
      still_overdue: single?.still_overdue || false,
    });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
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

    const actor = req.user!.nombre;
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const srvRef = db.collection('servicios').doc(id);
      const srvDoc = await tx.get(srvRef);
      if (!srvDoc.exists) {
        throw new PaymentServiceError('Servicio no encontrado.', 404);
      }

      const srv = srvDoc.data()!;
      const nextVersion = (Number(srv.version) || 1) + 1;

      tx.update(srvRef, {
        estado: 'CANCELADO',
        notas: body.motivo ? `No renueva: ${body.motivo}` : 'Cliente no renueva el servicio.',
        version: nextVersion,
        fecha_cambio_estado: nowIso,
        updated_at: nowIso,
        updated_by: actor,
      });

      tx.set(db.collection('historial').doc(), {
        entidad: 'SERVICIOS',
        entidad_id: id,
        accion: 'NO_RENUEVA',
        descripcion: `Servicio (${srv.plataforma || 'Plataforma'}) marcado como No Renueva (Cancelado)`,
        usuario: actor,
        created_at: nowIso,
      });
    });

    res.json({ success: true, message: 'Servicio marcado como no renovado.' });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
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

    const actor = req.user!.nombre;
    const nowIso = new Date().toISOString();

    await db.runTransaction(async (tx) => {
      const srvRef = db.collection('servicios').doc(id);
      const srvDoc = await tx.get(srvRef);
      if (!srvDoc.exists) {
        throw new PaymentServiceError('Servicio no encontrado.', 404);
      }

      const srv = srvDoc.data()!;
      const nextVersion = (Number(srv.version) || 1) + 1;

      tx.update(srvRef, {
        estado: 'EN_ESPERA',
        version: nextVersion,
        fecha_cambio_estado: nowIso,
        updated_at: nowIso,
        updated_by: actor,
      });

      tx.set(db.collection('historial').doc(), {
        entidad: 'SERVICIOS',
        entidad_id: id,
        accion: 'RECORDAR_24H',
        descripcion: `Servicio (${srv.plataforma || 'Plataforma'}) puesto en espera (Recordar 24h)`,
        usuario: actor,
        created_at: nowIso,
      });
    });

    res.json({ success: true, message: 'Servicio puesto en espera (Recordar 24h).' });
  } catch (error) {
    if (error instanceof PaymentServiceError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('Error al poner en espera:', error);
    res.status(500).json({ success: false, message: 'Error interno al poner el servicio en espera.' });
  }
});
