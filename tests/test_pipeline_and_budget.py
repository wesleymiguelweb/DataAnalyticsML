"""Testes automatizados completos para o Pipeline Bronze/Silver/Gold,
Gestão Orçamentária de Publicidade e Proteção contra Dupla Contagem.
"""

from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import pytest

from backend.app.analytics.engine import AnalyticsQueryEngine
from backend.app.budget.service import (
    BudgetExceededError,
    BudgetManagementService,
    SuballocationExceededError,
)
from backend.app.domain.models import (
    AdMetricsDaily,
    CoverageStatus,
    ValidationStatus,
)
from backend.app.pipeline.bronze import BronzeIngestionEngine
from backend.app.pipeline.gold import GoldTransformationEngine
from backend.app.pipeline.mapping import ColumnMapper, ValueNormalizer
from backend.app.pipeline.silver import SilverTransformationEngine

FIXTURE_PATH = Path(__file__).resolve().parents[1] / "fixtures" / "product_ads_report_reference.csv"


def test_bronze_ingestion_reference_fixture() -> None:
    """Valida ingestão Bronze imutável do CSV com hash SHA-256 e contagem."""
    bronze = BronzeIngestionEngine.read_csv(FIXTURE_PATH)
    assert bronze.total_records == 8  # 7 diárias + 1 controle
    assert len(bronze.file_hash) == 64
    assert "cliques" in bronze.headers
    assert "impressoes" in bronze.headers
    assert "custo_fonte" in bronze.headers


def test_silver_pipeline_mathematical_validation_and_reconciliation() -> None:
    """Valida camada Silver: conversão Decimal estrita, reconciliação 100% exata dos 7 dias."""
    bronze = BronzeIngestionEngine.read_csv(FIXTURE_PATH)
    silver_engine = SilverTransformationEngine()
    silver_rows, report = silver_engine.process_product_ads(bronze)

    assert report.total_rows == 8
    assert report.valid_rows_count == 8
    assert report.control_rows_count == 1
    assert report.reconciliation_passed is True

    # Reconciliação dos totais com a linha de controle
    details = report.reconciliation_details
    assert details["diff_clicks"] == 0
    assert details["diff_impressions"] == 0
    assert details["diff_spend"] == Decimal("0.00")
    assert details["diff_revenue"] == Decimal("0.00")
    assert details["diff_orders"] == 0

    assert details["sum_clicks"] == 380
    assert details["sum_impressions"] == 216271
    assert details["sum_spend"] == Decimal("67.25")
    assert details["sum_revenue"] == Decimal("934.01")
    assert details["sum_orders"] == 32


def test_gold_pipeline_does_not_invent_missing_ids() -> None:
    """Garante que a camada Gold não inventa IDs de campanha/anúncio quando ausentes."""
    bronze = BronzeIngestionEngine.read_csv(FIXTURE_PATH)
    silver_engine = SilverTransformationEngine()
    silver_rows, _ = silver_engine.process_product_ads(bronze)

    gold = GoldTransformationEngine.build_ads_marts(
        workspace_id="ws_123",
        profile_id="prof_mlb",
        data_source_id="ds_csv",
        silver_rows=silver_rows,
        import_batch_id="batch_001",
    )

    # Identificou grão de perfil agregado e cobertura parcial porque não há IDs de anúncio
    assert gold.grain_identified == "aggregate_profile"
    assert gold.coverage_status == CoverageStatus.PARTIAL_ACTUAL
    assert len(gold.fact_ads_daily) == 7
    assert len(gold.fact_ads_period) == 1

    # Nenhuma linha diária inventou campaign_id ou ad_id
    for fact in gold.fact_ads_daily:
        assert fact.campaign_id is None
        assert fact.ad_id is None
        assert fact.spend > Decimal("0")


