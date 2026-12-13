import email.utils

import httpx
import pytest

from nexbit_send import AsyncNexbitSend, NexbitConnectionError, NexbitSend, NexbitSendError
from nexbit_send._client import parse_retry_after

from .conftest import resp

ACCEPTED = {"id": "msg_1", "object": "message", "status": "queued", "recipients": [{"id": "rcp_1", "address": "ada@example.test", "status": "queued"}]}
BUSY = {"error": {"type": "rate_limited", "code": "rate_limited", "message": "Slow down", "request_id": "req_7"}}


def client(fake, **kw):
    c = NexbitSend("nbk_test_abc", base_url="https://send.test", http_client=httpx.Client(transport=httpx.MockTransport(fake.handler)), **kw)
    c._sleep = lambda s: fake.__dict__.setdefault("slept", []).append(s)
    return c


def test_send_headers_and_body(fake):
    fake.answer(resp(202, ACCEPTED))
    r = client(fake).messages.send({"from": "Kolade <hi@kolade.example>", "to": "ada@example.test", "subject": "Hi", "text": "Hello"})
    assert r["id"] == "msg_1"
    s = fake.seen[0]
    assert (s.method, s.url.path) == ("POST", "/v1/messages")
    assert s.headers["authorization"] == "Bearer nbk_test_abc"
    assert s.headers["user-agent"].startswith("nexbit-send-python/")
    assert len(s.headers["idempotency-key"]) >= 16
    assert fake.body() == {"from": "Kolade <hi@kolade.example>", "to": "ada@example.test", "subject": "Hi", "text": "Hello"}


def test_own_key_and_account(fake):
    fake.answer(resp(202, ACCEPTED))
    client(fake).messages.send({"from": "a@b.example", "to": "c@d.example", "text": "x"}, idempotency_key="order-42", account="acc_9")
    assert fake.seen[0].headers["idempotency-key"] == "order-42"
    assert fake.seen[0].headers["nexbit-account"] == "acc_9"


@pytest.mark.parametrize(
    "answers,code,seen",
    [
        ([resp(503), resp(202, ACCEPTED)], None, 2),
        ([resp(429, BUSY, {"Retry-After": "1"}), resp(202, ACCEPTED)], None, 2),
        ([resp(429, BUSY), resp(429, BUSY), resp(429, BUSY)], "rate_limited", 3),
        ([resp(422, {"error": {"type": "invalid_request", "code": "missing_field", "message": "The field \"to\" is required.", "param": "to"}})], "missing_field", 1),
        ([resp(502, text="<html>")], "http_502", 3),
    ],
)
def test_retries(fake, answers, code, seen):
    if code == "http_502":
        answers = answers * 3
    fake.answer(*answers)
    c = client(fake)
    if code:
        with pytest.raises(NexbitSendError) as e:
            c.messages.send({"from": "a@b.example", "to": "c@d.example", "text": "x"})
        assert e.value.code == code
    else:
        c.messages.send({"from": "a@b.example", "to": "c@d.example", "text": "x"})
    assert len(fake.seen) == seen
    assert len({s.headers["idempotency-key"] for s in fake.seen}) == 1
    if "Retry-After" in answers[0].headers:
        assert fake.slept == [1.0]


def test_error_fields(fake):
    fake.answer(resp(429, BUSY, {"Retry-After": "3"}))
    with pytest.raises(NexbitSendError) as e:
        client(fake, max_retries=0).messages.get("msg_1")
    err = e.value
    assert (err.status, err.type, err.code, err.request_id, err.retry_after) == (429, "rate_limited", "rate_limited", "req_7", 3.0)
    assert "rate_limited" in repr(err)


def test_post_without_key_not_retried(fake):
    fake.answer(resp(503), resp(200))
    with pytest.raises(NexbitSendError):
        client(fake).messages.cancel("msg_1")
    assert len(fake.seen) == 1


def test_connection_errors(fake):
    fake.answer(httpx.ConnectError("refused"), httpx.ConnectError("refused"), httpx.ReadTimeout("slow"))
    with pytest.raises(NexbitConnectionError) as e:
        client(fake).messages.get("msg_1")
    assert e.value.timed_out is True
    assert len(fake.seen) == 3


def test_batch(fake):
    fake.answer(resp(202, {"object": "list", "data": [ACCEPTED, {**ACCEPTED, "id": "msg_2"}]}))
    r = client(fake).messages.batch([
        {"from": "a@b.example", "to": "ada@example.test", "template_id": "welcome", "template_data": {"first_name": "Ada"}},
        {"from": "a@b.example", "to": "bisi@example.test", "template_id": "welcome", "template_data": {"first_name": "Bisi"}},
    ])
    assert [m["id"] for m in r["data"]] == ["msg_1", "msg_2"]
    assert [m["template_data"]["first_name"] for m in fake.body()["messages"]] == ["Ada", "Bisi"]


def test_pagination(fake):
    fake.answer(resp(200, {"data": [{"id": "msg_1"}, {"id": "msg_2"}], "has_more": True, "next_cursor": "c2"}), resp(200, {"data": [{"id": "msg_3"}], "has_more": False}))
    ids = [m["id"] for m in client(fake).messages.iter(status="delivered", limit=2, from_="hi@kolade.example")]
    assert ids == ["msg_1", "msg_2", "msg_3"]
    assert fake.seen[0].url.params["from"] == "hi@kolade.example"
    assert fake.seen[1].url.params["cursor"] == "c2"
    assert fake.seen[1].url.params["status"] == "delivered"


