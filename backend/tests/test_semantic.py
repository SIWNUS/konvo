"""
Semantic search on Postgres + pgvector. The embedding model is replaced by a small deterministic one
(words hash to dimensions, and a few concept groups share a dimension) so these tests check OUR code:
what gets indexed, what a user is allowed to retrieve, and how results are combined. They can't say
how good Gemini's embeddings are; `manage.py eval_retrieval` does that against a real key.
"""
import hashlib
import math
import re

import pytest
from django.conf import settings
from django.db import connection

from apps.ai import embeddings, providers, services
from apps.ai.models import MessageEmbedding
from apps.chat.models import ConversationMember, Message

pytestmark = [pytest.mark.django_db,
              pytest.mark.skipif(connection.vendor != "postgresql", reason="needs Postgres with pgvector")]

CONCEPTS = [
    {"price", "prices", "pricing", "cost", "₹499", "₹999", "seat", "billing", "pay", "plan"},
    {"deploy", "release", "ship", "launch", "friday", "rollout"},
    {"holiday", "vacation", "leave", "pto", "diwali"},
]


class FakeEmbedder:
    can_embed = True

    def __init__(self, embed_id="fake:v1:768", left=10**9, fail_queries=False):
        self.embed_id, self.left, self.fail_queries, self.calls = embed_id, left, fail_queries, []

    def embeds_left(self):
        return self.left

    def embed(self, texts, query=False):
        if query and self.fail_queries:
            raise providers.AIUnavailable("down")
        self.calls.append((list(texts), query))
        if not query:
            self.left -= len(texts)
        return [self._vec(t) for t in texts]

    @staticmethod
    def _vec(text):
        v = [0.0] * settings.AI_EMBED_DIM
        for w in re.findall(r"[\w₹]+", text.lower()):
            v[int(hashlib.sha1(w.encode()).hexdigest()[:8], 16) % 500] += 0.3
            for i, group in enumerate(CONCEPTS):
                if w in group:
                    v[600 + i] += 1.0
        n = math.sqrt(sum(x * x for x in v)) or 1
        return [x / n for x in v]


class FakeModel(providers.Provider):
    def __init__(self):
        super().__init__("fake", "fake")
        self.prompts = []

    def complete(self, system, prompt, max_tokens=700):
        self.prompts.append(prompt)
        return "Answer [#1]"


@pytest.fixture
def emb(monkeypatch):
    e = FakeEmbedder()
    for target in ("apps.ai.embeddings.get_embedder", "apps.ai.services.get_embedder", "apps.ai.views.get_embedder"):
        monkeypatch.setattr(target, lambda ws, e=e: e)
    return e


@pytest.fixture
def llm(monkeypatch):
    m = FakeModel()
    monkeypatch.setattr("apps.ai.providers.platform_provider", lambda: m)
    return m


def say(p, base, cid, body):
    r = p.api.post(f"{base}/conversations/{cid}/messages/", {"body": body}, format="json")
    assert r.status_code == 201, r.content
    return r.json()["id"]


def private_channel(p, base, name="board"):
    return p.api.post(f"{base}/conversations/", {"name": name, "is_private": True}, format="json").json()["id"]


def index(ws):
    return embeddings.embed_pending(ws)


def test_hnsw_index_exists():
    with connection.cursor() as c:
        c.execute("select indexdef from pg_indexes where indexname = 'ai_messageembedding_hnsw'")
        row = c.fetchone()
    assert row and "hnsw" in row[0] and "vector_cosine_ops" in row[0]


def test_worker_indexes_only_real_messages_worth_embedding(acme, emb):
    keep = say(acme.alice, acme.base, acme.general.id, "Pricing for the Pro plan is ₹499 per seat")
    say(acme.alice, acme.base, acme.general.id, "ok thanks")                       # too short to carry meaning
    gone = say(acme.alice, acme.base, acme.general.id, "This message will be deleted soon")
    acme.alice.api.delete(f"{acme.base}/messages/{gone}/")
    n, why = index(acme.ws)
    ids = set(MessageEmbedding.objects.values_list("message_id", flat=True))
    assert ids == {keep} and (n, why) == (1, "done")
    assert index(acme.ws) == (0, "done")                                            # nothing to redo


