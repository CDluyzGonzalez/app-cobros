import { db } from '../config/firebase.js';
import { getTodayColombiaIso } from '../utils/dates.js';
import {
  BatchPaymentItemInput,
  calculatePaymentTransition,
  PaymentServiceError,
  PaymentTransitionResult,
} from './paymentDomain.js';

export {
  calculatePaymentTransition,
  PaymentServiceError,
  type BatchPaymentItemInput,
  type PaymentTransitionResult,
};

export interface BatchPaymentInput {
  items: BatchPaymentItemInput[];
  metodo_pago?: string;
  comprobante_ref?: string;
  idempotency_key?: string;
  actor: string;
  todayStr?: string;
  nowIso?: string;
}

export interface BatchPaymentResult {
  idempotent_replay: boolean;
  results: PaymentTransitionResult[];
  total_valor: number;
}

/**
 * Registra el pago de 1 o múltiples servicios dentro de UNA SOLA transacción atómica de Firestore.
 * Garantiza todo-o-nada, idempotencia opcional y trazabilidad completa en pagos_clientes e historial.
 */
export async function registerBatchPaymentTransaction(input: BatchPaymentInput): Promise<BatchPaymentResult> {
  const uniqueIds = new Set<string>();
  for (const item of input.items) {
    if (uniqueIds.has(item.servicio_id)) {
      throw new PaymentServiceError(`Servicio duplicado en el lote: ${item.servicio_id}`, 400);
    }
    uniqueIds.add(item.servicio_id);
  }

  const todayStr = input.todayStr || getTodayColombiaIso();
  const nowIso = input.nowIso || new Date().toISOString();
  const metodoPago = input.metodo_pago || 'Nequi / Transferencia';
  const comprobanteRef = input.comprobante_ref || '';
  const idempotencyKey = input.idempotency_key?.trim() || '';

  return db.runTransaction(async (tx) => {
    // 1. Verificar idempotencia dentro de la misma transacción
    const idemRef = idempotencyKey ? db.collection('idempotency_keys').doc(`pay_${idempotencyKey}`) : null;
    if (idemRef) {
      const idemDoc = await tx.get(idemRef);
      if (idemDoc.exists) {
        const prev = idemDoc.data()!;
        return {
          idempotent_replay: true,
          results: (prev.results as PaymentTransitionResult[]) || [],
          total_valor: Number(prev.total_valor) || 0,
        };
      }
    }

    // 2. Leer todos los servicios primero (Firestore exige todas las lecturas antes de escrituras)
    const srvRefs = input.items.map((item) => db.collection('servicios').doc(item.servicio_id));
    const srvDocs = await Promise.all(srvRefs.map((ref) => tx.get(ref)));

    const missingIds: string[] = [];
    const srvDataList: Array<{ ref: FirebaseFirestore.DocumentReference; data: Record<string, unknown>; item: BatchPaymentItemInput }> = [];

    srvDocs.forEach((doc, idx) => {
      if (!doc.exists) {
        missingIds.push(input.items[idx].servicio_id);
      } else {
        srvDataList.push({
          ref: srvRefs[idx],
          data: doc.data() as Record<string, unknown>,
          item: input.items[idx],
        });
      }
    });

    if (missingIds.length > 0) {
      throw new PaymentServiceError(`Servicio(s) no encontrado(s): ${missingIds.join(', ')}`, 404);
    }

    // 3. Leer nombres de clientes únicos para enriquecer historial y pagos_clientes
    const clientIds = Array.from(
      new Set(
        srvDataList
          .map((s) => String(s.data.cliente_id || '').trim())
          .filter(Boolean)
      )
    );
    const clientDocs = await Promise.all(
      clientIds.map((cid) => tx.get(db.collection('clientes').doc(cid)))
    );
    const clientNameMap = new Map<string, string>();
    clientDocs.forEach((doc) => {
      if (doc.exists) {
        const cData = doc.data();
        clientNameMap.set(doc.id, String(cData?.nombre || 'Cliente'));
      }
    });

    // 4. Calcular transiciones y aplicar todas las escrituras atómicamente
    const results: PaymentTransitionResult[] = [];
    let totalValor = 0;

    for (const entry of srvDataList) {
      const clientId = String(entry.data.cliente_id || '');
      const clientName = clientNameMap.get(clientId) || 'Cliente';

      const transition = calculatePaymentTransition({
        servicio_id: entry.item.servicio_id,
        srv: entry.data,
        cliente_nombre: clientName,
        valorOverride: entry.item.valor,
        cycles: entry.item.cycles,
        todayStr,
      });

      totalValor += transition.valor;
      results.push(transition);

      tx.update(entry.ref, {
        fecha_ultimo_pago: todayStr,
        fecha_proximo_pago: transition.fecha_proximo_pago,
        dia_ancla: transition.dia_ancla,
        estado: transition.estado_resultante,
        version: transition.next_version,
        fecha_cambio_estado: nowIso,
        updated_at: nowIso,
        updated_by: input.actor,
      });

      const payRef = db.collection('pagos_clientes').doc();
      tx.set(payRef, {
        servicio_id: transition.servicio_id,
        cliente_id: transition.cliente_id,
        cliente_nombre: transition.cliente_nombre,
        plataforma: transition.plataforma,
        perfil: transition.perfil,
        valor: transition.valor,
        cycles: transition.cycles,
        fecha_pago_real: todayStr,
        fecha_ciclo_anterior: transition.fecha_ciclo_anterior,
        fecha_ciclo_siguiente: transition.fecha_proximo_pago,
        estado_resultante: transition.estado_resultante,
        metodo_pago: metodoPago,
        comprobante_ref: comprobanteRef,
        idempotency_key: idempotencyKey || null,
        usuario_registro: input.actor,
        created_at: nowIso,
      });

      const cyclesLabel = transition.cycles > 1 ? ` (${transition.cycles} meses)` : '';
      const perfilLabel = transition.perfil ? ` [${transition.perfil}]` : '';
      const historyRef = db.collection('historial').doc();
      tx.set(historyRef, {
        entidad: 'PAGOS',
        entidad_id: payRef.id,
        accion: 'REGISTRAR_PAGO',
        descripcion: `Pago $${transition.valor.toLocaleString('es-CO')} — ${transition.cliente_nombre} (${transition.plataforma}${perfilLabel})${cyclesLabel}: ${transition.fecha_ciclo_anterior} → ${transition.fecha_proximo_pago}`,
        usuario: input.actor,
        created_at: nowIso,
      });
    }

    if (idemRef) {
      tx.set(idemRef, {
        idempotency_key: idempotencyKey,
        results,
        total_valor: totalValor,
        actor: input.actor,
        created_at: nowIso,
      });
    }

    return {
      idempotent_replay: false,
      results,
      total_valor: totalValor,
    };
  });
}
