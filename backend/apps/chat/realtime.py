"""
Real-time delivery.

Each signed-in device opens ONE socket. The server, not the client, decides
which conversation streams that socket joins, from the database. Membership
changes push a "resync" to the user's own stream, so someone removed from a
channel (or a workspace) stops receiving its events immediately.
"""
import json

from asgiref.sync import async_to_sync
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from channels.layers import get_channel_layer
from django.core.cache import cache
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction

PRESENCE_TTL = 90  # seconds; clients ping every 30


def conv_group(cid):
    return f"conv.{cid}"


def user_group(uid):
    return f"user.{uid}"


def ws_group(wid):
    return f"ws.{wid}"


def _send(group, payload):
    layer = get_channel_layer()
    if layer is not None:
        async_to_sync(layer.group_send)(group, payload)


def _jsonable(data):
    # Datetimes etc. become strings now, so every channel-layer backend can carry the event.
    return json.loads(json.dumps(data, cls=DjangoJSONEncoder))


def _after_commit(group, payload):
    if "data" in payload:
        payload = {**payload, "data": _jsonable(payload["data"])}
    transaction.on_commit(lambda: _send(group, payload))


def emit_conversation(conversation_id, event, data):
    _after_commit(conv_group(conversation_id), {"type": "relay", "event": event, "data": data})


def emit_user(user_id, event, data):
    _after_commit(user_group(user_id), {"type": "relay", "event": event, "data": data})


def resync_user(user_id):
    _after_commit(user_group(user_id), {"type": "resync"})


def kick_user(workspace_id, user_id):
    resync_user(user_id)


# ── presence (shared via the cache, so it works across many server processes) ──
def _pkey(uid):
    return f"presence:{uid}"


def presence_up(uid):
    if not cache.add(_pkey(uid), 1, PRESENCE_TTL):
        try:
            cache.incr(_pkey(uid))
            cache.touch(_pkey(uid), PRESENCE_TTL)
        except ValueError:
            cache.set(_pkey(uid), 1, PRESENCE_TTL)
            return True
        return False
    return True  # first connection: came online


def presence_down(uid):
    try:
        n = cache.decr(_pkey(uid))
    except ValueError:
        return True
    if n <= 0:
        cache.delete(_pkey(uid))
        return True
    return False


def presence_touch(uid):
    if not cache.touch(_pkey(uid), PRESENCE_TTL):
        cache.set(_pkey(uid), 1, PRESENCE_TTL)


def _mark_last_seen(uid):
    from django.contrib.auth import get_user_model
    from django.utils import timezone
    now = timezone.now()
    get_user_model().objects.filter(pk=uid).update(last_seen_at=now)
    return now.isoformat()


def online_user_ids(user_ids):
    keys = {_pkey(u): u for u in user_ids}
    found = cache.get_many(list(keys))
    return [keys[k] for k in found]


class EventsConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        self.user = self.scope["user"]
        self.conv_ids, self.ws_ids = set(), set()
        await self.accept()
        await self.channel_layer.group_add(user_group(self.user.id), self.channel_name)
        await self._resubscribe()
        if await database_sync_to_async(presence_up)(self.user.id):
            await self._broadcast_presence(True)
        await self.send_json({"event": "ready", "data": {"user_id": self.user.id}})

    async def disconnect(self, code):
        if not hasattr(self, "user"):
            return
        if await database_sync_to_async(presence_down)(self.user.id):
            seen = await database_sync_to_async(_mark_last_seen)(self.user.id)
            await self._broadcast_presence(False, seen)
        await self.channel_layer.group_discard(user_group(self.user.id), self.channel_name)
        for cid in self.conv_ids:
            await self.channel_layer.group_discard(conv_group(cid), self.channel_name)
        for wid in self.ws_ids:
            await self.channel_layer.group_discard(ws_group(wid), self.channel_name)

    async def receive_json(self, content, **kwargs):
        kind = content.get("type")
        if kind == "ping":
            await database_sync_to_async(presence_touch)(self.user.id)
            await self.send_json({"event": "pong"})
        elif kind == "typing":
            try:
                cid = int(content.get("conversation_id"))
            except (TypeError, ValueError):
                return
            if cid not in self.conv_ids:  # can only type where you're a member
                return
            thread_id = content.get("thread_id")
            await self.channel_layer.group_send(conv_group(cid), {
                "type": "relay", "event": "typing",
                "data": {"conversation_id": cid, "thread_id": thread_id if isinstance(thread_id, int) else None,
                         "user_id": self.user.id, "name": self.user.name},
            })

    # ── channel-layer handlers ──
    async def relay(self, event):
        await self.send_json({"event": event["event"], "data": event["data"]})

    async def resync(self, event):
        await self._resubscribe()
        await self.send_json({"event": "resync", "data": {}})

    # ── internals ──
    @database_sync_to_async
    def _allowed(self):
        from apps.workspaces.models import Membership
        from .models import ConversationMember

        ws_ids = set(Membership.objects.filter(user_id=self.user.id, is_active=True).values_list("workspace_id", flat=True))
        conv_ids = set(ConversationMember.objects.filter(
            user_id=self.user.id, conversation__workspace_id__in=ws_ids,
        ).values_list("conversation_id", flat=True))
        return conv_ids, ws_ids

    async def _resubscribe(self):
        conv_ids, ws_ids = await self._allowed()
        for cid in conv_ids - self.conv_ids:
            await self.channel_layer.group_add(conv_group(cid), self.channel_name)
        for cid in self.conv_ids - conv_ids:
            await self.channel_layer.group_discard(conv_group(cid), self.channel_name)
        for wid in ws_ids - self.ws_ids:
            await self.channel_layer.group_add(ws_group(wid), self.channel_name)
        for wid in self.ws_ids - ws_ids:
            await self.channel_layer.group_discard(ws_group(wid), self.channel_name)
        self.conv_ids, self.ws_ids = conv_ids, ws_ids

    async def _broadcast_presence(self, online, last_seen_at=None):
        for wid in self.ws_ids:
            await self.channel_layer.group_send(ws_group(wid), {
                "type": "relay", "event": "presence",
                "data": {"user_id": self.user.id, "online": online, "last_seen_at": last_seen_at},
            })
