import { describe, expect, it } from 'vitest';
import type { Reading } from '@libre-app/libre';
import { acknowledge, DEFAULT_SETTINGS, EMPTY_STATE, evaluate, type EngineState } from '../src/engine.js';

const t0 = Date.parse('2026-12-10T12:00:00Z');
const at = (min: number) => new Date(t0 + min * 60_000);
const r = (value: number, min: number, trend: Reading['trend'] = 'steady'): Reading => ({ value, at: at(min), trend, isHigh: false, isLow: false });
const S = { ...DEFAULT_SETTINGS, escalateAfterMinutes: 2, repeatAfterMinutes: 30 };

function run(values: [number, number, Reading['trend']?][], settings = S) {
  let state: EngineState = EMPTY_STATE;
  const sends: { min: number; kind: string; repeat: boolean }[] = [];
  for (const [min, v, trend] of values) {
    const e = evaluate(state, r(v, min, trend), at(min), settings);
    state = e.state;
    for (const s of e.send) sends.push({ min, kind: s.kind, repeat: s.repeat });
  }
  return { state, sends };
}

describe('evaluate', () => {
  it('sends nothing while in range', () => {
    expect(run([[0, 120], [1, 125], [2, 130]]).sends).toEqual([]);
  });

  it('waits for the escalation delay, then sends low to every channel once', () => {
    const { sends } = run([[0, 65], [1, 64], [2, 63], [3, 62]]);
    expect(sends).toEqual([{ min: 2, kind: 'low', repeat: false }]);
  });

  it('sends right away when escalation is 0', () => {
    const { sends } = run([[0, 200]], { ...S, escalateAfterMinutes: 0 });
    expect(sends).toEqual([{ min: 0, kind: 'high', repeat: false }]);
  });

  it('does not send once acknowledged on the phone', () => {
    let state = evaluate(EMPTY_STATE, r(60, 0), at(0), S).state;
    state = acknowledge(state, at(1));
    expect(evaluate(state, r(60, 2), at(2), S).send).toEqual([]);
  });

  it('repeats after the repeat interval while still low and not recovering', () => {
    const vals: [number, number][] = [];
    for (let m = 0; m <= 33; m++) vals.push([m, 60 - Math.min(m, 5) * 0.2]);
    const { sends } = run(vals);
    expect(sends.map((s) => [s.min, s.repeat])).toEqual([[2, false], [32, true]]);
  });

  it('smart quiet skips the repeat when already recovering', () => {
    const vals: [number, number][] = [];
    for (let m = 0; m <= 33; m++) vals.push([m, m < 20 ? 55 : 55 + (m - 20)]);
    const { sends } = run(vals);
    expect(sends.map((s) => s.min)).toEqual([2]);
    const loud = run(vals, { ...S, smartQuiet: false });
    expect(loud.sends.map((s) => s.min)).toEqual([2, 32]);
  });

  it('detects falling fast from the trend arrow or the rate', () => {
    expect(run([[0, 150, 'fallingFast'], [2, 140, 'fallingFast']]).sends.map((s) => s.kind)).toEqual(['fallingFast']);
    const byRate = run([[0, 160], [5, 145], [10, 130]]);
    expect(byRate.sends.map((s) => s.kind)).toContain('fallingFast');
  });

  it('fires stale when the latest reading is old', () => {
    const e = evaluate(EMPTY_STATE, r(120, 0), at(25), { ...S, escalateAfterMinutes: 0 });
    expect(e.send.map((s) => s.kind)).toEqual(['stale']);
  });

  it('waits the full stale window when there has never been a reading', () => {
    let st = evaluate(EMPTY_STATE, null, at(0), S).state;
    expect(evaluate(st, null, at(5), S).send).toEqual([]);
    expect(evaluate(st, null, at(20), S).send.map((x) => x.kind)).toEqual(['stale']);
  });

  it('resolves alerts once back in range and starts fresh next time', () => {
    let { state } = run([[0, 60], [2, 60]]);
    const back = evaluate(state, r(90, 3), at(3), S);
    expect(back.resolved).toEqual(['low']);
    expect(back.state.open).toEqual({});
  });

  it('sends to enabled channels only', () => {
    const e = evaluate(EMPTY_STATE, r(50, 0), at(0), { ...S, escalateAfterMinutes: 0, channels: { slack: true, whatsapp: false } });
    expect(e.send[0].channels).toEqual(['slack']);
  });
});
