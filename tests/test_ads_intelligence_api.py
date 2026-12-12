"""Rotas da inteligência de anúncios: painel, tabela paginada no servidor, escolha do relatório e isolamento.

Planilha de Ads sintética publicada pelo mesmo caminho da tela (prévia e publicação); nada usa o arquivo real.
"""

from __future__ import annotations

import json
import os
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import ads_intelligence_service
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_ads_report import _row, _workbook
from tests.test_ml_campaign_summary_report import _row as summary_row
from tests.test_ml_campaign_summary_report import _workbook as summary_workbook

BASE = "/api/v1/management/ads-intelligence"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    local = LocalStore(tmp_path / "ads_intelligence.db")
    local.initialize()
    monkeypatch.setattr(app.state, "local_store", local, raising=False)
    ads_intelligence_service.clear_cache()
    return local


@pytest.fixture
def client(store: LocalStore) -> TestClient:
    return TestClient(app)


def ad_row(campaign: str, n: int, *, clicks: int, orders: int, spend: str, revenue: str, status: str = "Ativo",
           start: date = date(2026, 11, 1), end: date = date(2026, 11, 30)) -> tuple[object, ...]:
    row = list(_row(campaign, f"MLB{n:010d}", impressions=clicks * 40, clicks=clicks, spend=spend, revenue=revenue,
                    direct_orders=orders, indirect_orders=0, total_orders=orders, direct_revenue=revenue, indirect_revenue="0.00"))
    row[0], row[1], row[3], row[5] = start, end, f"Fita Premium {n}" if n % 2 else f"Organizador Básico {n}", status
    return tuple(row)


def publish(client: TestClient, rows: list[tuple[object, ...]], name: str = "ads.xlsx") -> dict:
    response = client.post("/api/v1/ml-reports/commit", files={"file": (name, _workbook(rows))}, data={"confirm": "true"})
    assert response.status_code == 201, response.text
    return response.json()


def november_rows() -> list[tuple[object, ...]]:
    """Campanha A: 30 anúncios que convertem 4%, três sem venda (30, 300 e 300 cliques; o último desativado) e um destaque."""
    rows = [ad_row("A", n, clicks=100, orders=4, spend="10.00", revenue="100.00") for n in range(1, 31)]
    rows += [ad_row("A", 101, clicks=30, orders=0, spend="3.00", revenue="0.00"),
             ad_row("A", 102, clicks=300, orders=0, spend="30.00", revenue="0.00"),
             ad_row("A", 103, clicks=300, orders=0, spend="30.00", revenue="0.00", status="Desativada"),
             ad_row("A", 104, clicks=100, orders=12, spend="10.00", revenue="900.00")]
    rows += [ad_row("B", 200 + n, clicks=50, orders=1, spend="5.00", revenue="20.00") for n in range(1, 9)]
    return rows


def golden_rows() -> list[tuple[object, ...]]:
    """Cem anúncios em três campanhas com comportamentos diferentes: o bastante para perfis, termos e destaques existirem."""
    rows = [ad_row("A", n, clicks=100, orders=4, spend="10.00", revenue="100.00") for n in range(1, 41)]
    rows += [ad_row("B", 200 + n, clicks=60, orders=1, spend="12.00", revenue="50.00") for n in range(1, 41)]
    rows += [ad_row("C", 400 + n, clicks=15, orders=1 if n % 3 == 0 else 0, spend="1.50",
                    revenue="20.00" if n % 3 == 0 else "0.00") for n in range(1, 21)]
    rows += [ad_row("A", 901, clicks=300, orders=0, spend="30.00", revenue="0.00"),
             ad_row("A", 902, clicks=300, orders=0, spend="30.00", revenue="0.00", status="Desativada"),
             ad_row("A", 903, clicks=100, orders=12, spend="10.00", revenue="900.00"),
             ad_row("B", 904, clicks=0, orders=0, spend="1.00", revenue="0.00", status="Pausado")]
    return rows


# --------------------------------------------------------------------------- contrato com a tela

FIXTURE = Path(__file__).resolve().parents[1] / "src" / "features" / "adsintel" / "fixtures" / "panel.json"


def skeleton(value: object) -> object:
    """Só a árvore de chaves: listas viram a união das chaves dos itens. Valores e tipos ficam para o teste do zod."""
    if isinstance(value, dict):
        return {key: skeleton(item) for key, item in sorted(value.items())}
    if isinstance(value, list):
        merged: dict = {}
        for item in value:
            inner = skeleton(item)
            if isinstance(inner, dict):
                merged = merge(merged, inner)
        return [merged] if merged else []
    return "*"


def merge(left: dict, right: dict) -> dict:
    out = dict(left)
    for key, value in right.items():
        out[key] = merge(out[key], value) if isinstance(out.get(key), dict) and isinstance(value, dict) else out.get(key, value)
    return out


