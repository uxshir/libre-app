import { LibreError, LibreLinkUpClient, type Reading } from '@libre-app/libre';
import { evaluate, type Channel, type Outgoing } from './engine.js';
import type { Config } from './config.js';
import { sendSlack } from './notifiers/slack.js';
import { sendWhatsApp } from './notifiers/whatsapp.js';
import { sendDm, type SlackInstall } from './slackApp.js';
import type { FileStore, Saved } from './store.js';
import { addToDays } from './history.js';

export interface PollDeps {
  config: Config;
  store: FileStore;
  client: LibreLinkUpClient;
  now?: () => Date;
  senders?: Partial<Record<Channel, (text: string) => Promise<void>>>;
  log?: (msg: string) => void;
  /** iPhone notifications. Gets the saved state so it can drop devices that are gone. */
  pusher?: (msg: Outgoing, saved: Saved) => Promise<void>;
}

export interface PollResult {
  reading: Reading | null;
  sent: Outgoing[];
  errors: string[];
}

/** Slack goes to the configured webhooks/bot and to every "Add to Slack" install. Fails only if nothing arrived. */
export function slackSender(config: Config, installs: () => Promise<SlackInstall[]>, fetchImpl: typeof fetch = fetch) {
  return async (text: string) => {
    const targets: { name: string; send: () => Promise<void> }[] = [];
    if (config.slack) targets.push({ name: 'webhooks', send: () => sendSlack(config.slack!, text, fetchImpl) });
    for (const i of await installs()) targets.push({ name: i.teamName, send: () => sendDm(i, text, fetchImpl) });
    if (!targets.length) throw new Error('Slack is not connected yet. Tap Add to Slack in Alerts.');
    const failures: string[] = [];
    for (const t of targets) {
      try {
        await t.send();
      } catch (e) {
        failures.push(`${t.name}: ${(e as Error).message}`);
      }
    }
    if (failures.length === targets.length) throw new Error(failures.join('; '));
    if (failures.length) console.error(`Slack partly failed: ${failures.join('; ')}`);
  };
}

/** Keeps every new reading for 24 h, so the graph can end at the current value (LibreLinkUp's graph is 15-min samples and lags). */
export function addRecent(list: { value: number; at: string }[], r: { value: number; at: string }, now: Date) {
  const last = list[list.length - 1];
  const next = last && Date.parse(r.at) <= Date.parse(last.at) ? list : [...list, r];
  const cut = now.getTime() - 24 * 36e5;
  return next.filter((p) => Date.parse(p.at) >= cut);
}

