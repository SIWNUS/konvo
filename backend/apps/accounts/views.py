from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from apps.workspaces.models import Invitation

from .agent import describe_agent
from .auth import issue_ws_ticket
from .models import AuthToken, LoginCode, User, sha256
from .signin import complete_sign_in


# ── throttles ───────────────────────────────────────────────────────────
class LoginCodeEmailThrottle(SimpleRateThrottle):
    """Limits codes per target address, so nobody can flood an inbox."""
    scope = "login_code_email"

    def get_cache_key(self, request, view):
        email = str(request.data.get("email", "")).strip().lower()
        return self.cache_format % {"scope": self.scope, "ident": sha256(email)} if email else None


class LoginCodeIPThrottle(SimpleRateThrottle):
    scope = "login_code_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class AuthIPThrottle(SimpleRateThrottle):
    """Generous per-address limit for the sign-in steps that don't send email."""
    scope = "auth_ip"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


# ── serializers ─────────────────────────────────────────────────────────
class EmailSerializer(serializers.Serializer):
    email = serializers.EmailField()


class VerifySerializer(serializers.Serializer):
    email = serializers.EmailField()
    code = serializers.RegexField(r"^\d{6}$")
    device = serializers.CharField(max_length=120, required=False, allow_blank=True)


class LinkVerifySerializer(serializers.Serializer):
    token = serializers.CharField(max_length=100)
    device = serializers.CharField(max_length=120, required=False, allow_blank=True)


class UserSerializer(serializers.ModelSerializer):
    name = serializers.CharField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "email", "name", "display_name", "avatar_url", "status_text", "login_alerts"]
        read_only_fields = ["id", "email"]


# ── helpers ─────────────────────────────────────────────────────────────
def login_allowed(email: str) -> bool:
    if settings.DEPLOY_MODE == "saas":
        return True
    if email in settings.BOOTSTRAP_ADMINS:
        return True
    if User.objects.filter(email=email, is_active=True).exists():
        return True
    return Invitation.objects.filter(email=email, accepted_at__isnull=True, expires_at__gt=timezone.now()).exists()


def send_login_code(email: str, code: str, link_token: str):
    ctx = {
        "code": code, "product": settings.PRODUCT_NAME, "minutes": settings.LOGIN_CODE_TTL_MINUTES,
        "link": f"{settings.APP_URL.rstrip('/')}/login?link={link_token}",
    }
    send_mail(
        subject=f"{code} is your {settings.PRODUCT_NAME} sign-in code",
        message=render_to_string("email/login_code.txt", ctx),
        html_message=render_to_string("email/login_code.html", ctx),
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[email],
    )


# ── views ───────────────────────────────────────────────────────────────
@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginCodeEmailThrottle, LoginCodeIPThrottle])
def request_code(request):
    s = EmailSerializer(data=request.data)
    s.is_valid(raise_exception=True)
    email = s.validated_data["email"].lower()
    # Same answer whether or not the address may sign in: no account enumeration.
    if login_allowed(email):
        send_login_code(email, *LoginCode.issue(email))
    return Response({"detail": "If this address can sign in, a code is on its way."}, status=status.HTTP_202_ACCEPTED)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LoginCodeIPThrottle])
def verify_code(request):
    s = VerifySerializer(data=request.data)
    s.is_valid(raise_exception=True)
    email = s.validated_data["email"].lower()
    is_demo = settings.DEMO_MODE and email.endswith("@" + settings.DEMO_EMAIL_DOMAIN) \
        and User.objects.filter(email=email).exists() and s.validated_data["code"] == "000000"
    if not is_demo and (not login_allowed(email) or not LoginCode.verify(email, s.validated_data["code"])):
        return Response({"detail": "That code is wrong or has expired."}, status=status.HTTP_400_BAD_REQUEST)

    user = User.objects.filter(email=email).first() or User.objects.create_user(email)
    return complete_sign_in(request, user, "demo" if is_demo else "code", s.validated_data.get("device", ""))


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthIPThrottle])
def verify_link(request):
    """The one-tap link in the sign-in email. It is redeemed by POST, never GET, so mail
    scanners that pre-open links can't use it up or sign anyone in."""
    s = LinkVerifySerializer(data=request.data)
    s.is_valid(raise_exception=True)
    email = LoginCode.redeem_link(s.validated_data["token"])
    if not email or not login_allowed(email):
        return Response({"detail": "This link has expired or was already used. Request a new code."},
                        status=status.HTTP_400_BAD_REQUEST)
    user = User.objects.filter(email=email).first() or User.objects.create_user(email)
    return complete_sign_in(request, user, "link", s.validated_data.get("device", ""))


@api_view(["POST"])
def logout(request):
    AuthToken.objects.filter(key_hash=sha256(request.auth)).delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["GET", "DELETE"])
def sessions(request):
    """List this user's signed-in devices, or sign out everywhere else."""
    mine = AuthToken.objects.filter(user=request.user)
    current = sha256(request.auth)
    if request.method == "DELETE":
        mine.exclude(key_hash=current).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    return Response([
        {"id": t.id, "device": t.device, "label": describe_agent(t.user_agent, t.device), "method": t.method,
         "ip": t.ip, "created_at": t.created_at, "last_used_at": t.last_used_at, "current": t.key_hash == current}
        for t in mine.order_by("-last_used_at")
    ])


@api_view(["DELETE"])
def session_detail(request, pk):
    """Sign out one device (including this one)."""
    deleted, _ = AuthToken.objects.filter(user=request.user, pk=pk).delete()
    return Response(status=status.HTTP_204_NO_CONTENT if deleted else status.HTTP_404_NOT_FOUND)


@api_view(["GET", "PATCH"])
def me(request):
    if request.method == "PATCH":
        s = UserSerializer(request.user, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(s.data)
    return Response(UserSerializer(request.user).data)


@api_view(["POST"])
def ws_ticket(request):
    return Response({"ticket": issue_ws_ticket(request.user)})


@api_view(["GET"])
@permission_classes([AllowAny])
def config(request):
    """Public settings the clients need before sign-in."""
    data = {"product_name": settings.PRODUCT_NAME, "deploy_mode": settings.DEPLOY_MODE, "demo": settings.DEMO_MODE}
    if settings.DEMO_MODE:
        data["demo_users"] = list(User.objects.filter(email__endswith="@" + settings.DEMO_EMAIL_DOMAIN)
                                  .order_by("id").values("email", "display_name")[:8])
    return Response(data)
