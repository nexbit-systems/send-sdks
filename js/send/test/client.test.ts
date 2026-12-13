import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NexbitConnectionError, NexbitSend, NexbitSendError } from "../src/index.js";
import { parseRetryAfter } from "../src/http.js";
import { FakeSend, page } from "./fake.js";

let fake: FakeSend;
let send: NexbitSend;

beforeEach(async () => {
  fake = await new FakeSend().start();
  send = new NexbitSend({ apiKey: "nbk_test_abc123", baseUrl: fake.url, maxRetries: 2 });
  send.http.backoffMs = 0;
});
afterEach(() => fake.stop());

const accepted = { id: "msg_1", object: "message", status: "queued", recipients: [{ id: "rcp_1", address: "ada@example.test", status: "queued" }] };

describe("messages.send", () => {
  it("posts JSON with the key, a user agent and an automatic Idempotency-Key", async () => {
    fake.answer({ status: 202, json: accepted });
    const r = await send.messages.send({ from: "Kolade <hi@kolade.example>", to: "ada@example.test", subject: "Hi", text: "Hello" });
    expect(r.id).toBe("msg_1");
    const s = fake.seen[0]!;
    expect(s.method).toBe("POST");
    expect(s.url).toBe("/v1/messages");
    expect(s.headers.authorization).toBe("Bearer nbk_test_abc123");
    expect(s.headers["user-agent"]).toMatch(/^nexbit-send-node\/0\./);
    expect(s.headers["idempotency-key"]).toMatch(/.{16,}/);
    expect(JSON.parse(s.body)).toEqual({ from: "Kolade <hi@kolade.example>", to: "ada@example.test", subject: "Hi", text: "Hello" });
  });

  it("uses the caller's Idempotency-Key and sub-account", async () => {
    fake.answer({ status: 202, json: accepted });
    await send.messages.send({ from: "a@b.example", to: "c@d.example", text: "x" }, { idempotencyKey: "order-42", account: "acc_9" });
    expect(fake.seen[0]!.headers["idempotency-key"]).toBe("order-42");
    expect(fake.seen[0]!.headers["nexbit-account"]).toBe("acc_9");
  });

  it("retries a 503 with the same Idempotency-Key, so the retry can't send twice", async () => {
    fake.answer({ status: 503, json: { error: { type: "unavailable", code: "unavailable", message: "Try again" } } }, { status: 202, json: accepted });
    const r = await send.messages.send({ from: "a@b.example", to: "c@d.example", text: "x" });
    expect(r.id).toBe("msg_1");
    expect(fake.seen).toHaveLength(2);
    expect(fake.seen[0]!.headers["idempotency-key"]).toBe(fake.seen[1]!.headers["idempotency-key"]);
  });

  it("honours Retry-After on 429", async () => {
    fake.answer({ status: 429, headers: { "Retry-After": "0" }, json: { error: { type: "rate_limited", code: "rate_limited", message: "Slow down" } } }, { status: 202, json: accepted });
    await send.messages.send({ from: "a@b.example", to: "c@d.example", text: "x" });
    expect(fake.seen).toHaveLength(2);
  });

  it("gives up after maxRetries with a typed error", async () => {
    const busy = { status: 429, headers: { "Retry-After": "0" }, json: { error: { type: "rate_limited", code: "rate_limited", message: "Slow down", request_id: "req_7" } } };
    fake.answer(busy, busy, busy);
    const err = await send.messages.send({ from: "a@b.example", to: "c@d.example", text: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NexbitSendError);
    const e = err as NexbitSendError;
    expect([e.status, e.type, e.code, e.requestId, e.retryAfter]).toEqual([429, "rate_limited", "rate_limited", "req_7", 0]);
    expect(fake.seen).toHaveLength(3);
  });

  it("does not retry a 4xx and carries code and param", async () => {
    fake.answer({ status: 422, json: { error: { type: "invalid_request", code: "missing_field", message: 'The field "to" is required.', param: "to" } } });
    const e = (await send.messages.send({ from: "a@b.example", to: [], text: "x" }).catch((x: unknown) => x)) as NexbitSendError;
    expect([e.status, e.code, e.param, e.message]).toEqual([422, "missing_field", "to", 'The field "to" is required.']);
    expect(fake.seen).toHaveLength(1);
  });

  it("falls back to the status when the error body isn't JSON", async () => {
    fake.answer({ status: 502, text: "<html>bad gateway</html>" });
    const s = new NexbitSend({ apiKey: "nbk_test_x", baseUrl: fake.url, maxRetries: 0 });
    const e = (await s.messages.get("msg_1").catch((x: unknown) => x)) as NexbitSendError;
    expect([e.status, e.type, e.code]).toEqual([502, "internal", "http_502"]);
  });

  it("reports a dropped connection as NexbitConnectionError after retrying", async () => {
    fake.answer({ drop: true }, { drop: true }, { drop: true });
    const e = await send.messages.get("msg_1").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NexbitConnectionError);
    expect(fake.seen).toHaveLength(3);
  });

  it("times out", async () => {
    fake.answer({ hang: true });
    const slow = new NexbitSend({ apiKey: "nbk_test_x", baseUrl: fake.url, timeout: 50, maxRetries: 0 });
    const e = (await slow.messages.get("msg_1").catch((x: unknown) => x)) as NexbitConnectionError;
    expect(e).toBeInstanceOf(NexbitConnectionError);
    expect(e.timedOut).toBe(true);
  });
});

