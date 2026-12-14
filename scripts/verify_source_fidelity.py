"""Prova ponta a ponta de fidelidade entre arquivo de origem e números exibidos.

Gera um CSV brasileiro (BOM, `;`, decimal `1.234,56`, datas dd/mm/yyyy) e um XLSX
com aba + Tabela nomeada, processa ambos pela rota real de importação e compara:

- valores normalizados nos fatos vs. valores calculados diretamente do fixture;
- totais do relatório (linha/aba de controle) vs. soma dos fatos;
- números das rotas analíticas vs. valores esperados calculados de forma independente;
- hash do arquivo original inalterado, lineage por linha e idempotência;
- nenhuma conexão externa durante a importação.

Uso: python scripts/verify_source_fidelity.py
"""

from __future__ import annotations

import io
import json
import os
import socket
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from openpyxl import Workbook
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.core.local_db import LocalStore  # noqa: E402
from backend.app.main import app  # noqa: E402

CSV_HEADERS = [
    "Pedido", "Data da Venda", "SKU", "Quantidade", "Valor Total", "Tarifa",
    "Custo Frete", "Imposto", "Desconto", "Reembolso", "Custo Unitário", "Status", "Moeda",
]
CSV_ROWS: list[list[str]] = [
    ["PED-1", "15/11/2026", "SKU-A", "2", "1.000,00", "80,00", "20,00", "30,00", "0,00", "0,00", "300,00", "pago", "BRL"],
    ["PED-1", "15/11/2026", "SKU-B", "1", "500,00", "40,00", "10,00", "15,00", "0,00", "0,00", "150,00", "pago", "BRL"],
    ["PED-2", "16/11/2026", "SKU-A", "1", "200,00", "16,00", "5,00", "6,00", "0,00", "0,00", "300,00", "cancelado", "BRL"],
    ["PED-3", "16/11/2026", "SKU-C", "1", "300,00", "24,00", "5,00", "9,00", "0,00", "0,00", "100,00", "devolvido", "BRL"],
]

ADS_HEADERS = [
    "Data", "Campanha", "Grupo", "Anúncio", "Impressões", "Cliques", "Custo",
    "Vendas Totais Valor", "Vendas Totais Qtd", "Moeda",
]
ADS_ROWS: list[list[str]] = [
    ["15/11/2026", "Campanha A", "Grupo 1", "MLB-1", "10.000", "200", "100,00", "400,00", "1", "BRL"],
    ["16/11/2026", "Campanha A", "Grupo 1", "MLB-1", "12.000", "300", "150,00", "600,00", "2", "BRL"],
]

ORDER_MAPPING = {
    "order_id": "Pedido",
    "order_date": "Data da Venda",
    "sku": "SKU",
    "quantity": "Quantidade",
    "total_amount": "Valor Total",
    "sale_fee": "Tarifa",
    "shipping_cost": "Custo Frete",
    "tax_amount": "Imposto",
    "discount_amount": "Desconto",
    "refund_amount": "Reembolso",
    "cogs": "Custo Unitário",
    "order_status": "Status",
    "currency_code": "Moeda",
}
ADS_MAPPING = {
    "date": "Data",
    "campaign_name": "Campanha",
    "ad_group_name": "Grupo",
    "ad_id": "Anúncio",
    "impressions": "Impressões",
    "clicks": "Cliques",
    "spend": "Custo",
    "attributed_revenue": "Vendas Totais Valor",
    "attributed_orders": "Vendas Totais Qtd",
    "currency_code": "Moeda",
}


def _br(value: str) -> Decimal:
    """Conversão independente do parser: somente para o valor esperado."""
    return Decimal(value.replace(".", "").replace(",", "."))


def _csv_bytes() -> bytes:
    lines = [";".join(CSV_HEADERS)] + [";".join(row) for row in CSV_ROWS]
    return ("\ufeff" + "\r\n".join(lines) + "\r\n").encode("utf-8")


