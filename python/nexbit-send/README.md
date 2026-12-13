# nexbit-send

The official Python client for [Nexbit Send](https://send.getnexbit.com): send email, manage domains, templates,
audiences, broadcasts, suppressions, webhooks and inbound mail, and verify webhook signatures. Sync and async
(`httpx`), typed, Python 3.9+, MIT.

## Quick start

```sh
pip install nexbit-send
```

```python
import os
from nexbit_send import NexbitSend

send = NexbitSend(api_key=os.environ["NEXBIT_SEND_API_KEY"])
msg = send.messages.send({"from": "Kolade Market <orders@kolade.example>", "to": "ada@example.com", "subject": "Your order is on its way", "html": "<p>It ships today.</p>"})
print(msg["id"])
```

Async:

```python
from nexbit_send import AsyncNexbitSend

async with AsyncNexbitSend() as send:  # reads NEXBIT_SEND_API_KEY
    await send.messages.send({"from": "orders@kolade.example", "to": "ada@example.com", "template_id": "order-receipt", "template_data": {"first_name": "Ada", "total": "₦25,000"}})
```

Keep API keys on your server.

## What it does for you

- **Retries safely**: 429, 5xx and network errors are retried twice with back-off, waiting as long as `Retry-After`
  asks. Every send carries an `Idempotency-Key`, so a retry never sends twice; pass `idempotency_key="order-A-20391"`
  to make your own retries safe too.
- **Typed errors**: `NexbitSendError` has `status`, `type`, `code` (stable), `message` (safe to show), `param`,
  `request_id` and `retry_after`. No answer at all raises `NexbitConnectionError` (`timed_out` says which).
- **Pages**: `send.messages.list(status="bounced")` is one page; `send.messages.iter(status="bounced")` walks every page
  (`async for` with the async client). Use `from_=` for the `from` filter.
- **Timeouts**: 30 seconds per attempt (`timeout=`).

## Batches and sub-accounts

```python
send.messages.batch([{"from": "orders@kolade.example", "to": c.email, "template_id": "welcome", "template_data": {"first_name": c.first_name}} for c in customers])
send.messages.send(params, account="acc_...")
```

## Webhooks

```python
from nexbit_send import WebhookVerificationError, verify_webhook

# Django: request.body; Flask: request.get_data(); FastAPI: await request.body()
try:
    event = verify_webhook(raw_body, headers.get("Nexbit-Signature"), os.environ["NEXBIT_SEND_WEBHOOK_SECRET"])
except WebhookVerificationError:
    return 400
# event["id"] is unique: store it and skip events you have already handled.
```

While you rotate a secret, pass both: `[new_secret, old_secret]`.

Full reference: https://send.getnexbit.com/docs/sdks/python
