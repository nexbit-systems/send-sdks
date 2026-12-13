import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NexbitSend, WebhookVerificationError, verifyWebhook } from "../src/index.js";

// Made with the service's own signer (pkg/whsig); every Send SDK checks this vector.
const v = JSON.parse(readFileSync(new URL("../../../testdata/send-webhook-vector.json", import.meta.url), "utf8")) as {
  secret: string;
  old_secret: string;
  timestamp: number;
  body: string;
  header: string;
};

const reason = async (p: Promise<unknown>) => ((await p.catch((e: unknown) => e)) as WebhookVerificationError).reason;

describe("verifyWebhook", () => {
  it("accepts the service's signature and returns the event", async () => {
    const ev = await verifyWebhook({ payload: v.body, header: v.header, secret: v.secret, now: v.timestamp });
    expect(ev.type).toBe("message.delivered");
    expect(ev.id).toBe("evt_01jd8x6x6p3v1k4m7q9r2s5t8w");
  });

  it("accepts bytes and the old secret during rotation", async () => {
    const ev = await verifyWebhook({ payload: new TextEncoder().encode(v.body), header: v.header, secret: ["whsec_unrelated", v.old_secret], now: v.timestamp + 299 });
    expect(ev.data.recipient).toBe("ada@acme.test");
  });

  it("is on the client too", async () => {
    const send = new NexbitSend({ apiKey: "nbk_test_x", baseUrl: "http://127.0.0.1:9" });
    await expect(send.webhooks.verify({ payload: v.body, header: v.header, secret: v.secret, now: v.timestamp })).resolves.toBeTruthy();
  });

  it.each([
    ["a changed body", { payload: v.body.replace("ada@", "eve@") }, "no_match"],
    ["a wrong secret", { secret: "whsec_wrong" }, "no_match"],
    ["an old timestamp", { now: v.timestamp + 301 }, "expired"],
    ["a future timestamp", { now: v.timestamp - 301 }, "expired"],
    ["no header", { header: undefined }, "malformed"],
    ["no signature", { header: `t=${v.timestamp}` }, "malformed"],
    ["a short signature", { header: `t=${v.timestamp},v1=abcd` }, "malformed"],
    ["a bad timestamp", { header: `t=-1,v1=${"0".repeat(64)}` }, "malformed"],
    ["a part without =", { header: `${v.header},junk` }, "malformed"],
  ] as const)("refuses %s", async (_, change, want) => {
    expect(await reason(verifyWebhook({ payload: v.body, header: v.header, secret: v.secret, now: v.timestamp, ...change }))).toBe(want);
  });
});
