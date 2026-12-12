export interface SlackConfig {
  /** Incoming webhook URLs (simplest). Several = several channels or workspaces. */
  webhookUrls?: string[];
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
  if (cfg.webhookUrls?.length) {
    const failures: string[] = [];
    for (const [i, url] of cfg.webhookUrls.entries()) {
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (!res.ok) failures.push(`webhook ${i + 1}: ${res.status} ${await res.text().catch(() => '')}`);
      } catch (e) {
        failures.push(`webhook ${i + 1}: ${(e as Error).message}`);
      }
    }
    // Only fail when nothing arrived, so a retry doesn't repeat the message in channels that got it.
    if (failures.length === cfg.webhookUrls.length) throw new Error(`Slack: ${failures.join('; ')}`);
    if (failures.length) console.error(`Slack partly failed: ${failures.join('; ')}`);
    return;
  }
  throw new Error('Slack is not configured: set SLACK_WEBHOOK_URL, or SLACK_BOT_TOKEN and SLACK_USER_ID.');
}
