/**
 * Keenable REST client. Plain HTTP rather than the `keenable` SDK because we need
 * parameters the SDK doesn't expose yet (`query_time`, `objective`) and Time Machine,
 * which has no SDK binding. Without an API key, search and fetch use the keyless
 * public endpoints; Time Machine needs a key. Monitors use the official SDK
 * (see monitors.ts).
 */
const BASE_URL = "https://api.keenable.ai";
const APP_TITLE = "sliding-doors";
/** Keenable's limit: 10 requests a second, shared by every key in the organization. */
export const KEENABLE_MAX_PER_SECOND = 10;

/**
 * Sliding-window limiter: at most `max` calls start in any `windowMs`. A caller
 * over the limit waits for the oldest call to leave the window.
 */
export class RateLimiter {
  private readonly starts: number[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly max: number,
    private readonly windowMs = 1000,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Resolves when the caller may send a request. Callers are served in order. */
  acquire(): Promise<void> {
    const turn = this.queue.then(() => this.waitForSlot());
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const t = this.now();
      while (this.starts.length > 0 && this.starts[0]! <= t - this.windowMs) this.starts.shift();
      if (this.starts.length < this.max) {
        this.starts.push(t);
        return;
      }
      await this.sleep(this.starts[0]! + this.windowMs - t);
    }
  }
}

/** One limiter per process: the server uses a single organization key. */
const sharedLimiter = new RateLimiter(KEENABLE_MAX_PER_SECOND);

export interface SearchResult {
  title: string;
  url: string;
  description?: string;
  snippet?: string;
  published_at?: string | null;
  acquired_at?: string | null;
}

export interface SearchParams {
  query: string;
  mode?: "pro" | "realtime";
  maxResults?: number;
  /** The web as it stood at this moment (ISO date or timestamp). Works on the keyless endpoint too. */
  queryTime?: string;
  publishedAfter?: string;
  publishedBefore?: string;
  site?: string;
  objective?: string;
  snippetMaxLength?: number;
}

export interface FetchedPage {
  url: string;
  /** Time Machine only: `ok`, or why there is no content (`not_captured`, `no_content`, `failed`). */
  status?: "ok" | "not_captured" | "no_content" | "failed" | string;
  content?: string;
  title?: string;
  /** When Keenable captured this copy (Time Machine). */
  acquired_at?: string | null;
  published_at?: string | null;
  error?: { status?: number; code?: string; message?: string };
}

export interface TimeMachineVersion {
  acquired_at: string;
  [key: string]: unknown;
}

export class KeenableError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    /** For a 429: how long Keenable asked us to wait. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "KeenableError";
  }

  /** True when the organization lacks a feature (e.g. Time Machine early access) or a key is missing. */
  get isUnavailable(): boolean {
    return this.status === 401 || this.status === 403 || this.code === "time_machine_not_enabled";
  }
}

export class KeenableClient {
  constructor(
    private readonly apiKey?: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly limiter: RateLimiter = sharedLimiter,
  ) {}

  get hasKey(): boolean {
    return Boolean(this.apiKey);
  }

  async search(params: SearchParams): Promise<SearchResult[]> {
    const body = {
      query: params.query,
      mode: params.mode,
      max_results: params.maxResults,
      query_time: params.queryTime,
      published_after: params.publishedAfter,
      published_before: params.publishedBefore,
      site: params.site,
      objective: params.objective,
      snippet_max_length: params.snippetMaxLength,
    };
    const path = this.apiKey ? "/v1/search" : "/v1/search/public";
    const data = await this.post<{ results?: SearchResult[] }>(path, body);
    return data.results ?? [];
  }

  async fetchPages(urls: string[]): Promise<FetchedPage[]> {
    const path = this.apiKey ? "/v1/fetch" : "/v1/fetch/public";
    const data = await this.post<{ results?: FetchedPage[] }>(path, { urls });
    return data.results ?? [];
  }

  // --- Time Machine (Early Access, key required) ---

  async timeMachineSearch(query: string, asOf: string, maxResults = 10): Promise<SearchResult[]> {
    this.requireKey("Time Machine");
    const data = await this.post<{ results?: SearchResult[] }>("/v1/time-machine/search", {
      query,
      as_of: rfc3339(asOf),
      max_results: maxResults,
    });
    return data.results ?? [];
  }

  async timeMachineVersions(
    url: string,
    options: { from?: string; to?: string; collapse?: "hour" | "day" | "week" | "month" | "year" | "none" } = {},
  ): Promise<TimeMachineVersion[]> {
    this.requireKey("Time Machine");
    const data = await this.post<{ versions?: TimeMachineVersion[]; items?: TimeMachineVersion[] }>(
      "/v1/time-machine/versions",
      { url, from: options.from, to: options.to, collapse: options.collapse ?? "month", limit: 1000 },
    );
    return data.versions ?? data.items ?? [];
  }

  /** Reads up to 10 pages as they were at `asOf` (the newest capture at or before it). */
  async timeMachineFetch(urls: string[], asOf: string, maxChars?: number): Promise<FetchedPage[]> {
    this.requireKey("Time Machine");
    const data = await this.post<{ results?: FetchedPage[] }>("/v1/time-machine/fetch", {
      urls,
      as_of: rfc3339(asOf),
      content: maxChars ? { max_chars: maxChars } : undefined,
    });
    return data.results ?? [];
  }

  private requireKey(feature: string): void {
    if (!this.apiKey) throw new KeenableError(`${feature} needs a Keenable API key`, 401, "missing_api_key");
  }

  private post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    return this.request<T>("POST", path, body, headers);
  }

  /**
   * Keenable limits an organization to 10 requests a second. Every attempt
   * waits for the shared limiter first; if a 429 still comes back, it waits as long as Keenable says (Retry-After,
   * else 1 s, plus jitter) and retries, up to 4 times.
   */
  private async request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.requestOnce<T>(method, path, body, headers);
      } catch (err) {
        if (!(err instanceof KeenableError) || err.status !== 429 || attempt >= 3) throw err;
        await new Promise((r) => setTimeout(r, (err.retryAfterMs ?? 1000) + Math.random() * 500));
      }
    }
  }

  private async requestOnce<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    await this.limiter.acquire();
    const res = await this.fetchImpl(BASE_URL + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Keenable-Title": APP_TITLE,
        ...(this.apiKey ? { "X-API-Key": this.apiKey } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body, (_k, v) => (v === undefined ? undefined : v)),
    });
    const text = await res.text();
    if (!res.ok) {
      let code: string | undefined;
      let message = text.slice(0, 300);
      try {
        const err = JSON.parse(text) as { code?: string; error?: { code?: string; message?: string }; message?: string };
        code = err.code ?? err.error?.code;
        message = err.message ?? err.error?.message ?? message;
      } catch {
        // keep the raw text
      }
      const retryAfter = Number(res.headers.get("retry-after"));
      throw new KeenableError(`Keenable ${method} ${path} failed (${res.status}): ${message}`, res.status, code, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
}

/** Time Machine wants a full RFC 3339 timestamp; a bare date means midnight UTC. */
export function rfc3339(asOf: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? `${asOf}T00:00:00Z` : asOf;
}
