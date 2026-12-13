package com.getnexbit.send;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** A Java backend uses the library through the *Async methods, without coroutines. */
class JavaUsageTest {
    private static final String KEY = "nbk_test_0123456789abcdefghjkmnpqrstvwxyz0123456789abcdefghjk";
    private MockWebServer server;

    @BeforeEach void start() throws Exception { server = new MockWebServer(); server.start(); }
    @AfterEach void stop() throws Exception { server.shutdown(); }

    private NexbitSend client() {
        NexbitSendOptions opts = NexbitSendOptions.of(server.url("/").toString(), 5_000, 0);
        return NexbitSend.withApiKey(KEY, opts);
    }

    @Test void sendsATemplateFromJava() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(202).setBody(
            "{\"id\":\"msg_01jd8x6x6p3v1k4m7q9r2s5t8w\",\"object\":\"message\",\"status\":\"queued\",\"mode\":\"test\",\"recipients\":[]}"));
        MessageResult res = client().sendTemplateAsync("welcome", "hello@kolade.example", List.of("ada@example.test"), Map.of("name", "Ada")).get();
        assertEquals("msg_01jd8x6x6p3v1k4m7q9r2s5t8w", res.getId());
        assertEquals("/v1/messages", server.takeRequest().getPath());
    }

    @Test void apiErrorsArriveAsTheCause() {
        server.enqueue(new MockResponse().setResponseCode(422).setBody(
            "{\"error\":{\"type\":\"x\",\"code\":\"invalid_from\",\"message\":\"m\",\"request_id\":\"req_1\"}}"));
        ExecutionException e = assertThrows(ExecutionException.class,
            () -> client().getMessages().sendAsync(new SendRequest("bad", List.of("ada@example.test"))).get());
        NexbitSendException cause = assertInstanceOf(NexbitSendException.class, e.getCause());
        assertEquals("invalid_from", cause.getCode());
    }
}
