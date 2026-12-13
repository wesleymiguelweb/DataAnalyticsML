"""Isolamento do banco da suíte: nenhum teste escreve no banco real do usuário.

``backend/app/main.py`` cria o ``LocalStore`` (e com ele o repositório de análises, o orçamento e as métricas
de Ads) ao ser **importado**, e o ``LocalStore`` lê ``LOCAL_DB_PATH`` nesse momento. Sem a variável o banco é
``data/sqlite/app.db`` — o do vendedor. Antes desta trava, cada execução do pytest deixava no banco real
centenas de linhas de auditoria (``analysis.create/update/delete``) e análises de teste ("Teste", "Evento SSE")
que apareciam nas telas.

Este arquivo fica na raiz e é carregado antes de qualquer módulo de teste (e, portanto, antes do primeiro
``import backend.app.main``). Ele fixa um banco descartável por sessão e desliga o que o app leria sozinho:
backups automáticos e a pasta de entrada de planilhas (``data/entrada``). Testes que precisam de outro caminho
continuam trocando por ``monkeypatch``/``tmp_path`` como antes.
"""

from __future__ import annotations

import atexit
import os
import shutil
import tempfile
from pathlib import Path

_SESSION_DIR = Path(tempfile.mkdtemp(prefix="dash-pytest-"))

os.environ["LOCAL_DB_PATH"] = str(_SESSION_DIR / "app.db")
os.environ["DASH_INBOX_DIR"] = str(_SESSION_DIR / "entrada")
os.environ["DASH_INBOX_INTERVAL_MINUTES"] = "0"
os.environ.pop("DASH_BACKUP_DIR", None)

atexit.register(shutil.rmtree, _SESSION_DIR, ignore_errors=True)
