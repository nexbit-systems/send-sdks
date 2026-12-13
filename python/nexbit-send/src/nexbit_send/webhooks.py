"""Webhook signature checks (CONTRACTS 11.6).

The header is ``t=<unix>,v1=<hex>[,v1=<hex>]`` where each v1 is HMAC-SHA256(secret, "<t>.<raw body>").
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, Optional, Sequence, Union

from ._errors import WebhookVerificationError

SIGNATURE_HEADER = "Nexbit-Signature"
DEFAULT_TOLERANCE = 300


def verify_webhook(
    payload: Union[str, bytes],
    header: Optional[str],
    secret: Union[str, Sequence[str]],
    *,
    tolerance: int = DEFAULT_TOLERANCE,
    now: Optional[float] = None,
) -> Dict[str, Any]:
    """Checks the Nexbit-Signature header against the raw body and returns the parsed event.

    Pass the raw request body exactly as received. While you rotate a secret, pass both: ``[new, old]``.
    Raises WebhookVerificationError (reason malformed, expired or no_match).
    """
    if not header or len(header) > 4096:
        raise WebhookVerificationError("malformed", "Missing or malformed Nexbit-Signature header")
    ts = -1
    sigs = []
    for part in header.split(","):
        k, sep, v = part.strip().partition("=")
        if not sep:
            raise WebhookVerificationError("malformed", "Malformed Nexbit-Signature header")
        if k == "t":
            if not re.fullmatch(r"[0-9]{1,15}", v):
                raise WebhookVerificationError("malformed", "Malformed timestamp in Nexbit-Signature")
            ts = int(v)
        elif k == "v1":
            try:
                b = bytes.fromhex(v)
            except ValueError:
                b = b""
            if len(b) != 32:
                raise WebhookVerificationError("malformed", "Malformed signature in Nexbit-Signature")
            sigs.append(b)
    if ts < 0 or not sigs:
        raise WebhookVerificationError("malformed", "Nexbit-Signature has no timestamp or signature")
    current = time.time() if now is None else now
    if abs(current - ts) > tolerance:
        raise WebhookVerificationError("expired", "Webhook timestamp is outside the tolerance")
    body = payload.encode("utf-8") if isinstance(payload, str) else payload
    signed = str(ts).encode() + b"." + body
    secrets = [secret] if isinstance(secret, str) else list(secret)
    for s in secrets:
        if not s:
            continue
        mac = hmac.new(s.encode("utf-8"), signed, hashlib.sha256).digest()
        if any(hmac.compare_digest(mac, sig) for sig in sigs):
            return json.loads(body)
    raise WebhookVerificationError("no_match", "No signature matches the webhook secret")
