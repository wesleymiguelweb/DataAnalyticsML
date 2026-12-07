"""Serviço de Diagnóstico de Anúncios e Otimização de Margem Real (Inspirado no AdMan).

Executa o processamento matemático completo integrando:
- Vendas Orgânicas e Vendas Ads
- Encargos de modalidade Mercado Livre (Clássico vs Premium e taxa fixa < R$ 79)
- Custos de COGS, Embalagem, Frete Seller, Impostos e Devoluções
- Margem de Contribuição Pré-Ads, Margem Pós-Ads (Lucro Real), ACOS, TACOS e ROAS
- Classificação de Saúde (Campeão, Dreno, Oportunidade LISB, Oportunidade LISAR)
"""

from __future__ import annotations

from collections.abc import Callable

from dataclasses import fields
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any
import uuid

from backend.app.core.local_db import LocalStore
from backend.app.core.events import publish
from backend.app.domain.analysis import (
    AnalysisStatus,
    HealthCluster,
    ListingType,
    OperationalAnalysis,
    RecommendedAction,
    utc_now,
)

_DECIMAL_FIELDS = {
    "sale_price", "fixed_fee_per_unit", "platform_fee_percent", "cogs",
    "packaging_cost", "seller_shipping", "tax_rate_percent", "returns_amount",
    "organic_revenue", "current_spend", "current_revenue", "total_gross_revenue",
    "total_net_revenue", "organic_conversion_rate", "ads_conversion_rate",
    "total_cogs", "total_packaging", "total_platform_fees", "total_shipping",
    "total_taxes", "total_variable_costs", "contribution_before_ads",
    "contribution_after_ads", "contribution_margin_percent", "break_even_acos_percent",
    "current_acos_percent", "tacos_percent", "current_roas_multiple",
    "ads_revenue_share_percent", "lost_impression_share_budget",
    "lost_impression_share_rank", "target_acos_percent", "suggested_budget",
}
_ENUM_FIELDS = {
    "listing_type": ListingType,
    "health_cluster": HealthCluster,
    "recommended_action": RecommendedAction,
    "status": AnalysisStatus,
}
_DATETIME_FIELDS = {"created_at", "updated_at"}
_DATE_FIELDS = {"period_start", "period_end"}


def _analysis_to_payload(analysis: OperationalAnalysis) -> dict[str, Any]:
    payload: dict[str, Any] = {}
    for field in fields(analysis):
        value = getattr(analysis, field.name)
        if isinstance(value, Decimal):
            payload[field.name] = str(value)
        elif isinstance(value, Enum):
            payload[field.name] = value.value
        elif isinstance(value, (datetime, date)):
            payload[field.name] = value.isoformat()
        else:
            payload[field.name] = value
    return payload


def _analysis_from_payload(payload: dict[str, Any]) -> OperationalAnalysis:
    values = dict(payload)
    for name, enum in _ENUM_FIELDS.items():
        if name in values and values[name] is not None and not isinstance(values[name], enum):
            values[name] = enum(str(values[name]))
    for name in _DATETIME_FIELDS:
        if isinstance(values.get(name), str):
            values[name] = datetime.fromisoformat(values[name])
    for name in _DATE_FIELDS:
        if isinstance(values.get(name), str):
            values[name] = date.fromisoformat(values[name])
    for name in _DECIMAL_FIELDS:
        if isinstance(values.get(name), str):
            values[name] = Decimal(values[name])
    return OperationalAnalysis(**values)


