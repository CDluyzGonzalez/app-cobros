import { Router, Response } from 'express';
import { db } from '../config/firebase.js';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth.js';
import { DatabaseService } from '../services/database.js';
import { PlatformPayment } from '../types/index.js';
import { encryptSecret } from '../utils/crypto.js';
import { getNextFixedMonthDate, getTodayColombiaIso, isSamePlatform } from '../utils/dates.js';
import {
  batchPhonesSchema,
  createAccountSchema,
  createClientSchema,
  createServiceSchema,
  parseBody,
  saveBillingSchema,
  updateAccountSchema,
  updateClientSchema,
  updateServiceSchema,
} from '../utils/validation.js';

export const crudRouter = Router();
crudRouter.use(requireAuth);

// ── CLIENTES ─────────────────────────────────────────────────────────────
crudRouter.get('/clients', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const clients = await DatabaseService.getClients();
    res.json(clients);
  } catch (err) {
    console.error('Error listando clientes:', err);
    res.status(500).json({ success: false, message: 'Error cargando clientes.' });
  }
});

crudRouter.post('/clients', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(createClientSchema, req.body, res);
    if (!body) return;

    const now = new Date().toISOString();
    const docRef = await db.collection('clientes').add({
      nombre: body.nombre,
      telefono: body.telefono,
      correo: body.correo,
      notas: body.notas,
      estado: body.estado || 'ACTIVO',
      created_at: now,
      updated_at: now,
      updated_by: req.user!.nombre,
      version: 1,
    });
    res.json({ success: true, id: docRef.id });
  } catch (err) {
    console.error('Error creando cliente:', err);
    res.status(500).json({ success: false, message: 'Error creando cliente.' });
  }
});

crudRouter.put('/clients/batch-phones', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(batchPhonesSchema, req.body, res);
    if (!body) return;

    const now = new Date().toISOString();
    const actor = req.user!.nombre;
    const chunkSize = 450;
    let updatedCount = 0;

    for (let i = 0; i < body.phones.length; i += chunkSize) {
      const chunk = body.phones.slice(i, i + chunkSize);
      const refs = chunk.map((item) => db.collection('clientes').doc(item.id));
      const existingDocs = await db.getAll(...refs);
      const batch = db.batch();
      let batchOps = 0;

      existingDocs.forEach((docSnap, idx) => {
        if (!docSnap.exists) return;
        const item = chunk[idx];
        batch.update(docSnap.ref, {
          telefono: item.telefono,
          updated_at: now,
          updated_by: actor,
        });
        batchOps++;
      });

      if (batchOps > 0) {
        await batch.commit();
        updatedCount += batchOps;
      }
    }

    await DatabaseService.logHistory(
      'CLIENTES',
      'BATCH',
      'ACTUALIZAR_TELEFONOS',
      `Actualización masiva de ${updatedCount} teléfono(s) de WhatsApp`,
      actor
    );

    res.json({ success: true, updated: updatedCount });
  } catch (err) {
    console.error('Error actualizando teléfonos en lote:', err);
    res.status(500).json({ success: false, message: 'Error guardando teléfonos.' });
  }
});

crudRouter.put('/clients/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de cliente requerido.' });
    }

    const body = parseBody(updateClientSchema, req.body, res);
    if (!body) return;

    const docRef = db.collection('clientes').doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, message: 'Cliente no encontrado.' });
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
      updated_by: req.user!.nombre,
    };
    if (body.nombre !== undefined) updatePayload.nombre = body.nombre;
    if (body.telefono !== undefined) updatePayload.telefono = body.telefono;
    if (body.correo !== undefined) updatePayload.correo = body.correo;
    if (body.notas !== undefined) updatePayload.notas = body.notas;
    if (body.estado !== undefined) updatePayload.estado = body.estado;

    await docRef.update(updatePayload);
    res.json({ success: true });
  } catch (err) {
    console.error('Error actualizando cliente:', err);
    res.status(500).json({ success: false, message: 'Error actualizando cliente.' });
  }
});

