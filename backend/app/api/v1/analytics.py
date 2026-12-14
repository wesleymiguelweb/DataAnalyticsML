"""Rotas do motor unificado de análises (descritiva, exploratória, diagnóstica, preditiva).

Nenhuma rota aceita SQL, código ou caminho de arquivo. Templates vêm do catálogo
`metrics/analysis_catalog.yml`; filtros são allowlisted.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from backend.app.analytics import sales_completeness
from backend.app.analytics.account_health import build_account_health
from backend.app.analytics.account_trend import build_account_trend
from backend.app.analytics.ad_profitability import build_ad_profitability
from backend.app.analytics.admin_overview import (
    DECISION_IDS,
    build_admin_overview,
    decision_period_key,
)
from backend.app.analytics.analysis_engine import (
    ADDITIVE_METRICS,
    QUICK_DIMENSIONS,
    QUICK_METRICS,
    MixedCurrencyError,
    UnknownDimensionError,
    UnknownMetricError,
    UnknownTemplateError,
    available_templates,
    run_analysis,
    run_quick_analysis,
)
from backend.app.analytics.business_intelligence import build_business_intelligence
from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.conversion_funnel import build_campaign_tree, build_conversion_funnel
from backend.app.analytics.deviation_analysis import build_deviation_report
from backend.app.analytics.diagnostic_service import AnalysisRepository
from backend.app.analytics.financial_overview import build_financial_overview
from backend.app.analytics.forecast import ForecastError, build_forecast
from backend.app.analytics.imported_facts import summarize_imported_facts
from backend.app.analytics.indicator_review import build_indicator_review
from backend.app.analytics.order_dre import build_order_dre, trim_for_screen
from backend.app.analytics.period_dre import build_period_dre
from backend.app.analytics.planning_context import load_planning
from backend.app.analytics.source_reconciliation import build_source_reconciliation
from backend.app.analytics.story import period_story
from backend.app.analytics.visuals import METRIC_LABELS, METRIC_UNITS, ROUTINE_QUESTIONS
from backend.app.company.profile import CompanyProfile
from backend.app.core.auth import Principal, authorize_workspace, get_principal
from backend.app.core.events import publish
from backend.app.core.masking import mask_payload
from backend.app.core.request_scope import current_period
from backend.app.core.security import masking_enabled

ORDER_DRE_TABLE_LIMIT = 300
ORDER_DRE_SKU_LIMIT = 100

router = APIRouter(prefix="/api/v1/analytics", tags=["analytics"])


def _with_mask(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    """Aplica o mascaramento no servidor, independente de cabeçalho do cliente."""
    _explain_ads_outside_period(request, payload)
    return mask_payload(payload) if masking_enabled(request) else payload


ADS_MISSING_TITLE = "Sem base de Ads publicada"


def _explain_ads_outside_period(request: Request, payload: dict[str, Any]) -> None:
    """Troca "sem base de Ads" por "Ads fora do período" quando há relatório publicado que não cabe no recorte.

    Sem isso, escolher "últimos 7 dias" com um relatório mensal de Ads fazia as telas dizerem que não
    existe base de Ads, o que leva a pessoa a importar de novo um arquivo que já está publicado.
    """
    explicit = request.query_params.get("date_from") or request.query_params.get("date_to")
    store = getattr(request.app.state, "local_store", None)
    if (current_period() is None and not explicit) or store is None or not hasattr(store, "list_ads_report_periods"):
        return
    periods = store.list_ads_report_periods(
        request.query_params.get("workspace_id", "ws_principal"),
        request.query_params.get("profile_id", "loja_oficial"),
    )
    if not periods:
        return

    def br(iso: str) -> str:
        return f"{iso[8:10]}/{iso[5:7]}/{iso[0:4]}"

    spans = ", ".join(f"{br(p['period_start'])} a {br(p['period_end'])}" for p in periods)
    text = (
        f"Há relatório de Ads publicado ({spans}), mas o período dele não cabe inteiro no recorte escolhido; "
        "o gasto não é repartido por dia. Para ver Ads, escolha \"Período dos Ads\" no seletor do topo."
    )

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            if node.get("title") == ADS_MISSING_TITLE:
                node["title"] = "Ads publicados fora deste período"
                for field in ("observation", "evidence"):
                    if field in node:
                        node[field] = text
            if node.get("missing_reason") == "Sem base de Ads publicada.":
                node["missing_reason"] = text
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(payload)


class AnalysisRunRequest(BaseModel):
    template_id: str = Field(min_length=1, max_length=80)
    grain: Literal["account", "sku", "campaign", "ad"] = "sku"
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str = Field(default="America/Sao_Paulo", max_length=64)
    sku: str | None = Field(default=None, max_length=120)
    campaign_id: str | None = Field(default=None, max_length=120)
    ad_id: str | None = Field(default=None, max_length=120)
    profile_id: str | None = Field(default=None, max_length=120)
    workspace_id: str = Field(default="ws_principal", min_length=1, max_length=120)


class QuickAnalysisRequest(BaseModel):
    dimension: Literal["account", "sku", "campaign", "ad"] = "sku"
    metric_id: str = Field(min_length=1, max_length=80)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str = Field(default="America/Sao_Paulo", max_length=64)
    sku: str | None = Field(default=None, max_length=120)
    campaign_id: str | None = Field(default=None, max_length=120)
    ad_id: str | None = Field(default=None, max_length=120)
    profile_id: str | None = Field(default=None, max_length=120)
    workspace_id: str = Field(default="ws_principal", min_length=1, max_length=120)
    date_from: date | None = None
    date_to: date | None = None
    top_n: int = Field(default=10, ge=1, le=50)


class DecisionStatusRequest(BaseModel):
    status: Literal["open", "done", "ignored"]
    note: str | None = Field(default=None, max_length=500)
    period_from: date | None = None
    period_to: date | None = None


class WeeklyNoteRequest(BaseModel):
    note: str = Field(min_length=1, max_length=2000)
    week_start: date
    campaign: str | None = Field(default=None, max_length=120)


def _repository(request: Request) -> AnalysisRepository:
    repository = getattr(request.app.state, "analysis_repo", None)
    if repository is None:
        raise HTTPException(status_code=503, detail="Repositório de análises indisponível.")
    return repository


@router.get("/imported-summary")
def imported_summary(
    request: Request,
    dataset_type: Literal["order_items", "product_ads"] = "order_items",
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    fingerprint = store.data_fingerprint() if store is not None else "none"
    cache_key = f"analytics:imported:{workspace_id}:{dataset_type}:{fingerprint}"
    cached = store.get_cache(cache_key) if store is not None else None
    if cached is not None:
        result = cached
    else:
        rows = store.list_silver_facts(workspace_id, dataset_type) if store is not None else []
        result = summarize_imported_facts(rows, dataset_type)
        if store is not None:
            store.set_cache(cache_key, result)
    return mask_payload(result) if masking_enabled(request) else result


@router.get("/deviations")
def get_deviations(
    request: Request,
    dimension: Literal["sku", "campaign", "listing_type"] = "sku",
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    repository = _repository(request)
    profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    store = getattr(request.app.state, "local_store", None)
    fingerprint = store.data_fingerprint() if store is not None else "none"
    cache_key = f"analytics:deviations:{workspace_id}:{dimension}:{fingerprint}"
    cached = store.get_cache(cache_key) if store is not None else None
    if cached is not None:
        result = cached
    else:
        result = build_deviation_report(
            repository.get_all(workspace_id=workspace_id), dimension=dimension, profile=profile,
            planning=load_planning(store, workspace_id=workspace_id),
        )
        imported = {}
        for dataset_type in ("order_items", "product_ads"):
            rows = store.list_silver_facts(workspace_id, dataset_type) if store is not None else []
            imported[dataset_type] = summarize_imported_facts(rows, dataset_type)
        result["imported"] = {
            **imported,
            "note": "Bases publicadas não são somadas às análises manuais.",
        }
        if store is not None:
            store.set_cache(cache_key, result)
    return mask_payload(result) if masking_enabled(request) else result


@router.get("/order-dre")
def get_order_dre(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: date | None = None,
    date_to: date | None = None,
    include_manual_cogs: bool = True,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    scope = current_period()
    if date_from is None and date_to is None and scope is not None:
        date_from, date_to = scope.date_from, scope.date_to
    rows = store.list_order_facts_for_analysis(
        workspace_id,
        profile_id=profile_id,
        date_from=date_from.isoformat() if date_from else None,
        date_to=date_to.isoformat() if date_to else None,
    )
    manual = (
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id)
        if include_manual_cogs
        else []
    )
    result = build_order_dre(
        rows,
        manual,
        workspace_id=workspace_id,
        profile_id=profile_id,
        include_manual_cogs=include_manual_cogs,
        date_from=date_from,
        date_to=date_to,
    )
    result["available_period"] = store.get_silver_fact_date_range(
        workspace_id, "order_items", profile_id
    ) or {"from": None, "to": None}
    trim_for_screen(result, orders_limit=ORDER_DRE_TABLE_LIMIT, skus_limit=ORDER_DRE_SKU_LIMIT)
    if result.get("mixed_currency"):
        raise HTTPException(
            status_code=409,
            detail={"message": "Moedas diferentes publicadas no mesmo escopo.", "currencies": [result.get("currency_code")]},
        )
    return _with_mask(request, result)


@router.get("/period-dre")
def get_period_dre(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    granularity: Literal["month", "quarter", "year"] = "month",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """DRE gerencial mensal, trimestral ou anual com comparativo entre períodos."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    return _with_mask(request, build_period_dre(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id),
        profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        general_costs=store.list_general_costs(workspace_id, profile_id),
        sales_evidence=sales_completeness.evidence(store, workspace_id, profile_id),
        granularity=granularity,
    ))


