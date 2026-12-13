"""Perfil da base na importação: info + describe sobre as linhas tratadas, exato e sem inventar valor."""

from __future__ import annotations

import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.imports import base_profile
from backend.app.imports import ml_reports_service as service
from backend.app.main import app


def column(profile: dict, field: str, part: int = 0) -> dict:
    return next(c for c in profile["parts"][part]["columns"] if c["field"] == field)


def test_describe_is_exact_and_missing_is_not_zero() -> None:
    rows = [{"spend": v, "campaign_name": "A"} for v in ("1", "2", "3", "4", None)]
    profile = base_profile.profile(rows, columns_read={"spend": "Investimento", "campaign_name": "Nome"},
                                   file_columns=["Nome", "Investimento", "CTR", "Observação"])
    spend = column(profile, "spend")
    assert spend["label"] == "Investimento" and spend["from_file"] and spend["kind"] == "numero"
    assert (spend["n"], spend["missing"], spend["missing_pct"]) == (4, 1, "20")
    # mesmos quartis do pandas/numpy (interpolação linear), em Decimal: 1,75 / 2,5 / 3,25
    assert spend["numbers"] | {} == {**spend["numbers"], "min": "1", "p25": "1.75", "median": "2.5", "p75": "3.25",
                                     "max": "4", "mean": "2.5", "zeros": 0, "negatives": 0}
    assert column(profile, "campaign_name")["top"] == [{"value": "A", "count": 5}]
    assert profile["columns_ignored"] == [
        {"name": "CTR", "reason": "taxa pronta do arquivo: o app recalcula a partir das somas"},
        {"name": "Observação", "reason": None},
    ]
    assert profile["rows"] == {"read": 5, "valid": 5, "quarantined": 0, "merged": 0}
    assert any(c["code"] == "ausentes" and "nunca vira zero" in c["message"] for c in profile["parts"][0]["checks"])


def test_number_looking_names_stay_text_and_ids_get_no_statistics() -> None:
    rows = [{"campaign_name": name, "order_id": oid}
            for name, oid in (("11.11", "2000001"), ("Black Friday", "2000001"), ("Natal", "2000003"))]
    profile = base_profile.profile(rows)
    assert column(profile, "campaign_name")["kind"] == "texto"
    order = column(profile, "order_id")
    assert order["kind"] == "id" and order["repeated"] == 1 and "numbers" not in order
    assert not any(c["code"] == "tipos_misturados" for c in profile["parts"][0]["checks"])


def test_checks_catch_repeated_keys_negatives_and_empty_columns() -> None:
    rows = [{"natural_key": "k1", "clicks": "-3", "tax": None}, {"natural_key": "k1", "clicks": "5", "tax": None}]
    profile = base_profile.profile(rows, columns_read={"clicks": "Cliques", "tax": "Imposto"})
    codes = {c["code"]: c["level"] for c in profile["parts"][0]["checks"]}
    assert codes == {"chave_repetida": "erro", "negativo": "aviso", "coluna_vazia": "aviso"}
    assert profile["issues"] == {"erro": 1, "aviso": 2, "info": 0}


def test_fields_the_file_does_not_bring_are_named_not_zeroed() -> None:
    profile = base_profile.profile([{"line_amount": "10", "cogs": None, "tax_amount": None}],
                                   columns_read={"line_amount": "Receita por produtos (BRL)"})
    check = next(c for c in profile["parts"][0]["checks"] if c["code"] == "nao_vem_no_arquivo")
    assert "Custo do produto" in check["message"] and "Imposto" in check["message"]
    assert column(profile, "cogs")["kind"] == "vazia" and not column(profile, "cogs")["from_file"]


def test_different_grains_are_profiled_apart() -> None:
    rows = [{"grain": "month", "buyers": "10", "period_date": "2026-10-01"},
            {"grain": "month", "buyers": "12", "period_date": "2026-11-01"},
            {"grain": "price_band", "buyers": "900", "band": "R$ 0 a R$ 50"}]
    profile = base_profile.profile(rows)
    assert [(p["label"], p["rows"]) for p in profile["parts"]] == [("Por mês", 2), ("Por faixa de preço", 1)]
    assert column(profile, "buyers", 0)["numbers"]["max"] == "12"
    months = column(profile, "period_date", 0)["dates"]
    assert months == {"first": "2026-10-01", "last": "2026-11-01", "distinct_days": 2, "step": None,
                      "missing_steps": None}


def test_gaps_are_counted_in_the_series_own_step() -> None:
    daily = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-05", "2026-11-06", "2026-11-09"]
    dates = column(base_profile.profile([{"day": d} for d in daily]), "day")["dates"]
    assert (dates["step"], dates["missing_steps"]) == ("dia", 3)  # faltam 04, 07 e 08
    weekly = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-30"]
    dates = column(base_profile.profile([{"week_from": d} for d in weekly]), "week_from")["dates"]
    assert (dates["step"], dates["missing_steps"]) == ("semana", 1)  # falta a semana de 23/11, não "21 dias"


