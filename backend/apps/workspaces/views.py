from django.conf import settings
from django.core.mail import send_mail
from django.db import transaction
from django.template.loader import render_to_string
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User

from .access import WorkspaceView
from .models import AuditLog, Invitation, Membership, Workspace, audit


class WorkspaceSerializer(serializers.ModelSerializer):
    class Meta:
        model = Workspace
        fields = ["id", "name", "slug", "plan", "auto_join_domain", "ai_enabled", "created_at"]
        read_only_fields = ["id", "slug", "plan", "created_at"]

    def validate_auto_join_domain(self, v):
        v = v.strip().lower().lstrip("@")
        # Public mail domains would let the whole internet join.
        if v in {"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "proton.me"}:
            raise serializers.ValidationError("Use your company's own domain.")
        return v


class MemberSerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(source="user.id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.name", read_only=True)
    avatar_url = serializers.CharField(source="user.avatar_url", read_only=True)
    status_text = serializers.CharField(source="user.status_text", read_only=True)
    last_seen_at = serializers.DateTimeField(source="user.last_seen_at", read_only=True)

    class Meta:
        model = Membership
        fields = ["user_id", "email", "name", "avatar_url", "status_text", "last_seen_at", "role", "title",
                  "is_active", "joined_at"]


def _payload(m: Membership):
    return {**WorkspaceSerializer(m.workspace).data, "role": m.role}


class WorkspaceListView(APIView):
    def get(self, request):
        ms = Membership.objects.select_related("workspace").filter(user=request.user, is_active=True)
        return Response([_payload(m) for m in ms.order_by("workspace__name")])

    def post(self, request):
        if settings.DEPLOY_MODE == "self_hosted":
            allowed = request.user.email in settings.BOOTSTRAP_ADMINS or not Workspace.objects.exists()
            if not allowed:
                raise PermissionDenied("This server hosts a single organisation.")
        s = WorkspaceSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        from apps.chat.services import create_default_channels
        with transaction.atomic():
            ws = s.save(created_by=request.user)
            m = Membership.objects.create(workspace=ws, user=request.user, role=Membership.OWNER)
            create_default_channels(ws, request.user)
            audit(ws, request.user, "workspace.create", ws.name)
        return Response(_payload(m), status=status.HTTP_201_CREATED)


class JoinableView(APIView):
    """Workspaces the user may join because of their email domain."""

    def get(self, request):
        domain = request.user.email.split("@")[-1]
        qs = Workspace.objects.filter(auto_join_domain=domain).exclude(memberships__user=request.user)
        return Response(WorkspaceSerializer(qs, many=True).data)


class JoinView(APIView):
    def post(self, request, slug):
        domain = request.user.email.split("@")[-1]
        ws = Workspace.objects.filter(slug=slug, auto_join_domain=domain).first()
        if not ws:
            return Response({"detail": "Workspace not found"}, status=404)
        m, created = Membership.objects.get_or_create(workspace=ws, user=request.user)
        if not m.is_active:
            raise PermissionDenied("An admin removed you from this workspace.")
        if created:
            from apps.chat.services import join_default_channels
            join_default_channels(ws, request.user)
            audit(ws, request.user, "member.join_by_domain", request.user.email)
        return Response(_payload(m))


class WorkspaceDetailView(WorkspaceView):
    def get(self, request, slug):
        return Response(_payload(self.membership))

    def patch(self, request, slug):
        self.require_manager()
        s = WorkspaceSerializer(self.workspace, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        audit(self.workspace, request.user, "workspace.update", "", **s.validated_data)
        return Response(_payload(self.membership))


class MemberListView(WorkspaceView):
    def get(self, request, slug):
        qs = self.workspace.memberships.select_related("user").order_by("user__display_name", "user__email")
        if not self.membership.is_manager:
            qs = qs.filter(is_active=True)
        return Response(MemberSerializer(qs, many=True).data)


class MemberDetailView(WorkspaceView):
    def patch(self, request, slug, user_id):
        self.require_manager()
        target = self.workspace.memberships.filter(user_id=user_id).first()
        if not target:
            return Response({"detail": "Member not found"}, status=404)
        role = request.data.get("role")
        active = request.data.get("is_active")
        if target.role == Membership.OWNER and self.membership.role != Membership.OWNER:
            raise PermissionDenied("Only an owner can change another owner.")
        if role == Membership.OWNER and self.membership.role != Membership.OWNER:
            raise PermissionDenied("Only an owner can make someone an owner.")
        if target.user_id == request.user.id and (role or active is False):
            raise ValidationError("You can't change your own role or remove yourself here.")
        if role:
            if role not in dict(Membership.ROLES):
                raise ValidationError("Unknown role")
            target.role = role
        if active is not None:
            target.is_active = bool(active)
        if "title" in request.data:
            target.title = str(request.data["title"])[:80]
        target.save()
        audit(self.workspace, request.user, "member.update", target.user.email, role=target.role, is_active=target.is_active)
        if active is False:
            from apps.chat.realtime import kick_user
            kick_user(self.workspace.id, target.user_id)
        return Response(MemberSerializer(target).data)


class InvitationListView(WorkspaceView):
    def get(self, request, slug):
        self.require_manager()
        qs = self.workspace.invitations.filter(accepted_at__isnull=True, expires_at__gt=timezone.now())
        return Response([{"id": i.id, "email": i.email, "role": i.role, "expires_at": i.expires_at} for i in qs])

    def post(self, request, slug):
        self.require_manager()
        emails = request.data.get("emails") or []
        role = request.data.get("role", Membership.MEMBER)
        if role == Membership.OWNER or role not in dict(Membership.ROLES):
            raise ValidationError("Invite as admin, member or guest.")
        if not isinstance(emails, list) or not 1 <= len(emails) <= 50:
            raise ValidationError("Send 1 to 50 emails.")
        field = serializers.EmailField()
        created = []
        for raw in emails:
            email = field.run_validation(str(raw).strip()).lower()
            existing = User.objects.filter(email=email).first()
            if existing and self.workspace.memberships.filter(user=existing, is_active=True).exists():
                continue
            inv, _ = Invitation.create_for(self.workspace, email, role, request.user)
            created.append({"id": inv.id, "email": email, "role": role})
            send_mail(
                subject=f"{request.user.name} invited you to {self.workspace.name}",
                message=render_to_string("email/invitation.txt", {
                    "inviter": request.user.name, "workspace": self.workspace.name,
                    "product": settings.PRODUCT_NAME, "app_url": settings.APP_URL,
                }),
                from_email=settings.DEFAULT_FROM_EMAIL, recipient_list=[email], fail_silently=True,
            )
            audit(self.workspace, request.user, "invitation.create", email, role=role)
        return Response(created, status=status.HTTP_201_CREATED)


class InvitationDetailView(WorkspaceView):
    def delete(self, request, slug, invitation_id):
        self.require_manager()
        deleted, _ = self.workspace.invitations.filter(id=invitation_id, accepted_at__isnull=True).delete()
        if deleted:
            audit(self.workspace, request.user, "invitation.revoke", str(invitation_id))
        return Response(status=status.HTTP_204_NO_CONTENT)


class AuditLogView(WorkspaceView):
    def get(self, request, slug):
        self.require_manager()
        qs = AuditLog.objects.filter(workspace=self.workspace).select_related("actor")[:200]
        return Response([
            {"id": a.id, "actor": a.actor.email if a.actor else None, "action": a.action,
             "target": a.target, "details": a.details, "created_at": a.created_at}
            for a in qs
        ])
