import { getDaysDiff } from './formatters';

export interface ServiceItemSummary {
  plataforma: string;
  valor?: number;
  estado?: string;
}

const PAYMENT_KEY = import.meta.env.VITE_PAYMENT_KEY || '@cdg264';

export interface WhatsAppMessageParams {
  nombre: string;
  plataforma?: string;
  fecha?: string;
  valor?: number;
  telefono?: string;
  servicios?: ServiceItemSummary[];
}

/**
 * Formatea una lista de plataformas para el mensaje:
 * - 1 plataforma: "DISNEY+"
 * - 2 plataformas: "DISNEY+ y DGO"
 * - 3+ plataformas: "DISNEY+, DGO y NETFLIX"
 * - Repetidas: "NETFLIX (2)"
 */
export function formatPlatformsList(platforms: string[]): string {
  const validPlatforms = (platforms || []).map((p) => (p || '').trim()).filter(Boolean);
  if (validPlatforms.length === 0) return 'SERVICIO';

  const counts = new Map<string, number>();
  validPlatforms.forEach((p) => {
    const upper = p.toUpperCase();
    counts.set(upper, (counts.get(upper) || 0) + 1);
  });

  const formattedItems: string[] = [];
  counts.forEach((count, name) => {
    if (count > 1) {
      formattedItems.push(`${name} (${count})`);
    } else {
      formattedItems.push(name);
    }
  });

  if (formattedItems.length === 1) {
    return formattedItems[0];
  }
  if (formattedItems.length === 2) {
    return `${formattedItems[0]} y ${formattedItems[1]}`;
  }
  return `${formattedItems.slice(0, -1).join(', ')} y ${formattedItems[formattedItems.length - 1]}`;
}

/**
 * Determina el texto del día de vencimiento (ej: "hoy", "mañana", "15 de marzo")
 */
function formatExpirationDay(dateStr?: string): string {
  if (!dateStr) return 'hoy';
  const cleanDate = dateStr.split('T')[0];
  const parts = cleanDate.split('-');
  if (parts.length !== 3) return 'hoy';
  const [y, m, d] = parts.map(Number);
  const target = new Date(y, m - 1, d);
  const diff = getDaysDiff(dateStr);

  if (diff <= 0) return 'hoy';
  if (diff === 1) return 'mañana';

  try {
    return target.toLocaleDateString('es-CO', { day: 'numeric', month: 'long' });
  } catch {
    return `${d.toString().padStart(2, '0')}/${m.toString().padStart(2, '0')}/${y}`;
  }
}

/**
 * Mensaje de cobro formal solicitado:
 * Hola {nombre}
 * 
 * Te escribo porque tu servicio de *{PLATAFORMAS}* vence el día *{hoy/fecha}*.
 * 
 * El valor de la renovación es de *{valor_total}*.
 * ¿Deseas renovar?
 * 
 * Puedes realizar el pago por llave bre-b: @cdg264 y enviarme el comprobante por este medio.
 * 
 * ¡Gracias!
 */
export function generateCollectionMessage({
  nombre,
  plataforma,
  fecha,
  valor,
  servicios,
}: WhatsAppMessageParams): string {
  let platStr = (plataforma || 'Servicio').toUpperCase().trim();
  let finalVal = valor || 0;

  if (servicios && servicios.length > 0) {
    const activeList = servicios.filter((s) => s.estado !== 'CANCELADO');
    if (activeList.length > 0) {
      platStr = formatPlatformsList(activeList.map((s) => s.plataforma));
      finalVal = activeList.reduce((sum, s) => sum + (Number(s.valor) || 0), 0);
    }
  }

  const formattedVal = new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(finalVal);

  const cleanName = (nombre || 'Cliente').trim();
  const expDay = formatExpirationDay(fecha);

  return (
    `Hola ${cleanName}\n\n` +
    `Te escribo porque tu servicio de *${platStr}* vence el día *${expDay}*.\n\n` +
    `El valor de la renovación es de *${formattedVal}*.\n` +
    `¿Deseas renovar?\n\n` +
    `Puedes realizar el pago por llave bre-b: ${PAYMENT_KEY} y enviarme el comprobante por este medio.\n\n` +
    `¡Gracias!`
  );
}

/**
 * Mensaje para recordar después de 24h
 */
export function generateReminderMessage({
  nombre,
  plataforma,
  valor,
  servicios,
}: WhatsAppMessageParams): string {
  let platStr = (plataforma || 'Servicio').toUpperCase().trim();
  let finalVal = valor || 0;

  if (servicios && servicios.length > 0) {
    const activeList = servicios.filter((s) => s.estado !== 'CANCELADO');
    if (activeList.length > 0) {
      platStr = formatPlatformsList(activeList.map((s) => s.plataforma));
      finalVal = activeList.reduce((sum, s) => sum + (Number(s.valor) || 0), 0);
    }
  }

  const formattedVal = new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(finalVal);

  const cleanName = (nombre || 'Cliente').trim();

  return (
    `Hola ${cleanName}\n\n` +
    `Te recuerdo que tenemos pendiente el pago de la renovación de tu servicio de *${platStr}* (*${formattedVal}*).\n\n` +
    `Puedes realizar el pago por llave bre-b: ${PAYMENT_KEY} y enviarme el comprobante por este medio para poder confirmar y así continuar con el servicio.\n\n` +
    `¡Gracias!`
  );
}

