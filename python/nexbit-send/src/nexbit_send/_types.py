"""Request shapes of the Send API (send/api/openapi.yaml). Answers are plain dicts with the documented fields."""
from __future__ import annotations

import sys
from typing import Any, Dict, List, Union

if sys.version_info >= (3, 11):
    from typing import NotRequired, TypedDict
else:  # pragma: no cover
    from typing_extensions import NotRequired, TypedDict  # type: ignore[assignment]

Addresses = Union[str, List[str]]

Attachment = TypedDict(
    "Attachment",
    {"filename": str, "content": str, "content_type": NotRequired[str], "content_id": NotRequired[str]},
)

# "from" is a Python keyword, so the message shape uses the functional form.
SendParams = TypedDict(
    "SendParams",
    {
        "from": str,
        "to": Addresses,
        "cc": NotRequired[Addresses],
        "bcc": NotRequired[Addresses],
        "reply_to": NotRequired[Addresses],
        "subject": NotRequired[str],
        "html": NotRequired[str],
        "text": NotRequired[str],
        "template_id": NotRequired[str],
        "template_version": NotRequired[int],
        "template_data": NotRequired[Dict[str, Any]],
        "recipient_variables": NotRequired[Dict[str, Dict[str, Any]]],
        "headers": NotRequired[Dict[str, str]],
        "attachments": NotRequired[List[Attachment]],
        "tags": NotRequired[Dict[str, str]],
        "metadata": NotRequired[Dict[str, str]],
        "stream": NotRequired[str],
        "ip_pool": NotRequired[str],
        "track_opens": NotRequired[bool],
        "track_clicks": NotRequired[bool],
        "unsubscribe": NotRequired[bool],
        "scheduled_at": NotRequired[str],
        "test_mode": NotRequired[bool],
    },
)

ContactInput = TypedDict(
    "ContactInput",
    {
        "email": str,
        "first_name": NotRequired[str],
        "last_name": NotRequired[str],
        "data": NotRequired[Dict[str, Any]],
        "status": NotRequired[str],
    },
)
