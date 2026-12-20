import uuid

import pytest

pytestmark = pytest.mark.django_db


def post(person, base, cid, body, **extra):
    return person.api.post(f"{base}/conversations/{cid}/messages/", {"body": body, **extra}, format="json")


def test_pagination_returns_newest_page_in_order(acme):
    for i in range(7):
        post(acme.alice, acme.base, acme.general.id, f"m{i}")
    r = acme.bob.api.get(f"{acme.base}/conversations/{acme.general.id}/messages/?limit=3").json()
    assert [m["body"] for m in r["messages"]] == ["m4", "m5", "m6"] and r["has_more"]
    older = acme.bob.api.get(
        f"{acme.base}/conversations/{acme.general.id}/messages/?limit=3&before={r['messages'][0]['id']}").json()
    assert [m["body"] for m in older["messages"]] == ["m1", "m2", "m3"]


def test_threads(acme):
    root = post(acme.alice, acme.base, acme.general.id, "Release on Friday?").json()
    post(acme.bob, acme.base, acme.general.id, "Yes", parent_id=root["id"])
    post(acme.alice, acme.base, acme.general.id, "Great, shipping", parent_id=root["id"], also_in_channel=True)

    t = acme.bob.api.get(f"{acme.base}/messages/{root['id']}/thread/").json()
    assert t["root"]["reply_count"] == 2
    assert [m["body"] for m in t["replies"]] == ["Yes", "Great, shipping"]
    # The channel shows the root and the reply that was also sent to the channel, not the plain reply.
    bodies = [m["body"] for m in acme.bob.api.get(f"{acme.base}/conversations/{acme.general.id}/messages/").json()["messages"]]
    assert "Yes" not in bodies and "Great, shipping" in bodies
    # Thread followers: root author and repliers.
    inbox = acme.alice.api.get(f"{acme.base}/threads/").json()
    assert inbox[0]["root"]["id"] == root["id"]


def test_reply_to_a_reply_is_rejected(acme):
    root = post(acme.alice, acme.base, acme.general.id, "root").json()
    reply = post(acme.bob, acme.base, acme.general.id, "reply", parent_id=root["id"]).json()
    assert post(acme.alice, acme.base, acme.general.id, "nested", parent_id=reply["id"]).status_code == 400


def test_mentions_only_reach_members_and_show_in_inbox(acme, globex):
    body = f"<@{acme.bob.id}> can you review? cc <@{globex.eve.id}>"
    msg = post(acme.alice, acme.base, acme.general.id, body).json()
    inbox = acme.bob.api.get(f"{acme.base}/mentions/").json()
    assert inbox[0]["message"]["id"] == msg["id"] and not inbox[0]["read"]
    assert globex.eve.api.get(f"{globex.base}/mentions/").json() == []

    conv = next(c for c in acme.bob.api.get(f"{acme.base}/conversations/").json() if c["id"] == acme.general.id)
    assert conv["mention_count"] == 1 and conv["unread"] >= 1
    acme.bob.api.post(f"{acme.base}/conversations/{acme.general.id}/read/", {"message_id": msg["id"]}, format="json")
    conv = next(c for c in acme.bob.api.get(f"{acme.base}/conversations/").json() if c["id"] == acme.general.id)
    assert conv["mention_count"] == 0 and conv["unread"] == 0


def test_mention_in_private_channel_ignores_non_members(acme):
    cid = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "secret", "is_private": True},
                              format="json").json()["id"]
    post(acme.alice, acme.base, cid, f"hey <@{acme.bob.id}>")
    assert acme.bob.api.get(f"{acme.base}/mentions/").json() == []


def test_same_client_id_is_sent_once(acme):
    cid = str(uuid.uuid4())
    a = post(acme.alice, acme.base, acme.general.id, "hello", client_id=cid)
    b = post(acme.alice, acme.base, acme.general.id, "hello", client_id=cid)
    assert a.status_code == 201 and b.status_code == 200 and a.json()["id"] == b.json()["id"]


