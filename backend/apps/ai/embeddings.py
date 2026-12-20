"""
Semantic search for Ask: embed messages in the background, then combine vector similarity with
keyword matching. The permission rule is applied inside the query itself, on conversations the
asking user belongs to, so a vector can never be retrieved for someone who couldn't read the message.
"""
import hashlib
import logging
import re

from django.db import connection, transaction
from django.db.models import FloatField, Func, Value
from django.db.models.functions import Length

from apps.chat.models import ConversationMember, Message, MENTION_RE

from .fields import EmbeddingField
from .models import MessageEmbedding
from .providers import AIUnavailable, get_embedder

log = logging.getLogger("konvo.ai")

MIN_CHARS = 12            # "ok", "thanks!" carry no meaning on their own; keyword search still finds them
RRF_K = 60                # reciprocal-rank fusion constant


class CosineDistance(Func):
    arity = 2
    function = ""
    template = "(%(expressions)s)"
    arg_joiner = " <=> "
    output_field = FloatField()


def _literal(vector):
    return Func(Value(EmbeddingField().get_prep_value(vector)), function="", template="%(expressions)s::vector")


def embedding_text(message, names):
    """What gets embedded: the message plus where and who, so 'the pricing decision' can match by channel too."""
    body = MENTION_RE.sub(lambda x: "@" + names.get(int(x.group(1)), "someone"), message.body)
    body = re.sub(r"<!(channel|here|everyone)>", r"@\1", body).strip()
    c = message.conversation
    where = f"#{c.name}" if c.kind == "channel" else "direct message"
    who = message.author.name if message.author else "Someone"
    return f"{where} · {who} · {message.created_at:%d %b %Y}\n{body}"[:6000]


def pending_messages(workspace, embed_id):
    return (Message.objects.filter(conversation__workspace=workspace, kind=Message.USER, deleted_at__isnull=True)
            .annotate(blen=Length("body")).filter(blen__gte=MIN_CHARS)
            .exclude(embedding__model=embed_id)          # none yet, or made by a different model
            .select_related("author", "conversation").order_by("-id"))


def embed_pending(workspace, batch=64, max_messages=None):
    """Embed what's missing for one workspace. Returns (embedded_count, reason_stopped)."""
    embedder = get_embedder(workspace)
    if embedder is None:
        return 0, "unavailable"
    from .services import _names
    done = 0
    while True:
        take = batch if max_messages is None else min(batch, max_messages - done)
        if take <= 0:
            return done, "capped"
        left = embedder.embeds_left()
        if left <= 0:
            return done, "limit"
        msgs = list(pending_messages(workspace, embedder.embed_id)[:min(take, left)])
        if not msgs:
            return done, "done"
        names = _names(msgs)
        texts = [embedding_text(m, names) for m in msgs]
        try:
            vectors = embedder.embed(texts)
        except AIUnavailable as e:
            log.warning("embedding stopped for %s: %s", workspace.slug, e)
            return done, "error"
        MessageEmbedding.objects.bulk_create([
            MessageEmbedding(message=m, workspace=workspace, conversation_id=m.conversation_id, model=embedder.embed_id,
                             vector=v, content_hash=hashlib.sha256(t.encode()).hexdigest())
            for m, t, v in zip(msgs, texts, vectors)
        ], update_conflicts=True, unique_fields=["message"],
            update_fields=["workspace", "conversation", "model", "vector", "content_hash"])
        done += len(msgs)


def coverage(workspace, embedder):
    """(embedded, eligible) so admins can see how far indexing has got."""
    total = (Message.objects.filter(conversation__workspace=workspace, kind=Message.USER, deleted_at__isnull=True)
             .annotate(blen=Length("body")).filter(blen__gte=MIN_CHARS).count())
    have = MessageEmbedding.objects.filter(workspace=workspace, model=embedder.embed_id,
                                           message__deleted_at__isnull=True).count()
    return have, total


def semantic_ids(user, workspace, embedder, question, k=40):
    """Message ids closest in meaning to the question, among conversations `user` belongs to."""
    qvec = embedder.embed([question], query=True)[0]
    mine = ConversationMember.objects.filter(user=user, conversation__workspace=workspace).values("conversation_id")
    with transaction.atomic():
        with connection.cursor() as cur:
            cur.execute("SET LOCAL hnsw.ef_search = 200")   # filtered HNSW searches need a wider net
        qs = (MessageEmbedding.objects
              .filter(workspace=workspace, model=embedder.embed_id, conversation_id__in=mine,
                      message__deleted_at__isnull=True, message__kind=Message.USER)
              .annotate(distance=CosineDistance("vector", _literal(qvec)))
              .order_by("distance").values_list("message_id", flat=True)[:k])
        return list(qs)


def fuse(*rankings, limit=25):
    """Reciprocal-rank fusion: a message ranked well by either method rises; ranked well by both rises most."""
    scores = {}
    for ranking in rankings:
        for rank, mid in enumerate(ranking):
            scores[mid] = scores.get(mid, 0.0) + 1.0 / (RRF_K + rank + 1)
    return [mid for mid, _ in sorted(scores.items(), key=lambda kv: kv[1], reverse=True)[:limit]]
