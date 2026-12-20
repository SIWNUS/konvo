import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.accounts.models import AuthToken, User
from apps.chat import services
from apps.chat.models import Conversation
from apps.workspaces.models import Membership, Workspace


@pytest.fixture(autouse=True)
def _clean_cache():
    cache.clear()
    yield
    cache.clear()


class Person:
    """A signed-in user with an API client."""

    def __init__(self, email):
        self.user = User.objects.create_user(email, display_name=email.split("@")[0].title())
        self.token = AuthToken.issue(self.user, "test")
        self.api = APIClient()
        self.api.credentials(HTTP_AUTHORIZATION=f"Bearer {self.token}")

    @property
    def id(self):
        return self.user.id


@pytest.fixture
def make_person(db):
    def _make(email):
        return Person(email)
    return _make


def join(ws, person, role=Membership.MEMBER):
    Membership.objects.create(workspace=ws, user=person.user, role=role)
    services.join_default_channels(ws, person.user)


@pytest.fixture
def acme(db, make_person):
    """Workspace 'acme' with an owner (alice), a member (bob) and a guest (gina)."""
    alice = make_person("alice@acme.test")
    res = alice.api.post("/api/workspaces/", {"name": "Acme"}, format="json")
    assert res.status_code == 201, res.content
    ws = Workspace.objects.get(slug=res.json()["slug"])
    bob = make_person("bob@acme.test")
    join(ws, bob)
    gina = make_person("gina@acme.test")
    join(ws, gina, Membership.GUEST)
    general = ws.conversations.get(kind=Conversation.CHANNEL, name="general")
    return type("Acme", (), {"ws": ws, "alice": alice, "bob": bob, "gina": gina, "general": general,
                             "base": f"/api/w/{ws.slug}"})


@pytest.fixture
def globex(db, make_person):
    """A second, unrelated tenant."""
    eve = make_person("eve@globex.test")
    res = eve.api.post("/api/workspaces/", {"name": "Globex"}, format="json")
    ws = Workspace.objects.get(slug=res.json()["slug"])
    return type("Globex", (), {"ws": ws, "eve": eve, "base": f"/api/w/{ws.slug}"})
