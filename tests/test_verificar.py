"""Verificação de prontidão (scripts/verificar.py).

Serve quando o app não sobe, então precisa funcionar sem servidor e sem tocar em nada:
o primeiro teste prova que é só leitura, os demais provam que cada item consegue
reprovar — um verificador que nunca acusa não protege ninguém.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

from scripts import verificar

ROOT = Path(__file__).resolve().parents[1]


def _por_titulo(itens: list[dict[str, str]], titulo: str) -> dict[str, str]:
    return next(i for i in itens if i["titulo"] == titulo)


def test_the_check_reads_everything_without_changing_the_database(tmp_path, monkeypatch) -> None:
    from backend.app.core.local_db import LocalStore

    db = tmp_path / "app.db"
    LocalStore(db).initialize()
    monkeypatch.setenv("LOCAL_DB_PATH", str(db))
    antes = hashlib.sha256(db.read_bytes()).hexdigest()

    itens = verificar.coletar()

    assert hashlib.sha256(db.read_bytes()).hexdigest() == antes, "a verificação não pode escrever no banco"
    assert {"nivel", "titulo", "detalhe", "acao"} <= set(itens[0])
    assert _por_titulo(itens, "Versão da estrutura")["nivel"] == "ok"


def test_a_missing_database_is_a_warning_not_a_crash(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("LOCAL_DB_PATH", str(tmp_path / "ainda-nao-existe.db"))
    item = _por_titulo(verificar.coletar(), "Banco de dados")
    assert item["nivel"] == "aviso"
    assert "não existe" in item["detalhe"]


def test_an_old_schema_version_is_reported_with_the_copy_promise(tmp_path, monkeypatch) -> None:
    import sqlite3

    from backend.app.core.local_db import LocalStore

    db = tmp_path / "app.db"
    LocalStore(db).initialize()
    with sqlite3.connect(db) as connection:
        connection.execute("UPDATE local_schema_meta SET version = '1.0.0-antiga'")
    monkeypatch.setenv("LOCAL_DB_PATH", str(db))

    item = _por_titulo(verificar.coletar(), "Versão da estrutura")
    assert item["nivel"] == "aviso"
    assert "1.0.0-antiga" in item["detalhe"]
    assert "cópia de segurança" in item["acao"]


def test_backups_are_reported_as_missing_and_as_present(tmp_path, monkeypatch) -> None:
    destino = tmp_path / "backups"
    monkeypatch.setenv("DASH_BACKUP_DIR", str(destino))
    assert _por_titulo(verificar.coletar(), "Backup automático")["nivel"] == "aviso"

    destino.mkdir()
    (destino / "app-20261213-120000.db").write_bytes(b"x")
    item = _por_titulo(verificar.coletar(), "Backup automático")
    assert item["nivel"] == "ok" and "1 cópia" in item["detalhe"]


def test_the_inbox_is_reported_with_the_pending_files(tmp_path, monkeypatch) -> None:
    entrada = tmp_path / "entrada"
    entrada.mkdir()
    (entrada / "relatorio.xlsx").write_bytes(b"x")
    (entrada / "anotacao.txt").write_text("não é planilha", encoding="utf-8")
    monkeypatch.setenv("DASH_INBOX_DIR", str(entrada))
    monkeypatch.setenv("DASH_INBOX_INTERVAL_MINUTES", "5")

    item = _por_titulo(verificar.coletar(), "Pasta de entrada")
    assert item["nivel"] == "ok"
    assert "1 arquivo(s)" in item["detalhe"] and "5 min" in item["detalhe"]


def test_the_command_line_runs_and_answers_json(tmp_path, monkeypatch) -> None:
    env = {**os.environ, "LOCAL_DB_PATH": str(tmp_path / "app.db"), "PYTHONPATH": str(ROOT)}
    done = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "verificar.py"), "--json"],
        capture_output=True, text=True, env=env, timeout=180, encoding="utf-8",
    )
    assert done.returncode in (0, 1), done.stderr
    payload = json.loads(done.stdout)
    assert payload["itens"], payload
    assert all({"nivel", "titulo"} <= set(item) for item in payload["itens"])
