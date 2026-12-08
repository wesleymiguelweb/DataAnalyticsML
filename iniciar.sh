#!/usr/bin/env bash
# Inicia o Dash Analytics no seu computador (macOS/Linux), uso pessoal e sem custo.
#   ./iniciar.sh          só neste computador: http://localhost:8000 (sem senha)
#   ./iniciar.sh --rede   também no celular/notebook na mesma rede Wi-Fi, com login
set -euo pipefail
cd "$(dirname "$0")"
PORTA="${PORTA:-8000}"
REDE=0
[ "${1:-}" = "--rede" ] && REDE=1

PY="$(command -v python3 || command -v python || true)"
[ -n "$PY" ] || { echo "Python 3.11+ não encontrado."; exit 1; }
if [ ! -x .venv/bin/python ]; then
  echo "Criando o ambiente Python (.venv)..."
  "$PY" -m venv .venv
fi
if [ ! -f .venv/.requirements-instalados ] || [ requirements.txt -nt .venv/.requirements-instalados ]; then
  echo "Instalando as dependências Python..."
  .venv/bin/python -m pip install -r requirements.txt
  touch .venv/.requirements-instalados
fi

if [ ! -f dist/index.html ] || [ -n "$(find src frontend/contracts index.html package.json -newer dist/index.html -type f 2>/dev/null | head -1)" ]; then
  command -v npm >/dev/null || { echo "Node.js não encontrado (https://nodejs.org/)."; exit 1; }
  [ -d node_modules ] || npm ci --no-audit --no-fund
  echo "Compilando a interface..."
  npm run build
fi

export FRONTEND_DIST="$PWD/dist"
# Backup automático diário; aponte DASH_BACKUP_DIR para uma pasta sincronizada (Drive/OneDrive) para ter cópia fora da máquina.
export DASH_BACKUP_DIR="${DASH_BACKUP_DIR:-$PWD/data/backups}"
# Pasta de entrada: solte as exportações do Mercado Livre aqui; o app publica o que reconhece a cada 5 minutos.
export DASH_INBOX_DIR="${DASH_INBOX_DIR:-$PWD/data/entrada}"
export DASH_INBOX_INTERVAL_MINUTES="${DASH_INBOX_INTERVAL_MINUTES:-5}"
mkdir -p "$DASH_INBOX_DIR"
HOST=127.0.0.1
if [ "$REDE" = 1 ]; then
  HOST=0.0.0.0
  export APP_ENV=production SESSION_COOKIE_SECURE=false
  OPS="$(.venv/bin/python -c 'from backend.app.core.local_db import LocalStore; s = LocalStore(); s.initialize(); print(len(s.list_operators()))')"
  if [ "$OPS" = "0" ]; then
    read -r -s -p "Crie a senha do administrador (usuário admin, mínimo 8 caracteres): " DASH_ADMIN_PASSWORD; echo
    export DASH_ADMIN_PASSWORD
  fi
  echo "No celular, na mesma rede Wi-Fi: http://$(hostname -I 2>/dev/null | awk '{print $1}' || echo SEU-IP):$PORTA"
fi
echo "Dash Analytics em http://localhost:$PORTA  (Ctrl+C para parar)"
exec .venv/bin/python -m uvicorn backend.app.main:app --host "$HOST" --port "$PORTA"
