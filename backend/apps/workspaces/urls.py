from django.urls import path

from . import views as v

urlpatterns = [
    path("workspaces/", v.WorkspaceListView.as_view()),
    path("workspaces/joinable/", v.JoinableView.as_view()),
    path("workspaces/<slug:slug>/join/", v.JoinView.as_view()),
    path("w/<slug:slug>/", v.WorkspaceDetailView.as_view()),
    path("w/<slug:slug>/members/", v.MemberListView.as_view()),
    path("w/<slug:slug>/members/<int:user_id>/", v.MemberDetailView.as_view()),
    path("w/<slug:slug>/invitations/", v.InvitationListView.as_view()),
    path("w/<slug:slug>/invitations/<int:invitation_id>/", v.InvitationDetailView.as_view()),
    path("w/<slug:slug>/audit/", v.AuditLogView.as_view()),
]
