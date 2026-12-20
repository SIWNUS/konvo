import hashlib
import hmac
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.utils import timezone


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


class UserManager(BaseUserManager):
    def create_user(self, email, **extra):
        if not email:
            raise ValueError("Email is required")
        user = self.model(email=self.normalize_email(email).lower(), **extra)
        user.set_unusable_password()  # passwordless by default
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra):
        user = self.create_user(email, is_staff=True, is_superuser=True, **extra)
        if password:
            user.set_password(password)
            user.save(update_fields=["password"])
        return user


class User(AbstractBaseUser, PermissionsMixin):
    email = models.EmailField(unique=True)
    display_name = models.CharField(max_length=80, blank=True)
    avatar_url = models.URLField(blank=True)
    status_text = models.CharField(max_length=140, blank=True)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)  # Django admin only
    date_joined = models.DateTimeField(default=timezone.now)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    login_alerts = models.BooleanField(default=True)  # email me when a new device signs in

    USERNAME_FIELD = "email"
    objects = UserManager()

    def __str__(self):
        return self.email

    @property
    def name(self):
        return self.display_name or self.email.split("@")[0]


class LoginCode(models.Model):
    """A one-time email code, plus a one-tap link that does the same job.
    Only hashes are stored. Using either one burns both."""

    email = models.EmailField(db_index=True)
    code_hash = models.CharField(max_length=64)
    link_hash = models.CharField(max_length=64, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    used_at = models.DateTimeField(null=True, blank=True)

    @classmethod
    def issue(cls, email: str) -> tuple[str, str]:
        """Returns (six-digit code, link token)."""
        email = email.lower()
        cls.objects.filter(email=email, used_at__isnull=True).delete()  # one live code per email
        code = f"{secrets.randbelow(10**6):06d}"
        link = secrets.token_urlsafe(32)
        cls.objects.create(
            email=email,
            code_hash=sha256(f"{email}:{code}"),
            link_hash=sha256(link),
            expires_at=timezone.now() + timedelta(minutes=settings.LOGIN_CODE_TTL_MINUTES),
        )
        return code, link

    @classmethod
    def redeem_link(cls, token: str) -> str | None:
        """Trade a magic-link token for the email it was sent to (single use), else None."""
        if not token or len(token) > 100:
            return None
        updated = cls.objects.filter(
            link_hash=sha256(token), used_at__isnull=True, expires_at__gt=timezone.now()
        ).first()
        if not updated:
            return None
        # Conditional update so two simultaneous requests can't both succeed.
        won = cls.objects.filter(pk=updated.pk, used_at__isnull=True).update(used_at=timezone.now())
        return updated.email if won else None

    @classmethod
    def verify(cls, email: str, code: str) -> bool:
        email = email.lower()
        rec = cls.objects.filter(email=email, used_at__isnull=True).order_by("-created_at").first()
        if not rec or rec.expires_at <= timezone.now():
            return False
        if rec.attempts >= settings.LOGIN_CODE_MAX_ATTEMPTS:
            rec.delete()
            return False
        if hmac.compare_digest(rec.code_hash, sha256(f"{email}:{(code or '').strip()}")):
            rec.used_at = timezone.now()
            rec.save(update_fields=["used_at"])
            return True
        rec.attempts += 1
        rec.save(update_fields=["attempts"])
        return False


class AuthToken(models.Model):
    """API session for one device. The raw token is shown once; only its hash is kept."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tokens")
    key_hash = models.CharField(max_length=64, unique=True)
    device = models.CharField(max_length=120, blank=True)  # e.g. "web", "mobile", "desktop"
    method = models.CharField(max_length=12, blank=True)    # code | link | passkey | device | demo
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()

    @classmethod
    def issue(cls, user, device: str = "", *, method: str = "", ip: str | None = None,
              user_agent: str = "") -> str:
        raw = secrets.token_urlsafe(32)
        cls.objects.create(
            user=user, key_hash=sha256(raw), device=device[:120], method=method[:12],
            ip=ip or None, user_agent=user_agent[:300],
            expires_at=timezone.now() + timedelta(days=settings.AUTH_TOKEN_TTL_DAYS),
        )
        return raw

    @classmethod
    def resolve(cls, raw: str):
        """Return the active user for a raw token (sliding expiry), else None."""
        if not raw:
            return None
        tok = cls.objects.select_related("user").filter(key_hash=sha256(raw)).first()
        now = timezone.now()
        if not tok or tok.expires_at <= now or not tok.user.is_active:
            return None
        if now - tok.last_used_at > timedelta(hours=1):  # avoid a write on every request
            cls.objects.filter(pk=tok.pk).update(
                last_used_at=now, expires_at=now + timedelta(days=settings.AUTH_TOKEN_TTL_DAYS)
            )
        return tok.user


class Passkey(models.Model):
    """A WebAuthn credential. The private key never leaves the person's device;
    we keep the public key and verify signatures with it."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="passkeys")
    credential_id = models.CharField(max_length=512, unique=True)  # base64url
    public_key = models.BinaryField()
    sign_count = models.BigIntegerField(default=0)
    name = models.CharField(max_length=80)
    transports = models.JSONField(default=list, blank=True)
    synced = models.BooleanField(default=False)  # backed up to the person's cloud keychain
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"{self.user.email}: {self.name}"


USER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no I, L, O, 0, 1: easy to read out loud


def new_user_code() -> str:
    return "".join(secrets.choice(USER_CODE_ALPHABET) for _ in range(8))


class DeviceLink(models.Model):
    """'Sign in with your phone': a screen without a session shows a QR code, and a
    signed-in device approves it. The screen polls with a secret that only it holds,
    so approving cannot hand the session to anyone else."""

    public_id = models.CharField(max_length=32, unique=True)      # in the QR code
    secret_hash = models.CharField(max_length=64)                 # poller's proof
    user_code = models.CharField(max_length=8, unique=True)       # shown on both screens
    device = models.CharField(max_length=120, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.CASCADE,
                                    related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    denied_at = models.DateTimeField(null=True, blank=True)
    claimed_at = models.DateTimeField(null=True, blank=True)

    @property
    def status(self) -> str:
        if self.claimed_at:
            return "claimed"
        if self.denied_at:
            return "denied"
        if self.expires_at <= timezone.now():
            return "expired"
        return "approved" if self.approved_at else "pending"
