"""Planilha de preços dos anúncios (Anúncios › Modificar em massa › Preços): leitura, data da captura, preço em
outros canais, padrão de desconto fixo e publicação como retrato. Planilhas sintéticas no formato do Mercado Livre."""

from __future__ import annotations

import io
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import Workbook

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_listing_performance_report
from backend.app.imports import ml_listing_prices_report as prices
from backend.app.imports import ml_reports_service as service
from backend.app.imports.report_hints import InputNeeded, ReportHints

CODES = ["FAMILY_ID", "ITEM_ID", "PRODUCT_NUMBER", "VARIATION_ID", "TITLE", "VARIATIONS", "RESALE", "PRICE", "SALE_PRICE",
         "CURRENCY_ID", "COMPETITIVE_PRICE", "TIERED_PRICING_TAX_INCLUSION_TYPE", "TIERED_PRICING_QUANTITY_1",
         "TIERED_PRICING_PRICE_1", "TIERED_PRICING_QUANTITY_2", "TIERED_PRICING_PRICE_2"]
NAME = "Anuncios-2026_12_03-16_29_1.xlsx"


def line(item: str, price: str, competitive: str | None, *, sale: str = "-", variation: str | None = None,
         currency: str = "R$", tiers: tuple[object, ...] = ("", "", "", "")) -> list[object]:
    return ["111", item, "U1", variation, "Título " + item, "Variação", "Não oferece revenda", price, sale, currency,
            competitive, "Com impostos", *tiers]


def sheet(rows: list[list[object]]) -> bytes:
    wb = Workbook()
    wb.active.title = "Ajuda"
    wb.active.append(["Modifique seus anúncios"])
    ws = wb.create_sheet("Anúncios")
    ws.append(CODES)
    ws.append(["Anúncios", None, None, None, "Informações do produto"])
    ws.append(["Agrupador de variações", "Código do anúncio"])
    ws.append(["Agrupador de variações", "Código do anúncio"])
    ws.append(["", "", "", "", "", "", "", "Obrigatório"])
    ws.append(["Os preços em promoção são os preços de venda dos seus anúncios"])
    for row in rows:
        ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_reads_prices_gap_promotion_and_tiers() -> None:
    content = sheet([
        line("MLB1000001", "24.9", "19.92"),                                     # 25% acima do outro canal
        line("MLB1000002", "23.9", "23.04", sale="23.9"),                        # promoção igual ao preço não é promoção
        line("MLB1000003", "100", "90", sale="85"),                              # paga 85: abaixo do outro canal
        line("MLB1000004", "50", "-", variation="188491850109", currency="R$     ",
             tiers=(0, 0, 3, "45.5")),                                           # sem preço de canal; atacado 0/0 é vazio
    ])
    assert prices.detect(content, NAME) and service.detect(content, NAME) == "ml_listing_prices"
    assert not ml_listing_performance_report.detect(content, NAME)
    report = prices.parse(content, NAME)
    assert report.captured_at == datetime(2026, 12, 3, 16, 29) and report.captured_source == "file_name"
    a, b, c, d = report.rows
    assert (a["channel_gap_pct"], a["above_channel"], a["on_sale"]) == ("25.00", True, False)
    assert (b["paid_price"], b["on_sale"], b["channel_gap_pct"]) == ("23.9", False, "3.73")
    assert (c["paid_price"], c["on_sale"], c["channel_gap_pct"], c["above_channel"]) == ("85", True, "-5.56", False)
    assert d["competitive_price"] is None and d["channel_gap_pct"] is None and d["above_channel"] is None  # traço não é zero
    assert d["tiers"] == [{"min_quantity": "3", "unit_price": "45.5"}] and d["currency"] == "BRL"
    assert a["listing_key"] == "1000001" and d["natural_key"] == "precos|2026-12-03|MLB1000004|188491850109"
    summary = prices.summary(report)
    assert summary["above_channel"] == 2 and summary["with_channel_price"] == 3 and summary["on_sale"] == 1
    assert summary["median_gap_pct"] == "3.73" and summary["listings"] == 4
    assert any("não o preço de concorrentes" in w for w in summary["warnings"])
    assert any("não para a loja inteira" in w for w in summary["warnings"])


