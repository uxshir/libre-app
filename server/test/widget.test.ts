import { describe, expect, it } from 'vitest';
import { widgetData, widgetKey } from '../src/widget.js';
import { DEFAULT_SETTINGS } from '../src/engine.js';

const at = (m: number) => new Date(Date.UTC(2026, 11, 11, 5, 0) + m * 6e4).toISOString();

describe('widget', () => {
  it('derives a stable key that is not the password', () => {
    expect(widgetKey('secret')).toBe(widgetKey('secret'));
    expect(widgetKey('secret')).not.toContain('secret');
    expect(widgetKey('secret')).toHaveLength(32);
    expect(widgetKey('other')).not.toBe(widgetKey('secret'));
  });
  it('gives value, 15-min change, a 12 h sparkline per 5 min, time in range and average', () => {
    const recent = [{ value: 50, at: at(-800) }, { value: 60, at: at(-21) }, { value: 70, at: at(-20) }, { value: 71, at: at(-19) }, { value: 80, at: at(-15) }, { value: 190, at: at(0) }];
    const d = widgetData({ value: 190, at: at(0), trend: 'rising' }, recent, DEFAULT_SETTINGS);
    expect(d.delta15).toBe(110);
    expect(d.spark.map((p) => p[1])).toEqual([60, 71, 80, 190]);
    expect(d.timeInRange).toBe(60);
    expect(d.average).toBe(94);
    expect(widgetData(null, [], DEFAULT_SETTINGS).value).toBeNull();
  });
  it('derives the arrow from the same 15-min change it shows', () => {
    const d = widgetData({ value: 120, at: at(0), trend: 'steady' }, [{ value: 136, at: at(-15) }, { value: 120, at: at(0) }], DEFAULT_SETTINGS);
    expect(d.delta15).toBe(-16);
    expect(d.trend).toBe('falling');
  });
});
