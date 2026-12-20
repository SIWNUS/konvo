"""
Konvo settings. Every deploy-specific value comes from the environment;
nothing here needs editing to move between local, staging and production.
"""
from pathlib import Path
import os

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(key, default=None):
    return os.environ.get(key, default)


def env_bool(key, default=False):
    return str(env(key, str(default))).strip().lower() in {"1", "true", "yes", "on"}


def env_list(key, default=""):
    return [v.strip() for v in env(key, default).split(",") if v.strip()]


# ── Product ─────────────────────────────────────────────────────────────
PRODUCT_NAME = env("PRODUCT_NAME", "Konvo")
# "saas": anyone can sign up and create a workspace.
# "self_hosted": a single organisation; only invited emails (or BOOTSTRAP_ADMINS) can join.
DEPLOY_MODE = env("DEPLOY_MODE", "saas")
assert DEPLOY_MODE in {"saas", "self_hosted"}, "DEPLOY_MODE must be 'saas' or 'self_hosted'"
BOOTSTRAP_ADMINS = {e.lower() for e in env_list("BOOTSTRAP_ADMINS")}
# Demo mode lets reviewers sign in as seeded demo users with code 000000.
# Only for public demos: it applies to the demo email domain only, and never set it on a real deployment.
DEMO_MODE = env_bool("DEMO_MODE", False)
DEMO_EMAIL_DOMAIN = env("DEMO_EMAIL_DOMAIN", "demo.konvo.local")
# Where the web app lives; used in invitation emails.
APP_URL = env("APP_URL", "http://localhost:5173")

# ── Core ────────────────────────────────────────────────────────────────
DEBUG = env_bool("DEBUG", False)
SECRET_KEY = env("SECRET_KEY") or ("dev-only-insecure-key" if DEBUG else None)
if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY must be set when DEBUG is off")

ALLOWED_HOSTS = env_list("ALLOWED_HOSTS", "localhost,127.0.0.1")
# Web origin plus the origins Capacitor and Electron use.
CORS_ALLOWED_ORIGINS = env_list(
    "CORS_ALLOWED_ORIGINS",
    "http://localhost:5173,http://127.0.0.1:5173,capacitor://localhost,https://localhost",
)
CORS_ALLOW_CREDENTIALS = False  # bearer tokens, not cookies
# Browser origins allowed to open the WebSocket (a ticket is still required).
WS_ALLOWED_ORIGINS = env_list("WS_ALLOWED_ORIGINS", ",".join(CORS_ALLOWED_ORIGINS))
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", "")
# Django admin is for the operator only; move it off the default path in production.
ADMIN_ENABLED = env_bool("ADMIN_ENABLED", True)
ADMIN_PATH = env("ADMIN_PATH", "admin/")

INSTALLED_APPS = [
    "daphne",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "channels",
    "apps.accounts",
    "apps.workspaces",
    "apps.chat",
    "apps.ai",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [{
    "BACKEND": "django.template.backends.django.DjangoTemplates",
    "DIRS": [BASE_DIR / "templates"],
    "APP_DIRS": True,
    "OPTIONS": {"context_processors": [
        "django.template.context_processors.request",
        "django.contrib.auth.context_processors.auth",
        "django.contrib.messages.context_processors.messages",
    ]},
}]

# ── Data ────────────────────────────────────────────────────────────────
# Postgres in every real deployment (needed later for pgvector / AI search).
# Falls back to SQLite so tests and quick demos need no database server.
DATABASES = {
    "default": dj_database_url.config(
        default=f"sqlite:///{BASE_DIR / 'db.sqlite3'}", conn_max_age=60,
    )
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "accounts.User"

REDIS_URL = env("REDIS_URL", "")
if REDIS_URL:
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": REDIS_URL}}
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels_redis.core.RedisChannelLayer", "CONFIG": {"hosts": [REDIS_URL]}}}
else:  # single-process dev/test only
    CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}

# ── API ─────────────────────────────────────────────────────────────────
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["apps.accounts.auth.BearerTokenAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": env("THROTTLE_ANON", "60/min"),
        "user": env("THROTTLE_USER", "600/min"),
        "login_code_email": env("THROTTLE_LOGIN_EMAIL", "5/hour"),
        "login_code_ip": env("THROTTLE_LOGIN_IP", "20/hour"),
        "message_send": env("THROTTLE_MESSAGES", "120/min"),
        "ai": env("THROTTLE_AI", "20/min"),
        "ai_config": env("THROTTLE_AI_CONFIG", "10/hour"),
        "auth_ip": env("THROTTLE_AUTH_IP", "120/hour"),
        "link_start": env("THROTTLE_LINK_START", "30/hour"),
        "link_poll": env("THROTTLE_LINK_POLL", "60/min"),
        "link_approve": env("THROTTLE_LINK_APPROVE", "30/hour"),
    },
    # How many reverse proxies sit in front (nginx = 1; Caddy + nginx = 2). Without this,
    # DRF trusts the whole X-Forwarded-For header and anyone can dodge rate limits by forging it.
    "NUM_PROXIES": int(env("NUM_PROXIES", "1")),
    "EXCEPTION_HANDLER": "rest_framework.views.exception_handler",
}

