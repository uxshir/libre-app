/** Daily glucose totals, kept on the volume. Tiny: one small object per day. */
export interface DayTotal { day: string; sum: number; count: number }

export const KEEP_DAYS = 90;
export const MIN_DAYS = 14;

/** Adds one reading to its day (UTC). Keeps the last KEEP_DAYS days. */
export function addToDays(days: DayTotal[], value: number, at: Date): DayTotal[] {
  const day = at.toISOString().slice(0, 10);
  const out = days.map((d) => (d.day === day ? { ...d, sum: d.sum + value, count: d.count + 1 } : d));
  if (!out.some((d) => d.day === day)) out.push({ day, sum: value, count: 1 });
  out.sort((a, b) => a.day.localeCompare(b.day));
  return out.slice(-KEEP_DAYS);
}

/** A day counts once it has enough readings to mean something (about 2 hours at 1-min polling). */
const FULL_DAY = 120;

/**
 * Estimated A1c (GMI, Bergenstal 2018): 3.31 + 0.02392 × mean mg/dL.
 * Needs MIN_DAYS days with data; before that, returns how far along it is.
 */
export function estimateA1c(days: DayTotal[]) {
  const used = days.filter((d) => d.count >= FULL_DAY);
  const n = used.length;
  if (n < MIN_DAYS) return { ready: false as const, days: n, need: MIN_DAYS };
  const mean = used.reduce((s, d) => s + d.sum, 0) / used.reduce((s, d) => s + d.count, 0);
  const pct = Math.round((3.31 + 0.02392 * mean) * 10) / 10;
  return { ready: true as const, days: n, pct, mmol: Math.round((pct - 2.15) * 10.929), mean: Math.round(mean) };
}
