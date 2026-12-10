import type { SlackConfig } from './notifiers/slack.js';
import type { WhatsAppConfig } from './notifiers/whatsapp.js';
import type { SlackAppConfig } from './slackApp.js';

export interface Config {
  /** Null until LIBRE_EMAIL and LIBRE_PASSWORD are set; the server still runs so Slack/WhatsApp can be tested. */
  libre: { email: string; password: string; patientId?: string; version?: string; product?: string; baseUrl?: string } | null;
  pollSeconds: number;
  stateFile: string;
  port: number;
  apiToken?: string;
  slack: SlackConfig | null;
  /** "Add to Slack" app. Null until SLACK_CLIENT_ID and SLACK_CLIENT_SECRET are set. */
  slackApp: SlackAppConfig | null;
  whatsapp: WhatsAppConfig | null;
}

function need(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`Missing ${key}. See .env.example.`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const slack = env.SLACK_WEBHOOK_URL || env.SLACK_WEBHOOK_URL_2 || env.SLACK_BOT_TOKEN
    ? {
        // Comma-separated for several channels, plus SLACK_WEBHOOK_URL_2, _3... if that's easier to manage.
        webhookUrls: [env.SLACK_WEBHOOK_URL ?? '', ...Object.keys(env).filter((k) => /^SLACK_WEBHOOK_URL_\d+$/.test(k)).sort().map((k) => env[k] ?? '')]
          .flatMap((v) => v.split(','))
          .map((v) => v.trim())
          .filter(Boolean),
        botToken: env.SLACK_BOT_TOKEN,
        userId: env.SLACK_USER_ID,
      }
    : null;
  const whatsapp = env.WHATSAPP_TOKEN
    ? {
        token: env.WHATSAPP_TOKEN,
        phoneNumberId: need(env, 'WHATSAPP_PHONE_NUMBER_ID'),
        to: need(env, 'WHATSAPP_TO'),
        template: env.WHATSAPP_TEMPLATE || undefined,
        templateLanguage: env.WHATSAPP_TEMPLATE_LANGUAGE || undefined,
      }
    : null;
  // Railway sets RAILWAY_PUBLIC_DOMAIN by itself once the service has a domain.
  const publicUrl = env.PUBLIC_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '');
  const slackApp = env.SLACK_CLIENT_ID && env.SLACK_CLIENT_SECRET
    ? { clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET, publicUrl: publicUrl || need(env, 'PUBLIC_URL') }
    : null;
  return {
    libre: env.LIBRE_EMAIL && env.LIBRE_PASSWORD ? {
      email: env.LIBRE_EMAIL,
      password: env.LIBRE_PASSWORD,
      patientId: env.LIBRE_PATIENT_ID || undefined,
      version: env.LIBRE_VERSION || undefined,
      product: env.LIBRE_PRODUCT || undefined,
      baseUrl: env.LIBRE_BASE_URL || undefined,
    } : null,
    pollSeconds: Math.max(30, Number(env.POLL_SECONDS ?? 60)),
    stateFile: env.STATE_FILE ?? './data/state.json',
    port: Number(env.PORT ?? 8787),
    // Required: without it anyone with the URL could read your glucose data.
    apiToken: need(env, 'API_TOKEN'),
    slack,
    slackApp,
    whatsapp,
  };
}
