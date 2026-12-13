"""Motivo da quarentena chega à tela de importação.

Antes, Desempenho dos produtos, Evolução do negócio e Campanhas por espaço devolviam só ``rows_quarantined``: a tela dizia
"1 linha em quarentena" e não dizia qual nem por quê (o texto "Setembro ficou de fora… exporte a partir do dia 1º" existia no
parser e se perdia no resumo). Os outros relatórios já devolviam ``quarantine_reasons``; aqui o formato é o mesmo.
"""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.imports import ml_business_report, ml_campaign_report, ml_traffic_report
from backend.app.imports.quarantine import reasons
from backend.app.main import app
from tests.test_cpc_control import campaigns_workbook, week
from tests.test_ml_business_report import MONTHS, business_xlsx
from tests.test_ml_traffic_report import monthly_full_xlsx

# (mês, visitas, intenção, vendas, compradores, unidades, vendas brutas): relatório de 12/09 a 11/12, setembro cortado
CUT_FIRST_MONTH = [(9, 52000, 900, 300, 260, 320, "41000.00"), (10, 61000, 1100, 400, 350, 430, "52000.00")]


def _traffic_cut_in_the_middle_of_september() -> bytes:
    return monthly_full_xlsx(2026, CUT_FIRST_MONTH, date(2026, 12, 11), start=date(2026, 9, 12))


def test_reasons_group_by_message_most_frequent_first_then_alphabetical() -> None:
    quarantine = [{"message": "b"}, {"message": "a"}, {"message": "b"}, {"message": "c"}]
    assert reasons(quarantine) == [
        {"message": "b", "rows": 2},
        {"message": "a", "rows": 1},
        {"message": "c", "rows": 1},
    ]


def test_no_quarantined_row_means_no_reason() -> None:
    assert reasons([]) == []


def test_traffic_summary_says_why_the_first_month_was_left_out() -> None:
    report = ml_traffic_report.parse(_traffic_cut_in_the_middle_of_september(), "m.xlsx")
    summary = ml_traffic_report.summary(report)
    assert summary["rows_quarantined"] == 1
    [reason] = summary["quarantine_reasons"]
    assert reason["rows"] == 1
    assert reason["message"].startswith("Setembro de 2026 ficou de fora: o relatório começa em 12/09/2026")
    assert reason["message"].endswith("Exporte a partir do dia 1º para ter o mês inteiro.")


def test_traffic_summary_without_quarantine_has_an_empty_list_not_a_missing_key() -> None:
    content = monthly_full_xlsx(2026, CUT_FIRST_MONTH, date(2026, 12, 11))  # período começa no dia 1º: nada fica de fora
    summary = ml_traffic_report.summary(ml_traffic_report.parse(content, "m.xlsx"))
    assert summary["rows_quarantined"] == 0 and summary["quarantine_reasons"] == []


def test_business_summary_says_why_a_month_was_quarantined() -> None:
    content = business_xlsx(months=[*MONTHS, ("Maio", 100, 5, 5, 0, 6, 7, 500)])  # maio vem depois do fim do período, com valores
    summary = ml_business_report.summary(ml_business_report.parse(content, "e.xlsx"))
    assert summary["rows_quarantined"] == 1
    assert summary["quarantine_reasons"] == [{"message": "Maio fica depois do fim do período e traz valores.", "rows": 1}]


def test_campaign_summary_says_why_a_row_was_quarantined() -> None:
    content = campaigns_workbook([
        week("Rofer [A]", "Ativa", 74, 12, clicks=100, spend="35.5"),
        ("Rofer [A]", "Ativa", 74, 12, "Busca", "Carrossel", "31-nov-2026", "08-nov-2026", 1, 1, 0, "1", "0"),
    ])
    summary = ml_campaign_report.summary(ml_campaign_report.parse(content, "c.xlsx"))
    assert summary["rows_quarantined"] == 1
    assert summary["quarantine_reasons"] == [{"message": "Datas Desde/Até ilegíveis.", "rows": 1}]


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "quarantine.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_preview_endpoint_carries_the_reason_to_the_import_screen(client: TestClient) -> None:
    """O contrato que a tela lê: a prévia traz ``quarantine_reasons`` como ``[{message, rows}]``."""
    response = client.post("/api/v1/ml-reports/preview", files={"file": ("m.xlsx", _traffic_cut_in_the_middle_of_september())})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["rows_quarantined"] == 1
    assert [set(item) for item in body["quarantine_reasons"]] == [{"message", "rows"}]
    assert body["quarantine_reasons"][0]["message"].startswith("Setembro de 2026 ficou de fora")
