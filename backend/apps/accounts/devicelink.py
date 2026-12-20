"""Sign in with your phone (QR code).

A screen with no session asks for a link and shows a QR code plus a short code. A device
that is already signed in opens the QR code, checks the short code matches what the new
screen shows, and approves. Only the screen holding the secret can collect the session."""
import hmac
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from .agent import describe_agent
from .models import DeviceLink, new_user_code, sha256
from .signin import client_ip, complete_sign_in, user_agent

CLAIM_WINDOW = timedelta(seconds=60)  # after approval, how long the new screen has to collect


class LinkStartThrottle(SimpleRateThrottle):
    scope = "link_start"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class LinkPollThrottle(SimpleRateThrottle):
    """Per link, not per address, so an office behind one IP can all show QR codes at once."""
    scope = "link_poll"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": sha256(str(request.data.get("id", "")))}


class LinkApproveThrottle(SimpleRateThrottle):
    scope = "link_approve"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": request.user.pk}


def pretty_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def _live(public_id: str):
    link = DeviceLink.objects.filter(public_id=public_id).first()
    return link if link and link.status in {"pending", "approved"} else None


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LinkStartThrottle])
def link_start(request):
    DeviceLink.objects.filter(expires_at__lt=timezone.now() - timedelta(days=1)).delete()
    public_id, secret = secrets.token_urlsafe(16), secrets.token_urlsafe(32)
    ttl = settings.DEVICE_LINK_TTL_SECONDS
    link = None
    for _ in range(5):  # the short code is unique; a collision is rare, just try again
        try:
            link = DeviceLink.objects.create(
                public_id=public_id, secret_hash=sha256(secret), user_code=new_user_code(),
                device=str(request.data.get("device", ""))[:120], ip=client_ip(request),
                user_agent=user_agent(request), expires_at=timezone.now() + timedelta(seconds=ttl),
            )
            break
        except Exception:
            continue
    if link is None:
        return Response({"detail": "Try again in a moment."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({
        "id": public_id, "secret": secret, "code": pretty_code(link.user_code), "expires_in": ttl,
        "approve_url": f"{settings.APP_URL.rstrip('/')}/link/{public_id}",
    })


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([LinkPollThrottle])
def link_poll(request):
    link = DeviceLink.objects.select_related("approved_by").filter(public_id=str(request.data.get("id", ""))).first()
    secret = str(request.data.get("secret", ""))
    if not link or not hmac.compare_digest(link.secret_hash, sha256(secret)):
        return Response({"status": "expired"})
    st = link.status
    if st != "approved":
        return Response({"status": "expired" if st == "claimed" else st})
    # Only one poller can collect the session.
    won = DeviceLink.objects.filter(pk=link.pk, claimed_at__isnull=True).update(claimed_at=timezone.now())
    if not won:
        return Response({"status": "expired"})
    resp = complete_sign_in(request, link.approved_by, "device", link.device)
    if resp.status_code == 200:
        resp.data["status"] = "approved"
    return resp


def _details(link: DeviceLink):
    return {
        "id": link.public_id, "code": pretty_code(link.user_code), "status": link.status,
        "label": describe_agent(link.user_agent, link.device), "ip": link.ip, "created_at": link.created_at,
    }


@api_view(["GET", "POST"])
@throttle_classes([LinkApproveThrottle])
def link_detail(request, public_id):
    """GET: what is asking to sign in. POST {approve: bool}: say yes or no."""
    link = _live(public_id)
    if not link:
        return Response({"detail": "This sign-in request has expired. Ask the other screen for a new code."},
                        status=status.HTTP_404_NOT_FOUND)
    if request.method == "GET":
        return Response(_details(link))
    if link.status != "pending":
        return Response({"detail": "This request was already answered."}, status=status.HTTP_409_CONFLICT)
    if bool(request.data.get("approve")):
        link.approved_by, link.approved_at = request.user, timezone.now()
        link.expires_at = timezone.now() + CLAIM_WINDOW
        link.save(update_fields=["approved_by", "approved_at", "expires_at"])
    else:
        link.denied_at = timezone.now()
        link.save(update_fields=["denied_at"])
    return Response(_details(link))


class LookupSerializer(serializers.Serializer):
    code = serializers.CharField(max_length=20)


@api_view(["POST"])
@throttle_classes([LinkApproveThrottle])
def link_lookup(request):
    """For devices with no camera: type the short code the new screen shows."""
    s = LookupSerializer(data=request.data)
    s.is_valid(raise_exception=True)
    code = re.sub(r"[^A-Za-z0-9]", "", s.validated_data["code"]).upper()
    link = DeviceLink.objects.filter(user_code=code, approved_at__isnull=True, denied_at__isnull=True,
                                     expires_at__gt=timezone.now()).first()
    if not link:
        return Response({"detail": "No sign-in request uses that code. Check it, or refresh the other screen."},
                        status=status.HTTP_404_NOT_FOUND)
    return Response({"id": link.public_id})
