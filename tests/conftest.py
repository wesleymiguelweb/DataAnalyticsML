"""Isolamento do estado global do app entre testes.

Vários testes trocam ``app.state.local_store`` com ``monkeypatch.setattr``. Em ``State`` do
Starlette, desfazer esse patch apaga o atributo em vez de restaurar o valor anterior, e o teste
seguinte encontra o app sem banco (``/health`` respondendo 503 conforme a ordem de execução).
Aqui o dicionário de estado é copiado antes de cada teste e devolvido depois.

O perfil da empresa também começa limpo em cada teste: ``app.state.company_profile`` nasce do banco local de
desenvolvimento ao importar o app, e quem já salvou imposto ou custos ali veria testes de "instalação nova" falharem.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest


@pytest.fixture(autouse=True)
def _restore_app_state() -> Iterator[None]:
    try:
        from backend.app.company.profile import CompanyProfile
        from backend.app.main import app
    except ImportError:  # módulos de teste puros não dependem do app
        yield
        return
    snapshot = dict(app.state._state)
    app.state.company_profile = CompanyProfile()
    try:
        yield
    finally:
        app.state._state.clear()
        app.state._state.update(snapshot)
