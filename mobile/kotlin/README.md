# Nexbit Send for Android and the JVM

`com.getnexbit:send` sends email through [Nexbit Send](https://send.getnexbit.com) from Android apps and Kotlin or Java
servers. Kotlin, coroutines and OkHttp; Java 11 bytecode; Android minSdk 26. MIT licence.

## Install

```kotlin
dependencies { implementation("com.getnexbit:send:0.1.0") }
```

## In an app: use client tokens, never an API key

An API key inside an app can be pulled out of the APK and used to send anything from your domains. Instead your
backend mints a short-lived **client token** for the signed-in user, limited to your templates and that user's address,
and the app sends with it:

```kotlin
val send = NexbitSend.withTokenProvider { myApi.nexbitToken() } // returns ClientToken(token, expiresAt) from your backend

val result = send.sendTemplate(
    templateId = "sign-in-code",
    from = "Kolade Market <hello@kolade.example>",
    to = listOf(user.email),
    data = mapOf("code" to code),
)
```

The client keeps the token until shortly before it expires, and asks your provider for a new one when it expires, is
revoked or has used its sends. `send.messages.get(result.id)` reads back a message the token sent.

## On your server: mint the token

```kotlin
val nexbit = NexbitSend.withApiKey(System.getenv("NEXBIT_SEND_KEY"))

// Ktor route the app calls after signing in
post("/nexbit-token") {
    val user = call.principal<User>()!!
    val grant = nexbit.clientTokens.create(
        templateIds = listOf("sign-in-code"),
        allowedRecipients = listOf(user.email),
        maxSends = 3,
        ttlSeconds = 600,
    )
    call.respond(mapOf("token" to grant.token, "expires_at" to grant.expiresAt.toString()))
}
```

The API key needs the `client_tokens:write` scope (or `full_access`). A client token can only send its templates to its
recipients, cannot set the subject, HTML, attachments, headers or bcc, and expires within an hour.

## Behaviour

- Retries 429 (`rate_limited`) and 5xx answers and network failures up to `maxRetries` (default 2), honouring
  `Retry-After`, otherwise 0.5 s, 1 s, 2 s with jitter. Sends carry an `Idempotency-Key`, the same on every retry, so a
  retry never sends twice. OkHttp's own silent retry is turned off.
- Errors are `NexbitSendException` with `status`, `code` (for example `client_token_exhausted`), `param` and `requestId`.
- `NexbitSendOptions(baseUrl, timeout, maxRetries, httpClient)`.
- On Android, `withApiKey` logs a one-time warning.

Docs: https://send.getnexbit.com/docs/mobile/android

## Develop

`gradle test` with Gradle 8.14 and JDK 17 or newer (tests use MockWebServer, no network).
