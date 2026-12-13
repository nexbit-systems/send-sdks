import { WebhookVerificationError } from "./errors.js";
import type { WebhookEvent } from "./types.js";

/** The header carrying the signature: `t=<unix>,v1=<hex>[,v1=<hex>]`. */
export const SIGNATURE_HEADER = "Nexbit-Signature";

export interface VerifyOptions {
  /** The raw request body, exactly as received (string or bytes). Parse JSON only after verifying. */
  payload: string | Uint8Array | ArrayBuffer;
  /** The Nexbit-Signature header. */
  header: string | null | undefined;
  /** Your endpoint's signing secret (whsec_...), or several while you rotate it. */
  secret: string | string[];
  /** Accepted clock difference in seconds (default 300). */
  toleranceSeconds?: number;
  /** Current time in Unix seconds (tests). */
  now?: number;
}

const enc = new TextEncoder();

function bytes(p: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof p === "string") return enc.encode(p);
  return p instanceof Uint8Array ? p : new Uint8Array(p);
}

function hexToBytes(h: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(h)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

async function hmac(secret: string, msg: Uint8Array): Promise<Uint8Array> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) throw new Error("Nexbit Send: Web Crypto is not available (Node 20+, Bun, Deno and edge runtimes have it).");
  const key = await subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", key, msg as Uint8Array<ArrayBuffer>));
}

/**
 * Checks a webhook delivery's Nexbit-Signature and returns the parsed event. Throws WebhookVerificationError when the
 * header is missing or malformed, the timestamp is more than 5 minutes off, or no signature matches your secret.
 * Works in Node 20+, Bun, Deno, browsers and edge runtimes (Web Crypto).
 */
export async function verifyWebhook<D = Record<string, unknown>>(opts: VerifyOptions): Promise<WebhookEvent<D>> {
  const header = opts.header ?? "";
  if (!header || header.length > 4096) throw new WebhookVerificationError("malformed", "Missing or malformed Nexbit-Signature header");
  let ts = -1;
  const sigs: Uint8Array[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) throw new WebhookVerificationError("malformed", "Malformed Nexbit-Signature header");
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") {
      if (!/^\d+$/.test(v)) throw new WebhookVerificationError("malformed", "Malformed timestamp in Nexbit-Signature");
      ts = Number(v);
    } else if (k === "v1") {
      const b = hexToBytes(v);
      if (!b) throw new WebhookVerificationError("malformed", "Malformed signature in Nexbit-Signature");
      sigs.push(b);
    }
  }
  if (ts < 0 || sigs.length === 0) throw new WebhookVerificationError("malformed", "Nexbit-Signature has no timestamp or signature");
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const tol = opts.toleranceSeconds ?? 300;
  if (Math.abs(now - ts) > tol) throw new WebhookVerificationError("expired", "Webhook timestamp is outside the tolerance");
  const body = bytes(opts.payload);
  const signed = new Uint8Array(String(ts).length + 1 + body.length);
  signed.set(enc.encode(`${ts}.`));
  signed.set(body, String(ts).length + 1);
  const secrets = Array.isArray(opts.secret) ? opts.secret : [opts.secret];
  for (const s of secrets) {
    if (!s) continue;
    const mac = await hmac(s, signed);
    if (sigs.some((sig) => equal(sig, mac))) return JSON.parse(new TextDecoder().decode(body)) as WebhookEvent<D>;
  }
  throw new WebhookVerificationError("no_match", "No signature matches the webhook secret");
}
