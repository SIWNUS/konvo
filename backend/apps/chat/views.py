import re
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Count, IntegerField, OuterRef, Prefetch, Q, Subquery
from django.db.models.functions import Coalesce
from django.http import FileResponse
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from apps.accounts.models import User
from apps.workspaces.access import WorkspaceView
from apps.workspaces.models import Membership, audit

from . import realtime, services
from .models import Attachment, Conversation, ConversationMember, Mention, Message, ThreadSubscription

CHANNEL_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,79}$")
PAGE = 50


class MessageSendThrottle(UserRateThrottle):
    scope = "message_send"


def _int(value, name="id"):
    try:
        return int(value)
    except (TypeError, ValueError):
        raise ValidationError(f"Invalid {name}.")


def workspace_users(workspace, user_ids):
    """Active members of THIS workspace only; anything else is rejected."""
    ids = {_int(u, "user id") for u in (user_ids or [])}
    users = list(User.objects.filter(id__in=ids, memberships__workspace=workspace, memberships__is_active=True))
    if len(users) != len(ids):
        raise ValidationError("Some of those people aren't in this workspace.")
    return users


def _unread_annotations(user):
    visible = Message.objects.filter(
        conversation=OuterRef("conversation"), id__gt=OuterRef("last_read_message_id"), deleted_at__isnull=True,
        kind=Message.USER,  # "X joined" notices don't count as unread
    ).filter(Q(parent__isnull=True) | Q(also_in_channel=True)).exclude(author=user)
    unread = visible.values("conversation").annotate(c=Count("id")).values("c")
    mentions = (Mention.objects.filter(user=user, read_at__isnull=True, message__conversation=OuterRef("conversation"),
                                       message__deleted_at__isnull=True)
                .values("message__conversation").annotate(c=Count("id")).values("c"))
    return {
        "unread": Coalesce(Subquery(unread, output_field=IntegerField()), 0),
        "mention_count": Coalesce(Subquery(mentions, output_field=IntegerField()), 0),
    }


def _conversation_payloads(cms, user):
    """Serialize memberships with last-message previews, fetched in two queries."""
    cms = list(cms)
    last_ids = [cm.last_id for cm in cms if getattr(cm, "last_id", None)]
    lasts = {m.id: m for m in Message.objects.filter(id__in=last_ids).select_related("author")}
    with_files = set(Attachment.objects.filter(message_id__in=last_ids).values_list("message_id", flat=True))
    out = []
    for cm in cms:
        dm_users = read_states = None
        if cm.conversation.kind == Conversation.DM:
            others = [m for m in cm.conversation.members.all() if m.user_id != user.id]
            dm_users = [m.user for m in others]
            read_states = {m.user_id: m.last_read_message_id for m in others}
        lm = lasts.get(getattr(cm, "last_id", None))
        out.append(services.serialize_conversation(
            cm.conversation, cm, getattr(cm, "unread", 0), getattr(cm, "mention_count", 0), dm_users,
            services.last_message_brief(lm, lm is not None and lm.id in with_files), read_states))
    return out


def _conversation_payload(cm, user):
    return _conversation_payloads([cm], user)[0]


def _my_conversations(user, workspace):
    last = (Message.objects.filter(conversation=OuterRef("conversation"))
            .filter(Q(parent__isnull=True) | Q(also_in_channel=True)).order_by("-id").values("id")[:1])
    return (ConversationMember.objects.filter(user=user, conversation__workspace=workspace)
            .select_related("conversation")
            .prefetch_related(Prefetch("conversation__members",
                                       queryset=ConversationMember.objects.select_related("user")))
            .annotate(**_unread_annotations(user), last_id=Subquery(last)))


