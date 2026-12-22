#!/usr/bin/env bash
# Inicia o Dash Analytics no macOS ou Linux.
# Uso: ./iniciar.sh
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PORT:-3000}"

echo "========================================================"
echo " Dash Analytics — Gestão e Inteligência Financeira ML"
echo "========================================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERRO] Node.js não foi encontrado no seu sistema."
  echo "Por favor, instale o Node.js (versão LTS recomendada):"
  echo "  👉 https://nodejs.org/"
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERRO] npm não foi encontrado no PATH."
  exit 1
fi

if ! node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"; then
  echo "[ERRO] O app precisa do Node.js 22.13 ou mais novo. Instalado: $(node -v)."
  echo "Baixe a versão LTS em https://nodejs.org/"
  exit 1
fi
echo "✔ Node.js detectado: $(node -v)"

if [ ! -d "node_modules" ]; then
  echo "Instalando dependências na primeira execução (npm install)..."
  npm install
fi

mkdir -p data

export PORT="$PORT"

echo ""
echo "🚀 Iniciando servidor em http://localhost:$PORT"
echo "   (Pressione Ctrl+C a qualquer momento para encerrar)"
echo ""

# Tenta abrir o navegador dependendo do sistema operacional
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 2 && xdg-open "http://localhost:$PORT") >/dev/null 2>&1 &
elif command -v open >/dev/null 2>&1; then
  (sleep 2 && open "http://localhost:$PORT") >/dev/null 2>&1 &
fi

exec npm run dev
