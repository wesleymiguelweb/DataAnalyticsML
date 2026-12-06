"""Motor de consultas analíticas semânticas com proteção contra dupla contagem.

Garante:
1. Agregações estritas via soma de componentes antes de divisão (CTR, CPC, ACOS, ROAS).
2. Proteção contra dupla contagem: nunca soma métricas de nível campanha com fatos de anúncio.
3. Tratamento explícito de resíduos não alocados.
4. Relatórios de cobertura e proveniência (linhagem).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from backend.app.analytics.metric_math import calculate_ads_metrics
from backend.app.domain.models import (
    AdMetricsDaily,
    AdMetricsPeriod,
    AttributionRule,
    CoverageStatus,
)


class AttributionScopeError(ValueError):
    """Consulta mistura janelas, regras de atribuição ou moedas incompatíveis."""


@dataclass(frozen=True, slots=True)
class AdsAnalyticsAggregate:
    grain: str
    entity_id: str
    entity_name: str
    period_start: date | None
    period_end: date | None
    days_count: int
    impressions: int
    clicks: int
    spend: Decimal
    total_attributed_revenue: Decimal
    total_attributed_orders: int | None
    ctr_percent: Decimal | None
    cpc_amount: Decimal | None
    acos_percent: Decimal | None
    roas_multiple: Decimal | None
    gross_media_roi_percent: Decimal | None
    coverage_status: CoverageStatus
    unallocated_spend: Decimal = Decimal("0")
    unallocated_revenue: Decimal = Decimal("0")
    attribution_window_days: int | None = None
    attribution_rule: AttributionRule | None = None
    halo_attributed_revenue: Decimal | None = None
    impressions_earned_share_percent: Decimal | None = None
    impressions_lost_to_budget_share_percent: Decimal | None = None
    impressions_lost_to_rank_share_percent: Decimal | None = None


class AnalyticsQueryEngine:
    """Executa consultas analíticas semânticas sobre fatos Gold."""

    def __init__(
        self,
        daily_facts: list[AdMetricsDaily] | None = None,
        period_facts: list[AdMetricsPeriod] | None = None,
    ) -> None:
        self.daily_facts = daily_facts or []
        self.period_facts = period_facts or []

    def query_ads_performance(
        self,
        *,
        profile_id: str,
        start_date: date | None = None,
        end_date: date | None = None,
        campaign_id: str | None = None,
        ad_id: str | None = None,
        grain_filter: str | None = None,
    ) -> list[AdsAnalyticsAggregate]:
        """Consulta fatos diários respeitando o grão solicitado sem misturar níveis."""
        filtered = [f for f in self.daily_facts if f.profile_id == profile_id]

        if start_date:
            filtered = [f for f in filtered if f.date >= start_date]
        if end_date:
            filtered = [f for f in filtered if f.date <= end_date]
        if campaign_id:
            filtered = [f for f in filtered if f.campaign_id == campaign_id]
        if ad_id:
            filtered = [f for f in filtered if f.ad_id == ad_id]
        if grain_filter:
            filtered = [f for f in filtered if f.metric_grain == grain_filter]

        if not filtered:
            return []

        self._assert_compatible_scope(filtered)

        # Agrupar por entidade e grão
        grouped: dict[tuple[str, str], list[AdMetricsDaily]] = {}
        for f in filtered:
            key = (f.metric_grain, f.entity_id)
            grouped.setdefault(key, []).append(f)

        results: list[AdsAnalyticsAggregate] = []
        for (grain, entity_id), records in grouped.items():
            dates = [r.date for r in records]
            p_start = min(dates) if dates else None
            p_end = max(dates) if dates else None

            tot_impressions = sum(r.impressions for r in records)
            tot_clicks = sum(r.clicks for r in records)
            tot_spend = sum(r.spend for r in records)
            tot_revenue = sum(r.total_attributed_revenue for r in records)
            if any(r.total_attributed_units is None for r in records):
                # Sem unidades em todas as linhas, o agregado é indisponível.
                tot_orders = None
            else:
                tot_orders = sum(
                    r.total_attributed_units
                    for r in records
                    if r.total_attributed_units is not None
                )

            metrics = calculate_ads_metrics(
                spend_amount=tot_spend,
                attributed_revenue_amount=tot_revenue,
                total_net_sales_amount=None,
                clicks=tot_clicks,
                impressions=tot_impressions,
                attributed_orders=tot_orders,
            )

            # Halo nunca é somado à receita atribuída e só existe quando todas
            # as linhas o reportam. Participações de impressões não são aditivas:
            # exigem os denominadores nativos, por isso só são expostas quando o
            # agregado tem uma única linha.
            halo_revenue: Decimal | None
            if any(r.halo_attributed_revenue is None for r in records):
                halo_revenue = None
            else:
                halo_revenue = sum(
                    (r.halo_attributed_revenue for r in records if r.halo_attributed_revenue is not None),
                    Decimal("0"),
                )

            single_record = records[0] if len(records) == 1 else None

            results.append(
                AdsAnalyticsAggregate(
                    grain=grain,
                    entity_id=entity_id,
                    entity_name=f"{grain}:{entity_id}",
                    period_start=p_start,
                    period_end=p_end,
                    days_count=len(records),
                    impressions=tot_impressions,
                    clicks=tot_clicks,
                    spend=tot_spend,
                    total_attributed_revenue=tot_revenue,
                    total_attributed_orders=tot_orders,
                    ctr_percent=metrics.ctr_percent,
                    cpc_amount=metrics.cpc_amount,
                    acos_percent=metrics.acos_percent,
                    roas_multiple=metrics.roas_multiple,
                    gross_media_roi_percent=metrics.gross_media_roi_percent,
                    coverage_status=CoverageStatus.COMPLETE_ACTUAL if grain == "ad" else CoverageStatus.PARTIAL_ACTUAL,
                    attribution_window_days=records[0].attribution_window_days,
                    attribution_rule=records[0].attribution_rule,
                    halo_attributed_revenue=halo_revenue,
                    impressions_earned_share_percent=(
                        single_record.impressions_earned_share_percent if single_record else None
                    ),
                    impressions_lost_to_budget_share_percent=(
                        single_record.impressions_lost_to_budget_share_percent if single_record else None
                    ),
                    impressions_lost_to_rank_share_percent=(
                        single_record.impressions_lost_to_rank_share_percent if single_record else None
                    ),
                )
            )

        return results

    @staticmethod
    def _assert_compatible_scope(records: list[AdMetricsDaily]) -> None:
        currencies = {record.currency for record in records}
        if len(currencies) > 1:
            raise AttributionScopeError(
                "Consulta mistura moedas distintas: " + ", ".join(sorted(currencies)) + "."
            )

        windows = {record.attribution_window_days for record in records}
        if len(windows) > 1:
            raise AttributionScopeError(
                "Consulta mistura janelas de atribuição distintas: "
                + ", ".join(sorted("não informada" if w is None else str(w) for w in windows))
                + "."
            )

        rules = {record.attribution_rule for record in records}
        if len(rules) > 1:
            raise AttributionScopeError(
                "Consulta mistura regras de atribuição distintas: "
                + ", ".join(sorted(r.value if r else "não informada" for r in rules))
                + "."
            )

    def reconcile_campaign_with_ads(
        self,
        campaign_id: str,
    ) -> dict[str, Any]:
        """Compara o fato nativo de campanha com os fatos dos anúncios filhos.
        
        Protege contra dupla contagem e isola resíduo não alocado.
        """
        camp_facts = [f for f in self.daily_facts if f.campaign_id == campaign_id and f.metric_grain == "campaign"]
        ad_facts = [f for f in self.daily_facts if f.campaign_id == campaign_id and f.metric_grain == "ad"]

        camp_spend = sum(f.spend for f in camp_facts)
        camp_revenue = sum(f.total_attributed_revenue for f in camp_facts)

        ad_spend = sum(f.spend for f in ad_facts)
        ad_revenue = sum(f.total_attributed_revenue for f in ad_facts)

        unallocated_spend = camp_spend - ad_spend
        unallocated_revenue = camp_revenue - ad_revenue

        return {
            "campaign_id": campaign_id,
            "campaign_native_spend": camp_spend,
            "campaign_native_revenue": camp_revenue,
            "ads_sum_spend": ad_spend,
            "ads_sum_revenue": ad_revenue,
            "unallocated_spend": unallocated_spend,
            "unallocated_revenue": unallocated_revenue,
            "is_fully_reconciled": (unallocated_spend == Decimal("0") and unallocated_revenue == Decimal("0")),
            "double_counting_prevented": True,
        }
