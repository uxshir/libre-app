import { createRequire } from 'node:module';
import type * as WebPush from 'web-push';

// web-push is CommonJS; load it the way Node expects so it works under tsx and plain ESM.
const webpush: typeof WebPush = createRequire(import.meta.url)('web-push');

export interface PushSub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  addedAt: string;
}

export interface VapidKeys { publicKey: string; privateKey: string }

export interface PushMessage { title: string; body: string; tag?: string; url?: string }

/** Keys are made once and kept in the state file, so nothing has to be set in Railway. */
export function makeVapid(): VapidKeys {
  return webpush.generateVAPIDKeys();
}

export function cleanSub(input: any): PushSub | null {
  const endpoint = input?.endpoint;
  const p256dh = input?.keys?.p256dh;
  const auth = input?.keys?.auth;
  if (typeof endpoint !== 'string' || !/^https:\/\//.test(endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  return { endpoint, keys: { p256dh, auth }, addedAt: new Date().toISOString() };
}

export function upsertSub(list: PushSub[], sub: PushSub): PushSub[] {
  return [...list.filter((s) => s.endpoint !== sub.endpoint), sub];
}

type SendFn = (sub: PushSub, payload: string, opts: WebPush.RequestOptions) => Promise<unknown>;

/**
 * Sends to every subscribed device. Returns the endpoints that are gone (404/410) so they can be removed.
 * Throws only if there were devices and none got it.
 */
export async function sendPush(vapid: VapidKeys, subject: string, subs: PushSub[], msg: PushMessage, send: SendFn = (s, p, o) => webpush.sendNotification(s, p, o)) {
  if (!subs.length) throw new Error('No iPhone has turned on notifications yet. Tap Allow notifications in Alerts.');
  const gone: string[] = [];
  const failures: string[] = [];
  const opts: WebPush.RequestOptions = { vapidDetails: { subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey }, TTL: 600, urgency: 'high' };
  for (const sub of subs) {
    try {
      await send(sub, JSON.stringify(msg), opts);
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(sub.endpoint);
      failures.push(`${e?.statusCode ?? ''} ${e?.body || e?.message || e}`.trim());
    }
  }
  if (failures.length === subs.length) {
    const err = new Error(`iPhone push failed: ${failures.join('; ')}`) as Error & { gone?: string[] };
    err.gone = gone;
    throw err;
  }
  return { gone };
}

export const TITLES: Record<string, string> = { low: 'Low glucose', high: 'High glucose', fallingFast: 'Falling fast', stale: 'No new reading' };
