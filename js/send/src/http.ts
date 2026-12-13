import { NexbitConnectionError, NexbitSendError } from "./errors.js";

export const DEFAULT_BASE_URL = "https://api.send.getnexbit.com";
export const VERSION = "0.1.0";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** API key (nbk_live_... or nbk_test_...). Defaults to the NEXBIT_SEND_API_KEY environment variable where there is one. */
  apiKey?: string;
  /** API address. Defaults to https://api.send.getnexbit.com, or NEXBIT_SEND_API_URL. */
  baseUrl?: string;
  /** Per-attempt timeout in milliseconds (default 30 000). */
  timeout?: number;
  /** Retries for 429, 5xx and network errors (default 2). Sends are retried safely because each carries an Idempotency-Key. */
  maxRetries?: number;
  /** Act on a sub-account (acc_...) with a parent key that has full_access. */
  account?: string;
  /** A fetch implementation (defaults to the global fetch). */
  fetch?: FetchLike;
  /** Extra headers sent with every request. */
  headers?: Record<string, string>;
}

export interface RequestOptions {
  /** Idempotency-Key for this POST. Sends get one automatically when you leave it out. */
  idempotencyKey?: string;
  /** Overrides the client's sub-account for this request. */
  account?: string;
  /** Overrides the client's timeout for this request (milliseconds). */
  timeout?: number;
  /** Aborts the request. */
  signal?: AbortSignal;
}

type Query = Record<string, string | number | boolean | undefined | null>;

function env(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

/** A random key: crypto.randomUUID where there is one (Node 19+, browsers, edge runtimes), getRandomValues otherwise. */
export function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason);
    });
  });

/** Seconds from a Retry-After header: delta seconds or an HTTP date. */
export function parseRetryAfter(v: string | null, now = Date.now()): number | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}

export class Http {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeout: number;
  private readonly maxRetries: number;
  private readonly account: string | undefined;
  private readonly fetchImpl: FetchLike;
  private readonly headers: Record<string, string>;
  /** Base back-off in milliseconds (tests set it to 0). */
  backoffMs = 500;

  constructor(opts: ClientOptions = {}) {
    const key = opts.apiKey ?? env("NEXBIT_SEND_API_KEY");
    if (!key) throw new Error("Nexbit Send: an API key is required (apiKey option or NEXBIT_SEND_API_KEY).");
    this.apiKey = key;
    this.baseUrl = (opts.baseUrl ?? env("NEXBIT_SEND_API_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = opts.timeout ?? 30_000;
    this.maxRetries = Math.max(0, opts.maxRetries ?? 2);
    this.account = opts.account;
    const f = opts.fetch ?? (globalThis as { fetch?: FetchLike }).fetch;
    if (!f) throw new Error("Nexbit Send: no fetch available; pass the fetch option.");
    this.fetchImpl = f;
    this.headers = opts.headers ?? {};
  }

  url(path: string, query?: Query): string {
    const u = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    return u.toString();
  }

  async request<T>(method: string, path: string, init: { query?: Query; body?: unknown; idempotent?: boolean; raw?: boolean } & RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.headers,
      Authorization: `Bearer ${this.apiKey}`,
      "User-Agent": `nexbit-send-node/${VERSION}`,
    };
    const account = init.account ?? this.account;
    if (account) headers["Nexbit-Account"] = account;
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    // A POST that creates or sends is only retried with a key, so a retry never sends twice.
    const key = init.idempotencyKey ?? (init.idempotent ? newIdempotencyKey() : undefined);
    if (key) headers["Idempotency-Key"] = key;
    const retryable = method === "GET" || method === "DELETE" || method === "PATCH" || !!key;

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timeout = init.timeout ?? this.timeout;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeout);
      const onAbort = () => ctrl.abort();
      init.signal?.addEventListener("abort", onAbort);
      let res: Response;
      try {
        res = await this.fetchImpl(this.url(path, init.query), { method, headers, body, signal: ctrl.signal });
      } catch (err) {
        clearTimeout(timer);
        init.signal?.removeEventListener("abort", onAbort);
        if (init.signal?.aborted) throw err;
        if (retryable && attempt < this.maxRetries) {
          await sleep(this.delay(attempt), init.signal);
          continue;
        }
        throw new NexbitConnectionError(timedOut ? `Nexbit Send: no answer within ${timeout} ms` : "Nexbit Send: could not reach the API", { cause: err, timedOut });
      }
      clearTimeout(timer);
      init.signal?.removeEventListener("abort", onAbort);

      if (res.ok) {
        if (init.raw) return (await res.text()) as T;
        if (res.status === 204) return undefined as T;
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }
      const retryAfter = parseRetryAfter(res.headers.get("Retry-After"));
      const transient = res.status === 429 || res.status >= 500;
      if (transient && retryable && attempt < this.maxRetries) {
        await res.body?.cancel().catch(() => {});
        await sleep(retryAfter !== undefined ? Math.min(retryAfter, 60) * 1000 : this.delay(attempt), init.signal);
        continue;
      }
      throw await toError(res, retryAfter);
    }
  }

  private delay(attempt: number): number {
    const base = this.backoffMs * 2 ** attempt;
    return Math.min(8_000, base / 2 + Math.random() * (base / 2));
  }
}

async function toError(res: Response, retryAfter: number | undefined): Promise<NexbitSendError> {
  let env: { error?: { type?: string; code?: string; message?: string; param?: string; request_id?: string } } = {};
  try {
    env = (await res.json()) as typeof env;
  } catch {
    // Not JSON (a proxy's page): fall back to the status.
  }
  const e = env.error ?? {};
  return new NexbitSendError({
    status: res.status,
    type: e.type ?? (res.status >= 500 ? "internal" : "invalid_request"),
    code: e.code ?? `http_${res.status}`,
    message: e.message ?? `Nexbit Send answered ${res.status}`,
    param: e.param,
    requestId: e.request_id ?? res.headers.get("Request-Id") ?? undefined,
    retryAfter,
  });
}
