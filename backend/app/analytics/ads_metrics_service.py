"""Armazenamento e consulta de fatos de Ads com atribuição declarada.

Este serviço é a porta de entrada dos fatos de publicidade (importados, manuais
ou de API) e garante que janela, regra de atribuição e moeda sejam explícitas
antes de qualquer agregação. O modo local pode persistir os fatos em SQLite.
"""

from __future__ import annotations

import uuid
from dataclasses import asdict, dataclass
from datetime import date
from decimal import Decimal

from backend.app.analytics.attribution import validate_metric_attribution
from backend.app.analytics.engine import AdsAnalyticsAggregate, AnalyticsQueryEngine
from backend.app.core.local_db import LocalStore
from backend.app.domain.models import (
    AdMetricsDaily,
    AttributionRule,
    CoverageStatus,
    ValueOrigin,
)


class AdsMetricDuplicateError(ValueError):
    """Já existe um fato para a mesma origem, grão, entidade, data e atribuição."""


@dataclass(frozen=True, slots=True)
class AdsRevenueSummary:
    profile_id: str
    campaign_id: str | None
    grain: str
    period_start: date | None
    period_end: date | None
    currency: str | None
    spend: Decimal | None
    attributed_revenue: Decimal | None
    roas_multiple: Decimal | None
    acos_percent: Decimal | None
    attribution_window_days: int | None
    attribution_rule: str | None
    coverage_status: CoverageStatus
    facts_count: int


