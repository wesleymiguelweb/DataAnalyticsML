"""Relatório de campanha (Mercado Ads › Campanhas): totais por campanha e semana, com participação de impressões.

É o único relatório que diz *por que* uma campanha não aparece: impressões perdidas por orçamento (falta verba) ou por
classificação (lance/meta de ROAS apertados). Os testes montam um XLSX pequeno com o mesmo layout do export real:
datas como texto ("2026-11-02"), "-" nas razões sem base, aba Glossário e, às vezes, uma aba "Planilha1" que repete a
tabela. Nada aqui usa o arquivo real.
"""

from __future__ import annotations

import io
from pathlib import Path

import openpyxl
import pytest

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_campaign_report
from backend.app.imports import ml_campaign_summary_report as mod
from backend.app.imports import ml_reports_service as service

HEADER = (
    "Nome", "Status", "Orçamento", "ROAS Objetivo", "Desde", "Até", "Impressões",
    "% de impressões ganhas", "% de impressões perdidas por orçamento", "% de impressões perdidas por classificação",
    "% de impressões ganhas nos primeiros resultados de busca", "Cliques", "CPC \n(Custo por clique)",
    "CTR\n(Click through rate)", "CVR\n(Conversion rate)", "Receita\n(Moeda local)", "Investimento\n(Moeda local)",
    "ACOS\n(Investimento / Receitas)", "ROAS\n(Receitas / Investimento)", "Vendas atribuídas\n(Diretas + Indiretas)",
    "Vendas diretas", "Vendas indiretas", "Receita por ventas diretas\n(Moeda local)",
    "Receita por vendas indiretas\n(Moeda local)", "Unidades vendidas atribuídas",
)


def _row(name="Camp A", start="2026-11-02", end="2026-11-08", *, impressions=10_000, won=20, lost_budget=30,
         lost_rank=50, top=2, clicks=100, spend="50.00", revenue="400.00", direct=3, indirect=1, drev="300.00",
         irev="100.00", status="Ativa", budget=40, roas_target="8.00") -> tuple[object, ...]:
    orders = None if direct is None or indirect is None else direct + indirect
    return (name, status, budget, roas_target, start, end, impressions, won, lost_budget, lost_rank, top, clicks,
            "0.50", "1.00", "4.00", revenue, spend, "12.50", "8.00", orders, direct, indirect, drev, irev, orders)


def _workbook(rows: list[tuple[object, ...]], *, duplicate_sheet: bool = False, sheet_name: str = "Relatório de campanha") -> bytes:
    wb = openpyxl.Workbook()
    glossary = wb.active
    glossary.title = "Glossário"
    glossary.append(("Impressões", "É a quantidade de vezes que seus anúncios são mostrados."))
    sheet = wb.create_sheet(sheet_name)
    sheet.append(HEADER)
    for row in rows:
        sheet.append(row)
    if duplicate_sheet:
        copy = wb.create_sheet("Planilha1")
        copy.append(HEADER)
        for row in rows:
            copy.append(row)
    buffer = io.BytesIO()
    wb.save(buffer)
    wb.close()
    return buffer.getvalue()


def _parse(rows, **kwargs):
    return mod.parse(_workbook(rows, **kwargs), "campanha.xlsx")


# --------------------------------------------------------------------------- reconhecimento

def test_detects_the_campaign_report_and_does_not_confuse_it_with_the_placement_report() -> None:
    content = _workbook([_row()])
    assert mod.detect(content, "x.xlsx") is True
    assert ml_campaign_report.detect(content, "x.xlsx") is False  # o outro exige a coluna "Espaço de publicidade"


def test_placement_report_is_not_taken_for_this_one() -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Relatório de campanha"
    ws.append(("Nome", "Status", "Orçamento", "ROAS Objetivo", "Página do espaço de publicidade", "Espaço de publicidade",
               "Desde", "Até", "Impressões", "Cliques"))
    buffer = io.BytesIO()
    wb.save(buffer)
    assert mod.detect(buffer.getvalue(), "colocacao.xlsx") is False


