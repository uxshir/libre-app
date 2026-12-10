import type { SlackConfig } from './notifiers/slack.js';
import type { WhatsAppConfig } from './notifiers/whatsapp.js';

export interface Config {
  libre: { email: string; password: string; patientId?: string; version?: string; product?: string; baseUrl?: string };
  pollSeconds: number;
  stateFile: string;
  port: number;
  apiToken?: string;
  slack: SlackConfig | null;
  whatsapp: WhatsAppConfig | null;
}

function need(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`Missing ${key}. See .env.example.`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const slack = env.SLACK_WEBHOOK_URL || env.SLACK_BOT_TOKEN
    ? { webhookUrl: env.SLACK_WEBHOOK_URL, botToken: env.SLACK_BOT_TOKEN, userId: env.SLACK_USER_ID }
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
  return {
    libre: {
      email: need(env, 'LIBRE_EMAIL'),
      password: need(env, 'LIBRE_PASSWORD'),
      patientId: env.LIBRE_PATIENT_ID || undefined,
      version: env.LIBRE_VERSION || undefined,
      product: env.LIBRE_PRODUCT || undefined,
      baseUrl: env.LIBRE_BASE_URL || undefined,
    },
    pollSeconds: Math.max(30, Number(env.POLL_SECONDS ?? 60)),
    stateFile: env.STATE_FILE ?? './data/state.json',
    port: Number(env.PORT ?? 8787),
    // Required: without it anyone with the URL could read your glucose data.
    apiToken: need(env, 'API_TOKEN'),
    slack,
    whatsapp,
  };
}
