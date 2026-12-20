"""
Measure whether semantic search beats keyword search, using a real embedding model.

    python manage.py eval_retrieval --provider gemini --api-key AIza...
    (or set AI_PROVIDER / AI_API_KEY and run it with no flags)

It builds a throwaway workspace from apps/ai/eval/corpus.json, indexes it, asks each question both
ways, and reports how often the right message is in the top 5. Nothing it creates is kept.
"""
import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from apps.accounts.models import User
from apps.chat import services as chat
from apps.chat.models import Conversation
from apps.workspaces.models import Membership, Workspace

from ... import crypto, embeddings, services
from ...models import WorkspaceAIConfig

CORPUS = Path(__file__).resolve().parents[2] / "eval" / "corpus.json"


class Command(BaseCommand):
    help = "Compare keyword and hybrid (semantic) retrieval on a small labelled set."

    def add_arguments(self, parser):
        parser.add_argument("--provider", default=settings.AI_PROVIDER)
        parser.add_argument("--api-key", default=settings.AI_API_KEY)
        parser.add_argument("--k", type=int, default=5)

    def handle(self, *args, provider, api_key, k, **opts):
        if connection.vendor != "postgresql":
            raise CommandError("Semantic search needs Postgres with pgvector. Point DATABASE_URL at one.")
        if provider not in {"gemini", "openai"} or not api_key:
            raise CommandError("Give --provider gemini|openai and --api-key (or set AI_PROVIDER and AI_API_KEY).")
        data = json.loads(CORPUS.read_text())
        user = None
        ws = None
        try:
            with transaction.atomic():
                user = User.objects.create_user("eval-runner@eval.invalid", display_name="Eval Runner")
                ws = Workspace.objects.create(name="Retrieval eval", slug="retrieval-eval-tmp", created_by=user)
                Membership.objects.create(workspace=ws, user=user, role=Membership.OWNER)
                WorkspaceAIConfig.objects.create(workspace=ws, provider=provider, key_encrypted=crypto.encrypt(api_key),
                                                 key_hint=api_key[-4:], daily_call_limit=0)
                ws.refresh_from_db()
                channels, ids = {}, {}
                for m in data["messages"]:
                    if m["channel"] not in channels:
                        c = Conversation.objects.create(workspace=ws, kind="channel", name=m["channel"], created_by=user)
                        chat.add_members(c, [user], "admin")
                        channels[m["channel"]] = c
                    ids[m["id"]] = chat.post_message(channels[m["channel"]], user, m["text"])[0].id
                n, why = embeddings.embed_pending(ws)
                if why != "done":
                    raise CommandError(f"Indexing stopped after {n} messages ({why}). Check the key and model.")
                rows = []
                for q in data["questions"]:
                    kw = [x.id for x in services.keyword_ranked(user, ws, q["q"], limit=k)]
                    msgs, mode = services.retrieve(user, ws, q["q"], limit=k)
                    want = ids[q["expect"]]
                    rows.append((q, want in kw, want in [x.id for x in msgs], mode))
                transaction.set_rollback(True)            # keep nothing
        finally:
            pass

        self.stdout.write(f"\n{'question':<52} {'kind':<11} keyword  hybrid")
        for q, a, b, _ in rows:
            self.stdout.write(f"{q['q'][:51]:<52} {q['kind']:<11} {'hit' if a else '-':<8} {'hit' if b else '-'}")
        for kind in ("paraphrase", "keyword"):
            sel = [r for r in rows if r[0]["kind"] == kind]
            if sel:
                self.stdout.write(f"\n{kind:<11} hit@{k}: keyword {sum(r[1] for r in sel)}/{len(sel)}, "
                                  f"hybrid {sum(r[2] for r in sel)}/{len(sel)}")
        self.stdout.write(f"overall     hit@{k}: keyword {sum(r[1] for r in rows)}/{len(rows)}, hybrid {sum(r[2] for r in rows)}/{len(rows)}")
