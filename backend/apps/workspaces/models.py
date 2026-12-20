import secrets
from datetime import timedelta

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.utils.text import slugify

from apps.accounts.models import sha256


class Workspace(models.Model):
    """A tenant. Every piece of chat data belongs to exactly one workspace."""

    PLAN_FREE, PLAN_PRO, PLAN_ENTERPRISE = "free", "pro", "enterprise"
    PLANS = [(PLAN_FREE, "Free"), (PLAN_PRO, "Pro"), (PLAN_ENTERPRISE, "Enterprise")]

    name = models.CharField(max_length=80)
    slug = models.SlugField(max_length=60, unique=True)
    plan = models.CharField(max_length=20, choices=PLANS, default=PLAN_FREE)
    # Anyone who signs in with an email on this domain may join as a member.
    auto_join_domain = models.CharField(max_length=120, blank=True)
    # Admins can switch the AI assistant off; then no message content leaves the server.
    ai_enabled = models.BooleanField(default=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name)[:50] or "workspace"
            slug, n = base, 1
            while Workspace.objects.filter(slug=slug).exists():
                n += 1
                slug = f"{base}-{n}"
            self.slug = slug
        super().save(*args, **kwargs)


class Membership(models.Model):
    OWNER, ADMIN, MEMBER, GUEST = "owner", "admin", "member", "guest"
    ROLES = [(OWNER, "Owner"), (ADMIN, "Admin"), (MEMBER, "Member"), (GUEST, "Guest")]
    MANAGER_ROLES = {OWNER, ADMIN}

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField(max_length=10, choices=ROLES, default=MEMBER)
    title = models.CharField(max_length=80, blank=True)
    is_active = models.BooleanField(default=True)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["workspace", "user"], name="uniq_workspace_member")]

    @property
    def is_manager(self):
        return self.role in self.MANAGER_ROLES


class Invitation(models.Model):
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="invitations")
    email = models.EmailField()
    role = models.CharField(max_length=10, choices=Membership.ROLES, default=Membership.MEMBER)
    token_hash = models.CharField(max_length=64, unique=True)
    invited_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    accepted_at = models.DateTimeField(null=True, blank=True)

    @classmethod
    def create_for(cls, workspace, email, role, invited_by, days=7):
        raw = secrets.token_urlsafe(24)
        inv = cls.objects.create(
            workspace=workspace, email=email.lower(), role=role, invited_by=invited_by,
            token_hash=sha256(raw), expires_at=timezone.now() + timedelta(days=days),
        )
        return inv, raw

    @property
    def is_open(self):
        return self.accepted_at is None and self.expires_at > timezone.now()


class AuditLog(models.Model):
    """Who did what to whom, per workspace. Shown to workspace admins."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="audit_entries")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="+")
    action = models.CharField(max_length=60)
    target = models.CharField(max_length=255, blank=True)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]


def audit(workspace, actor, action, target="", **details):
    AuditLog.objects.create(workspace=workspace, actor=actor, action=action, target=str(target)[:255], details=details)