class DiagnosticService:
    """Calcula indicadores financeiros integrados e classifica anúncios."""

    @staticmethod
    def calculate_analysis_metrics(analysis: OperationalAnalysis) -> OperationalAnalysis:
        price = analysis.sale_price
        cogs = analysis.cogs
        packaging = analysis.packaging_cost
        shipping = analysis.seller_shipping

        # 1. Regra de Taxa Fixa do Mercado Livre para produtos abaixo de R$ 79,00
        # No Mercado Livre, anúncios com valor menor que R$ 79,00 possuem taxa percentual + taxa fixa por unidade (R$ 6,00 a R$ 6,75)
        if price > Decimal("0") and price < Decimal("79.00") and analysis.fixed_fee_per_unit == Decimal("0"):
            analysis.fixed_fee_per_unit = Decimal("6.00")
        elif price >= Decimal("79.00"):
            analysis.fixed_fee_per_unit = Decimal("0.00")

        # 2. Vendas e Volumes
        # Se receita orgânica não for informada mas unidades forem, infere do preço
        if analysis.organic_units > 0 and analysis.organic_revenue == Decimal("0"):
            analysis.organic_revenue = Decimal(analysis.organic_units) * price

        # Se unidades não forem informadas mas receita for, infere
        if analysis.organic_revenue > Decimal("0") and analysis.organic_units == 0 and price > Decimal("0"):
            analysis.organic_units = int(analysis.organic_revenue / price)

        if analysis.current_revenue > Decimal("0") and analysis.ads_units == 0 and price > Decimal("0"):
            analysis.ads_units = int(analysis.current_revenue / price)

        total_units = analysis.organic_units + analysis.ads_units
        analysis.total_units_sold = total_units
        analysis.total_net_units = max(0, total_units - analysis.returns_units)

        # Receitas Totais
        gross_rev = analysis.organic_revenue + analysis.current_revenue
        # Se ambas as receitas estiverem zeradas mas o preço for definido e tiver unidades
        if gross_rev == Decimal("0") and total_units > 0 and price > Decimal("0"):
            gross_rev = Decimal(total_units) * price
            analysis.organic_revenue = gross_rev - analysis.current_revenue

        analysis.total_gross_revenue = gross_rev
        net_rev = max(Decimal("0"), gross_rev - analysis.returns_amount)
        analysis.total_net_revenue = net_rev

        # 3. Taxas de Conversão (CVR)
        if analysis.organic_clicks > 0:
            analysis.organic_conversion_rate = (Decimal(analysis.organic_units) / Decimal(analysis.organic_clicks)) * Decimal("100")
        else:
            analysis.organic_conversion_rate = Decimal("0")

        if analysis.ads_clicks > 0:
            analysis.ads_conversion_rate = (Decimal(analysis.ads_units) / Decimal(analysis.ads_clicks)) * Decimal("100")
        else:
            analysis.ads_conversion_rate = Decimal("0")

        # 4. Custos e Encargos Totais
        units_factor = Decimal(total_units) if total_units > 0 else Decimal("1")

        # COGS e Embalagem
        analysis.total_cogs = cogs * units_factor
        analysis.total_packaging = packaging * units_factor

        # Tarifas da Plataforma (Percentual sobre a receita líquida + taxa fixa por unidade)
        fee_pct_value = net_rev * (analysis.platform_fee_percent / Decimal("100"))
        fixed_fees_total = analysis.fixed_fee_per_unit * units_factor
        analysis.total_platform_fees = fee_pct_value + fixed_fees_total

        # Frete suportado pelo vendedor
        analysis.total_shipping = shipping * units_factor

        # Impostos (alíquota efetiva sobre a receita líquida)
        analysis.total_taxes = net_rev * (analysis.tax_rate_percent / Decimal("100"))

        # Custos Variáveis Totais (antes de Ads)
        analysis.total_variable_costs = (
            analysis.total_cogs
            + analysis.total_packaging
            + analysis.total_platform_fees
            + analysis.total_shipping
            + analysis.total_taxes
        )

        # 5. Margem de Contribuição Pré-Ads e Pós-Ads
        analysis.contribution_before_ads = net_rev - analysis.total_variable_costs
        analysis.contribution_after_ads = analysis.contribution_before_ads - analysis.current_spend

        # Margem Percentual Final
        if net_rev > Decimal("0"):
            analysis.contribution_margin_percent = (analysis.contribution_after_ads / net_rev) * Decimal("100")
        else:
            analysis.contribution_margin_percent = Decimal("0")

        # 6. Indicadores de Mídia e Rentabilidade Unitária
        # Custo unitário variável total antes de Ads
        unit_fee = (price * (analysis.platform_fee_percent / Decimal("100"))) + analysis.fixed_fee_per_unit
        unit_tax = price * (analysis.tax_rate_percent / Decimal("100"))
        unit_variable_costs = cogs + packaging + unit_fee + shipping + unit_tax
        unit_contrib_before_ads = price - unit_variable_costs

        # Break-Even ACOS (limite máximo de ACOS para não ter prejuízo no produto)
        if price > Decimal("0"):
            analysis.break_even_acos_percent = (unit_contrib_before_ads / price) * Decimal("100")
        else:
            analysis.break_even_acos_percent = Decimal("0")

        # ACOS Real de Mídia
        if analysis.current_revenue > Decimal("0"):
            analysis.current_acos_percent = (analysis.current_spend / analysis.current_revenue) * Decimal("100")
            analysis.current_roas_multiple = (analysis.current_revenue / analysis.current_spend) if analysis.current_spend > Decimal("0") else Decimal("0")
        else:
            analysis.current_acos_percent = Decimal("0")
            analysis.current_roas_multiple = Decimal("0")

        # TACOS Real (Gasto Ads / Receita Líquida Total do Anúncio)
        if net_rev > Decimal("0"):
            analysis.tacos_percent = (analysis.current_spend / net_rev) * Decimal("100")
        else:
            analysis.tacos_percent = Decimal("0")

        # Participação de Ads no Faturamento (% de dependência)
        if gross_rev > Decimal("0"):
            analysis.ads_revenue_share_percent = (analysis.current_revenue / gross_rev) * Decimal("100")
        else:
            analysis.ads_revenue_share_percent = Decimal("0")

        # 7. Diagnóstico e Matriz de Decisão AdMan
        spend = analysis.current_spend

        # A) Dreno de Caixa: ACOS > Break-Even gerando prejuízo real
        if analysis.current_acos_percent > analysis.break_even_acos_percent and spend > Decimal("50.00"):
            analysis.health_cluster = HealthCluster.DRAIN
            if analysis.current_acos_percent > (analysis.break_even_acos_percent * Decimal("1.5")):
                analysis.recommended_action = RecommendedAction.PAUSE_AD
            else:
                analysis.recommended_action = RecommendedAction.REDUCE_BID

        # B) Oportunidade por Teto de Orçamento (LISB Alto com ACOS saudável)
        elif (
            analysis.lost_impression_share_budget >= Decimal("20.0")
            and analysis.current_acos_percent <= analysis.target_acos_percent
            and analysis.contribution_after_ads > Decimal("0")
        ):
            analysis.health_cluster = HealthCluster.OPPORTUNITY_BUDGET
            analysis.recommended_action = RecommendedAction.SCALE_BUDGET

        # C) Oportunidade por Rank/Lance (LISAR Alto com baixa tração)
        elif analysis.lost_impression_share_rank >= Decimal("25.0") and analysis.current_revenue < Decimal("1000.00"):
            analysis.health_cluster = HealthCluster.OPPORTUNITY_RANK
            analysis.recommended_action = RecommendedAction.ADJUST_PRICE

        # D) Campeão de Lucro
        else:
            analysis.health_cluster = HealthCluster.CHAMPION
            if analysis.current_acos_percent < (analysis.target_acos_percent * Decimal("0.8")):
                analysis.recommended_action = RecommendedAction.SCALE_BUDGET
            else:
                analysis.recommended_action = RecommendedAction.MAINTAIN

        analysis.updated_at = utc_now()
        return analysis


