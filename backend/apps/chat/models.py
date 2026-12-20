import re
import uuid
from pathlib import Path

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models
from django.utils.functional import LazyObject

from apps.workspaces.models import Workspace


class Conversation(models.Model):
    """A channel (public or private) or a direct message (1:1 or small group)."""

    CHANNEL, DM = "channel", "dm"
    KINDS = [(CHANNEL, "Channel"), (DM, "Direct message")]

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="conversations")
    kind = models.CharField(max_length=10, choices=KINDS)
    name = models.CharField(max_length=80, blank=True)          # channels only, e.g. "general"
    topic = models.CharField(max_length=250, blank=True)
    is_private = models.BooleanField(default=False)
    is_default = models.BooleanField(default=False)             # new members auto-join
    is_archived = models.BooleanField(default=False)
    # Read-only for everyone except conversation admins (announcement channels).
    posting_restricted = models.BooleanField(default=False)
    dm_key = models.CharField(max_length=200, blank=True)       # sorted user ids, for DM lookup
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    last_message_at = models.DateTimeField(null=True, blank=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["workspace", "name"], condition=models.Q(kind="channel"),
                                    name="uniq_channel_name"),
            models.UniqueConstraint(fields=["workspace", "dm_key"], condition=models.Q(kind="dm"),
                                    name="uniq_dm_key"),
        ]

    def __str__(self):
        return f"#{self.name}" if self.kind == self.CHANNEL else f"dm:{self.dm_key}"


class ConversationMember(models.Model):
    ADMIN, MEMBER = "admin", "member"
    NOTIFY_ALL, NOTIFY_MENTIONS, NOTIFY_NONE = "all", "mentions", "none"

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="conversation_memberships")
    role = models.CharField(max_length=10, choices=[(ADMIN, "Admin"), (MEMBER, "Member")], default=MEMBER)
    notify = models.CharField(max_length=10, default=NOTIFY_ALL,
                              choices=[(NOTIFY_ALL, "All"), (NOTIFY_MENTIONS, "Mentions"), (NOTIFY_NONE, "None")])
    is_starred = models.BooleanField(default=False)
    last_read_message_id = models.BigIntegerField(default=0)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["conversation", "user"], name="uniq_conversation_member")]


class Message(models.Model):
    USER, SYSTEM = "user", "system"

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    kind = models.CharField(max_length=10, default=USER, choices=[(USER, "User"), (SYSTEM, "System")])
    body = models.TextField(max_length=8000, blank=True)
    # Threads: a reply points at its root. Roots keep a reply counter for the channel view.
    parent = models.ForeignKey("self", on_delete=models.CASCADE, null=True, blank=True, related_name="replies")
    # WhatsApp-style quoted reply: points at any earlier message in the same conversation.
    quote = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    also_in_channel = models.BooleanField(default=False)   # thread reply that is also shown in the channel
    reply_count = models.PositiveIntegerField(default=0)
    last_reply_at = models.DateTimeField(null=True, blank=True)
    mentions_everyone = models.BooleanField(default=False)  # @channel / @here
    is_pinned = models.BooleanField(default=False)
    client_id = models.UUIDField(null=True, blank=True)     # idempotent sends from flaky mobile networks
    created_at = models.DateTimeField(auto_now_add=True)
    edited_at = models.DateTimeField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["conversation", "parent", "id"])]
        constraints = [models.UniqueConstraint(fields=["author", "client_id"], condition=models.Q(client_id__isnull=False),
                                               name="uniq_client_id")]

    @property
    def is_deleted(self):
        return self.deleted_at is not None


# <@123> mentions a user by id; <!channel> / <!here> notify everyone in the conversation.
MENTION_RE = re.compile(r"<@(\d+)>")
EVERYONE_RE = re.compile(r"<!(channel|here|everyone)>")


class Mention(models.Model):
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="mentions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mentions")
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["message", "user"], name="uniq_mention")]


class ThreadSubscription(models.Model):
    """People following a thread: the root's author, everyone who replied, and anyone mentioned in it."""

    root = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="subscriptions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="thread_subscriptions")
    last_read_reply_id = models.BigIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["root", "user"], name="uniq_thread_sub")]


class Reaction(models.Model):
    message = models.ForeignKey(Message, on_delete=models.CASCADE, related_name="reactions")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    emoji = models.CharField(max_length=32)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["message", "user", "emoji"], name="uniq_reaction")]


class _PrivateStorage(LazyObject):
    def _setup(self):
        self._wrapped = FileSystemStorage(location=settings.PRIVATE_MEDIA_ROOT, base_url=None)


private_storage = _PrivateStorage()


def _upload_path(instance, filename):
    # Random names: the original filename is kept in the DB, never in the path.
    return f"ws{instance.workspace_id}/{uuid.uuid4().hex}{Path(filename).suffix.lower()[:10]}"


class Attachment(models.Model):
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="attachments")
    uploader = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    message = models.ForeignKey(Message, on_delete=models.CASCADE, null=True, blank=True, related_name="attachments")
    file = models.FileField(upload_to=_upload_path, storage=private_storage)
    name = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    content_type = models.CharField(max_length=120)
    created_at = models.DateTimeField(auto_now_add=True)
