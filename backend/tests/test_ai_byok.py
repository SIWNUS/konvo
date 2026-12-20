"""Bring-your-own-key: encrypted at rest, admin-only, never echoed back, and the platform's demo account is capped."""
import json

import httpx
import pytest
from django.conf import settings

from apps.ai import crypto, providers
from apps.ai.models import AIUsage, WorkspaceAIConfig
from apps.workspaces.models import AuditLog

pytestmark = pytest.mark.django_db

KEY = "AIzaSyD-test-key-1234567890abcdef"


class FakeModel(providers.Provider):
    def __init__(self):
        super().__init__("fake", "fake")

    def complete(self, system, prompt, max_tokens=700):
        return "ok"


@pytest.fixture
def valid_key(monkeypatch):
    monkeypatch.setattr("apps.ai.views.validate_key", lambda kind, key, base="": None)


def put(p, base, **body):
    return p.api.put(f"{base}/ai/config/", body, format="json")


def test_key_is_encrypted_at_rest_and_never_returned(acme, valid_key):
    r = put(acme.alice, acme.base, provider="gemini", api_key=KEY)
    assert r.status_code == 200, r.content
    assert KEY not in json.dumps(r.json()) and r.json()["own_key"]["key_hint"] == KEY[-4:]
    cfg = WorkspaceAIConfig.objects.get(workspace=acme.ws)
    assert KEY not in cfg.key_encrypted and crypto.decrypt(cfg.key_encrypted) == KEY
    got = acme.alice.api.get(f"{acme.base}/ai/config/")
    assert KEY not in got.content.decode()
    assert KEY not in json.dumps(list(AuditLog.objects.values("action", "target", "details")), default=str)
    assert AuditLog.objects.filter(workspace=acme.ws, action="ai.key.set").exists()


def test_only_admins_can_see_or_change_the_key(acme, globex, valid_key):
    assert put(acme.bob, acme.base, provider="gemini", api_key=KEY).status_code == 403
    assert acme.bob.api.get(f"{acme.base}/ai/config/").status_code == 403
    assert put(globex.eve, acme.base, provider="gemini", api_key=KEY).status_code == 404   # other tenant can't even see it
    assert not WorkspaceAIConfig.objects.exists()


def test_a_rejected_key_is_not_saved(acme, monkeypatch):
    def reject(kind, key, base=""):
        raise ValueError("That key was rejected by the provider.")
    monkeypatch.setattr("apps.ai.views.validate_key", reject)
    r = put(acme.alice, acme.base, provider="gemini", api_key=KEY)
    assert r.status_code == 400 and "rejected" in str(r.json()["api_key"]).lower()
    assert not WorkspaceAIConfig.objects.exists()


def test_changing_provider_needs_a_new_key_but_limits_can_change_alone(acme, valid_key):
    put(acme.alice, acme.base, provider="gemini", api_key=KEY)
    assert put(acme.alice, acme.base, provider="openai").status_code == 400
    r = put(acme.alice, acme.base, daily_call_limit=10)
    assert r.status_code == 200 and r.json()["own_key"]["daily_call_limit"] == 10
    assert crypto.decrypt(WorkspaceAIConfig.objects.get().key_encrypted) == KEY


def test_removing_the_key_returns_to_the_shared_account(acme, valid_key, monkeypatch):
    monkeypatch.setattr("apps.ai.providers.platform_provider", lambda: FakeModel())
    put(acme.alice, acme.base, provider="gemini", api_key=KEY)
    assert acme.alice.api.get(f"{acme.base}/ai/status/").json()["source"] == "own"
    acme.alice.api.delete(f"{acme.base}/ai/config/")
    assert acme.alice.api.get(f"{acme.base}/ai/status/").json()["source"] == "platform"
    assert not WorkspaceAIConfig.objects.exists()


def test_shared_demo_account_has_a_daily_cap_and_own_key_lifts_it(acme, valid_key, monkeypatch, settings):
    settings.AI_PLATFORM_DAILY_CALLS = 3
    monkeypatch.setattr("apps.ai.providers.platform_provider", lambda: FakeModel())
    ask = lambda: acme.alice.api.post(f"{acme.base}/ai/rewrite/", {"text": "hello there", "mode": "polish"}, format="json")
    assert [ask().status_code for _ in range(3)] == [200, 200, 200]
    r = ask()
    assert r.status_code == 503 and "own API key" in r.json()["detail"]
    assert AIUsage.objects.get(workspace=acme.ws, source="platform").calls == 3
    # A workspace with its own key is not bound by the demo cap.
    monkeypatch.setattr("apps.ai.providers.build_provider", lambda kind, key, model="", base="": FakeModel())
    put(acme.alice, acme.base, provider="gemini", api_key=KEY, daily_call_limit=0)
    assert ask().status_code == 200
    assert AIUsage.objects.get(workspace=acme.ws, source="own").calls == 1


def test_own_key_daily_limit_protects_the_customers_bill(acme, valid_key, monkeypatch):
    monkeypatch.setattr("apps.ai.providers.build_provider", lambda kind, key, model="", base="": FakeModel())
    put(acme.alice, acme.base, provider="gemini", api_key=KEY, daily_call_limit=1)
    ask = lambda: acme.alice.api.post(f"{acme.base}/ai/rewrite/", {"text": "hello there", "mode": "polish"}, format="json")
    assert ask().status_code == 200
    r = ask()
    assert r.status_code == 503 and "daily AI limit" in r.json()["detail"]