describe("batch", () => {
  it("sends {messages} with per-message template data and unwraps data", async () => {
    fake.answer({ status: 202, json: { object: "list", data: [accepted, { ...accepted, id: "msg_2" }] } });
    const r = await send.messages.batch([
      { from: "a@b.example", to: "ada@example.test", template_id: "welcome", template_data: { first_name: "Ada" } },
      { from: "a@b.example", to: "bisi@example.test", template_id: "welcome", template_data: { first_name: "Bisi" } },
    ]);
    expect(r.map((m) => m.id)).toEqual(["msg_1", "msg_2"]);
    const body = JSON.parse(fake.seen[0]!.body) as { messages: { template_data: { first_name: string } }[] };
    expect(body.messages.map((m) => m.template_data.first_name)).toEqual(["Ada", "Bisi"]);
    expect(fake.seen[0]!.headers["idempotency-key"]).toBeTruthy();
  });
});

describe("pagination", () => {
  it("awaits the first page, and iterates every item across pages with the cursor", async () => {
    fake.answer({ json: page([{ id: "msg_1" }, { id: "msg_2" }], "c2") }, { json: page([{ id: "msg_3" }]) });
    const ids: string[] = [];
    for await (const m of send.messages.list({ status: "delivered", limit: 2 })) ids.push(m.id);
    expect(ids).toEqual(["msg_1", "msg_2", "msg_3"]);
    expect(fake.seen[0]!.url).toBe("/v1/messages?status=delivered&limit=2");
    expect(fake.seen[1]!.url).toBe("/v1/messages?status=delivered&limit=2&cursor=c2");

    fake.answer({ json: page([{ id: "d1" }], "x") });
    const first = await send.domains.list();
    expect(first.data).toHaveLength(1);
    expect(first.has_more).toBe(true);
  });

  it("toArray stops at max", async () => {
    fake.answer({ json: page([{ id: "a" }, { id: "b" }], "n") });
    expect(await send.suppressions.list().toArray(1)).toHaveLength(1);
  });
});

describe("resources", () => {
  it("builds the documented paths and escapes ids", async () => {
    const calls: [() => Promise<unknown>, string, string][] = [
      [() => send.domains.verify("dom_1"), "POST", "/v1/domains/dom_1/verify"],
      [() => send.templates.render("order-receipt", { data: { total: "₦25,000" } }), "POST", "/v1/templates/order-receipt/render"],
      [() => send.templates.createVersion("tpl_1", { subject: "s", html: "<p>h</p>" }), "POST", "/v1/templates/tpl_1/versions"],
      [() => send.audiences.contacts.upsert("aud_1", [{ email: "a@b.example" }]), "POST", "/v1/audiences/aud_1/contacts"],
      [() => send.audiences.contacts.delete("aud_1", "a+b@c.example"), "DELETE", "/v1/audiences/aud_1/contacts/a%2Bb%40c.example"],
      [() => send.broadcasts.send("bc_1", { scheduled_at: "2026-12-20T09:00:00.000Z" }), "POST", "/v1/broadcasts/bc_1/send"],
      [() => send.suppressions.delete("old@example.test"), "DELETE", "/v1/suppressions/old%40example.test"],
      [() => send.webhooks.rotateSecret("wh_1"), "POST", "/v1/webhooks/wh_1/rotate-secret"],
      [() => send.webhooks.retryDelivery("wh_1", "whd_2"), "POST", "/v1/webhooks/wh_1/deliveries/whd_2/retry"],
      [() => send.inbound.routes.create({ recipient: "support@in.kolade.example", actions: [{ type: "webhook" }] }), "POST", "/v1/inbound/routes"],
      [() => send.stats.get({ interval: "day", group_by: "tag" }), "GET", "/v1/stats?interval=day&group_by=tag"],
      [() => send.messages.cancel("msg_1"), "POST", "/v1/messages/msg_1/cancel"],
    ];
    for (const [call, method, url] of calls) {
      fake.answer({ json: {} });
      await call();
      const s = fake.seen.at(-1)!;
      expect([s.method, s.url]).toEqual([method, url]);
    }
  });

  it("returns raw inbound mail as text", async () => {
    fake.answer({ text: "From: a@b.example\r\n\r\nhi" });
    expect(await send.inbound.messages.raw("inm_1")).toContain("From: a@b.example");
  });

  it("needs a key", () => {
    const old = process.env.NEXBIT_SEND_API_KEY;
    delete process.env.NEXBIT_SEND_API_KEY;
    expect(() => new NexbitSend()).toThrow(/API key/);
    if (old !== undefined) process.env.NEXBIT_SEND_API_KEY = old;
  });
});

describe("parseRetryAfter", () => {
  it.each([
    ["5", 5],
    [null, undefined],
    ["soon", undefined],
    [new Date(10_000 + 3_000).toUTCString(), 3],
  ] as const)("%s", (v, want) => {
    expect(parseRetryAfter(v, 10_000)).toBe(want);
  });
});
