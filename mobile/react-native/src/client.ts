import { NexbitSendError } from "./errors.js";

export const VERSION = "0.1.0";

/** A client token minted by your server (`POST /v1/client-tokens`), as your app receives it. */
export interface ClientToken {
  /** `nbct_live_...` or `nbct_test_...`. */
  token: string;
  /** When it stops working: a Date, or the `expires_at` string your server got from Nexbit Send. */
  expiresAt: Date | string;
}

/** Returns a fresh client token, usually by calling your own backend. Called again when one expires or is used up. */
export type TokenProvider = () => Promise<ClientToken>;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface SendTemplateInput {
  templateId: string;
  from: string;
  to: string | string[];
  data?: Record<string, JsonValue>;
  cc?: string[];
  tags?: Record<string, string>;
  metadata?: Record<string, string>;
  /** Made up when omitted, and the same on every retry, so a retry never sends twice. */
  idempotencyKey?: string;
}

/** A full message request. With a client token only the fields of SendTemplateInput are allowed. */
export interface SendRequest {
  from: string;
  to: string | string[];
  cc?: string[];
  template_id?: string;
  template_data?: Record<string, JsonValue>;
  /** Servers only. */
  subject?: string;
  /** Servers only. */
  html?: string;
  /** Servers only. */
  text?: string;
  /** Servers only. */
  bcc?: string[];
  /** Servers only. */
  reply_to?: string[];
  tags?: Record<string, string>;
  metadata?: Record<string, string>;
}

export interface Recipient {
  id: string;
  address: string;
  kind: string;
  status: string;
}

export interface MessageResult {
  id: string;
  object: "message";
  status: string;
  mode: "live" | "test";
  recipients: Recipient[];
}

export interface Message extends MessageResult {
  from: string;
  subject: string;
  template_id: string | null;
  created_at: string;
  [key: string]: unknown;
}

export interface ClientTokenGrant {
  id: string;
  object: "client_token";
  /** Only in the mint answer. */
  token?: string;
  mode: "live" | "test";
  template_ids: string[];
  allowed_recipients: string[];
  allowed_recipient_domains: string[];
  max_sends: number;
  sends_used: number;
  metadata: Record<string, string>;
  created_at: string;
  expires_at: string;
}

export interface NexbitSendOptions {
  /** Default https://api.send.getnexbit.com */
  baseUrl?: string;
  /** Per attempt, in milliseconds. Default 30 000. */
  timeoutMs?: number;
  /** Extra attempts after a 429 (`rate_limited`), a 5xx answer or a network failure. Default 2. */
  maxRetries?: number;
  /** Your own fetch (for tests or a custom network layer). */
  fetch?: typeof fetch;
  /** For tests. */
  now?: () => number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
  /** For tests. */
  random?: () => number;
}

type Auth = { apiKey: string; tokenProvider?: never } | { tokenProvider: TokenProvider; apiKey?: never };

let warned = false;

/** True inside a React Native app (Hermes or JSC), where an API key would ship in the bundle. */
function inReactNative(): boolean {
  const nav = (globalThis as { navigator?: { product?: string } }).navigator;
  return nav?.product === "ReactNative";
}

/** @internal */
export function resetWarningForTests(): void {
  warned = false;
}

function uuid(random: () => number): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * The Nexbit Send client for React Native and Expo.
 *
 * In an app, sign in with a token provider: your backend mints a short-lived client token for the signed-in user
 * (`POST /v1/client-tokens`). An API key in an app ships inside the bundle where anyone can read it.
 *
 * ```ts
 * const send = new NexbitSend({ tokenProvider: () => api.post("/nexbit-token").then((r) => r.data) });
 * await send.sendTemplate({ templateId: "sign-in-code", from: "Kolade Market <hello@kolade.example>", to: email, data: { code } });
 * ```
 */
export class NexbitSend {
  private readonly apiKey: string | undefined;
  private readonly provider: TokenProvider | undefined;
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private cached: { token: string; expiresAt: number } | undefined;
  private pending: Promise<string> | undefined;

