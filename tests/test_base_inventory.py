"""Inventário da base: um período novo de um relatório conhecido aparece na próxima pergunta, sem configurar nada.

O copiloto lê o inventário a cada pergunta, a partir dos lotes ativos do perfil, e o nome de cada relatório vem do
glossário. Planilhas sintéticas no formato do Mercado Livre; nenhum dado real. O que os testes travam: período novo do
mesmo relatório entra sozinho; períodos de arquivos diferentes se unem e o buraco entre eles é nomeado; o mesmo período
em dois lotes não soma; nada de outro perfil ou workspace aparece; nome de arquivo e dados de comprador nunca entram.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.base_inventory import build_base_inventory, inventory_lines
from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_reports_service as service
from backend.app.intelligence.contracts import AgentAnswer, AskRequest
from backend.app.intelligence.react import detect_intent, run_agent
from backend.app.intelligence.tools import ToolArgumentError, ToolContext, build_registry
from backend.app.main import app
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import sale, workbook

WS, PROFILE = "ws_principal", "loja_oficial"
OCT_1, OCT_15, OCT_31 = "1 de outubro de 2026 10:00 hs.", "15 de outubro de 2026 10:00 hs.", "31 de outubro de 2026 10:00 hs."
NOV_1, NOV_30 = "1 de novembro de 2026 10:00 hs.", "30 de novembro de 2026 10:00 hs."


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    s = LocalStore(tmp_path / "inventario.db")
    s.initialize()
    return s


def commit(store: LocalStore, content: bytes, name: str, *, workspace: str = WS, profile: str = PROFILE) -> dict:
    return service.commit(store, content, name, workspace_id=workspace, profile_id=profile, principal_id="teste")


def sales_file(prefix: str, *days: str) -> bytes:
    return workbook([sale(f"{prefix}{index}", when, "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0)
                     for index, when in enumerate(days, start=1)])


def ask(store: LocalStore, question: str) -> AgentAnswer:
    return run_agent(AskRequest(question=question, workspace_id=WS, profile_id=PROFILE, persist_memory=False),
                     store=store)


def source(inventory: dict[str, Any], key: str) -> dict[str, Any]:
    return next(entry for entry in inventory["sources"] if entry["id"] == key)


def test_empty_base_names_every_mercado_livre_report_as_not_published(store: LocalStore) -> None:
    inventory = build_base_inventory(store, workspace_id=WS, profile_id=PROFILE)
    assert inventory["published"] == 0 and inventory["not_published"] == 9
    assert [entry["id"] for entry in inventory["sources"]][:2] == ["vendas", "ads_anuncio"]
    assert all(entry["status"] == "not_published" and entry["where_to_export"] for entry in inventory["sources"])
    assert inventory["data_as_of"] is None
    lines = inventory_lines(inventory)
    assert lines[0] == "Relatórios do Mercado Livre neste perfil: 0 de 9 publicados."
    assert any("indisponíveis, nunca zero" in line for line in lines)


def test_a_new_period_of_the_same_report_shows_up_in_the_next_answer(store: LocalStore) -> None:
    commit(store, sales_file("O", OCT_1, OCT_31), "vendas-outubro.xlsx")
    first = ask(store, "Quais períodos estão publicados?")
    assert "Planilha de vendas: 01/10/2026 a 31/10/2026." in first.answer
    assert first.evidence[0].tool == "base_inventory"

    # Novembro chega num arquivo novo: nada é configurado, a próxima pergunta já responde com ele.
    commit(store, sales_file("N", NOV_1, NOV_30), "vendas-novembro.xlsx")
    second = ask(store, "Quais períodos estão publicados?")
    assert "Planilha de vendas: 01/10/2026 a 30/11/2026. São 2 períodos publicados." in second.answer
    vendas = second.evidence[0].data["sources"][0]
    assert vendas["coverage"] == [{"from": "2026-10-01", "to": "2026-11-30"}] and vendas["gaps"] == []
    assert vendas["batch_count"] == 2
    assert second.data_as_of == "2026-11-30"


def test_ads_periods_from_different_files_are_joined_and_the_hole_is_named(store: LocalStore) -> None:
    commit(store, ads_period(date(2026, 8, 1), date(2026, 8, 31), ads_row("Camp A", "MLB1")), "ads-agosto.xlsx")
    commit(store, ads_period(date(2026, 10, 1), date(2026, 10, 31), ads_row("Camp A", "MLB1")), "ads-outubro.xlsx")
    ads = source(build_base_inventory(store, workspace_id=WS, profile_id=PROFILE), "ads_anuncio")
    assert ads["coverage"] == [{"from": "2026-08-01", "to": "2026-08-31"}, {"from": "2026-10-01", "to": "2026-10-31"}]
    assert ads["gaps"] == [{"from": "2026-09-01", "to": "2026-09-30"}]

    answer = ask(store, "O que falta exportar?")
    assert "Lacunas entre os períodos publicados: Ads por anúncio sem 01/09/2026 a 30/09/2026." in answer.answer
    assert "Planilha de preços (exporte em Anúncios › Modificar em massa › Preços)" in answer.answer


def test_the_same_period_in_two_batches_is_named_and_never_summed(store: LocalStore) -> None:
    commit(store, sales_file("A", OCT_1, OCT_31), "vendas-1.xlsx")
    commit(store, sales_file("A", OCT_1, OCT_15, OCT_31), "vendas-2.xlsx")  # mesma janela, exportada de novo
    vendas = source(build_base_inventory(store, workspace_id=WS, profile_id=PROFILE), "vendas")
    assert vendas["periods"] == [{"from": "2026-10-01", "to": "2026-10-31", "batches": 2}]
    assert vendas["coverage"] == [{"from": "2026-10-01", "to": "2026-10-31"}]
    assert vendas["latest_batch"]["rows_valid"] == 3
    answer = ask(store, "O que tem na base?")
    assert "vale a versão mais recente de cada linha, nada se soma" in answer.answer


def test_other_profiles_and_workspaces_never_leak(store: LocalStore) -> None:
    commit(store, sales_file("P", OCT_1, OCT_31), "v.xlsx", profile="outro_perfil")
    commit(store, sales_file("W", NOV_1, NOV_30), "v.xlsx", workspace="ws_outro")
    inventory = build_base_inventory(store, workspace_id=WS, profile_id=PROFILE)
    assert inventory["published"] == 0
    other = build_base_inventory(store, workspace_id=WS, profile_id="outro_perfil")
    assert source(other, "vendas")["coverage"] == [{"from": "2026-10-01", "to": "2026-10-31"}]


def test_file_name_and_buyer_data_never_enter_the_inventory_or_the_answer(store: LocalStore) -> None:
    commit(store, sales_file("S", OCT_1, OCT_31), "Vendas Fulano Particular.xlsx")
    inventory = build_base_inventory(store, workspace_id=WS, profile_id=PROFILE)
    answer = ask(store, "Quais relatórios estão publicados?")
    for text in (json.dumps(inventory, ensure_ascii=False), answer.answer):
        for secret in ("Fulano", "Particular", "123.456.789-00", "Rua Secreta", ".xlsx"):
            assert secret not in text


def test_knowledge_search_finds_the_published_and_the_missing_reports(store: LocalStore) -> None:
    commit(store, sales_file("K", OCT_1, OCT_31), "v.xlsx")
    search = build_registry()["knowledge_search"].handler
    context = ToolContext(store=store, workspace_id=WS, profile_id=PROFILE)

    missing = search(context, {"query": "tem planilha de preços?", "top_k": 3})
    assert missing.data["base_documents_in_corpus"] == 9
    found = {item["source_path"]: item for item in missing.data["sources"]}
    assert found["base_inventory#precos"]["title"] == "Base não publicada: Planilha de preços"

    published = search(context, {"query": "planilha de vendas de outubro", "top_k": 3})
    found = {item["source_path"]: item for item in published.data["sources"]}
    assert found["base_inventory#vendas"]["title"] == "Base publicada: Planilha de vendas"
    assert "outubro/2026" in found["base_inventory#vendas"]["excerpt"]


def test_inventory_tool_refuses_unknown_source_and_arguments(store: LocalStore) -> None:
    handler = build_registry()["base_inventory"].handler
    context = ToolContext(store=store, workspace_id=WS, profile_id=PROFILE)
    with pytest.raises(ToolArgumentError):
        handler(context, {"source": "pedidos"})
    with pytest.raises(ToolArgumentError):
        handler(context, {"sql": "select * from import_batches"})
    only = handler(context, {"source": "vendas"})
    assert [entry["id"] for entry in only.data["sources"]] == ["vendas"]
    assert only.status == "unavailable"  # nada publicado: indisponível, nunca zero


def test_questions_about_the_base_go_to_the_inventory_and_definitions_stay_definitions() -> None:
    for question in ("Quais períodos estão publicados?", "Tem vendas de setembro?", "O que falta exportar?",
                     "Qual foi a última importação?", "O que tem na base?"):
        assert detect_intent(question) == "coverage", question
    assert detect_intent("O que é ACOS?") == "definition"
    assert detect_intent("O que são vendas brutas?") == "definition"
    assert detect_intent("O que entra nas vendas brutas?") == "definition"
    assert detect_intent("Resumo do período") == "overview"


def test_the_copilot_route_answers_from_the_inventory(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.setenv("INTELLIGENCE_MEMORY_DIR", str(tmp_path / "memoria"))
    route_store = LocalStore(tmp_path / "rota.db")
    route_store.initialize()
    monkeypatch.setattr(app.state, "local_store", route_store, raising=False)
    monkeypatch.setattr(app.state, "intelligence_memory", None, raising=False)
    commit(route_store, sales_file("R", OCT_1, OCT_31), "v.xlsx")
    response = TestClient(app).post("/api/v1/intelligence/ask", json={
        "question": "Quais períodos estão publicados?", "workspace_id": WS, "profile_id": PROFILE,
        "persist_memory": False,
    })
    assert response.status_code == 200, response.text
    body = response.json()
    assert "Planilha de vendas: 01/10/2026 a 31/10/2026." in body["answer"]
    assert body["evidence"][0]["tool"] == "base_inventory"
