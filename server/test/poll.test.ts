import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LibreError, type LibreLinkUpClient } from '@libre-app/libre';
import { pollOnce } from '../src/poll.js';
import { FileStore } from '../src/store.js';
import type { Config } from '../src/config.js';

const config: Config = { libre: { email: 'a', password: 'b' }, pollSeconds: 60, stateFile: '', port: 0, slack: null, slackApp: null, whatsapp: null };

function fakeClient(values: number[], opts: { failAuthOnce?: boolean } = {}) {
  let i = 0, logins = 0, failed = false;
  const client = {
    async login() { logins++; return { token: 't', accountId: 'x', baseUrl: 'u', expiresAt: null }; },
    useSession() {},
    async connections() {
      if (opts.failAuthOnce && !failed) { failed = true; throw new LibreError('expired', 'auth', 401); }
      const v = values[Math.min(i++, values.length - 1)];
      return [{ patientId: 'p', firstName: '', lastName: '', targetLow: 70, targetHigh: 180, latest: { value: v, at: new Date(now), trend: 'steady', isHigh: false, isLow: false } }];
    },
  } as unknown as LibreLinkUpClient;
  return { client, logins: () => logins };
}
let now = Date.parse('2026-12-10T12:00:00Z');

describe('pollOnce', () => {
  it('signs in, reads, sends a due alert, and remembers it was sent', async () => {
    const store = new FileStore(join(await mkdtemp(join(tmpdir(), 'llu-')), 'state.json'));
    const s = await store.load();
    s.settings.escalateAfterMinutes = 0;
    await store.save(s);
    const sent: string[] = [];
    const { client, logins } = fakeClient([55, 55]);
    const senders = { slack: async (t: string) => { sent.push(`slack:${t}`); }, whatsapp: async (t: string) => { sent.push(`wa:${t}`); } };
    now = Date.parse('2026-12-10T12:00:00Z');
    await pollOnce({ config, store, client, senders, now: () => new Date(now) });
    now += 60_000;
    await pollOnce({ config, store, client, senders, now: () => new Date(now) });
    expect(sent).toEqual(['slack:🔴 Low: 55 mg/dL', 'wa:🔴 Low: 55 mg/dL']);
    expect(logins()).toBe(1);
    const saved = await store.load();
    expect(saved.events[0]).toMatchObject({ kind: 'low' });
    expect(saved.latest?.value).toBe(55);
  });

  it('retries next poll if every channel failed', async () => {
    const store = new FileStore(join(await mkdtemp(join(tmpdir(), 'llu-')), 'state.json'));
    const s = await store.load();
    s.settings.escalateAfterMinutes = 0;
    await store.save(s);
    let fail = true;
    const sent: string[] = [];
    const senders = { slack: async (t: string) => { if (fail) throw new Error('down'); sent.push(t); } };
    const { client } = fakeClient([50]);
    const r1 = await pollOnce({ config, store, client, senders, now: () => new Date(now) });
    expect(r1.errors).toEqual(['slack: down']);
    fail = false;
    now += 60_000;
    await pollOnce({ config, store, client, senders, now: () => new Date(now) });
    expect(sent).toHaveLength(1);
  });

  it('runs without sensor credentials and says what is missing', async () => {
    const store = new FileStore(join(await mkdtemp(join(tmpdir(), 'llu-')), 'state.json'));
    const { client } = fakeClient([120]);
    const r = await pollOnce({ config: { ...config, libre: null }, store, client, senders: {}, now: () => new Date(now) });
    expect(r.errors[0]).toMatch(/LIBRE_EMAIL/);
  });

  it('signs in again when the token is rejected', async () => {
    const store = new FileStore(join(await mkdtemp(join(tmpdir(), 'llu-')), 'state.json'));
    const { client, logins } = fakeClient([120], { failAuthOnce: true });
    const r = await pollOnce({ config, store, client, senders: {}, now: () => new Date(now) });
    expect(r.reading?.value).toBe(120);
    expect(logins()).toBe(2);
  });
});
