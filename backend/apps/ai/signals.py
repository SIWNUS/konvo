"""Keep embeddings honest: an edited or deleted message must not stay searchable by its old text."""
from django.db.models.signals import post_save
from django.dispatch import receiver

from apps.chat.models import Message


@receiver(post_save, sender=Message)
def drop_stale_embedding(sender, instance, created, update_fields=None, **kwargs):
    if created:
        return
    if update_fields is not None and not {"body", "deleted_at"} & set(update_fields):
        return
    from .models import MessageEmbedding
    MessageEmbedding.objects.filter(message_id=instance.id).delete()   # edits get re-embedded by the worker