class AdsMetricsService:
    def __init__(
        self,
        daily_facts: list[AdMetricsDaily] | None = None,
        *,
        store: LocalStore | None = None,
    ) -> None:
        self._daily_facts: list[AdMetricsDaily] = list(daily_facts or [])
        self._store = store

    def record_daily(self, fact: AdMetricsDaily) -> AdMetricsDaily:
        validate_metric_attribution(fact)
        if self._store is not None:
            if not self._store.insert_ads_metric(_fact_payload(fact)):
                raise AdsMetricDuplicateError(
                    "Fato de Ads duplicado para "
                    f"{fact.data_source_id}/{fact.metric_grain}/{fact.entity_id}/{fact.date.isoformat()}."
                )
            return fact
        for existing in self._daily_facts:
            if self._same_natural_key(existing, fact):
                raise AdsMetricDuplicateError(
                    "Fato de Ads duplicado para "
                    f"{fact.data_source_id}/{fact.metric_grain}/{fact.entity_id}/{fact.date.isoformat()}."
                )
        self._daily_facts.append(fact)
        return fact

    def build_daily(
        self,
        *,
        workspace_id: str,
        profile_id: str,
        data_source_id: str,
        metric_grain: str,
        entity_id: str,
        fact_date: date,
        impressions: int,
        clicks: int,
        spend: Decimal,
        total_attributed_revenue: Decimal,
        currency: str = "BRL",
        direct_attributed_units: int | None = None,
        direct_attributed_revenue: Decimal | None = None,
        indirect_attributed_units: int | None = None,
        indirect_attributed_revenue: Decimal | None = None,
        total_attributed_units: int | None = None,
        halo_attributed_units: int | None = None,
        halo_attributed_revenue: Decimal | None = None,
        attribution_window_days: int | None = None,
        attribution_rule: AttributionRule | None = None,
        impressions_earned_share_percent: Decimal | None = None,
        impressions_lost_to_budget_share_percent: Decimal | None = None,
        impressions_lost_to_rank_share_percent: Decimal | None = None,
        campaign_id: str | None = None,
        ad_group_id: str | None = None,
        ad_id: str | None = None,
        import_batch_id: str | None = None,
        source_metric_version: str | None = None,
        attributed_orders: int | None = None,
        direct_attributed_orders: int | None = None,
        indirect_attributed_orders: int | None = None,
        period_start: date | None = None,
        period_end: date | None = None,
        observation_grain: str = "day",
        campaign_name: str | None = None,
        listing_title: str | None = None,
        ad_status: str | None = None,
    ) -> AdMetricsDaily:
        fact = AdMetricsDaily(
            id=str(uuid.uuid4()),
            workspace_id=workspace_id,
            profile_id=profile_id,
            data_source_id=data_source_id,
            metric_grain=metric_grain,
            entity_id=entity_id,
            date=fact_date,
            impressions=impressions,
            clicks=clicks,
            spend=spend,
            total_attributed_revenue=total_attributed_revenue,
            currency=currency,
            direct_attributed_units=direct_attributed_units,
            direct_attributed_revenue=direct_attributed_revenue,
            indirect_attributed_units=indirect_attributed_units,
            indirect_attributed_revenue=indirect_attributed_revenue,
            total_attributed_units=total_attributed_units,
            halo_attributed_units=halo_attributed_units,
            halo_attributed_revenue=halo_attributed_revenue,
            attribution_window_days=attribution_window_days,
            attribution_rule=attribution_rule,
            impressions_earned_share_percent=impressions_earned_share_percent,
            impressions_lost_to_budget_share_percent=impressions_lost_to_budget_share_percent,
            impressions_lost_to_rank_share_percent=impressions_lost_to_rank_share_percent,
            campaign_id=campaign_id,
            ad_group_id=ad_group_id,
            ad_id=ad_id,
            import_batch_id=import_batch_id,
            source_metric_version=source_metric_version,
            attributed_orders=attributed_orders,
            direct_attributed_orders=direct_attributed_orders,
            indirect_attributed_orders=indirect_attributed_orders,
            period_start=period_start,
            period_end=period_end,
            observation_grain=observation_grain,
            campaign_name=campaign_name,
            listing_title=listing_title,
            ad_status=ad_status,
        )
        return self.record_daily(fact)

    def list_daily(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str | None = None,
        campaign_id: str | None = None,
        ad_group_id: str | None = None,
        ad_id: str | None = None,
        grain: str | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        attribution_window_days: int | None = None,
    ) -> list[AdMetricsDaily]:
        if self._store is not None:
            records = self._store.list_ads_metrics(
                workspace_id=workspace_id,
                profile_id=profile_id,
                campaign_id=campaign_id,
                ad_group_id=ad_group_id,
                ad_id=ad_id,
                grain=grain,
                start_date=start_date.isoformat() if start_date else None,
                end_date=end_date.isoformat() if end_date else None,
                attribution_window_days=attribution_window_days,
            )
            return [_fact_from_payload(record) for record in records]
        facts = list(self._daily_facts)
        if workspace_id is not None:
            facts = [f for f in facts if f.workspace_id == workspace_id]
        if profile_id is not None:
            facts = [f for f in facts if f.profile_id == profile_id]
        if campaign_id is not None:
            facts = [f for f in facts if f.campaign_id == campaign_id]
        if ad_group_id is not None:
            facts = [f for f in facts if f.ad_group_id == ad_group_id]
        if ad_id is not None:
            facts = [f for f in facts if f.ad_id == ad_id]
        if grain is not None:
            facts = [f for f in facts if f.metric_grain == grain]
        if start_date is not None:
            facts = [f for f in facts if f.date >= start_date]
        if end_date is not None:
            facts = [f for f in facts if f.date <= end_date]
        if attribution_window_days is not None:
            facts = [f for f in facts if f.attribution_window_days == attribution_window_days]
        return facts

    def query_aggregates(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str,
        campaign_id: str | None = None,
        ad_group_id: str | None = None,
        ad_id: str | None = None,
        grain: str | None = None,
        start_date: date | None = None,
        end_date: date | None = None,
        attribution_window_days: int | None = None,
    ) -> list[AdsAnalyticsAggregate]:
        facts = self.list_daily(
            workspace_id=workspace_id,
            profile_id=profile_id,
            campaign_id=campaign_id,
            ad_group_id=ad_group_id,
            ad_id=ad_id,
            grain=grain,
            start_date=start_date,
            end_date=end_date,
            attribution_window_days=attribution_window_days,
        )
        if not facts:
            return []
        engine = AnalyticsQueryEngine(daily_facts=facts)
        return engine.query_ads_performance(
            profile_id=profile_id,
            start_date=start_date,
            end_date=end_date,
            campaign_id=campaign_id,
            ad_id=ad_id,
            grain_filter=grain,
        )

    def revenue_summary(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str,
        campaign_id: str | None,
        grain: str,
        start_date: date | None = None,
        end_date: date | None = None,
        ad_group_id: str | None = None,
        ad_id: str | None = None,
    ) -> AdsRevenueSummary:
        """Totais nativos de um único grão, sem misturar níveis.

        Retorna ``unavailable`` quando não há fatos no grão solicitado. Nunca
        usa o total de campanha para preencher anúncios (ou vice-versa).
        """

        if ad_id is not None and grain != "ad":
            raise ValueError("Filtro ad_id exige grain='ad'.")
        if ad_group_id is not None and grain not in ("ad_group", "ad"):
            raise ValueError("Filtro ad_group_id exige grain='ad_group' ou 'ad'.")

        facts = self.list_daily(
            workspace_id=workspace_id,
            profile_id=profile_id,
            campaign_id=campaign_id,
            ad_group_id=ad_group_id,
            ad_id=ad_id,
            grain=grain,
            start_date=start_date,
            end_date=end_date,
        )
        if not facts:
            return AdsRevenueSummary(
                profile_id=profile_id,
                campaign_id=campaign_id,
                grain=grain,
                period_start=start_date,
                period_end=end_date,
                currency=None,
                spend=None,
                attributed_revenue=None,
                roas_multiple=None,
                acos_percent=None,
                attribution_window_days=None,
                attribution_rule=None,
                coverage_status=CoverageStatus.UNAVAILABLE,
                facts_count=0,
            )

        engine = AnalyticsQueryEngine(daily_facts=facts)
        aggregates = engine.query_ads_performance(
            profile_id=profile_id,
            campaign_id=campaign_id,
            grain_filter=grain,
            start_date=start_date,
            end_date=end_date,
        )
        if not aggregates:
            raise AssertionError("Fatos filtrados sem agregado correspondente.")

        spend = sum((aggregate.spend for aggregate in aggregates), Decimal("0"))
        revenue = sum((aggregate.total_attributed_revenue for aggregate in aggregates), Decimal("0"))
        roas = revenue / spend if spend != Decimal("0") else None
        acos = (spend / revenue * Decimal("100")) if revenue != Decimal("0") else None
        first = aggregates[0]
        starts = [a.period_start for a in aggregates if a.period_start is not None]
        ends = [a.period_end for a in aggregates if a.period_end is not None]

        return AdsRevenueSummary(
            profile_id=profile_id,
            campaign_id=campaign_id,
            grain=grain,
            period_start=min(starts) if starts else start_date,
            period_end=max(ends) if ends else end_date,
            currency=facts[0].currency,
            spend=spend,
            attributed_revenue=revenue,
            roas_multiple=roas,
            acos_percent=acos,
            attribution_window_days=first.attribution_window_days,
            attribution_rule=first.attribution_rule.value if first.attribution_rule else None,
            # A soma de fatos reportados não prova que todos os filhos foram
            # cobertos; a cobertura permanece parcial até reconciliação nativa.
            coverage_status=CoverageStatus.PARTIAL_ACTUAL,
            facts_count=len(facts),
        )

    @staticmethod
    def _same_natural_key(left: AdMetricsDaily, right: AdMetricsDaily) -> bool:
        return (
            left.workspace_id == right.workspace_id
            and left.profile_id == right.profile_id
            and left.data_source_id == right.data_source_id
            and left.metric_grain == right.metric_grain
            and left.entity_id == right.entity_id
            and left.date == right.date
            and left.attribution_window_days == right.attribution_window_days
            and left.attribution_rule == right.attribution_rule
            and left.period_start == right.period_start
            and left.period_end == right.period_end
            and left.observation_grain == right.observation_grain
        )


