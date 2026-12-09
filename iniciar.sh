#!/usr/bin/env bash
# Inicia o Dash Analytics no seu computador (macOS/Linux), uso pessoal e sem custo.
#   ./iniciar.sh          só neste computador: http://localhost:8000 (sem senha)
#   ./iniciar.sh --rede   também no celular/notebook na mesma rede Wi-Fi, com login
set -euo pipefail
cd "$(dirname "$0")"
PORTA="${PORTA:-8000}"
REDE=0
[ "${1:-}" = "--rede" ] && REDE=1

# Python com pacote pronto (wheel) para todas as dependências: 3.12, 3.13 ou 3.14. O 3.15 ainda não tem
# pacote do pandas/numpy fixados (o pip tentaria compilar e falharia) e o 3.11 não serve para o numpy fixado.
python_suportado() {  # imprime a versão (ex.: 3.13) se o executável $1 for suportado
  local v
  v="$("$1" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null)" || return 1
  case "$v" in 3.12|3.13|3.14) echo "$v"; return 0 ;; *) return 1 ;; esac
}
PY=""
for c in python3.13 python3.14 python3.12 python3 python; do
  if command -v "$c" >/dev/null 2>&1 && python_suportado "$(command -v "$c")" >/dev/null; then PY="$(command -v "$c")"; break; fi
done
if [ -x .venv/bin/python ] && ! python_suportado .venv/bin/python >/dev/null; then
  echo "O ambiente .venv foi criado com um Python incompatível. Recriando..."
  rm -rf .venv
fi
if [ ! -x .venv/bin/python ]; then
  [ -n "$PY" ] || { echo "Não encontrei um Python 3.12, 3.13 ou 3.14 (o 3.15 ainda não tem pacotes prontos). Instale o 3.13 e rode de novo."; exit 1; }
  echo "Criando o ambiente Python (.venv) com o Python $(python_suportado "$PY")..."
  "$PY" -m venv .venv
fi
if [ ! -f .venv/.requirements-instalados ] || [ requirements.txt -nt .venv/.requirements-instalados ]; then
  echo "Instalando as dependências Python..."
  # --only-binary: só pacotes prontos, nunca compila do código-fonte.
  .venv/bin/python -m pip install --disable-pip-version-check --only-binary=:all: -r requirements.txt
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
