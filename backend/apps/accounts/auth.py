"""
Authentication for HTTP (bearer tokens) and WebSockets (one-time tickets).

Browsers can't set headers on a WebSocket, and putting the long-lived token in
the URL leaks it into proxy logs. So the client first trades its bearer token
for a ticket that lives 30 seconds and works once, then opens /ws/?ticket=...
"""
import secrets
from urllib.parse import parse_qs

from asgiref.sync import sync_to_async
from django.contrib.auth import get_user_model
from django.core.cache import cache
from rest_framework import authentication, exceptions

from .models import AuthToken

WS_TICKET_TTL = 30


class BearerTokenAuthentication(authentication.BaseAuthentication):
    keyword = "bearer"

    def authenticate(self, request):
        header = authentication.get_authorization_header(request).decode(errors="ignore")
        if not header:
            return None
        parts = header.split()
        if len(parts) != 2 or parts[0].lower() != self.keyword:
            raise exceptions.AuthenticationFailed("Malformed Authorization header")
        user = AuthToken.resolve(parts[1])
        if user is None:
            raise exceptions.AuthenticationFailed("Invalid or expired token")
        return user, parts[1]

    def authenticate_header(self, request):
        return "Bearer"


def issue_ws_ticket(user) -> str:
    ticket = secrets.token_urlsafe(24)
    cache.set(f"wsticket:{ticket}", user.pk, WS_TICKET_TTL)
    return ticket


@sync_to_async
def _redeem_ticket(ticket: str):
    if not ticket:
        return None
    key = f"wsticket:{ticket}"
    user_id = cache.get(key)
    if user_id is None:
        return None
    cache.delete(key)  # single use
    return get_user_model().objects.filter(pk=user_id, is_active=True).first()


class OriginCheck:
    """Defence in depth: refuse sockets from browser origins we don't serve.
    Requests with no Origin (native shells, CLI tools) still need a valid ticket."""

    def __init__(self, app, allowed):
        self.app = app
        self.allowed = {o.rstrip("/").lower() for o in allowed}

    async def __call__(self, scope, receive, send):
        if scope["type"] == "websocket" and "*" not in self.allowed:
            origin = dict(scope.get("headers") or []).get(b"origin", b"").decode().rstrip("/").lower()
            if origin and origin not in self.allowed:
                msg = await receive()
                if msg.get("type") == "websocket.connect":
                    await send({"type": "websocket.close", "code": 4403})
                return
        return await self.app(scope, receive, send)


class WebSocketTicketAuth:
    """Closes any socket that does not present a valid ticket, before routing."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "websocket":
            return await self.app(scope, receive, send)
        qs = parse_qs(scope.get("query_string", b"").decode())
        user = await _redeem_ticket((qs.get("ticket") or [""])[0])
        if user is None:
            msg = await receive()
            if msg.get("type") == "websocket.connect":
                await send({"type": "websocket.close", "code": 4401})
            return
        scope["user"] = user
        return await self.app(scope, receive, send)
