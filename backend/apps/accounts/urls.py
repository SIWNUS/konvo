from django.urls import path

from . import devicelink, passkeys, views

urlpatterns = [
    path("config/", views.config),
    path("auth/request-code/", views.request_code),
    path("auth/verify-code/", views.verify_code),
    path("auth/verify-link/", views.verify_link),
    path("auth/logout/", views.logout),
    path("auth/sessions/", views.sessions),
    path("auth/sessions/<int:pk>/", views.session_detail),
    path("auth/ws-ticket/", views.ws_ticket),
    path("auth/passkeys/", passkeys.passkey_list),
    path("auth/passkeys/<int:pk>/", passkeys.passkey_delete),
    path("auth/passkeys/register/options/", passkeys.register_options),
    path("auth/passkeys/register/verify/", passkeys.register_verify),
    path("auth/passkeys/login/options/", passkeys.login_options),
    path("auth/passkeys/login/verify/", passkeys.login_verify),
    path("auth/link/start/", devicelink.link_start),
    path("auth/link/poll/", devicelink.link_poll),
    path("auth/link/lookup/", devicelink.link_lookup),
    path("auth/link/<str:public_id>/", devicelink.link_detail),
    path("me/", views.me),
]
