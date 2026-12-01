import { advanceFixedMonthDate, safeGetDaysDifference } from '../utils/dates.js';

export interface BatchPaymentItemInput {
  servicio_id: string;
  valor?: number;
  cycles?: number;
}

export interface PaymentTransitionResult {
  servicio_id: string;
  cliente_id: string;
  cliente_nombre: string;
  plataforma: string;
  perfil: string;
  valor: number;
  cycles: number;
  dia_ancla: number;
  fecha_ciclo_anterior: string;
  fecha_proximo_pago: string;
  estado_resultante: 'ACTIVO' | 'VENCIDO';
  still_overdue: boolean;
  next_version: number;
}

export class PaymentServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'PaymentServiceError';
    this.statusCode = statusCode;
  }
}

/**
 * Función pura de dominio: calcula el nuevo vencimiento, estado resultante y versión
 * para un servicio al registrar N ciclos de pago, respetando siempre el Día Ancla Fijo.
 */
export function calculatePaymentTransition(params: {
  servicio_id: string;
  srv: Record<string, unknown>;
  cliente_nombre: string;
  valorOverride?: number;
  cycles?: number;
  todayStr: string;
}): PaymentTransitionResult {
  const { servicio_id, srv, cliente_nombre, valorOverride, todayStr } = params;
  const cycles = Math.max(1, Math.min(12, Math.floor(Number(params.cycles) || 1)));

  const rawDueDate =
    typeof srv.fecha_proximo_pago === 'string' && srv.fecha_proximo_pago.trim()
      ? srv.fecha_proximo_pago.split('T')[0].trim()
      : todayStr;

  const parsedAnchorFromDate = Number(rawDueDate.split('-')[2]);
  const diaAncla =
    Number(srv.dia_ancla) ||
    (Number.isInteger(parsedAnchorFromDate) && parsedAnchorFromDate > 0 ? parsedAnchorFromDate : 1);

  const computedNextDate = advanceFixedMonthDate(rawDueDate, diaAncla, cycles);
  const diffFromToday = safeGetDaysDifference(computedNextDate, todayStr);
  const stillOverdue = diffFromToday !== null && diffFromToday < 0;
  const estadoResultante: 'ACTIVO' | 'VENCIDO' = stillOverdue ? 'VENCIDO' : 'ACTIVO';

  const baseValue = Number(srv.valor) || 0;
  const paidValue = valorOverride !== undefined ? valorOverride : baseValue * cycles;
  const currentVersion = Number(srv.version) || 1;

  return {
    servicio_id,
    cliente_id: String(srv.cliente_id || ''),
    cliente_nombre: cliente_nombre || 'Cliente',
    plataforma: String(srv.plataforma || 'Servicio'),
    perfil: String(srv.perfil || ''),
    valor: paidValue,
    cycles,
    dia_ancla: diaAncla,
    fecha_ciclo_anterior: rawDueDate,
    fecha_proximo_pago: computedNextDate,
    estado_resultante: estadoResultante,
    still_overdue: stillOverdue,
    next_version: currentVersion + 1,
  };
}
