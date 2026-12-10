"""Pasta de entrada: solte as exportações do Mercado Livre numa pasta e o app publica o que reconhece.

Funciona quando o app roda no mesmo computador da pasta (uso pessoal com ``iniciar``). A pasta padrão é
``data/entrada`` (``DASH_INBOX_DIR`` muda); hospedado na nuvem, ela só existe se for configurada, porque o servidor
não enxerga o computador de quem usa.

Para cada arquivo .xlsx da pasta (sem entrar em subpastas):

- reconhecido e publicável → publica pelo mesmo caminho da tela (prévia + publicação, mesmas regras de
  sobreposição e de quarentena) e move para ``processados/AAAA-MM/``;
- conhecido mas não usado pelo app → move para ``nao-usados/`` com um ``.motivo.txt`` ao lado;
- erro de leitura ou publicação recusada (ex.: período de Ads sobreposto) → ``com-erro/`` com o motivo.

O mesmo arquivo publicado de novo não duplica nada (lote pelo hash). Arquivos abertos no Excel (``~$...``) e
arquivos alterados há menos de 10 segundos (ainda sendo copiados) ficam para a próxima vez. O arquivo original não é
alterado: só muda de pasta. A pasta guarda planilhas com dados de clientes; ela fica fora do Git (.gitignore).
"""

from __future__ import annotations

import json
import logging
import shutil
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_reports_service as service

logger = logging.getLogger(__name__)

DONE, UNUSED, FAILED = "processados", "nao-usados", "com-erro"
SETTLE_SECONDS = 10
HISTORY_FILE = ".historico.jsonl"
HISTORY_KEEP = 200
SUFFIXES = (".xlsx", ".xlsm")

_lock = threading.Lock()
_state: dict[str, Any] = {"last_run": None, "last_results": [], "last_error": None}
_thread: threading.Thread | None = None
_stop = threading.Event()


def pending_files(directory: Path) -> list[Path]:
    if not directory.is_dir():
        return []
    return sorted(
        p for p in directory.iterdir()
        if p.is_file() and p.suffix.lower() in SUFFIXES and not p.name.startswith(("~$", "."))
    )


def _unique(target_dir: Path, name: str) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    candidate = target_dir / name
    stem, suffix, n = candidate.stem, candidate.suffix, 1
    while candidate.exists():
        n += 1
        candidate = target_dir / f"{stem} ({n}){suffix}"
    return candidate


def _move(path: Path, target_dir: Path, reason: str | None = None) -> Path:
    target = _unique(target_dir, path.name)
    shutil.move(str(path), str(target))
    if reason:
        target.with_name(target.name + ".motivo.txt").write_text(reason + "\n", encoding="utf-8")
    return target


def _record(directory: Path, results: list[dict[str, Any]]) -> None:
    history = directory / HISTORY_FILE
    lines = history.read_text(encoding="utf-8").splitlines() if history.exists() else []
    lines.extend(json.dumps(r, ensure_ascii=False) for r in results)
    history.write_text("\n".join(lines[-HISTORY_KEEP:]) + "\n", encoding="utf-8")


def history(directory: Path, limit: int = 30) -> list[dict[str, Any]]:
    path = directory / HISTORY_FILE
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines()[-limit:]:
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return list(reversed(out))