crudRouter.delete('/clients/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de cliente requerido.' });
    }

    const linkedServices = await db
      .collection('servicios')
      .where('cliente_id', '==', id)
      .get();
    const activeLinked = linkedServices.docs.filter((d) => d.data().estado !== 'CANCELADO');
    if (activeLinked.length > 0) {
      return res.status(409).json({
        success: false,
        message: `No se puede eliminar el cliente porque tiene ${activeLinked.length} servicio(s) activo(s). Cancela o elimina sus servicios primero.`,
      });
    }

    await db.collection('clientes').doc(id).delete();
    res.json({ success: true });
  } catch (err) {
    console.error('Error eliminando cliente:', err);
    res.status(500).json({ success: false, message: 'Error eliminando cliente.' });
  }
});

// ── CUENTAS MATRICES ─────────────────────────────────────────────────────
crudRouter.get('/accounts', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const accounts = await DatabaseService.getAccounts();
    res.json(accounts);
  } catch (err) {
    console.error('Error listando cuentas:', err);
    res.status(500).json({ success: false, message: 'Error cargando cuentas.' });
  }
});

crudRouter.post('/accounts', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(createAccountSchema, req.body, res);
    if (!body) return;

    const now = new Date().toISOString();
    const rawPassword = (body.password || body.password_encrypted || '').trim();
    const encryptedPassword = rawPassword ? encryptSecret(rawPassword) : '';

    const docRef = await db.collection('cuentas').add({
      plataforma: body.plataforma,
      correo_cuenta: body.correo_cuenta.toLowerCase().trim(),
      password_encrypted: encryptedPassword,
      perfiles_totales: body.perfiles_totales,
      cupos_ocupados: body.cupos_ocupados,
      costo_mensual: body.costo_mensual,
      dia_pago_plataforma: body.dia_pago_plataforma,
      estado: body.estado,
      notas: body.notas,
      created_at: now,
      updated_at: now,
    });
    res.json({ success: true, id: docRef.id });
  } catch (err) {
    console.error('Error creando cuenta:', err);
    res.status(500).json({ success: false, message: 'Error creando cuenta.' });
  }
});

crudRouter.put('/accounts/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de cuenta requerido.' });
    }

    const body = parseBody(updateAccountSchema, req.body, res);
    if (!body) return;

    const docRef = db.collection('cuentas').doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, message: 'Cuenta no encontrada.' });
    }

    const updatePayload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (body.plataforma !== undefined) updatePayload.plataforma = body.plataforma;
    if (body.correo_cuenta !== undefined) updatePayload.correo_cuenta = body.correo_cuenta.toLowerCase().trim();
    if (body.perfiles_totales !== undefined) updatePayload.perfiles_totales = body.perfiles_totales;
    if (body.costo_mensual !== undefined) updatePayload.costo_mensual = body.costo_mensual;
    if (body.dia_pago_plataforma !== undefined) updatePayload.dia_pago_plataforma = body.dia_pago_plataforma;
    if (body.estado !== undefined) updatePayload.estado = body.estado;
    if (body.notas !== undefined) updatePayload.notas = body.notas;

    const rawPassword = (body.password || body.password_encrypted || '').trim();
    if (rawPassword) {
      updatePayload.password_encrypted = encryptSecret(rawPassword);
    }

    await docRef.update(updatePayload);
    res.json({ success: true });
  } catch (err) {
    console.error('Error actualizando cuenta:', err);
    res.status(500).json({ success: false, message: 'Error actualizando cuenta.' });
  }
});