@pytest.mark.parametrize(
    "call,method,path",
    [
        (lambda c: c.domains.verify("dom_1"), "POST", "/v1/domains/dom_1/verify"),
        (lambda c: c.domains.create("kolade.example", track_opens=True), "POST", "/v1/domains"),
        (lambda c: c.templates.render("order-receipt", {"total": "₦25,000"}), "POST", "/v1/templates/order-receipt/render"),
        (lambda c: c.templates.create_version("tpl_1", subject="s", html="<p>h</p>"), "POST", "/v1/templates/tpl_1/versions"),
        (lambda c: c.templates.create(name="Welcome", subject="Hi", html="<p>Hi</p>"), "POST", "/v1/templates"),
        (lambda c: c.audiences.create("Customers"), "POST", "/v1/audiences"),
        (lambda c: c.audiences.contacts.upsert("aud_1", [{"email": "a@b.example"}]), "POST", "/v1/audiences/aud_1/contacts"),
        (lambda c: c.audiences.contacts.upsert("aud_1", {"email": "a@b.example"}), "POST", "/v1/audiences/aud_1/contacts"),
        (lambda c: c.audiences.contacts.delete("aud_1", "a+b@c.example"), "DELETE", "/v1/audiences/aud_1/contacts/a%2Bb%40c.example"),
        (lambda c: c.broadcasts.send("bc_1", scheduled_at="2026-12-20T09:00:00.000Z"), "POST", "/v1/broadcasts/bc_1/send"),
        (lambda c: c.broadcasts.create({"name": "December", "audience_id": "aud_1", "from": "hi@kolade.example"}), "POST", "/v1/broadcasts"),
        (lambda c: c.suppressions.create("old@example.test", reason="manual"), "POST", "/v1/suppressions"),
        (lambda c: c.suppressions.delete("old@example.test"), "DELETE", "/v1/suppressions/old%40example.test"),
        (lambda c: c.webhooks.create("https://kolade.example/hooks", events=["message.delivered"]), "POST", "/v1/webhooks"),
        (lambda c: c.webhooks.rotate_secret("wh_1"), "POST", "/v1/webhooks/wh_1/rotate-secret"),
        (lambda c: c.webhooks.retry_delivery("wh_1", "whd_2"), "POST", "/v1/webhooks/wh_1/deliveries/whd_2/retry"),
        (lambda c: c.webhooks.test("wh_1"), "POST", "/v1/webhooks/wh_1/test"),
        (lambda c: c.inbound.routes.create(recipient="support@in.kolade.example", actions=[{"type": "webhook"}]), "POST", "/v1/inbound/routes"),
        (lambda c: c.inbound.messages.get("inm_1"), "GET", "/v1/inbound/messages/inm_1"),
        (lambda c: c.stats.get(interval="day", group_by="tag"), "GET", "/v1/stats"),
    ],
)
def test_paths(fake, call, method, path):
    fake.answer(resp(200, {}))
    call(client(fake))
    s = fake.seen[0]
    assert (s.method, s.url.raw_path.decode().split("?")[0]) == (method, path)


def test_raw_and_bool_params(fake):
    fake.answer(resp(200, text="From: a@b.example\r\n\r\nhi"), resp(200, {"data": []}))
    c = client(fake)
    assert c.inbound.messages.raw("inm_1").startswith(b"From: a@b.example")
    c.domains.list(include_inactive=True)
    assert fake.seen[1].url.params["include_inactive"] == "true"


def test_needs_key(monkeypatch):
    monkeypatch.delenv("NEXBIT_SEND_API_KEY", raising=False)
    with pytest.raises(ValueError):
        NexbitSend()
    monkeypatch.setenv("NEXBIT_SEND_API_KEY", "nbk_test_env")
    monkeypatch.delenv("NEXBIT_SEND_API_URL", raising=False)
    with NexbitSend() as c:
        assert c.base_url == "https://api.send.getnexbit.com"


@pytest.mark.parametrize(
    "value,want",
    [("5", 5.0), (None, None), ("soon", None), (email.utils.formatdate(13, usegmt=True), 3.0), ("٣", None)],
)
def test_parse_retry_after(value, want):
    assert parse_retry_after(value, now=10) == want


async def test_async_send_retry_and_iter(fake):
    fake.answer(resp(503), resp(202, ACCEPTED), resp(200, {"data": [{"id": "a"}], "has_more": True, "next_cursor": "n"}), resp(200, {"data": [{"id": "b"}], "has_more": False}))
    async with AsyncNexbitSend("nbk_test_abc", base_url="https://send.test", http_client=httpx.AsyncClient(transport=httpx.MockTransport(fake.handler))) as c:
        slept = []

        async def nosleep(s):
            slept.append(s)

        c._sleep = nosleep
        r = await c.messages.send({"from": "a@b.example", "to": "c@d.example", "text": "x"})
        assert r["id"] == "msg_1"
        assert [m["id"] async for m in c.suppressions.iter()] == ["a", "b"]
    assert len(slept) == 1
    assert fake.seen[0].headers["idempotency-key"] == fake.seen[1].headers["idempotency-key"]


async def test_async_errors(fake):
    fake.answer(resp(404, {"error": {"type": "not_found", "code": "message_not_found", "message": "No such message"}}), httpx.ReadTimeout("slow"))
    async with AsyncNexbitSend("nbk_test_abc", base_url="https://send.test", max_retries=0, http_client=httpx.AsyncClient(transport=httpx.MockTransport(fake.handler))) as c:
        with pytest.raises(NexbitSendError) as e:
            await c.messages.get("msg_x")
        assert e.value.code == "message_not_found"
        with pytest.raises(NexbitConnectionError):
            await c.messages.get("msg_x")