# ── conversations ───────────────────────────────────────────────────────
class ConversationListView(WorkspaceView):
    def get(self, request, slug):
        cms = _my_conversations(request.user, self.workspace).order_by("-conversation__last_message_at")
        return Response(_conversation_payloads(cms, request.user))

    def post(self, request, slug):
        """Create a channel."""
        self.require_not_guest()
        name = str(request.data.get("name", "")).strip().lower().lstrip("#").replace(" ", "-")
        if not CHANNEL_NAME_RE.match(name):
            raise ValidationError("Channel names use lowercase letters, numbers, - and _ (max 80).")
        if self.workspace.conversations.filter(kind=Conversation.CHANNEL, name=name).exists():
            raise ValidationError("A channel with that name already exists.")
        members = workspace_users(self.workspace, request.data.get("member_ids", []))
        with transaction.atomic():
            conv = Conversation.objects.create(
                workspace=self.workspace, kind=Conversation.CHANNEL, name=name,
                topic=str(request.data.get("topic", ""))[:250],
                is_private=bool(request.data.get("is_private", False)),
                posting_restricted=bool(request.data.get("posting_restricted", False)),
                created_by=request.user,
            )
            services.add_members(conv, [request.user], ConversationMember.ADMIN)
            services.add_members(conv, [u for u in members if u.id != request.user.id])
            services.post_system(conv, f"{request.user.name} created #{name}")
            audit(self.workspace, request.user, "channel.create", name, is_private=conv.is_private)
        cm = _my_conversations(request.user, self.workspace).get(conversation=conv)
        return Response(_conversation_payload(cm, request.user), status=status.HTTP_201_CREATED)


class ChannelBrowseView(WorkspaceView):
    """Public channels anyone in the workspace can see and join."""

    def get(self, request, slug):
        qs = (self.workspace.conversations.filter(kind=Conversation.CHANNEL, is_private=False, is_archived=False)
              .annotate(member_count=Count("members")).order_by("name"))
        mine = set(ConversationMember.objects.filter(user=request.user, conversation__in=qs)
                   .values_list("conversation_id", flat=True))
        return Response([{"id": c.id, "name": c.name, "topic": c.topic, "member_count": c.member_count,
                          "is_member": c.id in mine} for c in qs])


class DirectMessageView(WorkspaceView):
    def post(self, request, slug):
        others = workspace_users(self.workspace, request.data.get("user_ids", []))
        conv, _ = services.get_or_create_dm(self.workspace, [request.user, *others])
        cm = _my_conversations(request.user, self.workspace).get(conversation=conv)
        return Response(_conversation_payload(cm, request.user))


class ConversationDetailView(WorkspaceView):
    def get(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid, must_be_member=False)
        if cm:
            cm = _my_conversations(request.user, self.workspace).get(pk=cm.pk)
            return Response(_conversation_payload(cm, request.user))
        return Response(services.serialize_conversation(conv))

    def patch(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if conv.kind != Conversation.CHANNEL:
            raise ValidationError("Direct messages can't be renamed.")
        if cm.role != ConversationMember.ADMIN and not self.membership.is_manager:
            raise PermissionDenied("Only channel admins can change this channel.")
        changes = {}
        if "name" in request.data:
            name = str(request.data["name"]).strip().lower().lstrip("#")
            if not CHANNEL_NAME_RE.match(name):
                raise ValidationError("Invalid channel name.")
            if self.workspace.conversations.filter(kind=Conversation.CHANNEL, name=name).exclude(pk=conv.pk).exists():
                raise ValidationError("A channel with that name already exists.")
            changes["name"] = name
        for field in ("topic",):
            if field in request.data:
                changes[field] = str(request.data[field])[:250]
        for flag in ("posting_restricted", "is_archived"):
            if flag in request.data:
                changes[flag] = bool(request.data[flag])
        if "is_default" in request.data:
            if not self.membership.is_manager:
                raise PermissionDenied("Only workspace admins choose default channels.")
            changes["is_default"] = bool(request.data["is_default"]) and not conv.is_private
        for k, v in changes.items():
            setattr(conv, k, v)
        conv.save()
        audit(self.workspace, request.user, "channel.update", conv.name, **changes)
        realtime.emit_conversation(conv.id, "conversation.updated", services.serialize_conversation(conv))
        return Response(services.serialize_conversation(conv, cm))


class ConversationJoinView(WorkspaceView):
    def post(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid, must_be_member=False)
        if conv.kind != Conversation.CHANNEL or conv.is_private:
            raise NotFound("Conversation not found")
        if conv.is_archived:
            raise ValidationError("This channel is archived.")
        if not cm:
            services.add_members(conv, [request.user])
            services.post_system(conv, f"{request.user.name} joined #{conv.name}")
        cm = _my_conversations(request.user, self.workspace).get(conversation=conv)
        return Response(_conversation_payload(cm, request.user))


class ConversationLeaveView(WorkspaceView):
    def post(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if conv.kind == Conversation.DM:
            raise ValidationError("You can't leave a direct message.")
        cm.delete()
        realtime.resync_user(request.user.id)
        services.post_system(conv, f"{request.user.name} left #{conv.name}")
        return Response(status=status.HTTP_204_NO_CONTENT)


class ConversationMembersView(WorkspaceView):
    def get(self, request, slug, cid):
        conv, _ = services.get_conversation_for(request.user, self.workspace, cid)
        members = conv.members.select_related("user").order_by("user__display_name", "user__email")
        online = set(realtime.online_user_ids([m.user_id for m in members]))
        return Response([{**services.user_brief(m.user), "role": m.role, "online": m.user_id in online,
                          "last_seen_at": m.user.last_seen_at} for m in members])

    def post(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if conv.kind == Conversation.DM:
            raise ValidationError("Start a new direct message to add people.")
        if conv.is_private and cm.role != ConversationMember.ADMIN and not self.membership.is_manager:
            raise PermissionDenied("Only channel admins can add people to a private channel.")
        users = workspace_users(self.workspace, request.data.get("user_ids", []))
        for u in services.add_members(conv, users):
            services.post_system(conv, f"{request.user.name} added {u.name}")
        audit(self.workspace, request.user, "channel.add_members", conv.name, user_ids=[u.id for u in users])
        return Response(status=status.HTTP_204_NO_CONTENT)


class ConversationMemberDetailView(WorkspaceView):
    def delete(self, request, slug, cid, user_id):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if conv.kind == Conversation.DM or conv.is_default:
            raise ValidationError("People can't be removed from this conversation.")
        if cm.role != ConversationMember.ADMIN and not self.membership.is_manager:
            raise PermissionDenied("Only channel admins can remove people.")
        target = conv.members.select_related("user").filter(user_id=user_id).first()
        if target:
            target.delete()
            realtime.resync_user(target.user_id)
            services.post_system(conv, f"{request.user.name} removed {target.user.name}")
            audit(self.workspace, request.user, "channel.remove_member", conv.name, user_id=target.user_id)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyConversationSettingsView(WorkspaceView):
    def patch(self, request, slug, cid):
        _, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if request.data.get("notify") in {"all", "mentions", "none"}:
            cm.notify = request.data["notify"]
        if "is_starred" in request.data:
            cm.is_starred = bool(request.data["is_starred"])
        cm.save(update_fields=["notify", "is_starred"])
        return Response({"notify": cm.notify, "is_starred": cm.is_starred})


class MarkReadView(WorkspaceView):
    def post(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        upto = _int(request.data.get("message_id"), "message id")
        if upto > cm.last_read_message_id:
            ConversationMember.objects.filter(pk=cm.pk).update(last_read_message_id=upto)
        Mention.objects.filter(user=request.user, message__conversation=conv, message_id__lte=upto,
                               read_at__isnull=True).update(read_at=timezone.now())
        realtime.emit_user(request.user.id, "read", {"conversation_id": conv.id, "message_id": upto})
        if conv.kind == Conversation.DM and upto > cm.last_read_message_id:
            # Read receipts (the double ticks) are shown in direct messages only.
            realtime.emit_conversation(conv.id, "read.receipt", {"conversation_id": conv.id,
                                                                 "user_id": request.user.id, "message_id": upto})
        return Response(status=status.HTTP_204_NO_CONTENT)


# ── messages ────────────────────────────────────────────────────────────
class MessageListView(WorkspaceView):
    def get_throttles(self):
        return [MessageSendThrottle()] if self.request.method == "POST" else super().get_throttles()

    def get(self, request, slug, cid):
        conv, _ = services.get_conversation_for(request.user, self.workspace, cid)
        limit = min(_int(request.query_params.get("limit", PAGE), "limit"), 100)
        qs = (conv.messages.filter(Q(parent__isnull=True) | Q(also_in_channel=True))
              .select_related("author"))
        if "before" in request.query_params:
            qs = qs.filter(id__lt=_int(request.query_params["before"], "cursor"))
        if "after" in request.query_params:
            page = list(qs.filter(id__gt=_int(request.query_params["after"], "cursor")).order_by("id")[: limit + 1])
            has_more = len(page) > limit
            return Response({"messages": services.serialize_messages(page[:limit]), "has_more": has_more})
        page = list(qs.order_by("-id")[: limit + 1])
        has_more = len(page) > limit
        return Response({"messages": services.serialize_messages(reversed(page[:limit])), "has_more": has_more})

    def post(self, request, slug, cid):
        conv, cm = services.get_conversation_for(request.user, self.workspace, cid)
        if not services.can_post(conv, cm, self.membership):
            raise PermissionDenied("You can't post in this conversation.")
        parent_id = request.data.get("parent_id")
        msg, created = services.post_message(
            conv, request.user, str(request.data.get("body", ""))[:8000],
            parent_id=_int(parent_id, "parent id") if parent_id is not None else None,
            client_id=request.data.get("client_id") or None,
            attachment_ids=[_int(a, "attachment id") for a in request.data.get("attachment_ids", [])],
            also_in_channel=bool(request.data.get("also_in_channel", False)),
            quote_id=_int(request.data["quote_id"], "quote id") if request.data.get("quote_id") is not None else None,
        )
        return Response(services.serialize_message(msg), status=201 if created else 200)


def _message_for(view, request, mid):
    msg = Message.objects.select_related("conversation", "author").filter(
        id=mid, conversation__workspace=view.workspace).first()
    if msg is None:
        raise NotFound("Message not found")
    services.get_conversation_for(request.user, view.workspace, msg.conversation_id)  # membership check
    return msg


class MessageDetailView(WorkspaceView):
    def patch(self, request, slug, mid):
        msg = _message_for(self, request, mid)
        return Response(services.serialize_message(services.edit_message(msg, request.user, request.data.get("body"))))

    def delete(self, request, slug, mid):
        msg = _message_for(self, request, mid)
        services.delete_message(msg, request.user, self.membership)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ThreadView(WorkspaceView):
    def get(self, request, slug, mid):
        root = _message_for(self, request, mid)
        if root.parent_id:
            root = _message_for(self, request, root.parent_id)
        replies = root.replies.select_related("author").order_by("id")
        if "after" in request.query_params:
            replies = replies.filter(id__gt=_int(request.query_params["after"], "cursor"))
        replies = list(replies[:500])
        # Reading a thread clears the mentions in it.
        Mention.objects.filter(user=request.user, read_at__isnull=True,
                               message__in=[root, *replies]).update(read_at=timezone.now())
        sub = ThreadSubscription.objects.filter(root=root, user=request.user).first()
        if sub and replies:
            sub.last_read_reply_id = max(sub.last_read_reply_id, replies[-1].id)
            sub.save(update_fields=["last_read_reply_id"])
        return Response({"root": services.serialize_message(root), "replies": services.serialize_messages(replies),
                         "following": sub is not None})


class ThreadFollowView(WorkspaceView):
    def post(self, request, slug, mid):
        root = _message_for(self, request, mid)
        if root.parent_id:
            raise ValidationError("Follow the thread's first message.")
        if request.data.get("follow", True):
            ThreadSubscription.objects.get_or_create(root=root, user=request.user)
        else:
            ThreadSubscription.objects.filter(root=root, user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReactionView(WorkspaceView):
    def post(self, request, slug, mid):
        msg = _message_for(self, request, mid)
        return Response(services.toggle_reaction(msg, request.user, request.data.get("emoji")))


class PinView(WorkspaceView):
    def post(self, request, slug, mid):
        msg = _message_for(self, request, mid)
        if msg.is_deleted:
            raise ValidationError("Deleted messages can't be pinned.")
        msg.is_pinned = not msg.is_pinned
        msg.save(update_fields=["is_pinned"])
        realtime.emit_conversation(msg.conversation_id, "message.updated", services.serialize_message(msg))
        return Response({"is_pinned": msg.is_pinned})


class PinnedListView(WorkspaceView):
    def get(self, request, slug, cid):
        conv, _ = services.get_conversation_for(request.user, self.workspace, cid)
        qs = conv.messages.filter(is_pinned=True, deleted_at__isnull=True).select_related("author").order_by("-id")[:50]
        return Response(services.serialize_messages(qs))


# ── inboxes & search ────────────────────────────────────────────────────
class MentionsView(WorkspaceView):
    def get(self, request, slug):
        qs = (Mention.objects.filter(user=request.user, message__conversation__workspace=self.workspace,
                                     message__deleted_at__isnull=True)
              .select_related("message__author", "message__conversation").order_by("-id")[:50])
        items = list(qs)
        msgs = services.serialize_messages([m.message for m in items])
        return Response([{"message": data, "read": m.read_at is not None,
                          "conversation": {"id": m.message.conversation_id, "name": m.message.conversation.name,
                                           "kind": m.message.conversation.kind}}
                         for m, data in zip(items, msgs)])


class ThreadsInboxView(WorkspaceView):
    def get(self, request, slug):
        subs = (ThreadSubscription.objects.filter(
            user=request.user, root__conversation__workspace=self.workspace, root__deleted_at__isnull=True,
            root__reply_count__gt=0,
            root__conversation__members__user=request.user,  # still a member
        ).select_related("root__author", "root__conversation").order_by("-root__last_reply_at")[:30])
        subs = list(subs)
        roots = services.serialize_messages([s.root for s in subs])
        out = []
        for s, root in zip(subs, roots):
            unread = s.root.replies.filter(id__gt=s.last_read_reply_id).exclude(author=request.user).count()
            out.append({"root": root, "unread": unread,
                        "conversation": {"id": s.root.conversation_id, "name": s.root.conversation.name,
                                         "kind": s.root.conversation.kind}})
        return Response(out)


class SearchView(WorkspaceView):
    def get(self, request, slug):
        q = str(request.query_params.get("q", "")).strip()
        if len(q) < 2:
            return Response([])
        mine = ConversationMember.objects.filter(user=request.user, conversation__workspace=self.workspace) \
            .values_list("conversation_id", flat=True)
        qs = (Message.objects.filter(conversation_id__in=mine, deleted_at__isnull=True, kind=Message.USER,
                                     body__icontains=q)
              .select_related("author", "conversation").order_by("-id")[:30])
        qs = list(qs)
        data = services.serialize_messages(qs)
        return Response([{**d, "conversation": {"id": m.conversation_id, "name": m.conversation.name,
                                                "kind": m.conversation.kind}} for m, d in zip(qs, data)])


class PresenceView(WorkspaceView):
    def get(self, request, slug):
        ids = list(self.workspace.memberships.filter(is_active=True).values_list("user_id", flat=True))
        return Response({"online": realtime.online_user_ids(ids)})


# ── files ───────────────────────────────────────────────────────────────
IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}
INLINE_TYPES = IMAGE_TYPES | {"application/pdf", "audio/mpeg", "audio/ogg", "audio/webm", "video/mp4", "video/webm"}


class FileUploadView(WorkspaceView):
    parser_classes = [MultiPartParser]

    def post(self, request, slug):
        self.require_not_guest()
        f = request.FILES.get("file")
        if not f:
            raise ValidationError("No file.")
        ext = Path(f.name).suffix.lower().lstrip(".")
        if ext in settings.BLOCKED_UPLOAD_EXTENSIONS:
            raise ValidationError(f".{ext} files can't be shared for security reasons.")
        if f.size > settings.MAX_UPLOAD_MB * 1024 * 1024:
            raise ValidationError(f"Files are limited to {settings.MAX_UPLOAD_MB} MB.")
        ctype = (f.content_type or "application/octet-stream").split(";")[0].strip().lower()
        if ctype.startswith("image/"):
            # Don't trust the browser's label: make sure it really is a raster image.
            from PIL import Image, UnidentifiedImageError
            try:
                with Image.open(f) as img:
                    img.verify()
                    ctype = Image.MIME.get(img.format, "")
            except (UnidentifiedImageError, OSError):
                ctype = ""
            if ctype not in IMAGE_TYPES:
                raise ValidationError("That image couldn't be read.")
            f.seek(0)
        att = Attachment.objects.create(workspace=self.workspace, uploader=request.user, file=f,
                                        name=Path(f.name).name[:255], size=f.size, content_type=ctype)
        return Response(services.attachment_dict(att), status=status.HTTP_201_CREATED)


class FileDownloadView(WorkspaceView):
    def get(self, request, slug, file_id):
        att = Attachment.objects.filter(id=file_id, workspace=self.workspace).select_related("message").first()
        if att is None:
            raise NotFound("File not found")
        if att.message_id is None:
            if att.uploader_id != request.user.id:
                raise NotFound("File not found")
        else:
            if att.message.is_deleted:
                raise NotFound("File not found")
            services.get_conversation_for(request.user, self.workspace, att.message.conversation_id)
        inline = att.content_type in INLINE_TYPES
        resp = FileResponse(att.file.open("rb"), as_attachment=not inline, filename=att.name,
                            content_type=att.content_type if inline else "application/octet-stream")
        resp["X-Content-Type-Options"] = "nosniff"
        resp["Content-Security-Policy"] = "default-src 'none'; sandbox"
        resp["Cache-Control"] = "private, max-age=3600"
        return resp