crudRouter.delete('/accounts/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de cuenta no especificado.' });
    }

    const linkedServices = await db
      .collection('servicios')
      .where('cuenta_id', '==', id)
      .get();
    const activeLinked = linkedServices.docs.filter((d) => d.data().estado !== 'CANCELADO');
    if (activeLinked.length > 0) {
      return res.status(409).json({
        success: false,
        message: `No se puede eliminar la cuenta porque tiene ${activeLinked.length} servicio(s) activo(s) asignado(s).`,
      });
    }

    await db.collection('cuentas').doc(id).delete();
    res.json({ success: true, message: 'Cuenta eliminada correctamente' });
  } catch (err) {
    console.error('Error eliminando cuenta:', err);
    res.status(500).json({ success: false, message: 'Error eliminando cuenta.' });
  }
});

// ── SERVICIOS ────────────────────────────────────────────────────────────
crudRouter.get('/services', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const services = await DatabaseService.getEnrichedServices();
    res.json(services);
  } catch (err) {
    console.error('Error listando servicios:', err);
    res.status(500).json({ success: false, message: 'Error cargando servicios.' });
  }
});

crudRouter.post('/services', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(createServiceSchema, req.body, res);
    if (!body) return;

    // Validar existencia del cliente y prevenir duplicado exacto activo
    const clientSnap = await db.collection('clientes').doc(body.cliente_id).get();
    if (!clientSnap.exists) {
      return res.status(404).json({ success: false, message: 'El cliente especificado no existe.' });
    }

    const targetPlat = body.plataforma || 'Netflix';
    const targetPerfil = (body.perfil || '').trim().toLowerCase();
    const existingClientServices = await db
      .collection('servicios')
      .where('cliente_id', '==', body.cliente_id)
      .get();

    const duplicate = existingClientServices.docs.find((d) => {
      const s = d.data();
      if (s.estado === 'CANCELADO') return false;
      const samePlat = isSamePlatform(String(s.plataforma || ''), targetPlat);
      const samePerfil = String(s.perfil || '').trim().toLowerCase() === targetPerfil;
      return samePlat && samePerfil;
    });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: `El cliente ya tiene un servicio activo de ${targetPlat}${body.perfil ? ` (${body.perfil})` : ''}. Si deseas otro perfil, especifica un nombre de perfil distinto.`,
      });
    }

    const chosenDateStr = body.fecha_proximo_pago || getTodayColombiaIso();
    const diaAncla = Number(chosenDateStr.split('-')[2]) || 1;
    const now = new Date().toISOString();
    const actor = req.user!.nombre;
    const rawPin = (body.pin || body.pin_encrypted || '').trim();
    const encryptedPin = rawPin ? encryptSecret(rawPin) : '';

    let targetCuentaId = body.cuenta_id || '';
    if (!targetCuentaId && body.correo_cuenta) {
      const cleanCorreo = body.correo_cuenta.toLowerCase().trim();
      const accounts = await DatabaseService.getAccounts();
      const matched = accounts.find(
        (a) => (a.correo_cuenta || '').toLowerCase().trim() === cleanCorreo && isSamePlatform(a.plataforma, targetPlat)
      );

      if (matched) {
        targetCuentaId = matched.id;
      } else {
        const newAcc = await db.collection('cuentas').add({
          plataforma: targetPlat,
          correo_cuenta: cleanCorreo,
          password_encrypted: '',
          perfiles_totales: 5,
          costo_mensual: 0,
          dia_pago_plataforma: '1',
          estado: 'ACTIVA',
          notas: 'Creada automáticamente desde servicio',
          created_at: now,
          updated_at: now,
        });
        targetCuentaId = newAcc.id;
      }
    }

    const docRef = await db.collection('servicios').add({
      cliente_id: body.cliente_id,
      cuenta_id: targetCuentaId,
      correo_cuenta: body.correo_cuenta,
      plataforma: targetPlat,
      perfil: body.perfil,
      pin: '',
      pin_encrypted: encryptedPin,
      valor: body.valor,
      dia_ancla: diaAncla,
      fecha_inicio: chosenDateStr,
      fecha_ultimo_pago: '',
      fecha_proximo_pago: chosenDateStr,
      fecha_cambio_estado: now,
      estado: 'ACTIVO',
      notas: body.notas,
      created_at: now,
      updated_at: now,
      updated_by: actor,
      version: 1,
    });

    res.json({ success: true, id: docRef.id, dia_ancla: diaAncla });
  } catch (err) {
    console.error('Error creando servicio:', err);
    res.status(500).json({ success: false, message: 'Error creando servicio.' });
  }
});

