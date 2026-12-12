import type { Reading } from '@libre-app/libre';

export type AlertKind = 'low' | 'high' | 'fallingFast' | 'stale';
export type Channel = 'slack' | 'whatsapp';

export interface AlertSettings {
  low: number;
  high: number;
  fallingFast: boolean;
  /** mg/dL per minute that counts as falling fast. */
  fallingFastRate: number;
  /** Alert when there is no new reading for this many minutes. 0 turns it off. */
  staleAfterMinutes: number;
  channels: Record<Channel, boolean>;
  /** iPhone notifications (web push). They go out at once; Slack/WhatsApp wait escalateAfterMinutes. */
  push: boolean;
  /** Minutes to wait for an acknowledgment on the iPhone before also sending to channels. 0 sends at once. */
  escalateAfterMinutes: number;
  /** Don't repeat an alert if glucose is already heading back toward range. */
  smartQuiet: boolean;
  /** Minutes before the same open alert is sent again. */
  repeatAfterMinutes: number;
}

export const DEFAULT_SETTINGS: AlertSettings = {
  low: 70,
  high: 180,
  fallingFast: true,
  fallingFastRate: 2,
  staleAfterMinutes: 20,
  channels: { slack: true, whatsapp: true },
  push: true,
  escalateAfterMinutes: 2,
  smartQuiet: true,
  repeatAfterMinutes: 30,
};

export interface OpenAlert {
  kind: AlertKind;
  startedAt: string;
  /** Last time it went out to channels, ISO. */
  sentAt: string | null;
  acknowledgedAt: string | null;
  /** Last iPhone notification, ISO. */
  pushedAt?: string | null;
  /** Value when the alert was last sent, for smart quiet. */
  lastSentValue: number | null;
}

export interface EngineState {
  open: Partial<Record<AlertKind, OpenAlert>>;
  /** Recent readings, newest last, for rate of change. */
  recent: { value: number; at: string }[];
}

export const EMPTY_STATE: EngineState = { open: {}, recent: [] };

export interface Outgoing {
  kind: AlertKind;
  /** First send for this alert, or a repeat. */
  repeat: boolean;
  text: string;
  channels: Channel[];
}

export interface Evaluation {
  state: EngineState;
  send: Outgoing[];
  /** iPhone notifications due now. */
  push: Outgoing[];
  /** Alerts that ended this round. */
  resolved: AlertKind[];
}

const MIN = 60_000;

function ratePerMinute(recent: { value: number; at: string }[]): number | null {
  if (recent.length < 2) return null;
  const last = recent[recent.length - 1];
  const lastAt = Date.parse(last.at);
  // Compare with the oldest point within the last ~15 minutes, at least 4 minutes back.
  const base = recent.find((r) => lastAt - Date.parse(r.at) <= 15 * MIN && lastAt - Date.parse(r.at) >= 4 * MIN);
  if (!base) return null;
  return (last.value - base.value) / ((lastAt - Date.parse(base.at)) / MIN);
}

function activeKinds(reading: Reading | null, rate: number | null, now: Date, s: AlertSettings): AlertKind[] {
  const kinds: AlertKind[] = [];
  if (!reading) return s.staleAfterMinutes > 0 ? ['stale'] : [];
  const age = (now.getTime() - reading.at.getTime()) / MIN;
  if (s.staleAfterMinutes > 0 && age >= s.staleAfterMinutes) return ['stale'];
  if (reading.value < s.low) kinds.push('low');
  if (reading.value > s.high) kinds.push('high');
  const fast = reading.trend === 'fallingFast' || (rate !== null && rate <= -s.fallingFastRate);
  if (s.fallingFast && fast && reading.value >= s.low) kinds.push('fallingFast');
  return kinds;
}

/** True when the value is moving back toward range since the last send. */
function recovering(kind: AlertKind, value: number, lastSent: number | null, rate: number | null): boolean {
  if (lastSent === null) return false;
  if (kind === 'low') return value > lastSent && (rate ?? 0) > 0;
  if (kind === 'high') return value < lastSent && (rate ?? 0) < 0;
  return false;
}