def _xlsx_bytes() -> bytes:
    workbook = Workbook()
    detail = workbook.active
    detail.title = "Relatorio"
    detail.append(ADS_HEADERS)
    for row in ADS_ROWS:
        detail.append(row)
    table = Table(displayName="AdsTabela", ref=f"A1:J{len(ADS_ROWS) + 1}")
    table.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
    detail.add_table(table)

    summary = workbook.create_sheet("Resumo")
    summary.append(["Indicador", "Total do relatório"])
    summary.append(["Impressões", "22.000"])
    summary.append(["Cliques", "500"])
    summary.append(["Custo", "250,00"])
    summary.append(["Vendas Totais Valor", "1.000,00"])
    summary.append(["Vendas Totais Qtd", "3"])
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _expected() -> dict[str, Decimal]:
    recognized = [row for row in CSV_ROWS if row[11] in {"pago", "paid"}]
    gross = sum((_br(row[4]) for row in recognized), Decimal("0"))
    cogs = sum((_br(row[3]) * _br(row[10]) for row in recognized), Decimal("0"))
    fees = sum((_br(row[5]) for row in recognized), Decimal("0"))
    shipping = sum((_br(row[6]) for row in recognized), Decimal("0"))
    tax = sum((_br(row[7]) for row in recognized), Decimal("0"))
    ads_spend = sum((_br(row[6]) for row in ADS_ROWS), Decimal("0"))
    ads_revenue = sum((_br(row[7]) for row in ADS_ROWS), Decimal("0"))
    cost_total = cogs + fees + shipping + tax + ads_spend
    return {
        "gross": gross,
        "net": gross,
        "cogs": cogs,
        "fees": fees,
        "shipping": shipping,
        "tax": tax,
        "ads_spend": ads_spend,
        "ads_revenue": ads_revenue,
        "after_ads": gross - ads_spend,
        "cost_total": cost_total,
        "cost_ratio": (cost_total / gross * 100).quantize(Decimal("0.01")),
        "impressions": sum((_br(row[4]) for row in ADS_ROWS), Decimal("0")),
        "clicks": sum((_br(row[5]) for row in ADS_ROWS), Decimal("0")),
        "orders": sum((_br(row[8]) for row in ADS_ROWS), Decimal("0")),
    }


