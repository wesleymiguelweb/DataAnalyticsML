"""Relatório de Vendas do Mercado Livre lido como sai do Seller Center (fixture sintética).

Cobre: cabeçalho deslocado, data por extenso, pacote com vários produtos (dinheiro na linha do
pacote, repartido entre os produtos), colunas de comprador nunca lidas, status em texto livre,
reconciliação com o Total, quarentena de linha ilegível e período tirado dos dados.
"""

from __future__ import annotations

import io
from decimal import Decimal

import openpyxl

from backend.app.imports import ml_sales_report as ml
from backend.app.pipeline.mapping import ValueNormalizer

HEADER = (
    "N.º de venda", "Data de venda", "Estado", "Descrição do status", "Pacote de diversos produtos",
    "Pertence a um kit", "Unidades", "Receita por produtos (BRL)",
    "Receita por acréscimo no preço (pago pelo comprador)", "Taxa de parcelamento equivalente ao acréscimo",
    "Tarifa de venda e impostos (BRL)", "Receita por envio (BRL)", "Tarifas de envio (BRL)",
    "Custo de envio com base nas medidas e peso declarados", "Custo por diferenças nas medidas e no peso do pacote",
    "Descontos e bônus", "Cancelamentos e reembolsos (BRL)", "Total (BRL)", "Venda por publicidade", "SKU",
    "# de anúncio", "Canal de venda", "Título do anúncio", "Variação", "Preço unitário de venda do anúncio (BRL)",
    "Tipo de anúncio", "Comprador", "CPF", "Endereço", "Cidade", "Número de rastreamento",
)


def sale(
    number: str, when: str, status: str, units: object, revenue: object, fee: object, ship_fee: object,
    total: object, *, sku: str = "SKU-A", listing: str = "MLB1", price: object = None, pack: str = "Não",
    refund: object = "", bonus: object = "", ship_rev: object = "", ad: str = "Sim",
) -> tuple[object, ...]:
    return (
        number, when, status, "", pack, "Não", units, revenue, "", "", fee, ship_rev, ship_fee, "", "",
        bonus, refund, total, ad, sku, listing, "Mercado Livre", f"Produto {sku}", "", price, "Premium",
        "Fulano de Tal", "123.456.789-00", "Rua Secreta, 10", "Cidade X", "BR123",
    )


def workbook(rows: list[tuple[object, ...]]) -> bytes:
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Vendas BR"
    for _ in range(5):
        sheet.append(("Relatório de vendas",))
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    book.close()
    return buffer.getvalue()


def default_rows() -> list[tuple[object, ...]]:
    return [
        sale("1001", "3 de dezembro de 2026 13:47 hs.", "Entregue", 2, 100.0, -17.0, -20.0, 63.0, price=50.0),
        sale("1002", "2 de dezembro de 2026 10:00 hs.", "Cancelada pelo comprador", 1, 40.0, -6.0, "", 0.0,
             refund=-34.0, sku="SKU-B", listing="MLB2", price=40.0),
        # Pacote: a primeira linha traz o dinheiro; os produtos vêm em seguida, sem valores.
        ("2000", "1 de dezembro de 2026 09:00 hs.", "Pacote de 2 produtos", "", " ", " ", "", 90.0, "", "",
         -15.0, "", -10.0, "", "", "", "", 65.0, " ", " ", " ", "", " ", "", "", "", "Fulano", "000", "Rua", "X", "Y"),
        sale("2001", "1 de dezembro de 2026 09:00 hs.", "Entregue", 1, "", "", "", "", sku="SKU-C", listing="MLB3",
             price=30.0, pack="Sim"),
        sale("2002", "1 de dezembro de 2026 09:00 hs.", "Entregue", 2, "", "", "", "", sku="SKU-D", listing="MLB4",
             price=30.0, pack="Sim"),
        sale("1003", "data quebrada", "Entregue", 1, 10.0, -1.0, "", 9.0),
        sale("1004", "30 de novembro de 2026 08:00 hs.", "Reclamação encerrada. Devolvemos o dinheiro", 1, 50.0,
             -8.0, "", 52.0, bonus=10.0, price=50.0),
    ]


def test_value_normalizer_is_strict_and_reads_long_dates() -> None:
    assert ValueNormalizer.parse_decimal("50.28", "pt-BR") is None
    assert ValueNormalizer.parse_decimal("1.234,56", "pt-BR") == Decimal("1234.56")
    assert ValueNormalizer.parse_decimal("12.345", "pt-BR") == Decimal(12345)
    assert ValueNormalizer.parse_decimal("50,28", "en-US") is None
    assert ValueNormalizer.parse_decimal("1,234.56", "en-US") == Decimal("1234.56")
    assert str(ValueNormalizer.parse_date("3 de dezembro de 2026 13:47 hs.")) == "2026-12-03"
    assert str(ValueNormalizer.parse_date("03/12/2026 13:47")) == "2026-12-03"
    assert ValueNormalizer.parse_date("31 de fevereiro de 2026") is None


def test_detects_sales_report_by_header() -> None:
    assert ml.detect(workbook(default_rows()), "qualquer_nome.xlsx")
    assert not ml.detect(b"order_id;date\n1;2026-01-01\n", "vendas.csv")