/**
 * Detecta si el contacto es un nombre de usuario de WhatsApp (@usuario)
 */
export function isWhatsAppUsername(contacto: string): boolean {
  const clean = (contacto || '').trim();
  return clean.startsWith('@') && clean.length > 1;
}

/**
 * Genera una clave única de agrupación por cliente evitando que los dígitos
 * dentro de un @usuario (ej. @cd324 -> 324) colisionen con teléfonos reales u otros @usuario.
 */
export function getContactGroupKey(
  clienteId?: string,
  telefono?: string,
  nombre?: string
): string {
  if (clienteId) return `id_${clienteId}`;

  const clean = (telefono || '').trim();
  if (isWhatsAppUsername(clean)) {
    return `user_${clean.toLowerCase()}`;
  }

  const cleanPhone = clean.replace(/\D/g, '');
  if (cleanPhone) {
    return `phone_${cleanPhone}`;
  }

  return `name_${(nombre || '').trim().toLowerCase()}`;
}

/**
 * Determina si un servicio pertenece al mismo contacto/cliente.
 */
export function matchesClientContact(
  service: { cliente_id?: string; cliente_telefono?: string; cliente_nombre?: string },
  target: { clienteId?: string; telefono?: string; nombre?: string }
): boolean {
  if (target.clienteId && service.cliente_id && service.cliente_id === target.clienteId) {
    return true;
  }

  const targetContact = (target.telefono || '').trim();
  const serviceContact = (service.cliente_telefono || '').trim();

  if (targetContact && serviceContact) {
    const targetIsUser = isWhatsAppUsername(targetContact);
    const serviceIsUser = isWhatsAppUsername(serviceContact);

    if (targetIsUser || serviceIsUser) {
      if (targetIsUser && serviceIsUser) {
        return targetContact.toLowerCase() === serviceContact.toLowerCase();
      }
      return false;
    }

    const cleanTargetPhone = targetContact.replace(/\D/g, '');
    const cleanServicePhone = serviceContact.replace(/\D/g, '');
    if (cleanTargetPhone && cleanServicePhone && cleanTargetPhone === cleanServicePhone) {
      return true;
    }
  }

  const cleanTargetName = (target.nombre || '').trim().toLowerCase();
  const cleanServiceName = (service.cliente_nombre || '').trim().toLowerCase();
  return Boolean(cleanTargetName && cleanServiceName && cleanTargetName === cleanServiceName);
}

/**
 * Detecta si el dispositivo actual es móvil (iOS / Android)
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
}

/**
 * Genera la URL para abrir el chat directo por username (wa.me/usuario)
 */
export function createWhatsAppDirectUsernameUrl(telefono: string, mensaje: string): string {
  const username = (telefono || '').trim().replace(/^@+/, '');
  const encodedMsg = encodeURIComponent(mensaje);
  return `https://wa.me/${encodeURIComponent(username)}?text=${encodedMsg}`;
}

/**
 * Genera la URL para abrir WhatsApp Web o App móvil
 */
export function createWhatsAppUrl(telefono: string, mensaje: string): string {
  const clean = (telefono || '').trim();
  const encodedMsg = encodeURIComponent(mensaje);

  // 1. Si es nombre de usuario de WhatsApp (@usuario)
  // En móviles (especialmente iOS), api.whatsapp.com/send?text= sin número arroja error de conexión,
  // por lo que usamos el esquema nativo whatsapp://send?text= para abrir el selector de chats.
  if (isWhatsAppUsername(clean)) {
    return isMobileDevice()
      ? `whatsapp://send?text=${encodedMsg}`
      : `https://api.whatsapp.com/send?text=${encodedMsg}`;
  }

  // 2. Si es número telefónico tradicional
  const cleanPhone = clean.replace(/\D/g, '');
  if (cleanPhone) {
    // Si tiene 10 dígitos e inicia con 3 (móvil colombiano), anteponer 57
    const finalPhone = cleanPhone.length === 10 && cleanPhone.startsWith('3') 
      ? `57${cleanPhone}` 
      : cleanPhone;

    return `https://wa.me/${finalPhone}?text=${encodedMsg}`;
  }

  // Fallback si no tiene teléfono registrado
  return isMobileDevice()
    ? `whatsapp://send?text=${encodedMsg}`
    : `https://api.whatsapp.com/send?text=${encodedMsg}`;
}
