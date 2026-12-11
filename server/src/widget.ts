import { createHmac } from 'node:crypto';
import type { AlertSettings } from './engine.js';

/** Read-only key for the home screen widget, derived from API_TOKEN so there's no extra secret to manage. */
export const widgetKey = (apiToken: string) => createHmac('sha256', apiToken).update('sweetspot-widget').digest('hex').slice(0, 32);

export interface WidgetData {
  value: number | null;
  at: string | null;
  trend: string;
  delta15: number | null;
  low: number;
  high: number;
  /** Up to 12 h of readings, one per 5 minutes: [epoch ms, value]. */
  spark: [number, number][];
  /** Over the same 12 h. */
  timeInRange: number | null;
  average: number | null;
}

export const trendFromRate = (r: number) => (r <= -2 ? 'fallingFast' : r <= -1 ? 'falling' : r >= 2 ? 'risingFast' : r >= 1 ? 'rising' : 'steady');

export function widgetData(latest: { value: number; at: string; trend: string } | null, recent: { value: number; at: string }[], settings: AlertSettings): WidgetData {
  const empty = { value: null, at: null, trend: 'unknown', delta15: null, low: settings.low, high: settings.high, spark: [], timeInRange: null, average: null };
  if (!latest) return empty;
  const t = Date.parse(latest.at);
  const window = recent.filter((p) => t - Date.parse(p.at) <= 12 * 36e5 && Date.parse(p.at) <= t);
  const base = [...window].reverse().find((p) => t - Date.parse(p.at) >= 14 * 6e4);
  // One point per 5 minutes keeps the reply small; always keep the newest.
  const spark: [number, number][] = [];
  let lastSlot = -1;
  for (const p of window) {
    const ms = Date.parse(p.at), slot = Math.floor(ms / 3e5);
    if (slot === lastSlot) spark[spark.length - 1] = [ms, p.value];
    else spark.push([ms, p.value]);
    lastSlot = slot;
  }
  const n = window.length;
  return {
    value: latest.value,
    at: latest.at,
    // Arrow and words follow the same 15-min change the widget shows, so "-16" never sits next to "Steady".
    trend: base ? trendFromRate((latest.value - base.value) / ((t - Date.parse(base.at)) / 6e4)) : latest.trend,
    delta15: base ? Math.round(latest.value - base.value) : null,
    low: settings.low,
    high: settings.high,
    spark,
    timeInRange: n ? Math.round((window.filter((p) => p.value >= settings.low && p.value <= settings.high).length / n) * 100) : null,
    average: n ? Math.round(window.reduce((s, p) => s + p.value, 0) / n) : null,
  };
}
