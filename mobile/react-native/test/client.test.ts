import { afterEach, describe, expect, it, vi } from "vitest";
import { NexbitSend, NexbitSendError, type ClientToken } from "../src/index.js";
import { resetWarningForTests } from "../src/client.js";

const KEY = "nbk_test_0123456789abcdefghjkmnpqrstvwxyz0123456789abcdefghjk";
const MSG = "msg_01jd8x6x6p3v1k4m7q9r2s5t8w";

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A fake fetch answering from a queue and recording requests. */
function fakeFetch(replies: Reply[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = replies.shift() ?? { status: 599, body: {} };
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const accepted = { status: 202, body: { id: MSG, object: "message", status: "queued", mode: "test", recipients: [{ id: "rcp_1", address: "ada@example.test", kind: "to", status: "queued" }] } };
const failure = (status: number, code: string, headers?: Record<string, string>) => ({ status, headers, body: { error: { type: "x", code, message: `m ${code}`, param: "from", request_id: "req_1" } } });

function setup(replies: Reply[], auth: ConstructorParameters<typeof NexbitSend>[0] = { apiKey: KEY }, extra = {}) {
  const f = fakeFetch(replies);
  const sleeps: number[] = [];
  let now = Date.parse("2026-12-13T10:00:00Z");
  const client = new NexbitSend(auth, { fetch: f.fn, baseUrl: "https://api.send.test/", sleep: async (ms) => void sleeps.push(ms), random: () => 0.5, now: () => now, ...extra });
  return { client, calls: f.calls, sleeps, advance: (ms: number) => (now += ms), now: () => now };
}

const headers = (init: RequestInit) => init.headers as Record<string, string>;
const body = (init: RequestInit) => JSON.parse(init.body as string) as Record<string, unknown>;

afterEach(() => {
  resetWarningForTests();
  delete (globalThis as { navigator?: unknown }).navigator;
  vi.restoreAllMocks();
});

describe("NexbitSend", () => {
  it("sends a template with a key", async () => {
    const { client, calls } = setup([accepted]);
    const r = await client.sendTemplate({ templateId: "sign-in-code", from: "Kolade <hello@kolade.example>", to: "ada@example.test", data: { code: "482913", items: [{ qty: 2 }] } });
    expect(r.id).toBe(MSG);
    expect(calls[0]!.url).toBe("https://api.send.test/v1/messages");
    expect(headers(calls[0]!.init).Authorization).toBe(`Bearer ${KEY}`);
    expect(headers(calls[0]!.init)["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    const b = body(calls[0]!.init);
    expect(b.template_id).toBe("sign-in-code");
    expect(b).not.toHaveProperty("cc");
    expect(b).not.toHaveProperty("html");
  });

  it("retries 5xx and network failures with the same idempotency key", async () => {
    const { client, calls, sleeps } = setup([failure(503, "unavailable"), new TypeError("Network request failed"), accepted]);
    await client.sendTemplate({ templateId: "t", from: "a@acme.test", to: ["ada@example.test"] });
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => headers(c.init)["Idempotency-Key"])).size).toBe(1);
    expect(sleeps).toEqual([500, 1000]);
  });

  it("honours Retry-After", async () => {
    const { client, sleeps } = setup([failure(429, "rate_limited", { "Retry-After": "3" }), accepted]);
    await client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" });
    expect(sleeps).toEqual([3000]);
  });

  it("gives up after maxRetries and does not retry client errors", async () => {
    const a = setup([failure(502, "x"), failure(502, "x"), failure(502, "x")]);
    await expect(a.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "x@example.test" })).rejects.toMatchObject({ status: 502 });
    expect(a.calls).toHaveLength(3);
    const b = setup([failure(422, "missing_field")]);
    const e = await b.client.sendTemplate({ templateId: "t", from: "", to: "x@example.test" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NexbitSendError);
    expect(e).toMatchObject({ code: "missing_field", param: "from", requestId: "req_1", status: 422 });
    expect(b.calls).toHaveLength(1);
    expect(b.sleeps).toEqual([]);
  });

  it("caches the client token until it nearly expires", async () => {
    let n = 0;
    const s = setup([accepted, accepted, accepted], {
      tokenProvider: async (): Promise<ClientToken> => ({ token: `nbct_test_${++n}`, expiresAt: new Date(s.now() + 600_000).toISOString() }),
    });
    await s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" });
    await s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" });
    expect(n).toBe(1);
    s.advance(580_000);
    await s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" });
    expect(n).toBe(2);
    expect(s.calls.map((c) => headers(c.init).Authorization)).toEqual(["Bearer nbct_test_1", "Bearer nbct_test_1", "Bearer nbct_test_2"]);
  });

  it("shares one token fetch between concurrent sends", async () => {
    let n = 0;
    const s = setup([accepted, accepted, accepted], {
      tokenProvider: async () => {
        n++;
        await Promise.resolve();
        return { token: "nbct_test_x", expiresAt: new Date(s.now() + 600_000) };
      },
    });
    await Promise.all([1, 2, 3].map(() => s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" })));
    expect(n).toBe(1);
  });

  it("refreshes an expired or exhausted token once", async () => {
    let n = 0;
    const s = setup([failure(401, "client_token_expired"), accepted, failure(429, "client_token_exhausted"), failure(429, "client_token_exhausted")], {
      tokenProvider: async () => ({ token: `nbct_test_${++n}`, expiresAt: new Date(s.now() + 600_000) }),
    });
    await s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" });
    expect(n).toBe(2);
    await expect(s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" })).rejects.toMatchObject({ code: "client_token_exhausted" });
    expect(n).toBe(3);
    expect(s.sleeps).toEqual([]);
  });

  it("refuses an API key from the token provider, and provider failures", async () => {
    const a = setup([], { tokenProvider: async () => ({ token: KEY, expiresAt: new Date(Date.now() + 600_000) }) });
    await expect(a.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" })).rejects.toMatchObject({ code: "client_token_unavailable" });
    expect(a.calls).toHaveLength(0);
    const b = setup([], { tokenProvider: async () => Promise.reject(new Error("backend down")) });
    await expect(b.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: "ada@example.test" })).rejects.toMatchObject({ code: "client_token_unavailable" });
  });

  it("mints and revokes on a server, never in an app", async () => {
    const grant = { id: "ctk_1", object: "client_token", token: "nbct_test_abc", mode: "test", template_ids: ["tpl_1"], allowed_recipients: ["ada@example.test"], allowed_recipient_domains: [], max_sends: 2, sends_used: 0, metadata: {}, created_at: "x", expires_at: "2026-12-13T10:10:00.000Z" };
    const s = setup([{ status: 201, body: grant }, { status: 200, body: { id: "ctk_1", deleted: true } }]);
    const g = await s.client.clientTokens.create({ templateIds: ["sign-in-code"], allowedRecipients: ["ada@example.test"], maxSends: 2 });
    expect(g.token).toBe("nbct_test_abc");
    expect(body(s.calls[0]!.init)).toEqual({ template_ids: ["sign-in-code"], allowed_recipients: ["ada@example.test"], max_sends: 2, ttl_seconds: 600 });
    await s.client.clientTokens.revoke("ctk_1");
    expect(s.calls[1]!.init.method).toBe("DELETE");
    const app = setup([], { tokenProvider: async () => ({ token: "nbct_test_1", expiresAt: new Date(Date.now() + 600_000) }) });
    await expect(app.client.clientTokens.create({ templateIds: ["t"] })).rejects.toMatchObject({ code: "api_key_required" });
  });

  it("checks message ids and inputs", async () => {
    const s = setup([]);
    await expect(s.client.getMessage("../v1/api-keys")).rejects.toMatchObject({ code: "invalid_id" });
    await expect(s.client.sendTemplate({ templateId: "t", from: "a@acme.test", to: [] })).rejects.toMatchObject({ code: "missing_field" });
    expect(() => new NexbitSend({ apiKey: "sk_live_x" })).toThrow(TypeError);
    expect(s.client.backoffMs(1, undefined)).toBe(500);
    expect(s.client.backoffMs(4, undefined)).toBe(4000);
    expect(s.client.backoffMs(1, 600)).toBe(60_000);
  });

  it("warns once when an app holds an API key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    (globalThis as { navigator?: unknown }).navigator = { product: "ReactNative" };
    new NexbitSend({ apiKey: KEY }, { fetch: fakeFetch([]).fn });
    new NexbitSend({ apiKey: KEY }, { fetch: fakeFetch([]).fn });
    new NexbitSend({ tokenProvider: async () => ({ token: "nbct_test_1", expiresAt: new Date() }) }, { fetch: fakeFetch([]).fn });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