crudRouter.put('/services/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de servicio requerido.' });
    }

    const body = parseBody(updateServiceSchema, req.body, res);
    if (!body) return;

    const srvRef = db.collection('servicios').doc(id);
    const snap = await srvRef.get();
    if (!snap.exists) {
      return res.status(404).json({ success: false, message: 'Servicio no encontrado.' });
    }

    const existingSrv = snap.data() || {};
    const now = new Date().toISOString();
    const updateData: Record<string, unknown> = {
      version: (Number(existingSrv.version) || 1) + 1,
      updated_at: now,
      updated_by: req.user!.nombre,
    };

    if (body.cliente_id !== undefined) updateData.cliente_id = body.cliente_id;
    if (body.perfil !== undefined) updateData.perfil = body.perfil;
    if (body.valor !== undefined) updateData.valor = body.valor;
    if (body.estado !== undefined) {
      updateData.estado = body.estado;
      updateData.fecha_cambio_estado = now;
    }
    if (body.notas !== undefined) updateData.notas = body.notas;
    if (body.plataforma !== undefined) updateData.plataforma = body.plataforma;

    if (body.dia_ancla !== undefined) {
      updateData.dia_ancla = body.dia_ancla;
    }

    if (body.fecha_proximo_pago) {
      updateData.fecha_proximo_pago = body.fecha_proximo_pago;
      if (body.dia_ancla === undefined) {
        const [y, m, d] = body.fecha_proximo_pago.split('-').map(Number);
        const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const prevAnchor = Number(existingSrv.dia_ancla) || d || 1;
        // Preservar día ancla original (ej. 31) si la fecha editada es el último día de un mes corto (ej. 28 feb)
        if (!(prevAnchor > daysInMonth && d === daysInMonth)) {
          updateData.dia_ancla = d || 1;
        }
      }
    }

    if (body.pin !== undefined || body.pin_encrypted !== undefined) {
      const rawPin = (body.pin !== undefined ? body.pin : body.pin_encrypted || '').trim();
      updateData.pin = '';
      updateData.pin_encrypted = rawPin ? encryptSecret(rawPin) : '';
    }

    if (body.cuenta_id) {
      updateData.cuenta_id = body.cuenta_id;
      if (body.correo_cuenta !== undefined) updateData.correo_cuenta = body.correo_cuenta.trim();
    } else if (body.correo_cuenta) {
      updateData.correo_cuenta = body.correo_cuenta.trim();
      const cleanCorreo = body.correo_cuenta.toLowerCase().trim();
      const targetPlat = body.plataforma || (snap.data()?.plataforma as string) || '';
      const accounts = await DatabaseService.getAccounts();
      const matched = accounts.find(
        (a) =>
          (a.correo_cuenta || '').toLowerCase().trim() === cleanCorreo &&
          (!targetPlat || isSamePlatform(a.plataforma, targetPlat))
      );
      if (matched) {
        updateData.cuenta_id = matched.id;
      }
    }

    await srvRef.update(updateData);
    res.json({ success: true, message: 'Servicio actualizado correctamente' });
  } catch (err) {
    console.error('Error actualizando servicio:', err);
    res.status(500).json({ success: false, message: 'Error actualizando servicio.' });
  }
});

