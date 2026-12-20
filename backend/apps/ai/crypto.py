"""Workspace API keys are encrypted at rest. A database dump alone must not reveal them."""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


def _fernet() -> Fernet:
    key = settings.AI_KEY_ENCRYPTION_KEY
    if not key:
        # Derived from SECRET_KEY so it works out of the box. Set AI_KEY_ENCRYPTION_KEY in production.
        key = base64.urlsafe_b64encode(hashlib.sha256(b"konvo-ai-keys:" + settings.SECRET_KEY.encode()).digest()).decode()
    return Fernet(key.encode() if isinstance(key, str) else key)


def encrypt(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        return ""     # the encryption key changed; the admin has to enter the key again
