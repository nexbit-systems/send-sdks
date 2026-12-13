from __future__ import annotations

import asyncio
import email.utils
import os
import random
import secrets
import time
from typing import Any, AsyncIterator, Dict, Iterator, Mapping, Optional

import httpx

from ._errors import NexbitConnectionError, NexbitSendError
from ._resources import (
    Audiences,
    Broadcasts,
    Domains,
    Inbound,
    Messages,
    Stats,
    Suppressions,
    Templates,
    Webhooks,
)

__version__ = "0.1.0"
DEFAULT_BASE_URL = "https://api.send.getnexbit.com"

_IDEMPOTENT_METHODS = {"GET", "DELETE", "PATCH"}


def new_idempotency_key() -> str:
    return secrets.token_hex(16)


def parse_retry_after(value: Optional[str], now: Optional[float] = None) -> Optional[float]:
    """Seconds from a Retry-After header: delta seconds or an HTTP date."""
    if not value:
        return None
    v = value.strip()
    if v.isascii() and v.isdigit():
        return float(v)
    try:
        at = email.utils.parsedate_to_datetime(v).timestamp()
    except (TypeError, ValueError):
        return None
    return max(0.0, at - (time.time() if now is None else now))


def _clean(params: Optional[Mapping[str, Any]]) -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    for k, v in (params or {}).items():
        if v is None:
            continue
        out[k] = ("true" if v else "false") if isinstance(v, bool) else v
    return out


class _Base:
    def __init__(
        self,
        api_key: Optional[str],
        base_url: Optional[str],
        timeout: float,
        max_retries: int,
        account: Optional[str],
    ) -> None:
        key = api_key or os.environ.get("NEXBIT_SEND_API_KEY")
        if not key:
            raise ValueError("Nexbit Send: an API key is required (api_key or NEXBIT_SEND_API_KEY)")
        self._key = key
        self.base_url = (base_url or os.environ.get("NEXBIT_SEND_API_URL") or DEFAULT_BASE_URL).rstrip("/")
        self.timeout = timeout
        self.max_retries = max(0, max_retries)
        self.account = account
        self._backoff = 0.5
        self.messages = Messages(self)
        self.domains = Domains(self)
        self.templates = Templates(self)
        self.audiences = Audiences(self)
        self.broadcasts = Broadcasts(self)
        self.suppressions = Suppressions(self)
        self.webhooks = Webhooks(self)
        self.inbound = Inbound(self)
        self.stats = Stats(self)

    def _headers(self, body: bool, key: Optional[str], account: Optional[str]) -> Dict[str, str]:
        h = {
            "Authorization": f"Bearer {self._key}",
            "Accept": "application/json",
            "User-Agent": f"nexbit-send-python/{__version__}",
        }
        if body:
            h["Content-Type"] = "application/json"
        if key:
            h["Idempotency-Key"] = key
        acc = account or self.account
        if acc:
            h["Nexbit-Account"] = acc
        return h

    def _delay(self, attempt: int) -> float:
        base = self._backoff * (2**attempt)
        return min(8.0, base / 2 + random.random() * base / 2)

    @staticmethod
    def _error(res: httpx.Response, retry_after: Optional[float]) -> NexbitSendError:
        try:
            env = res.json()
        except ValueError:
            env = {}
        e = env.get("error") if isinstance(env, dict) else None
        e = e if isinstance(e, dict) else {}
        status = res.status_code
        return NexbitSendError(
            e.get("message") or f"Nexbit Send answered {status}",
            status=status,
            type=e.get("type") or ("internal" if status >= 500 else "invalid_request"),
            code=e.get("code") or f"http_{status}",
            param=e.get("param"),
            request_id=e.get("request_id") or res.headers.get("Request-Id"),
            retry_after=retry_after,
        )

    @staticmethod
    def _result(res: httpx.Response, raw: bool) -> Any:
        if raw:
            return res.content
        if res.status_code == 204 or not res.content:
            return None
        return res.json()