crudRouter.delete('/services/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de servicio requerido.' });
    }

    await db.runTransaction(async (tx) => {
      const srvRef = db.collection('servicios').doc(id);
      const srvDoc = await tx.get(srvRef);
      if (!srvDoc.exists) return;

      const cuentaId = srvDoc.data()?.cuenta_id;
      if (cuentaId) {
        const accRef = db.collection('cuentas').doc(cuentaId);
        const accDoc = await tx.get(accRef);
        if (accDoc.exists) {
          const current = Number(accDoc.data()?.cupos_ocupados) || 1;
          tx.update(accRef, { cupos_ocupados: Math.max(0, current - 1) });
        }
      }
      tx.delete(srvRef);
    });

    res.json({ success: true });
  } catch (err) {
    console.error('Error eliminando servicio:', err);
    res.status(500).json({ success: false, message: 'Error eliminando servicio.' });
  }
});

// ── FACTURACIÓN / PAGOS PLATAFORMAS (COSTOS) ─────────────────────────────
crudRouter.get('/billing', async (_req: AuthenticatedRequest, res: Response) => {
  try {
    const payments = await DatabaseService.getPlatformPayments();
    res.json(payments);
  } catch (err) {
    console.error('Error listando pagos de plataforma:', err);
    res.status(500).json({ success: false, message: 'Error cargando facturación.' });
  }
});

crudRouter.post('/billing/:id/pay', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de factura requerido.' });
    }

    const now = new Date().toISOString();
    const todayStr = getTodayColombiaIso();
    const actor = req.user!.nombre;

    const nextLimit = await db.runTransaction(async (tx) => {
      const payRef = db.collection('pagos_plataformas').doc(id);
      const payDoc = await tx.get(payRef);
      if (!payDoc.exists) {
        throw new Error('NOT_FOUND');
      }

      const pay = payDoc.data() as PlatformPayment;
      if (pay.estado === 'PAGADO') {
        throw new Error('ALREADY_PAID');
      }

      tx.update(payRef, {
        estado: 'PAGADO',
        fecha_pago_real: todayStr,
        usuario_registro: actor,
        updated_at: now,
      });

      const currentLimit = pay.fecha_limite || todayStr;
      const diaAncla = Number(currentLimit.split('-')[2]) || 1;
      const computedNextLimit = getNextFixedMonthDate(currentLimit, diaAncla);

      const nextRef = db.collection('pagos_plataformas').doc();
      tx.set(nextRef, {
        cuenta_id: pay.cuenta_id || '',
        plataforma: pay.plataforma || pay.concepto,
        concepto: pay.concepto,
        valor: pay.valor,
        fecha_limite: computedNextLimit,
        fecha_pago_real: '',
        estado: 'PENDIENTE',
        notas: pay.notas || '',
        usuario_registro: actor,
        created_at: now,
      });

      return computedNextLimit;
    });

    res.json({ success: true, message: `Pago registrado. Siguiente vencimiento: ${nextLimit}` });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Pago no encontrado.' });
    }
    if (err instanceof Error && err.message === 'ALREADY_PAID') {
      return res.status(409).json({ success: false, message: 'Esta factura ya fue marcada como pagada.' });
    }
    console.error('Error registrando pago de plataforma:', err);
    res.status(500).json({ success: false, message: 'Error registrando pago de plataforma.' });
  }
});

