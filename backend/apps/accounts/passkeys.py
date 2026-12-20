"""Passkeys (WebAuthn): sign in with a fingerprint, face or device PIN, no email round trip.

The challenge lives in the cache for five minutes and is used once. We require user
verification, so a stolen laptop with an unlocked session isn't enough on its own."""
import json
import secrets

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from webauthn import (generate_authentication_options, generate_registration_options, options_to_json,
                      verify_authentication_response, verify_registration_response)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (AuthenticatorSelectionCriteria, PublicKeyCredentialDescriptor,
                                      ResidentKeyRequirement, UserVerificationRequirement)

from .agent import describe_agent
from .models import Passkey
from .signin import complete_sign_in, user_agent
from .views import AuthIPThrottle

CHALLENGE_TTL = 300
MAX_PASSKEYS = 10
BAD_PASSKEY = {"detail": "That passkey didn't work. Try again, or sign in with an email code."}


def _as_json(options) -> dict:
    return json.loads(options_to_json(options))


def _take(key: str):
    value = cache.get(key)
    cache.delete(key)  # a challenge is single use, pass or fail
    return value


@api_view(["GET"])
def passkey_list(request):
    return Response([
        {"id": p.id, "name": p.name, "synced": p.synced, "created_at": p.created_at, "last_used_at": p.last_used_at}
        for p in request.user.passkeys.order_by("-created_at")
    ])


@api_view(["DELETE"])
def passkey_delete(request, pk):
    deleted, _ = request.user.passkeys.filter(pk=pk).delete()
    return Response(status=status.HTTP_204_NO_CONTENT if deleted else status.HTTP_404_NOT_FOUND)


@api_view(["POST"])
def register_options(request):
    user = request.user
    if user.passkeys.count() >= MAX_PASSKEYS:
        return Response({"detail": f"You can keep up to {MAX_PASSKEYS} passkeys. Remove one first."},
                        status=status.HTTP_400_BAD_REQUEST)
    options = generate_registration_options(
        rp_id=settings.WEBAUTHN_RP_ID, rp_name=settings.PRODUCT_NAME,
        user_id=str(user.pk).encode(), user_name=user.email, user_display_name=user.name,
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED, user_verification=UserVerificationRequirement.REQUIRED),
        exclude_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(p.credential_id))
                             for p in user.passkeys.all()],
    )
    cache.set(f"webauthn:reg:{user.pk}", options.challenge, CHALLENGE_TTL)
    return Response(_as_json(options))


@api_view(["POST"])
def register_verify(request):
    challenge = _take(f"webauthn:reg:{request.user.pk}")
    credential = request.data.get("credential")
    if not challenge or not isinstance(credential, dict):
        return Response({"detail": "That took too long. Start again."}, status=status.HTTP_400_BAD_REQUEST)
    try:
        v = verify_registration_response(
            credential=credential, expected_challenge=challenge, expected_rp_id=settings.WEBAUTHN_RP_ID,
            expected_origin=settings.WEBAUTHN_ORIGINS, require_user_verification=True)
    except Exception:
        return Response({"detail": "Your device didn't confirm the passkey. Try again."},
                        status=status.HTTP_400_BAD_REQUEST)
    transports = (credential.get("response") or {}).get("transports") or []
    name = str(request.data.get("name") or "").strip()[:80] or describe_agent(user_agent(request))
    p = Passkey.objects.create(
        user=request.user, credential_id=bytes_to_base64url(v.credential_id), public_key=v.credential_public_key,
        sign_count=v.sign_count, name=name, synced=bool(v.credential_backed_up),
        transports=[t for t in transports if isinstance(t, str)][:6])
    return Response({"id": p.id, "name": p.name, "synced": p.synced, "created_at": p.created_at,
                     "last_used_at": None}, status=status.HTTP_201_CREATED)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthIPThrottle])
def login_options(request):
    """No email needed: the device offers whichever passkeys it holds for this site."""
    options = generate_authentication_options(
        rp_id=settings.WEBAUTHN_RP_ID, user_verification=UserVerificationRequirement.REQUIRED)
    challenge_id = secrets.token_urlsafe(16)
    cache.set(f"webauthn:auth:{challenge_id}", options.challenge, CHALLENGE_TTL)
    return Response({"challenge_id": challenge_id, "options": _as_json(options)})


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([AuthIPThrottle])
def login_verify(request):
    challenge = _take(f"webauthn:auth:{request.data.get('challenge_id', '')}")
    credential = request.data.get("credential")
    if not challenge or not isinstance(credential, dict):
        return Response(BAD_PASSKEY, status=status.HTTP_400_BAD_REQUEST)
    passkey = Passkey.objects.select_related("user").filter(credential_id=str(credential.get("id", ""))).first()
    if not passkey or not passkey.user.is_active:
        return Response(BAD_PASSKEY, status=status.HTTP_400_BAD_REQUEST)
    try:
        v = verify_authentication_response(
            credential=credential, expected_challenge=challenge, expected_rp_id=settings.WEBAUTHN_RP_ID,
            expected_origin=settings.WEBAUTHN_ORIGINS, credential_public_key=bytes(passkey.public_key),
            credential_current_sign_count=passkey.sign_count, require_user_verification=True)
    except Exception:
        return Response(BAD_PASSKEY, status=status.HTTP_400_BAD_REQUEST)
    passkey.sign_count, passkey.last_used_at = v.new_sign_count, timezone.now()
    passkey.save(update_fields=["sign_count", "last_used_at"])
    return complete_sign_in(request, passkey.user, "passkey", str(request.data.get("device", "")))
