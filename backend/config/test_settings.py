import os
import tempfile

os.environ.setdefault("SECRET_KEY", "test-secret")
os.environ.setdefault("DEBUG", "0")
os.environ.setdefault("SECURE_SSL_REDIRECT", "0")
os.environ.pop("REDIS_URL", None)
os.environ.pop("DATABASE_URL", None)

from .settings import *  # noqa: E402,F401,F403

# Fast by default (SQLite). CI also runs the suite on Postgres + pgvector:
#   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/konvo pytest
if os.environ.get("TEST_DATABASE_URL"):
    import dj_database_url
    DATABASES = {"default": dj_database_url.parse(os.environ["TEST_DATABASE_URL"])}
else:
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
PRIVATE_MEDIA_ROOT = Path(tempfile.mkdtemp(prefix="konvo-test-media-"))  # noqa: F405
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
