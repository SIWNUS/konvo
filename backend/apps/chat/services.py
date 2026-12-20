"""Chat business logic, kept out of the views so the API, sockets, tests and
(later) the AI assistant all go through the same rules."""
from collections import defaultdict

from django.db import transaction
from django.db.models import F
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from apps.workspaces.models import Membership

from . import realtime
from .models import (EVERYONE_RE, MENTION_RE, Attachment, Conversation, ConversationMember, Mention, Message,
                     Reaction, ThreadSubscription)


# ── serialization ───────────────────────────────────────────────────────
def user_brief(u):
    return {"id": u.id, "name": u.name, "avatar_url": u.avatar_url} if u else None


def attachment_dict(a):
    return {"id": a.id, "name": a.name, "size": a.size, "content_type": a.content_type,
            "is_image": a.content_type.startswith("image/")}


def serialize_messages(messages):
    messages = list(messages)
    ids = [m.id for m in messages]
    reactions = defaultdict(lambda: defaultdict(list))
    for r in Reaction.objects.filter(message_id__in=ids).order_by("id"):
        reactions[r.message_id][r.emoji].append(r.user_id)
    atts = defaultdict(list)
    for a in Attachment.objects.filter(message_id__in=ids).order_by("id"):
        atts[a.message_id].append(attachment_dict(a))
    quote_ids = {m.quote_id for m in messages if m.quote_id}
    quotes = {q.id: q for q in Message.objects.filter(id__in=quote_ids).select_related("author")}
    quote_files = set(Attachment.objects.filter(message_id__in=quote_ids).values_list("message_id", flat=True))
    out = []
    for m in messages:
        deleted = m.is_deleted
        out.append({
            "id": m.id,
            "conversation_id": m.conversation_id,
            "author": user_brief(m.author),
            "kind": m.kind,
            "body": "" if deleted else m.body,
            "parent_id": m.parent_id,
            "also_in_channel": m.also_in_channel,
            "reply_count": m.reply_count,
            "last_reply_at": m.last_reply_at,
            "mentions_everyone": m.mentions_everyone,
            "is_pinned": m.is_pinned,
            "client_id": str(m.client_id) if m.client_id else None,
            "created_at": m.created_at,
            "edited_at": m.edited_at,
            "deleted": deleted,
            "reactions": [] if deleted else [{"emoji": e, "count": len(u), "user_ids": u} for e, u in reactions[m.id].items()],
            "attachments": [] if deleted else atts[m.id],
            "quote": quote_preview(quotes.get(m.quote_id), m.quote_id in quote_files) if m.quote_id and not deleted else None,
        })
    return out


def quote_preview(q, has_file=False):
    if q is None:
        return None
    return {"id": q.id, "author": user_brief(q.author), "parent_id": q.parent_id,
            "body": "" if q.is_deleted else q.body[:300], "deleted": q.is_deleted, "has_attachment": has_file}


def serialize_message(m):
    return serialize_messages([m])[0]


def last_message_brief(m, has_file=False):
    if m is None:
        return None
    return {"id": m.id, "author_id": m.author_id, "author_name": m.author.name if m.author else None,
            "kind": m.kind, "body": "" if m.is_deleted else m.body[:200], "deleted": m.is_deleted,
            "has_attachment": has_file, "created_at": m.created_at}


def serialize_conversation(c, me_member=None, unread=0, mention_count=0, dm_users=None,
                           last_message=None, read_states=None):
    data = {
        "id": c.id, "kind": c.kind, "name": c.name, "topic": c.topic, "is_private": c.is_private,
        "is_default": c.is_default, "is_archived": c.is_archived, "posting_restricted": c.posting_restricted,
        "last_message_at": c.last_message_at, "created_at": c.created_at,
        "unread": unread, "mention_count": mention_count,
    }
    if me_member:
        data.update({"my_role": me_member.role, "notify": me_member.notify, "is_starred": me_member.is_starred,
                     "last_read_message_id": me_member.last_read_message_id})
    if c.kind == Conversation.DM:
        data["dm_users"] = [{**user_brief(u), "last_seen_at": u.last_seen_at} for u in (dm_users or [])]
        data["read_states"] = read_states or {}
    data["last_message"] = last_message
    return data


