const COLOMBIA_TZ = 'America/Bogota';

/**
 * Retorna la fecha actual en Colombia (America/Bogota, UTC-5) con formato YYYY-MM-DD.
 */
export function getTodayColombiaIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: COLOMBIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Retorna fecha, hora y minuto actuales en Colombia (America/Bogota).
 */
export function getColombiaTimeParts(now: Date = new Date()): {
  dateIso: string;
  hour: string;
  minute: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: COLOMBIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value || '00';

  const hourNum = Number(get('hour')) % 24;
  return {
    dateIso: `${get('year')}-${get('month')}-${get('day')}`,
    hour: String(hourNum).padStart(2, '0'),
    minute: get('minute'),
  };
}

/**
 * Formatea una fecha a string YYYY-MM-DD.
 */
export function formatDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parsea un string YYYY-MM-DD a componentes numéricos validados.
 */
function parseIsoParts(dateStr: string): { year: number; month: number; day: number } {
  const clean = (dateStr || '').split('T')[0].trim();
  const segments = clean.split('-').map(Number);
  if (segments.length !== 3 || segments.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error(`Fecha inválida: "${dateStr}"`);
  }
  const [year, month, day] = segments;
  return { year, month, day };
}

/**
 * Parsea un string YYYY-MM-DD a objeto Date local sin desajuste de zona horaria.
 */
export function parseDateIso(dateStr: string): Date {
  const { year, month, day } = parseIsoParts(dateStr);
  return new Date(year, month - 1, day);
}

/**
 * REGLA DEL DÍA ANCLA FIJO:
 * Avanza exactamente N meses calendario (por defecto 1) respetando el día del mes original.
 * Si el día no existe (ej: 31 de abril), lo ajusta al último día válido de ese mes (30 de abril).
 */
export function advanceFixedMonthDate(
  currentScheduledDateStr: string,
  diaAncla: number,
  cycles: number = 1
): string {
  const safeCycles = Math.max(1, Math.min(24, Math.floor(Number(cycles) || 1)));
  const { year, month } = parseIsoParts(currentScheduledDateStr);
  const totalMonths = (year * 12 + (month - 1)) + safeCycles;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (totalMonths % 12) + 1; // 1..12

  const daysInNextMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const safeAnchor = Math.max(1, Math.min(31, Number(diaAncla) || 1));
  const adjustedDay = Math.min(safeAnchor, daysInNextMonth);

  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(adjustedDay).padStart(2, '0')}`;
}

/**
 * Avanza exactamente 1 mes respetando el día ancla fijo.
 */
export function getNextFixedMonthDate(currentScheduledDateStr: string, diaAncla: number): string {
  return advanceFixedMonthDate(currentScheduledDateStr, diaAncla, 1);
}

/**
 * Calcula la diferencia en días entre targetDateStr y baseDateIso (target - base).
 * Usa Date.UTC para evitar sesgos de zona horaria del servidor.
 */
export function getDaysDifference(targetDateStr: string, baseDateIso: string = getTodayColombiaIso()): number {
  const target = parseIsoParts(targetDateStr);
  const base = parseIsoParts(baseDateIso);

  const targetUtc = Date.UTC(target.year, target.month - 1, target.day);
  const baseUtc = Date.UTC(base.year, base.month - 1, base.day);
  return Math.round((targetUtc - baseUtc) / (1000 * 60 * 60 * 24));
}

/**
 * Versión segura de getDaysDifference: retorna null si alguna fecha es vacía o inválida
 * en lugar de lanzar excepción y tumbar endpoints completos.
 */
export function safeGetDaysDifference(
  targetDateStr: string | undefined | null,
  baseDateIso: string = getTodayColombiaIso()
): number | null {
  if (!targetDateStr) return null;
  try {
    return getDaysDifference(targetDateStr, baseDateIso);
  } catch {
    return null;
  }
}

/**
 * Compara dos plataformas considerando variaciones de nombre.
 */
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
