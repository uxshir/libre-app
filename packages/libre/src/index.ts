/**
 * Minimal client for the unofficial LibreLinkUp follower API.
 *
 * This is the same API the official LibreLinkUp app uses. It is not documented or
 * supported by Abbott and can change without notice. Not a medical device.
 */

export type Trend = 'fallingFast' | 'falling' | 'steady' | 'rising' | 'risingFast' | 'unknown';

export interface Reading {
  /** mg/dL */
  value: number;
  /** When the sensor took the reading (UTC). */
  at: Date;
  trend: Trend;
  isHigh: boolean;
  isLow: boolean;
}

export interface Connection {
  patientId: string;
  firstName: string;
  lastName: string;
  targetLow: number;
  targetHigh: number;
  latest: Reading | null;
}

export interface GraphResult {
  latest: Reading | null;
  /** Roughly 15-minute points for about the last 12 hours, oldest first. */
  history: Reading[];
  sensorStartedAt: Date | null;
}

export interface Session {
  token: string;
  /** SHA-256 hex of the user id, sent as Account-Id. */
  accountId: string;
  /** Base URL after any regional redirect, e.g. https://api-eu.libreview.io */
  baseUrl: string;
  expiresAt: Date | null;
}

export interface ClientOptions {
  baseUrl?: string;
  /** App version the API expects. Bump if login starts failing with a version error. */
  version?: string;
  product?: string;
  fetch?: typeof fetch;
  /** Hex SHA-256. Defaults to Web Crypto, which Node 18+ has. In React Native pass expo-crypto. */
  sha256Hex?: (text: string) => Promise<string>;
}

export class LibreError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'terms' | 'rateLimit' | 'locked' | 'network' | 'unexpected',
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LibreError';
  }
}

export const DEFAULT_BASE_URL = 'https://api.libreview.io';
export const DEFAULT_VERSION = '4.16.0';
export const DEFAULT_PRODUCT = 'llu.ios';

const TRENDS: Record<number, Trend> = { 1: 'fallingFast', 2: 'falling', 3: 'steady', 4: 'rising', 5: 'risingFast' };

async function webCryptoSha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('No Web Crypto here. Pass sha256Hex in ClientOptions.');
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** LibreLinkUp timestamps look like "12/10/2026 1:39:12 PM" and are UTC for FactoryTimestamp. */
export function parseLibreTime(s: string): Date {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/.exec(s.trim());
  if (!m) return new Date(s);
  const [, mo, d, y, h, mi, se, ap] = m;
  let hour = Number(h) % 12;
  if (ap === 'PM') hour += 12;
  return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, Number(mi), Number(se)));
}

export function toReading(raw: any): Reading | null {
  if (!raw || typeof raw.ValueInMgPerDl !== 'number') return null;
  return {
    value: raw.ValueInMgPerDl,
    at: parseLibreTime(raw.FactoryTimestamp ?? raw.Timestamp),
    trend: TRENDS[raw.TrendArrow as number] ?? 'unknown',
    isHigh: Boolean(raw.isHigh),
    isLow: Boolean(raw.isLow),
  };
}

export class LibreLinkUpClient {
  private readonly opts: Required<Omit<ClientOptions, 'fetch'>> & { fetch: typeof fetch };
  session: Session | null = null;

