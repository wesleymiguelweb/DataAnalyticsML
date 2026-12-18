"""Completude da base de vendas: intervalo dos lotes e conferência com o relatório de desempenho do Mercado Livre.

Caso real que motivou: planilha de vendas exportada por data de atualização (R$ 6,9 mil) contra R$ 522 mil que o
relatório de desempenho registra no mesmo intervalo. Sem esta checagem, o gasto de Ads do mês ÷ o recorte de vendas
aparecia como "TACOS 6.933%" na manchete. Planilhas sintéticas.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics import sales_completeness
from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_reports_service as service
from backend.app.main import app
from tests.test_listing_performance import row as perf_row
from tests.test_listing_performance import xlsx as perf_xlsx
from tests.test_ml_sales_report import sale, workbook

WS, PROFILE = "ws_principal", "loja_oficial"


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> LocalStore:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    s = LocalStore(tmp_path / "completude.db")
    s.initialize()
    monkeypatch.setattr(app.state, "local_store", s, raising=False)
    return s


def commit(store: LocalStore, content: bytes, name: str) -> dict:
    return service.commit(store, content, name, workspace_id=WS, profile_id=PROFILE, principal_id="teste")


def sales(*rows: tuple[str, str, float]) -> bytes:
    return workbook([sale(order, when, "Entregue", 1, amount, -amount / 10, "", amount * 0.9, listing="MLB1", price=amount)
                     for order, when, amount in rows])


def test_merge_joins_touching_spans_and_keeps_holes() -> None:
    merged = sales_completeness._merge([
        {"from": "2026-11-11", "to": "2026-11-20"}, {"from": "2026-11-01", "to": "2026-11-10"},
        {"from": "2026-11-25", "to": "2026-11-30"},
    ])
    assert merged == [(date(2026, 11, 1), date(2026, 11, 20)), (date(2026, 11, 25), date(2026, 11, 30))]
    ev = sales_completeness.Evidence(spans=tuple(merged), reference=None)
    assert ev.covered_days(date(2026, 11, 1), date(2026, 11, 30)) == 26
    assert ev.covers("2026-11-01", "2026-11-20") is True
    assert ev.covers("2026-11-01", "2026-11-30") is False
    scope = ev.period(date(2026, 11, 1), date(2026, 11, 30))
    assert scope["holes"] is True and not scope["head_missing"] and not scope["tail_missing"]
    assert scope["complete"] is False and scope["days_covered"] == 26


def test_no_sales_is_never_complete() -> None:
    ev = sales_completeness.Evidence(spans=(), reference=None)
    assert ev.covers("2026-11-01", "2026-11-30") is False
    assert ev.period(date(2026, 11, 1), date(2026, 11, 30))["reasons"] == ["Nenhuma venda importada."]


def test_sales_matching_the_ml_report_pass(store: LocalStore) -> None:
    commit(store, sales(("1", "31 de outubro de 2026 10:00 hs.", 500.0), ("2", "30 de novembro de 2026 10:00 hs.", 480.0)), "v.xlsx")
    # O relatório do ML registra R$ 1.000 no mesmo intervalo; a planilha soma R$ 980 (98%): dentro da tolerância.
    commit(store, perf_xlsx([perf_row("1001", "Tapete", "100", "2", "R$ 1.000")]), "d.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.reference is not None and ev.reference["complete"] is True and ev.reference["ratio_pct"] == "98.0"
    assert ev.covers("2026-11-01", "2026-11-30") is True


def test_sales_that_are_a_slice_of_the_ml_report_fail_any_overlapping_period(store: LocalStore) -> None:
    commit(store, sales(("1", "31 de outubro de 2026 10:00 hs.", 50.0), ("2", "30 de novembro de 2026 10:00 hs.", 50.0)), "v.xlsx")
    # O ML registra R$ 10.000 de 31/10 a 30/11 e a planilha soma R$ 100: as datas cobrem o intervalo, mas faltam vendas.
    commit(store, perf_xlsx([perf_row("1001", "Tapete", "1000", "40", "R$ 10.000")]), "d.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.reference is not None and ev.reference["complete"] is False and ev.reference["ratio_pct"] == "1.0"
    assert ev.covers("2026-11-01", "2026-11-30") is False
    scope = ev.period(date(2026, 11, 1), date(2026, 11, 30))
    assert scope["reference_failed"] is True and scope["days_covered"] == 30
    assert any("R$ 10.000,00" in r and "R$ 100,00" in r and "(1,0%)" in r for r in scope["reasons"])
    # Período fora do intervalo conferido não é afetado pela conferência (só pelo intervalo dos lotes).
    assert ev.period(date(2026, 12, 1), date(2026, 12, 31))["reference_failed"] is False


def test_summary_endpoint_exposes_spans_and_reference(store: LocalStore) -> None:
    commit(store, sales(("1", "10 de novembro de 2026 10:00 hs.", 100.0)), "v.xlsx")
    body = TestClient(app).get("/api/v1/management/sales-completeness").json()
    assert body["spans"] == [{"from": "2026-11-10", "to": "2026-11-10"}]
    assert body["reference"] is None and body["complete"] is True
    assert body["data_as_of"] == "2026-11-10"


def test_monthly_account_report_checks_each_month_the_sales_file_claims(store: LocalStore) -> None:
    from tests.test_ml_traffic_report import monthly_full_xlsx

    # A planilha tem venda em 01/11 e 30/11 (datas cobrem o mês) e soma R$ 300; o ML registra R$ 10.000 em novembro.
    commit(store, sales(("1", "1 de novembro de 2026 10:00 hs.", 150.0), ("2", "30 de novembro de 2026 10:00 hs.", 150.0)),
           "v.xlsx")
    rows = [(10, 1000, 60, 30, 27, 36, "9000.00"), (11, 1000, 60, 30, 27, 36, "10000.00")]
    commit(store, monthly_full_xlsx(2026, rows, date(2026, 12, 5)), "conta.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    # Outubro não tem nenhum dia na planilha: não é conferido (já fica incompleto pelo intervalo dos lotes).
    assert [m["from"] for m in ev.monthly] == ["2026-11-01"]
    assert ev.monthly[0]["complete"] is False and ev.monthly[0]["ratio_pct"] == "3.0"
    assert ev.covers("2026-11-01", "2026-11-30") is False
    scope = ev.period(date(2026, 11, 1), date(2026, 11, 30))
    assert scope["reference_failed"] is True and scope["reference"]["source_short"] == "relatório de desempenho da conta"
    assert any("desempenho da conta" in r and "R$ 10.000,00" in r for r in scope["reasons"])
    body = TestClient(app).get("/api/v1/management/sales-completeness").json()
    assert body["complete"] is False and body["monthly"][0]["ratio_pct"] == "3.0"


def test_a_report_longer_than_the_sales_file_does_not_fail_months_that_check_exactly(store: LocalStore) -> None:
    from tests.test_ml_traffic_report import monthly_full_xlsx

    # A planilha cobre novembro inteiro e confere com o mês do ML (97%). O desempenho das publicações do ano inteiro
    # soma muito mais do que uma planilha de um mês alcança: antes ele virava a referência e reprovava tudo.
    commit(store, sales(("1", "1 de novembro de 2026 10:00 hs.", 5000.0), ("2", "30 de novembro de 2026 10:00 hs.", 4700.0)),
           "v.xlsx")
    commit(store, monthly_full_xlsx(2026, [(11, 1000, 60, 30, 27, 36, "10000.00")], date(2026, 12, 5)), "conta.xlsx")
    commit(store, perf_xlsx([perf_row("1001", "Tapete", "9000", "400", "R$ 120.000")],
                            start="1 de janeiro de 2026", end="17 de dezembro de 2026"), "ano.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.monthly[0]["complete"] is True
    assert ev.reference is None  # o ano inteiro não compara o mesmo intervalo da planilha; o mês conferido decide
    assert ev.covers("2026-11-01", "2026-11-30") is True
    assert TestClient(app).get("/api/v1/management/sales-completeness").json()["complete"] is True


def test_without_an_exact_check_a_longer_report_still_catches_a_short_slice(store: LocalStore) -> None:
    # Caso da ADR 0015: planilha de 30/11 a 09/12 exportada por data de atualização (R$ 100) e o desempenho das
    # publicações de 01/10 a 09/12 (R$ 10.000). Nenhuma conferência compara o mesmo intervalo, então vale a mais
    # recente, e a mensagem diz que a comparação não é no mesmo intervalo.
    commit(store, sales(("1", "30 de novembro de 2026 10:00 hs.", 50.0), ("2", "9 de dezembro de 2026 10:00 hs.", 50.0)),
           "v.xlsx")
    commit(store, perf_xlsx([perf_row("1001", "Tapete", "1000", "40", "R$ 10.000")],
                            start="1 de outubro de 2026", end="9 de dezembro de 2026"), "d.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.monthly == ()
    assert ev.reference is not None and ev.reference["exact"] is False and ev.reference["complete"] is False
    assert (ev.reference["days"], ev.reference["days_covered"]) == (70, 10)
    assert ev.covers("2026-12-01", "2026-12-09") is False
    reasons = ev.period(date(2026, 12, 1), date(2026, 12, 9))["reasons"]
    assert any("cobre 10 desses 70 dias" in r and "mesmo intervalo da planilha" in r for r in reasons)


def test_a_month_the_sales_file_covers_only_in_part_is_not_checked_against_the_whole_month(store: LocalStore) -> None:
    from tests.test_ml_traffic_report import monthly_full_xlsx

    # Planilha de 16/11 a 30/11 e o novembro inteiro do ML: somar menos é a falta dos dias 1 a 15, que o intervalo dos
    # lotes já aponta, e não prova de recorte. Antes, a conferência reprovava também os dias que a planilha cobre.
    commit(store, sales(("1", "16 de novembro de 2026 10:00 hs.", 2500.0), ("2", "30 de novembro de 2026 10:00 hs.", 2400.0)),
           "v.xlsx")
    commit(store, monthly_full_xlsx(2026, [(11, 1000, 60, 30, 27, 36, "10000.00")], date(2026, 12, 5)), "conta.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.monthly == ()
    assert ev.covers("2026-11-16", "2026-11-30") is True
    assert ev.covers("2026-11-01", "2026-11-30") is False  # os dias 1 a 15 continuam faltando (evidência 1)


def test_monthly_check_passes_when_sales_add_up_and_tiny_ratio_keeps_two_decimals(store: LocalStore) -> None:
    from tests.test_ml_traffic_report import monthly_full_xlsx

    commit(store, sales(("1", "1 de novembro de 2026 10:00 hs.", 5000.0), ("2", "30 de novembro de 2026 10:00 hs.", 4700.0)),
           "v.xlsx")
    commit(store, monthly_full_xlsx(2026, [(11, 1000, 60, 30, 27, 36, "10000.00")], date(2026, 12, 5)), "conta.xlsx")
    ev = sales_completeness.evidence(store, WS, PROFILE)
    assert ev.monthly[0]["complete"] is True and ev.monthly[0]["ratio_pct"] == "97.0"
    assert ev.covers("2026-11-01", "2026-11-30") is True
    assert sales_completeness._ratio(Decimal("103.99"), Decimal("244143.64")) == Decimal("0.04")