  constructor(auth: Auth, options: NexbitSendOptions = {}) {
    if (auth.apiKey !== undefined) {
      if (!/^nbk_(live|test)_/.test(auth.apiKey)) throw new TypeError("An API key starts with nbk_live_ or nbk_test_.");
      if (inReactNative() && !warned) {
        warned = true;
        console.warn(
          "Nexbit Send: this app holds an API key. Anyone can read it from the app bundle and send email as you. " +
            "Mint client tokens on your server instead: https://send.getnexbit.com/docs/mobile",
        );
      }
    } else if (typeof auth.tokenProvider !== "function") {
      throw new TypeError("Give an apiKey (servers) or a tokenProvider (apps).");
    }
    const maxRetries = options.maxRetries ?? 2;
    if (!Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 10) throw new RangeError("maxRetries must be between 0 and 10.");
    this.apiKey = auth.apiKey;
    this.provider = auth.tokenProvider;
    this.base = (options.baseUrl ?? "https://api.send.getnexbit.com").replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = maxRetries;
    const f = options.fetch ?? (globalThis.fetch as typeof fetch | undefined);
    if (!f) throw new TypeError("No fetch available: pass options.fetch.");
    this.fetchFn = f;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = options.random ?? Math.random;
  }

  /** Sends a template: the call an app makes. */
  sendTemplate(input: SendTemplateInput): Promise<MessageResult> {
    const req: SendRequest = { from: input.from, to: input.to, template_id: input.templateId };
    if (input.data && Object.keys(input.data).length) req.template_data = input.data;
    if (input.cc?.length) req.cc = input.cc;
    if (input.tags && Object.keys(input.tags).length) req.tags = input.tags;
    if (input.metadata && Object.keys(input.metadata).length) req.metadata = input.metadata;
    return this.send(req, input.idempotencyKey);
  }

  /** `POST /v1/messages`. */
  send(request: SendRequest, idempotencyKey?: string): Promise<MessageResult> {
    const to = Array.isArray(request.to) ? request.to : [request.to];
    if (!to.length || to.some((t) => !t)) {
      return Promise.reject(new NexbitSendError({ message: "Add at least one recipient.", code: "missing_field", status: 0, param: "to" }));
    }
    return this.call<MessageResult>("POST", "/v1/messages", request, idempotencyKey ?? uuid(this.random));
  }

  /** `GET /v1/messages/{id}`. With a client token, only messages that token sent. */
  getMessage(id: string): Promise<Message> {
    if (!/^msg_[0-9a-z]{26}$/.test(id)) {
      return Promise.reject(new NexbitSendError({ message: "A message id looks like msg_ followed by 26 characters.", code: "invalid_id", status: 0, param: "id" }));
    }
    return this.call<Message>("GET", `/v1/messages/${id}`);
  }

  /** Client tokens: mint and revoke on your server (Node), never in the app. */
  readonly clientTokens = {
    create: (input: {
      templateIds: string[];
      allowedRecipients?: string[];
      allowedRecipientDomains?: string[];
      maxSends?: number;
      ttlSeconds?: number;
      metadata?: Record<string, string>;
    }): Promise<ClientTokenGrant> => {
      if (!this.apiKey) return Promise.reject(new NexbitSendError({ message: "Mint client tokens on your server, with an API key.", code: "api_key_required", status: 0 }));
      const body: Record<string, unknown> = { template_ids: input.templateIds, max_sends: input.maxSends ?? 1, ttl_seconds: input.ttlSeconds ?? 600 };
      if (input.allowedRecipients?.length) body.allowed_recipients = input.allowedRecipients;
      if (input.allowedRecipientDomains?.length) body.allowed_recipient_domains = input.allowedRecipientDomains;
      if (input.metadata && Object.keys(input.metadata).length) body.metadata = input.metadata;
      return this.call<ClientTokenGrant>("POST", "/v1/client-tokens", body, uuid(this.random));
    },
    revoke: async (id: string): Promise<void> => {
      if (!this.apiKey) throw new NexbitSendError({ message: "Revoke client tokens on your server, with an API key.", code: "api_key_required", status: 0 });
      await this.call("DELETE", `/v1/client-tokens/${encodeURIComponent(id)}`);
    },
  };

  /** Forgets the cached client token (after sign-out, for example). */
  clearClientToken(): void {
    this.cached = undefined;
  }