def test_report_by_placement_stays_out_even_if_it_gains_the_share_columns() -> None:
    """Se o Mercado Livre acrescentar participação ao relatório por espaço, ele continua sendo outro grão: o gasto
    seria contado uma vez por espaço de publicidade e o total passaria a ser inflado."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Relatório de campanha"
    ws.append(HEADER[:4] + ("Página do espaço de publicidade", "Espaço de publicidade") + HEADER[4:])
    buffer = io.BytesIO()
    wb.save(buffer)
    assert mod.detect(buffer.getvalue(), "por_espaco_com_participacao.xlsx") is False


@pytest.mark.parametrize("name", ["campanha.csv", "campanha.pdf"])
def test_other_extensions_are_not_detected(name: str) -> None:
    assert mod.detect(_workbook([_row()]), name) is False


def test_service_routes_the_new_report_to_its_own_kind() -> None:
    assert service.detect(_workbook([_row()]), "relatorioCampanha.xlsx") == "ml_campaign_summary"


# --------------------------------------------------------------------------- leitura

def test_reads_text_dates_dash_ratios_and_keeps_the_money_exact() -> None:
    report = _parse([_row(), _row("Camp B", spend="12.34", revenue="0", direct=0, indirect=0, drev="0", irev="0", clicks=5)])
    first, second = report.rows
    assert (first["week_from"], first["week_to"]) == ("2026-11-02", "2026-11-08")
    assert first["spend"] == "50.00" and first["revenue"] == "400.00" and first["clicks"] == "100"
    assert first["orders"] == "4" and first["direct_orders"] == "3" and first["indirect_orders"] == "1"
    assert first["daily_budget"] == "40" and first["roas_target"] == "8.00"
    assert second["spend"] == "12.34" and second["revenue"] == "0"
    assert first["natural_key"] == "Camp A|2026-11-02|2026-11-08"
    assert not report.quarantine


def test_dash_means_unknown_not_zero() -> None:
    row = list(_row())
    row[12:15] = ["-", "-", "-"]  # CPC, CTR e CVR de uma campanha sem cliques
    row[17:19] = ["-", "-"]       # ACOS e ROAS sem receita
    parsed = _parse([tuple(row)]).rows[0]
    assert parsed["cpc"] is None and parsed["ctr_percent"] is None and parsed["cvr_percent"] is None
    assert parsed["acos_percent"] is None and parsed["roas"] is None


def test_impression_share_is_kept_when_it_adds_up_to_one_hundred() -> None:
    parsed = _parse([_row(won=20, lost_budget=30, lost_rank=50)]).rows[0]
    assert parsed["shares_available"] is True
    assert (parsed["share_won"], parsed["share_lost_budget"], parsed["share_lost_rank"]) == ("20", "30", "50")
    assert parsed["share_top_search"] == "2"


def test_share_that_the_platform_has_not_computed_is_unavailable_not_zero() -> None:
    """O último dia do relatório vem com impressões e 0/0/0: ler como "0% perdido" seria inventar saúde."""
    parsed = _parse([_row(impressions=5_000, won=0, lost_budget=0, lost_rank=0, top=0)]).rows[0]
    assert parsed["shares_available"] is False
    assert parsed["share_won"] is None and parsed["share_lost_budget"] is None and parsed["share_lost_rank"] is None
    assert parsed["shares_note"] == "sem_participacao"
    assert parsed["impressions"] == "5000" and parsed["spend"] == "50.00"  # o dinheiro continua valendo


def test_share_without_impressions_is_unavailable() -> None:
    parsed = _parse([_row(impressions=0, won=0, lost_budget=0, lost_rank=0, top=0, clicks=0, spend="0", revenue="0",
                          direct=0, indirect=0, drev="0", irev="0")]).rows[0]
    assert parsed["shares_available"] is False and parsed["shares_note"] == "sem_impressoes"


def test_share_that_does_not_add_up_is_unavailable() -> None:
    parsed = _parse([_row(won=20, lost_budget=30, lost_rank=10)]).rows[0]  # soma 60
    assert parsed["shares_available"] is False and parsed["shares_note"] == "participacao_nao_fecha"


@pytest.mark.parametrize(("won", "budget", "rank"), [(9, 0, 91), (99, 0, 0), (33, 33, 34), (34, 33, 34), (33, 33, 33)])
def test_rounding_of_whole_percentages_is_tolerated(won: int, budget: int, rank: int) -> None:
    assert _parse([_row(won=won, lost_budget=budget, lost_rank=rank)]).rows[0]["shares_available"] is True


def test_week_shorter_than_seven_days_is_marked_partial() -> None:
    rows = _parse([_row(start="2026-10-08", end="2026-10-11"), _row(start="2026-10-12", end="2026-10-18"),
                   _row(start="2026-12-07", end="2026-12-07")]).rows
    assert [(r["period_days"], r["partial_week"]) for r in rows] == [(4, True), (7, False), (1, True)]


def test_each_row_that_does_not_reconcile_is_quarantined_with_a_reason_and_the_rest_is_kept() -> None:
    report = _parse([
        _row("Boa"),
        _row("DataRuim", start="31-nov-2026", end="2026-11-08"),
        _row("FimAntes", start="2026-11-09", end="2026-11-02"),
        _row("ReceitaNaoFecha", drev="300.00", irev="50.00"),  # 350 contra 400 de receita
        _row("SemGasto", spend=None),
        _row("Negativo", clicks=-1),
    ])
    assert [r["campaign_name"] for r in report.rows] == ["Boa"]
    assert sorted(q["reason_code"] for q in report.quarantine) == sorted(
        ["periodo_ilegivel", "periodo_ilegivel", "receita_nao_fecha", "metricas_ausentes", "valor_negativo"])
    assert all(q["source_row"] >= 2 and q["message"] for q in report.quarantine)
    assert len(report.rows) + len(report.quarantine) == 6


def test_quarantine_reasons_use_the_shape_the_import_screen_renders() -> None:
    """A tela lê ``[{message, rows}]`` (igual a Vendas e Desempenho de anúncios); um dicionário faria o motivo sumir."""
    report = _parse([_row("Boa"), _row("A", clicks=-1), _row("B", clicks=-2), _row("C", start="x", end="y")])
    reasons = mod.summary(report)["quarantine_reasons"]
    assert isinstance(reasons, list)
    assert [r["rows"] for r in reasons] == [2, 1]  # mais frequente primeiro
    assert all(set(r) == {"message", "rows"} and r["message"] for r in reasons)


def test_repeated_campaign_and_period_inside_one_file_is_counted_once() -> None:
    report = _parse([_row("A"), _row("A")])
    assert len(report.rows) == 1
    assert [q["reason_code"] for q in report.quarantine] == ["linha_duplicada"]
    assert mod.summary(report)["spend"] == "50.00"  # não 100.00


def test_orders_that_do_not_add_up_are_quarantined() -> None:
    row = list(_row())
    row[19] = 9  # total difere de diretas + indiretas
    report = _parse([tuple(row)])
    assert [q["reason_code"] for q in report.quarantine] == ["vendas_nao_fecham"] and not report.rows


def test_repeated_table_in_another_sheet_is_ignored_with_a_warning() -> None:
    report = _parse([_row(), _row("Camp B")], duplicate_sheet=True)
    assert len(report.rows) == 2  # não dobra
    assert any("Planilha1" in w for w in mod.summary(report)["warnings"])


def test_quoted_pt_br_numbers_in_text_cells_are_read() -> None:
    parsed = _parse([_row(spend="R$ 1.234,56", revenue="R$ 5.000,00", drev="R$ 4.000,00", irev="R$ 1.000,00")]).rows[0]
    assert parsed["spend"] == "1234.56" and parsed["revenue"] == "5000.00"


def test_workbook_without_the_table_is_refused_with_a_clear_message() -> None:
    wb = openpyxl.Workbook()
    wb.active.append(("coisa", "outra"))
    buffer = io.BytesIO()
    wb.save(buffer)
    with pytest.raises(mod.MlCampaignSummaryError, match="relatório de campanha"):
        mod.parse(buffer.getvalue(), "x.xlsx")


# --------------------------------------------------------------------------- resumo

def test_summary_reports_totals_period_and_share_classes_without_averaging_percentages() -> None:
    report = _parse([
        _row("A", impressions=10_000, won=10, lost_budget=0, lost_rank=90, spend="50.00", revenue="400.00"),
        _row("B", impressions=30_000, won=50, lost_budget=40, lost_rank=10, spend="100.00", revenue="600.00",
             drev="500.00", irev="100.00"),
        _row("A", start="2026-12-07", end="2026-12-07", impressions=1_000, won=0, lost_budget=0, lost_rank=0,
             spend="5.00", revenue="0", direct=0, indirect=0, drev="0", irev="0"),
    ])
    summary = mod.summary(report)
    assert summary["detected"] == "ml_campaign_summary"
    assert summary["period"] == {"from": "2026-11-02", "to": "2026-12-07"}
    assert summary["spend"] == "155.00" and summary["attributed_revenue"] == "1000.00"
    assert summary["campaigns"] == 2 and summary["weeks"] == 2
    # participação não é aditiva: nada de média; cada linha é classificada e o que soma é contagem e gasto
    share = summary["impression_share"]
    assert share["rows_with_share"] == 2 and share["rows_without_share"] == 1
    assert not {"won", "lost_budget", "lost_rank"} & share.keys()
    by = {c["code"]: c for c in share["classes"]}
    assert (by["classificacao"]["rows"], by["classificacao"]["spend_pct"]) == (1, "33.3")   # 50 de 150
    assert (by["orcamento"]["rows"], by["orcamento"]["spend_pct"]) == (1, "66.7")           # 100 de 150
    assert share["lost_budget_max"] == "40" and share["lost_rank_min"] == "10"
    warnings = " ".join(summary["warnings"])
    assert summary["partial_weeks"] == [{"from": "2026-12-07", "to": "2026-12-07", "days": 1}]
    assert "sem participação calculada" in warnings and "incompleto" in warnings


def test_summary_without_share_rows_has_no_share_instead_of_zeros() -> None:
    report = _parse([_row(impressions=100, won=0, lost_budget=0, lost_rank=0)])
    share = mod.summary(report)["impression_share"]
    assert share["rows_with_share"] == 0 and share["rows_without_share"] == 1
    assert share["classes"] == [] and share["lost_budget_max"] is None and share["lost_rank_min"] is None


# --------------------------------------------------------------------------- serviço, gravação e leitura

@pytest.fixture()
def store(tmp_path: Path) -> LocalStore:
    local = LocalStore(tmp_path / "campanha.db")
    local.initialize()
    return local


def _commit(store: LocalStore, content: bytes, name: str = "campanha.xlsx") -> dict:
    return service.commit(store, content, name, workspace_id="ws", profile_id="p1", principal_id="op")


def test_preview_does_not_write_and_commit_publishes(store: LocalStore) -> None:
    content = _workbook([_row("A"), _row("B")])
    preview = service.preview(content, "campanha.xlsx", store, "ws", "p1")
    assert preview["detected"] == "ml_campaign_summary" and preview["rows_valid"] == 2
    assert store.list_campaign_summary_weeks("ws", "p1") == []  # prévia não grava
    result = _commit(store, content)
    assert result["kind"] == "ml_campaign_summary" and result["rows_valid"] == 2 and result["idempotent"] is False
    assert {r["campaign_name"] for r in store.list_campaign_summary_weeks("ws", "p1")} == {"A", "B"}


def test_same_file_twice_is_idempotent(store: LocalStore) -> None:
    content = _workbook([_row("A")])
    _commit(store, content)
    assert _commit(store, content)["idempotent"] is True
    assert len(store.list_campaign_summary_weeks("ws", "p1")) == 1


def test_resaved_copy_with_other_bytes_does_not_double_count(store: LocalStore) -> None:
    """O mesmo relatório reexportado ou salvo de novo tem outro hash; a chave campanha+período mantém uma linha só."""
    _commit(store, _workbook([_row("A", spend="50.00")]))
    _commit(store, _workbook([_row("A", spend="50.00")], duplicate_sheet=True), "campanha_1.xlsx")
    rows = store.list_campaign_summary_weeks("ws", "p1")
    assert len(rows) == 1 and rows[0]["spend"] == "50.00"


def test_newer_export_replaces_the_same_campaign_week(store: LocalStore) -> None:
    _commit(store, _workbook([_row("A", spend="50.00", revenue="400.00")]))
    _commit(store, _workbook([_row("A", spend="55.00", revenue="450.00", drev="350.00")]), "depois.xlsx")
    rows = store.list_campaign_summary_weeks("ws", "p1")
    assert len(rows) == 1 and rows[0]["spend"] == "55.00" and rows[0]["revenue"] == "450.00"


def test_reader_filters_by_period_and_other_profiles_do_not_see_the_data(store: LocalStore) -> None:
    _commit(store, _workbook([_row("A", start="2026-11-02", end="2026-11-08"), _row("A", start="2026-11-09", end="2026-11-15")]))
    assert len(store.list_campaign_summary_weeks("ws", "p1", date_from="2026-11-09", date_to="2026-11-15")) == 1
    assert store.list_campaign_summary_weeks("ws", "outro") == []


def test_unusable_file_is_refused_with_a_message_and_nothing_is_published(store: LocalStore) -> None:
    with pytest.raises(service.MlReportError):
        _commit(store, _workbook([]))
    assert store.list_campaign_summary_weeks("ws", "p1") == []


def test_service_lists_the_new_error_type_so_the_route_answers_422_not_500() -> None:
    assert mod.MlCampaignSummaryError in service.READ_ERRORS
