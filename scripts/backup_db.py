"""Backup consistente do banco do Dash Analytics pela linha de comando.

Uso (dentro do container ou do servidor):

    python -m scripts.backup_db /var/data/backups --keep 30

Lê o banco de `LOCAL_DB_PATH`. Usa a API de backup online do SQLite, então pode
rodar com o app no ar. Pensado para cron/agendador do servidor e para copiar a
pasta de backups para fora da máquina.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from backend.app.core.backups import run_backup
from backend.app.core.local_db import LocalStore


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("directory", type=Path, help="Pasta de destino dos backups")
    parser.add_argument("--keep", type=int, default=30, help="Quantos backups manter (padrão 30)")
    args = parser.parse_args()
    target = run_backup(LocalStore(), args.directory, max(1, args.keep))
    print(f"Backup gravado em {target}")


if __name__ == "__main__":
    main()
