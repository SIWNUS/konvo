"""
AI providers behind one small interface: Gemini, Anthropic and anything OpenAI-compatible
(OpenAI, Groq, a local Ollama). A workspace uses its own key when it has added one; otherwise
it shares the platform's demo account, which has a small daily limit.
"""
import math
from dataclasses import dataclass

import httpx
from django.conf import settings
from django.db import connection
from django.db.models import F
from django.utils import timezone

from . import crypto


class AIUnavailable(Exception):
    """No AI is set up, a limit was reached, or the provider failed. The message is safe to show."""


# Model names change often; override with AI_MODEL (or the model box in workspace settings).
# The "-latest" aliases follow Google's current Flash models.
DEFAULT_MODELS = {"gemini": "gemini-flash-lite-latest", "anthropic": "claude-haiku-5-5", "openai": "gpt-4o-mini"}
DEFAULT_EMBED_MODELS = {"gemini": "gemini-embedding-001", "openai": "text-embedding-3-small"}
BASES = {"gemini": "https://generativelanguage.googleapis.com", "anthropic": "https://api.anthropic.com",
         "openai": "https://api.openai.com/v1"}


@dataclass
class Provider:
    kind: str
    model: str
    api_key: str = ""
    base_url: str = ""
    embed_model: str = ""

    def complete(self, system: str, prompt: str, max_tokens: int = 700) -> str:
        raise NotImplementedError

    @property
    def can_embed(self) -> bool:
        return False

    @property
    def embed_id(self) -> str:
        return f"{self.kind}:{self.embed_model}:{settings.AI_EMBED_DIM}"

    def embed(self, texts: list[str], query: bool = False) -> list[list[float]]:
        raise AIUnavailable("This AI provider can't create embeddings.")


