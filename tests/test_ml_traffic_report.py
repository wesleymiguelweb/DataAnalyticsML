"""Relatório Desempenho dos produtos (visitas): leitura, dia da exportação incompleto, versão mais recente,
catálogo dos relatórios conhecidos e pasta de entrada. Planilhas sintéticas no formato exportado pelo ML."""

from __future__ import annotations

import io
import os
import re
import time
import zipfile
from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from backend.app.analytics.traffic import period_traffic
from backend.app.core.local_db import LocalStore
from backend.app.imports import inbox, ml_traffic_report, report_catalog
from backend.app.imports import ml_reports_service as service

MONTHS = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro",
          "novembro", "dezembro")
DAILY_HEADER = ["Data", "Visitas únicas", "Total de visitas", "Curtir", "Visitas únicas com intenção de compra",
                "Unidades com intenção de compra", "Conversão de visitas em intenção de compra", "Quantidade de intenções de compra",
                "Valor bruto de intenção de compra (BRL)", "Quantidade de vendas", "Compradores únicos", "Unidades vendidas",
                "Vendas brutas (ARS)", "Conversão de visitas em vendas"]
MONTHLY_HEADER = DAILY_HEADER[:10]
MONTHLY_HEADER[0] = "Mês"


def _text(d: date) -> str:
    return f"{d.day} de {MONTHS[d.month - 1]} de {d.year}"


