# nexbit_send (Dart)

The official Dart client for [Nexbit Send](https://send.getnexbit.com): send email, manage domains, templates,
audiences, broadcasts, suppressions, webhooks and inbound mail, and verify webhook signatures. MIT.

**For servers only** (Dart Frog, Shelf, Cloud Functions, scripts). Never put an API key in a Flutter app: anyone who
installs the app can read it. A Flutter app should call your own server, which sends.

## Quick start

```yaml
dependencies:
  nexbit_send: ^0.1.0
```

```dart
import 'dart:io';
import 'package:nexbit_send/nexbit_send.dart';

final send = NexbitSend(apiKey: Platform.environment['NEXBIT_SEND_API_KEY']);
final res = await send.messages.send({'from': 'Kolade Market <orders@kolade.example>', 'to': 'ada@example.com', 'subject': 'Your order is on its way', 'html': '<p>It ships today.</p>'});
print(res['id']);
```

## What it does for you

- **Retries safely**: 429, 5xx and network errors are retried twice with back-off, waiting as long as `Retry-After`
  asks. Every send carries an `Idempotency-Key`, so a retry never sends twice; pass
  `options: RequestOptions(idempotencyKey: 'order-A-20391')` to make your own retries safe too.
- **Typed errors**: `NexbitSendException` has `status`, `type`, `code` (stable), `message` (safe to show), `param`,
  `requestId` and `retryAfter`. No answer at all throws `NexbitConnectionException` (`timedOut` says which).
- **Pages**: `list()` is one page; `all()` is a `Stream` over every page.
- **Timeouts**: 30 seconds per attempt (`timeout:`).

## Webhooks

```dart
final event = verifyWebhook(payload: rawBodyBytes, header: request.headers['nexbit-signature'], secrets: [Platform.environment['NEXBIT_SEND_WEBHOOK_SECRET']!]);
// event['id'] is unique: store it and skip events you have already handled.
```
