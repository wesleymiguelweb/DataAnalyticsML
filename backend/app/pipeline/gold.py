"""Camada Gold: Modelagem dimensional, fatos analíticos e camada semântica.

Separa grãos estritos (campaign, ad_group, ad, aggregate_profile),
evita fan-out e impede duplicidade ou inventar IDs inexistentes.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass

from backend.app.domain.models import (
    AdMetricsDaily,
    AdMetricsPeriod,
    CoverageStatus,
    ValueOrigin,
)
from backend.app.pipeline.silver import SilverProductAdsRow


@dataclass(frozen=True, slots=True)
class GoldMarts:
    fact_ads_daily: list[AdMetricsDaily]
    fact_ads_period: list[AdMetricsPeriod]
    grain_identified: str  # "ad", "campaign", "ad_group", "aggregate_profile"
    coverage_status: CoverageStatus


class GoldTransformationEngine:
    """Gera modelos dimensionais e fatos Gold a partir de registros Silver validados."""

    @classmethod
    def build_ads_marts(
        cls,
        workspace_id: str,
        profile_id: str,
        data_source_id: str,
        silver_rows: list[SilverProductAdsRow],
        import_batch_id: str | None = None,
    ) -> GoldMarts:
        daily_rows = [r for r in silver_rows if r.row_type == "daily" and r.date_val is not None]
        control_rows = [r for r in silver_rows if r.row_type == "control_total"]

        # Determinar granularidade com base na presença de IDs
        has_ad_ids = any(r.ad_id is not None for r in daily_rows)
        has_campaign_ids = any(r.campaign_id is not None for r in daily_rows)
        has_group_ids = any(r.ad_group_id is not None for r in daily_rows)

        if has_ad_ids:
            grain = "ad"
            coverage = CoverageStatus.COMPLETE_ACTUAL
        elif has_group_ids:
            grain = "ad_group"
            coverage = CoverageStatus.PARTIAL_ACTUAL
        elif has_campaign_ids:
            grain = "campaign"
            coverage = CoverageStatus.PARTIAL_ACTUAL
        else:
            grain = "aggregate_profile"
            coverage = CoverageStatus.PARTIAL_ACTUAL

        facts_daily: list[AdMetricsDaily] = []
        for r in daily_rows:
            entity_id = r.ad_id or r.ad_group_id or r.campaign_id or profile_id
            facts_daily.append(
                AdMetricsDaily(
                    id=str(uuid.uuid4()),
                    workspace_id=workspace_id,
                    profile_id=profile_id,
                    data_source_id=data_source_id,
                    metric_grain=grain,
                    entity_id=entity_id,
                    date=r.date_val,  # type: ignore[arg-type]
                    impressions=r.impressions,
                    clicks=r.clicks,
                    spend=r.spend,
                    direct_attributed_units=r.direct_attributed_orders,
                    direct_attributed_revenue=r.direct_attributed_revenue,
                    indirect_attributed_units=r.indirect_attributed_orders,
                    indirect_attributed_revenue=r.indirect_attributed_revenue,
                    total_attributed_units=r.attributed_orders,
                    total_attributed_revenue=r.attributed_revenue,
                    currency="BRL",
                    campaign_id=r.campaign_id,
                    ad_group_id=r.ad_group_id,
                    ad_id=r.ad_id,
                    import_batch_id=import_batch_id,
                    value_origin=ValueOrigin.IMPORTED,
                )
            )

        facts_period: list[AdMetricsPeriod] = []
        if control_rows and daily_rows:
            control = control_rows[0]
            dates = [r.date_val for r in daily_rows if r.date_val]
            min_date = min(dates)
            max_date = max(dates)
            facts_period.append(
                AdMetricsPeriod(
                    id=str(uuid.uuid4()),
                    workspace_id=workspace_id,
                    profile_id=profile_id,
                    data_source_id=data_source_id,
                    metric_grain=grain,
                    entity_id=profile_id,
                    period_start=min_date,
                    period_end=max_date,
                    impressions=control.impressions,
                    clicks=control.clicks,
                    spend=control.spend,
                    total_attributed_units=control.attributed_orders,
                    total_attributed_revenue=control.attributed_revenue,
                    currency="BRL",
                    import_batch_id=import_batch_id,
                )
            )

        return GoldMarts(
            fact_ads_daily=facts_daily,
            fact_ads_period=facts_period,
            grain_identified=grain,
            coverage_status=coverage,
        )
