import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Session } from '@libre-app/libre';
import type { SlackInstall } from './slackApp.js';
import type { PushSub, VapidKeys } from './push.js';
import type { DayTotal } from './history.js';
import { DEFAULT_SETTINGS, EMPTY_STATE, type AlertSettings, type EngineState } from './engine.js';

export interface Saved {
  engine: EngineState;
  settings: AlertSettings;
  session: Session | null;
  patientId: string | null;
  latest: { value: number; at: string; trend: string } | null;
  /** Recent alert events for the Log screen, newest first. */
  events: { at: string; kind: string; text: string; channels: string[] }[];
  lastError: { at: string; message: string } | null;
  /** Workspaces where someone tapped Add to Slack. Holds bot tokens: never send these to the browser. */
  slackInstalls: SlackInstall[];
  /** Every reading the poller saw in the last 24 h. */
  recent: { value: number; at: string }[];
  /** iPhones that turned on notifications. */
  pushSubs: PushSub[];
  /** Web push signing keys, made on first start. The private key never leaves the server. */
  vapid: VapidKeys | null;
  /** Daily glucose totals for the estimated A1c, up to 90 days. */
  days: DayTotal[];
}

export const EMPTY: Saved = { engine: EMPTY_STATE, settings: DEFAULT_SETTINGS, session: null, patientId: null, latest: null, events: [], lastError: null, slackInstalls: [], recent: [], pushSubs: [], vapid: null, days: [] };

/** Small JSON file store. Writes atomically so a crash can't leave half a file. */
export class FileStore {
  constructor(private readonly path: string) {}

  async load(): Promise<Saved> {
    try {
      const raw = JSON.parse(await readFile(this.path, 'utf8'));
      return {
        ...EMPTY,
        ...raw,
        settings: { ...DEFAULT_SETTINGS, ...raw.settings, channels: { ...DEFAULT_SETTINGS.channels, ...raw.settings?.channels } },
        session: raw.session ? { ...raw.session, expiresAt: raw.session.expiresAt ? new Date(raw.session.expiresAt) : null } : null,
      };
    } catch (e: any) {
      if (e.code === 'ENOENT') return structuredClone(EMPTY);
      throw e;
    }
  }

  async save(data: Saved): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2));
    await rename(tmp, this.path);
  }
}
