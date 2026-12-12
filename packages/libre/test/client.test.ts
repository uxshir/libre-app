import { describe, expect, it } from 'vitest';
import { LibreLinkUpClient, parseLibreTime, toReading } from '../src/index.js';

function fakeFetch(routes: Record<string, (init: any) => { status?: number; body: unknown }>) {
  const calls: { url: string; init: any }[] = [];
  const f = (async (url: string, init: any) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.endsWith(k) || url === k);
    if (!key) throw new Error(`no route for ${url}`);
    const r = routes[key](init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const login = { status: 0, data: { user: { id: 'user-1' }, authTicket: { token: 'tok', expires: 1800000000 } } };

describe('LibreLinkUpClient', () => {
  it('follows a regional redirect and hashes the user id into Account-Id', async () => {
    let n = 0;
    const { f, calls } = fakeFetch({
      '/llu/auth/login': () => (n++ === 0 ? { body: { status: 0, data: { redirect: true, region: 'eu' } } } : { body: login }),
      '/llu/connections': () => ({ body: { status: 0, data: [{ patientId: 'p1', glucoseMeasurement: { ValueInMgPerDl: 142, TrendArrow: 4, FactoryTimestamp: '12/10/2026 1:39:12 PM' } }] } }),
    });
    const c = new LibreLinkUpClient({ fetch: f });
    const s = await c.login('a@b.c', 'pw');
    expect(s.baseUrl).toBe('https://api-eu.libreview.io');
    expect(s.accountId).toMatch(/^[0-9a-f]{64}$/);
    const conns = await c.connections();
    expect(conns[0].latest).toMatchObject({ value: 142, trend: 'rising' });
    const last = calls[calls.length - 1];
    expect(last.url).toBe('https://api-eu.libreview.io/llu/connections');
    expect(last.init.headers.authorization).toBe('Bearer tok');
    expect(last.init.headers['account-id']).toBe(s.accountId);
    expect(last.init.headers.version).toBe('4.16.0');
  });

  it('reports wrong password and pending terms clearly', async () => {
    const wrong = new LibreLinkUpClient({ fetch: fakeFetch({ '/llu/auth/login': () => ({ body: { status: 2, error: { message: 'bad' } } }) }).f });
    await expect(wrong.login('a', 'b')).rejects.toMatchObject({ kind: 'auth' });
    const terms = new LibreLinkUpClient({ fetch: fakeFetch({ '/llu/auth/login': () => ({ body: { status: 4, data: { step: { type: 'tou' } } } }) }).f });
    await expect(terms.login('a', 'b')).rejects.toMatchObject({ kind: 'terms' });
  });

  it('turns 401 into an auth error', async () => {
    const { f } = fakeFetch({ '/llu/auth/login': () => ({ body: login }), '/llu/connections': () => ({ status: 401, body: {} }) });
    const c = new LibreLinkUpClient({ fetch: f });
    await c.login('a', 'b');
    await expect(c.connections()).rejects.toMatchObject({ kind: 'auth' });
  });

  it('sorts graph history oldest first', async () => {
    const { f } = fakeFetch({
      '/llu/auth/login': () => ({ body: login }),
      '/graph': () => ({ body: { status: 0, data: { connection: { glucoseMeasurement: { ValueInMgPerDl: 100, TrendArrow: 3, FactoryTimestamp: '12/10/2026 1:00:00 PM' } }, graphData: [
        { ValueInMgPerDl: 120, FactoryTimestamp: '12/10/2026 12:45:00 PM' },
        { ValueInMgPerDl: 110, FactoryTimestamp: '12/10/2026 12:30:00 PM' },
      ] } } }),
    });
    const c = new LibreLinkUpClient({ fetch: f });
    await c.login('a', 'b');
    const g = await c.graph('p1');
    expect(g.history.map((r) => r.value)).toEqual([110, 120]);
    expect(g.latest?.trend).toBe('steady');
  });
});

describe('parsing', () => {
  it('parses LibreLinkUp timestamps as UTC', () => {
    expect(parseLibreTime('12/10/2026 1:39:12 PM').toISOString()).toBe('2026-12-10T13:39:12.000Z');
    expect(parseLibreTime('1/2/2026 12:05:00 AM').toISOString()).toBe('2026-01-02T00:05:00.000Z');
  });
  it('ignores readings with no value', () => {
    expect(toReading({})).toBeNull();
  });
});
