export interface SlackConfig {
  /** Incoming webhook URL (simplest). */
  webhookUrl?: string;
  /** Or a bot token plus your Slack member id, to get a direct message. */
  botToken?: string;
  userId?: string;
}

export async function sendSlack(cfg: SlackConfig, text: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (cfg.botToken && cfg.userId) {
    const res = await fetchImpl('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', authorization: `Bearer ${cfg.botToken}` },
      body: JSON.stringify({ channel: cfg.userId, text }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!json.ok) throw new Error(`Slack: ${json.error ?? res.status}`);
    return;
  }
  if (cfg.webhookUrl) {
    const res = await fetchImpl(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`Slack webhook: ${res.status} ${await res.text().catch(() => '')}`);
    return;
  }
  throw new Error('Slack is not configured: set SLACK_WEBHOOK_URL, or SLACK_BOT_TOKEN and SLACK_USER_ID.');
}