  constructor(options: ClientOptions = {}) {
    this.opts = {
      baseUrl: options.baseUrl ?? DEFAULT_BASE_URL,
      version: options.version ?? DEFAULT_VERSION,
      product: options.product ?? DEFAULT_PRODUCT,
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
      sha256Hex: options.sha256Hex ?? webCryptoSha256Hex,
    };
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'accept-encoding': 'gzip',
      'cache-control': 'no-cache',
      'content-type': 'application/json',
      product: this.opts.product,
      version: this.opts.version,
    };
    if (this.session) {
      h.authorization = `Bearer ${this.session.token}`;
      h['account-id'] = this.session.accountId;
    }
    return h;
  }

  private async request(baseUrl: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    let res: Response;
    try {
      res = await this.opts.fetch(baseUrl + path, {
        method: init.method ?? 'GET',
        headers: this.headers(),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (e) {
      throw new LibreError(`Could not reach LibreLinkUp: ${(e as Error).message}`, 'network');
    }
    if (res.status === 401) throw new LibreError('LibreLinkUp session expired or was rejected.', 'auth', 401);
    if (res.status === 429 || res.status === 430) throw new LibreError('LibreLinkUp is rate limiting requests.', 'rateLimit', res.status);
    let json: any;
    try {
      json = await res.json();
    } catch {
      throw new LibreError(`LibreLinkUp answered ${res.status} with no JSON.`, 'unexpected', res.status);
    }
    if (!res.ok) throw new LibreError(json?.message ?? `LibreLinkUp answered ${res.status}.`, 'unexpected', res.status);
    return json;
  }

  /** Signs in as a LibreLinkUp follower. Follows a regional redirect once. */
  async login(email: string, password: string): Promise<Session> {
    let baseUrl = this.opts.baseUrl;
    this.session = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const json = await this.request(baseUrl, '/llu/auth/login', { method: 'POST', body: { email, password } });
      const data = json?.data;
      if (data?.redirect && data.region) {
        baseUrl = `https://api-${data.region}.libreview.io`;
        continue;
      }
      if (json?.status === 2) throw new LibreError('Wrong email or password.', 'auth');
      if (json?.status === 4) {
        throw new LibreError('LibreLinkUp needs you to accept updated terms. Open the LibreLinkUp app once, accept, and try again.', 'terms');
      }
      if (json?.status === 429) throw new LibreError('Too many sign-in attempts. Try again later.', 'locked');
      const token = data?.authTicket?.token;
      const userId = data?.user?.id;
      if (!token || !userId) throw new LibreError('Unexpected sign-in answer from LibreLinkUp.', 'unexpected', json?.status);
      const expires = data.authTicket.expires;
      this.session = {
        token,
        accountId: await this.opts.sha256Hex(String(userId)),
        baseUrl,
        expiresAt: typeof expires === 'number' ? new Date(expires * 1000) : null,
      };
      return this.session;
    }
    throw new LibreError('LibreLinkUp kept redirecting the sign-in.', 'unexpected');
  }

  /** Reuse a saved session instead of signing in again. */
  useSession(session: Session): void {
    this.session = session;
  }

  private requireSession(): Session {
    if (!this.session) throw new LibreError('Not signed in.', 'auth');
    return this.session;
  }

  async connections(): Promise<Connection[]> {
    const s = this.requireSession();
    const json = await this.request(s.baseUrl, '/llu/connections');
    const list: any[] = Array.isArray(json?.data) ? json.data : [];
    return list.map((c) => ({
      patientId: String(c.patientId),
      firstName: c.firstName ?? '',
      lastName: c.lastName ?? '',
      targetLow: c.targetLow ?? 70,
      targetHigh: c.targetHigh ?? 180,
      latest: toReading(c.glucoseMeasurement ?? c.glucoseItem),
    }));
  }

  async graph(patientId: string): Promise<GraphResult> {
    const s = this.requireSession();
    const json = await this.request(s.baseUrl, `/llu/connections/${encodeURIComponent(patientId)}/graph`);
    const data = json?.data ?? {};
    const history = (Array.isArray(data.graphData) ? data.graphData : [])
      .map(toReading)
      .filter((r: Reading | null): r is Reading => r !== null)
      .sort((a: Reading, b: Reading) => a.at.getTime() - b.at.getTime());
    const sensor = data.activeSensors?.[0]?.sensor;
    return {
      latest: toReading(data.connection?.glucoseMeasurement),
      history,
      sensorStartedAt: typeof sensor?.a === 'number' ? new Date(sensor.a * 1000) : null,
    };
  }
}