@router.get("/account-trend")
def get_account_trend(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    base: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    target: str | None = Query(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Evolução da conta mês a mês (relatório de desempenho dos produtos) e decomposição da variação."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return _with_mask(request, build_account_trend(store, workspace_id=workspace_id, profile_id=profile_id,
                                                   base=base, target=target))


@router.get("/business-intelligence")
def get_business_intelligence(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Inteligência comercial: faturamento por mês, concentração, vazamentos e foco, com o que falta declarado."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return _with_mask(request, build_business_intelligence(store, workspace_id=workspace_id, profile_id=profile_id))


@router.get("/period-story")
def get_period_story(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """História do período: narrativa por regra sobre a evolução da conta, a inteligência comercial e a conferência de fontes já calculadas."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return _with_mask(request, period_story(store, workspace_id=workspace_id, profile_id=profile_id))


@router.get("/source-reconciliation")
def get_source_reconciliation(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Conferência de fontes: onde os relatórios do Mercado Livre divergem entre si e por quê."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return _with_mask(request, build_source_reconciliation(store, workspace_id=workspace_id, profile_id=profile_id))


@router.get("/account-health")
def get_account_health(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    rows = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id)
    return _with_mask(request, build_account_health(rows, workspace_id=workspace_id, profile_id=profile_id))


@router.get("/ad-profitability")
def get_ad_profitability(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: str | None = None,
    date_to: str | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    ad_facts = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, start_date=date_from, end_date=date_to)
    order_facts = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id, date_from=date_from, date_to=date_to)
    return _with_mask(request, build_ad_profitability(ad_facts, order_facts, workspace_id=workspace_id, profile_id=profile_id, date_from=date_from, date_to=date_to))


def _filter_facts_by_date(
    facts: list[dict[str, Any]], date_from: str | None, date_to: str | None
) -> list[dict[str, Any]]:
    """Filtra fatos publicados pela coluna `fact_date` (ISO), sem ler o payload."""
    selected: list[dict[str, Any]] = []
    for fact in facts:
        fact_date = str(fact.get("fact_date") or "")
        if (date_from or date_to) and not fact_date:
            continue
        if date_from and fact_date and fact_date < date_from:
            continue
        if date_to and fact_date and fact_date > date_to:
            continue
        selected.append(fact)
    return selected


def _has_period_facts(facts: list[dict[str, Any]]) -> bool:
    for fact in facts:
        start = fact.get("period_start")
        end = fact.get("period_end")
        if start and end and str(start)[:10] != str(end)[:10]:
            return True
    return False


def _load_ads_facts(
    store: Any,
    *,
    workspace_id: str,
    profile_id: str,
    date_from: str | None,
    date_to: str | None,
) -> tuple[list[dict[str, Any]], str]:
    """Fatos de Ads com fonte declarada.

    Preferência para os fatos nativos persistidos. A origem escolhida é
    devolvida para ser exibida ao usuário e distingue observação diária de
    total agregado por período — um total nunca é apresentado como dia.
    """
    native_period = store.get_ads_metric_date_range(workspace_id, profile_id)
    if native_period:
        native = store.list_ads_metrics(
            workspace_id=workspace_id,
            profile_id=profile_id,
            start_date=date_from,
            end_date=date_to,
        )
        return native, "ads_period" if _has_period_facts(native) else "ads_daily"
    imported = _filter_facts_by_date(
        store.list_silver_facts(
            workspace_id, "product_ads", limit=50000, profile_id=profile_id
        ),
        date_from,
        date_to,
    )
    return imported, "imported_product_ads"


@router.get("/cockpit")
def get_cockpit(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    granularity: Literal["week", "month"] | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Cockpit de Product Ads: KPIs, série, destaques, funil e árvore de campanhas.

    Sem `granularity`, a leitura mensal é escolhida quando os fatos só existem
    como totais de período; caso contrário, semanal.
    """
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    scope = current_period()
    if date_from is None and date_to is None and scope is not None:
        date_from, date_to = scope.iso_from, scope.iso_to
    ad_facts, ads_source = _load_ads_facts(
        store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    selected_granularity = granularity or (
        "month" if ads_source == "ads_period" else "week"
    )
    order_facts = _filter_facts_by_date(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        date_from,
        date_to,
    )
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    company_profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    profit_report = build_period_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        ad_facts,
        company_profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        general_costs=store.list_general_costs(workspace_id, profile_id),
        sales_evidence=sales_completeness.evidence(store, workspace_id, profile_id),
        granularity="month",
    )
    return _with_mask(request, build_cockpit(
        ad_facts,
        order_facts,
        manual,
        workspace_id=workspace_id,
        profile_id=profile_id,
        granularity=selected_granularity,
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
        sales_coverage=store.get_order_lines_date_range(workspace_id, profile_id),
        profit_report=profit_report,
    ))


@router.get("/financial-overview")
def get_financial_overview(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: str | None = None,
    date_to: str | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Leitura financeira da tela inicial: cinco blocos, todos apurados no backend."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    ad_facts, ads_source = _load_ads_facts(
        store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    order_facts = _filter_facts_by_date(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        date_from,
        date_to,
    )
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    company_profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    profit_report = build_period_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        ad_facts,
        company_profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        general_costs=store.list_general_costs(workspace_id, profile_id),
        sales_evidence=sales_completeness.evidence(store, workspace_id, profile_id),
        granularity="month",
    )
    cockpit = build_cockpit(
        ad_facts,
        order_facts,
        manual,
        workspace_id=workspace_id,
        profile_id=profile_id,
        granularity="month",
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
        sales_coverage=store.get_order_lines_date_range(workspace_id, profile_id),
        profit_report=profit_report,
    )
    dre = build_order_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        workspace_id=workspace_id,
        profile_id=profile_id,
    )
    return _with_mask(request, build_financial_overview(
        cockpit,
        dre,
        workspace_id=workspace_id,
        profile_id=profile_id,
    ))


def _whole_months(date_from: date | None, date_to: date | None) -> bool:
    """O período começa no dia 1º e termina no último dia de um mês."""
    if date_from is None or date_to is None or date_from.day != 1:
        return False
    return (date_to + timedelta(days=1)).day == 1


@router.get("/admin-overview")
def get_admin_overview(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: date | None = None,
    date_to: date | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Mesa de decisão: CMV, fluxo operacional e o que falta para decidir."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    scope = current_period()
    if date_from is None and date_to is None and scope is not None:
        date_from, date_to = scope.date_from, scope.date_to
    date_from_text = date_from.isoformat() if date_from else None
    date_to_text = date_to.isoformat() if date_to else None
    ad_facts, ads_source = _load_ads_facts(
        store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from_text,
        date_to=date_to_text,
    )
    order_facts = _filter_facts_by_date(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        date_from_text,
        date_to_text,
    )
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    company_profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    order_dre = build_order_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    cockpit = build_cockpit(
        ad_facts,
        order_facts,
        manual,
        workspace_id=workspace_id,
        profile_id=profile_id,
        granularity="week",
        date_from=date_from_text,
        date_to=date_to_text,
        ads_source=ads_source,
        sales_coverage=store.get_order_lines_date_range(workspace_id, profile_id),
    )
    if (cockpit.get("kpis") or {}).get("spend") is None and _whole_months(date_from, date_to):
        # Relatório de Ads mensal não entra em baldes semanais: o total do período vem da visão mensal,
        # o mesmo número do Resumo e do Funil por mês. As semanas continuam sem o gasto mensal.
        monthly = build_cockpit(
            ad_facts, order_facts, manual, workspace_id=workspace_id, profile_id=profile_id,
            granularity="month", date_from=date_from_text, date_to=date_to_text, ads_source=ads_source,
            sales_coverage=store.get_order_lines_date_range(workspace_id, profile_id),
        )
        if (monthly.get("kpis") or {}).get("spend") is not None:
            cockpit = {**cockpit, "kpis": monthly["kpis"], "revenue_split": monthly["revenue_split"]}
    period_from_text = (order_dre.get("period") or {}).get("from") or (
        cockpit.get("period") or {}
    ).get("from")
    period_to_text = (order_dre.get("period") or {}).get("to") or (
        cockpit.get("period") or {}
    ).get("to")
    decision_statuses = store.list_decision_status(
        workspace_id,
        profile_id,
        decision_period_key(period_from_text, period_to_text),
    )
    return _with_mask(request, build_admin_overview(
        order_dre,
        cockpit,
        company_profile=company_profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        decision_statuses=decision_statuses,
    ))


@router.patch("/admin-overview/decisions/{decision_id}")
def update_admin_decision(
    decision_id: str,
    payload: DecisionStatusRequest,
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Registra o andamento de uma decisão no período exibido pelo administrador."""
    authorize_workspace(request, workspace_id, principal)
    if decision_id not in DECISION_IDS:
        raise HTTPException(status_code=404, detail="Decisão desconhecida.")
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store.set_decision_status(
        workspace_id=workspace_id,
        profile_id=profile_id,
        period_key=decision_period_key(payload.period_from, payload.period_to),
        decision_id=decision_id,
        status=payload.status,
        note=payload.note,
        updated_by=principal.operator_id,
    )


def _week_bounds(reference: date | None) -> tuple[date, date]:
    base = reference or datetime.now(UTC).date()
    start = base - timedelta(days=base.weekday())
    return start, start + timedelta(days=6)


@router.get("/weekly-notes")
def get_weekly_notes(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    week_start: date | None = None,
    limit: int = 30,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Diário semanal de ajustes: notas append-only por workspace/perfil/semana."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    start, end = _week_bounds(week_start)
    notes = store.list_weekly_notes(
        workspace_id,
        profile_id,
        week_start=start.isoformat(),
        limit=limit,
    )
    return {
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "week_start": start.isoformat(),
        "week_end": end.isoformat(),
        "notes": notes,
        "count": len(notes),
        "generated_at": datetime.now(UTC).isoformat(),
        "scope_note": (
            "As notas registram o que foi ajustado e por quê. Elas não alteram "
            "campanhas, preços, estoque ou orçamentos e não substituem os fatos "
            "financeiros."
        ),
    }


@router.post("/weekly-notes", status_code=201)
def create_weekly_note(
    payload: WeeklyNoteRequest,
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Anexa uma nota ao diário da semana; o histórico nunca é sobrescrito."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    start, end = _week_bounds(payload.week_start)
    note_text = payload.note.strip()
    if not note_text:
        raise HTTPException(status_code=422, detail="A nota não pode ficar vazia.")
    campaign = (payload.campaign or "").strip() or None
    return store.append_weekly_note(
        workspace_id=workspace_id,
        profile_id=profile_id,
        week_start=start.isoformat(),
        week_end=end.isoformat(),
        campaign=campaign,
        note=note_text,
        author=principal.operator_id,
    )


@router.get("/indicator-review")
def get_indicator_review(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    weeks: int = 4,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Histórico semanal, metas, referências e visão Ads × loja inteira."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    limit = max(1, min(weeks, 12))
    ad_facts, ads_source = _load_ads_facts(
        store, workspace_id=workspace_id, profile_id=profile_id,
        date_from=None, date_to=None,
    )
    order_facts = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id)
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    company_profile = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    period_report = build_period_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        ad_facts,
        company_profile,
        workspace_id=workspace_id,
        profile_id=profile_id,
        general_costs=store.list_general_costs(workspace_id, profile_id),
        sales_evidence=sales_completeness.evidence(store, workspace_id, profile_id),
        granularity="month",
    )
    cockpit = build_cockpit(
        ad_facts,
        order_facts,
        manual,
        workspace_id=workspace_id,
        profile_id=profile_id,
        granularity="week",
        ads_source=ads_source,
        sales_coverage=store.get_order_lines_date_range(workspace_id, profile_id),
        profit_report=period_report,
    )
    targets = store.list_records("targets", "workspace_id = ?", (workspace_id,))
    guardrails = store.list_records("guardrails", "workspace_id = ?", (workspace_id,))
    order_dre = build_order_dre(
        order_facts,
        store.list_manual_cost_entries(workspace_id, profile_id=profile_id),
        workspace_id=workspace_id,
        profile_id=profile_id,
    )
    return _with_mask(request, build_indicator_review(
        cockpit, period_report, targets, guardrails,
        weeks=limit, ad_facts=ad_facts, order_dre=order_dre,
    ))


@router.get("/conversion-funnel")
def get_conversion_funnel(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: str | None = None,
    date_to: str | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Funil de conversao: impressoes -> cliques -> pedidos atribuidos -> receita."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    ad_facts, ads_source = _load_ads_facts(
        store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    order_facts = _filter_facts_by_date(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        date_from,
        date_to,
    )
    native_period = store.get_ads_metric_date_range(workspace_id, profile_id)
    imported_period = store.get_silver_fact_date_range(
        workspace_id, "product_ads", profile_id
    )
    sales_period = store.get_silver_fact_date_range(
        workspace_id, "order_items", profile_id
    )
    selected_source_period = native_period or imported_period
    available_period = selected_source_period or sales_period or {"from": None, "to": None}
    result = build_conversion_funnel(
        ad_facts,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
    )
    result["available_period"] = available_period
    result["ads_source_period"] = selected_source_period or {"from": None, "to": None}
    result["sales_source_period"] = sales_period or {"from": None, "to": None}
    return _with_mask(request, result)


@router.get("/campaign-tree")
def get_campaign_tree(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    date_from: str | None = None,
    date_to: str | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Arvore campanha -> grupo -> anuncio com economia e acao sugerida."""
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    ad_facts, ads_source = _load_ads_facts(
        store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
    )
    order_facts = _filter_facts_by_date(
        store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id),
        date_from,
        date_to,
    )
    return _with_mask(request, build_campaign_tree(
        ad_facts,
        order_facts,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=date_from,
        date_to=date_to,
        ads_source=ads_source,
    ))


@router.get("/forecast")
def get_forecast(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    metric: Literal["units_sold", "net_revenue", "ads_spend"] = "units_sold",
    grain: Literal["account", "sku"] = "account",
    sku: str | None = None,
    horizon: int = 7,
    date_from: date | None = None,
    date_to: date | None = None,
    ads_grain: Literal["aggregate_profile", "campaign", "ad_group", "ad"] | None = None,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Série diária e previsão com validação walk-forward, cobertura e motivo."""

    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    try:
        result = build_forecast(
            store,
            workspace_id=workspace_id,
            profile_id=profile_id,
            metric=metric,
            grain=grain,
            sku=sku,
            horizon=horizon,
            date_from=date_from,
            date_to=date_to,
            ads_grain=ads_grain,
        )
    except ForecastError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    analysis_id = f"forecast-{result['fingerprint'][:16]}"
    result["analysis_id"] = analysis_id
    result["analysis_type"] = "predictive"
    result["template_id"] = (
        "ads_budget_pacing_forecast" if metric == "ads_spend" else "sku_demand_forecast"
    )
    result["workspace_id"] = workspace_id
    result["query_fingerprint"] = result["fingerprint"]
    store.save_analysis_run(analysis_id, result)
    if result["status"] == "ok":
        publish("analysis.run.finished", {
            "analysis_id": analysis_id,
            "analysis_type": "predictive",
            "template_id": result["template_id"],
        })
    return _with_mask(request, result)


@router.get("/templates")
def list_templates() -> dict:
    return {"items": available_templates(), "routine_questions": ROUTINE_QUESTIONS}


DIMENSION_LABELS = {
    "account": "Visão Geral",
    "sku": "SKU",
    "campaign": "Campanha",
    "ad": "Anúncio",
}


@router.get("/quick/options")
def quick_options() -> dict:
    """Dimensões e métricas permitidas para a análise 80/20 self-service."""
    return {
        "dimensions": [
            {"id": dimension, "label": DIMENSION_LABELS.get(dimension, dimension)}
            for dimension in QUICK_DIMENSIONS
        ],
        "metrics": [
            {
                "metric_id": metric_id,
                "label": METRIC_LABELS.get(metric_id, metric_id),
                "unit": METRIC_UNITS.get(metric_id, "ratio"),
                "kind": "additive" if metric_id in ADDITIVE_METRICS else "ratio",
            }
            for metric_id in QUICK_METRICS
        ],
    }


@router.post("/quick", status_code=201)
def execute_quick_analysis(request: Request, payload: QuickAnalysisRequest) -> dict:
    """Ranking, participação, comparação e acumulado sem SQL livre."""
    authorize_workspace(request, payload.workspace_id)
    repository = _repository(request)
    filters = {
        key: value
        for key, value in {
            "sku": payload.sku,
            "campaign_id": payload.campaign_id,
            "ad_id": payload.ad_id,
            "profile_id": payload.profile_id,
        }.items()
        if value is not None
    }
    try:
        run = run_quick_analysis(
            repository.get_all(workspace_id=payload.workspace_id),
            dimension=payload.dimension,
            metric_id=payload.metric_id,
            currency=payload.currency.upper() if payload.currency else None,
            filters=filters,
            date_from=payload.date_from,
            date_to=payload.date_to,
            top_n=payload.top_n,
            timezone_name=payload.timezone,
        )
    except (UnknownDimensionError, UnknownMetricError) as error:
        raise HTTPException(
            status_code=422,
            detail={"message": str(error), "allowed": error.allowed},
        ) from error
    except MixedCurrencyError as error:
        raise HTTPException(
            status_code=409,
            detail={"message": str(error), "currencies": error.currencies},
        ) from error

    runs = getattr(request.app.state, "analysis_runs", None)
    if runs is None:
        runs = {}
        request.app.state.analysis_runs = runs
    run["workspace_id"] = payload.workspace_id
    runs[run["analysis_id"]] = run
    store = getattr(request.app.state, "local_store", None)
    if store is not None:
        store.save_analysis_run(run["analysis_id"], run)
    publish("analysis.run.finished", {
        "analysis_id": run["analysis_id"],
        "analysis_type": run["analysis_type"],
        "template_id": run["template_id"],
    })
    return run


@router.post("/run", status_code=201)
def execute_analysis(request: Request, payload: AnalysisRunRequest) -> dict:
    authorize_workspace(request, payload.workspace_id)
    repository = _repository(request)
    filters = {
        key: value
        for key, value in {
            "sku": payload.sku,
            "campaign_id": payload.campaign_id,
            "ad_id": payload.ad_id,
            "profile_id": payload.profile_id,
        }.items()
        if value is not None
    }
    forecast_result = None
    if payload.template_id in {"sku_demand_forecast", "ads_budget_pacing_forecast"}:
        store = getattr(request.app.state, "local_store", None)
        if store is not None:
            if payload.template_id == "sku_demand_forecast" and not payload.sku:
                forecast_result = {
                    "status": "insufficient_history",
                    "reason": "Informe o SKU para prever a demanda.",
                }
            else:
                try:
                    forecast_result = build_forecast(
                        store,
                        workspace_id=payload.workspace_id,
                        profile_id=payload.profile_id or "loja_oficial",
                        metric=(
                            "units_sold"
                            if payload.template_id == "sku_demand_forecast"
                            else "ads_spend"
                        ),
                        grain=(
                            "sku"
                            if payload.template_id == "sku_demand_forecast"
                            else "account"
                        ),
                        sku=payload.sku,
                        horizon=(
                            28
                            if payload.template_id == "sku_demand_forecast"
                            else 7
                        ),
                    )
                except ForecastError as error:
                    forecast_result = {
                        "status": "insufficient_history",
                        "reason": str(error),
                    }
    try:
        run = run_analysis(
            repository.get_all(workspace_id=payload.workspace_id),
            template_id=payload.template_id,
            grain=payload.grain,
            currency=payload.currency.upper() if payload.currency else None,
            filters=filters,
            timezone_name=payload.timezone,
            planning=load_planning(
                getattr(request.app.state, "local_store", None),
                workspace_id=payload.workspace_id,
            ),
            forecast_result=forecast_result,
        )
    except UnknownTemplateError as error:
        raise HTTPException(
            status_code=422,
            detail={"message": str(error), "allowed": error.allowed},
        ) from error
    except MixedCurrencyError as error:
        raise HTTPException(
            status_code=409,
            detail={"message": str(error), "currencies": error.currencies},
        ) from error

    runs = getattr(request.app.state, "analysis_runs", None)
    if runs is None:
        runs = {}
        request.app.state.analysis_runs = runs
    run["workspace_id"] = payload.workspace_id
    runs[run["analysis_id"]] = run
    store = getattr(request.app.state, "local_store", None)
    if store is not None:
        store.save_analysis_run(run["analysis_id"], run)
    publish("analysis.run.finished", {
        "analysis_id": run["analysis_id"],
        "analysis_type": run["analysis_type"],
        "template_id": run["template_id"],
    })
    return run


@router.get("/runs")
def list_runs(
    request: Request,
    limit: int = 50,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    authorize_workspace(request, workspace_id, principal)
    store = getattr(request.app.state, "local_store", None)
    items = store.list_analysis_runs(limit * 10) if store is not None else []
    items = [item for item in items if item.get("workspace_id", "ws_principal") == workspace_id][:limit]
    if not items:
        items = [
            item for item in (getattr(request.app.state, "analysis_runs", {}) or {}).values()
            if item.get("workspace_id", "ws_principal") == workspace_id
        ][:limit]
    return {"items": items, "count": len(items)}


@router.get("/runs/{run_id}")
def get_run(
    request: Request,
    run_id: str,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict:
    authorize_workspace(request, workspace_id, principal)
    runs = getattr(request.app.state, "analysis_runs", {}) or {}
    run = runs.get(run_id)
    if run is None:
        store = getattr(request.app.state, "local_store", None)
        run = store.get_analysis_run(run_id) if store is not None else None
    if run is None:
        raise HTTPException(status_code=404, detail="Execução de análise não encontrada.")
    if run.get("workspace_id", "ws_principal") != workspace_id:
        raise HTTPException(status_code=404, detail="Execução de análise não encontrada.")
    return run
