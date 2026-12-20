FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN useradd --create-home --uid 10001 app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN mkdir -p /data/private_media /app/staticfiles && chown -R app:app /data /app
USER app
ENV PRIVATE_MEDIA_ROOT=/data/private_media
EXPOSE 8000
# Migrate, collect static files, then serve HTTP + WebSocket with Daphne.
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py collectstatic --noinput -v0 && daphne -b 0.0.0.0 -p 8000 config.asgi:application"]
