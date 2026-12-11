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
  it('gives value, 15-min change and a 3 h sparkline', () => {
    const recent = [{ value: 50, at: at(-200) }, { value: 70, at: at(-20) }, { value: 80, at: at(-15) }, { value: 95, at: at(0) }];
    const d = widgetData({ value: 95, at: at(0), trend: 'rising' }, recent, DEFAULT_SETTINGS);
    expect(d.delta15).toBe(15);
    expect(d.spark).toEqual([[20, 70], [15, 80], [0, 95]]);
    expect(widgetData(null, [], DEFAULT_SETTINGS).value).toBeNull();
  });
});