def daily_xlsx(start: date, end: date, visits: int = 1000, sales: int = 25, last_day_sales: int | None = None) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Produto"
    ws.append(["Métricas do desempenho dos seus produtos"])
    ws.append([])
    ws.append([f"Este relatório contém as métricas gerais do desempenho dos seus produtos de {_text(start)} até {_text(end)}."])
    ws.append(['Nota: este relatório inclui apenas o "total de visitas" até ontem.'])
    ws.append([" ", "Visitas", None, None, "Intenção de compra", None, None, None, None, "Vendas brutas"])
    ws.append(DAILY_HEADER)
    day, total_v, total_s = start, 0, 0
    while day <= end:
        s = last_day_sales if (day == end and last_day_sales is not None) else sales
        ws.append([day.strftime("%d/%m/%y"), visits, visits + 400, 9, 30, 40, "3,00%", 35, 5000, s, s - 2, s + 5,
                   float(Decimal(s) * Decimal("100.50")), f"{s / visits * 100:.2f}".replace(".", ",") + "%"])
        total_v += visits
        total_s += s
        day += timedelta(days=1)
    ws.append(["Valores totais do período", total_v, total_v + 400, None, None, None, None, None, None, total_s])
    wb.create_sheet("Definições").append(["Definições de métricas"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def monthly_xlsx(year: int, months: list[tuple[int, int, int]], end: date) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Produto"
    ws.append(["Métricas do desempenho dos seus produtos"])
    ws.append([])
    ws.append([(f"Este relatório contém as métricas gerais do desempenho dos seus produtos mês a mês, de "
                f"{_text(date(year, months[0][0], 1))} até {_text(end)}.")])
    ws.append(['Nota: este relatório inclui apenas o "total de visitas" até ontem.'])
    ws.append([" ", "Visitas"])
    ws.append(MONTHLY_HEADER)
    for month, visits, sales in months:
        ws.append([MONTHS[month - 1].capitalize(), visits, visits + 100, 5, 10, 12, "1,00%", 11, 900, sales])
    ws.append(["Valores totais do período", "55", "55"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def monthly_full_xlsx(year: int, rows: list[tuple[int, int, int, int, int, int, str]], end: date,
                      totals: list | None = None, start: date | None = None) -> bytes:
    """Formato atual do relatório por mês: (mês, visitas, intenção, vendas, compradores, unidades, vendas brutas).

    ``start`` é o início declarado do período (padrão: dia 1º do primeiro mês).
    """
    wb = Workbook()
    ws = wb.active
    ws.title = "Produto"
    ws.append(["Métricas do desempenho dos seus produtos"])
    ws.append([])
    ws.append([(f"Este relatório contém as métricas gerais do desempenho dos seus produtos mês a mês, de "
                f"{_text(start or date(year, rows[0][0], 1))} até {_text(end)}.")])
    ws.append(['Nota: este relatório inclui apenas o "total de visitas" até ontem.'])
    ws.append([" ", "Visitas"])
    header = list(DAILY_HEADER)
    header[0] = "Mês"
    ws.append(header)
    for month, visits, intent, sales, buyers, units, gross in rows:
        ws.append([MONTHS[month - 1].capitalize(), visits, visits + 100, 5, intent, intent, "1,00%", intent, 900,
                   sales, buyers, units, float(gross), "3,00%"])
    if totals is not None:
        ws.append(["Valores totais do período", *totals])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


@pytest.fixture
def store(tmp_path: Path) -> LocalStore:
    s = LocalStore(tmp_path / "trafego.db")
    s.initialize()
    return s


def commit(store: LocalStore, content: bytes, name: str = "Relatorio_desempenho_do_produt.xlsx") -> dict:
    return service.commit(store, content, name, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="teste")


def test_daily_report_is_detected_parsed_and_flags_export_day() -> None:
    content = daily_xlsx(date(2026, 11, 1), date(2026, 11, 30))
    assert ml_traffic_report.detect(content, "x.xlsx")
    assert service.detect(content, "x.xlsx") == "ml_traffic"
    report = ml_traffic_report.parse(content, "x.xlsx")
    assert report.grain == "day" and len(report.rows) == 30  # a linha de totais não vira dia
    assert (report.period_start, report.period_end) == (date(2026, 11, 1), date(2026, 11, 30))
    assert [r["partial"] for r in report.rows].count(True) == 1 and report.rows[-1]["partial"]
    assert Decimal(report.rows[0]["gross"]) == Decimal("2512.50") and report.rows[0]["visits_unique"] == "1000"
    assert any("ARS" in w for w in report.warnings)
    summary = ml_traffic_report.summary(report)
    # Conversão só com dias completos: 29 dias × 25 vendas ÷ 29 × 1000 visitas.
    assert summary["conversion_pct"] == "2.50"


def test_monthly_report_takes_year_from_period_and_crosses_year() -> None:
    content = monthly_xlsx(2025, [(11, 30000, 600), (12, 31000, 700), (1, 32000, 800)], date(2026, 1, 31))
    report = ml_traffic_report.parse(content, "m.xlsx")
    assert report.grain == "month"
    assert [r["period_date"] for r in report.rows] == ["2025-11-01", "2025-12-01", "2026-01-01"]
    assert report.rows[-1]["partial"] and not report.rows[0]["partial"]
    assert {"units", "gross"} <= set(report.columns_missing)
    assert report.rows[0]["gross"] is None  # ausente fica indisponível, nunca zero


def test_a_first_month_cut_by_the_report_start_says_why_it_was_left_out_and_what_to_export() -> None:
    """Relatório de 12/09 a 11/12: a linha de setembro mistura dias de dentro e de fora do período e fica de fora."""
    rows = [(9, 52000, 900, 300, 260, 320, "41000.00"), (10, 61000, 1100, 400, 350, 430, "52000.00")]
    report = ml_traffic_report.parse(monthly_full_xlsx(2026, rows, date(2026, 12, 11), start=date(2026, 9, 12)), "m.xlsx")
    assert [r["period_date"] for r in report.rows] == ["2026-10-01"]
    [item] = report.quarantine
    assert item["reason_code"] == "fora_do_periodo" and item["source_row"] > 0
    assert item["message"].startswith("Setembro de 2026 ficou de fora: o relatório começa em 12/09/2026, no meio do mês")
    assert "não diz se a linha do mês conta só os dias dentro do período" in item["message"]
    assert item["message"].endswith("Exporte a partir do dia 1º para ter o mês inteiro.")


def test_a_day_outside_the_report_period_names_the_date_and_the_period() -> None:
    """Dia fora do intervalo que o próprio arquivo declara: a mensagem diz a data e o intervalo."""
    content = daily_xlsx(date(2026, 10, 31), date(2026, 11, 5))                      # linhas de 31/10 a 05/11
    workbook = load_workbook(io.BytesIO(content))
    workbook["Produto"]["A3"] = ("Este relatório contém as métricas gerais do desempenho dos seus produtos de "
                                 f"{_text(date(2026, 11, 1))} até {_text(date(2026, 11, 5))}.")   # o arquivo declara 01/11 a 05/11
    out = io.BytesIO()
    workbook.save(out)
    report = ml_traffic_report.parse(out.getvalue(), "d.xlsx")
    assert [r["period_date"] for r in report.rows] == ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]
    [item] = report.quarantine
    assert item["message"] == "31/10/2026 fora do período do relatório (01/11/2026 a 05/11/2026)."


def test_export_day_does_not_overwrite_complete_version(store: LocalStore) -> None:
    complete = daily_xlsx(date(2026, 11, 1), date(2026, 12, 5), sales=25)
    older_cut = daily_xlsx(date(2026, 11, 15), date(2026, 11, 30), sales=25, last_day_sales=3)
    commit(store, complete)
    result = commit(store, older_cut, "outro.xlsx")
    assert any("Mantida a versão completa" in w for w in result["warnings"])
    rows = store.list_traffic("ws_principal", "loja_oficial", "day", "2026-11-30", "2026-11-30")
    assert rows[0]["sales_count"] == "25" and not rows[0]["partial"]


def test_newer_complete_export_replaces_export_day(store: LocalStore) -> None:
    commit(store, daily_xlsx(date(2026, 11, 15), date(2026, 11, 30), last_day_sales=3))
    newer = daily_xlsx(date(2026, 11, 20), date(2026, 12, 5))  # mesmos bytes: o xlsx leva a hora em que foi salvo
    commit(store, newer, "novo.xlsx")
    rows = store.list_traffic("ws_principal", "loja_oficial", "day", "2026-11-30", "2026-11-30")
    assert rows[0]["sales_count"] == "25" and not rows[0]["partial"]
    # republicar o mesmo arquivo não duplica
    again = commit(store, newer, "novo.xlsx")
    assert again["idempotent"]
    assert len(store.list_traffic("ws_principal", "loja_oficial", "day", "2026-11-15", "2026-12-05")) == 21


def test_period_traffic_prefers_complete_days_then_months(store: LocalStore) -> None:
    commit(store, monthly_xlsx(2026, [(10, 31000, 620), (11, 30000, 540)], date(2026, 11, 30)))
    commit(store, daily_xlsx(date(2026, 11, 10), date(2026, 12, 2), visits=1000, sales=20), "dia.xlsx")
    october = period_traffic(store, "ws_principal", "loja_oficial", date(2026, 10, 1), date(2026, 10, 31))
    assert october["source"] == "mes" and october["status"] == "ok" and october["conversion_pct"] == "2.00"
    november = period_traffic(store, "ws_principal", "loja_oficial", date(2026, 11, 1), date(2026, 11, 30))
    # Dias de novembro incompletos (começam em 10/11): usa o mês, marcado como exportado no último dia.
    assert november["source"] == "mes" and november["status"] == "partial" and november["note"]
    week = period_traffic(store, "ws_principal", "loja_oficial", date(2026, 11, 16), date(2026, 11, 22))
    assert week["source"] == "dia" and week["status"] == "ok" and week["visits_per_day"] == "1000.0"
    nothing = period_traffic(store, "ws_principal", "loja_oficial", date(2026, 1, 1), date(2026, 1, 31))
    assert nothing["status"] == "unavailable"


def _known(headers: list[str], sheet: str = "Relatório") -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = sheet
    ws.append(["Título"])
    ws.append(headers)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_known_unsupported_reports_get_specific_message(store: LocalStore) -> None:
    promotions = _known(["Anúncio", "Preço atual", "Preço sugerido"], "Promoções com base")
    answer = service.unrecognized(promotions, "e.xlsx")
    assert answer["recognized_status"] == report_catalog.NOT_YET and "Recomendações proativas" in answer["recognized_as"]
    # O relatório de vendas por publicidade deixou de ser "reconhecido mas não lido": agora é importado (ml_ads_sales)
    # e aparece entre os relatórios lidos direto.
    assert any("Vendas por publicidade" in label for label in answer["supported"])
    unknown = service.unrecognized(_known(["a", "b", "c", "d"]), "u.xlsx")
    assert unknown["recognized_as"] is None and "Desempenho dos produtos" in unknown["message"]
    assert "Evolução do negócio" in unknown["message"]  # agora é um dos relatórios lidos direto
    with pytest.raises(service.MlReportError, match="ainda não lê"):
        commit(store, promotions, "e.xlsx")


def test_preview_checks_gross_against_sales_when_published(store: LocalStore) -> None:
    preview = service.preview(daily_xlsx(date(2026, 11, 1), date(2026, 11, 5)), "d.xlsx", store, "ws_principal", "loja_oficial")
    assert preview["detected"] == "ml_traffic" and preview["rows_valid"] == 5
    assert preview["check_against_sales"]["days_compared"] == 0  # sem vendas publicadas, nada a conferir


def test_inbox_publishes_moves_and_explains(store: LocalStore, tmp_path: Path) -> None:
    folder = tmp_path / "entrada"
    folder.mkdir()
    visits = daily_xlsx(date(2026, 11, 1), date(2026, 11, 10))
    (folder / "visitas.xlsx").write_bytes(visits)
    (folder / "evolucao.xlsx").write_bytes(_known(["Anúncio", "Preço atual", "Preço sugerido"], "Promoções com base"))
    (folder / "quebrado.xlsx").write_bytes(b"isto nao e um xlsx")
    (folder / "~$aberto.xlsx").write_bytes(b"lock do excel")
    old = time.time() - 60
    for name in ("visitas.xlsx", "evolucao.xlsx", "quebrado.xlsx"):
        os.utime(folder / name, (old, old))
    (folder / "copiando.xlsx").write_bytes(b"ainda chegando")  # recém-alterado: fica para a próxima

    result = inbox.sync(store, folder, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    by_file = {r["file"]: r for r in result["results"]}
    assert by_file["visitas.xlsx"]["status"] == "publicado"
    assert by_file["evolucao.xlsx"]["status"] == "nao_usado"
    assert by_file["quebrado.xlsx"]["status"] == "nao_usado"
    assert result["waiting"] == ["copiando.xlsx"] and "~$aberto.xlsx" not in by_file
    assert len(list((folder / inbox.DONE).rglob("visitas.xlsx"))) == 1
    assert (folder / inbox.UNUSED / "evolucao.xlsx.motivo.txt").read_text(encoding="utf-8").strip()
    assert store.list_traffic("ws_principal", "loja_oficial", "day")
    assert len(inbox.history(folder)) == 3

    # o mesmo arquivo de novo: publicado como já existente, sem duplicar
    (folder / "visitas.xlsx").write_bytes(visits)
    os.utime(folder / "visitas.xlsx", (old, old))
    again = inbox.sync(store, folder, workspace_id="ws_principal", profile_id="loja_oficial", principal_id="t")
    assert again["results"][0]["idempotent"]
    assert len(list((folder / inbox.DONE).rglob("visitas*.xlsx"))) == 2  # nome repetido ganha sufixo, nada sobrescrito


def test_current_monthly_report_reads_units_and_gross_and_reconciles_totals() -> None:
    rows = [(9, 1000, 60, 30, 27, 36, "3600.50"), (10, 1100, 20, 33, 30, 40, "3900.25")]
    totals = [2100, 2300, 10, 80, 80, None, 80, 1800, 63, 57, 76, 7500.75]
    report = ml_traffic_report.parse(monthly_full_xlsx(2026, rows, date(2026, 10, 31), totals), "m.xlsx")
    assert report.columns_missing == []
    assert [r["gross"] for r in report.rows] == ["3600.5", "3900.25"]
    assert not any("não traz" in w for w in report.warnings)  # exportação atual traz unidades e vendas brutas
    summary = ml_traffic_report.summary(report)
    assert summary["reconciliation"]["ok"] and "gross" in summary["reconciliation"]["checked"]
    # outubro: 20 visitantes com intenção para 30 compradores — a medida de intenção não é comportamento
    assert summary["intent_below_buyers"] == ["2026-10-01"]
    assert any("out/26" in w and "intenção" in w for w in report.warnings)


def test_totals_row_that_does_not_match_the_rows_is_warned_not_used() -> None:
    rows = [(9, 1000, 60, 30, 27, 36, "3600.50"), (10, 1100, 70, 33, 30, 40, "3900.25")]
    totals = [2100, 2300, 10, 130, 130, None, 130, 1800, 63, 57, 76, 9999]
    report = ml_traffic_report.parse(monthly_full_xlsx(2026, rows, date(2026, 10, 31), totals), "m.xlsx")
    summary = ml_traffic_report.summary(report)
    assert summary["reconciliation"]["mismatch"] == {"gross": {"report": "9999", "rows": "7500.75"}}
    assert summary["gross"] == "7500.75"  # o total usado é a soma das linhas
    assert any("Valores totais do período" in w for w in report.warnings)


def _as_ml_exports(content: bytes, edit: Callable[[str], str]) -> bytes:
    """Reescreve o XML da aba como o exportador do Mercado Livre grava (o openpyxl grava certo)."""
    source = zipfile.ZipFile(io.BytesIO(content))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for item in source.infolist():
            data = source.read(item.filename)
            if item.filename == "xl/worksheets/sheet1.xml":
                data = edit(data.decode("utf-8")).encode("utf-8")
            target.writestr(item, data)
    return out.getvalue()


def test_columns_beyond_the_area_the_sheet_declares_are_read() -> None:
    # Exportação de dez/2026: a aba declara A1:J203 e os dados vão até a coluna N. A leitura em fluxo parava em J,
    # e compradores, unidades e vendas brutas sumiam ("esta exportação não traz vendas brutas"). Publicada, a versão
    # sem vendas brutas substituía meses que tinham o valor.
    rows = [(9, 1000, 60, 30, 27, 36, "3600.50"), (10, 1100, 70, 33, 30, 40, "3900.25")]
    content = _as_ml_exports(monthly_full_xlsx(2026, rows, date(2026, 10, 31)),
                             lambda xml: re.sub(r'<dimension ref="[^"]+"\s*/>', '<dimension ref="A1:J203"/>', xml))
    assert b'<dimension ref="A1:J203"/>' in zipfile.ZipFile(io.BytesIO(content)).read("xl/worksheets/sheet1.xml")
    report = ml_traffic_report.parse(content, "m.xlsx")
    assert report.columns_missing == []
    assert [r["buyers"] for r in report.rows] == ["27", "30"]
    assert [r["units"] for r in report.rows] == ["36", "40"]
    assert [r["gross"] for r in report.rows] == ["3600.5", "3900.25"]
    assert not any("não traz" in w for w in report.warnings)


def test_formula_totals_whose_stored_value_is_not_the_sum_are_left_out_of_the_check() -> None:
    # Exportação de dez/2026: "Valores totais do período" é =SUM(B7:B18) com "56" guardado no arquivo, em toda coluna.
    # Comparar dava "a soma difere… confira se o arquivo foi editado", e o arquivo não foi editado.
    rows = [(9, 1000, 60, 30, 27, 36, "3600.50"), (10, 1100, 70, 33, 30, 40, "3900.25")]
    totals = [f"=SUM({column}7:{column}8)" for column in "BCDEFGHIJKLM"]

    def stored_56(xml: str) -> str:
        return re.sub(r'<c r="([A-Z]+\d+)"([^>]*)><f>(SUM\([^<]*\))</f><v\s*/>', r'<c r="\1"\2 t="str"><f>\3</f><v>56</v>',
                      xml)

    content = _as_ml_exports(monthly_full_xlsx(2026, rows, date(2026, 10, 31), totals), stored_56)
    assert load_workbook(io.BytesIO(content), data_only=True)["Produto"]["B9"].value == "56"  # o que o arquivo traz
    report = ml_traffic_report.parse(content, "m.xlsx")
    summary = ml_traffic_report.summary(report)
    assert summary["reconciliation"]["mismatch"] == {} and summary["reconciliation"]["checked"] == []
    assert {"visits_unique", "sales_count", "units", "gross"} <= set(summary["reconciliation"]["formula"])
    assert summary["gross"] == "7500.75"  # os dados são os das linhas
    assert any("fórmulas" in w and "Valores totais do período" in w for w in report.warnings)
    assert not any("confira se o arquivo foi editado" in w for w in report.warnings)


def test_old_monthly_export_without_gross_says_so() -> None:
    report = ml_traffic_report.parse(monthly_xlsx(2026, [(9, 1000, 30)], date(2026, 9, 30)), "m.xlsx")
    assert any("não traz unidades vendidas nem vendas brutas" in w for w in report.warnings)