/** Graph history plus the newer 1-min readings, sorted, without near-duplicates. */
export function mergeHistory(history: { value: number; at: string }[], recent: { value: number; at: string }[]) {
  const all = [...history, ...recent].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out: typeof all = [];
  for (const p of all) {
    const prev = out[out.length - 1];
    if (prev && Date.parse(p.at) - Date.parse(prev.at) < 30_000) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

export function defaultSenders(config: Config, installs: () => Promise<SlackInstall[]> = async () => []): Partial<Record<Channel, (text: string) => Promise<void>>> {
  return {
    ...(config.slack || config.slackApp ? { slack: slackSender(config, installs) } : {}),
    ...(config.whatsapp ? { whatsapp: (t: string) => sendWhatsApp(config.whatsapp!, t) } : {}),
  };
}

async function ensureSession(deps: PollDeps, saved: Saved): Promise<void> {
  const { client, config } = deps;
  const valid = saved.session && (!saved.session.expiresAt || saved.session.expiresAt.getTime() > Date.now() + 60_000);
  if (valid) {
    client.useSession(saved.session!);
    return;
  }
  saved.session = await client.login(config.libre!.email, config.libre!.password);
}

async function fetchLatest(deps: PollDeps, saved: Saved): Promise<Reading | null> {
  const { client, config } = deps;
  const conns = await client.connections();
  if (conns.length === 0) throw new LibreError('This LibreLinkUp account follows nobody yet. Accept the invitation in the LibreLinkUp app.', 'unexpected');
  const conn = conns.find((c) => c.patientId === (config.libre?.patientId ?? saved.patientId)) ?? conns[0];
  saved.patientId = conn.patientId;
  return conn.latest;
}

/** One poll: read the sensor, run the alert rules, send what is due, save state. */
export async function pollOnce(deps: PollDeps): Promise<PollResult> {
  const now = deps.now?.() ?? new Date();
  const log = deps.log ?? (() => {});
  const senders = deps.senders ?? defaultSenders(deps.config);
  const saved = await deps.store.load();
  const errors: string[] = [];
  const libre = deps.config.libre;
  if (!libre) {
    saved.lastError = { at: now.toISOString(), message: 'Sensor not connected yet: set LIBRE_EMAIL and LIBRE_PASSWORD.' };
    await deps.store.save(saved);
    return { reading: null, sent: [], errors: [saved.lastError.message] };
  }

  let reading: Reading | null = null;
  try {
    await ensureSession(deps, saved);
    try {
      reading = await fetchLatest(deps, saved);
    } catch (e) {
      if (e instanceof LibreError && e.kind === 'auth') {
        // Token rejected: sign in again once.
        saved.session = await deps.client.login(libre.email, libre.password);
        reading = await fetchLatest(deps, saved);
      } else throw e;
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    errors.push(msg);
    log(`LibreLinkUp: ${msg}`);
    if (e instanceof LibreError && e.kind === 'auth') saved.session = null;
    // Fall through with the last reading we had, so "stale" can still fire.
    reading = saved.latest ? { value: saved.latest.value, at: new Date(saved.latest.at), trend: saved.latest.trend as Reading['trend'], isHigh: false, isLow: false } : null;
  }

  if (reading) {
    saved.latest = { value: reading.value, at: reading.at.toISOString(), trend: reading.trend };
    // First run with history: seed today's totals from the last 24 h already kept.
    if (!(saved.days ?? []).length) for (const r of saved.recent ?? []) saved.days = addToDays(saved.days ?? [], r.value, new Date(r.at));
    const before = (saved.recent ?? []).length ? saved.recent[saved.recent.length - 1].at : null;
    saved.recent = addRecent(saved.recent ?? [], { value: reading.value, at: saved.latest.at }, now);
    // Count each new reading once in the daily totals.
    if (!before || Date.parse(saved.latest.at) > Date.parse(before)) saved.days = addToDays(saved.days ?? [], reading.value, reading.at);
  }

  const result = evaluate(saved.engine, reading, now, saved.settings);
  saved.engine = result.state;

  const sent: Outgoing[] = [];
  for (const out of result.send) {
    const done: string[] = [];
    for (const ch of out.channels) {
      const send = senders[ch];
      if (!send) continue;
      try {
        await send(out.text);
        done.push(ch);
        log(`sent ${out.kind} to ${ch}`);
      } catch (e) {
        const msg = `${ch}: ${(e as Error).message}`;
        errors.push(msg);
        log(msg);
      }
    }
    if (done.length) {
      sent.push(out);
      logEvent(saved, now, out.kind, out.text, done);
    }
    else {
      // Nothing went out: don't mark it sent, so the next poll tries again.
      const open = saved.engine.open[out.kind];
      if (open) saved.engine.open[out.kind] = { ...open, sentAt: null };
    }
  }

  for (const out of result.push) {
    if (!deps.pusher || !(saved.pushSubs ?? []).length) continue;
    try {
      await deps.pusher(out, saved);
      log(`pushed ${out.kind} to iPhone`);
      logEvent(saved, now, out.kind, out.text, ['iphone']);
    } catch (e) {
      const msg = `iphone: ${(e as Error).message}`;
      errors.push(msg);
      log(msg);
      const open = saved.engine.open[out.kind];
      if (open) saved.engine.open[out.kind] = { ...open, pushedAt: null };
    }
  }

  for (const kind of result.resolved) {
    saved.events = [{ at: now.toISOString(), kind: 'resolved', text: `${kind} ended`, channels: [] }, ...saved.events].slice(0, 50);
  }
  saved.lastError = errors.length ? { at: now.toISOString(), message: errors.join('; ') } : null;
  await deps.store.save(saved);
  return { reading, sent, errors };
}

/** Same alert going out on another channel within 10 minutes (the escalation step) joins the existing Log row. */
export function logEvent(saved: Saved, now: Date, kind: string, text: string, channels: string[]): void {
  const prev = saved.events[0] ? saved.events.find((e) => e.kind === kind && e.text === text && now.getTime() - Date.parse(e.at) <= 10 * 60_000) : undefined;
  if (prev) { for (const c of channels) if (!prev.channels.includes(c)) prev.channels.push(c); return; }
  saved.events = [{ at: now.toISOString(), kind, text, channels: [...channels] }, ...saved.events].slice(0, 50);
}
