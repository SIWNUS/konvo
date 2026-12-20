"""The bugs the old app had: reading groups you aren't in, files without login,
and reaching across organisations. Each is pinned down by a test here."""
import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from apps.chat.models import Conversation

pytestmark = pytest.mark.django_db


def test_other_tenant_cannot_see_workspace_at_all(acme, globex):
    eve = globex.eve.api
    assert eve.get(f"{acme.base}/").status_code == 404
    assert eve.get(f"{acme.base}/conversations/").status_code == 404
    assert eve.get(f"{acme.base}/conversations/{acme.general.id}/messages/").status_code == 404
    assert eve.get(f"{acme.base}/members/").status_code == 404


def test_cannot_use_own_workspace_url_to_reach_another_tenants_ids(acme, globex):
    """IDs from tenant A requested under tenant B's slug must not resolve."""
    msg = acme.alice.api.post(f"{acme.base}/conversations/{acme.general.id}/messages/",
                              {"body": "secret plans"}, format="json").json()
    eve = globex.eve.api
    assert eve.get(f"{globex.base}/conversations/{acme.general.id}/messages/").status_code == 404
    assert eve.get(f"{globex.base}/messages/{msg['id']}/thread/").status_code == 404
    assert eve.post(f"{globex.base}/messages/{msg['id']}/reactions/", {"emoji": "👍"}, format="json").status_code == 404
    assert eve.delete(f"{globex.base}/messages/{msg['id']}/").status_code == 404


def test_private_channel_is_invisible_to_non_members(acme):
    r = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "leadership", "is_private": True}, format="json")
    cid = r.json()["id"]
    acme.alice.api.post(f"{acme.base}/conversations/{cid}/messages/", {"body": "layoffs?"}, format="json")
    bob = acme.bob.api
    assert bob.get(f"{acme.base}/conversations/{cid}/").status_code == 404
    assert bob.get(f"{acme.base}/conversations/{cid}/messages/").status_code == 404
    assert bob.post(f"{acme.base}/conversations/{cid}/join/").status_code == 404
    assert "leadership" not in [c["name"] for c in bob.get(f"{acme.base}/channels/").json()]
    assert bob.get(f"{acme.base}/search/?q=layoffs").json() == []


def test_public_channel_must_be_joined_before_reading(acme):
    cid = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "design"}, format="json").json()["id"]
    bob = acme.bob.api
    assert bob.get(f"{acme.base}/conversations/{cid}/messages/").status_code == 404
    assert bob.post(f"{acme.base}/conversations/{cid}/join/").status_code == 200
    assert bob.get(f"{acme.base}/conversations/{cid}/messages/").status_code == 200


def test_cannot_pull_outsiders_into_channels_or_dms(acme, globex):
    eve_id = globex.eve.id
    cid = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "x"}, format="json").json()["id"]
    assert acme.alice.api.post(f"{acme.base}/conversations/{cid}/members/", {"user_ids": [eve_id]},
                               format="json").status_code == 400
    assert acme.alice.api.post(f"{acme.base}/dms/", {"user_ids": [eve_id]}, format="json").status_code == 400


def test_dm_is_private_to_its_members(acme):
    dm = acme.alice.api.post(f"{acme.base}/dms/", {"user_ids": [acme.bob.id]}, format="json").json()
    acme.alice.api.post(f"{acme.base}/conversations/{dm['id']}/messages/", {"body": "hi bob"}, format="json")
    assert acme.gina.api.get(f"{acme.base}/conversations/{dm['id']}/messages/").status_code == 404
    assert len(acme.bob.api.get(f"{acme.base}/conversations/{dm['id']}/messages/").json()["messages"]) == 1
    # Asking for the same DM again returns the same conversation.
    again = acme.bob.api.post(f"{acme.base}/dms/", {"user_ids": [acme.alice.id]}, format="json").json()
    assert again["id"] == dm["id"]