def test_campaign_with_three_ads_budget_and_financial_distribution() -> None:
    """Cria uma campanha de teste com três anúncios, distribui verba e demonstra:

    Alocação, subalocação, gasto, saldo, receita e resíduo não subalocado.
    """
    svc = BudgetManagementService()

    # 1. Cria Envelope (BudgetPool)
    pool = svc.create_pool(
        workspace_id="ws_01",
        profile_id="prof_01",
        name="Envelope Q2 2026",
        total_amount=Decimal("10000.00"),
        period_start=date(2026, 4, 1),
        period_end=date(2026, 6, 30),
    )
    assert pool.total_amount == Decimal("10000.00")

    # 2. Cria Plano de Distribuição (BudgetPlan)
    plan = svc.create_plan(
        budget_pool_id=pool.id,
        version=1,
        period_start=date(2026, 4, 1),
        period_end=date(2026, 4, 30),
        total_allocated=Decimal("8000.00"),
    )

    # 3. Aloca R$ 5.000,00 para Campanha A e R$ 3.000,00 para Campanha B
    camp_a_alloc = svc.allocate_to_campaign(
        budget_plan_id=plan.id,
        campaign_id="CAMP_A",
        amount=Decimal("5000.00"),
    )
    camp_b_alloc = svc.allocate_to_campaign(
        budget_plan_id=plan.id,
        campaign_id="CAMP_B",
        amount=Decimal("3000.00"),
    )

    # 4. Na Campanha A, distribui verba entre 3 anúncios:
    # Anúncio 1: R$ 2.000
    # Anúncio 2: R$ 1.500
    # Anúncio 3: R$ 1.000
    # Subalocação total = R$ 4.500. Não subalocado = R$ 500.
    ad1_alloc = svc.suballocate_to_ad(camp_a_alloc.id, "MLB101", Decimal("2000.00"))
    ad2_alloc = svc.suballocate_to_ad(camp_a_alloc.id, "MLB102", Decimal("1500.00"))
    ad3_alloc = svc.suballocate_to_ad(camp_a_alloc.id, "MLB103", Decimal("1000.00"))

    # 5. Registrar gasto efetivo real da campanha e anúncios
    # Gasto efetivo apurado na Campanha A: R$ 4.000,00
    # (Anúncio 1: R$ 1.800, Anúncio 2: R$ 1.200, Anúncio 3: R$ 900 -> soma anúncios = R$ 3.900)
    # Resíduo de gasto na campanha não atribuído a anúncios = R$ 100,00.
    summary_a = svc.get_campaign_financial_summary(
        campaign_allocation_id=camp_a_alloc.id,
        campaign_name="Campanha Principal de Páscoa",
        effective_spend=Decimal("4000.00"),
    )

    assert summary_a.allocated_amount == Decimal("5000.00")
    assert summary_a.suballocated_amount == Decimal("4500.00")
    assert summary_a.unsuballocated_amount == Decimal("500.00")
    assert summary_a.effective_spend == Decimal("4000.00")
    assert summary_a.remaining_balance == Decimal("1000.00")  # 5000 - 4000
    assert summary_a.percent_consumed == Decimal("80.00")     # 4000 / 5000 * 100

    # 6. Verifica Ledger e auditoria
    ledger = svc.get_ledger()
    assert len(ledger) >= 6  # funding, 2 campaign allocs, 3 ad suballocs
    assert any(e.campaign_id == "CAMP_A" for e in ledger)
    assert any(e.listing_id == "MLB101" for e in ledger)


def test_budget_invariants_and_error_handling() -> None:
    """Garante rejeição de alocação além do envelope e subalocação além da campanha."""
    svc = BudgetManagementService()
    pool = svc.create_pool("ws", "prof", "Pool Teste", Decimal("1000.00"))
    plan = svc.create_plan(pool.id, 1, date(2026, 4, 1), date(2026, 4, 30), Decimal("1000.00"))

    # Alocação maior que o plano aprovado deve falhar
    with pytest.raises(BudgetExceededError):
        svc.allocate_to_campaign(plan.id, "CAMP_OVER", Decimal("1500.00"))

    camp_alloc = svc.allocate_to_campaign(plan.id, "CAMP_OK", Decimal("600.00"))

    # Subalocação maior que a verba da campanha deve falhar
    with pytest.raises(SuballocationExceededError):
        svc.suballocate_to_ad(camp_alloc.id, "AD_OVER", Decimal("700.00"))


def test_campaign_to_campaign_atomic_transfer() -> None:
    """Testa transferência atômica de verba entre duas campanhas."""
    svc = BudgetManagementService()
    pool = svc.create_pool("ws", "prof", "Pool", Decimal("5000.00"))
    plan = svc.create_plan(pool.id, 1, date(2026, 4, 1), date(2026, 4, 30), Decimal("4000.00"))

    c1 = svc.allocate_to_campaign(plan.id, "CAMP_1", Decimal("2500.00"))
    c2 = svc.allocate_to_campaign(plan.id, "CAMP_2", Decimal("1500.00"))

    # Transfere R$ 500 de CAMP_1 para CAMP_2
    svc.transfer_between_campaigns(plan.id, "CAMP_1", "CAMP_2", Decimal("500.00"))

    s1 = svc.get_campaign_financial_summary(c1.id, "Camp 1", Decimal("0"))
    s2 = svc.get_campaign_financial_summary(c2.id, "Camp 2", Decimal("0"))

    assert s1.allocated_amount == Decimal("2000.00")
    assert s2.allocated_amount == Decimal("2000.00")


