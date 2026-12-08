"""Sugestão de ACOS/TACOS pelo processamento, custo do produto por planilha e campanhas com nome customizável."""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.ads_suggestion import efficiency_reference, suggest_ads_targets
from backend.app.analytics.sku_costs import parse_cost, parse_cost_file
from backend.app.company.profile import CompanyProfile
from backend.app.core.local_db import LocalStore
from backend.app.main import app
from tests.test_brand_budget import seed as seed_sales_and_ads
from tests.test_management import ads_period
from tests.test_ml_ads_report import _row as ads_row

D = Decimal


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> TestClient:
    monkeypatch.delenv("LOCAL_AUTH_ENABLED", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    store = LocalStore(tmp_path / "sug.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def _line(listing: str, sku: str, amount: str, fee: str, ship: str, qty: str = "1", status: str = "entregue") -> dict:
    return {"listing_id": listing, "sku": sku, "line_amount": amount, "sale_fee": fee, "shipping_cost": ship,
            "quantity": qty, "status_group": status, "order_date": "2026-11-10", "product_name": f"Produto {sku}"}


def _cost(sku: str, value: str, valid_from: str = "2026-01-01", entry_id: str | None = None,
          supersedes: str | None = None, created_at: str = "2026-01-01T00:00:00") -> dict:
    return {"status": "approved", "workspace_id": "ws", "profile_id": "p", "payload": {
        "field_code": "sku_unit_cost", "entity_id": sku, "value": value, "valid_from": valid_from,
        "workspace_id": "ws", "profile_id": "p", "entry_id": entry_id or f"e-{sku}-{value}", "supersedes": supersedes,
        "created_at": created_at}}


def _ad(campaign: str, listing: str, spend: str, revenue: str) -> dict:
    return {"campaign_name": campaign, "ad_id": listing, "spend": spend, "total_attributed_revenue": revenue}


def test_margin_basis_break_even_and_reserve() -> None:
    # MLB1: 1000 − 120 − 80 − 6% (60) − custo 400 = 340 → 34%; MLB2: 500 − 60 − 40 − 30 − 300 = 70 → 14%.
    lines = [
        _line("MLB1", "A", "1000", "120", "80"),
        _line("MLB2", "B", "500", "60", "40"),
        _line("MLB2", "B", "200", "20", "10", status="cancelada"),  # não reconhecida: fora da margem
    ]
    ads = [_ad("Alpha", "MLB1", "30", "750"), _ad("Beta", "MLB2", "20", "250")]
    profile = CompanyProfile(effective_tax_rate_percent=D("6"), min_margin_guardrail_percent=D("10"))
    result = suggest_ads_targets(month="2026-11", sales_lines=lines, ads_facts=ads,
                                 manual_entries=[_cost("A", "400"), _cost("B", "300")], general_costs=[],
                                 profile=profile, workspace_id="ws", profile_id="p")
    assert result["basis"] == "margem" and result["status"] == "complete_actual"
    # Equilíbrio de Ads = margens ponderadas pela receita atribuída: (34% × 750 + 14% × 250) ÷ 1000 = 29%.
    assert result["acos_break_even"] == "29.00"
    assert result["acos_max"] == "19.00"  # − margem mínima de 10 p.p.
    # TACOS: margem total (340 + 70) ÷ 1500 = 27,33% − 10 = 17,33%, levada ao faturamento bruto (1500 ÷ 1700).
    expected_tacos = ((D(410) / D(1500) * 100) - 10) * (D(1500) / D(1700))
    assert result["tacos_max"] == str(expected_tacos.quantize(D("0.01")))
    assert result["acos_real"] == "5.00" and result["reserve_source"] == "margem_minima"
    assert result["campaigns"]["Alpha"]["acos_max"] is not None and result["campaigns"]["Beta"]["acos_max"] is None
    # Beta tem receita atribuída abaixo do mínimo para ter sugestão própria (usa a da conta).


def test_reserve_falls_back_to_general_costs_then_to_break_even() -> None:
    lines = [_line("MLB1", "A", "1000", "120", "80")]
    ads = [_ad("Alpha", "MLB1", "30", "1000")]
    profile = CompanyProfile(effective_tax_rate_percent=D("6"))
    costs = [{"cost_id": "c1", "name": "Aluguel", "kind": "fixo", "amount": "100.00", "valid_from": "2026-01",
              "valid_to": None, "active": 1, "created_at": "2026-01-01"}]
    with_fixed = suggest_ads_targets(month="2026-11", sales_lines=lines, ads_facts=ads, manual_entries=[_cost("A", "400")],
                                     general_costs=costs, profile=profile, workspace_id="ws", profile_id="p")
    assert with_fixed["reserve_source"] == "custos_fixos" and with_fixed["reserve_pct"] == "10.00"
    assert with_fixed["acos_max"] == "24.00"  # 34% − 100 ÷ 1000
    bare = suggest_ads_targets(month="2026-11", sales_lines=lines, ads_facts=ads, manual_entries=[_cost("A", "400")],
                               general_costs=[], profile=profile, workspace_id="ws", profile_id="p")
    assert bare["reserve_source"] == "nenhuma" and bare["acos_max"] == "34.00"


def test_without_tax_or_cost_it_is_not_a_profit_limit() -> None:
    lines = [_line(f"MLB{i}", f"S{i}", "100", "10", "5") for i in range(12)]
    ads = [_ad("C", f"MLB{i}", str(i + 1), "100") for i in range(12)] + [_ad("C", "MLB99", "50", "0")]
    result = suggest_ads_targets(month="2026-11", sales_lines=lines, ads_facts=ads, manual_entries=[], general_costs=[],
                                 profile=CompanyProfile(), workspace_id="ws", profile_id="p")
    assert result["basis"] == "eficiencia" and result["status"] == "estimated"
    assert "imposto (Empresa e impostos)" in result["missing"]
    assert result["acos_break_even"] is None
    # 12 anúncios com receita igual: 90% da receita fica nos 11 de menor ACOS (11%).
    assert result["acos_max"] == "11.00"
    assert result["reference"]["above_count"] == 2  # o de ACOS 12% e o sem venda
    assert result["unlock_skus_count"] > 0


def test_efficiency_reference_needs_enough_listings() -> None:
    few = {f"MLB{i}": {"spend": D(1), "revenue": D(10)} for i in range(5)}
    assert efficiency_reference(few) is None


def test_cost_parsing_accepts_brazilian_formats() -> None:
    assert parse_cost("1.234,56") == D("1234.56")
    assert parse_cost("R$ 12,5") == D("12.5")
    assert parse_cost(7) == D(7)
    assert parse_cost("abc") is None
    content = "Código;Descrição;Custo unitário\n7891;Copo;1,20\n7892;Prato;\n7893;Garfo;0,50\n7893;Garfo;0,60\n".encode()
    parsed = parse_cost_file(content, "custos.csv")
    assert parsed["items"] == [{"sku": "7891", "cost": D("1.20")}]
    assert parsed["invalid"] == 1 and parsed["conflicts"] == 1
    with pytest.raises(ValueError, match="colunas"):
        parse_cost_file(b"Nome;Valor\nx;1\n", "x.csv")


def test_cost_upload_preview_commit_reimport_and_correction(client: TestClient) -> None:
    seed_sales_and_ads(client)
    store: LocalStore = app.state.local_store
    store.save_company_profile(replace(CompanyProfile(), tax_regime="simples_nacional", effective_tax_rate_percent=D("6")))

    missing = client.get("/api/v1/management/costs/missing-skus?month=2026-11").json()
    assert {item["sku"] for item in missing["items"]} == {"R-1", "R-2", "S-1", "X-1"}

    csv_body = "SKU;Custo\nR-1;400\nR-2;100\nS-1;300\nX-1;200\nNAO-VENDIDO;5\n"
    files = {"file": ("custos.csv", csv_body.encode())}
    preview = client.post("/api/v1/management/costs/sku-upload", files=files,
                          data={"valid_from": "2026-01-01", "mode": "preview"}).json()
    assert preview["new"] == 5 and preview["matched_sold"] == 4 and preview["not_sold"] == 1
    assert "written" not in preview
    committed = client.post("/api/v1/management/costs/sku-upload", files=files,
                            data={"valid_from": "2026-01-01", "mode": "commit"}).json()
    assert committed["written"] == 5
    again = client.post("/api/v1/management/costs/sku-upload", files=files,
                        data={"valid_from": "2026-01-01", "mode": "commit"}).json()
    assert again["same"] == 5 and again["written"] == 0  # reimportar não duplica

    fixed = client.post("/api/v1/management/costs/sku-upload", files={"file": ("c2.csv", b"SKU;Custo\nR-1;450\n")},
                        data={"valid_from": "2026-01-01", "mode": "commit"}).json()
    assert fixed["corrections"] == 1 and fixed["corrections_sample"][0]["previous"] == "400.00"
    assert client.get("/api/v1/management/costs/missing-skus?month=2026-11").json()["total"] == 0

    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    sug = body["suggestion"]
    assert sug["basis"] == "margem"
    # R-1 (MLB1) passou a custar 450: a correção substitui o custo anterior no cálculo.
    lines = store.list_order_lines("ws_principal", profile_id="loja_oficial", date_from="2026-11-01", date_to="2026-11-30")
    mlb1 = [line for line in lines if line["listing_id"] == "MLB1"]
    revenue = sum(D(str(line["line_amount"])) for line in mlb1)
    contribution = sum(D(str(line["line_amount"])) - D(str(line["sale_fee"])) - D(str(line["shipping_cost"]))
                       - D(str(line["line_amount"])) * D("0.06") - D(450) * D(str(line["quantity"])) for line in mlb1)
    mlb3 = [line for line in lines if line["listing_id"] == "MLB3"]
    revenue3 = sum(D(str(line["line_amount"])) for line in mlb3)
    contribution3 = sum(D(str(line["line_amount"])) - D(str(line["sale_fee"])) - D(str(line["shipping_cost"]))
                        - D(str(line["line_amount"])) * D("0.06") - D(300) * D(str(line["quantity"])) for line in mlb3)
    # Receita atribuída: MLB1 2000, MLB3 800 (MLB2 e MLB9 sem receita atribuída).
    expected = (contribution / revenue * 100 * 2000 + contribution3 / revenue3 * 100 * 800) / 2800
    assert sug["acos_break_even"] == str(expected.quantize(D("0.01")))
    assert body["acos_max_source"] == "sugerido"


def test_declared_acos_wins_over_suggestion(client: TestClient) -> None:
    seed_sales_and_ads(client)
    client.put("/api/v1/management/ads-targets", json={"items": [{"scope": "conta", "scope_key": "__conta__", "acos_max_pct": "12"}]})
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert body["acos_max_source"] == "informado" and body["account"]["acos_max"] == "12.00"
    client.put("/api/v1/management/ads-targets", json={"items": [{"scope": "conta", "scope_key": "__conta__", "acos_max_pct": None}]})
    body = client.get("/api/v1/management/cpc?month=2026-11").json()
    assert body["acos_max_source"] != "informado"


def test_campaign_rename_merges_history_everywhere(client: TestClient) -> None:
    seed_sales_and_ads(client)
    # Outubro: a campanha da Rofer ainda se chamava "Campanha Velha" (outro arquivo, outro mês).
    october = ads_period(date(2026, 10, 1), date(2026, 10, 31),
                         ads_row("Campanha Velha", "MLB1", spend="40.00", revenue="900.00", direct_revenue="900.00", indirect_revenue="0"))
    response = client.post("/api/v1/ml-reports/commit", files={"file": ("ads-out.xlsx", october)}, data={"confirm": "true"})
    assert response.status_code == 201, response.text
    before = {row["campaign"] for row in client.get("/api/v1/management/cpc?month=2026-10").json()["campaigns"]}
    assert before == {"Campanha Velha"}

    saved = client.put("/api/v1/management/campaigns/settings", json={
        "campaign": "Rofer [A]", "display_name": "Rofer — principal", "previous_names": ["Campanha Velha"],
        "campaign_type": "rentabilidade", "brand": "Rofer",
    })
    assert saved.status_code == 200, saved.text
    assert set(saved.json()["changed"]) == {"nome", "nomes_anteriores", "tipo", "marca"}
    october_after = {row["campaign"]: row for row in client.get("/api/v1/management/cpc?month=2026-10").json()["campaigns"]}
    assert set(october_after) == {"Rofer [A]"} and october_after["Rofer [A]"]["spend"] == "40.00"
    november = {row["campaign"]: row for row in client.get("/api/v1/management/cpc?month=2026-11").json()["campaigns"]}
    rofer = november["Rofer [A]"]
    assert rofer["display_name"] == "Rofer — principal" and rofer["previous_names"] == ["Campanha Velha"]
    assert rofer["campaign_type"] == "rentabilidade" and rofer["brand"] == "Rofer"
    # Verba por marca também lê o nome atual: outubro conta para a Rofer pela campanha.
    brands = {row["brand"]: row for row in client.get("/api/v1/management/brand-budget?month=2026-10").json()["rows"]}
    assert brands["Rofer"]["spend"] == "40.00"

    names = {item["name"]: item for item in client.get("/api/v1/management/campaigns/names").json()["items"]}
    assert names["Campanha Velha"]["current"] == "Rofer [A]" and names["Campanha Velha"]["label"] == "Rofer — principal"

    # Campanhas que rodaram juntas (mesmo arquivo) não são renomeação.
    together = client.put("/api/v1/management/campaigns/settings", json={"campaign": "Rofer [A]", "previous_names": ["Campanha Velha", "1.Em Alta"]})
    assert together.status_code == 422 and "mesmo relatório" in together.json()["detail"]
    # Configurar pelo nome antigo é recusado.
    old = client.put("/api/v1/management/campaigns/settings", json={"campaign": "Campanha Velha", "display_name": "x"})
    assert old.status_code == 422

    # Desfazer: lista vazia devolve o nome antigo como campanha própria.
    client.put("/api/v1/management/campaigns/settings", json={"campaign": "Rofer [A]", "previous_names": []})
    restored = {row["campaign"] for row in client.get("/api/v1/management/cpc?month=2026-10").json()["campaigns"]}
    assert restored == {"Campanha Velha"}
