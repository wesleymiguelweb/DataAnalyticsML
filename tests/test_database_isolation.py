"""A suíte nunca pode apontar para o banco real do usuário (ver conftest.py da raiz)."""

from __future__ import annotations

import os
from pathlib import Path

from backend.app import main
from backend.app.core.local_db import DEFAULT_DB_PATH, LocalStore


def test_app_store_is_a_throwaway_database_not_the_real_one() -> None:
    store_path = Path(main.local_store.db_path).resolve()

    assert store_path != DEFAULT_DB_PATH.resolve()
    assert store_path == Path(os.environ["LOCAL_DB_PATH"]).resolve()


def test_every_service_built_at_import_shares_the_isolated_store() -> None:
    # O repositório de análises, o orçamento e as métricas de Ads nascem junto com o app: se algum
    # apontasse para o caminho padrão, o CRUD dos testes escreveria no banco do vendedor.
    isolated = Path(main.local_store.db_path).resolve()
    for name in ("analysis_repo", "budget_service", "ads_metrics_service"):
        service = getattr(main.app.state, name)
        store = getattr(service, "store", None) or getattr(service, "_store", None)
        if isinstance(store, LocalStore):
            assert Path(store.db_path).resolve() == isolated, name


def test_backup_and_inbox_do_not_reach_the_real_data_folder() -> None:
    from backend.app.core import runtime

    assert runtime.backup_dir() is None
    inbox = runtime.inbox_dir()
    assert inbox is not None
    assert Path(inbox).resolve() != (Path(DEFAULT_DB_PATH).parents[1] / "entrada").resolve()
