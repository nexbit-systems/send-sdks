# @nexbit/send

The official Node.js and TypeScript client for [Nexbit Send](https://send.getnexbit.com): send email, manage domains,
templates, audiences, broadcasts, suppressions, webhooks and inbound mail, and verify webhook signatures.

Works in Node 20+, Bun, Deno and edge runtimes (it only needs `fetch` and Web Crypto). ES modules and CommonJS.

## Quick start

```sh
npm install @nexbit/send
```

```ts
import { NexbitSend } from "@nexbit/send";

const send = new NexbitSend({ apiKey: process.env.NEXBIT_SEND_API_KEY });
const { id } = await send.messages.send({ from: "Kolade Market <orders@kolade.example>", to: "ada@example.com", subject: "Your order is on its way", html: "<p>It ships today.</p>" });
console.log(id);
```

Or let the CLI set up your project (asks for the key without showing it, checks it, saves it to `.env`, writes an example):

```sh
npx @nexbit/send init
```

Keep API keys on your server. Never put one in a browser bundle or a phone app.

## What it does for you

- **Retries safely.** 429 and 5xx answers and network errors are retried (2 times by default) with back-off, waiting as
  long as `Retry-After` asks. Every send carries an `Idempotency-Key`, so a retry never sends twice. Pass your own key to
  make your own retries safe too: `send.messages.send(params, { idempotencyKey: "order-A-20391" })`.
- **Typed errors.** Every API error is a `NexbitSendError` with `status`, `type`, `code` (stable), `message` (safe to
  show), `param` and `requestId`. No answer at all is a `NexbitConnectionError` (`timedOut` says which).
- **Pages.** `await send.messages.list()` is the first page; `for await (const m of send.messages.list({ status: "bounced" }))`
  walks every page.
- **Timeouts.** 30 seconds per attempt by default (`timeout` option, or per request).

## Examples

```ts
// A template, by alias, with data
await send.messages.send({ from: "orders@kolade.example", to: "ada@example.com", template_id: "order-receipt", template_data: { first_name: "Ada", total: "₦25,000" } });

// Up to 500 at once, each with its own data
await send.messages.batch(customers.map((c) => ({ from: "orders@kolade.example", to: c.email, template_id: "welcome", template_data: { first_name: c.firstName } })));

// Schedule, then cancel
const m = await send.messages.send({ from: "hi@kolade.example", to: "ada@example.com", subject: "Tomorrow", text: "See you", scheduled_at: "2026-12-20T09:00:00.000Z" });
await send.messages.cancel(m.id);

// Act on a sub-account
await send.messages.send(params, { account: "acc_..." });
```

## Webhooks

Verify the signature on the raw body before you trust an event:

```ts
import { verifyWebhook, WebhookVerificationError } from "@nexbit/send";

export async function POST(request: Request) {
  const payload = await request.text();
  try {
    const event = await verifyWebhook({ payload, header: request.headers.get("Nexbit-Signature"), secret: process.env.NEXBIT_SEND_WEBHOOK_SECRET! });
    // event.id is unique: store it and skip events you have already handled.
    console.log(event.type, event.data);
    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof WebhookVerificationError) return new Response("bad signature", { status: 400 });
    throw err;
  }
}
```

While you rotate a secret, pass both: `secret: [newSecret, oldSecret]`.

## Options

| Option | Default | |
|---|---|---|
| `apiKey` | `NEXBIT_SEND_API_KEY` | `nbk_live_...` or `nbk_test_...` |
| `baseUrl` | `https://api.send.getnexbit.com` (or `NEXBIT_SEND_API_URL`) | |
| `timeout` | `30000` | milliseconds per attempt |
| `maxRetries` | `2` | |
| `account` | | sub-account id for every request |
| `fetch` | global `fetch` | |

Full reference: https://send.getnexbit.com/docs/sdks/node

## Licence

MIT
