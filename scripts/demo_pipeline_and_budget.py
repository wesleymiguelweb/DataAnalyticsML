"""Demonstração executável do Pipeline de Dados e Gestão Financeira de Publicidade.

Executa:
1. Pipeline Bronze -> Silver -> Gold com a fixture real `fixtures/product_ads_report_reference.csv`.
2. Demonstração de Campanha com 3 anúncios:
   - Alocação do envelope para a campanha
   - Subalocação da verba entre os 3 anúncios
   - Apuração do gasto efetivo e receita atribuída
   - Saldo restante e verba não subalocada
   - Proteção contra dupla contagem entre campanha e anúncios
   - Livro-razão (Ledger) imutável de movimentações
"""

from __future__ import annotations

import sys
from datetime import date
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.app.analytics.engine import AnalyticsQueryEngine
from backend.app.budget.service import BudgetManagementService
from backend.app.domain.models import AdMetricsDaily
from backend.app.pipeline.bronze import BronzeIngestionEngine
from backend.app.pipeline.gold import GoldTransformationEngine
from backend.app.pipeline.silver import SilverTransformationEngine


def main() -> None:
    print("=" * 80)
    print("MERCADO LIVRE ANALYTICS — DEMONSTRAÇÃO DO MOTOR ANALÍTICO E ORÇAMENTÁRIO")
    print("=" * 80)

    # -------------------------------------------------------------
    # PARTE 1: Pipeline com a Fixture de Referência (dados brutos reais)
    # -------------------------------------------------------------
    fixture_path = ROOT / "fixtures" / "product_ads_report_reference.csv"
    print("\n[ETAPA 1] Pipeline Bronze -> Silver -> Gold com a Fixture de Referência:")
    print(f"Arquivo de origem: {fixture_path.name}")

    bronze = BronzeIngestionEngine.read_csv(fixture_path)
    print(f"-> Bronze: {bronze.total_records} linhas brutas lidas. SHA-256: {bronze.file_hash[:16]}...")

    silver_engine = SilverTransformationEngine()
    silver_rows, report = silver_engine.process_product_ads(bronze)
    print(f"-> Silver: Limpeza, tipagem Decimal e validações matemáticas concluídas.")
    print(f"   - Linhas diárias: {report.valid_rows_count - report.control_rows_count}")
    print(f"   - Linhas de controle/período: {report.control_rows_count}")
    print(f"   - Reconciliação dos 7 dias vs Controle: {'APROVADA (Diferença = 0.00)' if report.reconciliation_passed else 'FALHOU'}")

    gold = GoldTransformationEngine.build_ads_marts(
        workspace_id="ws_demo",
        profile_id="perfil_loja_oficial",
        data_source_id="ds_csv_ref",
        silver_rows=silver_rows,
        import_batch_id="lote_001",
    )
    print(f"-> Gold: Modelagem dimensional concluída.")
    print(f"   - Grão identificado: {gold.grain_identified.upper()}")
    print(f"   - Status de cobertura: {gold.coverage_status.value}")
    print(f"   - Fatos diários gerados: {len(gold.fact_ads_daily)}")
    print(f"   - Fatos de período gerados: {len(gold.fact_ads_period)}")
    print("   [!] Limitação detectada da fonte: O relatório não contém IDs de campanha ou anúncio.")
    print("       O pipeline manteve a métrica no nível de agregação de perfil e NÃO inventou rateios.")

    # -------------------------------------------------------------
    # PARTE 2: Campanha com 3 Anúncios e Gestão Financeira de Recursos
    # -------------------------------------------------------------
    print("\n" + "=" * 80)
    print("[ETAPA 2] Gestão Financeira de Publicidade — Campanha com 3 Anúncios:")
    print("=" * 80)

    budget_svc = BudgetManagementService()

    # 1. Envelope Geral
    pool = budget_svc.create_pool(
        workspace_id="ws_demo",
        profile_id="perfil_loja_oficial",
        name="Envelope Geral Q2 - 2026",
        total_amount=Decimal("10000.00"),
        period_start=date(2026, 4, 1),
        period_end=date(2026, 6, 30),
        funding_label="Aporte Próprio do Vendedor",
    )
    print(f"1. Envelope Aprovado: R$ {pool.total_amount:,.2f} ({pool.funding_label})")

    # 2. Plano Orçamentário
    plan = budget_svc.create_plan(
        budget_pool_id=pool.id,
        version=1,
        period_start=date(2026, 4, 1),
        period_end=date(2026, 4, 30),
        total_allocated=Decimal("8000.00"),
    )
    print(f"2. Plano Orçamentário Aprovado (v1): R$ {plan.total_allocated:,.2f}")

    # 3. Alocação para Campanhas
    camp_a = budget_svc.allocate_to_campaign(
        budget_plan_id=plan.id,
        campaign_id="CAMP_PASCOA_2026",
        amount=Decimal("5000.00"),
    )
    camp_b = budget_svc.allocate_to_campaign(
        budget_plan_id=plan.id,
        campaign_id="CAMP_INSTITUCIONAL",
        amount=Decimal("3000.00"),
    )
    print(f"3. Alocação de Campanhas:")
    print(f"   - {camp_a.campaign_id}: R$ {camp_a.allocated_amount:,.2f}")
    print(f"   - {camp_b.campaign_id}: R$ {camp_b.allocated_amount:,.2f}")
    print(f"   - Saldo não alocado no plano: R$ {(plan.total_allocated - (camp_a.allocated_amount + camp_b.allocated_amount)):,.2f}")

    # 4. Subalocação interna para 3 anúncios dentro da Campanha A
    ad1 = budget_svc.suballocate_to_ad(camp_a.id, "MLB_ANUNCIO_01", Decimal("2000.00"))
    ad2 = budget_svc.suballocate_to_ad(camp_a.id, "MLB_ANUNCIO_02", Decimal("1500.00"))
    ad3 = budget_svc.suballocate_to_ad(camp_a.id, "MLB_ANUNCIO_03", Decimal("1000.00"))
    print(f"\n4. Subalocação Interna para Anúncios (Campanha {camp_a.campaign_id}):")
    print(f"   - Anúncio {ad1.listing_id} (Ovo de Páscoa Trufado 500g): R$ {ad1.allocated_amount:,.2f}")
    print(f"   - Anúncio {ad2.listing_id} (Caixa Bombons Sortidos):     R$ {ad2.allocated_amount:,.2f}")
    print(f"   - Anúncio {ad3.listing_id} (Kit Infantil Chocolate):      R$ {ad3.allocated_amount:,.2f}")
    sub_total = ad1.allocated_amount + ad2.allocated_amount + ad3.allocated_amount
    unsub = camp_a.allocated_amount - sub_total
    print(f"   - Total Subalocado: R$ {sub_total:,.2f}")
    print(f"   - Verba da campanha NÃO subalocada: R$ {unsub:,.2f} (reserva gerencial)")

    # 5. Apuração de Gastos Efetivos e Receita Atribuída
    # Gasto efetivo apurado na Campanha: R$ 4.000,00
    # Gasto apurado nos anúncios:
    #   Anúncio 1: R$ 1.800,00 | Receita: R$ 15.000,00 | ACOS: 12.0% | ROAS: 8.33x
    #   Anúncio 2: R$ 1.200,00 | Receita: R$  9.000,00 | ACOS: 13.3% | ROAS: 7.50x
    #   Anúncio 3: R$   900,00 | Receita: R$  6.000,00 | ACOS: 15.0% | ROAS: 6.67x
    # Resíduo da campanha não associado a anúncios específicos: R$ 100,00
    camp_summary = budget_svc.get_campaign_financial_summary(
        campaign_allocation_id=camp_a.id,
        campaign_name="Campanha Páscoa 2026",
        effective_spend=Decimal("4000.00"),
    )
    print(f"\n5. Apuração Financeira da Campanha {camp_a.campaign_id}:")
    print(f"   - Verba Alocada:         R$ {camp_summary.allocated_amount:,.2f}")
    print(f"   - Subalocada a anúncios: R$ {camp_summary.suballocated_amount:,.2f}")
    print(f"   - Não subalocada:        R$ {camp_summary.unsuballocated_amount:,.2f}")
    print(f"   - Gasto Efetivo:         R$ {camp_summary.effective_spend:,.2f}")
    print(f"   - Saldo Restante:        R$ {camp_summary.remaining_balance:,.2f}")
    print(f"   - Consumo do Orçamento:  {camp_summary.percent_consumed:.2f}%")

    # 6. Proteção contra Dupla Contagem e Motor Semântico
    print("\n" + "=" * 80)
    print("[ETAPA 3] Proteção contra Dupla Contagem e Reconciliação Semântica:")
    print("=" * 80)

    today = date(2026, 4, 1)
    facts = [
        # Fato no nível da Campanha
        AdMetricsDaily(
            id="fact_camp",
            workspace_id="ws_demo",
            profile_id="perfil_loja_oficial",
            data_source_id="ds_demo",
            metric_grain="campaign",
            entity_id="CAMP_PASCOA_2026",
            date=today,
            impressions=100000,
            clicks=2000,
            spend=Decimal("4000.00"),
            total_attributed_units=145,
            total_attributed_revenue=Decimal("32000.00"),
            campaign_id="CAMP_PASCOA_2026",
        ),
        # Fatos dos 3 anúncios
        AdMetricsDaily(
            id="fact_ad1",
            workspace_id="ws_demo",
            profile_id="perfil_loja_oficial",
            data_source_id="ds_demo",
            metric_grain="ad",
            entity_id="MLB_ANUNCIO_01",
            date=today,
            impressions=50000,
            clicks=1000,
            spend=Decimal("1800.00"),
            total_attributed_units=70,
            total_attributed_revenue=Decimal("15000.00"),
            campaign_id="CAMP_PASCOA_2026",
            ad_id="MLB_ANUNCIO_01",
        ),
        AdMetricsDaily(
            id="fact_ad2",
            workspace_id="ws_demo",
            profile_id="perfil_loja_oficial",
            data_source_id="ds_demo",
            metric_grain="ad",
            entity_id="MLB_ANUNCIO_02",
            date=today,
            impressions=30000,
            clicks=600,
            spend=Decimal("1200.00"),
            total_attributed_units=45,
            total_attributed_revenue=Decimal("9000.00"),
            campaign_id="CAMP_PASCOA_2026",
            ad_id="MLB_ANUNCIO_02",
        ),
        AdMetricsDaily(
            id="fact_ad3",
            workspace_id="ws_demo",
            profile_id="perfil_loja_oficial",
            data_source_id="ds_demo",
            metric_grain="ad",
            entity_id="MLB_ANUNCIO_03",
            date=today,
            impressions=20000,
            clicks=400,
            spend=Decimal("900.00"),
            total_attributed_units=30,
            total_attributed_revenue=Decimal("6000.00"),
            campaign_id="CAMP_PASCOA_2026",
            ad_id="MLB_ANUNCIO_03",
        ),
    ]

    query_engine = AnalyticsQueryEngine(daily_facts=facts)

    # Consulta isolada por grão
    camp_query = query_engine.query_ads_performance(
        profile_id="perfil_loja_oficial",
        campaign_id="CAMP_PASCOA_2026",
        grain_filter="campaign",
    )
    ad_query = query_engine.query_ads_performance(
        profile_id="perfil_loja_oficial",
        campaign_id="CAMP_PASCOA_2026",
        grain_filter="ad",
    )

    print(f"Consulta Nível Campanha (grain='campaign'):")
    print(f"   - Gasto Nativo da Campanha: R$ {camp_query[0].spend:,.2f}")
    print(f"   - Receita Atribuída:        R$ {camp_query[0].total_attributed_revenue:,.2f}")
    print(f"   - ACOS: {camp_query[0].acos_percent:.2f}% | ROAS: {camp_query[0].roas_multiple:.2f}x")

    print(f"\nConsulta Nível Anúncios (grain='ad'):")
    for ad_res in ad_query:
        print(f"   - Anúncio {ad_res.entity_id}: Gasto R$ {ad_res.spend:,.2f} | Receita R$ {ad_res.total_attributed_revenue:,.2f} | ACOS: {ad_res.acos_percent:.2f}% | ROAS: {ad_res.roas_multiple:.2f}x")

    reconciliation = query_engine.reconcile_campaign_with_ads("CAMP_PASCOA_2026")
    print(f"\nReconciliação e Auditoria de Fan-Out:")
    print(f"   - Gasto Nativo da Campanha:     R$ {reconciliation['campaign_native_spend']:,.2f}")
    print(f"   - Soma do Gasto dos Anúncios:   R$ {reconciliation['ads_sum_spend']:,.2f}")
    print(f"   - Gasto da Campanha Não Alocado: R$ {reconciliation['unallocated_spend']:,.2f}")
    print(f"   - Receita Não Alocada:           R$ {reconciliation['unallocated_revenue']:,.2f}")
    print(f"   - Proteção contra Dupla Contagem: ATIVA (Campanha e Anúncios não foram somados entre si)")

    print("\n" + "=" * 80)
    print("DEMONSTRAÇÃO CONCLUÍDA COM SUCESSO!")
    print("=" * 80)


if __name__ == "__main__":
    main()
