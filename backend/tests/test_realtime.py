import pytest
from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator

from config.asgi import application

pytestmark = pytest.mark.django_db(transaction=True)


async def connect(person, origin=None):
    r = await sync_to_async(person.api.post)("/api/auth/ws-ticket/")
    headers = [(b"origin", origin.encode())] if origin else []
    comm = WebsocketCommunicator(application, f"/ws/?ticket={r.json()['ticket']}", headers=headers)
    ok, _ = await comm.connect()
    assert ok
    assert (await comm.receive_json_from())["event"] == "ready"
    while not await comm.receive_nothing(timeout=0.1):  # drop our own presence echo
        await comm.receive_json_from()
    return comm, r.json()["ticket"]


async def next_event(comm, name, timeout=2):
    while True:
        msg = await comm.receive_json_from(timeout=timeout)
        if msg["event"] == name:
            return msg["data"]


async def test_socket_without_ticket_is_refused():
    comm = WebsocketCommunicator(application, "/ws/")
    ok, code = await comm.connect()
    assert not ok and code == 4401


async def test_ticket_works_once(acme):
    comm, ticket = await connect(acme.bob)
    again = WebsocketCommunicator(application, f"/ws/?ticket={ticket}")
    ok, _ = await again.connect()
    assert not ok
    await comm.disconnect()


async def test_foreign_origin_is_refused(acme):
    r = await sync_to_async(acme.bob.api.post)("/api/auth/ws-ticket/")
    comm = WebsocketCommunicator(application, f"/ws/?ticket={r.json()['ticket']}",
                                 headers=[(b"origin", b"https://evil.example")])
    ok, code = await comm.connect()
    assert not ok and code == 4403


async def test_members_get_messages_live_and_outsiders_do_not(acme, globex):
    bob, _ = await connect(acme.bob, origin="http://localhost:5173")
    eve, _ = await connect(globex.eve)
    await sync_to_async(acme.alice.api.post)(
        f"{acme.base}/conversations/{acme.general.id}/messages/", {"body": "live!"}, format="json")
    data = await next_event(bob, "message.created")
    assert data["body"] == "live!"
    assert await eve.receive_nothing(timeout=0.3)
    await bob.disconnect()
    await eve.disconnect()


async def test_removed_member_stops_receiving(acme):
    r = await sync_to_async(acme.alice.api.post)(f"{acme.base}/conversations/",
                                                 {"name": "proj", "member_ids": [acme.bob.id]}, format="json")
    cid = r.json()["id"]
    bob, _ = await connect(acme.bob)
    await sync_to_async(acme.alice.api.delete)(f"{acme.base}/conversations/{cid}/members/{acme.bob.id}/")
    await next_event(bob, "resync")
    await sync_to_async(acme.alice.api.post)(f"{acme.base}/conversations/{cid}/messages/", {"body": "after"},
                                             format="json")
    seen = []
    while not await bob.receive_nothing(timeout=0.3):
        seen.append(await bob.receive_json_from())
    # He may see the "removed Bob" notice that raced the removal, but nothing posted after it.
    assert not [e for e in seen if e["event"] == "message.created" and e["data"]["body"] == "after"]
    await bob.disconnect()


async def test_typing_only_in_own_conversations(acme, globex):
    bob, _ = await connect(acme.bob)
    eve, _ = await connect(globex.eve)
    await eve.send_json_to({"type": "typing", "conversation_id": acme.general.id})
    assert await bob.receive_nothing(timeout=0.3)
    alice, _ = await connect(acme.alice)
    await alice.send_json_to({"type": "typing", "conversation_id": acme.general.id})
    data = await next_event(bob, "typing")
    assert data["user_id"] == acme.alice.id
    for c in (alice, bob, eve):
        await c.disconnect()


async def test_presence(acme):
    bob, _ = await connect(acme.bob)
    r = await sync_to_async(acme.alice.api.get)(f"{acme.base}/presence/")
    assert acme.bob.id in r.json()["online"]
    await bob.disconnect()
    r = await sync_to_async(acme.alice.api.get)(f"{acme.base}/presence/")
    assert acme.bob.id not in r.json()["online"]
