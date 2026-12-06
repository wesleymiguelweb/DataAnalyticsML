"""Serviço de Gestão Orçamentária e Ledger Financeiro de Publicidade.

Implementa a hierarquia de controle:
Envelope (BudgetPool) -> Plano (BudgetPlan) -> Campanha (CampaignBudgetAllocation) -> Anúncio (AdBudgetAllocation).

Invariantes financeiras inegociáveis:
1. Soma de alocações <= envelope aprovado.
2. Soma de subalocações <= verba da campanha (resíduo permanece visível como não subalocado).
3. Transferências atômicas entre campanhas com débito e crédito no ledger.
4. Alocação de verba NÃO é despesa; apenas gasto efetivo apurado entra em custos e margem.
5. Todo movimento gera lançamento imutável no ledger com chave de idempotência.
6. Gasto efetivo é registrado à parte do ledger de verba para não debitar duas vezes o envelope.
"""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, replace
from collections.abc import Iterator
from datetime import date, datetime, timezone
from decimal import Decimal

from backend.app.domain.models import (
    AdBudgetAllocation,
    AdSpendRecord,
    BudgetLedgerEntry,
    BudgetLedgerEntryType,
    BudgetPlan,
    BudgetPool,
    CampaignBudgetAllocation,
    SpendScope,
)

_budget_actor: ContextVar[str] = ContextVar("budget_actor", default="local")


@contextmanager
def budget_actor(operator_id: str) -> Iterator[None]:
    """Propaga o autor da mutação sem compartilhar estado entre requests."""
    token = _budget_actor.set(operator_id)
    try:
        yield
    finally:
        _budget_actor.reset(token)


def current_budget_actor() -> str:
    return _budget_actor.get()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class BudgetExceededError(ValueError):
    """Lançado quando uma alocação ou transferência excede o limite disponível."""


class SuballocationExceededError(ValueError):
    """Lançado quando a soma de subalocações de anúncios excede a verba da campanha."""


class SpendValidationError(ValueError):
    """Lançado quando um registro de gasto efetivo é inválido."""


@dataclass(frozen=True, slots=True)
class BudgetPacing:
    """Ritmo de consumo da verba no período do plano."""

    status: str  # "available", "period_unavailable", "no_allocation", "not_started"
    elapsed_days: int | None = None
    total_days: int | None = None
    expected_spend_to_date: Decimal | None = None
    pacing_percent: Decimal | None = None
    projected_spend: Decimal | None = None
    projected_over_allocation: bool | None = None


@dataclass(frozen=True, slots=True)
class CampaignFinancialSummary:
    campaign_id: str
    campaign_name: str
    allocated_amount: Decimal
    suballocated_amount: Decimal
    unsuballocated_amount: Decimal
    effective_spend: Decimal
    remaining_balance: Decimal
    percent_consumed: Decimal | None
    currency: str
    reserved_amount: Decimal = Decimal("0")
    pacing: BudgetPacing | None = None
    over_allocation: bool = False


@dataclass(frozen=True, slots=True)
class AdFinancialSummary:
    listing_id: str
    ad_title: str
    suballocated_amount: Decimal
    effective_spend: Decimal | None  # None se a fonte não tiver métrica granular por anúncio
    remaining_balance: Decimal | None
    attributed_revenue: Decimal | None
    currency: str
    campaign_allocation_id: str = ""
    roas_multiple: Decimal | None = None
    over_allocation: bool = False


@dataclass(frozen=True, slots=True)
class PoolFinancialSummary:
    pool_id: str
    name: str
    currency: str
    funded_amount: Decimal
    planned_amount: Decimal
    allocated_amount: Decimal
    reserved_amount: Decimal
    unplanned_amount: Decimal
    unallocated_plan_amount: Decimal
    effective_spend: Decimal
    current_plan_effective_spend: Decimal
    remaining_balance: Decimal
    pacing: BudgetPacing | None
    campaigns: list[CampaignFinancialSummary]
    over_allocation_campaigns: list[str]
    has_approved_plan: bool


