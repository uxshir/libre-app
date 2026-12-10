import { randomBytes } from 'node:crypto';

/** "Add to Slack": each person installs the Sweetspot bot in their own workspace and gets alerts as a DM. */
export interface SlackAppConfig {
  clientId: string;
  clientSecret: string;
  /** Public https address of this server, e.g. https://sweetspot-production.up.railway.app */
  publicUrl: string;
}

export interface SlackInstall {
  teamId: string;
  teamName: string;
  userId: string;
  botToken: string;
  /** The DM channel between the bot and the person who installed it. */
  channel: string;
  installedAt: string;
}

export const BOT_SCOPES = ['chat:write', 'im:write'];
export const redirectUri = (c: SlackAppConfig) => `${c.publicUrl.replace(/\/$/, '')}/slack/oauth/callback`;

export function installUrl(c: SlackAppConfig, state: string): string {
  const u = new URL('https://slack.com/oauth/v2/authorize');
  u.searchParams.set('client_id', c.clientId);
  u.searchParams.set('scope', BOT_SCOPES.join(','));
  u.searchParams.set('redirect_uri', redirectUri(c));
  u.searchParams.set('state', state);
  return u.toString();
}

/** One-time states so a callback can't be forged or replayed. Kept in memory for 10 minutes. */
export class OAuthStates {
  private readonly states = new Map<string, number>();
  create(now = Date.now()): string {
    for (const [s, exp] of this.states) if (exp < now) this.states.delete(s);
    const s = randomBytes(24).toString('hex');
    this.states.set(s, now + 10 * 60_000);
    return s;
  }
  consume(state: string | null, now = Date.now()): boolean {
    if (!state) return false;
    const exp = this.states.get(state);
    this.states.delete(state);
    return exp !== undefined && exp >= now;
  }
}

async function slackApi(fetchImpl: typeof fetch, method: string, token: string, payload: Record<string, unknown>): Promise<any> {
  const res = await fetchImpl(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`Slack ${method}: ${json.error ?? res.status}`);
  return json;
}

/** Trades the OAuth code for a bot token and opens a DM with the person who clicked Allow. */
export async function finishInstall(c: SlackAppConfig, code: string, fetchImpl: typeof fetch = fetch): Promise<SlackInstall> {
  const res = await fetchImpl('https://slack.com/api/oauth.v2.access', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: redirectUri(c) }),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(`Slack install failed: ${json.error ?? res.status}`);
  const botToken: string = json.access_token;
  const userId: string = json.authed_user?.id;
  if (!botToken || !userId) throw new Error('Slack install failed: no bot token or user in the reply');
  const open = await slackApi(fetchImpl, 'conversations.open', botToken, { users: userId });
  return {
    teamId: json.team?.id ?? json.enterprise?.id ?? 'unknown',
    teamName: json.team?.name ?? json.enterprise?.name ?? 'Slack',
    userId,
    botToken,
    channel: open.channel.id,
    installedAt: new Date().toISOString(),
  };
}

export async function sendDm(install: SlackInstall, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await slackApi(fetchImpl, 'chat.postMessage', install.botToken, { channel: install.channel, text });
}

/** Best effort: removes the bot's token in Slack when someone disconnects in the app. */
export async function revoke(install: SlackInstall, fetchImpl: typeof fetch = fetch): Promise<void> {
  await slackApi(fetchImpl, 'auth.revoke', install.botToken, {}).catch(() => {});
}

/** Same person, same workspace = replace the old install. */
export function upsertInstall(list: SlackInstall[], add: SlackInstall): SlackInstall[] {
  return [...list.filter((i) => !(i.teamId === add.teamId && i.userId === add.userId)), add];
}