def test_finds_by_meaning_when_no_word_matches(acme, emb, llm):
    target = say(acme.alice, acme.base, acme.general.id, "Customers on the Pro plan will pay ₹499 per seat from March")
    say(acme.alice, acme.base, acme.general.id, "Lunch on Thursday is at the usual place near the office")
    say(acme.alice, acme.base, acme.general.id, "Please update your timesheets before the end of the month")
    index(acme.ws)
    q = "What did we decide about pricing?"
    assert services.keyword_ranked(acme.bob.user, acme.ws, q) == []                # keyword search alone finds nothing
    msgs, mode = services.retrieve(acme.bob.user, acme.ws, q)
    assert mode == "hybrid" and target in [m.id for m in msgs]
    out = services.ask(acme.bob.user, acme.ws, q)
    assert out["search"] == "hybrid" and "₹499" in llm.prompts[-1]


def test_private_channel_never_leaks_through_vectors(acme, emb, llm):
    board = private_channel(acme.alice, acme.base)
    secret = say(acme.alice, acme.base, board, "Board decision: pricing goes to ₹999 per seat")
    say(acme.alice, acme.base, acme.general.id, "Standup moved to ten tomorrow morning")
    index(acme.ws)
    q = "what is the pricing decision"
    assert secret in embeddings.semantic_ids(acme.alice.user, acme.ws, emb, q)      # the member can find it
    assert secret not in embeddings.semantic_ids(acme.bob.user, acme.ws, emb, q)    # a non-member cannot
    services.ask(acme.bob.user, acme.ws, q)
    assert all("₹999" not in p for p in llm.prompts)


def test_guest_only_retrieves_conversations_they_belong_to(acme, emb):
    board = private_channel(acme.alice, acme.base)
    secret = say(acme.alice, acme.base, board, "Pricing change to ₹999 per seat is confidential")
    index(acme.ws)
    assert secret not in embeddings.semantic_ids(acme.gina.user, acme.ws, emb, "pricing")


def test_other_tenants_are_invisible_both_ways(acme, globex, emb):
    mine = say(acme.alice, acme.base, acme.general.id, "Acme pricing is ₹499 per seat")
    theirs = say(globex.eve, globex.base, globex.ws.conversations.first().id, "Globex pricing is ₹999 per seat")
    index(acme.ws), index(globex.ws)
    got = embeddings.semantic_ids(acme.bob.user, acme.ws, emb, "pricing")
    assert mine in got and theirs not in got
    assert embeddings.semantic_ids(acme.bob.user, globex.ws, emb, "pricing") == []   # not a member of that workspace
    assert embeddings.semantic_ids(globex.eve.user, acme.ws, emb, "pricing") == []


def test_losing_membership_removes_access_immediately(acme, emb):
    board = private_channel(acme.alice, acme.base)
    ConversationMember.objects.create(conversation_id=board, user=acme.bob.user)
    secret = say(acme.alice, acme.base, board, "Pricing decision is ₹999 per seat for everyone")
    index(acme.ws)
    assert secret in embeddings.semantic_ids(acme.bob.user, acme.ws, emb, "pricing")
    ConversationMember.objects.filter(conversation_id=board, user=acme.bob.user).delete()
    assert secret not in embeddings.semantic_ids(acme.bob.user, acme.ws, emb, "pricing")   # no re-index needed


def test_edits_and_deletes_do_not_leave_old_text_searchable(acme, emb):
    mid = say(acme.alice, acme.base, acme.general.id, "We will ship the release on Friday afternoon")
    index(acme.ws)
    old_hash = MessageEmbedding.objects.get(message_id=mid).content_hash
    acme.alice.api.patch(f"{acme.base}/messages/{mid}/", {"body": "Holiday plans: the office is closed for Diwali"}, format="json")
    assert not MessageEmbedding.objects.filter(message_id=mid).exists()             # stale vector dropped at once
    assert mid not in embeddings.semantic_ids(acme.bob.user, acme.ws, emb, "release friday")
    index(acme.ws)
    assert MessageEmbedding.objects.get(message_id=mid).content_hash != old_hash
    assert mid in embeddings.semantic_ids(acme.bob.user, acme.ws, emb, "diwali holiday")
    acme.alice.api.delete(f"{acme.base}/messages/{mid}/")
    assert not MessageEmbedding.objects.filter(message_id=mid).exists()