export function message(kind: AlertKind, reading: Reading | null, rate: number | null, repeat: boolean): string {
  const v = reading ? `${reading.value} mg/dL` : '';
  const r = rate === null ? '' : ` (${rate > 0 ? '+' : ''}${rate.toFixed(1)}/min)`;
  const again = repeat ? 'Still ' : '';
  switch (kind) {
    case 'low':
      return `🔴 ${again}Low: ${v}${r}`;
    case 'high':
      return `🟠 ${again}High: ${v}${r}`;
    case 'fallingFast':
      return `⬇️ ${again}Falling fast: ${v}${r}`;
    case 'stale':
      return `⚪ No new glucose reading${reading ? ` since ${reading.at.toISOString().slice(11, 16)} UTC (last ${v})` : ''}. Check the sensor and phone.`;
  }
}

/**
 * Pure alert logic. Call once per poll with the latest reading.
 * Returns the new state and which messages to send to which channels.
 */
export function evaluate(prev: EngineState, reading: Reading | null, now: Date, s: AlertSettings): Evaluation {
  const recent = [...prev.recent];
  if (reading && (recent.length === 0 || recent[recent.length - 1].at !== reading.at.toISOString())) {
    recent.push({ value: reading.value, at: reading.at.toISOString() });
  }
  const cutoff = now.getTime() - 30 * MIN;
  const trimmed = recent.filter((r) => Date.parse(r.at) >= cutoff);
  const rate = ratePerMinute(trimmed);

  const kinds = activeKinds(reading, rate, now, s);
  const open: EngineState['open'] = {};
  const send: Outgoing[] = [];
  const push: Outgoing[] = [];
  const resolved = (Object.keys(prev.open) as AlertKind[]).filter((k) => !kinds.includes(k));
  const channels = (Object.keys(s.channels) as Channel[]).filter((c) => s.channels[c]);

  for (const kind of kinds) {
    const existing = prev.open[kind];
    const alert: OpenAlert = existing ?? {
      kind,
      startedAt: now.toISOString(),
      sentAt: null,
      acknowledgedAt: null,
      lastSentValue: null,
    };
    open[kind] = alert;
    if (alert.acknowledgedAt) continue;

    const sinceStart = (now.getTime() - Date.parse(alert.startedAt)) / MIN;
    // With no reading at all yet, wait the full stale window before alerting.
    const noData = kind === 'stale' && !reading;
    const due = (last: string | null | undefined) => {
      if (!last) return true;
      if ((now.getTime() - Date.parse(last)) / MIN < s.repeatAfterMinutes) return false;
      return !(s.smartQuiet && reading && recovering(kind, reading.value, alert.lastSentValue, rate));
    };

    // iPhone first, right away.
    if (s.push && (!noData || sinceStart >= s.staleAfterMinutes) && due(alert.pushedAt)) {
      const repeat = Boolean(alert.pushedAt);
      push.push({ kind, repeat, text: message(kind, reading, rate, repeat), channels: [] });
      open[kind] = { ...open[kind]!, pushedAt: now.toISOString(), lastSentValue: reading?.value ?? null };
    }

    if (channels.length === 0) continue;
    const wait = noData ? Math.max(s.escalateAfterMinutes, s.staleAfterMinutes) : s.escalateAfterMinutes;
    if (sinceStart < wait) continue;
    if (!due(alert.sentAt)) continue;

    send.push({ kind, repeat: Boolean(alert.sentAt), text: message(kind, reading, rate, Boolean(alert.sentAt)), channels });
    open[kind] = { ...open[kind]!, sentAt: now.toISOString(), lastSentValue: reading?.value ?? null };
  }

  return { state: { open, recent: trimmed }, send, push, resolved };
}

/** Mark open alerts as acknowledged, e.g. from the iPhone app or a Slack button. */
export function acknowledge(state: EngineState, now: Date, kind?: AlertKind): EngineState {
  const open = { ...state.open };
  for (const k of Object.keys(open) as AlertKind[]) {
    if (!kind || k === kind) open[k] = { ...open[k]!, acknowledgedAt: now.toISOString() };
  }
  return { ...state, open };
}