def test_parses_packs_dates_statuses_and_quarantine() -> None:
    report = ml.parse(workbook(default_rows()), "vendas.xlsx")
    by_item = {r["order_item_id"]: r for r in report.records}

    assert report.header_row == 6
    assert set(by_item) == {"1001", "1002", "2001", "2002", "1004"}
    assert [q["source_row"] for q in report.quarantine] == [12]
    assert report.period is not None and str(report.period[0]) == "2026-11-30" and str(report.period[1]) == "2026-12-03"

    regular = by_item["1001"]
    assert regular["order_date"] == "2026-12-03"
    assert [Decimal(regular[k]) for k in ("line_amount", "sale_fee", "shipping_cost", "refund_amount")] == [
        Decimal(100), Decimal(17), Decimal(20), Decimal(0)]
    assert regular["reconciliation_gap"] is None

    cancelled = by_item["1002"]
    assert cancelled["order_status"] == "cancelada" and cancelled["status_group"] == "cancelada"
    assert Decimal(cancelled["refund_amount"]) == Decimal(34)

    # Pacote de R$ 90: produto de R$ 30 × 1 e de R$ 30 × 2 → 1/3 e 2/3.
    c, d = by_item["2001"], by_item["2002"]
    assert c["order_id"] == d["order_id"] == "2000"
    assert c["allocated_from_pack"] and d["allocated_from_pack"]
    assert Decimal(c["line_amount"]) == Decimal("30.00") and Decimal(d["line_amount"]) == Decimal("60.00")
    assert Decimal(c["sale_fee"]) + Decimal(d["sale_fee"]) == Decimal("15.00")
    assert Decimal(c["ml_total"]) + Decimal(d["ml_total"]) == Decimal("65.00")

    returned = by_item["1004"]
    assert returned["status_group"] == "devolvida" and Decimal(returned["bonus_amount"]) == Decimal(10)
    # 50 − 8 + 10 = 52: fecha com o Total.
    assert returned["reconciliation_gap"] is None


def test_buyer_columns_are_never_read() -> None:
    report = ml.parse(workbook(default_rows()), "vendas.xlsx")
    text = repr(report.records) + repr(report.quarantine)
    for secret in ("Fulano", "123.456.789-00", "Rua Secreta", "BR123", "Cidade X"):
        assert secret not in text


def test_gap_between_total_and_columns_is_kept_per_line() -> None:
    rows = [sale("1", "1 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -10.0, "", 80.0, price=100.0)]
    report = ml.parse(workbook(rows), "vendas.xlsx")
    assert Decimal(report.records[0]["reconciliation_gap"]) == Decimal(-10)
    summary = ml.summary(report)
    assert summary["reconciliation"]["lines_with_gap"] == 1
    assert summary["reconciliation"]["gap_total"] == "-10.00"


def test_price_increase_offsets_installment_fee_and_packs_close_to_the_cent() -> None:
    with_increase = list(sale("3001", "5 de novembro de 2026 10:00 hs.", "Entregue", 1, 100.0, -12.0, "", 88.0, price=100.0))
    with_increase[8], with_increase[9] = 4.5, -4.5  # acréscimo pago pelo comprador e taxa de parcelamento
    pack = ("4000", "6 de novembro de 2026 09:00 hs.", "Pacote de 3 produtos", "", " ", " ", "", 100.0, "", "",
            -10.0, "", -9.99, "", "", "", "", 80.01, " ", " ", " ", "", " ", "", "", "", "Fulano", "000", "Rua", "X", "Y")
    children = [
        sale(f"40{i}", "6 de novembro de 2026 09:00 hs.", "Entregue", 1, "", "", "", "", sku=f"P-{i}", listing=f"MLB{i}",
             price=10.0, pack="Sim")
        for i in range(1, 4)
    ]
    report = ml.parse(workbook([tuple(with_increase), pack, *children]), "vendas.xlsx")
    single = next(r for r in report.records if r["order_item_id"] == "3001")
    # A coluna do acréscimo tem "comprador" no nome, mas é dinheiro: é lida e anula a taxa de parcelamento.
    assert Decimal(str(single["sale_fee"])) == Decimal(12) and single["reconciliation_gap"] is None  # fecha com o Total
    # "Venda por publicidade" contém "cidade" (de publi-cidade): o bloqueio de dado pessoal é por palavra inteira.
    assert single["ad_sale"] is True
    items = [r for r in report.records if r.get("pack_id") == "4000"]
    assert len(items) == 3

    def total(name: str) -> Decimal:
        return sum((Decimal(str(r[name])) for r in items), Decimal(0))

    # 100 ÷ 3 e 9,99 ÷ 3: as partes somam exatamente o valor do pacote.
    assert total("line_amount") == Decimal("100.00")
    assert total("shipping_cost") == Decimal("9.99")
    assert total("ml_total") == Decimal("80.01")
    assert sorted(Decimal(str(r["line_amount"])) for r in items) == [Decimal("33.33"), Decimal("33.33"), Decimal("33.34")]