def test_custom_base_url_is_ignored_on_saas_so_keys_cant_be_pointed_at_internal_hosts(acme, valid_key, settings):
    settings.DEPLOY_MODE = "saas"
    r = put(acme.alice, acme.base, provider="openai", api_key=KEY, base_url="http://169.254.169.254/latest")
    assert r.status_code == 200 and WorkspaceAIConfig.objects.get().base_url == ""
    acme.ws.refresh_from_db()
    assert providers.resolve(acme.ws).provider.base_url == "https://api.openai.com/v1"


def test_a_lost_encryption_key_falls_back_instead_of_crashing(acme, valid_key, monkeypatch):
    put(acme.alice, acme.base, provider="gemini", api_key=KEY)
    cfg = WorkspaceAIConfig.objects.get()
    cfg.key_encrypted = "not-a-valid-token"
    cfg.save()
    acme.ws.refresh_from_db()
    assert providers.resolve(acme.ws) is None      # no platform account either: AI simply reports unavailable


# ── Gemini wire format (checked against a recording stand-in, not the live API) ─────────────

class Recorder:
    def __init__(self, payload):
        self.calls, self.payload = [], payload

    def __call__(self, url, json=None, headers=None, timeout=None):
        self.calls.append((url, json, headers))
        return httpx.Response(200, json=self.payload)


def test_gemini_generate_request_shape(monkeypatch):
    rec = Recorder({"candidates": [{"content": {"parts": [{"text": "Hello "}, {"text": "world"}]}}]})
    monkeypatch.setattr("apps.ai.providers.httpx.post", rec)
    out = providers.GeminiProvider(KEY, "gemini-test").complete("be brief", "hi", 100)
    url, body, headers = rec.calls[0]
    assert out == "Hello world"
    assert url.endswith("/v1beta/models/gemini-test:generateContent") and KEY not in url
    assert headers == {"x-goog-api-key": KEY}
    assert body["systemInstruction"]["parts"][0]["text"] == "be brief"
    assert body["contents"][0]["parts"][0]["text"] == "hi"


def test_gemini_blocked_response_is_a_clear_error(monkeypatch):
    monkeypatch.setattr("apps.ai.providers.httpx.post", Recorder({"promptFeedback": {"blockReason": "SAFETY"}}))
    with pytest.raises(providers.AIUnavailable, match="safety filters"):
        providers.GeminiProvider(KEY).complete("s", "p")


def test_gemini_embeddings_are_batched_normalised_and_sized(monkeypatch):
    dim = settings.AI_EMBED_DIM
    rec = Recorder({"embeddings": [{"values": [3.0] + [4.0] + [0.0] * (dim - 2)}] * 100})
    monkeypatch.setattr("apps.ai.providers.httpx.post", rec)
    vectors = providers.GeminiProvider(KEY).embed([f"text {i}" for i in range(150)], query=False)
    assert len(rec.calls) == 2 and len(rec.calls[0][1]["requests"]) == 100          # 100 texts per request
    req = rec.calls[0][1]["requests"][0]
    assert req["taskType"] == "RETRIEVAL_DOCUMENT" and req["outputDimensionality"] == dim
    assert abs(vectors[0][0] - 0.6) < 1e-9 and abs(vectors[0][1] - 0.8) < 1e-9       # unit length
    monkeypatch.setattr("apps.ai.providers.httpx.post", Recorder({"embeddings": [{"values": [1.0, 2.0]}]}))
    with pytest.raises(providers.AIUnavailable, match="expects"):
        providers.GeminiProvider(KEY).embed(["x"], query=True)


@pytest.mark.parametrize("status,words", [(401, "rejected the API key"), (404, "model"), (429, "rate-limiting")])
def test_provider_errors_say_what_to_do_without_echoing_the_response(monkeypatch, status, words):
    monkeypatch.setattr("apps.ai.providers.httpx.post",
                        lambda *a, **k: httpx.Response(status, text=f"secret echo {KEY}"))
    with pytest.raises(providers.AIUnavailable) as e:
        providers.GeminiProvider(KEY).complete("s", "p")
    assert words in str(e.value) and KEY not in str(e.value)


def test_key_validation_uses_a_free_listing_call(monkeypatch):
    seen = {}

    def fake_get(url, headers=None, timeout=None):
        seen.update(url=url, headers=headers)
        return httpx.Response(200, json={})
    monkeypatch.setattr("apps.ai.providers.httpx.get", fake_get)
    providers.validate_key("gemini", KEY)
    assert "/models" in seen["url"] and KEY not in seen["url"] and seen["headers"]["x-goog-api-key"] == KEY
    monkeypatch.setattr("apps.ai.providers.httpx.get", lambda *a, **k: httpx.Response(400, json={}))
    with pytest.raises(ValueError):
        providers.validate_key("gemini", KEY)


def test_saving_keys_is_rate_limited_but_viewing_settings_is_not(acme, valid_key, settings):
    from rest_framework.settings import api_settings  # noqa: F401
    from django.core.cache import cache
    from rest_framework.throttling import ScopedRateThrottle
    cache.clear()
    ScopedRateThrottle.THROTTLE_RATES = {**ScopedRateThrottle.THROTTLE_RATES, "ai_config": "3/hour"}
    try:
        assert all(acme.alice.api.get(f"{acme.base}/ai/config/").status_code == 200 for _ in range(8))
        codes = [put(acme.alice, acme.base, provider="gemini", api_key=KEY).status_code for _ in range(5)]
        assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]
    finally:
        ScopedRateThrottle.THROTTLE_RATES = {**ScopedRateThrottle.THROTTLE_RATES, "ai_config": "10/hour"}
