# Imagem de produção do Dash Analytics: interface React compilada + API FastAPI na mesma origem.
# Guia completo: docs/DEPLOY.md

# --- Estágio 1: interface (Vite) -------------------------------------------------
FROM node:22-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public ./public
COPY src ./src
COPY frontend/contracts ./frontend/contracts
RUN npm run build

# --- Estágio 2: API -------------------------------------------------------------
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    TZ=America/Sao_Paulo \
    APP_ENV=production \
    LOCAL_DB_PATH=/var/data/app.db \
    DASH_BACKUP_DIR=/var/data/backups \
    FRONTEND_DIST=/app/dist \
    PORT=8000 \
    FORWARDED_ALLOW_IPS=*

# tzdata: "hoje" e o mês corrente seguem o horário de Brasília, não UTC.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tzdata \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt ./
RUN pip install -r requirements.txt

RUN useradd --system --uid 10001 --home-dir /app --shell /usr/sbin/nologin dash \
 && mkdir -p /var/data \
 && chown dash:dash /var/data

COPY backend ./backend
COPY metrics ./metrics
COPY scripts/__init__.py scripts/backup_db.py ./scripts/
COPY --from=web /build/dist ./dist
COPY deploy/entrypoint.sh /usr/local/bin/dash-entrypoint
RUN chmod 0755 /usr/local/bin/dash-entrypoint

VOLUME ["/var/data"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT', '8000'), timeout=4)"

ENTRYPOINT ["dash-entrypoint"]
# Um worker só: o banco é SQLite e o limite de tentativas de login vive na memória do processo.
CMD ["sh", "-c", "exec uvicorn backend.app.main:app --host 0.0.0.0 --port \"${PORT}\" --workers 1 --proxy-headers --forwarded-allow-ips \"${FORWARDED_ALLOW_IPS}\" --timeout-keep-alive 30"]
