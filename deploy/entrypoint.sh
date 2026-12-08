#!/bin/sh
# Garante que o disco persistente seja gravável e roda o app sem privilégio de root.
# Alguns provedores montam o disco como root; outros já iniciam o container sem root.
set -eu
DATA_DIR="$(dirname "${LOCAL_DB_PATH:-/var/data/app.db}")"
mkdir -p "$DATA_DIR" 2>/dev/null || true
if [ "$(id -u)" = "0" ]; then
  chown -R dash:dash "$DATA_DIR" 2>/dev/null || true
  if [ -n "${DASH_BACKUP_DIR:-}" ]; then
    mkdir -p "$DASH_BACKUP_DIR" && chown -R dash:dash "$DASH_BACKUP_DIR" 2>/dev/null || true
  fi
  # Troca para o usuário "dash" com o próprio Python (não depende de gosu/setpriv na imagem).
  exec python -c 'import os, pwd, sys
user = pwd.getpwnam("dash")
os.setgroups([])
os.setgid(user.pw_gid)
os.setuid(user.pw_uid)
os.environ["HOME"] = user.pw_dir
os.execvp(sys.argv[1], sys.argv[1:])' "$@"
fi
exec "$@"
