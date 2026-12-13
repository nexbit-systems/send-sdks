package com.getnexbit.send

import java.time.Instant
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy

private const val KEY = "nbk_test_0123456789abcdefghjkmnpqrstvwxyz0123456789abcdefghjk"
private const val MSG = "msg_01jd8x6x6p3v1k4m7q9r2s5t8w"

private fun accepted(id: String = MSG) = MockResponse().setResponseCode(202).setBody(
    """{"id":"$id","object":"message","status":"queued","mode":"test","recipients":[{"id":"rcp_1","address":"ada@example.test","kind":"to","status":"queued"}]}""",
)

private fun error(status: Int, code: String, param: String? = null) = MockResponse().setResponseCode(status).setBody(
    """{"error":{"type":"x","code":"$code","message":"m $code"${param?.let { ",\"param\":\"$it\"" } ?: ""},"request_id":"req_1"}}""",
)

class NexbitSendTest {
    private lateinit var server: MockWebServer
    private val sleeps = mutableListOf<Long>()
    private var now = Instant.parse("2026-12-13T10:00:00Z")

    @BeforeTest fun start() {
        server = MockWebServer().also { it.start() }
    }

    @AfterTest fun stop() = server.shutdown()

    private fun opts(retries: Int = 2) = NexbitSendOptions(baseUrl = server.url("/").toString(), maxRetries = retries)

    private fun keyClient(retries: Int = 2) =
        NexbitSend(KEY, null, opts(retries), clock = { now }, sleep = { sleeps += it }, random = { 0.5 })

    private fun tokenClient(provider: ClientTokenProvider) =
        NexbitSend(null, provider, opts(), clock = { now }, sleep = { sleeps += it }, random = { 0.5 })

    private fun RecordedRequest.json() = kotlinx.serialization.json.Json.parseToJsonElement(body.readUtf8()).jsonObject

    @Test fun sendsATemplateWithAKey() = runTest {
        server.enqueue(accepted())
        val res = keyClient().sendTemplate("sign-in-code", "Kolade <hello@kolade.example>", listOf("ada@example.test"),
            mapOf("code" to "482913", "items" to listOf(mapOf("n" to 2, "paid" to true)), "note" to null))
        assertEquals(MSG, res.id)
        assertEquals("ada@example.test", res.recipients.single().address)
        val r = server.takeRequest()
        assertEquals("POST", r.method)
        assertEquals("/v1/messages", r.path)
        assertEquals("Bearer $KEY", r.getHeader("Authorization"))
        assertTrue(r.getHeader("Idempotency-Key")!!.isNotBlank())
        assertTrue(r.getHeader("User-Agent")!!.startsWith("nexbit-send-kotlin/"))
        val b = r.json()
        assertEquals("sign-in-code", b["template_id"]!!.jsonPrimitive.content)
        assertEquals("2", b["template_data"]!!.jsonObject["items"]!!.jsonArray[0].jsonObject["n"]!!.jsonPrimitive.content)
        assertTrue("html" !in b && "cc" !in b, "empty and unset fields are left out")
    }

    @Test fun retriesServerErrorsWithTheSameIdempotencyKey() = runTest {
        server.enqueue(error(503, "unavailable"))
        server.enqueue(error(500, "internal_error"))
        server.enqueue(accepted())
        assertEquals(MSG, keyClient().sendTemplate("t", "a@acme.test", listOf("ada@example.test")).id)
        val keys = (1..3).map { server.takeRequest().getHeader("Idempotency-Key") }
        assertEquals(1, keys.toSet().size)
        assertEquals(listOf(500L, 1000L), sleeps)
    }

    @Test fun honoursRetryAfter() = runTest {
        server.enqueue(error(429, "rate_limited").setHeader("Retry-After", "3"))
        server.enqueue(accepted())
        keyClient().sendTemplate("t", "a@acme.test", listOf("ada@example.test"))
        assertEquals(listOf(3000L), sleeps)
    }

    @Test fun givesUpAfterMaxRetries() = runTest {
        repeat(3) { server.enqueue(error(502, "bad_gateway")) }
        val e = assertFailsWith<NexbitSendException> { keyClient().sendTemplate("t", "a@acme.test", listOf("x@example.test")) }
        assertEquals(502, e.status)
        assertEquals(3, server.requestCount)
    }

    @Test fun doesNotRetryClientErrors() = runTest {
        server.enqueue(error(422, "missing_field", "from"))
        val e = assertFailsWith<NexbitSendException> { keyClient().sendTemplate("t", "", listOf("x@example.test")) }
        assertEquals("missing_field", e.code)
        assertEquals("from", e.param)
        assertEquals("req_1", e.requestId)
        assertEquals(1, server.requestCount)
        assertTrue(sleeps.isEmpty())
    }

