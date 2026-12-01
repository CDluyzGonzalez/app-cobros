import { Service } from '../types';
import { getContactGroupKey } from './whatsapp';
import { getDaysDiff } from './formatters';

export interface ClientCollectionGroup {
  key: string;
  cliente_id?: string;
  cliente_nombre: string;
  cliente_telefono: string;
  services: Service[];
  totalValor: number;
  minDiff: number;
  earliestDate: string;
  isCancelAlert: boolean;
  isPendingPayment: boolean;
  primaryStatus: Service['estado'];
}

const STATUS_PRIORITY: Record<string, number> = {
  CANCELACION_PENDIENTE: 1,
  VENCIDO: 2,
  EN_ESPERA: 3,
  PAGO_PENDIENTE: 4,
  RECORDATORIO_ENVIADO: 5,
  RENOVACION_PENDIENTE: 6,
  POR_VENCER: 7,
  ACTIVO: 8,
  CANCELADO: 9,
};

/**
 * Agrupa una lista de servicios por contacto/cliente calculando totales,
 * vencimiento más antiguo y estado prioritario.
 */
export function groupServicesByContact(servicesList: Service[]): ClientCollectionGroup[] {
  const groupsMap = new Map<string, ClientCollectionGroup>();

  for (const s of servicesList) {
    const key = getContactGroupKey(s.cliente_id, s.cliente_telefono, s.cliente_nombre);
    const sDiff = getDaysDiff(s.fecha_proximo_pago);
    const existing = groupsMap.get(key);

    if (existing) {
      existing.services.push(s);
      existing.totalValor += Number(s.valor) || 0;
      if (sDiff < existing.minDiff) {
        existing.minDiff = sDiff;
        existing.earliestDate = s.fecha_proximo_pago;
      }
      if (s.estado === 'CANCELACION_PENDIENTE') existing.isCancelAlert = true;
      if (s.estado === 'PAGO_PENDIENTE' || s.estado === 'EN_ESPERA') existing.isPendingPayment = true;

      const currentPrio = STATUS_PRIORITY[existing.primaryStatus] ?? 99;
      const newPrio = STATUS_PRIORITY[s.estado] ?? 99;
      if (newPrio < currentPrio) {
        existing.primaryStatus = s.estado;
      }
    } else {
      groupsMap.set(key, {
        key,
        cliente_id: s.cliente_id,
        cliente_nombre: s.cliente_nombre,
        cliente_telefono: s.cliente_telefono,
        services: [s],
        totalValor: Number(s.valor) || 0,
        minDiff: sDiff,
        earliestDate: s.fecha_proximo_pago,
        isCancelAlert: s.estado === 'CANCELACION_PENDIENTE',
        isPendingPayment: s.estado === 'PAGO_PENDIENTE' || s.estado === 'EN_ESPERA',
        primaryStatus: s.estado,
      });
    }
  }

  return Array.from(groupsMap.values());
}