def test_outliers_use_the_iqr_fences() -> None:
    values = [str(v) for v in (10, 11, 12, 12, 13, 13, 14, 15, 90)]
    numbers = column(base_profile.profile([{"gross": v} for v in values]), "gross")["numbers"]
    assert numbers["outliers"]["high"] == 1 and numbers["outliers"]["low"] == 0


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "perfil.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def _files() -> list[tuple[str, bytes]]:
    from tests.test_cpc_control import campaigns_workbook, week
    from tests.test_listing_performance import SAMPLE
    from tests.test_listing_performance import xlsx as listing_xlsx
    from tests.test_listing_prices import line
    from tests.test_listing_prices import sheet as prices_sheet
    from tests.test_management import ads_period
    from tests.test_ml_ads_report import _row as ads_row
    from tests.test_ml_business_report import business_xlsx
    from tests.test_ml_campaign_summary_report import _row as summary_row
    from tests.test_ml_campaign_summary_report import _workbook as summary_workbook
    from tests.test_ml_sales_report import default_rows
    from tests.test_ml_sales_report import workbook as sales_workbook
    from tests.test_ml_traffic_report import daily_xlsx

    return [
        ("vendas.xlsx", sales_workbook(default_rows())),
        ("Relatorio_metricas_negocio.xlsx", business_xlsx()),
        ("report-placement_report_campaign-1.xlsx", campaigns_workbook([week("A", "Ativa", 10, 5)])),
        ("Relatorio_desempenho_do_produt.xlsx", daily_xlsx(date(2026, 11, 1), date(2026, 11, 7))),
        ("Relatorio_desempenho_publicacoes_2026_10_31-2026_11_30.xlsx", listing_xlsx(SAMPLE)),
        ("Anuncios-2026_12_01-10_00.xlsx", prices_sheet([line("MLB1000001", "24.9", "19.92")])),
        ("ads.xlsx", ads_period(date(2026, 11, 1), date(2026, 11, 30), ads_row("A", "MLB1"))),
        ("report-campaigns_report-1.xlsx", summary_workbook([summary_row()])),
    ]


def test_every_report_preview_and_batch_carry_the_profile(client: TestClient) -> None:
    store: LocalStore = app.state.local_store
    for name, content in _files():
        preview = client.post("/api/v1/ml-reports/preview", files={"file": (name, content)})
        assert preview.status_code == 200, (name, preview.text)
        body = preview.json()
        assert body["detected"], name
        profile = body["profile"]
        assert profile["version"] == base_profile.PROFILE_VERSION and profile["columns_read"] > 0, name
        assert any(c["from_file"] for c in profile["parts"][0]["columns"]), name
        committed = service.commit(store, content, name, workspace_id="ws_principal", profile_id="loja_oficial",
                                   principal_id="t")
        batch = store.get_import_batch(committed["batch_id"], "ws_principal") or {}
        assert json.loads(batch["manifest"])["profile"]["version"] == base_profile.PROFILE_VERSION, name


def test_correlations_are_exact_decimal_over_complete_pairs_only() -> None:
    rows = [
        {"spend": str(i), "revenue": str(2 * i), "orders": str(11 - i), "clicks": "5", "roas": str(20 * i),
         "impressions": str(10 * i) if i % 3 else None}
        for i in range(1, 11)
    ]
    profile = base_profile.profile(rows, columns_read={"spend": "Investimento", "revenue": "Receita",
                                                       "orders": "Pedidos", "clicks": "Cliques", "roas": "ROAS",
                                                       "impressions": "Impressões"})
    correlations = {(c["a"], c["b"]): c for c in profile["parts"][0]["correlations"]}
    assert correlations[("spend", "revenue")]["r"] == "1" and correlations[("spend", "revenue")]["n"] == 10
    assert correlations[("spend", "orders")]["r"] == "-1"
    # Impressões ausentes saem do par (só 7 pares completos < mínimo de 8): nunca viram zero na conta.
    assert not any("impressions" in (a, b) for a, b in correlations)
    # Constante não tem variância: nenhuma correlação com clicks.
    assert not any("clicks" in (a, b) for a, b in correlations)
    # Taxa recalculada pelo app (ROAS) fica fora: correlação mecânica com as próprias variáveis.
    assert not any("roas" in (a, b) for a, b in correlations)


def test_sales_profile_names_buyer_columns_but_never_shows_their_values(client: TestClient) -> None:
    from tests.test_ml_sales_report import default_rows
    from tests.test_ml_sales_report import workbook as sales_workbook

    body = client.post("/api/v1/ml-reports/preview", files={"file": ("vendas.xlsx", sales_workbook(default_rows()))}).json()
    text = json.dumps(body["profile"], ensure_ascii=False)
    for secret in ("Fulano", "123.456.789-00", "Rua Secreta", "BR123", "Cidade X"):
        assert secret not in text
    reasons = {c["name"]: c["reason"] for c in body["profile"]["columns_ignored"]}
    assert any(r == "dado do comprador: nunca é lido" for r in reasons.values())
    sale_fee = column(body["profile"], "sale_fee")
    assert not sale_fee["from_file"] and sale_fee["label"].startswith("Tarifa")


def test_missing_patterns_group_absence_by_line() -> None:
    complete = [{"spend": "10", "revenue": "20", "impressions": "100"}] * 4
    no_impressions = [{"spend": "10", "revenue": "20", "impressions": None}] * 3
    no_revenue_or_impressions = [{"spend": "10", "revenue": None, "impressions": ""}] * 2
    no_spend = [{"spend": None, "revenue": "20", "impressions": "100"}]
    rows = complete + no_impressions + no_revenue_or_impressions + no_spend
    profile = base_profile.profile(rows, columns_read={"spend": "Investimento", "revenue": "Receita",
                                                       "impressions": "Impressões"})

    assert profile["version"] == "perfil_base/v3"
    part = profile["parts"][0]
    assert part["complete_rows"] == 4
    assert part["missing_patterns"] == [
        {"fields": ["impressions"], "labels": ["Impressões"], "rows": 3, "pct": "30"},
        {"fields": ["revenue", "impressions"], "labels": ["Receita", "Impressões"], "rows": 2, "pct": "20"},
        {"fields": ["spend"], "labels": ["Investimento"], "rows": 1, "pct": "10"},
    ]
