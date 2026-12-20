"""python manage.py seed_demo — a believable workspace for screenshots and live demos."""
from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.accounts.models import User
from apps.chat import services
from apps.chat.models import Conversation
from apps.workspaces.models import Membership, Workspace

PEOPLE = [
    ("maya", "Maya Raman", "Product lead", Membership.OWNER),
    ("arjun", "Arjun Mehta", "Backend engineer", Membership.ADMIN),
    ("lena", "Lena Fischer", "Designer", Membership.MEMBER),
    ("kofi", "Kofi Mensah", "Frontend engineer", Membership.MEMBER),
    ("sara", "Sara Lindqvist", "Customer success", Membership.MEMBER),
    ("omar", "Omar Haddad", "Contractor", Membership.GUEST),
]


class Command(BaseCommand):
    help = "Create a demo workspace with people, channels, threads and mentions."

    def add_arguments(self, parser):
        parser.add_argument("--reset", action="store_true", help="Delete the demo workspace first")

    @transaction.atomic
    def handle(self, *args, reset=False, **opts):
        domain = settings.DEMO_EMAIL_DOMAIN
        if reset:
            Workspace.objects.filter(slug="northwind").delete()
            User.objects.filter(email__endswith="@" + domain).delete()
        if Workspace.objects.filter(slug="northwind").exists():
            self.stdout.write("Demo workspace already exists (use --reset to rebuild).")
            return

        users = {}
        for handle, name, title, _ in PEOPLE:
            users[handle] = User.objects.get_or_create(email=f"{handle}@{domain}",
                                                       defaults={"display_name": name})[0]
        maya = users["maya"]
        ws = Workspace.objects.create(name="Northwind Labs", slug="northwind", created_by=maya, plan="pro")
        for handle, _, title, role in PEOPLE:
            Membership.objects.create(workspace=ws, user=users[handle], role=role, title=title)
        services.create_default_channels(ws, maya)
        for handle, *_ in PEOPLE[1:]:
            services.join_default_channels(ws, users[handle])

        def channel(name, topic, members, private=False, restricted=False):
            c = Conversation.objects.create(workspace=ws, kind="channel", name=name, topic=topic,
                                            is_private=private, posting_restricted=restricted, created_by=maya)
            services.add_members(c, [maya], "admin")
            services.add_members(c, [users[m] for m in members])
            return c

        def say(conv, who, text, **kw):
            return services.post_message(conv, users[who], text, **kw)[0]

        u = lambda h: f"<@{users[h].id}>"  # noqa: E731
        general = ws.conversations.get(name="general")
        eng = channel("engineering", "Builds, deploys and code review", ["arjun", "kofi", "lena"])
        design = channel("design", "Work in progress, critiques welcome", ["lena", "kofi", "sara"])
        news = channel("announcements", "Company news — admins post here", ["arjun", "lena", "kofi", "sara", "omar"],
                       restricted=True)
        channel("leadership", "Private: planning and hiring", ["arjun"], private=True)

        say(news, "maya", "Welcome to Northwind Labs on Konvo 🎉 Threads are on: hover any message and hit Reply.")
        say(general, "sara", "Morning all! Acme renewed for another year 🙌")
        r = say(general, "maya", f"Huge, thanks {u('sara')}! Can we get a quick note on what tipped it?")
        say(general, "sara", "Mostly the faster onboarding and the audit log.", parent_id=r.id)
        say(general, "arjun", "Audit log was a weekend hack, glad it paid off 😄", parent_id=r.id)

        root = say(eng, "arjun", "Plan for Thursday's release: migrate presence to Redis, then ship threads v2. Objections?")
        say(eng, "kofi", "Sounds good. I'll take the thread panel polish.", parent_id=root.id)
        say(eng, "lena", f"{u('kofi')} I've updated the reply composer spacing in Figma.", parent_id=root.id)
        say(eng, "arjun", "Locked in. Release notes going out Thursday 5pm.", parent_id=root.id, also_in_channel=True)
        say(eng, "kofi", f"{u('arjun')} PR #482 is ready for review — cursor pagination for message history.")

        say(design, "lena", "New empty-state illustrations are up for review 👀")
        d = say(design, "sara", "Customers keep asking for a compact message density. Is that on the roadmap?")
        say(design, "lena", "Yes — sketching it this week.", parent_id=d.id)

        dm, _ = services.get_or_create_dm(ws, [maya, users["arjun"]])
        say(dm, "arjun", "Have 10 minutes after standup to talk hiring?")
        say(dm, "maya", "Sure, grab me then.")
        q = say(dm, "arjun", "Also — the backend candidate from Pune wants to start on the 6th. OK to send the offer?")
        say(dm, "maya", "Yes, go ahead. Copy Sara so onboarding is ready.", quote_id=q.id)

        dm2, _ = services.get_or_create_dm(ws, [maya, users["sara"]])
        say(dm2, "sara", "Is the Acme invoice going out today?")
        q2 = say(dm2, "maya", "Yes, once they confirm the PO number")
        say(dm2, "sara", "Confirmed just now: PO-20419 👍", quote_id=q2.id)
        say(dm2, "sara", "Sending it at 5.")

        trio, _ = services.get_or_create_dm(ws, [users["lena"], users["kofi"], maya])
        say(trio, "lena", "Can we review the mobile chat list tomorrow at 11?")
        say(trio, "kofi", "Works for me")

        self.stdout.write(self.style.SUCCESS(
            f"Demo workspace 'northwind' ready. Sign in as maya@{domain} (code 000000 when DEMO_MODE=1)."))
