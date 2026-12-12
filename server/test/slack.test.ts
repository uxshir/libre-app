import { describe, expect, it } from 'vitest';
import { sendSlack } from '../src/notifiers/slack.js';
import { loadConfig } from '../src/config.js';

describe('Slack', () => {
  it('reads several webhooks from comma-separated and numbered variables', () => {
    const c = loadConfig({ API_TOKEN: 't', SLACK_WEBHOOK_URL: 'https://a, https://b', SLACK_WEBHOOK_URL_2: 'https://c' });
    expect(c.slack?.webhookUrls).toEqual(['https://a', 'https://b', 'https://c']);
  });

  it('posts to every webhook and only fails when none worked', async () => {
    const hit: string[] = [];
    const f = (async (url: string) => {
      hit.push(url);
      return new Response('', { status: url === 'https://bad' ? 404 : 200 });
    }) as unknown as typeof fetch;
    await sendSlack({ webhookUrls: ['https://ok', 'https://bad'] }, 'hi', f);
    expect(hit).toEqual(['https://ok', 'https://bad']);
    await expect(sendSlack({ webhookUrls: ['https://bad'] }, 'hi', f)).rejects.toThrow(/webhook 1: 404/);
  });
});
