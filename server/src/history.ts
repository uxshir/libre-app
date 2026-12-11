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
 * Shown from the first day as preliminary; it counts as settled once MIN_DAYS full days are in.
 */
export function estimateA1c(days: DayTotal[]) {
  const withData = days.filter((d) => d.count > 0);
  if (!withData.length) return { pct: null, days: 0, preliminary: true, need: MIN_DAYS };
  const full = withData.filter((d) => d.count >= FULL_DAY).length;
  const mean = withData.reduce((s, d) => s + d.sum, 0) / withData.reduce((s, d) => s + d.count, 0);
  const pct = Math.round((3.31 + 0.02392 * mean) * 10) / 10;
  const readyOn = new Date(Date.parse(withData[0].day) + MIN_DAYS * 864e5).toISOString().slice(0, 10);
  return { pct, mmol: Math.round((pct - 2.15) * 10.929), mean: Math.round(mean), days: withData.length, preliminary: full < MIN_DAYS, need: MIN_DAYS, readyOn };
}