def test_deleted_message_is_filtered_even_if_its_vector_survived(acme, emb):
    mid = say(acme.alice, acme.base, acme.general.id, "Pricing is ₹499 per seat, do not share")
    index(acme.ws)
    Message.objects.filter(pk=mid).update(deleted_at="2026-01-01T00:00:00Z")          # bypasses the signal on purpose
    assert MessageEmbedding.objects.filter(message_id=mid).exists()
    assert mid not in embeddings.semantic_ids(acme.alice.user, acme.ws, emb, "pricing")


def test_switching_embedding_model_reindexes_and_never_mixes_vectors(acme, monkeypatch):
    mid = say(acme.alice, acme.base, acme.general.id, "Pricing is ₹499 per seat on the Pro plan")
    old, new = FakeEmbedder("fake:v1:768"), FakeEmbedder("fake:v2:768")
    for target in ("apps.ai.embeddings.get_embedder", "apps.ai.services.get_embedder"):
        monkeypatch.setattr(target, lambda ws: old)
    index(acme.ws)
    for target in ("apps.ai.embeddings.get_embedder", "apps.ai.services.get_embedder"):
        monkeypatch.setattr(target, lambda ws: new)
    assert embeddings.semantic_ids(acme.alice.user, acme.ws, new, "pricing") == []   # v1 vectors are ignored by v2
    assert index(acme.ws) == (1, "done")
    assert list(MessageEmbedding.objects.values_list("model", flat=True)) == ["fake:v2:768"]
    assert embeddings.semantic_ids(acme.alice.user, acme.ws, new, "pricing") == [mid]


def test_indexing_stops_at_the_daily_embedding_limit(acme, monkeypatch):
    for i in range(5):
        say(acme.alice, acme.base, acme.general.id, f"Pricing note number {i} for the pro plan")
    e = FakeEmbedder(left=3)
    monkeypatch.setattr("apps.ai.embeddings.get_embedder", lambda ws: e)
    assert embeddings.embed_pending(acme.ws, batch=2) == (3, "limit")
    assert MessageEmbedding.objects.count() == 3


def test_ask_falls_back_to_keywords_if_the_embedding_service_fails(acme, monkeypatch, llm):
    say(acme.alice, acme.base, acme.general.id, "The release is on Friday this week")
    e = FakeEmbedder(fail_queries=True)
    for target in ("apps.ai.embeddings.get_embedder", "apps.ai.services.get_embedder"):
        monkeypatch.setattr(target, lambda ws: e)
    index(acme.ws)
    out = services.ask(acme.bob.user, acme.ws, "When is the release")
    assert out["search"] == "keyword" and "Friday" in llm.prompts[-1]


def test_rank_fusion_prefers_messages_both_methods_like():
    assert embeddings.fuse([1, 2, 3], [3, 4, 1]) [:2] == [1, 3] or embeddings.fuse([1, 2, 3], [3, 4, 1])[:2] == [3, 1]
    assert set(embeddings.fuse([1], [2])) == {1, 2}
    assert len(embeddings.fuse(list(range(100)), limit=25)) == 25


def test_status_reports_semantic_search_and_indexing_progress(acme, emb, llm):
    say(acme.alice, acme.base, acme.general.id, "Pricing is ₹499 per seat on the Pro plan")
    assert acme.bob.api.get(f"{acme.base}/ai/status/").json()["semantic"] is True
    index(acme.ws)
    cfg = acme.alice.api.get(f"{acme.base}/ai/config/").json()
    assert cfg["semantic"]["indexed"]["done"] == cfg["semantic"]["indexed"]["total"] >= 1
