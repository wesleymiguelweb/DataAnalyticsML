"""Modelos canônicos de domínio para o Mercado Livre Analytics.

Suporta operação híbrida:
- Modo 1: Sem vínculo à conta (importação de planilhas/tabelas/PDFs) onde
  marketplace_account_id é nulo e a rastreabilidade é por workspace_id,
  profile_id, data_source_id e import_batch_id.
- Modo 2: Com conta vinculada via OAuth (opcional e somente leitura).

Dinheiro, taxas e percentuais sempre utilizam Decimal.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Any


def utc_now() -> datetime:
    return datetime.now(timezone.utc)



class ValueOrigin(str, Enum):
    API = "api"
    IMPORTED = "imported"
    MANUAL = "manual"
    DERIVED = "derived"
    ESTIMATED = "estimated"


class ValidationStatus(str, Enum):
    VALID = "valid"
    WARNING = "warning"
    INVALID = "invalid"
    UNRESOLVED = "unresolved"


class AttributionRule(str, Enum):
    """Regra de interação usada pela fonte para creditar uma conversão.

    A regra é declarada pela fonte e nunca inferida pelo sistema. ``None`` em um
    fato significa que a origem não informou a regra, não que ela seja last-click.
    """

    LAST_CLICK = "last_click"
    LAST_CLICK_OR_VIEW = "last_click_or_view"
    PLATFORM_DEFAULT = "platform_default"


class CoverageStatus(str, Enum):
    COMPLETE_ACTUAL = "complete_actual"
    PARTIAL_ACTUAL = "partial_actual"
    MANUAL_COMPLETED = "manual_completed"
    ESTIMATED = "estimated"
    UNAVAILABLE = "unavailable"


class FreshnessStatus(str, Enum):
    FRESH = "fresh"
    STALE = "stale"
    UNKNOWN = "unknown"


class BudgetLedgerEntryType(str, Enum):
    POOL_FUNDING = "pool_funding"
    CAMPAIGN_ALLOCATION = "campaign_allocation"
    AD_SUBALLOCATION = "ad_suballocation"
    TRANSFER = "transfer"
    RELEASE = "release"
    ADJUSTMENT = "adjustment"
    ACTUAL_SPEND_LINK = "actual_spend_link"


class SpendScope(str, Enum):
    """Escopo do gasto efetivo registrado.

    ``AD`` é gasto granular de um anúncio. ``CAMPAIGN_UNALLOCATED`` é gasto de
    campanha que a fonte não detalha por anúncio. Os dois escopos são somados
    uma única vez no total da campanha; nenhum valor é rateado.
    """

    AD = "ad"
    CAMPAIGN_UNALLOCATED = "campaign_unallocated"


class DatasetType(str, Enum):
    CATALOG = "catalog"
    LISTINGS = "listings"
    ORDERS = "orders"
    ORDER_ITEMS = "order_items"
    PAYMENTS = "payments"
    SHIPMENTS = "shipments"
    FINANCIAL_ENTRIES = "financial_entries"
    PRODUCT_ADS = "product_ads"
    VISITS = "visits"
    INVENTORY = "inventory"
    COSTS = "costs"
    TAX_RULES = "tax_rules"


@dataclass(frozen=True, slots=True)
class Workspace:
    id: str
    name: str
    base_currency: str = "BRL"
    timezone: str = "America/Sao_Paulo"
    created_at: datetime = field(default_factory=utc_now)


@dataclass(frozen=True, slots=True)
class MarketplaceProfile:
    id: str
    workspace_id: str
    display_name: str
    site_id: str = "MLB"
    currency: str = "BRL"
    timezone: str = "America/Sao_Paulo"
    seller_reference: str | None = None
    connection_status: str = "not_connected"  # "not_connected" (sem vínculo) ou "connected"


@dataclass(frozen=True, slots=True)
class DataSource:
    id: str
    workspace_id: str
    profile_id: str
    source_type: str  # "csv_import", "xlsx_import", "pdf_import", "marketplace_api", "manual_entry"
    name: str
    marketplace_account_id: str | None = None
    file_hash: str | None = None
    captured_at: datetime = field(default_factory=utc_now)
    status: str = "active"


@dataclass(frozen=True, slots=True)
class ImportBatch:
    id: str
    data_source_id: str
    dataset_type: DatasetType
    file_name: str
    file_hash: str
    sheet_or_table: str | None
    mapping_version: str
    import_strategy: str  # "append", "upsert", "replace_snapshot"
    status: str  # "staged", "validated", "committed", "failed", "cancelled"
    row_count_total: int
    row_count_valid: int
    row_count_invalid: int
    row_count_duplicate: int
    started_at: datetime = field(default_factory=utc_now)
    finished_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class CatalogProduct:
    id: str
    workspace_id: str
    internal_sku: str
    name: str
    brand: str | None = None
    category_id: str | None = None
    attributes: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class Listing:
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    external_item_id: str
    title: str
    status: str
    price: Decimal
    currency: str = "BRL"
    marketplace_account_id: str | None = None
    product_id: str | None = None
    seller_sku: str | None = None
    logistics_type: str | None = None


@dataclass(frozen=True, slots=True)
class SalesOrder:
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    external_order_id: str
    order_date: datetime
    status: str
    gross_total: Decimal
    currency: str = "BRL"
    import_batch_id: str | None = None
    marketplace_account_id: str | None = None


@dataclass(frozen=True, slots=True)
class SalesOrderItem:
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    order_id: str
    external_order_id: str
    external_item_id: str
    listing_id: str | None
    product_id: str | None
    seller_sku: str | None
    quantity: Decimal
    unit_price: Decimal
    gross_amount: Decimal
    discount_amount: Decimal = Decimal("0")
    currency: str = "BRL"
    import_batch_id: str | None = None


@dataclass(frozen=True, slots=True)
class AdCampaign:
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    external_campaign_id: str
    name: str
    status: str = "active"
    platform_budget: Decimal | None = None
    currency: str = "BRL"
    import_batch_id: str | None = None
    roas_target: Decimal | None = None
    daily_budget: Decimal | None = None
    learning_period_ends_on: date | None = None
    budget_rollover_observed: bool | None = None


@dataclass(frozen=True, slots=True)
class AdGroup:
    id: str
    campaign_id: str
    external_ad_group_id: str
    name: str
    status: str = "active"


@dataclass(frozen=True, slots=True)
class AdCampaignMembership:
    id: str
    campaign_id: str
    ad_group_id: str | None
    listing_id: str
    external_ad_id: str | None = None
    valid_from: datetime = field(default_factory=utc_now)
    valid_to: datetime | None = None


@dataclass(frozen=True, slots=True)
class AdMetricsDaily:
    """Observação de Ads em grão específico (campanha, grupo ou anúncio).

    A observação é diária por padrão. Quando a fonte entrega apenas um total
    agregado, ``observation_grain='period'`` declara explicitamente o intervalo
    em ``period_start``/``period_end``; ``date`` continua sendo a data de
    fechamento do período para a chave natural e para consultas de escopo.
    """
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    metric_grain: str  # "campaign", "ad_group", "ad", "aggregate_profile"
    entity_id: str     # campaign_id, ad_group_id, listing_id ou profile_id
    date: date
    impressions: int
    clicks: int
    spend: Decimal
    direct_attributed_units: int | None = None
    direct_attributed_revenue: Decimal | None = None
    indirect_attributed_units: int | None = None
    indirect_attributed_revenue: Decimal | None = None
    total_attributed_units: int | None = None
    total_attributed_revenue: Decimal = Decimal("0")
    currency: str = "BRL"
    campaign_id: str | None = None
    ad_group_id: str | None = None
    ad_id: str | None = None
    import_batch_id: str | None = None
    value_origin: ValueOrigin = ValueOrigin.IMPORTED
    # Mensuração declarada pela fonte (nunca inferida pelo sistema).
    attribution_window_days: int | None = None
    attribution_rule: AttributionRule | None = None
    halo_attributed_units: int | None = None
    halo_attributed_revenue: Decimal | None = None
    impressions_earned_share_percent: Decimal | None = None
    impressions_lost_to_budget_share_percent: Decimal | None = None
    impressions_lost_to_rank_share_percent: Decimal | None = None
    source_metric_version: str | None = None
    # Contagem de vendas/pedidos atribuídos, separada de unidades.
    attributed_orders: int | None = None
    direct_attributed_orders: int | None = None
    indirect_attributed_orders: int | None = None
    # Janela observada quando a fonte não entrega detalhe diário.
    period_start: date | None = None
    period_end: date | None = None
    observation_grain: str = "day"  # "day" ou "period"
    campaign_name: str | None = None
    listing_title: str | None = None
    #: Status do anúncio patrocinado no dia da exportação (Ativo, Pausado, Desativada, Movido). ``None`` = não informado.
    ad_status: str | None = None


@dataclass(frozen=True, slots=True)
class AdMetricsPeriod:
    """Métrica de período agregado (ex: relatório com total ou sem detalhe diário)."""
    id: str
    workspace_id: str
    profile_id: str
    data_source_id: str
    metric_grain: str
    entity_id: str
    period_start: date
    period_end: date
    impressions: int
    clicks: int
    spend: Decimal
    total_attributed_units: int
    total_attributed_revenue: Decimal
    currency: str = "BRL"
    campaign_id: str | None = None
    ad_group_id: str | None = None
    ad_id: str | None = None
    import_batch_id: str | None = None
    direct_attributed_units: int | None = None
    direct_attributed_revenue: Decimal | None = None
    indirect_attributed_units: int | None = None
    indirect_attributed_revenue: Decimal | None = None
    attribution_window_days: int | None = None
    attribution_rule: AttributionRule | None = None
    halo_attributed_units: int | None = None
    halo_attributed_revenue: Decimal | None = None
    impressions_earned_share_percent: Decimal | None = None
    impressions_lost_to_budget_share_percent: Decimal | None = None
    impressions_lost_to_rank_share_percent: Decimal | None = None
    source_metric_version: str | None = None
    attributed_orders: int | None = None
    direct_attributed_orders: int | None = None
    indirect_attributed_orders: int | None = None
    campaign_name: str | None = None
    listing_title: str | None = None


# --- Modelos de Gestão Orçamentária e Ledger Financeiro ---

@dataclass(frozen=True, slots=True)
class BudgetPool:
    """Envelope financeiro aprovado internamente para investimento em Ads."""
    id: str
    workspace_id: str
    profile_id: str
    name: str
    total_amount: Decimal
    currency: str = "BRL"
    period_start: date | None = None
    period_end: date | None = None
    funding_label: str = "Recursos Próprios"
    status: str = "active"


@dataclass(frozen=True, slots=True)
class BudgetPlan:
    """Plano de distribuição versionado do envelope financeiro."""
    id: str
    budget_pool_id: str
    version: int
    total_allocated: Decimal
    period_start: date
    period_end: date
    currency: str = "BRL"
    status: str = "approved"  # "draft", "approved", "superseded"
    approved_by: str | None = None
    approved_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class CampaignBudgetAllocation:
    """Alocação interna de orçamento para uma campanha."""
    id: str
    budget_plan_id: str
    campaign_id: str
    allocated_amount: Decimal
    reserved_amount: Decimal = Decimal("0")
    currency: str = "BRL"
    effective_from: date | None = None
    effective_to: date | None = None
    status: str = "active"


@dataclass(frozen=True, slots=True)
class AdBudgetAllocation:
    """Subalocação interna de orçamento para um anúncio específico."""
    id: str
    campaign_allocation_id: str
    listing_id: str
    allocated_amount: Decimal
    currency: str = "BRL"
    ad_group_id: str | None = None
    effective_from: date | None = None
    effective_to: date | None = None
    status: str = "active"


@dataclass(frozen=True, slots=True)
class BudgetLedgerEntry:
    """Lançamento imutável no livro-razão financeiro de publicidade."""
    id: str
    budget_pool_id: str
    entry_type: BudgetLedgerEntryType
    amount: Decimal  # Valor assinado (+ para aporte/crédito, - para alocação/débito)
    currency: str
    occurred_at: datetime
    idempotency_key: str
    created_by: str = "local"
    campaign_id: str | None = None
    campaign_allocation_id: str | None = None
    ad_allocation_id: str | None = None
    listing_id: str | None = None
    linked_spend_amount: Decimal | None = None
    notes: str = ""


@dataclass(frozen=True, slots=True)
class AdSpendRecord:
    """Gasto efetivo apurado, registrado separadamente do orçamento.

    Alocação não é despesa. Este registro é a única fonte para consumo de verba
    e nunca altera o saldo alocado por si só; o vínculo com o orçamento é feito
    pelo ``campaign_allocation_id``/``ad_allocation_id``.
    """

    id: str
    campaign_allocation_id: str
    amount: Decimal
    spend_date: date
    currency: str = "BRL"
    scope: SpendScope = SpendScope.CAMPAIGN_UNALLOCATED
    ad_allocation_id: str | None = None
    listing_id: str | None = None
    idempotency_key: str = ""
    notes: str = ""
    recorded_at: datetime = field(default_factory=utc_now)
    recorded_by: str = "local"