# ── access ──────────────────────────────────────────────────────────────
def member_of(conversation, user):
    return ConversationMember.objects.filter(conversation=conversation, user=user).first()


def get_conversation_for(user, workspace, conversation_id, *, must_be_member=True):
    """The only way views fetch a conversation: scoped to the workspace and the caller."""
    conv = Conversation.objects.filter(workspace=workspace, id=conversation_id).first()
    if conv is None:
        raise_not_found()
    cm = member_of(conv, user)
    if cm is None and (must_be_member or conv.is_private or conv.kind == Conversation.DM):
        raise_not_found()  # private things are invisible, not forbidden
    return conv, cm


def raise_not_found():
    from rest_framework.exceptions import NotFound
    raise NotFound("Conversation not found")


def can_post(conv, cm, membership):
    if conv.is_archived:
        return False
    if membership.role == Membership.GUEST and conv.kind == Conversation.CHANNEL and conv.is_default:
        return False
    if conv.posting_restricted and cm.role != ConversationMember.ADMIN and not membership.is_manager:
        return False
    return True


# ── conversations ───────────────────────────────────────────────────────
def add_members(conv, users, role=ConversationMember.MEMBER):
    added = []
    for u in users:
        _, created = ConversationMember.objects.get_or_create(conversation=conv, user=u, defaults={"role": role})
        if created:
            added.append(u)
            realtime.resync_user(u.id)
    return added


def create_default_channels(workspace, owner):
    for name, topic in (("general", "Company-wide announcements and chat"), ("random", "Everything else")):
        conv = Conversation.objects.create(workspace=workspace, kind=Conversation.CHANNEL, name=name,
                                           topic=topic, is_default=True, created_by=owner)
        add_members(conv, [owner], ConversationMember.ADMIN)


def join_default_channels(workspace, user):
    for conv in workspace.conversations.filter(kind=Conversation.CHANNEL, is_default=True, is_archived=False):
        if add_members(conv, [user]):
            post_system(conv, f"{user.name} joined #{conv.name}")


def get_or_create_dm(workspace, users):
    ids = sorted({u.id for u in users})
    if not 2 <= len(ids) <= 9:
        raise ValidationError("A direct message needs 2 to 9 people.")
    key = ",".join(map(str, ids))
    with transaction.atomic():
        conv, created = Conversation.objects.get_or_create(workspace=workspace, kind=Conversation.DM, dm_key=key)
        if created:
            add_members(conv, users)
    return conv, created


# ── messages ────────────────────────────────────────────────────────────
def post_system(conv, text):
    msg = Message.objects.create(conversation=conv, kind=Message.SYSTEM, body=text)
    Conversation.objects.filter(pk=conv.pk).update(last_message_at=msg.created_at)
    realtime.emit_conversation(conv.id, "message.created", serialize_message(msg))
    return msg


@transaction.atomic
def post_message(conv, author, body, *, parent_id=None, client_id=None, attachment_ids=(), also_in_channel=False,
                 quote_id=None):
    if client_id:
        existing = Message.objects.filter(author=author, client_id=client_id).first()
        if existing:
            return existing, False  # retry of a send that already went through

    body = (body or "").strip()
    attachment_ids = list(attachment_ids or [])[:10]
    if not body and not attachment_ids:
        raise ValidationError("Message is empty.")

    parent = None
    if parent_id is not None:
        parent = Message.objects.select_for_update().filter(id=parent_id, conversation=conv).first()
        if parent is None or parent.parent_id is not None or parent.is_deleted or parent.kind != Message.USER:
            raise ValidationError("You can only reply to an existing top-level message.")

    quote = None
    if quote_id is not None:
        quote = Message.objects.filter(id=quote_id, conversation=conv, kind=Message.USER, deleted_at__isnull=True).first()
        if quote is None:
            raise ValidationError("The message you're replying to is gone.")

    msg = Message.objects.create(
        conversation=conv, author=author, body=body, parent=parent, client_id=client_id, quote=quote,
        also_in_channel=bool(parent and also_in_channel),
        mentions_everyone=bool(EVERYONE_RE.search(body)) and conv.kind == Conversation.CHANNEL,
    )

    if attachment_ids:
        atts = Attachment.objects.filter(id__in=attachment_ids, uploader=author, workspace=conv.workspace,
                                         message__isnull=True)
        if atts.count() != len(set(attachment_ids)):
            raise ValidationError("One of the attachments is invalid or already used.")
        atts.update(message=msg)

    # Mentions only count for people who can actually see the conversation.
    mentioned_ids = {int(x) for x in MENTION_RE.findall(body)} - {author.id}
    member_ids = set(ConversationMember.objects.filter(conversation=conv, user_id__in=mentioned_ids)
                     .values_list("user_id", flat=True))
    Mention.objects.bulk_create([Mention(message=msg, user_id=uid) for uid in member_ids])

    now = msg.created_at
    if parent:
        Message.objects.filter(pk=parent.pk).update(reply_count=F("reply_count") + 1, last_reply_at=now)
        followers = {author.id, *member_ids} | ({parent.author_id} if parent.author_id else set())
        for uid in followers:
            ThreadSubscription.objects.get_or_create(root=parent, user_id=uid)
        ThreadSubscription.objects.filter(root=parent, user=author).update(last_read_reply_id=msg.id)
    if not parent or msg.also_in_channel:
        Conversation.objects.filter(pk=conv.pk).update(last_message_at=now)
        ConversationMember.objects.filter(conversation=conv, user=author).update(last_read_message_id=msg.id)

    payload = serialize_message(msg)
    realtime.emit_conversation(conv.id, "message.created", payload)
    if parent:
        parent.refresh_from_db()
        realtime.emit_conversation(conv.id, "thread.updated", {
            "root_id": parent.id, "conversation_id": conv.id,
            "reply_count": parent.reply_count, "last_reply_at": parent.last_reply_at,
        })
    for uid in member_ids:
        realtime.emit_user(uid, "mention", {"message": payload, "workspace_id": conv.workspace_id})
    return msg, True


def edit_message(msg, user, body):
    if msg.author_id != user.id or msg.kind != Message.USER or msg.is_deleted:
        raise PermissionDenied("You can only edit your own messages.")
    body = (body or "").strip()
    if not body:
        raise ValidationError("Message is empty.")
    msg.body, msg.edited_at = body, timezone.now()
    msg.save(update_fields=["body", "edited_at"])
    # Re-sync mentions with the new text.
    new_ids = {int(x) for x in MENTION_RE.findall(body)} - {user.id}
    valid = set(ConversationMember.objects.filter(conversation=msg.conversation, user_id__in=new_ids)
                .values_list("user_id", flat=True))
    msg.mentions.exclude(user_id__in=valid).delete()
    for uid in valid:
        Mention.objects.get_or_create(message=msg, user_id=uid)
    realtime.emit_conversation(msg.conversation_id, "message.updated", serialize_message(msg))
    return msg


def delete_message(msg, user, membership):
    if msg.author_id != user.id and not membership.is_manager:
        raise PermissionDenied("You can only delete your own messages.")
    msg.deleted_at = timezone.now()
    msg.save(update_fields=["deleted_at"])
    msg.attachments.all().delete()
    msg.mentions.all().delete()
    realtime.emit_conversation(msg.conversation_id, "message.updated", serialize_message(msg))


def toggle_reaction(msg, user, emoji):
    emoji = (emoji or "").strip()
    if not emoji or len(emoji) > 32 or msg.is_deleted:
        raise ValidationError("Invalid reaction.")
    deleted, _ = Reaction.objects.filter(message=msg, user=user, emoji=emoji).delete()
    if not deleted:
        if Reaction.objects.filter(message=msg).values("emoji").distinct().count() >= 20:
            raise ValidationError("Too many different reactions on this message.")
        Reaction.objects.create(message=msg, user=user, emoji=emoji)
    data = serialize_message(msg)
    realtime.emit_conversation(msg.conversation_id, "message.updated", data)
    return data