def test_the_response_keeps_the_keys_the_screen_contract_reads(client: TestClient) -> None:
    """``panel.json`` é a saída real da API para dados sintéticos: a tela (zod) é testada contra ele e este teste o mantém fiel.

    Se falhar, o formato da API mudou: ajuste ``src/features/adsintel/schema.ts`` e regenere com
    ``UPDATE_GOLDEN=1 python -m pytest tests/test_ads_intelligence_api.py -k keeps_the_keys``.
    """
    publish(client, golden_rows())
    publish_campaign_report(client, spend="500.00", revenue="5000.00")        # diverge de propósito: o fixture cobre todos os campos
    live = {"panel": client.get(BASE).json(), "page": client.get(f"{BASE}/ads", params={"page_size": 6}).json(),
            "highlights_page": client.get(f"{BASE}/ads", params={"highlight": "true", "sort": "roas_shrunk", "page_size": 3}).json()}
    assert live["panel"]["status"] == "ok" and live["panel"]["profiles"]["status"] == "ok" and live["panel"]["terms"]["status"] == "ok"
    assert live["panel"]["reconciliation"]["status"] == "diverge" and live["panel"]["reconciliation"]["campaigns_only_in_ads"] == ["C"]
    if os.environ.get("UPDATE_GOLDEN") == "1":
        FIXTURE.parent.mkdir(parents=True, exist_ok=True)
        FIXTURE.write_text(json.dumps(live, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    golden = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert skeleton(live) == skeleton(golden)


# --------------------------------------------------------------------------- estado vazio

def test_nothing_published_is_an_empty_state_with_the_analysis_map(client: TestClient) -> None:
    body = client.get(BASE).json()
    assert body["status"] == "sem_dados" and body["periods"] == [] and body["ads_total"] == 0
    assert {c["type"] for c in body["coverage"]} >= {"descritiva", "preditiva", "sentimento"}
    page = client.get(f"{BASE}/ads").json()
    assert page["items"] == [] and page["total"] == 0 and page["filtered_total"] == 0 and page["has_more"] is False


# --------------------------------------------------------------------------- painel

def test_summary_carries_the_panel_without_the_table_and_with_provenance(client: TestClient) -> None:
    publish(client, november_rows())
    body = client.get(BASE).json()
    assert body["status"] == "ok" and "ads" not in body and body["ads_total"] == 42
    assert body["period"] == {"from": "2026-11-01", "to": "2026-11-30", "days": 30, "scope": "todos"}
    assert body["data_as_of"] == "2026-11-30" and body["calculated_at"] and "Mercado Ads" in body["source"]
    assert body["totals"]["campaigns"] == 2 and body["totals"]["ads"] == 42
    assert [c["campaign"] for c in body["campaigns"]] == ["A", "B"]                    # por gasto, do maior para o menor
    waste = body["waste"]
    assert waste["zero_order_rows"] == 3 and waste["already_out_of_air"]["rows"] == 1
    assert body["highlights"]["rows"] == 1 and body["highlights"]["top"][0]["ad_id"] == "MLB0000000104"
    assert body["by_status"][0]["status"] == "ativo" and {s["status"] for s in body["by_status"]} == {"ativo", "desativado"}
    assert body["how_to_read"] and body["method"]["fdr"] == 0.1


def test_ad_status_survives_the_import_so_what_left_the_air_is_not_called_savings(client: TestClient, store: LocalStore) -> None:
    publish(client, november_rows())
    stored = {f["ad_id"]: f.get("ad_status") for f in store.list_ads_metrics(workspace_id="ws_principal", profile_id="loja_oficial", grain="ad")}
    assert stored["MLB0000000103"] == "Desativada" and stored["MLB0000000102"] == "Ativo"
    page = client.get(f"{BASE}/ads", params={"verdict": "evidence", "status_group": "no_ar"}).json()
    assert [r["ad_id"] for r in page["items"]] == ["MLB0000000102"]
    assert client.get(f"{BASE}/ads", params={"status_group": "fora"}).json()["items"][0]["ad_id"] == "MLB0000000103"


# --------------------------------------------------------------------------- tabela paginada no servidor

def test_table_is_paginated_sorted_and_filtered_on_the_server(client: TestClient) -> None:
    publish(client, november_rows())
    first = client.get(f"{BASE}/ads", params={"page_size": 10, "sort": "spend", "direction": "desc"}).json()
    assert (first["page"], first["page_size"], first["total"], first["filtered_total"], first["has_more"]) == (1, 10, 42, 42, True)
    assert first["sort"] == "spend:desc" and first["tie_breaker"] == "key" and len(first["items"]) == 10
    spends = [float(r["spend"]) for r in first["items"]]
    assert spends == sorted(spends, reverse=True) and spends[0] == 30.0
    last = client.get(f"{BASE}/ads", params={"page_size": 10, "page": 5}).json()
    assert len(last["items"]) == 2 and last["has_more"] is False
    seen = [r["key"] for p in range(1, 6) for r in client.get(f"{BASE}/ads", params={"page_size": 10, "page": p}).json()["items"]]
    assert len(seen) == len(set(seen)) == 42                                         # nenhuma linha repetida ou perdida entre páginas
    ascending = client.get(f"{BASE}/ads", params={"sort": "clicks", "direction": "asc", "page_size": 50}).json()["items"]
    assert [r["clicks"] for r in ascending] == sorted(r["clicks"] for r in ascending)
    only_b = client.get(f"{BASE}/ads", params={"campaign": "B", "page_size": 50}).json()
    assert only_b["filtered_total"] == 8 and only_b["total"] == 42 and {r["campaign"] for r in only_b["items"]} == {"B"}
    waste = client.get(f"{BASE}/ads", params={"verdict": "waste", "page_size": 50}).json()
    assert {r["ad_id"] for r in waste["items"]} == {"MLB0000000101", "MLB0000000102", "MLB0000000103"}
    assert client.get(f"{BASE}/ads", params={"highlight": "true"}).json()["items"][0]["highlight"] is True


def test_every_cut_of_the_table_has_exactly_the_count_the_panel_shows(client: TestClient) -> None:
    """Os recortes (chips) da tela mostram contagens do painel: a tabela filtrada tem que dar o mesmo número."""
    rows = november_rows() + [ad_row("B", 299, clicks=0, orders=0, spend="1.00", revenue="0.00", status="Pausado")]
    publish(client, rows)
    panel = client.get(BASE).json()

    def filtered(**params: object) -> int:
        return client.get(f"{BASE}/ads", params={"page_size": 1, **params}).json()["filtered_total"]

    waste = panel["waste"]
    assert filtered(verdict="waste") == waste["zero_order_rows"] == 4              # inclui o anúncio sem cliques (não é "sem base")
    assert filtered(verdict="evidence", status_group="no_ar") == waste["running_with_evidence"]["rows"]
    assert filtered(verdict="sem_venda_aguardar", status_group="no_ar") == waste["still_inconclusive"]["rows"]
    assert filtered(highlight="true") == panel["highlights"]["rows"]
    out_of_air = sum(s["rows"] for s in panel["by_status"] if s["status"] in {"pausado", "desativado", "movido"})
    assert filtered(status_group="fora") == out_of_air == 2
    # cada leitura do painel confere com a tabela, e juntas cobrem todos os anúncios uma vez só
    assert sum(v["rows"] for v in panel["verdicts"]) == panel["ads_total"]
    for verdict in panel["verdicts"]:
        assert filtered(verdict=verdict["code"]) == verdict["rows"], verdict["code"]
        assert filtered(verdict=verdict["code"], status_group="no_ar") == verdict["rows_still_running"], verdict["code"]
    assert sum(Decimal(v["spend"]) for v in panel["verdicts"]) == Decimal(panel["totals"]["spend"])


def test_search_ignores_accents_and_case(client: TestClient) -> None:
    publish(client, november_rows())
    basico = client.get(f"{BASE}/ads", params={"q": "BASICO", "page_size": 50}).json()
    assert basico["filtered_total"] > 0 and all("Básico" in r["title"] for r in basico["items"])
    assert client.get(f"{BASE}/ads", params={"q": "MLB0000000104"}).json()["items"][0]["ad_id"] == "MLB0000000104"
    assert client.get(f"{BASE}/ads", params={"q": "nada disso"}).json()["items"] == []


def test_invalid_parameters_are_refused(client: TestClient) -> None:
    assert client.get(f"{BASE}/ads", params={"sort": "senha"}).status_code == 422
    assert client.get(f"{BASE}/ads", params={"page_size": 5000}).status_code == 422
    assert client.get(f"{BASE}/ads", params={"page": 0}).status_code == 422
    assert client.get(BASE, params={"report": "ontem"}).status_code == 422
    assert client.get(f"{BASE}/ads", params={"status_group": "inventado"}).status_code == 422


# --------------------------------------------------------------------------- relatório, cache e escopo

def test_the_default_sums_the_reports_and_one_period_can_be_chosen(client: TestClient) -> None:
    publish(client, [ad_row("A", n, clicks=100, orders=2, spend="10.00", revenue="50.00", start=date(2026, 10, 1), end=date(2026, 10, 31))
                     for n in range(1, 6)], "outubro.xlsx")
    publish(client, november_rows(), "novembro.xlsx")
    everything = client.get(BASE).json()
    assert [p["to"] for p in everything["periods"]] == ["2026-10-31", "2026-11-30"]
    assert everything["period"]["scope"] == "todos" and everything["period"]["days"] == 61
    assert everything["totals"]["spend"] == "463.00"                                  # 50 de outubro + 413 de novembro
    older = client.get(BASE, params={"report": "2026-10-01_2026-10-31"}).json()
    assert older["period"]["scope"] == "periodo" and older["period"]["to"] == "2026-10-31"
    assert older["totals"]["spend"] == "50.00"
    page = client.get(f"{BASE}/ads", params={"report": "2026-10-01_2026-10-31", "page_size": 50}).json()
    assert page["filtered_total"] == 5 and page["period"]["from"] == "2026-10-01"


def test_a_reverted_batch_changes_the_answer_instead_of_serving_the_cache(client: TestClient, store: LocalStore) -> None:
    result = publish(client, november_rows())
    assert client.get(BASE).json()["status"] == "ok"
    assert store.rollback_import_batch(result["batch_id"], "ws_principal", "teste")
    assert client.get(BASE).json()["status"] == "sem_dados"


def test_other_profiles_and_workspaces_do_not_see_the_data(client: TestClient) -> None:
    publish(client, november_rows())
    assert client.get(BASE, params={"profile_id": "outra_loja"}).json()["status"] == "sem_dados"
    assert client.get(f"{BASE}/ads", params={"profile_id": "outra_loja"}).json()["total"] == 0
    assert client.get(BASE, params={"workspace_id": "ws_de_outro"}).status_code == 403
    assert client.get(f"{BASE}/ads", params={"workspace_id": "ws_de_outro"}).status_code == 403


def publish_campaign_report(client: TestClient, *, spend: str, revenue: str, start: str = "2026-11-01", end: str = "2026-11-30") -> None:
    """Relatório de campanha com duas campanhas (A e B) para o mesmo período do relatório de anúncios."""
    rows = [summary_row("A", start, end, spend=spend, revenue=revenue, drev=revenue, irev="0.00"),
            summary_row("B", start, end, spend="40.00", revenue="160.00", drev="160.00", irev="0.00")]
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("campanha.xlsx", summary_workbook(rows))}, data={"confirm": "true"})
    assert response.status_code == 201, response.text
    assert response.json()["rows_valid"] == 2                                                       # nenhuma linha foi para a quarentena


