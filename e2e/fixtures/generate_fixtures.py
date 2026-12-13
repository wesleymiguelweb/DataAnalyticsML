"""Gera as planilhas sintéticas do E2E (e2e/golden-path.spec.ts) no layout real dos exports.

Uso (da raiz do repositório): ``python -m e2e.fixtures.generate_fixtures [campanha] [anuncio] [vendas]``
(sem argumentos gera os três; o xlsx embute data de criação, então só regere o que mudou).
Os arquivos gerados são sintéticos (MLBs falsos, valores redondos) e podem ser versionados:
são a matéria-prima do teste de navegador, não dado do vendedor.
"""

from __future__ import annotations

import io
from datetime import date
from pathlib import Path

import openpyxl

from tests.test_ml_ads_report import HEADER as ADS_HEADER
from tests.test_ml_campaign_summary_report import HEADER as SUMMARY_HEADER

OUT = Path(__file__).resolve().parent


def summary_row(name, start, end, *, spend, revenue, clicks, direct, indirect, drev, irev, budget=50):
    spend_value, revenue_value = float(spend), float(revenue)
    orders = direct + indirect
    return (
        name, "Ativa", budget, "8.00", start, end, 10_000, 20, 30, 50, 2, clicks,
        f"{spend_value / clicks:.2f}", f"{clicks / 10_000 * 100:.2f}", f"{orders / clicks * 100:.2f}",
        revenue, spend, f"{spend_value / revenue_value * 100:.2f}", f"{revenue_value / spend_value:.2f}",
        orders, direct, indirect, drev, irev, orders,
    )


def campaign_summary_workbook() -> bytes:
    weeks = [("2026-12-01", "2026-12-07"), ("2026-12-08", "2026-12-14"), ("2026-12-15", "2026-12-21")]
    rows = []
    for start, end in weeks:
        rows.append(summary_row("Toyng [A]", start, end, spend="50.00", revenue="400.00", clicks=100,
                                direct=3, indirect=1, drev="300.00", irev="100.00"))
        rows.append(summary_row("Toyng [B]", start, end, spend="30.00", revenue="90.00", clicks=100,
                                direct=3, indirect=1, drev="60.00", irev="30.00", budget=30))
    book = openpyxl.Workbook()
    glossary = book.active
    glossary.title = "Glossário"
    glossary.append(("Impressões", "É a quantidade de vezes que seus anúncios são mostrados."))
    sheet = book.create_sheet("Relatório de campanha")
    sheet.append(SUMMARY_HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    book.close()
    return buffer.getvalue()


def ads_row(campaign, ad_id, *, spend, revenue, clicks, orders, direct_revenue, indirect_revenue):
    direct = orders
    return (
        date(2026, 12, 1), date(2026, 12, 21), campaign, f"Título {ad_id}", ad_id, "Ativo",
        10_000, clicks, spend, revenue, direct, 0, orders, direct_revenue, indirect_revenue,
        "0.50", "1.00", "1.33", "9.38", "10.67",
    )


def ads_workbook() -> bytes:
    rows = [
        ads_row("Toyng [A]", "MLB-E2E-A", spend="150.00", revenue="1600.00", clicks=300, orders=4,
                direct_revenue="1200.00", indirect_revenue="400.00"),
        ads_row("Toyng [B]", "MLB-E2E-B", spend="90.00", revenue="270.00", clicks=300, orders=4,
                direct_revenue="180.00", indirect_revenue="90.00"),
    ]
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Relatório Anúncios patrocinados"
    sheet.append(("Relatório Anúncios patrocinados — 01/12/2026 a 21/12/2026",))
    sheet.append(ADS_HEADER)
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    book.save(buffer)
    book.close()
    return buffer.getvalue()


def sales_workbook() -> bytes:
    """Relatório de Vendas sintético: 18 vendas em dezembro/2026 + 1 em novembro, dois anúncios (os mesmos MLB
    dos relatórios de Ads, para o cruzamento anúncio × pedido), status variados e totais que fecham no centavo."""
    from tests.test_ml_sales_report import sale, workbook

    anchors = {"A": ("MLB-E2E-A", "E2E-SKU-A", 100.0, -11.5), "B": ("MLB-E2E-B", "E2E-SKU-B", 40.0, -7.9)}
    rows = [
        sale("E2E-0900", "28 de novembro de 2026 09:10 hs.", "Entregue", 1, 100.0, -16.5, -11.5, 72.0,
             sku="E2E-SKU-A", listing="MLB-E2E-A", price=100.0),
    ]
    for index in range(18):
        listing, sku, price, ship_fee = anchors["A" if index % 2 == 0 else "B"]
        units = 2 if index % 3 == 0 else 1
        revenue = price * units
        fee = -round(revenue * 0.165, 2)
        status = "Entregue"
        total = round(revenue + fee + ship_fee, 2)
        refund: object = ""
        if index == 4:
            status = "Em preparação"
        if index == 7:
            status, total, refund = "Cancelada pelo comprador", 0.0, -round(revenue + fee + ship_fee, 2)
        if index == 11:
            status = "Devolução em preparação"
        day = 1 + index * 11 // 17
        rows.append(
            sale(f"E2E-{1000 + index}", f"{day} de dezembro de 2026 {10 + index % 8}:{(index * 7) % 60:02d} hs.", status,
                 units, revenue, fee, ship_fee, total, sku=sku, listing=listing, price=price, refund=refund,
                 ad="Sim" if index % 3 else "Não")
        )
    return workbook(rows)


def main() -> None:
    import sys

    wanted = set(sys.argv[1:]) or {"campanha", "anuncio", "vendas"}
    if "campanha" in wanted:
        (OUT / "ads-por-campanha.xlsx").write_bytes(campaign_summary_workbook())
    if "anuncio" in wanted:
        (OUT / "ads-por-anuncio.xlsx").write_bytes(ads_workbook())
    if "vendas" in wanted:
        (OUT / "vendas.xlsx").write_bytes(sales_workbook())
    print(f"fixtures geradas em {OUT}: {', '.join(sorted(wanted))}")


if __name__ == "__main__":
    main()
