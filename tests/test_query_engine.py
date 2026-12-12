"""Importação direta + consultas: período global, versão mais recente, cruzamento vendas × Ads."""

from __future__ import annotations

import io
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import query_engine as engine
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period
from backend.app.main import app
from tests.test_ml_ads_report import HEADER as ADS_HEADER
from tests.test_ml_ads_report import _row as ads_row
from tests.test_ml_sales_report import default_rows, sale, workbook


def ads_workbook(rows: list[tuple[object, ...]]) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Relatório Anúncios patrocinados"
    sheet.append(("Relatório Anúncios patrocinados",))
    sheet.append(ADS_HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "query.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def publish(client: TestClient, content: bytes, name: str = "vendas.xlsx"):
    return client.post("/api/v1/ml-reports/commit", files={"file": (name, content)}, data={"confirm": "true"})


def query(client: TestClient, body: dict, period: str = ""):
    return client.post(f"/api/v1/query{period}", json=body)


def test_preview_does_not_write_and_commit_requires_confirmation(client: TestClient) -> None:
    preview = client.post("/api/v1/ml-reports/preview", files={"file": ("x.xlsx", workbook(default_rows()))})
    assert preview.status_code == 200
    body = preview.json()
    assert body["detected"] == "ml_sales" and body["rows_valid"] == 5 and body["rows_quarantined"] == 1
    assert body["changes"]["new_items"] == 5
    assert client.get("/api/v1/analytics/imported-summary").json().get("records", 0) in (0, None)
    refused = client.post("/api/v1/ml-reports/commit", files={"file": ("x.xlsx", workbook(default_rows()))})
    assert refused.status_code == 422


def test_unknown_file_is_not_detected(client: TestClient) -> None:
    response = client.post("/api/v1/ml-reports/preview", files={"file": ("x.csv", b"a;b\n1;2\n")})
    assert response.status_code == 200 and response.json()["detected"] is None


def test_query_by_month_uses_ratio_of_sums_and_global_period(client: TestClient) -> None:
    assert publish(client, workbook(default_rows())).status_code == 201
    result = query(client, {"dataset": "vendas", "dimensions": ["mes"], "metrics": ["faturamento_bruto", "pedidos", "ticket_medio", "cancelamento_pct"]})
    assert result.status_code == 200
    rows = {r["keys"]["mes"]: r["values"] for r in result.json()["rows"]}
    # dezembro: 100 + 40 + 90 = 230 em 3 pedidos (o pacote é 1 pedido); cancelado 40 → 17,39%.
    assert rows["2026-12"]["faturamento_bruto"] == "230.00"
    assert rows["2026-12"]["pedidos"] == "3"
    assert rows["2026-12"]["ticket_medio"] == "76.67"
    assert rows["2026-12"]["cancelamento_pct"] == "17.39"
    assert rows["2026-11"]["faturamento_bruto"] == "50.00"

    november = query(client, {"dataset": "vendas", "metrics": ["faturamento_bruto"]}, "?period_from=2026-11-01&period_to=2026-11-30")
    assert november.json()["totals"]["faturamento_bruto"] == "50.00"
    assert november.headers["X-Periodo-Aplicado"] == "2026-11-01..2026-11-30"

    summary = client.get("/api/v1/analytics/imported-summary?period_from=2026-12-01&period_to=2026-12-31").json()
    assert summary["metrics"]["line_amount"] == "230.00"


def test_invalid_period_and_disallowed_query_are_refused(client: TestClient) -> None:
    assert client.get("/api/v1/analytics/imported-summary?period_from=2026-12-31&period_to=2026-12-01").status_code == 422
    assert query(client, {"dataset": "vendas", "dimensions": ["campanha"], "metrics": ["faturamento_bruto"]}).status_code == 422
    assert query(client, {"dataset": "vendas_x_ads", "metrics": ["gasto_ads"], "filters": {"sku": ["A"]}}).status_code == 422
    assert query(client, {"dataset": "vendas", "metrics": ["faturamento_bruto"], "sql": "drop"}).status_code == 422


def test_newest_export_wins_and_the_replaced_version_is_not_kept(client: TestClient) -> None:
    first = publish(client, workbook(default_rows()))
    assert first.status_code == 201
    updated = default_rows()
    updated[0] = sale("1001", "3 de dezembro de 2026 13:47 hs.", "Devolução finalizada", 2, 100.0, -17.0, -20.0, 0.0,
                      refund=-63.0, price=50.0)
    second = publish(client, workbook(updated), "vendas_dezembro.xlsx")
    assert second.status_code == 201
    body = {"dataset": "vendas", "dimensions": ["status"], "metrics": ["faturamento_bruto", "itens"]}
    rows = {r["keys"]["status"]: r["values"] for r in query(client, body).json()["rows"]}
    assert rows["Devolvida"]["itens"] == "2"  # 1001 (nova versão) + 1004
    total = query(client, {"dataset": "vendas", "metrics": ["faturamento_bruto", "itens"]}).json()["totals"]
    assert total == {"faturamento_bruto": "280.00", "itens": "5"}  # sem contar 1001 duas vezes

    # ADR 0019: a versão superada não fica guardada; o lote antigo fica só como registro (período coberto).
    facts = client.get("/api/v1/datasets/facts", params={"dataset_type": "order_items"}).json()["items"]
    assert len(facts) == 5 and {f["batch_id"] for f in facts} == {second.json()["batch_id"]}
    batches = {b["batch_id"]: b for b in client.get("/api/v1/datasets/batches").json()["items"]}
    old = batches[first.json()["batch_id"]]
    assert old["status"] == "active" and old["manifest"]["facts_replaced"] == 5
    assert old["manifest"]["replaced_by"] == second.json()["batch_id"]

    # Reverter o lote novo não ressuscita a versão velha: sem dado, a consulta fica vazia (nunca o número antigo).
    rollback = client.post(f"/api/v1/datasets/batches/{second.json()['batch_id']}/rollback", data={"reason": "teste"})
    assert rollback.status_code == 200
    assert query(client, body).json()["rows"] == []
    assert client.get("/api/v1/datasets/facts", params={"dataset_type": "order_items"}).json()["items"] == []


def test_sales_x_ads_only_uses_ads_periods_inside_the_range(client: TestClient) -> None:
    # Vendas do mês inteiro (1º e 30/11 no mesmo arquivo): só assim gasto do mês ÷ vendas do mês é TACOS.
    rows = [
        sale("1", "1 de novembro de 2026 10:00 hs.", "Entregue", 2, 200.0, -30.0, -20.0, 150.0, listing="MLB1", price=100.0),
        sale("2", "30 de novembro de 2026 10:00 hs.", "Entregue", 1, 80.0, -12.0, "", 68.0, listing="MLB9", price=80.0),
    ]
    assert publish(client, workbook(rows)).status_code == 201
    ads = ads_workbook([
        ads_row("Campanha A", "MLB1", spend="20.00", revenue="300.00", direct_revenue="200.00", indirect_revenue="100.00"),
        ads_row("Campanha A", "MLB77", spend="5.00", revenue="0", direct_revenue="0", indirect_revenue="0",
                direct_orders=0, total_orders=0),
    ])
    committed = publish(client, ads, "ads.xlsx")
    assert committed.status_code == 201 and committed.json()["kind"] == "ml_ads"
    # O mesmo período de novo é idempotente; um período sobreposto diferente seria recusado.
    assert publish(client, ads, "ads.xlsx").json()["idempotent"] is True

    body = {"dataset": "vendas_x_ads", "dimensions": ["anuncio"], "metrics": ["faturamento_bruto", "gasto_ads", "acos", "tacos", "resultado_apos_ads"], "sort": "gasto_ads"}
    november = query(client, body, "?period_from=2026-11-01&period_to=2026-11-30").json()
    by_listing = {r["keys"]["anuncio"]: r["values"] for r in november["rows"]}
    assert by_listing["MLB1"]["gasto_ads"] == "20.00"
    assert by_listing["MLB1"]["tacos"] == "10.00"  # 20 / 200
    assert by_listing["MLB1"]["acos"] == "6.67"  # 20 / 300 (receita atribuída)
    assert by_listing["MLB1"]["resultado_apos_ads"] == "130.00"  # 200 − 30 − 20 − 20
    assert by_listing["MLB9"]["gasto_ads"] == "0.00"  # anúncio fora do relatório de Ads: sem gasto
    # Anúncio com gasto e sem venda no período: vendeu zero, resultado negativo, TACOS sem denominador.
    assert by_listing["MLB77"]["faturamento_bruto"] == "0.00"
    assert by_listing["MLB77"]["resultado_apos_ads"] == "-5.00"
    assert by_listing["MLB77"]["tacos"] is None
    assert november["alignment"]["aligned"] is True

    partial = query(client, body, "?period_from=2026-11-10&period_to=2026-11-30").json()
    assert partial["totals"]["gasto_ads"] is None
    assert partial["totals"]["resultado_apos_ads"] is None
    assert partial["ads_excluded_periods"] == [{"from": "2026-11-01", "to": "2026-11-30"}]


def test_sales_x_ads_blocks_mixed_metrics_when_sales_do_not_cover_the_ads_period(client: TestClient) -> None:
    # Vendas só de 10 a 12/11 e Ads de novembro inteiro: R$ 20 de gasto do mês ÷ R$ 200 de três dias não é TACOS.
    rows = [
        sale("1", "10 de novembro de 2026 10:00 hs.", "Entregue", 2, 200.0, -30.0, -20.0, 150.0, listing="MLB1", price=100.0),
        sale("2", "12 de novembro de 2026 10:00 hs.", "Entregue", 1, 80.0, -12.0, "", 68.0, listing="MLB9", price=80.0),
    ]
    assert publish(client, workbook(rows)).status_code == 201
    ads = ads_workbook([
        ads_row("Campanha A", "MLB1", spend="20.00", revenue="300.00", direct_revenue="200.00", indirect_revenue="100.00"),
    ])
    assert publish(client, ads, "ads.xlsx").status_code == 201
    body = {"dataset": "vendas_x_ads", "dimensions": ["anuncio"],
            "metrics": ["faturamento_bruto", "gasto_ads", "acos", "tacos", "participacao_ads", "resultado_apos_ads"]}
    result = query(client, body, "?period_from=2026-11-01&period_to=2026-11-30").json()
    mlb1 = next(r for r in result["rows"] if r["keys"]["anuncio"] == "MLB1")
    # Cada lado continua certo sozinho: faturamento das vendas, gasto e ACOS dos Ads.
    assert mlb1["values"]["faturamento_bruto"] == "200.00" and mlb1["values"]["gasto_ads"] == "20.00"
    assert mlb1["values"]["acos"] == "6.67"
    for metric in ("tacos", "participacao_ads", "resultado_apos_ads"):
        assert mlb1["values"][metric] is None
        assert result["totals"][metric] is None
        assert result["totals_coverage"][metric]["status"] == "unavailable"
    assert result["alignment"]["sales_complete"] is False and result["alignment"]["aligned"] is False
    assert any("não cobrem todo o período dos Ads" in w and "começa em 10/11/2026" in w for w in result["warnings"])


def test_pagination_sort_and_csv_export_are_safe(client: TestClient) -> None:
    rows = [
        sale(str(i), "5 de novembro de 2026 10:00 hs.", "Entregue", 1, float(10 + i), -1.0, "", float(9 + i),
             sku=f"SKU-{i}", listing=f"MLB{i}", price=float(10 + i))
        for i in range(1, 8)
    ]
    rows.append(sale("99", "5 de novembro de 2026 10:00 hs.", "Entregue", 1, 5.0, -1.0, "", 4.0, sku="@SUM(1+1)", price=5.0))
    assert publish(client, workbook(rows)).status_code == 201
    body = {"dataset": "vendas", "dimensions": ["sku"], "metrics": ["faturamento_bruto"], "sort": "faturamento_bruto", "sort_dir": "desc", "page_size": 3}
    page1 = query(client, body).json()
    assert page1["total"] == 8 and page1["has_more"] is True
    assert [r["keys"]["sku"] for r in page1["rows"]] == ["SKU-7", "SKU-6", "SKU-5"]
    page3 = query(client, {**body, "page": 3}).json()
    assert page3["has_more"] is False and len(page3["rows"]) == 2
    export = client.post("/api/v1/query/export", json=body)
    text = export.content.decode("utf-8-sig")
    assert "'@SUM(1+1)" in text and "Faturamento bruto" in text and "17,00" in text


def test_engine_rejects_period_split_of_sales_into_unknown_metric() -> None:
    spec = engine.QuerySpec(dataset="ads", dimensions=["dia"], metrics=["gasto_ads"], filters={}, period=Period(None, None))
    with pytest.raises(engine.QueryError):
        engine.validate(spec)


def test_monthly_ads_never_enter_a_shorter_window(client: TestClient) -> None:
    rows = [sale("1", "10 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 90.0, listing="MLB1", price=100.0)]
    assert publish(client, workbook(rows)).status_code == 201
    ads = ads_workbook([ads_row("Campanha A", "MLB1", spend="20.00", revenue="300.00", direct_revenue="200.00", indirect_revenue="100.00")])
    assert publish(client, ads, "ads.xlsx").status_code == 201

    month = client.get("/api/v1/analytics/cockpit?period_from=2026-11-01&period_to=2026-11-30").json()
    assert month["kpis"]["spend"] == "20.00"
    for query_string in ("period_from=2026-11-27&period_to=2026-12-03", "date_from=2026-11-15&date_to=2026-12-03"):
        week = client.get(f"/api/v1/analytics/cockpit?{query_string}").json()
        assert week["kpis"]["spend"] is None
        assert any(h["title"] == "Ads publicados fora deste período" for h in week["highlights"])
