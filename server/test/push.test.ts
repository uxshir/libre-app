import { describe, expect, it } from 'vitest';
import type { Reading } from '@libre-app/libre';
import { acknowledge, DEFAULT_SETTINGS, EMPTY_STATE, evaluate, type EngineState } from '../src/engine.js';
import { cleanSub, sendPush, upsertSub, type PushSub } from '../src/push.js';

const t0 = Date.parse('2026-12-10T12:00:00Z');
const at = (min: number) => new Date(t0 + min * 60_000);
const r = (value: number, min: number): Reading => ({ value, at: at(min), trend: 'steady', isHigh: false, isLow: false });
const S = { ...DEFAULT_SETTINGS, escalateAfterMinutes: 2, repeatAfterMinutes: 30, smartQuiet: false };

function pushes(values: [number, number][], settings = S) {
  let state: EngineState = EMPTY_STATE;
  const out: { min: number; kind: string; repeat: boolean }[] = [];
  for (const [min, v] of values) {
    const e = evaluate(state, r(v, min), at(min), settings);
    state = e.state;
    for (const p of e.push) out.push({ min, kind: p.kind, repeat: p.repeat });
  }
  return { out, state };
}

describe('iPhone push tier', () => {
  it('pushes right away, before the Slack escalation delay', () => {
    expect(pushes([[0, 60], [1, 60], [2, 60]]).out).toEqual([{ min: 0, kind: 'low', repeat: false }]);
  });

  it('repeats on the repeat interval', () => {
    const { out } = pushes([[0, 250], [29, 250], [30, 250]]);
    expect(out).toEqual([{ min: 0, kind: 'high', repeat: false }, { min: 30, kind: 'high', repeat: true }]);
  });

  it('stops once acknowledged and when turned off', () => {
    const state = acknowledge(evaluate(EMPTY_STATE, r(60, 0), at(0), S).state, at(1));
    expect(evaluate(state, r(60, 40), at(40), S).push).toEqual([]);
    expect(pushes([[0, 60]], { ...S, push: false }).out).toEqual([]);
  });
});

const sub = (n: number): PushSub => ({ endpoint: `https://web.push.apple.com/${n}`, keys: { p256dh: 'p', auth: 'a' }, addedAt: '' });
const vapid = { publicKey: 'pub', privateKey: 'priv' };

describe('sendPush', () => {
  it('reports gone devices and fails only when none got it', async () => {
    const res = await sendPush(vapid, 'https://x', [sub(1), sub(2)], { title: 't', body: 'b' }, async (s) => {
      if (s.endpoint.endsWith('1')) throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
    expect(res.gone).toEqual(['https://web.push.apple.com/1']);
    await expect(sendPush(vapid, 'https://x', [sub(1)], { title: 't', body: 'b' }, async () => { throw Object.assign(new Error('x'), { statusCode: 410 }); }))
      .rejects.toMatchObject({ gone: ['https://web.push.apple.com/1'] });
  });

  it('accepts only real subscriptions and replaces the same device', () => {
    expect(cleanSub({ endpoint: 'http://x', keys: { p256dh: 'p', auth: 'a' } })).toBeNull();
    const s = cleanSub({ endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'p', auth: 'a' } })!;
    expect(upsertSub([sub(1), sub(2)], s).map((x) => x.endpoint)).toEqual(['https://web.push.apple.com/2', 'https://web.push.apple.com/1']);
  });
});
