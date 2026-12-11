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
  /** About 3 h of readings for the sparkline: [minutes before `at`, value]. */
  spark: [number, number][];
}

export function widgetData(latest: { value: number; at: string; trend: string } | null, recent: { value: number; at: string }[], settings: AlertSettings): WidgetData {
  if (!latest) return { value: null, at: null, trend: 'unknown', delta15: null, low: settings.low, high: settings.high, spark: [] };
  const t = Date.parse(latest.at);
  const window = recent.filter((p) => t - Date.parse(p.at) <= 3 * 36e5 && Date.parse(p.at) <= t);
  const base = [...window].reverse().find((p) => t - Date.parse(p.at) >= 14 * 6e4);
  return {
    value: latest.value,
    at: latest.at,
    trend: latest.trend,
    delta15: base ? Math.round(latest.value - base.value) : null,
    low: settings.low,
    high: settings.high,
    spark: window.map((p) => [Math.round((t - Date.parse(p.at)) / 6e4), p.value]),
  };
}