def test_removed_workspace_member_loses_access(acme):
    assert acme.alice.api.patch(f"{acme.base}/members/{acme.bob.id}/", {"is_active": False},
                                format="json").status_code == 200
    assert acme.bob.api.get(f"{acme.base}/conversations/").status_code == 404


def test_role_rules(acme):
    # Members can't manage the workspace; guests can't create channels or upload.
    assert acme.bob.api.patch(f"{acme.base}/", {"name": "Hacked"}, format="json").status_code == 403
    assert acme.bob.api.post(f"{acme.base}/invitations/", {"emails": ["z@z.test"]}, format="json").status_code == 403
    assert acme.bob.api.get(f"{acme.base}/audit/").status_code == 403
    assert acme.gina.api.post(f"{acme.base}/conversations/", {"name": "guestroom"}, format="json").status_code == 403
    # Nobody can promote themselves or change an owner without being one.
    assert acme.bob.api.patch(f"{acme.base}/members/{acme.bob.id}/", {"role": "owner"}, format="json").status_code == 403


def test_announcement_channel_blocks_regular_posts(acme):
    cid = acme.alice.api.post(f"{acme.base}/conversations/", {"name": "news", "posting_restricted": True,
                                                              "member_ids": [acme.bob.id]}, format="json").json()["id"]
    assert acme.bob.api.post(f"{acme.base}/conversations/{cid}/messages/", {"body": "hi"},
                             format="json").status_code == 403
    assert acme.alice.api.post(f"{acme.base}/conversations/{cid}/messages/", {"body": "Launch day!"},
                               format="json").status_code == 201


# ── files ──
def _png():
    import io
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(buf, "PNG")
    return SimpleUploadedFile("pic.png", buf.getvalue(), content_type="image/png")


def test_files_need_membership(acme, globex):
    up = acme.alice.api.post(f"{acme.base}/files/", {"file": _png()}, format="multipart")
    assert up.status_code == 201
    fid = up.json()["id"]
    # Before it's posted, only the uploader can fetch it.
    assert acme.bob.api.get(f"{acme.base}/files/{fid}/").status_code == 404
    acme.alice.api.post(f"{acme.base}/conversations/{acme.general.id}/messages/",
                        {"body": "", "attachment_ids": [fid]}, format="json")
    assert acme.bob.api.get(f"{acme.base}/files/{fid}/").status_code == 200
    assert globex.eve.api.get(f"{acme.base}/files/{fid}/").status_code == 404
    from rest_framework.test import APIClient
    assert APIClient().get(f"{acme.base}/files/{fid}/").status_code == 401


def test_dangerous_and_fake_files_are_refused(acme):
    exe = SimpleUploadedFile("setup.exe", b"MZ...", content_type="application/octet-stream")
    assert acme.alice.api.post(f"{acme.base}/files/", {"file": exe}, format="multipart").status_code == 400
    svg = SimpleUploadedFile("x.svg", b"<svg onload=alert(1)>", content_type="image/svg+xml")
    assert acme.alice.api.post(f"{acme.base}/files/", {"file": svg}, format="multipart").status_code == 400
    fake = SimpleUploadedFile("x.png", b"<script>alert(1)</script>", content_type="image/png")
    assert acme.alice.api.post(f"{acme.base}/files/", {"file": fake}, format="multipart").status_code == 400


def test_someone_elses_upload_cannot_be_attached(acme):
    fid = acme.alice.api.post(f"{acme.base}/files/", {"file": _png()}, format="multipart").json()["id"]
    r = acme.bob.api.post(f"{acme.base}/conversations/{acme.general.id}/messages/",
                          {"body": "mine now", "attachment_ids": [fid]}, format="json")
    assert r.status_code == 400


def test_conversation_ids_are_scoped(acme, globex):
    other = Conversation.objects.filter(workspace=globex.ws).first()
    assert acme.alice.api.get(f"{acme.base}/conversations/{other.id}/messages/").status_code == 404
