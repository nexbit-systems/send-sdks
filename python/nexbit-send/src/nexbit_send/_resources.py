"""API resources, shared by the sync and async clients.

Each method returns what the client's ``_request`` returns: the answer for NexbitSend, an awaitable for
AsyncNexbitSend. ``iter_*`` methods return an iterator (sync) or an async iterator (async) over every page.
"""
from __future__ import annotations

from typing import TYPE_CHECKING, Any, Dict, List, Mapping, Optional, Sequence, Union
from urllib.parse import quote

if TYPE_CHECKING:
    from ._types import ContactInput, SendParams


def _q(s: str) -> str:
    return quote(s, safe="")


def _drop_none(d: Mapping[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in d.items() if v is not None}


class _Resource:
    def __init__(self, client: Any) -> None:
        self._c = client


class Messages(_Resource):
    def send(self, params: "SendParams", *, idempotency_key: Optional[str] = None, account: Optional[str] = None) -> Any:
        """Sends one message. An Idempotency-Key is added unless you give one, so retries never send twice."""
        return self._c._request("POST", "/v1/messages", json=dict(params), idempotent=True, idempotency_key=idempotency_key, account=account)

    def batch(self, messages: Sequence["SendParams"], *, idempotency_key: Optional[str] = None, account: Optional[str] = None) -> Any:
        """Sends up to 500 messages, all or nothing; each has its own template_data. Answers {"data": [...]}."""
        return self._c._request("POST", "/v1/messages/batch", json={"messages": [dict(m) for m in messages]}, idempotent=True, idempotency_key=idempotency_key, account=account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/messages/{_q(id)}", account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        """One page. Filters: status, to, from_, tag, since, until; limit, cursor."""
        if "from_" in params:
            params["from"] = params.pop("from_")
        return self._c._request("GET", "/v1/messages", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        """Every message across pages."""
        if "from_" in params:
            params["from"] = params.pop("from_")
        return self._c._paginate("/v1/messages", params, account)

    def events(self, id: str, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", f"/v1/messages/{_q(id)}/events", params=params, account=account)

    def content(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/messages/{_q(id)}/content", account=account)

    def cancel(self, id: str, *, account: Optional[str] = None) -> Any:
        """Cancels a scheduled message."""
        return self._c._request("POST", f"/v1/messages/{_q(id)}/cancel", account=account)


class Domains(_Resource):
    def create(self, name: str, *, account: Optional[str] = None, **settings: Any) -> Any:
        return self._c._request("POST", "/v1/domains", json={"name": name, **settings}, idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/domains", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/domains", params, account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/domains/{_q(id)}", account=account)

    def update(self, id: str, *, account: Optional[str] = None, **settings: Any) -> Any:
        return self._c._request("PATCH", f"/v1/domains/{_q(id)}", json=settings, account=account)

    def delete(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/domains/{_q(id)}", account=account)

    def verify(self, id: str, *, account: Optional[str] = None) -> Any:
        """Checks the DNS records now."""
        return self._c._request("POST", f"/v1/domains/{_q(id)}/verify", account=account)


class Templates(_Resource):
    """Templates by id (tpl_...) or alias."""

    def create(self, *, name: str, subject: Optional[str] = None, html: Optional[str] = None, text: Optional[str] = None, alias: Optional[str] = None, description: Optional[str] = None, design: Optional[Dict[str, Any]] = None, account: Optional[str] = None) -> Any:
        body = _drop_none({"name": name, "alias": alias, "description": description, "subject": subject, "html": html, "text": text, "design": design})
        return self._c._request("POST", "/v1/templates", json=body, idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/templates", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/templates", params, account)

    def get(self, id_or_alias: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/templates/{_q(id_or_alias)}", account=account)

    def update(self, id_or_alias: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/templates/{_q(id_or_alias)}", json=fields, account=account)

    def delete(self, id_or_alias: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/templates/{_q(id_or_alias)}", account=account)

    def create_version(self, id_or_alias: str, *, subject: str, html: str, text: Optional[str] = None, design: Optional[Dict[str, Any]] = None, account: Optional[str] = None) -> Any:
        body = _drop_none({"subject": subject, "html": html, "text": text, "design": design})
        return self._c._request("POST", f"/v1/templates/{_q(id_or_alias)}/versions", json=body, idempotent=True, account=account)

    def render(self, id_or_alias: str, data: Optional[Dict[str, Any]] = None, *, version: Optional[int] = None, account: Optional[str] = None) -> Any:
        """Fills the template with data without sending anything."""
        return self._c._request("POST", f"/v1/templates/{_q(id_or_alias)}/render", json=_drop_none({"data": data or {}, "version": version}), account=account)


class Contacts(_Resource):
    def upsert(self, audience_id: str, contacts: Union["ContactInput", Sequence["ContactInput"]], *, account: Optional[str] = None) -> Any:
        """Adds or updates contacts by email: one, or up to 1000."""
        body: Any = dict(contacts) if isinstance(contacts, Mapping) else {"contacts": [dict(c) for c in contacts]}
        return self._c._request("POST", f"/v1/audiences/{_q(audience_id)}/contacts", json=body, idempotent=True, account=account)

    def list(self, audience_id: str, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", f"/v1/audiences/{_q(audience_id)}/contacts", params=params, account=account)

    def iter(self, audience_id: str, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate(f"/v1/audiences/{_q(audience_id)}/contacts", params, account)

    def get(self, audience_id: str, contact: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/audiences/{_q(audience_id)}/contacts/{_q(contact)}", account=account)

    def update(self, audience_id: str, contact: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/audiences/{_q(audience_id)}/contacts/{_q(contact)}", json=fields, account=account)

    def delete(self, audience_id: str, contact: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/audiences/{_q(audience_id)}/contacts/{_q(contact)}", account=account)


class Audiences(_Resource):
    def __init__(self, client: Any) -> None:
        super().__init__(client)
        self.contacts = Contacts(client)

    def create(self, name: str, *, description: Optional[str] = None, account: Optional[str] = None) -> Any:
        return self._c._request("POST", "/v1/audiences", json=_drop_none({"name": name, "description": description}), idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/audiences", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/audiences", params, account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/audiences/{_q(id)}", account=account)

    def update(self, id: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/audiences/{_q(id)}", json=fields, account=account)

    def delete(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/audiences/{_q(id)}", account=account)


class Broadcasts(_Resource):
    def create(self, params: Mapping[str, Any], *, account: Optional[str] = None) -> Any:
        return self._c._request("POST", "/v1/broadcasts", json=dict(params), idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/broadcasts", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/broadcasts", params, account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/broadcasts/{_q(id)}", account=account)

    def update(self, id: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/broadcasts/{_q(id)}", json=fields, account=account)

    def delete(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/broadcasts/{_q(id)}", account=account)

    def send(self, id: str, *, scheduled_at: Optional[str] = None, account: Optional[str] = None) -> Any:
        """Sends now, or at scheduled_at (RFC 3339)."""
        return self._c._request("POST", f"/v1/broadcasts/{_q(id)}/send", json=_drop_none({"scheduled_at": scheduled_at}), idempotent=True, account=account)

    def cancel(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("POST", f"/v1/broadcasts/{_q(id)}/cancel", account=account)


class Suppressions(_Resource):
    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/suppressions", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/suppressions", params, account)

    def create(self, address: Optional[str] = None, *, addresses: Optional[List[str]] = None, stream: Optional[str] = None, reason: Optional[str] = None, details: Optional[str] = None, account: Optional[str] = None) -> Any:
        body = _drop_none({"address": address, "addresses": addresses, "stream": stream, "reason": reason, "details": details})
        return self._c._request("POST", "/v1/suppressions", json=body, idempotent=True, account=account)

    def delete(self, address: str, *, account: Optional[str] = None) -> Any:
        """Complaints can't be removed, and a hard bounce only once per address in 30 days."""
        return self._c._request("DELETE", f"/v1/suppressions/{_q(address)}", account=account)


class Webhooks(_Resource):
    def create(self, url: str, *, events: Optional[List[str]] = None, description: Optional[str] = None, account: Optional[str] = None) -> Any:
        """The answer carries the signing secret once: store it."""
        return self._c._request("POST", "/v1/webhooks", json=_drop_none({"url": url, "events": events, "description": description}), idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/webhooks", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/webhooks", params, account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/webhooks/{_q(id)}", account=account)

    def update(self, id: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/webhooks/{_q(id)}", json=fields, account=account)

    def delete(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/webhooks/{_q(id)}", account=account)

    def test(self, id: str, *, type: Optional[str] = None, account: Optional[str] = None) -> Any:
        return self._c._request("POST", f"/v1/webhooks/{_q(id)}/test", json=_drop_none({"type": type}), account=account)

    def rotate_secret(self, id: str, *, account: Optional[str] = None) -> Any:
        """A new secret; the old one keeps working for 24 hours."""
        return self._c._request("POST", f"/v1/webhooks/{_q(id)}/rotate-secret", account=account)

    def deliveries(self, id: str, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", f"/v1/webhooks/{_q(id)}/deliveries", params=params, account=account)

    def retry_delivery(self, id: str, delivery: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("POST", f"/v1/webhooks/{_q(id)}/deliveries/{_q(delivery)}/retry", account=account)


class InboundRoutes(_Resource):
    def create(self, *, recipient: str, actions: List[Dict[str, Any]], description: Optional[str] = None, filters: Optional[Dict[str, Any]] = None, priority: Optional[int] = None, enabled: Optional[bool] = None, account: Optional[str] = None) -> Any:
        body = _drop_none({"recipient": recipient, "actions": actions, "description": description, "filters": filters, "priority": priority, "enabled": enabled})
        return self._c._request("POST", "/v1/inbound/routes", json=body, idempotent=True, account=account)

    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/inbound/routes", params=params, account=account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/inbound/routes/{_q(id)}", account=account)

    def update(self, id: str, *, account: Optional[str] = None, **fields: Any) -> Any:
        return self._c._request("PATCH", f"/v1/inbound/routes/{_q(id)}", json=fields, account=account)

    def delete(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("DELETE", f"/v1/inbound/routes/{_q(id)}", account=account)


class InboundMessages(_Resource):
    def list(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._request("GET", "/v1/inbound/messages", params=params, account=account)

    def iter(self, *, account: Optional[str] = None, **params: Any) -> Any:
        return self._c._paginate("/v1/inbound/messages", params, account)

    def get(self, id: str, *, account: Optional[str] = None) -> Any:
        return self._c._request("GET", f"/v1/inbound/messages/{_q(id)}", account=account)

    def raw(self, id: str, *, account: Optional[str] = None) -> Any:
        """The original message (RFC 5322) as bytes."""
        return self._c._request("GET", f"/v1/inbound/messages/{_q(id)}/raw", account=account, raw=True)


class Inbound:
    def __init__(self, client: Any) -> None:
        self.routes = InboundRoutes(client)
        self.messages = InboundMessages(client)


class Stats(_Resource):
    def get(self, *, from_: Optional[str] = None, to: Optional[str] = None, interval: Optional[str] = None, group_by: Optional[str] = None, account: Optional[str] = None) -> Any:
        return self._c._request("GET", "/v1/stats", params=_drop_none({"from": from_, "to": to, "interval": interval, "group_by": group_by}), account=account)
