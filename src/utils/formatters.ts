export function formatCOP(num: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(num || 0);
}

export function getTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDaysDiff(dateStr: string): number {
  if (!dateStr) return 0;
  const cleanDate = dateStr.split('T')[0];
  const parts = cleanDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return 0;
  const [y, m, d] = parts;
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Regla del Día Ancla Fijo: avanza exactamente N meses calendario preservando el día ancla.
 */
export function advanceFixedMonthDate(
  currentScheduledDateStr: string,
  diaAncla?: number,
  cycles: number = 1
): string {
  const safeCycles = Math.max(1, Math.min(24, Math.floor(Number(cycles) || 1)));
  const clean = (currentScheduledDateStr || getTodayIso()).split('T')[0];
  const parts = clean.split('-').map(Number);
  const year = parts[0] || new Date().getFullYear();
  const month = parts[1] || new Date().getMonth() + 1;
  const anchor = diaAncla || parts[2] || 1;

  const totalMonths = year * 12 + (month - 1) + safeCycles;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (totalMonths % 12) + 1;

  const daysInNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const safeAnchor = Math.max(1, Math.min(31, anchor));
  const adjustedDay = Math.min(safeAnchor, daysInNextMonth);

  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(adjustedDay).padStart(2, '0')}`;
}

/**
 * Regla del Día Ancla Fijo: avanza exactamente 1 mes calendario preservando el día ancla.
 */
export function getNextFixedMonthDate(currentScheduledDateStr: string, diaAncla?: number): string {
  return advanceFixedMonthDate(currentScheduledDateStr, diaAncla, 1);
}

/**
 * Calcula cuántos ciclos mensuales se requieren para que la fecha resultante sea posterior a hoy.
 */
export function getCyclesToCatchUp(currentScheduledDateStr: string, diaAncla?: number, todayIso: string = getTodayIso()): number {
  for (let c = 1; c <= 12; c++) {
    const nextDate = advanceFixedMonthDate(currentScheduledDateStr, diaAncla, c);
    if (nextDate > todayIso) {
      return c;
    }
  }
  return 1;
}

export function isSamePlatform(platA: string, platB: string): boolean {
  const a = (platA || '').toLowerCase().trim();
  const b = (platB || '').toLowerCase().trim();
  if (!a || !b) return false;
  if (a === b) return true;

  const cleanA = a.replace(/[^a-z0-9]/g, '');
  const cleanB = b.replace(/[^a-z0-9]/g, '');
  if (cleanA && cleanB && cleanA === cleanB) return true;

  if (a.includes('netflix') && b.includes('netflix')) return true;
  if (a.includes('disney') && b.includes('disney')) return true;
  if ((a.includes('prime') || a.includes('amazon')) && (b.includes('prime') || b.includes('amazon'))) return true;
  if ((a.includes('max') || a.includes('hbo')) && (b.includes('max') || b.includes('hbo'))) return true;
  if (a.includes('spotify') && b.includes('spotify')) return true;
  if (a.includes('apple') && b.includes('apple')) return true;
  if (a.includes('canva') && b.includes('canva')) return true;
  if ((a.includes('directv') || a.includes('dgo')) && (b.includes('directv') || b.includes('dgo'))) return true;
  if (a.includes('paramount') && b.includes('paramount')) return true;
  if (a.includes('youtube') && b.includes('youtube')) return true;
  if (a.includes('crunchyroll') && b.includes('crunchyroll')) return true;

  if (cleanA.length >= 4 && cleanB.length >= 4) {
    if (cleanA.includes(cleanB) || cleanB.includes(cleanA)) return true;
  }

  return false;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}
