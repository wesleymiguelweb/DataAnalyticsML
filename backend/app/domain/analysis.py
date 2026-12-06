"""Modelos para o CRUD de análises operacionais e diagnóstico avançado estilo AdMan.

Permite inserção manual ou complementação de dados completos de um anúncio:
- Tipo de anúncio (Clássico vs Premium com taxas variáveis e taxas fixas ML)
- Vendas e Tráfego Orgânico (Receita, unidades, impressões, cliques, conversão)
- Vendas e Tráfego de Publicidade (Gasto Ads, receita, unidades, impressões, cliques, ACOS, LISB, LISAR)
- Custos e Encargos Totais (COGS, embalagem, frete do vendedor, alíquota de impostos, devoluções/cancelamentos)
- Resultados matemáticos consolidados (Margem Pré-Ads, Margem Pós-Ads, TACOS, Lucro Real).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Any


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class ListingType(str, Enum):
    CLASSICO = "classico"   # Taxa menor (~12%-14%) sem parcelamento sem juros
    PREMIUM = "premium"     # Taxa maior (~16%-19%) com parcelamento sem juros até 10x/12x


class HealthCluster(str, Enum):
    CHAMPION = "champion"                     # Margem alta, ACOS saudável -> Escalar
    DRAIN = "drain"                           # ACOS > Break-even (Prejuízo) -> Pausar / Reduzir
    OPPORTUNITY_BUDGET = "opportunity_budget" # LISB alto, perdendo vendas por falta de verba -> Aumentar Verba
    OPPORTUNITY_RANK = "opportunity_rank"     # LISAR alto, pouca entrega por lance/rank -> Otimizar Lance


class RecommendedAction(str, Enum):
    SCALE_BUDGET = "scale_budget"   # Aumentar orçamento diário
    REDUCE_BID = "reduce_bid"       # Reduzir lance de CPC
    PAUSE_AD = "pause_ad"           # Pausar anúncio dreno
    ADJUST_PRICE = "adjust_price"   # Revisar preço de venda / promoção
    MAINTAIN = "maintain"           # Manter performance atual


class AnalysisStatus(str, Enum):
    DRAFT = "draft"
    APPROVED = "approved"
    APPLIED = "applied"
    ARCHIVED = "archived"


@dataclass(slots=True)
class OperationalAnalysis:
    """Registro completo de análise e premissas operacionais de um anúncio."""
    id: str
    workspace_id: str
    profile_id: str
    title: str
    analysis_type: str  # "descriptive", "diagnostic", "exploratory", "predictive"
    campaign_id: str | None
    campaign_name: str | None
    ad_id: str | None   # MLB item ID
    ad_title: str | None
    sku: str | None

    # --- Escopo declarado da análise ---
    # A análise é um retrato declarado; período e moeda só existem quando
    # informados. Nulo significa "não declarado", nunca um período presumido.
    currency_code: str = "BRL"
    period_start: date | None = None
    period_end: date | None = None
    data_origin: str = "manual_entry"  # demo_seed | manual_entry | imported

    # --- Configurações de Modalidade Mercado Livre ---
    listing_type: ListingType = ListingType.PREMIUM
    sale_price: Decimal = Decimal("0")
    fixed_fee_per_unit: Decimal = Decimal("0")  # Taxa fixa de R$ 6,00 - R$ 6,75 quando preço < R$ 79,00
    platform_fee_percent: Decimal = Decimal("16.0")

    # --- Custos e Encargos Unitários ---
    cogs: Decimal = Decimal("0")              # Custo da mercadoria
    packaging_cost: Decimal = Decimal("0")    # Insumos, caixa, fita, etiqueta por unidade
    seller_shipping: Decimal = Decimal("0")   # Frete suportado pelo vendedor
    tax_rate_percent: Decimal = Decimal("6.0") # Alíquota tributária efetiva (%)

    # --- Devoluções e Cancelamentos ---
    returns_units: int = 0
    returns_amount: Decimal = Decimal("0")

    # --- Performance Orgânica ---
    organic_units: int = 0
    organic_revenue: Decimal = Decimal("0")
    organic_impressions: int = 0
    organic_clicks: int = 0

    # --- Performance de Publicidade (Product Ads) ---
    ads_units: int = 0
    current_spend: Decimal = Decimal("0")     # Gasto em Ads
    current_revenue: Decimal = Decimal("0")   # Receita atribuída a Ads
    ads_impressions: int = 0
    ads_clicks: int = 0
    target_acos_percent: Decimal = Decimal("12.0")
    suggested_budget: Decimal = Decimal("0")
    lost_impression_share_budget: Decimal = Decimal("0")  # LISB %
    lost_impression_share_rank: Decimal = Decimal("0")    # LISAR %

    # --- Resultados e Indicadores Calculados pelo Motor Matemático ---
    total_gross_revenue: Decimal = Decimal("0")      # Orgânico + Ads bruto
    total_net_revenue: Decimal = Decimal("0")        # Bruto - Devoluções
    total_units_sold: int = 0                        # Orgânico + Ads
    total_net_units: int = 0                         # Total unidades - Devoluções

    # Taxas de Conversão
    organic_conversion_rate: Decimal = Decimal("0")  # (unidades / cliques) * 100
    ads_conversion_rate: Decimal = Decimal("0")      # (unidades ads / cliques ads) * 100

    # Custos Consolidados
    total_cogs: Decimal = Decimal("0")
    total_packaging: Decimal = Decimal("0")
    total_platform_fees: Decimal = Decimal("0")
    total_shipping: Decimal = Decimal("0")
    total_taxes: Decimal = Decimal("0")
    total_variable_costs: Decimal = Decimal("0")

    # Margens e Lucro Real
    contribution_before_ads: Decimal = Decimal("0")      # Lucro operacional antes do Ads
    contribution_after_ads: Decimal = Decimal("0")       # Lucro Líquido Real final
    contribution_margin_percent: Decimal = Decimal("0")  # % sobre a receita líquida
    break_even_acos_percent: Decimal = Decimal("0")      # ACOS limite de equilíbrio
    current_acos_percent: Decimal = Decimal("0")         # Gasto Ads / Receita Ads * 100
    tacos_percent: Decimal = Decimal("0")                # Gasto Ads / Receita Líquida Total * 100
    current_roas_multiple: Decimal = Decimal("0")        # Receita Ads / Gasto Ads
    ads_revenue_share_percent: Decimal = Decimal("0")    # % do faturamento dependente de Ads

    # Diagnóstico AdMan
    health_cluster: HealthCluster = HealthCluster.CHAMPION
    recommended_action: RecommendedAction = RecommendedAction.MAINTAIN

    # Gestão e Auditoria
    analyst_notes: str = ""
    status: AnalysisStatus = AnalysisStatus.APPROVED
    created_by: str = "analista_ads"
    created_at: datetime = field(default_factory=utc_now)
    updated_at: datetime = field(default_factory=utc_now)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "workspace_id": self.workspace_id,
            "profile_id": self.profile_id,
            "title": self.title,
            "analysis_type": self.analysis_type,
            "campaign_id": self.campaign_id,
            "campaign_name": self.campaign_name,
            "ad_id": self.ad_id,
            "ad_title": self.ad_title,
            "sku": self.sku,
            "currency_code": self.currency_code,
            "period_start": self.period_start.isoformat() if self.period_start else None,
            "period_end": self.period_end.isoformat() if self.period_end else None,
            "data_origin": self.data_origin,
            "listing_type": self.listing_type.value,
            "sale_price": str(self.sale_price),
            "fixed_fee_per_unit": str(self.fixed_fee_per_unit),
            "platform_fee_percent": str(self.platform_fee_percent),
            "cogs": str(self.cogs),
            "packaging_cost": str(self.packaging_cost),
            "seller_shipping": str(self.seller_shipping),
            "tax_rate_percent": str(self.tax_rate_percent),
            "returns_units": self.returns_units,
            "returns_amount": str(self.returns_amount),
            "organic_units": self.organic_units,
            "organic_revenue": str(self.organic_revenue),
            "organic_impressions": self.organic_impressions,
            "organic_clicks": self.organic_clicks,
            "organic_conversion_rate": str(self.organic_conversion_rate),
            "ads_units": self.ads_units,
            "current_spend": str(self.current_spend),
            "current_revenue": str(self.current_revenue),
            "ads_impressions": self.ads_impressions,
            "ads_clicks": self.ads_clicks,
            "ads_conversion_rate": str(self.ads_conversion_rate),
            "target_acos_percent": str(self.target_acos_percent),
            "suggested_budget": str(self.suggested_budget),
            "lost_impression_share_budget": str(self.lost_impression_share_budget),
            "lost_impression_share_rank": str(self.lost_impression_share_rank),
            "total_gross_revenue": str(self.total_gross_revenue),
            "total_net_revenue": str(self.total_net_revenue),
            "total_units_sold": self.total_units_sold,
            "total_net_units": self.total_net_units,
            "total_cogs": str(self.total_cogs),
            "total_packaging": str(self.total_packaging),
            "total_platform_fees": str(self.total_platform_fees),
            "total_shipping": str(self.total_shipping),
            "total_taxes": str(self.total_taxes),
            "total_variable_costs": str(self.total_variable_costs),
            "contribution_before_ads": str(self.contribution_before_ads),
            "contribution_after_ads": str(self.contribution_after_ads),
            "contribution_margin_percent": str(self.contribution_margin_percent),
            "break_even_acos_percent": str(self.break_even_acos_percent),
            "current_acos_percent": str(self.current_acos_percent),
            "tacos_percent": str(self.tacos_percent),
            "current_roas_multiple": str(self.current_roas_multiple),
            "ads_revenue_share_percent": str(self.ads_revenue_share_percent),
            "health_cluster": self.health_cluster.value,
            "recommended_action": self.recommended_action.value,
            "analyst_notes": self.analyst_notes,
            "status": self.status.value,
            "created_by": self.created_by,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }
