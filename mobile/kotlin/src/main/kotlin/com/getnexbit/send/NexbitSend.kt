package com.getnexbit.send

import java.io.IOException
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.logging.Logger
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.random.Random
import kotlin.time.Duration
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.future.future
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** Settings shared by both ways of signing in. */
public data class NexbitSendOptions(
    public val baseUrl: String = "https://api.send.getnexbit.com",
    /** Per attempt, connect to last byte. */
    public val timeout: Duration = 30.seconds,
    /** Extra attempts after a 429 or 5xx answer or a network failure (Retry-After is honoured). */
    public val maxRetries: Int = 2,
    /** Your own OkHttp client (interceptors, proxies, certificate pinning). Timeouts are set per call from [timeout]. */
    public val httpClient: OkHttpClient? = null,
) {
    init {
        require(maxRetries in 0..10) { "maxRetries must be between 0 and 10" }
        require(timeout.isPositive()) { "timeout must be positive" }
    }

    public companion object {
        /** For Java, where [Duration] cannot be passed: `NexbitSendOptions.of("https://api.send.getnexbit.com", 30_000, 2)`. */
        @JvmStatic
        @JvmOverloads
        public fun of(
            baseUrl: String = "https://api.send.getnexbit.com",
            timeoutMillis: Long = 30_000,
            maxRetries: Int = 2,
            httpClient: OkHttpClient? = null,
        ): NexbitSendOptions = NexbitSendOptions(baseUrl, timeoutMillis.milliseconds, maxRetries, httpClient)
    }
}

/**
 * The Nexbit Send client for Android and the JVM.
 *
 * In an app, create it with [withTokenProvider]: your backend mints a short-lived client token for the signed-in user
 * (`POST /v1/client-tokens`) and the client fetches one when it needs it. API keys belong on servers only
 * ([withApiKey]); an API key inside an app can be pulled out of the APK and used to send anything.
 *
 * ```
 * val send = NexbitSend.withTokenProvider { api.mintNexbitToken() } // your backend
 * send.sendTemplate("sign-in-code", from = "Kolade Market <hello@kolade.example>", to = listOf(email), data = mapOf("code" to code))
 * ```
 */