AUTH_TOKEN_TTL_DAYS = int(env("AUTH_TOKEN_TTL_DAYS", "30"))
LOGIN_CODE_TTL_MINUTES = int(env("LOGIN_CODE_TTL_MINUTES", "10"))
LOGIN_CODE_MAX_ATTEMPTS = int(env("LOGIN_CODE_MAX_ATTEMPTS", "5"))
DEVICE_LINK_TTL_SECONDS = int(env("DEVICE_LINK_TTL_SECONDS", "180"))

# Passkeys are bound to a domain (the "relying party"). Changing it later orphans every
# passkey, so set it once to your real domain. Native shells can't use it; they use email codes.
from urllib.parse import urlparse as _urlparse  # noqa: E402

WEBAUTHN_RP_ID = env("WEBAUTHN_RP_ID", _urlparse(APP_URL).hostname or "localhost")
WEBAUTHN_ORIGINS = env_list("WEBAUTHN_ORIGINS") or sorted({
    APP_URL.rstrip("/"),
    *[o for o in CORS_ALLOWED_ORIGINS if o.startswith("http") and _urlparse(o).hostname == WEBAUTHN_RP_ID],
})

# ── AI assistant ────────────────────────────────────────────────────────
# The platform's own AI account, used by workspaces that haven't added a key (the free demo).
# AI_PROVIDER: "" (off), "gemini", "anthropic", or "openai" (any OpenAI-compatible API:
# OpenAI, Groq, Together, or a local Ollama / LM Studio for fully on-prem installs).
AI_PROVIDER = env("AI_PROVIDER", "")
AI_API_KEY = env("AI_API_KEY", "")
AI_BASE_URL = env("AI_BASE_URL", "")          # e.g. http://localhost:11434/v1 for Ollama
AI_MODEL = env("AI_MODEL", "")
AI_TIMEOUT_SECONDS = int(env("AI_TIMEOUT_SECONDS", "60"))

# Semantic search (Ask). Postgres + pgvector only; SQLite falls back to keyword search.
# Changing the dimension later means re-embedding everything, so pick once.
AI_EMBED_MODEL = env("AI_EMBED_MODEL", "")    # default per provider, e.g. gemini-embedding-001
AI_EMBED_DIM = int(env("AI_EMBED_DIM", "768"))

# Limits that protect the platform's own AI bill. Workspaces with their own key are not
# bound by these (they set their own daily cap in workspace settings).
AI_PLATFORM_DAILY_CALLS = int(env("AI_PLATFORM_DAILY_CALLS", "60"))
AI_PLATFORM_DAILY_EMBEDS = int(env("AI_PLATFORM_DAILY_EMBEDS", "1500"))

# Workspace API keys are stored encrypted. Use a dedicated Fernet key in production so that
# rotating SECRET_KEY doesn't make every saved key unreadable:
#   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
AI_KEY_ENCRYPTION_KEY = env("AI_KEY_ENCRYPTION_KEY", "")

# ── Files ───────────────────────────────────────────────────────────────
# Uploads live outside any public URL; they are only served through an
# authenticated view that checks conversation membership.
PRIVATE_MEDIA_ROOT = Path(env("PRIVATE_MEDIA_ROOT", str(BASE_DIR / "private_media")))
MAX_UPLOAD_MB = int(env("MAX_UPLOAD_MB", "25"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 5 * 1024 * 1024
BLOCKED_UPLOAD_EXTENSIONS = set(env_list(
    "BLOCKED_UPLOAD_EXTENSIONS",
    "exe,msi,bat,cmd,com,scr,pif,vbs,vbe,js,jse,wsf,wsh,ps1,psm1,sh,jar,apk,app,dll,cpl,hta,reg,lnk,iso,html,htm,svg",
))

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# ── Email ───────────────────────────────────────────────────────────────
EMAIL_BACKEND = env("EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = env("EMAIL_HOST", "localhost")
EMAIL_PORT = int(env("EMAIL_PORT", "25"))
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", False)
DEFAULT_FROM_EMAIL = env("DEFAULT_FROM_EMAIL", f"{PRODUCT_NAME} <no-reply@localhost>")

# ── Security headers (on when not DEBUG) ────────────────────────────────
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "same-origin"
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = env_bool("SECURE_SSL_REDIRECT", True)
    SECURE_HSTS_SECONDS = int(env("SECURE_HSTS_SECONDS", "31536000"))
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": "[{asctime}] {levelname} {name}: {message}", "style": "{"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
}