  private async bearer(forceNew: boolean): Promise<string> {
    if (this.apiKey) return this.apiKey;
    const c = this.cached;
    // Refresh 30 seconds early so a request never leaves with a token about to lapse.
    if (!forceNew && c && this.now() + 30_000 < c.expiresAt) return c.token;
    if (this.pending) return this.pending;
    const p = (async () => {
      let fresh: ClientToken;
      try {
        fresh = await this.provider!();
      } catch (e) {
        if (e instanceof NexbitSendError) throw e;
        throw new NexbitSendError({ message: `Could not get a client token from your server: ${String(e)}`, code: "client_token_unavailable", status: 0, cause: e });
      }
      if (!fresh || typeof fresh.token !== "string" || !fresh.token.startsWith("nbct_")) {
        throw new NexbitSendError({ message: "The token provider must return a client token (nbct_...), never an API key.", code: "client_token_unavailable", status: 0 });
      }
      const exp = fresh.expiresAt instanceof Date ? fresh.expiresAt.getTime() : Date.parse(fresh.expiresAt);
      if (!Number.isFinite(exp)) {
        throw new NexbitSendError({ message: "The token provider returned no valid expiresAt.", code: "client_token_unavailable", status: 0 });
      }
      this.cached = { token: fresh.token, expiresAt: exp };
      return fresh.token;
    })();
    this.pending = p;
    try {
      return await p;
    } finally {
      if (this.pending === p) this.pending = undefined;
    }
  }

  /** Retry-After when given (capped at a minute), else 0.5 s, 1 s, 2 s... with jitter. */
  backoffMs(attempt: number, retryAfter: number | undefined): number {
    if (retryAfter !== undefined && retryAfter >= 0) return Math.min(retryAfter, 60) * 1000;
    const base = 500 * 2 ** Math.min(attempt - 1, 6);
    return Math.round(base * (0.8 + 0.4 * this.random()));
  }

  private async call<T>(method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
    let refreshed = false;
    let attempt = 0;
    for (;;) {
      const token = await this.bearer(false);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "X-Nexbit-Client": `nexbit-send-react-native/${VERSION}`,
      };
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      let err: NexbitSendError;
      const ctl = typeof AbortController === "function" ? new AbortController() : undefined;
      const timer = ctl ? setTimeout(() => ctl.abort(), this.timeoutMs) : undefined;
      try {
        const res = await this.fetchFn(this.base + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctl?.signal,
        });
        const text = await res.text();
        let parsed: unknown;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = undefined;
        }
        if (res.ok) {
          if (parsed === undefined) throw new NexbitSendError({ message: "Nexbit Send answered in an unexpected shape.", code: "invalid_response", status: res.status });
          return parsed as T;
        }
        const e = (parsed as { error?: { code?: string; message?: string; param?: string; request_id?: string } } | undefined)?.error;
        const ra = res.headers.get("Retry-After");
        const retryAfter = ra !== null && /^\s*\d+\s*$/.test(ra) ? Number(ra) : undefined;
        err = new NexbitSendError({
          message: e?.message ?? `Nexbit Send answered ${res.status}.`,
          code: e?.code ?? (res.status === 429 ? "rate_limited" : `http_${res.status}`),
          status: res.status,
          param: e?.param,
          requestId: e?.request_id ?? res.headers.get("X-Request-Id") ?? undefined,
          retryAfter,
        });
      } catch (e) {
        if (e instanceof NexbitSendError) throw e;
        err = new NexbitSendError({ message: `Could not reach Nexbit Send: ${e instanceof Error ? e.message : String(e)}`, code: "network_error", status: 0, cause: e });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      // A client token that lapsed or ran out: ask the provider once for a new one.
      if (this.provider && !refreshed && (err.isClientTokenInvalid || err.code === "client_token_exhausted")) {
        refreshed = true;
        this.cached = undefined;
        await this.bearer(true);
        continue;
      }
      const retryable = err.status === 0 || err.status >= 500 || (err.status === 429 && err.code === "rate_limited");
      if (!retryable || attempt >= this.maxRetries) throw err;
      attempt++;
      await this.sleep(this.backoffMs(attempt, err.retryAfter));
    }
  }
}