class NexbitSend(_Base):
    """The Nexbit Send client.

    >>> send = NexbitSend(api_key=os.environ["NEXBIT_SEND_API_KEY"])
    >>> send.messages.send({"from": "orders@kolade.example", "to": "ada@example.com", "subject": "Hi", "text": "Hello"})
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 2,
        account: Optional[str] = None,
        http_client: Optional[httpx.Client] = None,
    ) -> None:
        super().__init__(api_key, base_url, timeout, max_retries, account)
        self._http = http_client or httpx.Client()
        self._sleep = time.sleep

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> "NexbitSend":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Mapping[str, Any]] = None,
        json: Any = None,
        idempotent: bool = False,
        idempotency_key: Optional[str] = None,
        account: Optional[str] = None,
        raw: bool = False,
    ) -> Any:
        key = idempotency_key or (new_idempotency_key() if idempotent else None)
        retryable = method in _IDEMPOTENT_METHODS or key is not None
        headers = self._headers(json is not None, key, account)
        attempt = 0
        while True:
            try:
                res = self._http.request(method, self.base_url + path, params=_clean(params), json=json, headers=headers, timeout=self.timeout)
            except httpx.TransportError as err:
                if retryable and attempt < self.max_retries:
                    self._sleep(self._delay(attempt))
                    attempt += 1
                    continue
                raise NexbitConnectionError(f"Nexbit Send: could not reach the API ({err.__class__.__name__})", timed_out=isinstance(err, httpx.TimeoutException)) from err
            if res.is_success:
                return self._result(res, raw)
            ra = parse_retry_after(res.headers.get("Retry-After"))
            if (res.status_code == 429 or res.status_code >= 500) and retryable and attempt < self.max_retries:
                self._sleep(min(ra, 60.0) if ra is not None else self._delay(attempt))
                attempt += 1
                continue
            raise self._error(res, ra)

    def _paginate(self, path: str, params: Optional[Mapping[str, Any]], account: Optional[str]) -> Iterator[Dict[str, Any]]:
        p = dict(params or {})
        while True:
            page = self._request("GET", path, params=p, account=account)
            yield from page.get("data", [])
            if not page.get("has_more") or not page.get("next_cursor"):
                return
            p["cursor"] = page["next_cursor"]


class AsyncNexbitSend(_Base):
    """The async Nexbit Send client: the same methods as NexbitSend, awaited; ``iter_*`` methods are async iterators."""

    def __init__(
        self,
        api_key: Optional[str] = None,
        *,
        base_url: Optional[str] = None,
        timeout: float = 30.0,
        max_retries: int = 2,
        account: Optional[str] = None,
        http_client: Optional[httpx.AsyncClient] = None,
    ) -> None:
        super().__init__(api_key, base_url, timeout, max_retries, account)
        self._http = http_client or httpx.AsyncClient()
        self._sleep = asyncio.sleep

    async def aclose(self) -> None:
        await self._http.aclose()

    async def __aenter__(self) -> "AsyncNexbitSend":
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.aclose()

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Mapping[str, Any]] = None,
        json: Any = None,
        idempotent: bool = False,
        idempotency_key: Optional[str] = None,
        account: Optional[str] = None,
        raw: bool = False,
    ) -> Any:
        key = idempotency_key or (new_idempotency_key() if idempotent else None)
        retryable = method in _IDEMPOTENT_METHODS or key is not None
        headers = self._headers(json is not None, key, account)
        attempt = 0
        while True:
            try:
                res = await self._http.request(method, self.base_url + path, params=_clean(params), json=json, headers=headers, timeout=self.timeout)
            except httpx.TransportError as err:
                if retryable and attempt < self.max_retries:
                    await self._sleep(self._delay(attempt))
                    attempt += 1
                    continue
                raise NexbitConnectionError(f"Nexbit Send: could not reach the API ({err.__class__.__name__})", timed_out=isinstance(err, httpx.TimeoutException)) from err
            if res.is_success:
                return self._result(res, raw)
            ra = parse_retry_after(res.headers.get("Retry-After"))
            if (res.status_code == 429 or res.status_code >= 500) and retryable and attempt < self.max_retries:
                await self._sleep(min(ra, 60.0) if ra is not None else self._delay(attempt))
                attempt += 1
                continue
            raise self._error(res, ra)

    async def _paginate(self, path: str, params: Optional[Mapping[str, Any]], account: Optional[str]) -> AsyncIterator[Dict[str, Any]]:
        p = dict(params or {})
        while True:
            page = await self._request("GET", path, params=p, account=account)
            for item in page.get("data", []):
                yield item
            if not page.get("has_more") or not page.get("next_cursor"):
                return
            p["cursor"] = page["next_cursor"]
