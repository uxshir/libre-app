import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { LibreLinkUpClient, type GraphResult } from '@libre-app/libre';
import { acknowledge, DEFAULT_SETTINGS, type AlertSettings, type Channel } from './engine.js';
import { loadConfig } from './config.js';
import { defaultSenders, mergeHistory, pollOnce } from './poll.js';
import { FileStore } from './store.js';
import { widgetData, widgetKey } from './widget.js';
import { estimateA1c } from './history.js';
import { cleanSub, makeVapid, sendPush, TITLES, upsertSub, type PushMessage } from './push.js';
import type { Outgoing } from './engine.js';
import type { Saved } from './store.js';
import { finishInstall, installUrl, OAuthStates, revoke, sendDm, upsertInstall } from './slackApp.js';

const config = loadConfig();
const store = new FileStore(config.stateFile);
const client = new LibreLinkUpClient({ version: config.libre?.version, product: config.libre?.product, baseUrl: config.libre?.baseUrl });
const senders = defaultSenders(config, async () => (await store.load()).slackInstalls ?? []);
const oauthStates = new OAuthStates();
const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);
const WEB_ROOT = fileURLToPath(new URL('../../web/', import.meta.url));

// One poll at a time; the API shares the same store.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = chain.then(fn, fn);
  chain = next.catch(() => {});
  return next;
};

const pushSubject = config.slackApp?.publicUrl || process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'https://sweetspot.app');

/** Signing keys for web push, made once and kept in the state file. */
async function vapid() {
  return serial(async () => {
    const s = await store.load();
    if (!s.vapid) {
      s.vapid = makeVapid();
      await store.save(s);
    }
    return s.vapid;
  });
}

async function pushTo(saved: Saved, msg: PushMessage) {
  if (!saved.vapid) throw new Error('Push keys are missing');
  try {
    const { gone } = await sendPush(saved.vapid, pushSubject, saved.pushSubs ?? [], msg);
    if (gone.length) saved.pushSubs = saved.pushSubs.filter((p) => !gone.includes(p.endpoint));
  } catch (e) {
    const gone = (e as { gone?: string[] }).gone ?? [];
    if (gone.length) saved.pushSubs = saved.pushSubs.filter((p) => !gone.includes(p.endpoint));
    throw e;
  }
}

const pusher = (out: Outgoing, saved: Saved) =>
  pushTo(saved, { title: TITLES[out.kind] ?? 'Sweetspot', body: out.text.replace(/^\S+\s/, ''), tag: out.kind, url: '/?ack=1' });

async function tick() {
  try {
    const r = await serial(() => pollOnce({ config, store, client, senders, log, pusher }));
    if (r.reading) log(`reading ${r.reading.value} ${r.reading.trend} taken ${r.reading.at.toISOString()}`);
  } catch (e) {
    log(`poll failed: ${(e as Error).message}`);
  }
}

let graphCache: { at: number; data: GraphResult } | null = null;
let lastManualPoll = 0;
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

/** The widget key opens only GET /api/widget. */
function widgetAuthorized(req: IncomingMessage, url: URL): boolean {
  if (authorized(req)) return true;
  if (!config.apiToken) return false;
  const got = Buffer.from(String(req.headers.authorization ?? '').replace(/^Bearer /, '') || url.searchParams.get('key') || '');
  const want = Buffer.from(widgetKey(config.apiToken));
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
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': (['/sw.js', '/widget.js', '/widget-render.js', '/manifest.webmanifest'].includes(rel) || extname(file) === '.html') ? 'no-cache' : 'public, max-age=300' });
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
    push: b(input.push, current.push ?? true),
    escalateAfterMinutes: n(input.escalateAfterMinutes, 0, 60, current.escalateAfterMinutes),
    smartQuiet: b(input.smartQuiet, current.smartQuiet),
    repeatAfterMinutes: n(input.repeatAfterMinutes, 5, 240, current.repeatAfterMinutes),
  };
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function page(res: ServerResponse, status: number, title: string, text: string) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sweetspot</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0A10;color:#F2F0F7;font:17px/1.45 -apple-system,system-ui,sans-serif;text-align:center">
<div style="padding:32px;max-width:340px"><h1 style="font-size:24px;font-weight:600;margin:0 0 10px">${esc(title)}</h1><p style="color:#A9A5B8;margin:0 0 24px">${esc(text)}</p>
<a href="/#alerts" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#9B6BFF;color:#fff;text-decoration:none;font-weight:600">Back to Sweetspot</a></div>`);
}