def test_semantic_query_and_double_counting_protection() -> None:
    """Testa proteção contra dupla contagem entre campanha e anúncios."""
    today = date(2026, 4, 1)

    # Fato no nível da Campanha: Gasto = R$ 4.000,00, Receita = R$ 32.000,00
    camp_fact = AdMetricsDaily(
        id="fact_camp_1",
        workspace_id="ws_01",
        profile_id="prof_01",
        data_source_id="ds_01",
        metric_grain="campaign",
        entity_id="CAMP_A",
        date=today,
        impressions=100000,
        clicks=2000,
        spend=Decimal("4000.00"),
        total_attributed_units=150,
        total_attributed_revenue=Decimal("32000.00"),
        campaign_id="CAMP_A",
    )

    # Três Fatos no nível de Anúncio
    ad1_fact = AdMetricsDaily(
        id="fact_ad_1",
        workspace_id="ws_01",
        profile_id="prof_01",
        data_source_id="ds_01",
        metric_grain="ad",
        entity_id="MLB101",
        date=today,
        impressions=50000,
        clicks=1000,
        spend=Decimal("1800.00"),
        total_attributed_units=70,
        total_attributed_revenue=Decimal("15000.00"),
        campaign_id="CAMP_A",
        ad_id="MLB101",
    )
    ad2_fact = AdMetricsDaily(
        id="fact_ad_2",
        workspace_id="ws_01",
        profile_id="prof_01",
        data_source_id="ds_01",
        metric_grain="ad",
        entity_id="MLB102",
        date=today,
        impressions=30000,
        clicks=600,
        spend=Decimal("1200.00"),
        total_attributed_units=45,
        total_attributed_revenue=Decimal("9000.00"),
        campaign_id="CAMP_A",
        ad_id="MLB102",
    )
    ad3_fact = AdMetricsDaily(
        id="fact_ad_3",
        workspace_id="ws_01",
        profile_id="prof_01",
        data_source_id="ds_01",
        metric_grain="ad",
        entity_id="MLB103",
        date=today,
        impressions=20000,
        clicks=400,
        spend=Decimal("900.00"),
        total_attributed_units=30,
        total_attributed_revenue=Decimal("6000.00"),
        campaign_id="CAMP_A",
        ad_id="MLB103",
    )

    all_facts = [camp_fact, ad1_fact, ad2_fact, ad3_fact]
    engine = AnalyticsQueryEngine(daily_facts=all_facts)

    # 1. Consulta nível campanha: DEVE retornar apenas o fato de campanha (gasto = R$ 4.000)
    # NUNCA somar campanha (4.000) com os anúncios (3.900 = 7.900)
    camp_results = engine.query_ads_performance(
        profile_id="prof_01",
        campaign_id="CAMP_A",
        grain_filter="campaign",
    )
    assert len(camp_results) == 1
    assert camp_results[0].spend == Decimal("4000.00")
    assert camp_results[0].total_attributed_revenue == Decimal("32000.00")
    # ACOS da campanha: 4000 / 32000 = 12.5%
    assert camp_results[0].acos_percent == Decimal("12.5")
    # ROAS da campanha: 32000 / 4000 = 8.0x
    assert camp_results[0].roas_multiple == Decimal("8.0")

    # 2. Consulta nível anúncios: DEVE retornar os 3 anúncios individualmente
    ad_results = engine.query_ads_performance(
        profile_id="prof_01",
        campaign_id="CAMP_A",
        grain_filter="ad",
    )
    assert len(ad_results) == 3
    ad_spend_map = {r.entity_id: r.spend for r in ad_results}
    assert ad_spend_map["MLB101"] == Decimal("1800.00")
    assert ad_spend_map["MLB102"] == Decimal("1200.00")
    assert ad_spend_map["MLB103"] == Decimal("900.00")

    # 3. Reconciliação e Resíduo Não Alocado
    reconciliation = engine.reconcile_campaign_with_ads("CAMP_A")
    assert reconciliation["campaign_native_spend"] == Decimal("4000.00")
    assert reconciliation["ads_sum_spend"] == Decimal("3900.00")
    assert reconciliation["unallocated_spend"] == Decimal("100.00")
    assert reconciliation["unallocated_revenue"] == Decimal("2000.00")  # 32.000 - 30.000
    assert reconciliation["double_counting_prevented"] is True
