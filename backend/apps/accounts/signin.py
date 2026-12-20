"""One place that finishes every kind of sign-in (code, link, passkey, phone), so the
rules - disabled accounts, invitations, new-device alert - can't differ between them."""
import ipaddress
import logging

from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.throttling import BaseThrottle

from apps.workspaces.models import Invitation, Membership, audit

from .agent import describe_agent
from .models import AuthToken

log = logging.getLogger(__name__)

METHOD_LABELS = {
    "code": "an email code", "link": "an email link", "passkey": "a passkey",
    "device": "a QR code approved on another device", "demo": "the demo login",
}


def client_ip(request) -> str | None:
    ident = BaseThrottle().get_ident(request)
    try:
        return str(ipaddress.ip_address(ident))
    except ValueError:
        return None


def user_agent(request) -> str:
    return request.META.get("HTTP_USER_AGENT", "")[:300]


def accept_open_invitations(user):
    """The user just proved they own this email, so their invitations can be honoured."""
    for inv in Invitation.objects.select_related("workspace").filter(
        email=user.email, accepted_at__isnull=True, expires_at__gt=timezone.now()
    ):
        Membership.objects.get_or_create(workspace=inv.workspace, user=user, defaults={"role": inv.role})
        inv.accepted_at = timezone.now()
        inv.save(update_fields=["accepted_at"])
        audit(inv.workspace, user, "invitation.accepted", user.email)


def send_new_sign_in_alert(user, *, device: str, ua: str, ip: str | None, method: str):
    ctx = {
        "product": settings.PRODUCT_NAME, "name": user.name,
        "device": describe_agent(ua, device), "ip": ip or "unknown",
        "method": METHOD_LABELS.get(method, "your email"),
        "when": timezone.now().strftime("%d %b %Y, %H:%M UTC"),
        "security_url": f"{settings.APP_URL.rstrip('/')}/account",
    }
    try:
        send_mail(
            subject=f"New sign-in to {settings.PRODUCT_NAME} on {ctx['device']}",
            message=render_to_string("email/new_sign_in.txt", ctx),
            html_message=render_to_string("email/new_sign_in.html", ctx),
            from_email=settings.DEFAULT_FROM_EMAIL, recipient_list=[user.email],
        )
    except Exception:  # an email outage must never lock someone out
        log.exception("could not send sign-in alert")


def complete_sign_in(request, user, method: str, device: str = "") -> Response:
    if not user.is_active:
        return Response({"detail": "This account is disabled."}, status=403)
    from .views import UserSerializer  # local import: views imports this module

    device = (device or "web")[:120]
    ip, ua = client_ip(request), user_agent(request)
    accept_open_invitations(user)
    had_sessions = AuthToken.objects.filter(user=user).exists()
    token = AuthToken.issue(user, device, method=method, ip=ip, user_agent=ua)
    if had_sessions and user.login_alerts and method != "demo":
        send_new_sign_in_alert(user, device=device, ua=ua, ip=ip, method=method)
    return Response({"token": token, "user": UserSerializer(user).data})
