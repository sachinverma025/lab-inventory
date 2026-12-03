# ---------------------------------------------------------------------------
# Stage 1: build the React frontend into static files (frontend/dist).
# Node is only needed at build time, so it never ships in the final image.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2: the Python API, which also serves the built frontend.
# One container = one process = simple to run on any VPS or PaaS.
# ---------------------------------------------------------------------------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    LABINV_DATA_DIR=/data \
    LABINV_FRONTEND_DIST=/app/frontend/dist
WORKDIR /app/backend

# Install dependencies first so code changes don't redo this slow layer.
COPY backend/requirements.txt ./
RUN pip install -r requirements.txt

COPY backend/ ./
COPY --from=web /web/dist /app/frontend/dist

# Run as a normal user, never root. /data holds photos, backups (and SQLite if used).
RUN useradd --create-home --uid 1000 labinv && mkdir -p /data && chown labinv:labinv /data
USER labinv
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=4)" || exit 1

# Migrations run automatically at startup (see app/main.py lifespan).
# One worker is plenty for a lab team and keeps the auto-backup thread single.
# FORWARDED_ALLOW_IPS = the reverse proxy we trust for the real client IP.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips=\"${FORWARDED_ALLOW_IPS:-127.0.0.1}\""]
