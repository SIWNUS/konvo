from django.urls import path

from . import views as v

W = "w/<slug:slug>/"
urlpatterns = [
    path(W + "conversations/", v.ConversationListView.as_view()),
    path(W + "channels/", v.ChannelBrowseView.as_view()),
    path(W + "dms/", v.DirectMessageView.as_view()),
    path(W + "conversations/<int:cid>/", v.ConversationDetailView.as_view()),
    path(W + "conversations/<int:cid>/join/", v.ConversationJoinView.as_view()),
    path(W + "conversations/<int:cid>/leave/", v.ConversationLeaveView.as_view()),
    path(W + "conversations/<int:cid>/members/", v.ConversationMembersView.as_view()),
    path(W + "conversations/<int:cid>/members/<int:user_id>/", v.ConversationMemberDetailView.as_view()),
    path(W + "conversations/<int:cid>/me/", v.MyConversationSettingsView.as_view()),
    path(W + "conversations/<int:cid>/read/", v.MarkReadView.as_view()),
    path(W + "conversations/<int:cid>/messages/", v.MessageListView.as_view()),
    path(W + "conversations/<int:cid>/pins/", v.PinnedListView.as_view()),
    path(W + "messages/<int:mid>/", v.MessageDetailView.as_view()),
    path(W + "messages/<int:mid>/thread/", v.ThreadView.as_view()),
    path(W + "messages/<int:mid>/follow/", v.ThreadFollowView.as_view()),
    path(W + "messages/<int:mid>/reactions/", v.ReactionView.as_view()),
    path(W + "messages/<int:mid>/pin/", v.PinView.as_view()),
    path(W + "mentions/", v.MentionsView.as_view()),
    path(W + "threads/", v.ThreadsInboxView.as_view()),
    path(W + "search/", v.SearchView.as_view()),
    path(W + "presence/", v.PresenceView.as_view()),
    path(W + "files/", v.FileUploadView.as_view()),
    path(W + "files/<int:file_id>/", v.FileDownloadView.as_view()),
]
