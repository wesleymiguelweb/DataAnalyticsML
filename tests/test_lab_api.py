"""Rotas do Laboratório: catálogo, consulta SQL, perfil (EDA) e exportação sobre as bases publicadas."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import lab_service
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_ml_campaign_summary_report import _row
from tests.test_ml_campaign_summary_report import _workbook as campaign_workbook
from tests.test_ml_sales_report import sale, workbook
from tests.test_projection_api import MONTHS, revenue_of, seed_sales

BASE = "/api/v1/lab"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    local = LocalStore(tmp_path / "lab.db")
    local.initialize()
    monkeypatch.setattr(app.state, "local_store", local, raising=False)
    lab_service.clear_cache()
    return local


@pytest.fixture
def client(store: LocalStore) -> TestClient:
    return TestClient(app)


def post(client: TestClient, path: str, sql: str, **extra):
    return client.post(f"{BASE}/{path}", json={"sql": sql, **extra})


def seed_days(client: TestClient, start: str, end: str, first_order: int) -> None:
    """Vendas de um intervalo com números de pedido próprios (o mesmo pedido em outro arquivo substituiria o anterior)."""
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    rows = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        rows.append(sale(str(first_order + offset), f"{day.day} de {MONTHS[day.month - 1]} de {day.year} 10:00 hs.",
                         "Entregue", 1, 100.0, -10.0, "", 90.0, price=100.0))
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("vendas.xlsx", workbook(rows))}, data={"confirm": "true"})
    assert response.status_code == 201, response.text


def gross_in_december() -> Decimal:
    return sum((Decimal(str(revenue_of(date(2026, 12, d)))) for d in range(1, 9)), Decimal(0))


def test_empty_workspace_has_a_catalog_and_empty_tables(client: TestClient) -> None:
    body = client.get(f"{BASE}/catalog").json()
    names = [t["name"] for t in body["tables"]]
    assert "vendas_itens" in names and "ads_campanha_semana" in names and "negocio_mes" in names
    assert all(t["rows"] == 0 for t in body["tables"]) and body["data_as_of"] is None
    assert len(body["templates"]) >= 10 and {"id", "title", "question", "sql", "group"} <= set(body["templates"][0])
    assert body["limits"]["default_rows"] == 1000 and body["limits"]["max_chars"] == 20_000
    assert post(client, "query", "SELECT count(*) AS n FROM vendas_itens").json()["rows"] == [[0]]


def test_query_reads_the_published_sales_and_keeps_money_exact(client: TestClient) -> None:
    seed_sales(client)
    body = client.get(f"{BASE}/catalog").json()
    sales = next(t for t in body["tables"] if t["name"] == "vendas_itens")
    assert sales["rows"] == 130 and sales["date_from"] == "2026-08-01" and sales["date_to"] == "2026-12-08"
    assert body["data_as_of"] == "2026-12-08"
    result = post(client, "query", "SELECT sum(valor_linha) AS bruto FROM vendas_itens WHERE mes = DATE '2026-12-01'").json()
    assert Decimal(result["rows"][0][0]) == gross_in_december()
    assert result["columns"][0]["name"] == "bruto" and result["columns"][0]["kind"] == "number"
    assert result["fingerprint"] and result["data_version"] and result["run_id"].startswith("lab_query_")


def test_lab_parity_with_the_query_engine(client: TestClient) -> None:
    seed_sales(client)
    engine = client.post("/api/v1/query", json={
        "dataset": "vendas", "metrics": ["faturamento_bruto"], "date_from": "2026-12-01", "date_to": "2026-12-08"})
    assert engine.status_code == 200, engine.text
    lab = post(client, "query", "SELECT sum(valor_linha) FROM vendas_itens WHERE data BETWEEN '2026-12-01' AND '2026-12-08'").json()
    assert Decimal(lab["rows"][0][0]) == Decimal(str(engine.json()["totals"]["faturamento_bruto"]))


def test_the_global_period_does_not_cut_the_lab(client: TestClient) -> None:
    seed_sales(client)
    sql = "SELECT count(*) FROM vendas_itens"
    wide = post(client, "query", sql).json()["rows"][0][0]
    narrow = client.post(f"{BASE}/query?period_from=2026-12-01&period_to=2026-12-02", json={"sql": sql}).json()["rows"][0][0]
    assert wide == narrow == 130


def test_campaign_weeks_are_available_with_the_ratio_computed_from_sums(client: TestClient) -> None:
    rows = [_row("Alpha", "2026-11-02", "2026-11-08", spend="50.00", revenue="400.00"),
            _row("Beta", "2026-11-02", "2026-11-08", spend="50.00", revenue="100.00", drev="75.00", irev="25.00")]
    assert client.post("/api/v1/ml-reports/commit", files={"file": ("camp.xlsx", campaign_workbook(rows))},
                       data={"confirm": "true"}).status_code == 201
    body = post(client, "query", "SELECT sum(gasto) g, sum(receita) r, round(sum(receita)/sum(gasto), 2) roas FROM ads_campanha_semana").json()
    assert [Decimal(body["rows"][0][0]), Decimal(body["rows"][0][1])] == [Decimal("100.00"), Decimal("500.00")]
    assert body["rows"][0][2] == pytest.approx(5.0)      # 500 ÷ 100, não a média de 8 e 2


def test_new_import_and_rollback_change_what_the_next_query_sees(client: TestClient, store: LocalStore) -> None:
    seed_days(client, "2026-12-01", "2026-12-04", 100)
    first = post(client, "query", "SELECT count(*) FROM vendas_itens").json()
    assert first["rows"] == [[4]]
    seed_days(client, "2026-12-05", "2026-12-08", 200)
    second = post(client, "query", "SELECT count(*) FROM vendas_itens").json()
    assert second["rows"] == [[8]] and second["data_version"] != first["data_version"]
    assert second["fingerprint"] != first["fingerprint"]
    newest = max(store.list_import_batches("ws_principal"), key=lambda b: b["committed_at"])
    assert store.rollback_import_batch(newest["batch_id"], "ws_principal", "teste")
    third = post(client, "query", "SELECT count(*) FROM vendas_itens").json()
    assert third["rows"] == [[4]]


def test_each_run_is_persisted_as_an_analysis_run_once(client: TestClient, store: LocalStore) -> None:
    seed_sales(client, "2026-12-01", "2026-12-02")
    one = post(client, "query", "SELECT 1 AS a").json()
    two = post(client, "query", "SELECT 1 AS a").json()
    assert one["run_id"] == two["run_id"]
    runs = [r for r in store.list_analysis_runs() if r["analysis_type"] == "lab_sql"]
    assert len(runs) == 1 and runs[0]["query_fingerprint"] == one["fingerprint"]
    assert runs[0]["sql"] == "SELECT 1 AS a" and runs[0]["row_count"] == 1 and runs[0]["workspace_id"] == "ws_principal"


@pytest.mark.parametrize("sql,fragment", [
    ("DROP TABLE vendas_itens", "SELECT"),
    ("SELECT * FROM read_csv('/etc/passwd')", "não é permitida"),
    ("SELECT * FROM tabela_inexistente", "tabelas disponíveis"),
    ("SELEC 1", "Erro no SQL"),
    ("   ", "vazia"),
    ("SELECT 1; SELECT 2", "uma consulta"),
])
def test_refused_queries_are_422_with_a_plain_message(client: TestClient, sql: str, fragment: str) -> None:
    response = post(client, "query", sql)
    assert response.status_code == 422
    assert fragment.lower() in response.json()["detail"].lower()


def test_row_limit_is_enforced_and_capped(client: TestClient) -> None:
    body = post(client, "query", "SELECT * FROM range(5000) t(n)", limit=10).json()
    assert body["row_count"] == 10 and body["truncated"] is True and body["total_rows"] == 5000
    assert post(client, "query", "SELECT 1", limit=10_000_000).status_code == 422


def test_giant_cells_are_cut_and_reported_by_query_and_export(client: TestClient) -> None:
    sql = "SELECT repeat('x', 3000000) AS grande, 1 AS n"
    body = post(client, "query", sql).json()
    assert len(body["rows"][0][0]) == 2001 and body["rows"][0][1] == 1 and body["cells_truncated"] == 1
    assert post(client, "query", "SELECT 1").json()["cells_truncated"] == 0
    text = post(client, "export", sql).content.decode("utf-8-sig")
    assert any(line.startswith("# Aviso: 1 célula(s) de texto longo cortada(s)") for line in text.split("\r\n"))
    assert len(text) < 10_000  # o CSV não carrega os 3 MB


def test_profile_describes_the_result_and_never_claims_causation(client: TestClient) -> None:
    seed_sales(client)
    body = post(client, "profile", "SELECT data, valor_linha, quantidade, status FROM vendas_itens").json()
    assert body["analysis_type"] == "exploratory_profile" and body["rows"] == 130
    names = {c["name"]: c for c in body["columns"]}
    assert names["valor_linha"]["kind"] == "number" and names["data"]["kind"] == "date" and names["status"]["top"]
    assert any("causa" in note for note in body["notes"]) and body["run_id"].startswith("lab_profile_")
    assert names["valor_linha"]["min"] == 100.0 and names["valor_linha"]["max"] == 200.0


def test_export_is_a_safe_pt_br_csv_with_a_manifest(client: TestClient) -> None:
    seed_sales(client, "2026-12-01", "2026-12-02")
    response = post(client, "export", "SELECT data, valor_linha, '=1+1' AS risco, NULL AS vazio FROM vendas_itens ORDER BY data")
    assert response.status_code == 200 and response.headers["content-type"].startswith("text/csv")
    assert "attachment" in response.headers["content-disposition"] and ".csv" in response.headers["content-disposition"]
    text = response.content.decode("utf-8-sig")
    lines = text.strip().split("\r\n")
    assert lines[0].startswith("# Laboratório SQL") and any(line.startswith("# Dados até") for line in lines)
    assert any(line.startswith("# Impressão digital") for line in lines)
    header = next(i for i, line in enumerate(lines) if line.startswith("data;"))
    assert lines[header] == "data;valor_linha;risco;vazio"
    assert lines[header + 1].startswith("2026-12-01;100,00;'=1+1;")        # vírgula decimal, fórmula neutralizada, NULL vazio


def test_unknown_workspace_is_refused(client: TestClient) -> None:
    assert client.get(f"{BASE}/catalog", params={"workspace_id": "ws_de_outro"}).status_code == 403
    assert client.post(f"{BASE}/query", json={"sql": "SELECT 1", "workspace_id": "ws_de_outro"}).status_code == 403


def test_other_profile_data_is_not_visible(client: TestClient, store: LocalStore) -> None:
    seed_sales(client, "2026-12-01", "2026-12-02")
    other = client.post(f"{BASE}/query", json={"sql": "SELECT count(*) FROM vendas_itens", "profile_id": "outra_loja"}).json()
    assert other["rows"] == [[0]]


def test_buyer_personal_data_has_no_column_in_the_lab(client: TestClient) -> None:
    body = client.get(f"{BASE}/catalog").json()
    columns = {c["name"] for t in body["tables"] for c in t["columns"]}
    assert not columns & {"comprador", "nome", "documento", "cpf", "endereco", "rastreio", "cidade", "estado", "cep"}


def test_months_constant_is_used_by_the_seed(client: TestClient) -> None:
    assert len(MONTHS) == 12   # guarda: o helper de vendas depende dos meses em português


def test_dimensions_are_built_from_the_imported_facts_and_do_not_move_data_as_of(client: TestClient) -> None:
    """Planilha de vendas importada de verdade → dim_data cobre os dias dela; o "dados até" continua vindo dos fatos."""
    seed_days(client, "2026-12-01", "2026-12-08", 7000)
    body = client.get(f"{BASE}/catalog").json()
    tables = {t["name"]: t for t in body["tables"]}
    assert (tables["dim_data"]["role"], tables["vendas_itens"]["role"]) == ("dimensao", "fato")
    assert tables["dim_data"]["rows"] == 8 and body["data_as_of"] == "2026-12-08"
    assert {c["name"]: c["aggregation"] for c in tables["vendas_itens"]["columns"]}["valor_linha"] == "soma"
    days = post(client, "query", "SELECT count(*) FILTER (WHERE com_venda_importada) AS dias, min(data), max(data) FROM dim_data")
    assert days.json()["rows"] == [[8, "2026-12-01", "2026-12-08"]]
    joined = post(client, "query", "SELECT sum(v.valor_linha) = (SELECT sum(valor_linha) FROM vendas_itens) "
                                   "FROM vendas_itens v JOIN dim_data d USING (data)")
    assert joined.json()["rows"] == [[True]]