    @Test fun networkFailureBecomesNetworkError() = runTest {
        repeat(2) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START)) }
        val e = assertFailsWith<NexbitSendException> { keyClient(retries = 1).sendTemplate("t", "a@acme.test", listOf("x@example.test")) }
        assertEquals("network_error", e.code)
        assertEquals(0, e.status)
    }

    @Test fun tokenIsCachedUntilItNearlyExpires() = runTest {
        var calls = 0
        val client = tokenClient { calls++; ClientToken("nbct_test_$calls", now.plusSeconds(600)) }
        repeat(3) { server.enqueue(accepted()) }
        client.sendTemplate("t", "a@acme.test", listOf("ada@example.test"))
        client.sendTemplate("t", "a@acme.test", listOf("ada@example.test"))
        assertEquals(1, calls)
        now = now.plusSeconds(580) // inside the 30-second margin
        client.sendTemplate("t", "a@acme.test", listOf("ada@example.test"))
        assertEquals(2, calls)
        assertEquals(listOf("Bearer nbct_test_1", "Bearer nbct_test_1", "Bearer nbct_test_2"), (1..3).map { server.takeRequest().getHeader("Authorization") })
    }

    @Test fun expiredOrExhaustedTokenIsRefreshedOnce() = runTest {
        var calls = 0
        val client = tokenClient { calls++; ClientToken("nbct_test_$calls", now.plusSeconds(600)) }
        server.enqueue(error(401, "client_token_expired"))
        server.enqueue(accepted())
        client.sendTemplate("t", "a@acme.test", listOf("ada@example.test"))
        assertEquals(2, calls)

        server.enqueue(error(429, "client_token_exhausted"))
        server.enqueue(error(429, "client_token_exhausted"))
        val e = assertFailsWith<NexbitSendException> { client.sendTemplate("t", "a@acme.test", listOf("ada@example.test")) }
        assertEquals("client_token_exhausted", e.code)
        assertEquals(3, calls)
        assertTrue(sleeps.isEmpty(), "exhaustion is not a rate limit to wait out")
    }

    @Test fun providerMustNotReturnAnApiKey() = runTest {
        val client = tokenClient { ClientToken(KEY, now.plusSeconds(600)) }
        assertFailsWith<IllegalArgumentException> { client.sendTemplate("t", "a@acme.test", listOf("ada@example.test")) }
        assertEquals(0, server.requestCount)
    }

    @Test fun providerFailureIsReported() = runTest {
        val client = tokenClient { throw IllegalStateException("backend down") }
        val e = assertFailsWith<NexbitSendException> { client.sendTemplate("t", "a@acme.test", listOf("ada@example.test")) }
        assertEquals("client_token_unavailable", e.code)
    }

    @Test fun appsCannotMint() = runTest {
        val client = tokenClient { ClientToken("nbct_test_1", now.plusSeconds(600)) }
        assertFailsWith<IllegalStateException> { client.clientTokens.create(listOf("t"), listOf("ada@example.test")) }
    }

    @Test fun serverMintsAndRevokes() = runTest {
        server.enqueue(MockResponse().setResponseCode(201).setBody(
            """{"id":"ctk_1","object":"client_token","token":"nbct_test_abc","mode":"test","template_ids":["tpl_1"],"allowed_recipients":["ada@example.test"],
               "allowed_recipient_domains":[],"max_sends":2,"sends_used":0,"metadata":{"user":"42"},"created_at":"2026-12-13T10:00:00.000Z","expires_at":"2026-12-13T10:10:00.000Z"}""",
        ))
        server.enqueue(MockResponse().setBody("""{"id":"ctk_1","object":"client_token","deleted":true}"""))
        val grant = keyClient().clientTokens.create(listOf("sign-in-code"), listOf("ada@example.test"), maxSends = 2, metadata = mapOf("user" to "42"))
        assertEquals("nbct_test_abc", grant.toClientToken().token)
        assertEquals(Instant.parse("2026-12-13T10:10:00Z"), grant.expiresAt)
        assertEquals("42", grant.metadata["user"])
        assertTrue("nbct_test_abc" !in grant.toString(), "toString never prints the token")
        val b = server.takeRequest().json()
        assertEquals("2", b["max_sends"]!!.jsonPrimitive.content)
        assertTrue("allowed_recipient_domains" !in b)
        keyClient().clientTokens.revoke("ctk_1")
        assertEquals("DELETE", server.takeRequest().method)
    }

    @Test fun readsAMessage() = runTest {
        server.enqueue(MockResponse().setBody("""{"id":"$MSG","object":"message","status":"delivered","from":"a@acme.test","subject":"Code","template_id":"tpl_1",
            "created_at":"2026-12-13T10:00:00.000Z","recipients":[{"id":"rcp_1","address":"ada@example.test","kind":"to","status":"delivered","open_count":1}]}"""))
        val m = keyClient().messages.get(MSG)
        assertEquals("delivered", m.recipients.single().status)
        assertEquals("tpl_1", m.templateId)
        assertFailsWith<IllegalArgumentException> { keyClient().messages.get("../v1/api-keys") }
    }

    @Test fun validatesKeysAndBackoff() {
        assertFailsWith<IllegalArgumentException> { NexbitSend.withApiKey("sk_live_x") }
        val c = keyClient()
        assertEquals(500, c.backoffMillis(1, null))
        assertEquals(4000, c.backoffMillis(4, null))
        assertEquals(60_000, c.backoffMillis(1, 600))
        assertFailsWith<IllegalArgumentException> { NexbitSendOptions(maxRetries = 11) }
    }
}
