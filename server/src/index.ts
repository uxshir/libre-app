import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { LibreLinkUpClient, type GraphResult } from '@libre-app/libre';
import { acknowledge, DEFAULT_SETTINGS, type AlertSettings, type Channel } from './engine.js';
import { loadConfig } from './config.js';
import { defaultSenders, pollOnce } from './poll.js';
import { FileStore } from './store.js';

const config = loadConfig();
const store = new FileStore(config.stateFile);
const client = new LibreLinkUpClient({ version: config.libre?.version, product: config.libre?.product, baseUrl: config.libre?.baseUrl });
const senders = defaultSenders(config);
const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
const WEB_ROOT = fileURLToPath(new URL('../../web/', import.meta.url));

// One poll at a time; the API shares the same store.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = chain.then(fn, fn);
  chain = next.catch(() => {});
  return next;
};

async function tick() {
  try {
    const r = await serial(() => pollOnce({ config, store, client, senders, log }));
    if (r.reading) log(`reading ${r.reading.value} ${r.reading.trend}`);
  } catch (e) {
    log(`poll failed: ${(e as Error).message}`);
  }
}

let graphCache: { at: number; data: GraphResult } | null = null;
async function graph(): Promise<GraphResult> {
  if (graphCache && Date.now() - graphCache.at < 60_000) return graphCache.data;
  const saved = await store.load();
  if (!saved.session || !saved.patientId) throw new Error('No reading yet. The server is still signing in.');
  client.useSession(saved.session);
  const data = await client.graph(saved.patientId);
  graphCache = { at: Date.now(), data };
  return data;
}

function authorized(req: IncomingMessage): boolean {
  if (!config.apiToken) return true;
  const got = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const want = Buffer.from(config.apiToken);
  return got.length === want.length && timingSafeEqual(got, want);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function body(req: IncomingMessage): Promise<any> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
};

async function serveStatic(path: string, res: ServerResponse) {
  const rel = normalize(path === '/' ? '/index.html' : path).replace(/^(\.\.[/\\])+/, '');
  const file = join(WEB_ROOT, rel);
  if (!file.startsWith(WEB_ROOT)) return json(res, 404, { error: 'Not found' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': rel === '/sw.js' ? 'no-cache' : 'public, max-age=300' });
    res.end(data);
  } catch {
    json(res, 404, { error: 'Not found' });
  }
}

function cleanSettings(input: any, current: AlertSettings): AlertSettings {
  const n = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && v >= lo && v <= hi ? v : d);
  const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    low: n(input.low, 40, 120, current.low),
    high: n(input.high, 120, 400, current.high),
    fallingFast: b(input.fallingFast, current.fallingFast),
    fallingFastRate: n(input.fallingFastRate, 1, 5, current.fallingFastRate),
    staleAfterMinutes: n(input.staleAfterMinutes, 0, 180, current.staleAfterMinutes),
    channels: { slack: b(input.channels?.slack, current.channels.slack), whatsapp: b(input.channels?.whatsapp, current.channels.whatsapp) },
    escalateAfterMinutes: n(input.escalateAfterMinutes, 0, 60, current.escalateAfterMinutes),
    smartQuiet: b(input.smartQuiet, current.smartQuiet),
    repeatAfterMinutes: n(input.repeatAfterMinutes, 5, 240, current.repeatAfterMinutes),
  };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (!url.pathname.startsWith('/api/')) return await serveStatic(url.pathname, res);
    if (!authorized(req)) return json(res, 401, { error: 'Wrong app password' });

    if (req.method === 'GET' && url.pathname === '/api/status') {
      const s = await store.load();
      return json(res, 200, {
        latest: s.latest, open: s.engine.open, settings: s.settings, events: s.events, lastError: s.lastError,
        channels: { slack: Boolean(config.slack), whatsapp: Boolean(config.whatsapp) },
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/graph') {
      const g = await graph();
      return json(res, 200, {
        latest: g.latest, sensorStartedAt: g.sensorStartedAt,
        history: g.history.map((r) => ({ value: r.value, at: r.at })),
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/ack') {
      await serial(async () => {
        const s = await store.load();
        s.engine = acknowledge(s.engine, new Date());
        await store.save(s);
      });
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/settings' && req.method === 'PUT') {
      const input = await body(req);
      const settings = await serial(async () => {
        const s = await store.load();
        s.settings = cleanSettings(input, s.settings ?? DEFAULT_SETTINGS);
        await store.save(s);
        return s.settings;
      });
      return json(res, 200, settings);
    }
    if (req.method === 'POST' && url.pathname === '/api/test') {
      const { channel } = await body(req);
      const send = senders[channel as Channel];
      if (!send) return json(res, 400, { error: `${channel} is not set up on the server` });
      await send('✅ Test from your glucose app. Alerts will arrive here.');
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    log(`api error: ${(e as Error).message}`);
    return json(res, 500, { error: (e as Error).message });
  }
});

server.listen(config.port, () => log(`listening on :${config.port}, polling every ${config.pollSeconds}s`));
tick();
setInterval(tick, config.pollSeconds * 1000);
