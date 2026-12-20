"""Magic link, sign-in alerts, device manager, 'sign in with your phone', passkeys."""
import base64
import hashlib
import json
import os
import re
import struct
from datetime import timedelta

import cbor2
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import AuthToken, DeviceLink, LoginCode, Passkey, User

pytestmark = pytest.mark.django_db
CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def authed(token):
    api = APIClient()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    return api


def request_link(email="sam@x.test"):
    APIClient().post("/api/auth/request-code/", {"email": email}, format="json")
    body = mail.outbox[-1].body
    return re.search(r"login\?link=([\w-]+)", body).group(1), re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)


# ── magic link ──────────────────────────────────────────────────────────
def test_email_link_signs_in_once_and_burns_the_code():
    link, code = request_link()
    api = APIClient()
    r = api.post("/api/auth/verify-link/", {"token": link}, format="json")
    assert r.status_code == 200 and r.json()["user"]["email"] == "sam@x.test"
    assert AuthToken.objects.get(user__email="sam@x.test").method == "link"
    assert api.post("/api/auth/verify-link/", {"token": link}, format="json").status_code == 400
    assert api.post("/api/auth/verify-code/", {"email": "sam@x.test", "code": code}, format="json").status_code == 400


def test_using_the_code_burns_the_link():
    link, code = request_link()
    api = APIClient()
    assert api.post("/api/auth/verify-code/", {"email": "sam@x.test", "code": code}, format="json").status_code == 200
    assert api.post("/api/auth/verify-link/", {"token": link}, format="json").status_code == 400


def test_link_expires_and_is_stored_hashed(settings):
    link, _ = request_link()
    assert not LoginCode.objects.filter(link_hash=link).exists()
    LoginCode.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    assert APIClient().post("/api/auth/verify-link/", {"token": link}, format="json").status_code == 400


def test_link_cannot_be_redeemed_with_get_or_guessed():
    link, _ = request_link()
    api = APIClient()
    assert api.get(f"/api/auth/verify-link/?token={link}").status_code == 405  # mail scanners can't spend it
    assert api.post("/api/auth/verify-link/", {"token": "not-a-real-token"}, format="json").status_code == 400
    assert api.post("/api/auth/verify-link/", {"token": ""}, format="json").status_code == 400


def test_link_respects_self_hosted_invite_only(settings):
    link, _ = request_link("newbie@x.test")
    settings.DEPLOY_MODE = "self_hosted"
    assert APIClient().post("/api/auth/verify-link/", {"token": link}, format="json").status_code == 400


# ── new-device alert ────────────────────────────────────────────────────
def test_first_sign_in_is_quiet_but_second_device_gets_an_alert():
    link, _ = request_link()
    assert len(mail.outbox) == 1
    APIClient().post("/api/auth/verify-link/", {"token": link}, format="json", HTTP_USER_AGENT=CHROME_WIN)
    assert len(mail.outbox) == 1                       # first ever sign-in: nothing extra
    link2, _ = request_link()
    APIClient().post("/api/auth/verify-link/", {"token": link2}, format="json", HTTP_USER_AGENT=CHROME_WIN)
    alert = mail.outbox[-1]
    assert alert.to == ["sam@x.test"] and "Chrome on Windows" in alert.subject
    assert "an email link" in alert.body


def test_alerts_can_be_switched_off(make_person):
    p = make_person("p@x.test")
    assert p.api.patch("/api/me/", {"login_alerts": False}, format="json").json()["login_alerts"] is False
    request_link("p@x.test")
    before = len(mail.outbox)
    code = re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)
    APIClient().post("/api/auth/verify-code/", {"email": "p@x.test", "code": code}, format="json")
    assert len(mail.outbox) == before


def test_an_email_outage_never_blocks_sign_in(make_person, monkeypatch):
    make_person("p@x.test")
    link, _ = request_link("p@x.test")
    monkeypatch.setattr("apps.accounts.signin.send_mail", lambda *a, **k: (_ for _ in ()).throw(OSError("smtp down")))
    assert APIClient().post("/api/auth/verify-link/", {"token": link}, format="json").status_code == 200


# ── device manager ──────────────────────────────────────────────────────
def test_sessions_describe_devices_and_can_be_revoked_one_by_one(make_person):
    p, other = make_person("p@x.test"), make_person("q@x.test")
    tok = AuthToken.issue(p.user, "web", method="passkey", ip="203.0.113.7", user_agent=CHROME_WIN)
    rows = {r["method"]: r for r in p.api.get("/api/auth/sessions/").json()}
    assert rows["passkey"]["label"] == "Chrome on Windows" and rows["passkey"]["ip"] == "203.0.113.7"
    row_id = rows["passkey"]["id"]
    foreign = AuthToken.objects.get(user=other.user).id
    assert p.api.delete(f"/api/auth/sessions/{foreign}/").status_code == 404      # not yours
    assert p.api.delete(f"/api/auth/sessions/{row_id}/").status_code == 204
    assert authed(tok).get("/api/me/").status_code == 401
    assert other.api.get("/api/me/").status_code == 200