async function slackCallback(url: URL, res: ServerResponse) {
  if (!config.slackApp) return page(res, 404, 'Slack is not set up', 'Add SLACK_CLIENT_ID and SLACK_CLIENT_SECRET on the server first.');
  if (url.searchParams.get('error')) return page(res, 200, 'Not connected', 'Slack was not connected. You can try again from Alerts.');
  if (!oauthStates.consume(url.searchParams.get('state'))) return page(res, 400, 'Link expired', 'Start again from Alerts > Add to Slack.');
  const install = await finishInstall(config.slackApp, url.searchParams.get('code') ?? '');
  await serial(async () => {
    const s = await store.load();
    s.slackInstalls = upsertInstall(s.slackInstalls ?? [], install);
    await store.save(s);
  });
  log(`slack installed in ${install.teamName}`);
  await sendDm(install, '✅ Sweetspot is connected. Glucose alerts will arrive here.').catch((e) => log(`slack welcome failed: ${e.message}`));
  return page(res, 200, `Connected to ${install.teamName}`, 'Check Slack: Sweetspot just sent you a message. Alerts will arrive there too.');
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://local');
  try {
    if (url.pathname === '/health') return json(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/slack/oauth/callback') {
      return await slackCallback(url, res).catch((e) => {
        log(`slack install failed: ${e.message}`);
        page(res, 500, 'Could not connect', 'Slack did not finish connecting. Try again from Alerts.');
      });
    }
    if (!url.pathname.startsWith('/api/')) return await serveStatic(url.pathname, res);
    if (req.method === 'GET' && url.pathname === '/api/widget') {
      if (!widgetAuthorized(req, url)) return json(res, 401, { error: 'Wrong widget key' });
      const s = await store.load();
      return json(res, 200, widgetData(s.latest, s.recent ?? [], s.settings));
    }
    if (!authorized(req)) return json(res, 401, { error: 'Wrong password' });
    if (req.method === 'GET' && url.pathname === '/api/widget-key') return json(res, 200, { key: widgetKey(config.apiToken!) });

    if (req.method === 'GET' && url.pathname === '/api/status') {
      const s = await store.load();
      return json(res, 200, {
        latest: s.latest, open: s.engine.open, settings: s.settings, events: s.events, lastError: s.lastError,
        channels: { slack: Boolean(config.slack) || (s.slackInstalls ?? []).length > 0, whatsapp: Boolean(config.whatsapp) },
        // Names only: the bot tokens stay on the server.
        slackApp: Boolean(config.slackApp),
        pushDevices: (s.pushSubs ?? []).length,
        a1c: estimateA1c(s.days ?? []),
        slackWorkspaces: (s.slackInstalls ?? []).map((i) => ({ teamId: i.teamId, userId: i.userId, teamName: i.teamName, installedAt: i.installedAt })),
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/graph') {
      const g = await graph();
      const s = await store.load();
      return json(res, 200, {
        latest: g.latest, sensorStartedAt: g.sensorStartedAt,
        history: mergeHistory(g.history.map((r) => ({ value: r.value, at: new Date(r.at).toISOString() })), s.recent ?? []),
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
    if (req.method === 'POST' && url.pathname === '/api/slack/install') {
      if (!config.slackApp) return json(res, 400, { error: 'Add to Slack is not set up on the server yet' });
      return json(res, 200, { url: installUrl(config.slackApp, oauthStates.create()) });
    }
    if (req.method === 'DELETE' && url.pathname === '/api/slack/install') {
      const { teamId, userId } = await body(req);
      const removed = await serial(async () => {
        const s = await store.load();
        const gone = (s.slackInstalls ?? []).filter((i) => i.teamId === teamId && i.userId === userId);
        s.slackInstalls = (s.slackInstalls ?? []).filter((i) => !gone.includes(i));
        await store.save(s);
        return gone;
      });
      await Promise.all(removed.map((i) => revoke(i)));
      return json(res, 200, { ok: true, removed: removed.length });
    }
    if (req.method === 'POST' && url.pathname === '/api/poll') {
      // Refresh button: read the sensor now instead of waiting for the next minute (at most every 15 s).
      if (Date.now() - lastManualPoll > 15_000) {
        lastManualPoll = Date.now();
        graphCache = null;
        await tick();
      }
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/push/key') return json(res, 200, { key: (await vapid()).publicKey });
    if (req.method === 'POST' && url.pathname === '/api/push/subscribe') {
      const sub = cleanSub(await body(req));
      if (!sub) return json(res, 400, { error: 'Bad subscription' });
      const count = await serial(async () => {
        const s = await store.load();
        s.pushSubs = upsertSub(s.pushSubs ?? [], sub);
        await store.save(s);
        return s.pushSubs.length;
      });
      return json(res, 200, { ok: true, devices: count });
    }
    if (req.method === 'DELETE' && url.pathname === '/api/push/subscribe') {
      const { endpoint } = await body(req);
      const count = await serial(async () => {
        const s = await store.load();
        s.pushSubs = (s.pushSubs ?? []).filter((p) => p.endpoint !== endpoint);
        await store.save(s);
        return s.pushSubs.length;
      });
      return json(res, 200, { ok: true, devices: count });
    }
    if (req.method === 'POST' && url.pathname === '/api/test') {
      const { channel } = await body(req);
      if (channel === 'iphone') {
        await serial(async () => {
          const s = await store.load();
          await pushTo(s, { title: 'Sweetspot', body: 'Test notification. Alerts will arrive like this.', tag: 'test', url: '/' });
          await store.save(s);
        });
        return json(res, 200, { ok: true });
      }
      const send = senders[channel as Channel];
      if (!send) return json(res, 400, { error: `${channel} is not set up on the server` });
      await send('✅ Test from Sweetspot. Alerts will arrive here.');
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