class AnalysisRepository:
    """Repositório em memória para o CRUD das análises operacionais."""

    def __init__(self, store: LocalStore | None = None) -> None:
        self._store = store
        # Banco onde as bases reais são publicadas; a aplicação aponta para o mesmo banco ativo das telas.
        self.published_store_provider: Callable[[], LocalStore | None] | None = None
        self._items: dict[str, OperationalAnalysis] = {}
        if store is not None:
            for payload in store.load_analyses():
                item = _analysis_from_payload(payload)
                self._items[item.id] = item

    def _persist(self, action: str, analysis: OperationalAnalysis, before: dict[str, Any] | None = None) -> None:
        if self._store is None:
            return
        payload = _analysis_to_payload(analysis)
        self._store.save_analysis(
            analysis.id, analysis.workspace_id, analysis.profile_id,
            analysis.updated_at.isoformat(), payload,
        )
        self._store.append_audit({
            "audit_id": str(uuid.uuid4()),
            "principal": "local",
            "action": action,
            "entity_type": "analysis",
            "entity_id": analysis.id,
            "before": before,
            "after": {"id": analysis.id, "sku": analysis.sku, "status": analysis.status.value},
            "reason": "crud_local",
        })
        publish("analyses.updated", {"action": action, "analysis_id": analysis.id})

    def get_all(
        self, status: str | None = None, cluster: str | None = None,
        workspace_id: str | None = None,
    ) -> list[OperationalAnalysis]:
        items = list(self._items.values())
        if workspace_id is not None:
            items = [i for i in items if i.workspace_id == workspace_id]
        published_store = self.published_store_provider() if self.published_store_provider else self._store
        if published_store is not None and published_store.has_published_data(workspace_id):
            # Com base real publicada, a demonstração sai de todas as telas para não misturar
            # números inventados com os da conta. Os registros continuam guardados.
            items = [i for i in items if i.data_origin != "demo_seed"]
        if status:
            items = [i for i in items if i.status.value == status]
        if cluster:
            items = [i for i in items if i.health_cluster.value == cluster]
        return sorted(items, key=lambda x: x.created_at, reverse=True)

    def get_by_id(self, item_id: str) -> OperationalAnalysis | None:
        return self._items.get(item_id)

    def create(self, analysis: OperationalAnalysis) -> OperationalAnalysis:
        if not analysis.id:
            analysis.id = str(uuid.uuid4())
        DiagnosticService.calculate_analysis_metrics(analysis)
        self._items[analysis.id] = analysis
        self._persist("analysis.create", analysis)
        return analysis

    def update(self, item_id: str, updated_data: dict) -> OperationalAnalysis | None:
        existing = self._items.get(item_id)
        if not existing:
            return None

        before = _analysis_to_payload(existing)
        for k, v in updated_data.items():
            if hasattr(existing, k) and v is not None:
                if isinstance(getattr(existing, k), Decimal):
                    setattr(existing, k, Decimal(str(v)))
                elif isinstance(getattr(existing, k), int):
                    setattr(existing, k, int(v))
                elif k == "listing_type" and isinstance(v, str):
                    setattr(existing, k, ListingType(v))
                else:
                    setattr(existing, k, v)

        DiagnosticService.calculate_analysis_metrics(existing)
        self._persist("analysis.update", existing, before)
        return existing

    def delete(self, item_id: str) -> bool:
        if item_id in self._items:
            item = self._items.pop(item_id)
            if self._store is not None:
                self._store.delete_analysis(item_id)
                self._store.append_audit({
                    "audit_id": str(uuid.uuid4()),
                    "principal": "local",
                    "action": "analysis.delete",
                    "entity_type": "analysis",
                    "entity_id": item_id,
                    "before": {"id": item_id, "sku": item.sku},
                    "after": None,
                    "reason": "crud_local",
                })
                publish("analyses.updated", {"action": "analysis.delete", "analysis_id": item_id})
            return True
        return False
