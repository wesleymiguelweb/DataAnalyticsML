"""Backups automáticos do SQLite no servidor.

Ativado por `DASH_BACKUP_DIR`. Um snapshot consistente é gravado na
inicialização e depois a cada `DASH_BACKUP_INTERVAL_HOURS` (padrão 24), mantendo
os `DASH_BACKUP_KEEP` mais recentes (padrão 14).

Backup no mesmo disco protege contra importação errada e corrupção lógica, não
contra perda do disco. Para isso, baixe o backup pela tela de Administração ou
copie a pasta para fora do servidor (ver docs/DEPLOY.md).
"""

from __future__ import annotations

import logging
import threading
from datetime import datetime
from pathlib import Path

from backend.app.core.local_db import LocalStore
from backend.app.core.runtime import backup_dir, backup_interval_hours, backup_keep

logger = logging.getLogger(__name__)
PREFIX = "app-"
SUFFIX = ".db"

_state: dict[str, str | None] = {"last_success": None, "last_error": None}
_thread: threading.Thread | None = None
_stop = threading.Event()


def _snapshots(directory: Path) -> list[Path]:
    return sorted(directory.glob(f"{PREFIX}*{SUFFIX}"))


def run_backup(store: LocalStore, directory: Path, keep: int) -> Path:
    stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
    target = store.backup_to(directory / f"{PREFIX}{stamp}{SUFFIX}")
    for old in _snapshots(directory)[:-keep]:
        old.unlink(missing_ok=True)
    return target


def _loop(store: LocalStore, directory: Path) -> None:
    interval = backup_interval_hours() * 3600
    while True:
        try:
            target = run_backup(store, directory, backup_keep())
            _state["last_success"] = datetime.now().astimezone().isoformat(timespec="seconds")
            _state["last_error"] = None
            logger.info("Backup automático gravado: %s", target.name)
        except Exception as error:  # registrar e tentar de novo no próximo ciclo
            _state["last_error"] = f"{type(error).__name__}: {error}"
            logger.exception("Falha no backup automático")
        if _stop.wait(interval):
            return


def start_scheduled_backups(store: LocalStore) -> bool:
    global _thread
    directory = backup_dir()
    if directory is None or (_thread is not None and _thread.is_alive()):
        return False
    directory.mkdir(parents=True, exist_ok=True)
    _stop.clear()
    _thread = threading.Thread(target=_loop, args=(store, directory), name="dash-backup", daemon=True)
    _thread.start()
    return True


def scheduled_backup_status() -> dict:
    directory = backup_dir()
    if directory is None:
        return {
            "enabled": False,
            "reason": "Defina DASH_BACKUP_DIR no servidor para gravar backups automáticos.",
        }
    snapshots = _snapshots(directory) if directory.exists() else []
    latest = snapshots[-1] if snapshots else None
    return {
        "enabled": True,
        "keep": backup_keep(),
        "interval_hours": backup_interval_hours(),
        "count": len(snapshots),
        "latest": latest.name if latest else None,
        "latest_bytes": latest.stat().st_size if latest else None,
        "last_success": _state["last_success"],
        "last_error": _state["last_error"],
    }
