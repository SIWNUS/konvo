import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_asgi = get_asgi_application()

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402
from django.conf import settings  # noqa: E402
from django.urls import path  # noqa: E402

from apps.accounts.auth import OriginCheck, WebSocketTicketAuth  # noqa: E402
from apps.chat.realtime import EventsConsumer  # noqa: E402

application = ProtocolTypeRouter({
    "http": django_asgi,
    "websocket": OriginCheck(
        WebSocketTicketAuth(URLRouter([path("ws/", EventsConsumer.as_asgi())])),
        settings.WS_ALLOWED_ORIGINS,
    ),
})