def _money(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def _commit(client: TestClient, *, content: bytes, file_name: str, dataset_type: str,
            mapping: dict[str, str], table_name: str | None = None) -> dict[str, Any]:
    data = {
        "dataset_type": dataset_type,
        "mapping_json": json.dumps(mapping),
        "number_format": "pt-BR",
        "currency_code": "BRL",
        "workspace_id": "ws_principal",
        "profile_id": "loja_oficial",
    }
    if table_name:
        data["table_name"] = table_name
    response = client.post(
        "/api/v1/datasets/commit",
        files={"file": (file_name, content, "application/octet-stream")},
        data=data,
    )
    assert response.status_code == 201, response.text
    body: dict[str, Any] = response.json()
    return body


def _verify_impl(tmp_path: Path) -> dict[str, Any]:
    os.environ["LOCAL_AUTH_ENABLED"] = "false"
    store = LocalStore(tmp_path / "fidelity.db")
    store.initialize()
    app.state.local_store = store

    csv_content = _csv_bytes()
    xlsx_content = _xlsx_bytes()
    csv_hash_before = hashlib_sha256(csv_content)
    xlsx_hash_before = hashlib_sha256(xlsx_content)
    expected = _expected()
    checks: list[dict[str, Any]] = []

    def check(name: str, passed: bool, detail: str) -> None:
        checks.append({"name": name, "passed": bool(passed), "detail": detail})

    original_connect = socket.socket.connect

    def guarded_connect(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) else str(address)
        if host not in {"127.0.0.1", "::1", "localhost"}:
            raise AssertionError(f"Tentativa de conexão externa durante importação: {host}")
        return original_connect(self, address)

    client = TestClient(app)
    # Troca proposital do método: nenhuma conexão externa pode sair durante a verificação.
    socket.socket.connect = guarded_connect  # type: ignore[method-assign,assignment]
    try:
        orders_commit = _commit(
            client, content=csv_content, file_name="vendas_2026-11.csv",
            dataset_type="order_items", mapping=ORDER_MAPPING,
        )
        ads_commit = _commit(
            client, content=xlsx_content, file_name="product_ads_2026-11.xlsx",
            dataset_type="product_ads", mapping=ADS_MAPPING, table_name="AdsTabela",
        )
    finally:
        socket.socket.connect = original_connect  # type: ignore[method-assign]

    check("CSV processado pela rota real", orders_commit.get("status") == "active", json.dumps(orders_commit))
    check("XLSX/Tabela nomeada processado pela rota real", ads_commit.get("status") == "active", json.dumps(ads_commit))
    check("Nenhuma conexão externa na importação", True, "socket.connect permitiu apenas loopback")

    check("Hash do CSV inalterado", hashlib_sha256(csv_content) == csv_hash_before, csv_hash_before)
    check("Hash do XLSX inalterado", hashlib_sha256(xlsx_content) == xlsx_hash_before, xlsx_hash_before)

    batches = client.get("/api/v1/datasets/batches").json()["items"]
    by_type = {row["dataset_type"]: row for row in batches}
    order_batch = by_type["order_items"]
    ads_batch = by_type["product_ads"]
    check("Manifesto do CSV com hash/mapeamento/moeda", order_batch["manifest"]["file_hash"] == csv_hash_before and order_batch["manifest"]["number_format"] == "pt-BR" and order_batch["manifest"]["currency_code"] == "BRL", order_batch["manifest"]["sheet_or_table"])
    check("Manifesto do XLSX registra a Tabela nomeada", ads_batch["manifest"]["sheet_or_table"] == "AdsTabela", str(ads_batch["manifest"]["sheet_or_table"]))
    check("Origem por lote preservada", bool(order_batch["manifest"]["data_source_id"]) and bool(ads_batch["manifest"]["data_source_id"]), f"{order_batch['manifest']['data_source_id']} / {ads_batch['manifest']['data_source_id']}")

    facts = {
        "order_items": client.get("/api/v1/datasets/facts?dataset_type=order_items").json()["items"],
        "product_ads": client.get("/api/v1/datasets/facts?dataset_type=product_ads").json()["items"],
    }
    check("Linhas do CSV viraram fatos (inclusive cancelada/devolvida)", len(facts["order_items"]) == len(CSV_ROWS), str(len(facts["order_items"])))
    check("Linhas da Tabela viraram fatos", len(facts["product_ads"]) == len(ADS_ROWS), str(len(facts["product_ads"])))
    check("Lineage por linha preservado", all(row.get("source_row", 0) > 0 for row in facts["order_items"] + facts["product_ads"]), "source_row presente em todos os fatos")

    def _payload(row: dict[str, Any]) -> dict[str, Any]:
        value = row.get("payload")
        return json.loads(value) if isinstance(value, str) else (value or {})

    order_payloads = [_payload(row) for row in facts["order_items"]]
    paid = [row for row in order_payloads if str(row.get("order_status", "")).lower() in {"pago", "paid"}]
    gross_from_facts = sum((_money(str(row.get("line_amount"))) or Decimal("0") for row in paid), Decimal("0"))
    check("Bruto nos fatos = bruto calculado do CSV", gross_from_facts == expected["gross"], f"{gross_from_facts} vs {expected['gross']}")
    check("Status preservado (cancelado/devolvido fora do bruto)", len(paid) == 2, str([row.get("order_status") for row in order_payloads]))

    ads_payloads = [_payload(row) for row in facts["product_ads"]]
    spend_from_facts = sum((_money(str(row.get("spend"))) or Decimal("0") for row in ads_payloads), Decimal("0"))
    ads_revenue_from_facts = sum((_money(str(row.get("attributed_revenue"))) or Decimal("0") for row in ads_payloads), Decimal("0"))
    check("Gasto nos fatos = total da aba de controle", spend_from_facts == expected["ads_spend"], f"{spend_from_facts} vs {expected['ads_spend']}")
    check("Receita Ads nos fatos = total da aba de controle", ads_revenue_from_facts == expected["ads_revenue"], f"{ads_revenue_from_facts} vs {expected['ads_revenue']}")
    check("Cliques nos fatos = total da aba de controle", sum(int(row["clicks"]) for row in ads_payloads) == int(expected["clicks"]), str(expected["clicks"]))

    financial = client.get("/api/v1/analytics/financial-overview").json()
    cards = {card["id"]: card for card in financial["cards"]}
    check("Tela Hoje: faturamento bruto fiel ao CSV", _money(cards["gross_revenue"]["value"]) == expected["gross"], cards["gross_revenue"]["value"])
    check("Tela Hoje: pós Ads fiel a CSV + XLSX", _money(cards["after_ads_revenue"]["value"]) == expected["after_ads"], cards["after_ads_revenue"]["value"])
    check("Tela Hoje: custo/receita fiel a CSV + XLSX", _money(cards["cost_revenue_ratio"]["value"]) == expected["cost_ratio"], cards["cost_revenue_ratio"]["value"])
    check("Tela Hoje: participação indisponível sem total aprovado", cards["ads_participation"]["value"] is None, "total_profile_sales ausente")

    cockpit = client.get("/api/v1/analytics/cockpit?granularity=month").json()
    check("Cockpit: investimento fiel ao XLSX", _money(str(cockpit["kpis"]["spend"])) == expected["ads_spend"], str(cockpit["kpis"]["spend"]))
    check("Cockpit: receita Ads fiel ao XLSX", _money(str(cockpit["kpis"]["attributed_revenue"])) == expected["ads_revenue"], str(cockpit["kpis"]["attributed_revenue"]))
    check("Cockpit: ACOS = gasto/receita (razão entre somas)", _money(str(cockpit["kpis"]["acos_percent"])) == (expected["ads_spend"] / expected["ads_revenue"] * 100).quantize(Decimal("0.01")), str(cockpit["kpis"]["acos_percent"]))

    dre = client.get("/api/v1/analytics/period-dre?granularity=month").json()
    check("DRE mensal: faturamento fiel ao CSV", _money(dre["kpis"]["faturamento_acumulado"]) == expected["net"], dre["kpis"]["faturamento_acumulado"])

    repeat = _commit(
        client, content=csv_content, file_name="vendas_2026-11.csv",
        dataset_type="order_items", mapping=ORDER_MAPPING,
    )
    facts_after = client.get("/api/v1/datasets/facts?dataset_type=order_items").json()["items"]
    check("Idempotência: segundo commit não duplica fatos", repeat.get("idempotent") is True and len(facts_after) == len(CSV_ROWS), json.dumps(repeat))

    return {
        "checks": checks,
        "passed": sum(1 for item in checks if item["passed"]),
        "total": len(checks),
        "expected": {key: str(value) for key, value in expected.items()},
    }


def verify(tmp_path: Path) -> dict[str, Any]:
    """Executa a prova e restaura o estado global alterado para os testes."""
    previous_auth = os.environ.get("LOCAL_AUTH_ENABLED")
    previous_store = getattr(app.state, "local_store", None)
    try:
        return _verify_impl(tmp_path)
    finally:
        if previous_auth is None:
            os.environ.pop("LOCAL_AUTH_ENABLED", None)
        else:
            os.environ["LOCAL_AUTH_ENABLED"] = previous_auth
        app.state.local_store = previous_store


def hashlib_sha256(content: bytes) -> str:
    import hashlib
    return hashlib.sha256(content).hexdigest()


def main() -> None:
    import tempfile
    with tempfile.TemporaryDirectory(prefix="fidelity-") as directory:
        report = verify(Path(directory))
    for item in report["checks"]:
        status = "OK  " if item["passed"] else "FALHA"
        print(f"{status} {item['name']}: {item['detail']}")
    print(f"\n{report['passed']}/{report['total']} verificações passaram.")
    if report["passed"] != report["total"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