class GeminiProvider(Provider):
    def __init__(self, api_key, model="", base_url="", embed_model=""):
        super().__init__("gemini", model or DEFAULT_MODELS["gemini"], api_key,
                         (base_url or BASES["gemini"]).rstrip("/"), embed_model or DEFAULT_EMBED_MODELS["gemini"])

    def _headers(self):
        return {"x-goog-api-key": self.api_key}      # a header, never the URL: URLs end up in logs

    def complete(self, system, prompt, max_tokens=700):
        r = _post(f"{self.base_url}/v1beta/models/{self.model}:generateContent", {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            # Headroom: some Gemini models spend part of this budget on hidden reasoning.
            "generationConfig": {"maxOutputTokens": max_tokens + 1024, "temperature": 0.2},
        }, self._headers())
        try:
            parts = r["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts).strip()
        except (KeyError, IndexError, TypeError):
            raise AIUnavailable("Gemini didn't return an answer. Its safety filters may have blocked this request.")

    @property
    def can_embed(self):
        return True

    def embed(self, texts, query=False):
        dim = settings.AI_EMBED_DIM
        out = []
        for i in range(0, len(texts), 100):                      # the API takes up to 100 texts per request
            chunk = texts[i:i + 100]
            r = _post(f"{self.base_url}/v1beta/models/{self.embed_model}:batchEmbedContents", {"requests": [{
                "model": f"models/{self.embed_model}", "content": {"parts": [{"text": t}]},
                "taskType": "RETRIEVAL_QUERY" if query else "RETRIEVAL_DOCUMENT", "outputDimensionality": dim,
            } for t in chunk]}, self._headers())
            try:
                vectors = [e["values"] for e in r["embeddings"]]
            except (KeyError, TypeError):
                raise AIUnavailable("Gemini returned an unexpected embedding response.")
            out += [_normalise(v, dim) for v in vectors]
        return out


class AnthropicProvider(Provider):
    def __init__(self, api_key, model="", base_url=""):
        super().__init__("anthropic", model or DEFAULT_MODELS["anthropic"], api_key, (base_url or BASES["anthropic"]).rstrip("/"))

    def complete(self, system, prompt, max_tokens=700):
        r = _post(self.base_url + "/v1/messages", {
            "model": self.model, "max_tokens": max_tokens, "system": system,
            "messages": [{"role": "user", "content": prompt}],
        }, {"x-api-key": self.api_key, "anthropic-version": "2023-06-01"})
        return "".join(b.get("text", "") for b in r.get("content", []) if b.get("type") == "text").strip()


class OpenAICompatibleProvider(Provider):
    def __init__(self, api_key, model="", base_url="", embed_model=""):
        super().__init__("openai", model or DEFAULT_MODELS["openai"], api_key, (base_url or BASES["openai"]).rstrip("/"),
                         embed_model or settings.AI_EMBED_MODEL or DEFAULT_EMBED_MODELS["openai"])

    def _headers(self):
        return {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}

    def complete(self, system, prompt, max_tokens=700):
        r = _post(self.base_url + "/chat/completions", {
            "model": self.model, "max_tokens": max_tokens, "temperature": 0.2,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        }, self._headers())
        try:
            return (r["choices"][0]["message"]["content"] or "").strip()
        except (KeyError, IndexError, TypeError):
            raise AIUnavailable("The AI service returned an unexpected response.")

    @property
    def can_embed(self):
        return True

    def embed(self, texts, query=False):
        dim = settings.AI_EMBED_DIM
        out = []
        for i in range(0, len(texts), 64):
            r = _post(self.base_url + "/embeddings", {"model": self.embed_model, "input": texts[i:i + 64], "dimensions": dim},
                      self._headers())
            try:
                out += [_normalise(d["embedding"], dim) for d in r["data"]]
            except (KeyError, TypeError):
                raise AIUnavailable("The AI service returned an unexpected embedding response.")
        return out


def _normalise(vector, dim):
    if len(vector) != dim:
        raise AIUnavailable(f"The embedding model returned {len(vector)} numbers, but this server expects {dim}.")
    norm = math.sqrt(sum(x * x for x in vector)) or 1.0
    return [x / norm for x in vector]


def _post(url, payload, headers):
    try:
        resp = httpx.post(url, json=payload, headers=headers, timeout=settings.AI_TIMEOUT_SECONDS)
    except httpx.HTTPError:
        raise AIUnavailable("The AI service didn't respond. Try again in a moment.")
    _check(resp)
    return resp.json()


def _check(resp):
    """Turn a provider error into a sentence that helps, without echoing the response body."""
    if resp.status_code < 400:
        return
    code = resp.status_code
    if code in (401, 403):
        raise AIUnavailable("The AI service rejected the API key. An admin can update it in AI settings.")
    if code == 404:
        raise AIUnavailable("The AI service doesn't know that model. An admin can change it in AI settings.")
    if code == 429:
        raise AIUnavailable("The AI service is rate-limiting requests right now. Try again in a minute.")
    raise AIUnavailable(f"The AI service refused the request ({code}).")


# ── Whose key, and how much of it ──────────────────────────────────────────

def _usage_row(workspace, source):
    from .models import AIUsage
    row, _ = AIUsage.objects.get_or_create(workspace=workspace, day=timezone.localdate(), source=source)
    return row


def usage_today(workspace):
    from .models import AIUsage
    rows = {r.source: r for r in AIUsage.objects.filter(workspace=workspace, day=timezone.localdate())}
    return {s: {"calls": rows[s].calls if s in rows else 0, "embeds": rows[s].embeds if s in rows else 0}
            for s in ("platform", "own")}


@dataclass
class Resolved:
    provider: Provider
    source: str                 # "platform" or "own"
    workspace: object
    call_limit: int             # 0 = unlimited
    embed_limit: int


class Metered:
    """Wraps a provider so every call is counted and the daily limits are enforced in one place."""

    def __init__(self, resolved: Resolved):
        self.r = resolved
        self.model = resolved.provider.model
        self.source = resolved.source

    def _bump(self, **fields):
        from .models import AIUsage
        row = _usage_row(self.r.workspace, self.r.source)
        AIUsage.objects.filter(pk=row.pk).update(**{k: F(k) + v for k, v in fields.items()})

    def _limit_message(self):
        if self.r.source == "platform":
            return ("The shared demo AI has reached today's limit for this workspace. "
                    "An admin can add their own API key in AI settings to keep going.")
        return "This workspace has reached its daily AI limit. An admin can raise it in AI settings."

    def complete(self, system, prompt, max_tokens=700):
        if self.r.call_limit and _usage_row(self.r.workspace, self.r.source).calls >= self.r.call_limit:
            raise AIUnavailable(self._limit_message())
        out = self.r.provider.complete(system, prompt, max_tokens)
        self._bump(calls=1)
        return out

    @property
    def can_embed(self):
        return self.r.provider.can_embed

    @property
    def embed_id(self):
        return self.r.provider.embed_id

    def embeds_left(self):
        if not self.r.embed_limit:
            return 10**9
        return max(0, self.r.embed_limit - _usage_row(self.r.workspace, self.r.source).embeds)

    def embed(self, texts, query=False):
        if not query and len(texts) > self.embeds_left():
            raise AIUnavailable(self._limit_message())
        out = self.r.provider.embed(texts, query=query)
        self._bump(embeds=len(texts))
        return out


def platform_provider() -> Provider | None:
    kind, key = settings.AI_PROVIDER, settings.AI_API_KEY
    if kind == "gemini" and key:
        return GeminiProvider(key, settings.AI_MODEL, settings.AI_BASE_URL, settings.AI_EMBED_MODEL)
    if kind == "anthropic" and key:
        return AnthropicProvider(key, settings.AI_MODEL, settings.AI_BASE_URL)
    if kind == "openai" and (key or settings.AI_BASE_URL):
        return OpenAICompatibleProvider(key, settings.AI_MODEL, settings.AI_BASE_URL)
    return None


def build_provider(kind, key, model="", base_url="") -> Provider:
    if kind == "gemini":
        return GeminiProvider(key, model, base_url)
    if kind == "anthropic":
        return AnthropicProvider(key, model, base_url)
    if kind == "openai":
        return OpenAICompatibleProvider(key, model, base_url)
    raise ValueError("Unknown provider")


def resolve(workspace) -> Resolved | None:
    """The workspace's own key wins; otherwise the platform demo account (with its small daily limit)."""
    cfg = getattr(workspace, "ai_config", None) if workspace else None
    if cfg is not None:
        key = crypto.decrypt(cfg.key_encrypted)
        if key:
            base = cfg.base_url if settings.DEPLOY_MODE == "self_hosted" else ""   # SaaS: fixed hosts only (no SSRF)
            return Resolved(build_provider(cfg.provider, key, cfg.model, base), "own", workspace, cfg.daily_call_limit, 0)
    p = platform_provider()
    if p is None:
        return None
    return Resolved(p, "platform", workspace, settings.AI_PLATFORM_DAILY_CALLS, settings.AI_PLATFORM_DAILY_EMBEDS)


def get_provider(workspace) -> Metered | None:
    r = resolve(workspace)
    return Metered(r) if r else None


def get_embedder(workspace) -> Metered | None:
    """None when semantic search isn't possible here: not Postgres, AI off, or a provider without embeddings."""
    if connection.vendor != "postgresql" or not getattr(workspace, "ai_enabled", False):
        return None
    m = get_provider(workspace)
    return m if m and m.can_embed else None


def validate_key(kind, key, base_url=""):
    """Check a key without spending tokens by listing models. ValueError = rejected, AIUnavailable = couldn't check."""
    base = (base_url or BASES[kind]).rstrip("/")
    if kind == "gemini":
        url, headers = f"{base}/v1beta/models?pageSize=1", {"x-goog-api-key": key}
    elif kind == "anthropic":
        url, headers = f"{base}/v1/models?limit=1", {"x-api-key": key, "anthropic-version": "2023-06-01"}
    else:
        url, headers = f"{base}/models", {"Authorization": f"Bearer {key}"}
    try:
        resp = httpx.get(url, headers=headers, timeout=15)
    except httpx.HTTPError:
        raise AIUnavailable("Couldn't reach the AI service to check the key. Try again in a moment.")
    if resp.status_code in (400, 401, 403):
        raise ValueError("That key was rejected by the provider. Copy it again and make sure it's enabled.")
    if resp.status_code >= 400:
        raise AIUnavailable(f"The AI service couldn't check the key right now ({resp.status_code}).")
