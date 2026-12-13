import pytest

from nexbit_send import WebhookVerificationError, verify_webhook

from .conftest import VECTOR as V

# The vector was made with the service's own signer (pkg/whsig); every Send SDK checks it.


def test_accepts_service_signature():
    ev = verify_webhook(V["body"], V["header"], V["secret"], now=V["timestamp"])
    assert ev["type"] == "message.delivered"
    assert ev["id"] == "evt_01jd8x6x6p3v1k4m7q9r2s5t8w"


def test_bytes_and_rotation():
    ev = verify_webhook(V["body"].encode(), V["header"], ["whsec_other", V["old_secret"]], now=V["timestamp"] + 299)
    assert ev["data"]["recipient"] == "ada@acme.test"


@pytest.mark.parametrize(
    "change,reason",
    [
        ({"payload": V["body"].replace("ada@", "eve@")}, "no_match"),
        ({"secret": "whsec_wrong"}, "no_match"),
        ({"now": V["timestamp"] + 301}, "expired"),
        ({"now": V["timestamp"] - 301}, "expired"),
        ({"header": None}, "malformed"),
        ({"header": "t=1764439445"}, "malformed"),
        ({"header": "t=1764439445,v1=abcd"}, "malformed"),
        ({"header": "t=-1,v1=" + "0" * 64}, "malformed"),
        ({"header": "t=١٢,v1=" + "0" * 64}, "malformed"),
        ({"header": V["header"] + ",junk"}, "malformed"),
        ({"header": "a" * 5000}, "malformed"),
    ],
)
def test_refuses(change, reason):
    args = {"payload": V["body"], "header": V["header"], "secret": V["secret"], "now": V["timestamp"], **change}
    with pytest.raises(WebhookVerificationError) as e:
        verify_webhook(args["payload"], args["header"], args["secret"], now=args["now"])
    assert e.value.reason == reason
