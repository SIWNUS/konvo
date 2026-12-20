import pytest
from django.db import connection

from apps.ai import providers

pytestmark = [pytest.mark.django_db, pytest.mark.skipif(connection.vendor == "postgresql", reason="SQLite behaviour")]


def test_sqlite_has_no_semantic_search_but_everything_else_works(acme, monkeypatch):
    class Fake(providers.Provider):
        can_embed = True

        def __init__(self):
            super().__init__("gemini", "x")

    monkeypatch.setattr("apps.ai.providers.platform_provider", lambda: Fake())
    assert providers.get_embedder(acme.ws) is None
    assert acme.alice.api.get(f"{acme.base}/ai/status/").json()["semantic"] is False
