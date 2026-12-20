from django.conf import settings
from django.db import models

from .fields import EmbeddingField


class WorkspaceAIConfig(models.Model):
    """A workspace's own AI account ("bring your own key"). The key is write-only: it is never sent back."""

    GEMINI, OPENAI, ANTHROPIC = "gemini", "openai", "anthropic"
    PROVIDERS = [(GEMINI, "Google Gemini"), (OPENAI, "OpenAI"), (ANTHROPIC, "Anthropic Claude")]

    workspace = models.OneToOneField("workspaces.Workspace", on_delete=models.CASCADE, related_name="ai_config")
    provider = models.CharField(max_length=20, choices=PROVIDERS)
    model = models.CharField(max_length=80, blank=True)           # blank = the provider's default
    key_encrypted = models.TextField()
    key_hint = models.CharField(max_length=8)                     # last four characters, for display
    base_url = models.URLField(blank=True)                        # honoured on self-hosted installs only
    daily_call_limit = models.PositiveIntegerField(default=5000)  # protects the customer's own bill; 0 = no cap
    validated_at = models.DateTimeField(null=True, blank=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    updated_at = models.DateTimeField(auto_now=True)


class AIUsage(models.Model):
    """Calls per workspace per day, split by whose key paid for them."""

    PLATFORM, OWN = "platform", "own"

    workspace = models.ForeignKey("workspaces.Workspace", on_delete=models.CASCADE, related_name="ai_usage")
    day = models.DateField()
    source = models.CharField(max_length=10, choices=[(PLATFORM, "Platform"), (OWN, "Own key")])
    calls = models.PositiveIntegerField(default=0)
    embeds = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["workspace", "day", "source"], name="uniq_ai_usage_day")]


class MessageEmbedding(models.Model):
    """One vector per message. `workspace` and `conversation` are copied here so the permission
    filter in retrieval is a plain indexed condition, not a join through the message table."""

    message = models.OneToOneField("chat.Message", on_delete=models.CASCADE, related_name="embedding")
    workspace = models.ForeignKey("workspaces.Workspace", on_delete=models.CASCADE, related_name="+")
    conversation = models.ForeignKey("chat.Conversation", on_delete=models.CASCADE, related_name="+")
    model = models.CharField(max_length=120)         # "gemini:gemini-embedding-001:768" - vectors from different models never mix
    vector = EmbeddingField(dimensions=settings.AI_EMBED_DIM)
    content_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["workspace", "conversation"])]
