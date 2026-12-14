"""Testes automatizados para a API FastAPI e serviço de diagnósticos com Orgânico + Ads."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from backend.app.analytics.diagnostic_service import DiagnosticService
from backend.app.domain.analysis import (
    HealthCluster,
    ListingType,
    OperationalAnalysis,
    RecommendedAction,
)
from backend.app.main import app


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> TestClient:
    from backend.app.core.local_db import LocalStore

    store = LocalStore(tmp_path / "api.db")
    store.initialize()
    monkeypatch.setattr(app.state, "local_store", store, raising=False)
    return TestClient(app)


def test_diagnostic_break_even_and_cluster_drain() -> None:
    """Verifica que anúncio com ACOS > Break-Even é classificado como Dreno (Bleeder)."""
    analysis = OperationalAnalysis(
        id="test-drain",
        workspace_id="ws",
        profile_id="prof",
        title="Anúncio Dreno",
        analysis_type="diagnostic",
        campaign_id="CAMP_1",
        campaign_name="Campanha",
        ad_id="MLB1",
        ad_title="Produto Dreno",
        sku="SKU-DRAIN",
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        fixed_fee_per_unit=Decimal("0.00"),
        platform_fee_percent=Decimal("16.0"),
        cogs=Decimal("50.00"),
        packaging_cost=Decimal("2.00"),
        seller_shipping=Decimal("12.00"),
        tax_rate_percent=Decimal("6.0"),
        returns_units=0,
        returns_amount=Decimal("0.00"),
        organic_units=1,
        organic_revenue=Decimal("100.00"),
        ads_units=5,
        current_spend=Decimal("200.00"),
        current_revenue=Decimal("500.00"),  # ACOS = 40.0%
        target_acos_percent=Decimal("12.0"),
        suggested_budget=Decimal("50.00"),
        lost_impression_share_budget=Decimal("0.0"),
        lost_impression_share_rank=Decimal("10.0"),
    )

    DiagnosticService.calculate_analysis_metrics(analysis)

    # Custos por un: 50 (cogs) + 2 (emb) + 16 (fee) + 12 (shipping) + 6 (tax) = 86
    # Margem pré-Ads por un: 14. Break-even ACOS: 14.0%
    assert analysis.break_even_acos_percent == Decimal("14.00")
    # ACOS atual: 200 / 500 = 40.0% > 14.0% -> Dreno!
    assert analysis.health_cluster == HealthCluster.DRAIN
    assert analysis.recommended_action in (RecommendedAction.PAUSE_AD, RecommendedAction.REDUCE_BID)


def test_organic_plus_ads_integration_and_returns() -> None:
    """Verifica processamento matemático de vendas orgânicas + ads + devoluções + embalagem."""
    analysis = OperationalAnalysis(
        id="test-full",
        workspace_id="ws",
        profile_id="prof",
        title="Anúncio Completo",
        analysis_type="diagnostic",
        campaign_id="CAMP_PASCOA",
        campaign_name="Campanha",
        ad_id="MLB_100",
        ad_title="Ovo Trufado",
        sku="SKU-OVO",
        listing_type=ListingType.PREMIUM,
        sale_price=Decimal("100.00"),
        fixed_fee_per_unit=Decimal("0.00"),
        platform_fee_percent=Decimal("16.0"),
        cogs=Decimal("30.00"),
        packaging_cost=Decimal("4.00"),
        seller_shipping=Decimal("10.00"),
        tax_rate_percent=Decimal("5.0"),
        returns_units=1,
        returns_amount=Decimal("100.00"),
        organic_units=10,
        organic_revenue=Decimal("1000.00"),
        organic_impressions=5000,
        organic_clicks=200,
        ads_units=15,
        current_spend=Decimal("300.00"),
        current_revenue=Decimal("1500.00"),
        ads_impressions=8000,
        ads_clicks=300,
        target_acos_percent=Decimal("20.0"),
        suggested_budget=Decimal("500.00"),
        lost_impression_share_budget=Decimal("25.0"),
        lost_impression_share_rank=Decimal("5.0"),
    )

    DiagnosticService.calculate_analysis_metrics(analysis)

    # Total vendido: 10 org + 15 ads = 25 un
    assert analysis.total_units_sold == 25
    # Total líquido: 25 - 1 devolução = 24 un
    assert analysis.total_net_units == 24
    # Receita bruta: 1000 + 1500 = 2500
    assert analysis.total_gross_revenue == Decimal("2500.00")
    # Receita líquida: 2500 - 100 = 2400
    assert analysis.total_net_revenue == Decimal("2400.00")

    # Conversões
    # Orgânico: 10 / 200 = 5.0%
    assert analysis.organic_conversion_rate == Decimal("5.0")
    # Ads: 15 / 300 = 5.0%
    assert analysis.ads_conversion_rate == Decimal("5.0")

    # Custos totais para 25 un:
    # COGS total: 25 * 30 = 750
    assert analysis.total_cogs == Decimal("750.00")
    # Embalagem total: 25 * 4 = 100
    assert analysis.total_packaging == Decimal("100.00")
    # Frete total: 25 * 10 = 250
    assert analysis.total_shipping == Decimal("250.00")
    # Imposto total sobre receita líquida: 2400 * 5% = 120
    assert analysis.total_taxes == Decimal("120.00")
    # Tarifa ML sobre receita líquida: 2400 * 16% = 384
    assert analysis.total_platform_fees == Decimal("384.00")

    # Custos variáveis antes de ads: 750 + 100 + 250 + 120 + 384 = 1604
    assert analysis.total_variable_costs == Decimal("1604.00")
    # Margem pré-ads: 2400 - 1604 = 796
    assert analysis.contribution_before_ads == Decimal("796.00")
    # Lucro real pós-ads: 796 - 300 (gasto ads) = 496
    assert analysis.contribution_after_ads == Decimal("496.00")

    # ACOS de mídia: 300 / 1500 = 20.0%
    assert analysis.current_acos_percent == Decimal("20.0")
    # TACOS real: 300 / 2400 (receita total líquida) = 12.5%
    assert analysis.tacos_percent == Decimal("12.5")
    # ROAS: 1500 / 300 = 5.0x
    assert analysis.current_roas_multiple == Decimal("5.0")


def test_mercado_livre_fixed_fee_under_79() -> None:
    """Verifica aplicação de taxa fixa quando o produto custa menos de R$ 79,00."""
    analysis = OperationalAnalysis(
        id="test-cheap",
        workspace_id="ws",
        profile_id="prof",
        title="Produto Barato",
        analysis_type="diagnostic",
        campaign_id="CAMP_1",
        campaign_name="Campanha",
        ad_id="MLB_CHEAP",
        ad_title="Produto R$ 40",
        sku="SKU-CHEAP",
        listing_type=ListingType.CLASSICO,
        sale_price=Decimal("40.00"),
        fixed_fee_per_unit=Decimal("0.00"),  # deve aplicar R$ 6,00 automaticamente
        platform_fee_percent=Decimal("13.0"),
        cogs=Decimal("15.00"),
        packaging_cost=Decimal("2.00"),
        seller_shipping=Decimal("0.00"),
        tax_rate_percent=Decimal("5.0"),
        organic_units=10,
        organic_revenue=Decimal("400.00"),
    )

    DiagnosticService.calculate_analysis_metrics(analysis)

    # Como preço < 79, fixed_fee_per_unit vira R$ 6,00
    assert analysis.fixed_fee_per_unit == Decimal("6.00")
    # Taxa fixa total para 10 unidades: 10 * 6 = R$ 60,00
    # Tarifa percentual: 400 * 13% = R$ 52,00. Total plataforma = R$ 112,00
    assert analysis.total_platform_fees == Decimal("112.00")


def test_api_crud_analyses(client: TestClient) -> None:
    """Testa o ciclo CRUD completo da API REST com os novos campos."""
    # 1. Listar: o teste não presume nenhuma análise prévia (o banco da suíte nasce vazio, sem demonstração);
    #    só o que ele mesmo cria e apaga conta.
    res = client.get("/api/v1/analyses")
    assert res.status_code == 200
    initial_count = len(res.json())

    # 2. Criar
    new_payload = {
        "title": "Novo Anúncio Premium Teste",
        "listing_type": "premium",
        "sale_price": 120.0,
        "platform_fee_percent": 17.0,
        "cogs": 40.0,
        "packaging_cost": 3.0,
        "seller_shipping": 15.0,
        "tax_rate_percent": 6.0,
        "returns_units": 0,
        "returns_amount": 0.0,
        "organic_units": 10,
        "organic_revenue": 1200.0,
        "organic_clicks": 300,
        "ads_units": 20,
        "current_spend": 300.0,
        "current_revenue": 2400.0,
        "ads_clicks": 400,
        "target_acos_percent": 14.0,
        "suggested_budget": 500.0,
        "lost_impression_share_budget": 22.0,
        "lost_impression_share_rank": 4.0,
        "analyst_notes": "Criado via teste automatizado"
    }
    create_res = client.post("/api/v1/analyses", json=new_payload)
    assert create_res.status_code == 201
    created_id = create_res.json()["id"]
    assert len(client.get("/api/v1/analyses").json()) == initial_count + 1

    # 3. Consultar detalhe
    get_res = client.get(f"/api/v1/analyses/{created_id}")
    assert get_res.status_code == 200
    data = get_res.json()
    assert data["title"] == "Novo Anúncio Premium Teste"
    assert data["listing_type"] == "premium"
    assert Decimal(data["total_net_revenue"]) == Decimal("3600.00")  # 1200 + 2400
    assert Decimal(data["tacos_percent"]) > 0
    assert Decimal(data["break_even_acos_percent"]) > 0

    # 4. Atualizar premissa (preencher novo COGS)
    update_res = client.put(f"/api/v1/analyses/{created_id}", json={"cogs": 45.0, "packaging_cost": 4.0})
    assert update_res.status_code == 200
    assert Decimal(update_res.json()["cogs"]) == Decimal("45.00")
    assert Decimal(update_res.json()["packaging_cost"]) == Decimal("4.00")

    # 5. Excluir
    del_res = client.delete(f"/api/v1/analyses/{created_id}")
    assert del_res.status_code == 200

    # 6. Conferir que foi excluído
    get_after = client.get(f"/api/v1/analyses/{created_id}")
    assert get_after.status_code == 404
    assert len(client.get("/api/v1/analyses").json()) == initial_count


def test_promotion_simulation_service_and_endpoint(client: TestClient) -> None:
    """Valida o simulador de promoções do ML: aprovação, veto, e armadilha dos R$ 79."""
    # 1. Simulação APROVADA: Preço R$ 199,90 com 10% de desconto (cai para R$ 179,91)
    payload_ok = {
        "sku_or_title": "Ovo Trufado",
        "original_price": 199.90,
        "cogs": 105.0,
        "platform_fee_percent": 16.0,
        "seller_shipping": 18.0,
        "min_company_margin_percent": 12.0,
        "proposed_discount_percent": 10.0,
        "marketplace_cofunded_percent": 0.0
    }
    res_ok = client.post("/api/v1/promotions/simulate", json=payload_ok)
    assert res_ok.status_code == 200
    data_ok = res_ok.json()
    assert data_ok["verdict"] == "APPROVED"
    assert Decimal(data_ok["promo_margin_percent"]) > Decimal("15.0")
    assert data_ok["has_fixed_fee_trap"] is False
    assert data_ok["breakeven_volume_increase_percent"] is not None

    # 2. Simulação com ARMADILHA DE R$ 79,00:
    # Preço R$ 85,00 com 10% de desconto -> cai para R$ 76,50 (< 79,00) -> ganha taxa fixa de R$ 6,00!
    payload_trap = {
        "sku_or_title": "Item R$ 85",
        "original_price": 85.0,
        "cogs": 50.0,
        "platform_fee_percent": 16.0,
        "seller_shipping": 0.0,
        "min_company_margin_percent": 15.0,
        "proposed_discount_percent": 10.0,
        "marketplace_cofunded_percent": 0.0
    }
    res_trap = client.post("/api/v1/promotions/simulate", json=payload_trap)
    assert res_trap.status_code == 200
    data_trap = res_trap.json()
    assert data_trap["has_fixed_fee_trap"] is True
    assert Decimal(data_trap["fixed_fee_applied"]) == Decimal("6.0")
    assert data_trap["verdict"] == "REJECTED"