public class NexbitSend internal constructor(
    private val apiKey: String?,
    private val provider: ClientTokenProvider?,
    private val options: NexbitSendOptions,
    internal val clock: () -> Instant = Instant::now,
    internal val sleep: suspend (Long) -> Unit = { delay(it) },
    internal val random: () -> Double = { Random.nextDouble() },
) {
    public companion object {
        /** For servers. Keep the key out of apps. */
        @JvmStatic
        @JvmOverloads
        public fun withApiKey(apiKey: String, options: NexbitSendOptions = NexbitSendOptions()): NexbitSend {
            require(apiKey.startsWith("nbk_live_") || apiKey.startsWith("nbk_test_")) { "An API key starts with nbk_live_ or nbk_test_." }
            warnIfApp()
            return NexbitSend(apiKey, null, options)
        }

        /** For apps: [provider] returns a client token from your backend; it is called again when the token expires or is used up. */
        @JvmStatic
        @JvmOverloads
        public fun withTokenProvider(options: NexbitSendOptions = NexbitSendOptions(), provider: ClientTokenProvider): NexbitSend =
            NexbitSend(null, provider, options)

        private val warned = AtomicBoolean(false)

        /** Android apps get one warning in the log when they hold an API key. */
        internal fun warnIfApp(isApp: Boolean = runningOnAndroid()) {
            if (isApp && warned.compareAndSet(false, true)) {
                Logger.getLogger("NexbitSend").warning(
                    "Nexbit Send: this app holds an API key. Anyone can pull it out of the app and send email as you. " +
                        "Mint client tokens on your server instead: https://send.getnexbit.com/docs/mobile",
                )
            }
        }

        private fun runningOnAndroid(): Boolean = try {
            Class.forName("android.os.Build"); true
        } catch (_: ClassNotFoundException) {
            false
        }

        internal const val VERSION: String = "0.1.0"
        private val JSON_TYPE = "application/json".toMediaType()
    }

    private val http: OkHttpClient = (options.httpClient ?: OkHttpClient()).newBuilder()
        .callTimeout(options.timeout.inWholeMilliseconds, TimeUnit.MILLISECONDS)
        // Retries are ours, with the same Idempotency-Key, so OkHttp's silent re-send is off.
        .retryOnConnectionFailure(false)
        .build()
    private val base = options.baseUrl.trimEnd('/')
    private val tokenLock = Mutex()
    @Volatile private var cached: ClientToken? = null

    // Java callers get CompletableFuture variants (the *Async methods); their work runs here, off the caller's thread.
    private val javaScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Messages: send and read back. */
    public val messages: Messages = Messages()

    /** Client tokens: mint and revoke on your server. */
    public val clientTokens: ClientTokens = ClientTokens()

    /** Sends a template: the call an app makes. [idempotencyKey] is made up when omitted and reused on retries. */
    @JvmOverloads
    public suspend fun sendTemplate(
        templateId: String,
        from: String,
        to: List<String>,
        data: Map<String, Any?> = emptyMap(),
        cc: List<String> = emptyList(),
        idempotencyKey: String? = null,
    ): MessageResult = messages.send(SendRequest(from = from, to = to, cc = cc, templateId = templateId, templateData = data), idempotencyKey)

    /** [sendTemplate] for Java: `send.sendTemplateAsync("welcome", from, List.of(to), Map.of()).get()`. */
    @JvmOverloads
    public fun sendTemplateAsync(
        templateId: String,
        from: String,
        to: List<String>,
        data: Map<String, Any?> = emptyMap(),
        cc: List<String> = emptyList(),
        idempotencyKey: String? = null,
    ): CompletableFuture<MessageResult> = javaScope.future { sendTemplate(templateId, from, to, data, cc, idempotencyKey) }

    public inner class Messages internal constructor() {
        /** [send] for Java. */
        @JvmOverloads
        public fun sendAsync(request: SendRequest, idempotencyKey: String? = null): CompletableFuture<MessageResult> =
            javaScope.future { send(request, idempotencyKey) }

        /** [get] for Java. */
        public fun getAsync(id: String): CompletableFuture<Message> = javaScope.future { get(id) }

        /** `POST /v1/messages`. */
        @JvmOverloads
        public suspend fun send(request: SendRequest, idempotencyKey: String? = null): MessageResult {
            require(request.to.isNotEmpty()) { "Add at least one recipient." }
            val body = obj(
                "from" to request.from, "to" to request.to, "cc" to request.cc, "bcc" to request.bcc, "reply_to" to request.replyTo,
                "subject" to request.subject, "html" to request.html, "text" to request.text,
                "template_id" to request.templateId, "template_data" to request.templateData,
                "tags" to request.tags, "metadata" to request.metadata,
            )
            return parseMessageResult(call("POST", "/v1/messages", body, idempotencyKey ?: UUID.randomUUID().toString()))
        }

        /** `GET /v1/messages/{id}`. With a client token, only messages that token sent. */
        public suspend fun get(id: String): Message {
            require(id.matches(Regex("^msg_[0-9a-z]{26}$"))) { "A message id looks like msg_ followed by 26 characters." }
            return parseMessage(call("GET", "/v1/messages/$id", null, null))
        }
    }

    public inner class ClientTokens internal constructor() {
        /** `POST /v1/client-tokens`: on your server, for one app session. Give [ClientTokenGrant.toClientToken] to the app. */
        @JvmOverloads
        public suspend fun create(
            templateIds: List<String>,
            allowedRecipients: List<String> = emptyList(),
            allowedRecipientDomains: List<String> = emptyList(),
            maxSends: Int = 1,
            ttlSeconds: Int = 600,
            metadata: Map<String, String> = emptyMap(),
        ): ClientTokenGrant {
            check(apiKey != null) { "Mint client tokens on your server, with an API key." }
            val body = obj(
                "template_ids" to templateIds, "allowed_recipients" to allowedRecipients,
                "allowed_recipient_domains" to allowedRecipientDomains, "max_sends" to maxSends, "ttl_seconds" to ttlSeconds,
                "metadata" to metadata,
            )
            return parseGrant(call("POST", "/v1/client-tokens", body, UUID.randomUUID().toString()))
        }

        /** [create] for Java servers. */
        @JvmOverloads
        public fun createAsync(
            templateIds: List<String>,
            allowedRecipients: List<String> = emptyList(),
            allowedRecipientDomains: List<String> = emptyList(),
            maxSends: Int = 1,
            ttlSeconds: Int = 600,
            metadata: Map<String, String> = emptyMap(),
        ): CompletableFuture<ClientTokenGrant> =
            javaScope.future { create(templateIds, allowedRecipients, allowedRecipientDomains, maxSends, ttlSeconds, metadata) }

        /** [revoke] for Java servers. */
        public fun revokeAsync(id: String): CompletableFuture<Unit> = javaScope.future { revoke(id) }

        /** `DELETE /v1/client-tokens/{id}`. */
        public suspend fun revoke(id: String) {
            check(apiKey != null) { "Revoke client tokens on your server, with an API key." }
            call("DELETE", "/v1/client-tokens/$id", null, null)
        }
    }

    // Transport ----------------------------------------------------------------------------------------------------

    /** Forgets the cached client token, so the next call asks the provider again (after sign-out, for example). */
    public fun clearClientToken() {
        cached = null
    }

    private suspend fun bearer(forceNew: Boolean): String {
        apiKey?.let { return it }
        val p = provider!!
        return tokenLock.withLock {
            val c = cached
            // Refresh 30 seconds early so a request never leaves with a token about to lapse.
            if (!forceNew && c != null && clock().plusSeconds(30).isBefore(c.expiresAt)) return@withLock c.token
            val fresh = try {
                p.fetch()
            } catch (e: CancellationException) {
                throw e
            } catch (e: NexbitSendException) {
                throw e
            } catch (e: Exception) {
                throw NexbitSendException("Could not get a client token from your server: ${e.message}", 0, "client_token_unavailable", cause = e)
            }
            require(fresh.token.startsWith("nbct_")) { "The token provider must return a client token (nbct_...), never an API key." }
            cached = fresh
            fresh.token
        }
    }

    internal suspend fun call(method: String, path: String, body: JsonObject?, idempotencyKey: String?): JsonObject {
        var refreshed = false
        var attempt = 0
        while (true) {
            val token = bearer(forceNew = false)
            val req = Request.Builder().url(base + path)
                .header("Authorization", "Bearer $token")
                .header("User-Agent", "nexbit-send-kotlin/$VERSION")
                .header("Accept", "application/json")
                .apply { idempotencyKey?.let { header("Idempotency-Key", it) } }
                .method(method, body?.toString()?.toRequestBody(JSON_TYPE) ?: if (method == "POST") "{}".toRequestBody(JSON_TYPE) else null)
                .build()
            val outcome = try {
                http.newCall(req).await().use { res -> read(res) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                NexbitSendException("Could not reach Nexbit Send: ${e.message}", 0, "network_error", cause = e)
            }
            if (outcome is JsonObject) return outcome
            val err = outcome as NexbitSendException
            // A client token that lapsed or ran out: ask the provider once for a new one.
            if (provider != null && !refreshed && (err.isClientTokenInvalid || err.code == "client_token_exhausted")) {
                refreshed = true
                cached = null
                bearer(forceNew = true)
                continue
            }
            val retryable = err.status == 0 || err.status >= 500 || (err.status == 429 && err.code == "rate_limited")
            if (!retryable || attempt >= options.maxRetries) throw err
            attempt++
            sleep(backoffMillis(attempt, err.retryAfterSeconds))
        }
    }

    /** Retry-After when given (capped at a minute), else 0.5 s, 1 s, 2 s... with jitter. */
    internal fun backoffMillis(attempt: Int, retryAfter: Long?): Long {
        if (retryAfter != null && retryAfter >= 0) return minOf(retryAfter, 60) * 1000
        val base = 500L shl (attempt - 1).coerceAtMost(6)
        return (base * (0.8 + 0.4 * random())).toLong()
    }

    private fun read(res: Response): Any {
        val text = res.body?.string().orEmpty()
        val parsed = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
        if (res.isSuccessful) return parsed ?: JsonObject(emptyMap())
        val e = parsed?.get("error") as? JsonObject
        fun f(k: String) = (e?.get(k) as? JsonPrimitive)?.contentOrNull
        return NexbitSendException(
            message = f("message") ?: "Nexbit Send answered ${res.code}.",
            status = res.code,
            code = f("code") ?: if (res.code == 429) "rate_limited" else "http_${res.code}",
            type = f("type"),
            param = f("param"),
            requestId = f("request_id") ?: res.header("X-Request-Id"),
            retryAfterSeconds = res.header("Retry-After")?.trim()?.toLongOrNull(),
        )
    }
}

private suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    cont.invokeOnCancellation { runCatching { cancel() } }
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = cont.resume(response)
        override fun onFailure(call: Call, e: IOException) = cont.resumeWithException(e)
    })
}
