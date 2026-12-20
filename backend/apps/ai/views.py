import re

from django.conf import settings
from django.db import connection
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from apps.chat import services as chat
from apps.chat.models import Message
from apps.workspaces.access import WorkspaceView
from apps.workspaces.models import audit

from . import crypto, embeddings, services
from .models import WorkspaceAIConfig
from .providers import AIUnavailable, get_embedder, resolve, usage_today, validate_key

MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,80}$")


class AIView(WorkspaceView):
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "ai"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not self.workspace.ai_enabled:
            raise PermissionDenied("An admin has turned off AI for this workspace.")
        if resolve(self.workspace) is None:
            raise AIUnavailable("AI isn't set up on this server.")

    def handle_exception(self, exc):
        if isinstance(exc, AIUnavailable):
            return Response({"detail": str(exc)}, status=503)
        return super().handle_exception(exc)


class StatusView(WorkspaceView):
    def get(self, request, slug):
        r = resolve(self.workspace)
        return Response({
            "available": r is not None and self.workspace.ai_enabled,
            "configured": r is not None, "enabled": self.workspace.ai_enabled,
            "provider": r.provider.kind if r else "", "model": r.provider.model if r else "",
            "source": r.source if r else "",
            "semantic": get_embedder(self.workspace) is not None,
        })


def _config_payload(workspace):
    cfg = getattr(workspace, "ai_config", None)
    r = resolve(workspace)
    embedder = get_embedder(workspace)
    usage = usage_today(workspace)
    indexed = None
    if embedder is not None:
        have, total = embeddings.coverage(workspace, embedder)
        indexed = {"done": have, "total": total}
    return {
        "source": r.source if r else "",
        "provider": r.provider.kind if r else "", "model": r.provider.model if r else "",
        "own_key": None if cfg is None else {
            "provider": cfg.provider, "model": cfg.model, "key_hint": cfg.key_hint,
            "daily_call_limit": cfg.daily_call_limit, "base_url": cfg.base_url,
            "validated_at": cfg.validated_at, "updated_at": cfg.updated_at,
        },
        "platform_available": bool(settings.AI_PROVIDER and (settings.AI_API_KEY or settings.AI_BASE_URL)),
        "limits": {"platform_daily_calls": settings.AI_PLATFORM_DAILY_CALLS,
                   "platform_daily_embeds": settings.AI_PLATFORM_DAILY_EMBEDS},
        "usage_today": usage,
        "semantic": {"available": embedder is not None, "indexed": indexed,
                     "postgres": connection.vendor == "postgresql"},
        "self_hosted": settings.DEPLOY_MODE == "self_hosted",
    }


class ConfigView(WorkspaceView):
    """Admin-only. The API key goes in and never comes back out; only its last four characters do."""

    throttle_scope = "ai_config"

    def get_throttles(self):
        # Only saving and removing are limited: they make outbound calls to check the key.
        # Just looking at the settings must never lock an admin out.
        return [ScopedRateThrottle()] if self.request.method in {"PUT", "DELETE"} else []

    def get(self, request, slug):
        self.require_manager()
        return Response(_config_payload(self.workspace))

    def put(self, request, slug):
        self.require_manager()
        d = request.data
        cfg = getattr(self.workspace, "ai_config", None)
        provider = str(d.get("provider", cfg.provider if cfg else "")).strip()
        if provider not in dict(WorkspaceAIConfig.PROVIDERS):
            raise ValidationError({"provider": "Choose Gemini, OpenAI or Anthropic."})
        model = str(d.get("model", cfg.model if cfg else "")).strip()
        if model and not MODEL_RE.match(model):
            raise ValidationError({"model": "That doesn't look like a model name."})
        try:
            limit = int(d.get("daily_call_limit", cfg.daily_call_limit if cfg else 5000))
        except (TypeError, ValueError):
            raise ValidationError({"daily_call_limit": "Enter a whole number. Use 0 for no limit."})
        if not 0 <= limit <= 1_000_000:
            raise ValidationError({"daily_call_limit": "Enter a number between 0 and 1,000,000."})
        base_url = ""
        if settings.DEPLOY_MODE == "self_hosted":
            base_url = str(d.get("base_url", cfg.base_url if cfg else "")).strip()
            if base_url and not re.match(r"^https?://[^\s]+$", base_url):
                raise ValidationError({"base_url": "Enter a full address starting with http:// or https://."})

        key = str(d.get("api_key", "")).strip()
        if key:
            if len(key) < 12 or len(key) > 400 or re.search(r"\s", key):
                raise ValidationError({"api_key": "That doesn't look like an API key."})
            try:
                validate_key(provider, key, base_url)
            except ValueError as e:
                raise ValidationError({"api_key": str(e)})
            except AIUnavailable as e:
                raise ValidationError({"api_key": str(e)})
        elif cfg is None or cfg.provider != provider:
            raise ValidationError({"api_key": "Paste an API key for this provider."})

        values = {"provider": provider, "model": model, "daily_call_limit": limit, "base_url": base_url,
                  "updated_by": request.user}
        if key:
            values.update(key_encrypted=crypto.encrypt(key), key_hint=key[-4:], validated_at=timezone.now())
        cfg, _ = WorkspaceAIConfig.objects.update_or_create(workspace=self.workspace, defaults=values)
        audit(self.workspace, request.user, "ai.key.set" if key else "ai.settings.update", provider, model=model, limit=limit)
        self.workspace.refresh_from_db()
        return Response(_config_payload(self.workspace))

    def delete(self, request, slug):
        self.require_manager()
        deleted, _ = WorkspaceAIConfig.objects.filter(workspace=self.workspace).delete()
        if deleted:
            audit(self.workspace, request.user, "ai.key.remove", "")
        self.workspace.refresh_from_db()
        return Response(_config_payload(self.workspace))


class CatchUpView(AIView):
    def post(self, request, slug, cid):
        conv, cm = chat.get_conversation_for(request.user, self.workspace, cid)
        return Response(services.catch_up(conv, cm))


class ThreadSummaryView(AIView):
    def post(self, request, slug, mid):
        msg = Message.objects.filter(id=mid, conversation__workspace=self.workspace).first()
        if msg is None:
            raise NotFound("Message not found")
        chat.get_conversation_for(request.user, self.workspace, msg.conversation_id)
        root = msg.parent or msg
        return Response(services.summarize_thread(root))


class AskView(AIView):
    def post(self, request, slug):
        q = str(request.data.get("question", "")).strip()
        if len(q) < 3:
            raise ValidationError("Ask a full question.")
        return Response(services.ask(request.user, self.workspace, q))


class SmartRepliesView(AIView):
    def post(self, request, slug, cid):
        conv, _ = chat.get_conversation_for(request.user, self.workspace, cid)
        return Response({"replies": services.smart_replies(conv, request.user)})


class RewriteView(AIView):
    def post(self, request, slug):
        text = str(request.data.get("text", ""))
        if not text.strip():
            raise ValidationError("Write something first.")
        try:
            out = services.rewrite(self.workspace, text, str(request.data.get("mode", "")), str(request.data.get("language", "")))
        except ValueError as e:
            raise ValidationError(str(e))
        return Response({"text": out})
