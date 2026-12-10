import { describe, expect, it } from 'vitest';
import { finishInstall, installUrl, OAuthStates, upsertInstall, type SlackInstall } from '../src/slackApp.js';
import { slackSender } from '../src/poll.js';
import { loadConfig, type Config } from '../src/config.js';

const app = { clientId: 'cid', clientSecret: 'sec', publicUrl: 'https://x.app/' };
const inst = (team: string, user = 'U1'): SlackInstall => ({ teamId: team, teamName: team, userId: user, botToken: `xoxb-${team}`, channel: `D-${team}`, installedAt: '' });

describe('Add to Slack', () => {
  it('builds the install link with bot scopes and our callback', () => {
    const u = new URL(installUrl(app, 'st'));
    expect(u.origin + u.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect(u.searchParams.get('scope')).toBe('chat:write,im:write');
    expect(u.searchParams.get('redirect_uri')).toBe('https://x.app/slack/oauth/callback');
    expect(u.searchParams.get('state')).toBe('st');
  });

  it('accepts each state once and not after it expires', () => {
    const s = new OAuthStates();
    const a = s.create(0);
    expect(s.consume(a, 1000)).toBe(true);
    expect(s.consume(a, 1000)).toBe(false);
    const b = s.create(0);
    expect(s.consume(b, 11 * 60_000)).toBe(false);
    expect(s.consume(null)).toBe(false);
  });

  it('trades the code for a bot token and opens a DM with the installer', async () => {
    const calls: string[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.endsWith('oauth.v2.access')) {
        expect(String(init.body)).toContain('code=abc');
        return Response.json({ ok: true, access_token: 'xoxb-1', team: { id: 'T1', name: 'Office' }, authed_user: { id: 'U9' } });
      }
      expect(JSON.parse(String(init.body))).toEqual({ users: 'U9' });
      return Response.json({ ok: true, channel: { id: 'D1' } });
    }) as unknown as typeof fetch;
    const i = await finishInstall(app, 'abc', f);
    expect(i).toMatchObject({ teamId: 'T1', teamName: 'Office', userId: 'U9', botToken: 'xoxb-1', channel: 'D1' });
    expect(calls).toEqual(['https://slack.com/api/oauth.v2.access', 'https://slack.com/api/conversations.open']);
  });

  it('replaces a reinstall by the same person in the same workspace', () => {
    expect(upsertInstall([inst('T1'), inst('T2')], { ...inst('T1'), botToken: 'new' }).map((i) => i.botToken)).toEqual(['xoxb-T2', 'new']);
    expect(upsertInstall([inst('T1')], inst('T1', 'U2'))).toHaveLength(2);
  });

  it('sends alerts to every workspace and fails only when none got it', async () => {
    const config: Config = { ...loadConfig({ API_TOKEN: 't' }), slackApp: app };
    const sent: string[] = [];
    const f = (async (_url: string, init: RequestInit) => {
      const { channel } = JSON.parse(String(init.body));
      if (channel === 'D-bad') return Response.json({ ok: false, error: 'token_revoked' });
      sent.push(channel);
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    await slackSender(config, async () => [inst('A'), inst('bad')], f)('hi');
    expect(sent).toEqual(['D-A']);
    await expect(slackSender(config, async () => [inst('bad')], f)('hi')).rejects.toThrow(/token_revoked/);
    await expect(slackSender(config, async () => [], f)('hi')).rejects.toThrow(/Add to Slack/);
  });

  it('reads the app from env, using the Railway domain for the callback', () => {
    const c = loadConfig({ API_TOKEN: 't', SLACK_CLIENT_ID: 'a', SLACK_CLIENT_SECRET: 'b', RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' });
    expect(c.slackApp).toEqual({ clientId: 'a', clientSecret: 'b', publicUrl: 'https://x.up.railway.app' });
  });
});
