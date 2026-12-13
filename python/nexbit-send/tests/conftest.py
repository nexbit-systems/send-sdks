import json
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import httpx
import pytest

VECTOR = json.loads((Path(__file__).resolve().parents[3] / "testdata" / "send-webhook-vector.json").read_text())


class Fake:
    """An in-process stand-in for the Send API (httpx.MockTransport): queue answers, read back the requests."""

    def __init__(self) -> None:
        self.seen: List[httpx.Request] = []
        self.queue: List[Any] = []

    def answer(self, *answers: Any) -> None:
        self.queue.extend(answers)

    def handler(self, request: httpx.Request) -> httpx.Response:
        request.read()
        self.seen.append(request)
        a = self.queue.pop(0) if self.queue else httpx.Response(404, json={"error": {"type": "not_found", "code": "none_queued", "message": "none"}})
        if isinstance(a, Exception):
            raise a
        if callable(a):
            return a(request)
        return a

    def body(self, i: int = -1) -> Dict[str, Any]:
        return json.loads(self.seen[i].content)


@pytest.fixture
def fake() -> Fake:
    return Fake()


def resp(status: int = 200, json_body: Optional[Any] = None, headers: Optional[Dict[str, str]] = None, text: Optional[str] = None) -> httpx.Response:
    if text is not None:
        return httpx.Response(status, text=text, headers=headers)
    return httpx.Response(status, json=json_body if json_body is not None else {}, headers=headers)
