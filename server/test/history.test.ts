import { describe, expect, it } from 'vitest';
import { addToDays, estimateA1c, type DayTotal } from '../src/history.js';

describe('daily history and estimated A1c', () => {
  it('adds readings to their day and keeps 90 days', () => {
    let d: DayTotal[] = [];
    d = addToDays(d, 100, new Date('2026-12-10T10:00:00Z'));
    d = addToDays(d, 200, new Date('2026-12-10T11:00:00Z'));
    d = addToDays(d, 150, new Date('2026-12-11T01:00:00Z'));
    expect(d).toEqual([{ day: '2026-12-10', sum: 300, count: 2 }, { day: '2026-12-11', sum: 150, count: 1 }]);
    const many = Array.from({ length: 100 }, (_, i) => ({ day: `2026-01-${String(i).padStart(3, '0')}`, sum: 1, count: 1 }));
    expect(addToDays(many, 1, new Date('2027-01-01T00:00:00Z'))).toHaveLength(90);
  });

  it('waits for 14 full days, then gives GMI', () => {
    const day = (i: number, mean: number): DayTotal => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, sum: mean * 1440, count: 1440 });
    expect(estimateA1c(Array.from({ length: 5 }, (_, i) => day(i, 140)))).toEqual({ ready: false, days: 5, need: 14 });
    const r = estimateA1c(Array.from({ length: 14 }, (_, i) => day(i, 140)));
    expect(r).toMatchObject({ ready: true, days: 14, pct: 6.7, mean: 140, mmol: 50 });
  });

  it('ignores days with too few readings', () => {
    expect(estimateA1c([{ day: '2026-11-01', sum: 100, count: 1 }])).toEqual({ ready: false, days: 0, need: 14 });
  });
});