def _fact_payload(fact: AdMetricsDaily) -> dict[str, object]:
    payload = asdict(fact)
    payload["date"] = fact.date.isoformat()
    payload["period_start"] = (
        fact.period_start.isoformat() if fact.period_start is not None else None
    )
    payload["period_end"] = (
        fact.period_end.isoformat() if fact.period_end is not None else None
    )
    payload["value_origin"] = fact.value_origin.value
    payload["attribution_rule"] = (
        fact.attribution_rule.value if fact.attribution_rule is not None else None
    )
    return payload


def _fact_from_payload(payload: dict[str, object]) -> AdMetricsDaily:
    values = dict(payload)
    values["date"] = date.fromisoformat(str(values["date"]))
    for field_name in ("period_start", "period_end"):
        raw = values.get(field_name)
        values[field_name] = date.fromisoformat(str(raw)[:10]) if raw else None
    for field_name in (
        "spend",
        "direct_attributed_revenue",
        "indirect_attributed_revenue",
        "total_attributed_revenue",
        "halo_attributed_revenue",
        "impressions_earned_share_percent",
        "impressions_lost_to_budget_share_percent",
        "impressions_lost_to_rank_share_percent",
    ):
        if values.get(field_name) is not None:
            values[field_name] = Decimal(str(values[field_name]))
    if values.get("value_origin") is not None:
        values["value_origin"] = ValueOrigin(str(values["value_origin"]))
    if values.get("attribution_rule") is not None:
        values["attribution_rule"] = AttributionRule(str(values["attribution_rule"]))
    return AdMetricsDaily(**values)  # type: ignore[arg-type]