def process_file(store: LocalStore, path: Path, directory: Path, *, workspace_id: str, profile_id: str,
                 principal_id: str) -> dict[str, Any]:
    started = datetime.now(UTC).isoformat(timespec="seconds")
    base = {"file": path.name, "at": started}
    try:
        content = path.read_bytes()
        if len(content) > service.MAX_BYTES:
            raise service.MlReportError(f"Arquivo acima de {service.MAX_BYTES // (1024 * 1024)} MB.")
        kind = service.detect(content, path.name)
        if kind is None:
            info = service.unrecognized(content, path.name)
            moved = _move(path, directory / UNUSED, info["message"])
            return {**base, "status": "nao_usado", "label": info.get("recognized_as") or "Não reconhecido",
                    "message": info["message"], "moved_to": str(moved.relative_to(directory))}
        preview = service.preview(content, path.name, store, workspace_id, profile_id)
        if preview.get("needs"):
            # A pasta não tem como perguntar: o arquivo tratado sem período vai pela tela, que pergunta.
            message = f"{preview['message']} Publique este arquivo pela tela Importar relatórios, que pede esse dado."
            moved = _move(path, directory / FAILED, message)
            return {**base, "status": "erro", "label": preview.get("label"), "message": message,
                    "moved_to": str(moved.relative_to(directory))}
        if preview.get("blocking"):
            moved = _move(path, directory / FAILED, preview["blocking"])
            return {**base, "status": "erro", "label": preview.get("label"), "message": preview["blocking"],
                    "moved_to": str(moved.relative_to(directory))}
        result = service.commit(store, content, path.name, workspace_id=workspace_id, profile_id=profile_id,
                                principal_id=principal_id)
        month = datetime.now().astimezone().strftime("%Y-%m")
        moved = _move(path, directory / DONE / month)
        period = result.get("period") or preview.get("period") or {}
        message = ("Já estava publicado; nada mudou." if result.get("idempotent")
                   else f"{result.get('rows_valid')} linhas publicadas de {period.get('from')} a {period.get('to')}.")
        return {**base, "status": "publicado", "label": preview.get("label"), "kind": result.get("kind"),
                "batch_id": result.get("batch_id"), "idempotent": bool(result.get("idempotent")), "message": message,
                "warnings": (preview.get("warnings") or [])[:4], "moved_to": str(moved.relative_to(directory))}
    except service.READ_ERRORS as error:
        failed = _move(path, directory / FAILED, str(error)) if path.exists() else None
        return {**base, "status": "erro", "label": None, "message": str(error),
                "moved_to": str(failed.relative_to(directory)) if failed else None}
    except Exception as error:  # arquivo corrompido não pode derrubar a varredura: registra e segue
        logger.exception("Falha ao processar %s", path.name)
        message = f"Não foi possível ler o arquivo ({type(error).__name__}). Exporte de novo do Mercado Livre."
        failed = _move(path, directory / FAILED, message) if path.exists() else None
        return {**base, "status": "erro", "label": None, "message": message,
                "moved_to": str(failed.relative_to(directory)) if failed else None}


def sync(store: LocalStore, directory: Path, *, workspace_id: str, profile_id: str, principal_id: str) -> dict[str, Any]:
    """Processa a pasta uma vez. Uma varredura por vez (a automática e o botão não se atropelam)."""
    if not _lock.acquire(blocking=False):
        return {"status": "ocupado", "message": "Uma sincronização já está em andamento.", "results": []}
    try:
        directory.mkdir(parents=True, exist_ok=True)
        now = time.time()
        results, waiting = [], []
        for path in pending_files(directory):
            if now - path.stat().st_mtime < SETTLE_SECONDS:
                waiting.append(path.name)
                continue
            results.append(process_file(store, path, directory, workspace_id=workspace_id, profile_id=profile_id,
                                        principal_id=principal_id))
        if results:
            _record(directory, results)
        _state.update(last_run=datetime.now(UTC).isoformat(timespec="seconds"), last_results=results, last_error=None)
        return {"status": "ok", "results": results, "waiting": waiting}
    finally:
        _lock.release()


def status(directory: Path | None) -> dict[str, Any]:
    if directory is None:
        return {"enabled": False, "reason": "Pasta de entrada desligada (defina DASH_INBOX_DIR no servidor para usar)."}
    return {
        "enabled": True,
        "path": str(directory.resolve()),
        "pending": [p.name for p in pending_files(directory)],
        "last_run": _state["last_run"],
        "last_error": _state["last_error"],
        "history": history(directory) if directory.is_dir() else [],
        "folders": {"done": DONE, "unused": UNUSED, "failed": FAILED},
    }


def _loop(store: LocalStore, directory: Path, minutes: float, workspace_id: str, profile_id: str) -> None:
    while True:
        try:
            sync(store, directory, workspace_id=workspace_id, profile_id=profile_id, principal_id="pasta-de-entrada")
        except Exception as error:  # registrar e tentar de novo no próximo ciclo
            _state["last_error"] = f"{type(error).__name__}: {error}"
            logger.exception("Falha na sincronização da pasta de entrada")
        if _stop.wait(minutes * 60):
            return


def start_scheduled_sync(store: LocalStore, directory: Path | None, minutes: float, *, workspace_id: str,
                         profile_id: str) -> bool:
    global _thread
    if directory is None or minutes <= 0 or (_thread is not None and _thread.is_alive()):
        return False
    directory.mkdir(parents=True, exist_ok=True)
    _stop.clear()
    _thread = threading.Thread(target=_loop, args=(store, directory, minutes, workspace_id, profile_id),
                               name="dash-entrada", daemon=True)
    _thread.start()
    return True