crudRouter.post('/billing/:id/undo-pay', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID de factura requerido.' });
    }

    await db.runTransaction(async (tx) => {
      const payRef = db.collection('pagos_plataformas').doc(id);
      const payDoc = await tx.get(payRef);
      if (!payDoc.exists) {
        throw new Error('NOT_FOUND');
      }

      const pay = payDoc.data() as PlatformPayment;
      if (pay.estado !== 'PAGADO') {
        throw new Error('NOT_PAID');
      }

      const currentLimit = pay.fecha_limite || '';
      let nextDocsToDelete: FirebaseFirestore.DocumentReference[] = [];
      if (currentLimit) {
        const diaAncla = Number(currentLimit.split('-')[2]) || 1;
        const nextLimit = getNextFixedMonthDate(currentLimit, diaAncla);

        let query: FirebaseFirestore.Query = db
          .collection('pagos_plataformas')
          .where('concepto', '==', pay.concepto)
          .where('fecha_limite', '==', nextLimit)
          .where('estado', '==', 'PENDIENTE');

        if (pay.cuenta_id) {
          query = query.where('cuenta_id', '==', pay.cuenta_id);
        }

        const nextSnap = await tx.get(query);
        nextDocsToDelete = nextSnap.docs.map((doc) => doc.ref);
      }

      tx.update(payRef, {
        estado: 'PENDIENTE',
        fecha_pago_real: '',
        updated_at: new Date().toISOString(),
      });

      for (const ref of nextDocsToDelete) {
        tx.delete(ref);
      }
    });

    res.json({ success: true, message: 'Pago revertido a Pendiente exitosamente' });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      return res.status(404).json({ success: false, message: 'Pago no encontrado.' });
    }
    if (err instanceof Error && err.message === 'NOT_PAID') {
      return res.status(409).json({ success: false, message: 'Esta factura no está en estado PAGADO.' });
    }
    console.error('Error revirtiendo pago:', err);
    res.status(500).json({ success: false, message: 'Error revirtiendo pago.' });
  }
});

crudRouter.post('/billing', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const body = parseBody(saveBillingSchema, req.body, res);
    if (!body) return;

    const now = new Date().toISOString();
    const actor = req.user!.nombre;
    const resolvedPlatform = body.plataforma || body.concepto;

    if (body.id) {
      const docRef = db.collection('pagos_plataformas').doc(body.id);
      const snap = await docRef.get();
      if (!snap.exists) {
        return res.status(404).json({ success: false, message: 'Costo no encontrado.' });
      }
      await docRef.update({
        cuenta_id: body.cuenta_id,
        plataforma: resolvedPlatform,
        concepto: body.concepto,
        valor: body.valor,
        fecha_limite: body.fecha_limite,
        notas: body.notas,
        updated_at: now,
      });
      return res.json({ success: true, message: 'Costo actualizado correctamente' });
    }

    const docRef = await db.collection('pagos_plataformas').add({
      cuenta_id: body.cuenta_id,
      plataforma: resolvedPlatform,
      concepto: body.concepto,
      valor: body.valor,
      fecha_limite: body.fecha_limite,
      fecha_pago_real: '',
      estado: 'PENDIENTE',
      notas: body.notas,
      usuario_registro: actor,
      created_at: now,
    });

    res.json({ success: true, id: docRef.id, message: 'Costo guardado correctamente' });
  } catch (err) {
    console.error('Error guardando costo:', err);
    res.status(500).json({ success: false, message: 'Error guardando costo.' });
  }
});

crudRouter.delete('/billing/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const id = req.params.id?.trim();
    if (!id) {
      return res.status(400).json({ success: false, message: 'ID requerido.' });
    }
    await db.collection('pagos_plataformas').doc(id).delete();
    res.json({ success: true, message: 'Costo eliminado correctamente' });
  } catch (err) {
    console.error('Error eliminando costo:', err);
    res.status(500).json({ success: false, message: 'Error eliminando costo.' });
  }
});

// ── HISTORIAL DE AUDITORÍA ───────────────────────────────────────────────
crudRouter.get('/history', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const requested = Number(req.query.limit);
    const safeLimit = Number.isFinite(requested) ? Math.max(1, Math.min(200, Math.floor(requested))) : 50;

    const snap = await db.collection('historial').orderBy('created_at', 'desc').limit(safeLimit).get();
    const history = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(history);
  } catch (err) {
    console.error('Error cargando historial:', err);
    res.status(500).json({ success: false, message: 'Error cargando historial.' });
  }
});
