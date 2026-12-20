"""
Tenant isolation lives here. Every workspace-scoped view resolves the caller's
membership through `WorkspaceView`, and anything outside that membership is a
404 (not a 403), so other tenants can't even confirm a workspace exists.
"""
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.views import APIView

from .models import Membership


def membership_for(user, slug) -> Membership:
    m = (Membership.objects.select_related("workspace")
         .filter(workspace__slug=slug, user=user, is_active=True).first())
    if m is None:
        raise NotFound("Workspace not found")
    return m


class WorkspaceView(APIView):
    """Base view for /api/w/<slug>/... routes. Sets self.membership and self.workspace."""

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.membership = membership_for(request.user, kwargs["slug"])
        self.workspace = self.membership.workspace

    def require_manager(self):
        if not self.membership.is_manager:
            raise PermissionDenied("Only workspace admins can do that.")

    def require_not_guest(self):
        if self.membership.role == Membership.GUEST:
            raise PermissionDenied("Guests can't do that.")