def test_forged_forwarded_for_cannot_dodge_the_ip_limit():
    # nginx appends the real address last; the client controls only what comes before it.
    codes = [APIClient().post("/api/auth/request-code/", {"email": f"u{i}@x.test"}, format="json",
                              HTTP_X_FORWARDED_FOR=f"10.9.8.{i}, 198.51.100.4").status_code for i in range(22)]
    assert codes[:20] == [202] * 20 and 429 in codes[20:]


# ── sign in with your phone ─────────────────────────────────────────────
def start_link():
    r = APIClient().post("/api/auth/link/start/", {"device": "desktop"}, format="json", HTTP_USER_AGENT=CHROME_WIN)
    assert r.status_code == 200, r.content
    return r.json()


def poll(link):
    return APIClient().post("/api/auth/link/poll/", {"id": link["id"], "secret": link["secret"]}, format="json")


def test_phone_approves_and_only_the_waiting_screen_gets_the_session(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    assert re.fullmatch(r"[A-Z2-9]{4}-[A-Z2-9]{4}", link["code"])
    assert link["approve_url"].endswith(f"/link/{link['id']}")
    assert poll(link).json() == {"status": "pending"}

    info = phone.api.get(f"/api/auth/link/{link['id']}/").json()
    assert info["code"] == link["code"] and info["label"] == "Desktop app on Windows"
    assert phone.api.post(f"/api/auth/link/{link['id']}/", {"approve": True}, format="json").status_code == 200

    # Someone who only knows the QR code's id, not the secret, gets nothing.
    thief = APIClient().post("/api/auth/link/poll/", {"id": link["id"], "secret": "guess"}, format="json")
    assert thief.json() == {"status": "expired"} and "token" not in thief.json()

    got = poll(link).json()
    assert got["status"] == "approved" and got["user"]["email"] == "me@x.test"
    assert authed(got["token"]).get("/api/me/").json()["email"] == "me@x.test"
    assert AuthToken.objects.get(key_hash=hashlib.sha256(got["token"].encode()).hexdigest()).method == "device"
    assert poll(link).json() == {"status": "expired"}          # the session can be collected once
    assert "a QR code approved on another device" in mail.outbox[-1].body   # and the owner is told


def test_phone_can_decline(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    phone.api.post(f"/api/auth/link/{link['id']}/", {"approve": False}, format="json")
    assert poll(link).json() == {"status": "denied"}
    r = phone.api.post(f"/api/auth/link/{link['id']}/", {"approve": True}, format="json")
    assert r.status_code == 404   # a declined request can't be revived


def test_requests_expire_and_need_a_signed_in_approver(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    assert APIClient().get(f"/api/auth/link/{link['id']}/").status_code == 401
    assert APIClient().post(f"/api/auth/link/{link['id']}/", {"approve": True}, format="json").status_code == 401
    DeviceLink.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    assert poll(link).json() == {"status": "expired"}
    assert phone.api.get(f"/api/auth/link/{link['id']}/").status_code == 404


def test_manual_code_entry_for_devices_without_a_camera(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    typed = link["code"].lower().replace("-", " ")
    r = phone.api.post("/api/auth/link/lookup/", {"code": typed}, format="json")
    assert r.status_code == 200 and r.json() == {"id": link["id"]}
    assert phone.api.post("/api/auth/link/lookup/", {"code": "ZZZZ-ZZZZ"}, format="json").status_code == 404


def test_approving_twice_is_refused(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    url = f"/api/auth/link/{link['id']}/"
    assert phone.api.post(url, {"approve": True}, format="json").status_code == 200
    assert phone.api.post(url, {"approve": True}, format="json").status_code == 409


def test_disabled_account_cannot_collect_a_session(make_person):
    phone = make_person("me@x.test")
    link = start_link()
    phone.api.post(f"/api/auth/link/{link['id']}/", {"approve": True}, format="json")
    User.objects.update(is_active=False)
    assert poll(link).status_code in {401, 403}


# ── passkeys ────────────────────────────────────────────────────────────
class SoftKey:
    """A software authenticator: just enough of a real one to exercise our verification."""

    def __init__(self, rp_id="localhost", origin="http://localhost:5173"):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.cred_id, self.rp_id, self.origin, self.count = os.urandom(16), rp_id, origin, 0

    def _rp_hash(self):
        return hashlib.sha256(self.rp_id.encode()).digest()

    def create(self, options):
        client = json.dumps({"type": "webauthn.create", "challenge": options["challenge"], "origin": self.origin}).encode()
        n = self.key.public_key().public_numbers()
        cose = cbor2.dumps({1: 2, 3: -7, -1: 1, -2: n.x.to_bytes(32, "big"), -3: n.y.to_bytes(32, "big")})
        auth = (self._rp_hash() + bytes([0x45]) + struct.pack(">I", self.count) + bytes(16)
                + struct.pack(">H", len(self.cred_id)) + self.cred_id + cose)
        att = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth})
        return {"id": b64(self.cred_id), "rawId": b64(self.cred_id), "type": "public-key",
                "clientExtensionResults": {},
                "response": {"clientDataJSON": b64(client), "attestationObject": b64(att), "transports": ["internal"]}}

    def get(self, options, user_handle=b"1", count=None, flags=0x05):
        self.count = self.count + 1 if count is None else count
        client = json.dumps({"type": "webauthn.get", "challenge": options["challenge"], "origin": self.origin}).encode()
        auth = self._rp_hash() + bytes([flags]) + struct.pack(">I", self.count)
        sig = self.key.sign(auth + hashlib.sha256(client).digest(), ec.ECDSA(hashes.SHA256()))
        return {"id": b64(self.cred_id), "rawId": b64(self.cred_id), "type": "public-key", "clientExtensionResults": {},
                "response": {"clientDataJSON": b64(client), "authenticatorData": b64(auth),
                             "signature": b64(sig), "userHandle": b64(user_handle)}}


def add_passkey(person, key, name="Work laptop"):
    opts = person.api.post("/api/auth/passkeys/register/options/").json()
    assert opts["authenticatorSelection"]["residentKey"] == "required"
    assert opts["authenticatorSelection"]["userVerification"] == "required"
    return person.api.post("/api/auth/passkeys/register/verify/", {"credential": key.create(opts), "name": name}, format="json")


def passkey_login(key, **kw):
    api = APIClient()
    got = api.post("/api/auth/passkeys/login/options/").json()
    cred = key.get(got["options"], **kw)
    return api.post("/api/auth/passkeys/login/verify/",
                    {"challenge_id": got["challenge_id"], "credential": cred, "device": "web"}, format="json"), got, cred


def test_passkey_register_then_sign_in_without_typing_an_email(make_person):
    p, key = make_person("pk@x.test"), SoftKey()
    r = add_passkey(p, key)
    assert r.status_code == 201 and r.json()["name"] == "Work laptop"
    assert p.api.get("/api/auth/passkeys/").json()[0]["name"] == "Work laptop"

    r, _, _ = passkey_login(key)
    assert r.status_code == 200 and r.json()["user"]["email"] == "pk@x.test"
    assert AuthToken.objects.filter(user=p.user, method="passkey").exists()
    assert Passkey.objects.get().last_used_at is not None


def test_passkey_challenge_is_single_use(make_person):
    p, key = make_person("pk@x.test"), SoftKey()
    add_passkey(p, key)
    r, got, cred = passkey_login(key)
    assert r.status_code == 200
    replay = APIClient().post("/api/auth/passkeys/login/verify/",
                              {"challenge_id": got["challenge_id"], "credential": cred}, format="json")
    assert replay.status_code == 400


def test_passkey_from_the_wrong_site_or_without_user_verification_is_refused(make_person):
    p, key = make_person("pk@x.test"), SoftKey()
    add_passkey(p, key)
    key.origin = "https://evil.example"
    assert passkey_login(key)[0].status_code == 400            # phishing site: signature is bound to the origin
    key.origin = "http://localhost:5173"
    assert passkey_login(key, flags=0x01)[0].status_code == 400   # user presence only, no fingerprint/PIN
    assert passkey_login(key)[0].status_code == 200


def test_cloned_authenticator_is_detected_by_the_sign_count(make_person):
    p, key = make_person("pk@x.test"), SoftKey()
    add_passkey(p, key)
    assert passkey_login(key, count=10)[0].status_code == 200
    assert passkey_login(key, count=5)[0].status_code == 400   # counter went backwards


def test_unknown_passkey_and_other_users_passkeys(make_person):
    a, b = make_person("a@x.test"), make_person("b@x.test")
    assert passkey_login(SoftKey())[0].status_code == 400      # never registered
    key = SoftKey()
    add_passkey(a, key)
    pk_id = Passkey.objects.get().id
    assert b.api.delete(f"/api/auth/passkeys/{pk_id}/").status_code == 404
    assert b.api.get("/api/auth/passkeys/").json() == []
    assert a.api.delete(f"/api/auth/passkeys/{pk_id}/").status_code == 204
    assert passkey_login(key)[0].status_code == 400            # removed means removed


def test_registering_needs_a_session_and_a_fresh_challenge(make_person):
    assert APIClient().post("/api/auth/passkeys/register/options/").status_code == 401
    p, key = make_person("pk@x.test"), SoftKey()
    opts = p.api.post("/api/auth/passkeys/register/options/").json()
    cred = key.create(opts)
    assert p.api.post("/api/auth/passkeys/register/verify/", {"credential": cred}, format="json").status_code == 201
    # same challenge again: already used
    assert p.api.post("/api/auth/passkeys/register/verify/", {"credential": cred}, format="json").status_code == 400


def test_disabled_users_cannot_use_a_passkey(make_person):
    p, key = make_person("pk@x.test"), SoftKey()
    add_passkey(p, key)
    p.user.is_active = False
    p.user.save()
    assert passkey_login(key)[0].status_code == 400
