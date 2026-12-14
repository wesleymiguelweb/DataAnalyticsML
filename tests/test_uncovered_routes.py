"""Rotas que existiam sem nenhuma tela e sem nenhum teste.

A avaliação de qualidade de 13/12/2026 encontrou nove operações montadas na API que
nenhum componente de `src/` chamava e nenhum teste exercitava: as seis de
`/api/v1/ads-spreadsheet`, a importação assíncrona de dataset com a consulta do job e a
leitura de uma execução de inteligência.

Código acessível e não verificado é pior que código morto: quebra calado. Enquanto a
decisão de aposentar ou manter essas rotas não é tomada, este arquivo fixa o contrato
que elas entregam hoje — inclusive o caminho de ida e volta (baixar o modelo de planilha,
importar esse mesmo modelo, ler a árvore de campanhas e o detalhe de um anúncio).
"""

from __future__ import annotations

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from backend.app.core.local_db import LocalStore
from backend.app.main import app

# Valores do próprio modelo data/templates/ads_campanha_modelo.csv.
LISTING = "MLB123456789"
PERIOD = {"period_start": "2024-01-01", "period_end": "2024-01-31"}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Any) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    store = LocalStore(tmp_path / "uncovered.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_the_two_spreadsheet_templates_download_with_content(client: TestClient) -> None:
    for kind, header in (("ads", "campanha_id"), ("organic", "listing_id")):
        response = client.get(f"/api/v1/ads-spreadsheet/templates/{kind}")
        assert response.status_code == 200, (kind, response.text)
        text = response.content.decode("utf-8-sig")
        assert header in text.splitlines()[0], (kind, text[:120])


def test_the_ads_template_can_be_imported_back_and_shows_up_in_the_tree(client: TestClient) -> None:
    template = client.get("/api/v1/ads-spreadsheet/templates/ads")
    imported = client.post(
        "/api/v1/ads-spreadsheet/import/ads",
        files={"file": ("ads_campanha_modelo.csv", template.content, "text/csv")},
    )
    assert imported.status_code == 201, imported.text
    body = imported.json()
    assert body["status"] == "ok", body["errors"]
    assert body["rows_rejected"] == 0
    assert body["rows_accepted"] >= 3
    assert body["import_batch_id"] and body["data_as_of"]

    tree = client.get("/api/v1/ads-spreadsheet/campaigns", params=PERIOD)
    assert tree.status_code == 200, tree.text
    campaigns = tree.json()
    assert campaigns["coverage_status"] == "complete_actual"
    assert campaigns["campaigns"], campaigns
    names = {c["campaign_name"] for c in campaigns["campaigns"]}
    assert "Campanha Verão" in names


def test_the_organic_template_can_be_imported_back(client: TestClient) -> None:
    template = client.get("/api/v1/ads-spreadsheet/templates/organic")
    imported = client.post(
        "/api/v1/ads-spreadsheet/import/organic",
        files={"file": ("vendas_organicas_modelo.csv", template.content, "text/csv")},
    )
    assert imported.status_code == 201, imported.text
    body = imported.json()
    assert body["rows_rejected"] == 0 and body["rows_accepted"] >= 1


def test_an_empty_spreadsheet_is_refused_with_a_readable_message(client: TestClient) -> None:
    response = client.post(
        "/api/v1/ads-spreadsheet/import/ads",
        files={"file": ("vazia.csv", b"", "text/csv")},
    )
    # 422 é o padrão da API para arquivo que não dá para processar (admin, advertising, aqui).
    assert response.status_code == 422, response.text
    assert "não contém dados" in response.json()["detail"].lower()


def test_ad_detail_answers_unavailable_instead_of_zero_when_nothing_was_imported(
    client: TestClient,
) -> None:
    response = client.get(f"/api/v1/ads-spreadsheet/ad-detail/{LISTING}", params=PERIOD)
    assert response.status_code == 200, response.text
    detail = response.json()
    assert detail["listing_id"] == LISTING
    assert detail["coverage_status"] == "unavailable"


def test_ad_detail_becomes_partial_with_only_the_ads_side_imported(client: TestClient) -> None:
    template = client.get("/api/v1/ads-spreadsheet/templates/ads")
    client.post(
        "/api/v1/ads-spreadsheet/import/ads",
        files={"file": ("modelo.csv", template.content, "text/csv")},
    )
    detail = client.get(f"/api/v1/ads-spreadsheet/ad-detail/{LISTING}", params=PERIOD).json()
    # Só Ads, sem vendas orgânicas: parcial, e o campo que falta não vira zero.
    assert detail["coverage_status"] == "partial_actual"
    assert detail["campaign_name"] == "Campanha Verão"


def test_the_async_commit_returns_a_job_that_can_be_followed(client: TestClient) -> None:
    source = (
        b"order_id;order_date;sku;quantity;unit_price;status\n"
        b"P1;01/11/2026;SKU-A;2;10,50;paid\n"
    )
    mapping = {
        "order_id": "order_id", "order_date": "order_date", "sku": "sku",
        "quantity": "quantity", "unit_price": "unit_price", "order_status": "status",
    }
    accepted = client.post(
        "/api/v1/datasets/commit-async",
        data={
            "dataset_type": "order_items",
            "mapping_json": json.dumps(mapping),
            "number_format": "pt-BR",
            "currency_code": "BRL",
            "workspace_id": "ws_principal",
            "profile_id": "loja_oficial",
        },
        files={"file": ("vendas.csv", source, "text/csv")},
    )
    assert accepted.status_code == 202, accepted.text
    job_id = accepted.json()["job_id"]

    status = client.get(f"/api/v1/datasets/jobs/{job_id}")
    assert status.status_code == 200, status.text
    assert status.json()["status"] in {"queued", "running", "done", "failed"}


def test_an_unknown_job_and_an_unknown_run_answer_404(client: TestClient) -> None:
    assert client.get("/api/v1/datasets/jobs/nao-existe").status_code == 404
    assert client.get("/api/v1/intelligence/runs/nao-existe").status_code == 404
