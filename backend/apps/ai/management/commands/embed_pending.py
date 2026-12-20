"""Index messages for semantic search. Run once to backfill, or with --loop as a background worker."""
import time

from django.core.management.base import BaseCommand

from apps.workspaces.models import Workspace

from ...embeddings import embed_pending
from ...providers import get_embedder


class Command(BaseCommand):
    help = "Embed messages that don't have a vector yet (or have one from a different model)."

    def add_arguments(self, parser):
        parser.add_argument("--workspace", help="Only this workspace slug")
        parser.add_argument("--loop", action="store_true", help="Keep running, checking every --interval seconds")
        parser.add_argument("--interval", type=int, default=20)

    def handle(self, *args, **opts):
        while True:
            qs = Workspace.objects.filter(ai_enabled=True)
            if opts["workspace"]:
                qs = qs.filter(slug=opts["workspace"])
            for ws in qs:
                if get_embedder(ws) is None:
                    continue
                n, why = embed_pending(ws)
                if n or why not in {"done", "unavailable"}:
                    self.stdout.write(f"{ws.slug}: embedded {n}, stopped: {why}")
            if not opts["loop"]:
                return
            time.sleep(opts["interval"])
