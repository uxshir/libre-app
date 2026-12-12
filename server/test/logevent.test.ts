import { describe, it, expect } from 'vitest';
import { logEvent } from '../src/poll.js';
import { EMPTY } from '../src/store.js';

describe('logEvent', () => {
  it('joins the escalation step into the same row', () => {
    const s = structuredClone(EMPTY);
    const t = new Date('2026-12-11T12:00:00Z');
    logEvent(s, t, 'stale', 'No new reading', ['iphone']);
    logEvent(s, new Date(t.getTime() + 2 * 60_000), 'stale', 'No new reading', ['slack']);
    expect(s.events).toHaveLength(1);
    expect(s.events[0].channels).toEqual(['iphone', 'slack']);
  });
  it('starts a new row for a repeat later on', () => {
    const s = structuredClone(EMPTY);
    const t = new Date('2026-12-11T12:00:00Z');
    logEvent(s, t, 'low', 'Low', ['iphone']);
    logEvent(s, new Date(t.getTime() + 30 * 60_000), 'low', 'Low', ['iphone']);
    expect(s.events).toHaveLength(2);
  });
});