class BudgetManagementService:
    """Administra envelopes, planos, alocações, subalocações e o ledger financeiro."""

    def __init__(self) -> None:
        self._pools: dict[str, BudgetPool] = {}
        self._plans: dict[str, BudgetPlan] = {}
        self._campaign_allocations: dict[str, CampaignBudgetAllocation] = {}
        self._ad_allocations: dict[str, AdBudgetAllocation] = {}
        self._ledger: list[BudgetLedgerEntry] = []
        self._spend_records: list[AdSpendRecord] = []
        self._seen_idempotency_keys: set[str] = set()
        self._idempotency_index: dict[str, str] = {}

    # ------------------------------------------------------------------
    # Envelopes e planos
    # ------------------------------------------------------------------

    def create_pool(
        self,
        workspace_id: str,
        profile_id: str,
        name: str,
        total_amount: Decimal,
        currency: str = "BRL",
        period_start: date | None = None,
        period_end: date | None = None,
        funding_label: str = "Recursos Próprios",
        idempotency_key: str | None = None,
    ) -> BudgetPool:
        if total_amount <= Decimal("0"):
            raise BudgetExceededError("O envelope deve ter valor estritamente positivo.")
        if period_start is not None and period_end is not None and period_end < period_start:
            raise ValueError("period_end do envelope não pode ser anterior a period_start.")

        key = idempotency_key or f"pool_{uuid.uuid4()}"
        if key in self._idempotency_index:
            return self._pools[self._idempotency_index[key]]

        pool_id = str(uuid.uuid4())
        pool = BudgetPool(
            id=pool_id,
            workspace_id=workspace_id,
            profile_id=profile_id,
            name=name,
            total_amount=total_amount,
            currency=currency,
            period_start=period_start,
            period_end=period_end,
            funding_label=funding_label,
        )
        self._pools[pool_id] = pool

        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=pool_id,
                entry_type=BudgetLedgerEntryType.POOL_FUNDING,
                amount=total_amount,
                currency=currency,
                occurred_at=utc_now(),
                idempotency_key=key,
                notes=f"Aporte/Aprovação de envelope orçamentário: {funding_label}",
            )
        )
        self._remember_idempotency(key, pool_id)
        return pool

    def create_plan(
        self,
        budget_pool_id: str,
        version: int,
        period_start: date,
        period_end: date,
        total_allocated: Decimal,
        currency: str = "BRL",
        approved_by: str | None = "operador",
        idempotency_key: str | None = None,
    ) -> BudgetPlan:
        pool = self._pools.get(budget_pool_id)
        if not pool:
            raise KeyError(f"Envelope {budget_pool_id} não encontrado.")
        if total_allocated > pool.total_amount:
            raise BudgetExceededError(
                f"Total alocado no plano ({total_allocated}) excede o limite do envelope ({pool.total_amount})."
            )
        if total_allocated <= Decimal("0"):
            raise BudgetExceededError("O plano deve ter valor estritamente positivo.")
        if period_end < period_start:
            raise ValueError("period_end não pode ser anterior a period_start.")
        if pool.period_start is not None and period_start < pool.period_start:
            raise ValueError("period_start do plano não pode anteceder o início do envelope.")
        if pool.period_end is not None and period_end > pool.period_end:
            raise ValueError("period_end do plano não pode ultrapassar o fim do envelope.")
        key = idempotency_key or f"plan_{uuid.uuid4()}"
        if key in self._idempotency_index:
            return self._plans[self._idempotency_index[key]]

        if any(
            existing.budget_pool_id == budget_pool_id and existing.version == version
            for existing in self._plans.values()
        ):
            raise ValueError(
                f"Já existe um plano versão {version} para o envelope {budget_pool_id}."
            )

        # Um novo plano aprovado substitui o anterior; as alocações antigas
        # permanecem no histórico, mas deixam de compor o resumo vigente.
        for existing_id, existing in list(self._plans.items()):
            if existing.budget_pool_id == budget_pool_id and existing.status == "approved":
                self._plans[existing_id] = replace(existing, status="superseded")

        plan_id = str(uuid.uuid4())
        plan = BudgetPlan(
            id=plan_id,
            budget_pool_id=budget_pool_id,
            version=version,
            total_allocated=total_allocated,
            period_start=period_start,
            period_end=period_end,
            currency=currency,
            status="approved",
            approved_by=approved_by,
            approved_at=utc_now(),
        )
        self._plans[plan_id] = plan
        self._remember_idempotency(key, plan_id)
        return plan

    def approve_plan(self, budget_plan_id: str, approved_by: str = "operador") -> BudgetPlan:
        plan = self._plans.get(budget_plan_id)
        if not plan:
            raise KeyError(f"Plano {budget_plan_id} não encontrado.")
        for other_id, other in list(self._plans.items()):
            if (
                other.budget_pool_id == plan.budget_pool_id
                and other.status == "approved"
                and other.id != budget_plan_id
            ):
                self._plans[other_id] = replace(other, status="superseded")
        approved = replace(plan, status="approved", approved_by=approved_by, approved_at=utc_now())
        self._plans[budget_plan_id] = approved
        return approved

    # ------------------------------------------------------------------
    # Alocações
    # ------------------------------------------------------------------

    def allocate_to_campaign(
        self,
        budget_plan_id: str,
        campaign_id: str,
        amount: Decimal,
        currency: str = "BRL",
        idempotency_key: str | None = None,
    ) -> CampaignBudgetAllocation:
        plan = self._plans.get(budget_plan_id)
        if not plan:
            raise KeyError(f"Plano {budget_plan_id} não encontrado.")
        if amount <= Decimal("0"):
            raise BudgetExceededError("A alocação deve ser estritamente positiva.")
        if currency != plan.currency:
            raise ValueError(
                f"Moeda da alocação ({currency}) difere da moeda do plano ({plan.currency})."
            )

        key = idempotency_key or f"camp_alloc_{uuid.uuid4()}"
        if key in self._idempotency_index:
            return self._campaign_allocations[self._idempotency_index[key]]

        sum_current = sum(
            (
                allocation.allocated_amount
                for allocation in self._campaign_allocations.values()
                if allocation.budget_plan_id == budget_plan_id and allocation.status == "active"
            ),
            Decimal("0"),
        )
        if sum_current + amount > plan.total_allocated:
            raise BudgetExceededError(
                f"Alocação de {amount} excede a verba aprovada do plano "
                f"({plan.total_allocated} - alocado {sum_current})."
            )

        alloc_id = str(uuid.uuid4())
        alloc = CampaignBudgetAllocation(
            id=alloc_id,
            budget_plan_id=budget_plan_id,
            campaign_id=campaign_id,
            allocated_amount=amount,
            currency=currency,
            status="active",
        )
        self._campaign_allocations[alloc_id] = alloc

        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=plan.budget_pool_id,
                entry_type=BudgetLedgerEntryType.CAMPAIGN_ALLOCATION,
                amount=-amount,
                currency=currency,
                occurred_at=utc_now(),
                idempotency_key=key,
                campaign_id=campaign_id,
                campaign_allocation_id=alloc_id,
                notes=f"Alocação para campanha {campaign_id}",
            )
        )
        self._remember_idempotency(key, alloc_id)
        return alloc

    def suballocate_to_ad(
        self,
        campaign_allocation_id: str,
        listing_id: str,
        amount: Decimal,
        currency: str = "BRL",
        idempotency_key: str | None = None,
        ad_group_id: str | None = None,
    ) -> AdBudgetAllocation:
        camp_alloc = self._campaign_allocations.get(campaign_allocation_id)
        if not camp_alloc:
            raise KeyError(f"Alocação de campanha {campaign_allocation_id} não encontrada.")
        if amount <= Decimal("0"):
            raise SuballocationExceededError("A subalocação deve ser estritamente positiva.")
        if currency != camp_alloc.currency:
            raise ValueError(
                f"Moeda da subalocação ({currency}) difere da moeda da campanha ({camp_alloc.currency})."
            )

        key = idempotency_key or f"ad_sub_{uuid.uuid4()}"
        if key in self._idempotency_index:
            return self._ad_allocations[self._idempotency_index[key]]

        sum_sub = sum(
            (
                allocation.allocated_amount
                for allocation in self._ad_allocations.values()
                if allocation.campaign_allocation_id == campaign_allocation_id
                and allocation.status == "active"
            ),
            Decimal("0"),
        )
        if sum_sub + amount > camp_alloc.allocated_amount:
            raise SuballocationExceededError(
                f"Subalocação de {amount} excede a verba da campanha "
                f"({camp_alloc.allocated_amount} - subalocado {sum_sub})."
            )

        ad_alloc_id = str(uuid.uuid4())
        ad_alloc = AdBudgetAllocation(
            id=ad_alloc_id,
            campaign_allocation_id=campaign_allocation_id,
            listing_id=listing_id,
            allocated_amount=amount,
            currency=currency,
            ad_group_id=ad_group_id,
            status="active",
        )
        self._ad_allocations[ad_alloc_id] = ad_alloc

        plan = self._plans[camp_alloc.budget_plan_id]
        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=plan.budget_pool_id,
                entry_type=BudgetLedgerEntryType.AD_SUBALLOCATION,
                amount=-amount,
                currency=currency,
                occurred_at=utc_now(),
                idempotency_key=key,
                campaign_id=camp_alloc.campaign_id,
                campaign_allocation_id=campaign_allocation_id,
                ad_allocation_id=ad_alloc_id,
                listing_id=listing_id,
                notes=f"Subalocação para anúncio {listing_id}",
            )
        )
        self._remember_idempotency(key, ad_alloc_id)
        return ad_alloc

    def transfer_between_campaigns(
        self,
        budget_plan_id: str,
        source_campaign_id: str,
        target_campaign_id: str,
        amount: Decimal,
        currency: str = "BRL",
        reason: str = "Remanejamento de verba",
        idempotency_key: str | None = None,
    ) -> None:
        """Transfere verba entre campanhas atomicamente."""
        if amount <= Decimal("0"):
            raise ValueError("Valor de transferência deve ser estritamente positivo.")

        plan = self._plans.get(budget_plan_id)
        if not plan:
            raise KeyError(f"Plano {budget_plan_id} não encontrado.")
        if source_campaign_id == target_campaign_id:
            raise ValueError("Origem e destino da transferência devem ser diferentes.")

        key = idempotency_key or f"tx_{uuid.uuid4()}"
        if key in self._seen_idempotency_keys:
            return

        source_alloc = self._find_campaign_allocation(budget_plan_id, source_campaign_id)
        target_alloc = self._find_campaign_allocation(budget_plan_id, target_campaign_id)

        if not source_alloc or not target_alloc:
            raise KeyError("Alocação de origem ou destino não encontrada.")
        if currency != source_alloc.currency:
            raise ValueError(
                f"Moeda da transferência ({currency}) difere da moeda da campanha ({source_alloc.currency})."
            )

        subs_source = self._campaign_suballocated(source_alloc.id)
        spent_source = self._campaign_spend(source_alloc.id)
        available_for_transfer = min(
            source_alloc.allocated_amount - subs_source,
            source_alloc.allocated_amount - spent_source,
        )
        if amount > available_for_transfer:
            raise BudgetExceededError(
                f"Campanha de origem possui apenas {available_for_transfer} livre para transferência "
                f"(solicitado: {amount}); subalocações e gasto efetivo já comprometem o restante."
            )

        self._campaign_allocations[source_alloc.id] = replace(
            source_alloc, allocated_amount=source_alloc.allocated_amount - amount
        )
        self._campaign_allocations[target_alloc.id] = replace(
            target_alloc, allocated_amount=target_alloc.allocated_amount + amount
        )

        now = utc_now()
        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=plan.budget_pool_id,
                entry_type=BudgetLedgerEntryType.TRANSFER,
                amount=amount,
                currency=currency,
                occurred_at=now,
                idempotency_key=f"{key}_credit",
                campaign_id=source_campaign_id,
                campaign_allocation_id=source_alloc.id,
                notes=f"Débito de transferência para {target_campaign_id}: {reason}",
            )
        )
        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=plan.budget_pool_id,
                entry_type=BudgetLedgerEntryType.TRANSFER,
                amount=-amount,
                currency=currency,
                occurred_at=now,
                idempotency_key=f"{key}_debit",
                campaign_id=target_campaign_id,
                campaign_allocation_id=target_alloc.id,
                notes=f"Crédito de transferência de {source_campaign_id}: {reason}",
            )
        )
        self._seen_idempotency_keys.add(f"{key}_credit")
        self._seen_idempotency_keys.add(f"{key}_debit")
        self._seen_idempotency_keys.add(key)

    def release_campaign_allocation(
        self,
        campaign_allocation_id: str,
        amount: Decimal,
        reason: str = "Liberação de verba não consumida",
        idempotency_key: str | None = None,
    ) -> CampaignBudgetAllocation:
        """Devolve ao envelope verba alocada e ainda não consumida.

        Não pode liberar valor já gasto nem valor comprometido em subalocações.
        """

        alloc = self._campaign_allocations.get(campaign_allocation_id)
        if not alloc:
            raise KeyError(f"Alocação {campaign_allocation_id} não encontrada.")
        if amount <= Decimal("0"):
            raise ValueError("Valor de liberação deve ser estritamente positivo.")

        key = idempotency_key or f"release_{uuid.uuid4()}"
        if key in self._idempotency_index:
            return self._campaign_allocations[self._idempotency_index[key]]

        suballocated = self._campaign_suballocated(campaign_allocation_id)
        spent = self._campaign_spend(campaign_allocation_id)
        available_to_release = min(
            alloc.allocated_amount - suballocated,
            alloc.allocated_amount - spent,
        )
        if amount > available_to_release:
            raise BudgetExceededError(
                f"Liberação de {amount} excede o valor disponível ({available_to_release}) "
                "após subalocações e gasto efetivo."
            )

        updated = replace(alloc, allocated_amount=alloc.allocated_amount - amount)
        self._campaign_allocations[alloc.id] = updated

        plan = self._plans[alloc.budget_plan_id]
        self._append_ledger(
            BudgetLedgerEntry(
                id=str(uuid.uuid4()),
                budget_pool_id=plan.budget_pool_id,
                entry_type=BudgetLedgerEntryType.RELEASE,
                amount=amount,
                currency=alloc.currency,
                occurred_at=utc_now(),
                idempotency_key=key,
                campaign_id=alloc.campaign_id,
                campaign_allocation_id=alloc.id,
                notes=f"Liberação de verba: {reason}",
            )
        )
        self._remember_idempotency(key, alloc.id)
        return updated

    # ------------------------------------------------------------------
    # Gasto efetivo
    # ------------------------------------------------------------------

    def record_spend(
        self,
        *,
        campaign_allocation_id: str,
        amount: Decimal,
        spend_date: date,
        currency: str | None = None,
        scope: SpendScope | None = None,
        ad_allocation_id: str | None = None,
        idempotency_key: str | None = None,
        notes: str = "",
    ) -> AdSpendRecord:
        """Registra gasto efetivo apurado, no nível de campanha ou de anúncio.

        O gasto não é alocação: ele não altera o saldo de verba por si só e
        nunca é somado duas vezes no envelope. O escopo separa o que a fonte
        detalha por anúncio (``AD``) do resíduo de campanha que ela não detalha
        (``CAMPAIGN_UNALLOCATED``). Os dois são somados uma única vez no total
        da campanha; nenhum valor é rateado entre anúncios.
        """

        alloc = self._campaign_allocations.get(campaign_allocation_id)
        if not alloc:
            raise KeyError(f"Alocação de campanha {campaign_allocation_id} não encontrada.")
        if amount <= Decimal("0"):
            raise SpendValidationError("O gasto efetivo deve ser estritamente positivo.")
        resolved_currency = currency or alloc.currency
        if resolved_currency != alloc.currency:
            raise SpendValidationError(
                f"Moeda do gasto ({resolved_currency}) difere da moeda da alocação ({alloc.currency})."
            )

        listing_id: str | None = None
        if ad_allocation_id is not None:
            ad_alloc = self._ad_allocations.get(ad_allocation_id)
            if not ad_alloc:
                raise KeyError(f"Subalocação de anúncio {ad_allocation_id} não encontrada.")
            if ad_alloc.campaign_allocation_id != campaign_allocation_id:
                raise SpendValidationError(
                    "A subalocação de anúncio não pertence à alocação de campanha informada."
                )
            listing_id = ad_alloc.listing_id
            resolved_scope = SpendScope.AD
            if scope is not None and scope != SpendScope.AD:
                raise SpendValidationError(
                    "Gasto com ad_allocation_id exige scope='ad'."
                )
        else:
            resolved_scope = SpendScope.CAMPAIGN_UNALLOCATED
            if scope is not None and scope != SpendScope.CAMPAIGN_UNALLOCATED:
                raise SpendValidationError(
                    "Gasto de campanha sem ad_allocation_id exige "
                    "scope='campaign_unallocated'; gasto granular por anúncio "
                    "precisa informar ad_allocation_id."
                )

        key = idempotency_key or f"spend_{uuid.uuid4()}"
        if key in self._idempotency_index:
            existing_id = self._idempotency_index[key]
            return next(record for record in self._spend_records if record.id == existing_id)

        record = AdSpendRecord(
            id=str(uuid.uuid4()),
            campaign_allocation_id=campaign_allocation_id,
            amount=amount,
            spend_date=spend_date,
            currency=resolved_currency,
            scope=resolved_scope,
            ad_allocation_id=ad_allocation_id,
            listing_id=listing_id,
            idempotency_key=key,
            notes=notes,
            recorded_by=current_budget_actor(),
        )
        self._spend_records.append(record)
        self._remember_idempotency(key, record.id)
        return record

    # ------------------------------------------------------------------
    # Consultas financeiras
    # ------------------------------------------------------------------

    def get_campaign_financial_summary(
        self,
        campaign_allocation_id: str,
        campaign_name: str | None = None,
        effective_spend: Decimal | None = None,
        as_of: date | None = None,
    ) -> CampaignFinancialSummary:
        """Calcula alocação, subalocação, resíduo, gasto efetivo, saldo e pacing."""

        alloc = self._campaign_allocations.get(campaign_allocation_id)
        if not alloc:
            raise KeyError(f"Alocação {campaign_allocation_id} não encontrada.")

        suballocated = self._campaign_suballocated(campaign_allocation_id)
        unsuballocated = alloc.allocated_amount - suballocated
        spend = effective_spend if effective_spend is not None else self._campaign_spend(campaign_allocation_id)

        remaining_balance = alloc.allocated_amount - spend
        percent_consumed = None
        if alloc.allocated_amount > Decimal("0"):
            percent_consumed = (spend / alloc.allocated_amount) * Decimal("100")

        plan = self._plans.get(alloc.budget_plan_id)
        pacing = self._build_pacing(
            allocated=alloc.allocated_amount,
            spend=spend,
            period_start=plan.period_start if plan else None,
            period_end=plan.period_end if plan else None,
            as_of=as_of,
        )

        return CampaignFinancialSummary(
            campaign_id=alloc.campaign_id,
            campaign_name=campaign_name or alloc.campaign_id,
            allocated_amount=alloc.allocated_amount,
            suballocated_amount=suballocated,
            unsuballocated_amount=unsuballocated,
            effective_spend=spend,
            remaining_balance=remaining_balance,
            percent_consumed=percent_consumed,
            currency=alloc.currency,
            reserved_amount=alloc.reserved_amount,
            pacing=pacing,
            over_allocation=spend > alloc.allocated_amount,
        )

    def get_ad_financial_summary(
        self,
        ad_allocation_id: str,
        ad_title: str | None = None,
        effective_spend: Decimal | None = None,
        attributed_revenue: Decimal | None = None,
    ) -> AdFinancialSummary:
        ad_alloc = self._ad_allocations.get(ad_allocation_id)
        if not ad_alloc:
            raise KeyError(f"Subalocação {ad_allocation_id} não encontrada.")

        spend = effective_spend if effective_spend is not None else self._ad_spend(ad_allocation_id)
        remaining = ad_alloc.allocated_amount - spend
        roas = None
        if attributed_revenue is not None and spend != Decimal("0"):
            roas = attributed_revenue / spend

        return AdFinancialSummary(
            listing_id=ad_alloc.listing_id,
            ad_title=ad_title or ad_alloc.listing_id,
            suballocated_amount=ad_alloc.allocated_amount,
            effective_spend=spend,
            remaining_balance=remaining,
            attributed_revenue=attributed_revenue,
            currency=ad_alloc.currency,
            campaign_allocation_id=ad_alloc.campaign_allocation_id,
            roas_multiple=roas,
            over_allocation=spend > ad_alloc.allocated_amount,
        )

    def get_pool_financial_summary(
        self,
        budget_pool_id: str,
        as_of: date | None = None,
        campaign_names: dict[str, str] | None = None,
    ) -> PoolFinancialSummary:
        pool = self._pools.get(budget_pool_id)
        if not pool:
            raise KeyError(f"Envelope {budget_pool_id} não encontrado.")

        latest_plan = self._latest_approved_plan(budget_pool_id)
        campaigns: list[CampaignFinancialSummary] = []
        if latest_plan is not None:
            for allocation in self._campaign_allocations.values():
                if allocation.budget_plan_id == latest_plan.id and allocation.status == "active":
                    campaigns.append(
                        self.get_campaign_financial_summary(
                            allocation.id,
                            campaign_name=(campaign_names or {}).get(
                                allocation.campaign_id, allocation.campaign_id
                            ),
                            as_of=as_of,
                        )
                    )

        planned = latest_plan.total_allocated if latest_plan else Decimal("0")
        allocated = sum((c.allocated_amount for c in campaigns), Decimal("0"))
        reserved = sum((c.reserved_amount for c in campaigns), Decimal("0"))
        current_plan_spend = sum((c.effective_spend for c in campaigns), Decimal("0"))

        # Gasto real do envelope inclui planos substituídos: replanejar não
        # apaga dinheiro já gasto. A alocação vigente continua sendo apenas a do
        # plano mais recente.
        pool_allocation_ids = {
            allocation.id
            for allocation in self._campaign_allocations.values()
            if allocation.budget_plan_id in {
                plan.id for plan in self._plans.values() if plan.budget_pool_id == budget_pool_id
            }
        }
        total_spend = sum(
            (
                record.amount
                for record in self._spend_records
                if record.campaign_allocation_id in pool_allocation_ids
            ),
            Decimal("0"),
        )

        pacing = self._build_pacing(
            allocated=allocated,
            spend=current_plan_spend,
            period_start=pool.period_start,
            period_end=pool.period_end,
            as_of=as_of,
        )

        return PoolFinancialSummary(
            pool_id=pool.id,
            name=pool.name,
            currency=pool.currency,
            funded_amount=pool.total_amount,
            planned_amount=planned,
            allocated_amount=allocated,
            reserved_amount=reserved,
            unplanned_amount=pool.total_amount - planned,
            unallocated_plan_amount=planned - allocated,
            effective_spend=total_spend,
            current_plan_effective_spend=current_plan_spend,
            remaining_balance=pool.total_amount - total_spend,
            pacing=pacing,
            campaigns=campaigns,
            over_allocation_campaigns=[c.campaign_id for c in campaigns if c.over_allocation],
            has_approved_plan=latest_plan is not None,
        )

    def reconcile_campaign_spend(
        self,
        campaign_allocation_id: str,
        source_spend: Decimal | None = None,
    ) -> dict[str, object]:
        """Reconcilia gasto interno da campanha, soma dos anúncios e fonte nativa."""

        alloc = self._campaign_allocations.get(campaign_allocation_id)
        if not alloc:
            raise KeyError(f"Alocação {campaign_allocation_id} não encontrada.")

        internal_campaign = self._campaign_spend(campaign_allocation_id)
        internal_ads = sum(
            (
                record.amount
                for record in self._spend_records
                if record.campaign_allocation_id == campaign_allocation_id
                and record.scope == SpendScope.AD
            ),
            Decimal("0"),
        )
        unallocated = sum(
            (
                record.amount
                for record in self._spend_records
                if record.campaign_allocation_id == campaign_allocation_id
                and record.scope == SpendScope.CAMPAIGN_UNALLOCATED
            ),
            Decimal("0"),
        )
        variance = None if source_spend is None else internal_campaign - source_spend

        status = "reconciled"
        if unallocated < Decimal("0"):
            status = "invalid_ad_spend_exceeds_campaign"
        elif unallocated > Decimal("0"):
            status = "unallocated_campaign_spend_present"
        if variance is not None and variance != Decimal("0"):
            status = f"{status}_with_source_variance"

        return {
            "campaign_allocation_id": campaign_allocation_id,
            "campaign_id": alloc.campaign_id,
            "currency": alloc.currency,
            "internal_campaign_spend": internal_campaign,
            "internal_ads_spend": internal_ads,
            "unallocated_campaign_spend": unallocated,
            "source_spend": source_spend,
            "source_variance": variance,
            "status": status,
            "is_reconciled": unallocated == Decimal("0")
            and (variance is None or variance == Decimal("0")),
        }

    # ------------------------------------------------------------------
    # Leituras auxiliares
    # ------------------------------------------------------------------

    def get_pool(self, budget_pool_id: str) -> BudgetPool:
        pool = self._pools.get(budget_pool_id)
        if not pool:
            raise KeyError(f"Envelope {budget_pool_id} não encontrado.")
        return pool

    def get_plan(self, budget_plan_id: str) -> BudgetPlan:
        plan = self._plans.get(budget_plan_id)
        if not plan:
            raise KeyError(f"Plano {budget_plan_id} não encontrado.")
        return plan

    def get_campaign_allocation(self, allocation_id: str) -> CampaignBudgetAllocation:
        allocation = self._campaign_allocations.get(allocation_id)
        if not allocation:
            raise KeyError(f"Alocação {allocation_id} não encontrada.")
        return allocation

    def get_ad_allocation(self, allocation_id: str) -> AdBudgetAllocation:
        allocation = self._ad_allocations.get(allocation_id)
        if not allocation:
            raise KeyError(f"Subalocação {allocation_id} não encontrada.")
        return allocation

    def list_pools(self, workspace_id: str | None = None) -> list[BudgetPool]:
        pools = list(self._pools.values())
        if workspace_id is not None:
            pools = [pool for pool in pools if pool.workspace_id == workspace_id]
        return pools

    def list_plans(self, budget_pool_id: str | None = None) -> list[BudgetPlan]:
        plans = list(self._plans.values())
        if budget_pool_id is not None:
            plans = [plan for plan in plans if plan.budget_pool_id == budget_pool_id]
        return plans

    def list_campaign_allocations(
        self, budget_plan_id: str | None = None, campaign_id: str | None = None
    ) -> list[CampaignBudgetAllocation]:
        allocations = list(self._campaign_allocations.values())
        if budget_plan_id is not None:
            allocations = [a for a in allocations if a.budget_plan_id == budget_plan_id]
        if campaign_id is not None:
            allocations = [a for a in allocations if a.campaign_id == campaign_id]
        return allocations

    def list_ad_allocations(
        self, campaign_allocation_id: str | None = None
    ) -> list[AdBudgetAllocation]:
        allocations = list(self._ad_allocations.values())
        if campaign_allocation_id is not None:
            allocations = [
                a for a in allocations if a.campaign_allocation_id == campaign_allocation_id
            ]
        return allocations

    def list_spend_records(
        self, campaign_allocation_id: str | None = None
    ) -> list[AdSpendRecord]:
        records = list(self._spend_records)
        if campaign_allocation_id is not None:
            records = [
                record for record in records if record.campaign_allocation_id == campaign_allocation_id
            ]
        return records

    def get_ledger(self, budget_pool_id: str | None = None) -> list[BudgetLedgerEntry]:
        entries = list(self._ledger)
        if budget_pool_id is not None:
            entries = [entry for entry in entries if entry.budget_pool_id == budget_pool_id]
        return entries

    # ------------------------------------------------------------------
    # Internos
    # ------------------------------------------------------------------

    def _append_ledger(self, entry: BudgetLedgerEntry) -> None:
        self._ledger.append(replace(entry, created_by=current_budget_actor()))

    def _remember_idempotency(self, key: str, entity_id: str) -> None:
        self._seen_idempotency_keys.add(key)
        self._idempotency_index[key] = entity_id

    def _find_campaign_allocation(
        self, budget_plan_id: str, campaign_id: str
    ) -> CampaignBudgetAllocation | None:
        return next(
            (
                allocation
                for allocation in self._campaign_allocations.values()
                if allocation.budget_plan_id == budget_plan_id
                and allocation.campaign_id == campaign_id
                and allocation.status == "active"
            ),
            None,
        )

    def _campaign_suballocated(self, campaign_allocation_id: str) -> Decimal:
        return sum(
            (
                allocation.allocated_amount
                for allocation in self._ad_allocations.values()
                if allocation.campaign_allocation_id == campaign_allocation_id
                and allocation.status == "active"
            ),
            Decimal("0"),
        )

    def _campaign_spend(self, campaign_allocation_id: str) -> Decimal:
        return sum(
            (
                record.amount
                for record in self._spend_records
                if record.campaign_allocation_id == campaign_allocation_id
            ),
            Decimal("0"),
        )

    def _ad_spend(self, ad_allocation_id: str) -> Decimal:
        return sum(
            (
                record.amount
                for record in self._spend_records
                if record.ad_allocation_id == ad_allocation_id
            ),
            Decimal("0"),
        )

    def _latest_approved_plan(self, budget_pool_id: str) -> BudgetPlan | None:
        plans = [
            plan
            for plan in self._plans.values()
            if plan.budget_pool_id == budget_pool_id and plan.status == "approved"
        ]
        if not plans:
            return None
        return max(plans, key=lambda plan: plan.version)

    @staticmethod
    def _build_pacing(
        *,
        allocated: Decimal,
        spend: Decimal,
        period_start: date | None,
        period_end: date | None,
        as_of: date | None,
    ) -> BudgetPacing:
        if allocated <= Decimal("0"):
            return BudgetPacing(status="no_allocation")
        if period_start is None or period_end is None or period_end < period_start:
            return BudgetPacing(status="period_unavailable")

        today = as_of or date.today()
        total_days = (period_end - period_start).days + 1
        elapsed = (today - period_start).days + 1
        if elapsed <= 0:
            return BudgetPacing(
                status="not_started",
                elapsed_days=0,
                total_days=total_days,
            )

        elapsed = min(elapsed, total_days)
        expected = allocated * Decimal(elapsed) / Decimal(total_days)
        pacing = (spend / expected) * Decimal("100") if expected > Decimal("0") else None
        projected = spend * Decimal(total_days) / Decimal(elapsed) if elapsed > 0 else None

        return BudgetPacing(
            status="available",
            elapsed_days=elapsed,
            total_days=total_days,
            expected_spend_to_date=expected,
            pacing_percent=pacing,
            projected_spend=projected,
            projected_over_allocation=(projected is not None and projected > allocated),
        )