def test_fixed_discount_pattern_is_called_a_rule() -> None:
    rows = [line(f"MLB20000{i:02d}", str(10 + i), str(Decimal(10 + i) * Decimal("0.8"))) for i in range(7)]
    rows += [line("MLB3000001", "99.9", "47"), line("MLB3000002", "120", "90")]
    report = prices.parse(sheet(rows), NAME)
    pattern = prices.dominant_ratio(report.rows)
    assert pattern == {"ratio": "0.80", "rows": 7, "of": 9, "share_pct": "77.8"}
    assert any("0,80 × o preço pago (20% abaixo)" in w for w in report.warnings)
    scattered = prices.parse(sheet([line("MLB4000001", "100", "50"), line("MLB4000002", "100", "70"),
                                    line("MLB4000003", "100", "90"), line("MLB4000004", "100", "95")]), NAME)
    assert prices.dominant_ratio(scattered.rows) is None


def test_bad_rows_go_to_quarantine_and_never_become_zero() -> None:
    report = prices.parse(sheet([
        line("MLB5000001", "10", "8"),
        line("MLB5000001", "10", "8"),                         # repetida
        line("MLB5000002", "10", "8", currency="US$"),         # moeda fora do perfil
        line("MLB5000003", "abc", "8"),                        # ilegível
        line("MLB5000004", "-", "8"),                          # sem preço
    ]), NAME)
    assert [r["listing_id"] for r in report.rows] == ["MLB5000001"]
    assert sorted(q["reason_code"] for q in report.quarantine) == [
        "linha_repetida", "moeda_nao_suportada", "sem_preco", "valor_ilegivel"]


def test_capture_date_without_file_name_is_asked_never_taken_from_save_time() -> None:
    content = sheet([line("MLB6000001", "10", "8")])
    # A data em que o arquivo foi salvo não é a da captura (no arquivo real, 1 dia e 4 horas depois): só vira pista.
    with pytest.raises(InputNeeded, match="Informe o dia em que você baixou") as asked:
        prices.parse(content, "precos.xlsx")
    assert asked.value.need == "captured_on" and "salvo pela última vez" in str(asked.value)
    report = prices.parse(content, "precos.xlsx", ReportHints(captured_on=date(2026, 12, 2)))
    assert report.captured_source == "informed" and report.captured_at == datetime(2026, 12, 2)
    assert any("informado por você: 02/12/2026" in w for w in report.warnings)
    # O informado corrige o nome do arquivo (renomeado) e o aviso mostra o que o nome dizia.
    named = prices.parse(content, NAME, ReportHints(captured_on=date(2026, 12, 2)))
    assert named.captured_source == "informed" and any("indicava 03/12/2026" in w for w in named.warnings)
    assert not prices.detect(b"nao", "x.xlsx")
    with pytest.raises(prices.MlListingPricesError, match="aba Anúncios"):
        prices.parse(_other(), "x.xlsx")


def _other() -> bytes:
    wb = Workbook()
    wb.active.append(["qualquer"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_commit_keeps_snapshots_side_by_side_and_is_idempotent(tmp_path: Path) -> None:
    store = LocalStore(tmp_path / "precos.db")
    store.initialize()
    content = sheet([line("MLB7000001", "24.9", "19.92"), line("MLB7000002", "10", "9")])

    def commit(data: bytes, name: str) -> dict:
        return service.commit(store, data, name, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")

    first = commit(content, NAME)
    assert first["kind"] == "ml_listing_prices" and first["rows_valid"] == 2 and first["idempotent"] is False
    assert commit(content, NAME)["idempotent"] is True
    commit(sheet([line("MLB7000001", "21.9", "19.92")]), "Anuncios-2026_12_10-09_00.xlsx")
    snapshots = store.list_listing_price_snapshots("ws_principal", "loja_oficial")
    assert [s["captured_on"] for s in snapshots] == ["2026-12-10", "2026-12-03"]
    latest = store.list_listing_prices("ws_principal", "loja_oficial", "2026-12-10")
    assert [(r["listing_id"], r["price"]) for r in latest] == [("MLB7000001", "21.9")]
    older = store.list_listing_prices("ws_principal", "loja_oficial", "2026-12-03")
    assert len(older) == 2
