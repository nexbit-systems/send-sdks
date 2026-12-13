from __future__ import annotations

from typing import Optional


class NexbitSendError(Exception):
    """Any error answered by the Send API (CONTRACTS 11.2).

    ``code`` is stable and machine-readable; ``message`` is safe to show people.
    """

    def __init__(
        self,
        message: str,
        *,
        status: int,
        type: str,
        code: str,
        param: Optional[str] = None,
        request_id: Optional[str] = None,
        retry_after: Optional[float] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.type = type
        self.code = code
        self.param = param
        self.request_id = request_id
        self.retry_after = retry_after

    def __repr__(self) -> str:
        return f"NexbitSendError(status={self.status}, type={self.type!r}, code={self.code!r}, message={self.message!r})"


class NexbitConnectionError(Exception):
    """The request got no answer: network failure or timeout."""

    def __init__(self, message: str, *, timed_out: bool = False) -> None:
        super().__init__(message)
        self.timed_out = timed_out


class WebhookVerificationError(Exception):
    """A webhook delivery whose Nexbit-Signature does not check out. ``reason`` is malformed, expired or no_match."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