def test_the_panel_checks_its_totals_against_the_published_campaign_report(client: TestClient) -> None:
    """Cenário: campanha A soma R$ 373,00 e R$ 3.900,00 no relatório por anúncio; B soma R$ 40,00 e R$ 160,00."""
    publish(client, november_rows())
    panel = client.get(BASE).json()
    assert panel["reconciliation"]["status"] == "sem_base"                                          # ainda não há relatório de campanha
    assert (panel["totals"]["spend"], panel["totals"]["revenue"]) == ("413.00", "4060.00")

    publish_campaign_report(client, spend="400.00", revenue="4200.00")                              # publicar muda a versão: recalcula
    check = client.get(BASE).json()["reconciliation"]
    assert (check["status"], check["campaigns_compared"], check["campaigns_matching"]) == ("diverge", 2, 1)       # só B confere
    assert check["spend"] == {"ads": "413.00", "campaigns": "440.00", "gap": "-27.00", "gap_pct": "-6.14"}
    assert check["revenue"] == {"ads": "4060.00", "campaigns": "4360.00", "gap": "-300.00", "gap_pct": "-6.88"}
    assert check["largest_gaps"] == [{"campaign": "A", "spend_gap": "-27.00", "revenue_gap": "-300.00", "revenue_gap_pct": "-7.14"}]
    assert check["campaigns_only_in_ads"] == [] and check["campaigns_only_in_campaign_report"] == []
    assert "6,1% a menos de gasto e 6,9% a menos de receita" in check["message"]


def test_when_the_campaign_report_matches_the_check_says_so(client: TestClient) -> None:
    publish(client, november_rows())
    publish_campaign_report(client, spend="373.00", revenue="3900.00")
    check = client.get(BASE).json()["reconciliation"]
    assert (check["status"], check["campaigns_matching"], check["largest_gaps"]) == ("confere", 2, [])
    assert "conferem" in check["message"]


def test_a_campaign_report_of_another_period_is_not_used_for_the_check(client: TestClient) -> None:
    publish(client, november_rows())
    publish_campaign_report(client, spend="100.00", revenue="500.00", start="2026-10-01", end="2026-10-31")
    assert client.get(BASE).json()["reconciliation"]["status"] == "sem_base"


def test_the_panel_is_the_same_every_time_it_is_asked(client: TestClient) -> None:
    publish(client, november_rows())
    first = client.get(BASE).json()
    ads_intelligence_service.clear_cache()
    second = client.get(BASE).json()
    for body in (first, second):
        body.pop("calculated_at")
    assert first == second
