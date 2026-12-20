import re

import pytest
from django.core import mail
from rest_framework.test import APIClient

from apps.accounts.models import AuthToken, LoginCode, User
from apps.workspaces.models import Invitation, Membership

pytestmark = pytest.mark.django_db


def _code_from_mail():
    return re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)


def test_email_code_login_creates_account_and_hashed_token():
    api = APIClient()
    r = api.post("/api/auth/request-code/", {"email": "New@Example.com"}, format="json")
    assert r.status_code == 202
    code = _code_from_mail()
    r = api.post("/api/auth/verify-code/", {"email": "new@example.com", "code": code}, format="json")
    assert r.status_code == 200
    token = r.json()["token"]
    assert User.objects.filter(email="new@example.com").exists()
    # Neither the code nor the token is stored in plain text.
    assert not LoginCode.objects.filter(code_hash=code).exists()
    assert not AuthToken.objects.filter(key_hash=token).exists()
    api.credentials(HTTP_AUTHORIZATION=f"Bearer {token}")
    assert api.get("/api/me/").json()["email"] == "new@example.com"


def test_code_is_single_use():
    api = APIClient()
    api.post("/api/auth/request-code/", {"email": "a@x.test"}, format="json")
    code = _code_from_mail()
    assert api.post("/api/auth/verify-code/", {"email": "a@x.test", "code": code}, format="json").status_code == 200
    assert api.post("/api/auth/verify-code/", {"email": "a@x.test", "code": code}, format="json").status_code == 400


def test_wrong_guesses_burn_the_code(settings):
    settings.LOGIN_CODE_MAX_ATTEMPTS = 3
    api = APIClient()
    api.post("/api/auth/request-code/", {"email": "a@x.test"}, format="json")
    code = _code_from_mail()
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(3):
        api.post("/api/auth/verify-code/", {"email": "a@x.test", "code": wrong}, format="json")
    # Even the right code no longer works after too many wrong guesses.
    assert api.post("/api/auth/verify-code/", {"email": "a@x.test", "code": code}, format="json").status_code == 400


def test_code_requests_are_rate_limited_per_email():
    api = APIClient()
    codes = [api.post("/api/auth/request-code/", {"email": "victim@x.test"}, format="json").status_code
             for _ in range(6)]
    assert codes[:5] == [202] * 5 and codes[5] == 429


def test_self_hosted_only_lets_invited_people_in(settings, make_person):
    settings.DEPLOY_MODE = "self_hosted"
    api = APIClient()
    r = api.post("/api/auth/request-code/", {"email": "stranger@x.test"}, format="json")
    assert r.status_code == 202          # same answer: no account enumeration
    assert len(mail.outbox) == 0         # ...but no code is sent

    owner = make_person("boss@x.test")
    from apps.workspaces.models import Workspace
    ws = Workspace.objects.create(name="Solo", created_by=owner.user)
    Membership.objects.create(workspace=ws, user=owner.user, role=Membership.OWNER)
    Invitation.create_for(ws, "newbie@x.test", Membership.MEMBER, owner.user)
    api.post("/api/auth/request-code/", {"email": "newbie@x.test"}, format="json")
    code = _code_from_mail()
    r = api.post("/api/auth/verify-code/", {"email": "newbie@x.test", "code": code}, format="json")
    assert r.status_code == 200
    assert Membership.objects.filter(workspace=ws, user__email="newbie@x.test").exists()


def test_logout_revokes_only_that_device(make_person):
    p = make_person("p@x.test")
    other = AuthToken.issue(p.user, "phone")
    assert p.api.post("/api/auth/logout/").status_code == 204
    assert p.api.get("/api/me/").status_code == 401
    api2 = APIClient()
    api2.credentials(HTTP_AUTHORIZATION=f"Bearer {other}")
    assert api2.get("/api/me/").status_code == 200


def test_disabled_users_tokens_stop_working(make_person):
    p = make_person("p@x.test")
    p.user.is_active = False
    p.user.save()
    assert p.api.get("/api/me/").status_code == 401


def test_requests_without_token_are_rejected():
    assert APIClient().get("/api/workspaces/").status_code == 401


def test_demo_code_only_for_seeded_demo_users_in_demo_mode(settings):
    User.objects.create_user("maya@demo.konvo.local")
    User.objects.create_user("real@company.test")
    api = APIClient()
    payload = {"email": "maya@demo.konvo.local", "code": "000000"}
    assert api.post("/api/auth/verify-code/", payload, format="json").status_code == 400   # demo mode off
    settings.DEMO_MODE = True
    assert api.post("/api/auth/verify-code/", payload, format="json").status_code == 200
    assert api.post("/api/auth/verify-code/", {"email": "real@company.test", "code": "000000"},
                    format="json").status_code == 400
