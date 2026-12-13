# Nexbit Send for React Native

`@nexbit/send-react-native` sends email through [Nexbit Send](https://send.getnexbit.com) from React Native apps,
including managed apps that cannot add native code. Plain TypeScript on `fetch`: no native modules, no runtime
dependencies. MIT licence.

## Install

```sh
npm install @nexbit/send-react-native
```

## In an app: use client tokens, never an API key

An API key in an app ships inside the JavaScript bundle, where anyone can read it. Your backend mints a short-lived
**client token** for the signed-in user, limited to your templates and that user's address:

```tsx
import { NexbitSend, useSendTemplate } from "@nexbit/send-react-native";

export const nexbit = new NexbitSend({
  tokenProvider: async () => {
    const res = await fetch("https://api.kolade.example/nexbit-token", { method: "POST", headers: { Authorization: `Bearer ${session}` } });
    const { token, expires_at } = await res.json();
    return { token, expiresAt: expires_at };
  },
});

function EmailMeACode({ email, code }: { email: string; code: string }) {
  const { send, status, error } = useSendTemplate(nexbit);
  return (
    <Button
      title={status === "sending" ? "Sending…" : "Email me a code"}
      disabled={status === "sending"}
      onPress={() => send({ templateId: "sign-in-code", from: "Kolade Market <hello@kolade.example>", to: email, data: { code } })}
    />
  );
}
```

The client keeps the token until 30 seconds before it expires, shares one fetch between concurrent sends, and asks
your provider again when the token expires, is revoked or has used its sends. `nexbit.getMessage(id)` reads back a
message the token sent.

## On your server (Node)

```ts
import { NexbitSend } from "@nexbit/send-react-native"; // or the Node SDK

const nexbit = new NexbitSend({ apiKey: process.env.NEXBIT_SEND_KEY! });

app.post("/nexbit-token", requireUser, async (req, res) => {
  const grant = await nexbit.clientTokens.create({
    templateIds: ["sign-in-code"],
    allowedRecipients: [req.user.email],
    maxSends: 3,
    ttlSeconds: 600,
  });
  res.json({ token: grant.token, expires_at: grant.expires_at });
});
```

The key needs the `client_tokens:write` scope (or `full_access`). A client token can only send its templates to its
recipients; it cannot set the subject, HTML, attachments, headers or bcc.

## Behaviour

- Retries 429 (`rate_limited`), 5xx and network failures up to `maxRetries` (default 2), honouring `Retry-After`,
  otherwise 0.5 s, 1 s, 2 s with jitter. Sends carry an `Idempotency-Key` that stays the same on retries.
- Errors are `NexbitSendError` with `status`, `code`, `param` and `requestId`.
- Options: `baseUrl`, `timeoutMs` (default 30 000), `maxRetries`, `fetch`.
- `useSendTemplate(client)` gives `send`, `status` (`idle`, `sending`, `sent`, `error`), `result`, `error` and `reset`;
  a second press while sending is ignored.
- Inside a React Native app, `new NexbitSend({ apiKey })` logs a one-time warning.

Docs: https://send.getnexbit.com/docs/mobile/react-native

## Develop

`npm ci && npm run check` (build, type-check, tests with a fake fetch, pack check).