def test_edit_and_delete_rules(acme):
    msg = post(acme.bob, acme.base, acme.general.id, f"typo <@{acme.alice.id}>").json()
    url = f"{acme.base}/messages/{msg['id']}/"
    assert acme.alice.api.patch(url, {"body": "not mine"}, format="json").status_code == 403
    r = acme.bob.api.patch(url, {"body": "fixed"}, format="json").json()
    assert r["body"] == "fixed" and r["edited_at"]
    assert acme.alice.api.get(f"{acme.base}/mentions/").json() == []   # mention removed by the edit
    assert acme.gina.api.delete(url).status_code == 403
    assert acme.alice.api.delete(url).status_code == 204                  # workspace owner can moderate
    deleted = acme.bob.api.get(f"{acme.base}/conversations/{acme.general.id}/messages/").json()["messages"][-1]
    assert deleted["deleted"] and deleted["body"] == ""


def test_reactions_toggle(acme):
    msg = post(acme.alice, acme.base, acme.general.id, "ship it").json()
    url = f"{acme.base}/messages/{msg['id']}/reactions/"
    r = acme.bob.api.post(url, {"emoji": "🚀"}, format="json").json()
    assert r["reactions"] == [{"emoji": "🚀", "count": 1, "user_ids": [acme.bob.id]}]
    assert acme.bob.api.post(url, {"emoji": "🚀"}, format="json").json()["reactions"] == []


def test_new_members_auto_join_default_channels(acme):
    names = {c["name"] for c in acme.bob.api.get(f"{acme.base}/conversations/").json()}
    assert {"general", "random"} <= names


def test_unread_counts_ignore_own_messages_and_thread_replies(acme):
    root = post(acme.alice, acme.base, acme.general.id, "one").json()
    post(acme.alice, acme.base, acme.general.id, "reply", parent_id=root["id"])
    convs = {c["id"]: c for c in acme.alice.api.get(f"{acme.base}/conversations/").json()}
    assert convs[acme.general.id]["unread"] == 0
    convs = {c["id"]: c for c in acme.bob.api.get(f"{acme.base}/conversations/").json()}
    assert convs[acme.general.id]["unread"] >= 1


def test_search_finds_only_my_conversations(acme):
    post(acme.alice, acme.base, acme.general.id, "quarterly roadmap")
    hits = acme.bob.api.get(f"{acme.base}/search/?q=roadmap").json()
    assert len(hits) == 1 and hits[0]["conversation"]["name"] == "general"


def test_opening_a_thread_clears_its_mentions(acme):
    root = post(acme.alice, acme.base, acme.general.id, "root").json()
    post(acme.alice, acme.base, acme.general.id, f"<@{acme.bob.id}> look", parent_id=root["id"])
    assert not acme.bob.api.get(f"{acme.base}/mentions/").json()[0]["read"]
    acme.bob.api.get(f"{acme.base}/messages/{root['id']}/thread/")
    assert acme.bob.api.get(f"{acme.base}/mentions/").json()[0]["read"]


def test_quote_reply(acme):
    q = post(acme.alice, acme.base, acme.general.id, "Who owns the invoice run?").json()
    r = post(acme.bob, acme.base, acme.general.id, "Me, starting Monday", quote_id=q["id"]).json()
    assert r["quote"]["id"] == q["id"] and r["quote"]["author"]["name"] == "Alice"
    other = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "ops"}, format="json").json()["id"]
    assert post(acme.alice, acme.base, other, "x", quote_id=q["id"]).status_code == 400   # other conversation


def test_chat_list_has_previews_and_dm_read_states(acme):
    dm = acme.alice.api.post(f"{acme.base}/dms/", {"user_ids": [acme.bob.id]}, format="json").json()
    m = post(acme.alice, acme.base, dm["id"], "Lunch at 1?").json()
    convs = {c["id"]: c for c in acme.alice.api.get(f"{acme.base}/conversations/").json()}
    assert convs[dm["id"]]["last_message"]["body"] == "Lunch at 1?"
    assert convs[dm["id"]]["read_states"] == {str(acme.bob.id): 0} or convs[dm["id"]]["read_states"] == {acme.bob.id: 0}
    acme.bob.api.post(f"{acme.base}/conversations/{dm['id']}/read/", {"message_id": m["id"]}, format="json")
    convs = {c["id"]: c for c in acme.alice.api.get(f"{acme.base}/conversations/").json()}
    assert list(convs[dm["id"]]["read_states"].values()) == [m["id"]]
