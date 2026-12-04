# Estágio 1: build da interface. O Vite grava em ../backend/static (ver frontend/vite.config.ts).
FROM node:22-slim AS web
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Estágio 2: API Python, com a interface já compilada em static/.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 ML_STATE_DIR=/var/data/state
WORKDIR /app/backend
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=web /src/backend/static ./static
RUN mkdir -p /var/data
# Sem USER: o disco montado pelo Render em /var/data precisa ser gravável pelo processo.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
