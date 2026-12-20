from django.urls import path

from . import views as v

W = "w/<slug:slug>/ai/"
urlpatterns = [
    path(W + "status/", v.StatusView.as_view()),
    path(W + "config/", v.ConfigView.as_view()),
    path(W + "catch-up/<int:cid>/", v.CatchUpView.as_view()),
    path(W + "thread-summary/<int:mid>/", v.ThreadSummaryView.as_view()),
    path(W + "ask/", v.AskView.as_view()),
    path(W + "replies/<int:cid>/", v.SmartRepliesView.as_view()),
    path(W + "rewrite/", v.RewriteView.as_view()),
]
