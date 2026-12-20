"""A pgvector column without the extra dependency. On SQLite it degrades to text, and nothing reads it there."""
from django.db import models


class EmbeddingField(models.Field):
    def __init__(self, *args, dimensions=768, **kwargs):
        self.dimensions = dimensions
        super().__init__(*args, **kwargs)

    def deconstruct(self):
        name, path, args, kwargs = super().deconstruct()
        kwargs["dimensions"] = self.dimensions
        return name, path, args, kwargs

    def db_type(self, connection):
        return f"vector({self.dimensions})" if connection.vendor == "postgresql" else "text"

    def get_prep_value(self, value):
        if value is None or isinstance(value, str):
            return value
        return "[" + ",".join(f"{float(x):.7g}" for x in value) + "]"

    def from_db_value(self, value, expression, connection):
        if value is None:
            return None
        if isinstance(value, str):
            return [float(x) for x in value.strip("[]").split(",") if x]
        return list(value)
