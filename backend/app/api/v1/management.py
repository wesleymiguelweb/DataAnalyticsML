"""Rotas da leitura de gestão: resumo do período e verba × gasto de Ads."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

from backend.app.analytics import (
    brand_budget,
    brand_plan,
    campaign_diagnosis,
    cpc_control,
    dashboard,
    general_costs,
    management,
    projection_service,
    routine,
    sales_completeness,
    sku_costs,
    story,
    weekly_indicators,
    weekly_indicators_service,
)
from backend.app.analytics.order_dre import _manual_cost_timeline
from backend.app.analytics.product_calculator import (
    InvalidCalculatorInput,
    calculate_ad_minimum_roas,
)
from backend.app.company.profile import CompanyProfile
from backend.app.core.auth import Principal, authorize_workspace, get_principal, require_role
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import current_period
from backend.app.planning.service import (
    PlanningValidationError,
    approve_manual_entry,
    create_manual_entry,
)

router = APIRouter(prefix="/api/v1/management", tags=["management"])
MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if not isinstance(store, LocalStore):
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


@router.get("/summary")
def management_summary(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Resumo do período escolhido no topo (ou do mês da última venda) contra o período anterior."""
    authorize_workspace(request, workspace_id, principal)
    company = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    return management.summary(
        _store(request), period=current_period(), workspace_id=workspace_id, profile_id=profile_id,
        company_profile=company,
    )


@router.get("/dashboard")
def get_seller_dashboard(
    request: Request,
    month: str | None = None,
    brand: str | None = None,
    campaign: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Painel do vendedor: KPIs, barras por campanha, tendência por bloco e tabela por marca do mês."""
    authorize_workspace(request, workspace_id, principal)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    return dashboard.build_dashboard(
        _store(request), workspace_id=workspace_id, profile_id=profile_id,
        month=month, brand=brand.strip() if brand else None, campaign=campaign.strip() if campaign else None,
    )


@router.get("/sales-completeness")
def get_sales_completeness(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Dias cobertos pelos lotes de vendas e a conferência com o relatório de desempenho do Mercado Livre."""
    authorize_workspace(request, workspace_id, principal)
    return sales_completeness.summary(_store(request), workspace_id, profile_id)


@router.get("/story")
def get_month_story(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """História do mês: manchete, capítulos com gráfico e texto gerados dos dados, ações e quanto confiar."""
    authorize_workspace(request, workspace_id, principal)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    company = getattr(request.app.state, "company_profile", None) or CompanyProfile()
    return story.month_story(_store(request), workspace_id=workspace_id, profile_id=profile_id, month=month,
                             company_profile=company)


@router.get("/ads-budget")
def get_ads_budget(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Verba do mês por campanha contra o gasto dos relatórios de Ads que cabem no mês."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    return management.ads_budget(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)


@router.get("/campaign-diagnosis")
def get_campaign_diagnosis(
    request: Request,
    weeks: int = Query(campaign_diagnosis.DEFAULT_WEEKS, ge=1, le=26),
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Por campanha: gasto, retorno contra o ROAS objetivo e por que perde impressões, com a ação sugerida.

    Lê o relatório de campanha (Mercado Ads) publicado. O limite mensal é o digitado em Limite por campanha, no mês da
    última semana completa; o orçamento da conta não conta como limite de campanha.
    """
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    rows = store.list_campaign_summary_weeks(workspace_id, profile_id)
    ends = [str(r["week_to"]) for r in rows if not r["partial_week"]]
    cap_month = max(ends)[:7] if ends else None
    caps: dict[str, str] = {}
    if cap_month:
        caps = {row["campaign"]: str(row["amount"]) for row in store.list_ads_budget(workspace_id, profile_id, cap_month)
                if row["campaign"] != management.ACCOUNT_BUDGET_KEY and row["amount"] is not None}
    # O dinheiro sai do relatório por anúncio, a mesma fonte das outras telas de Ads. O relatório
    # de campanha continua sendo a fonte do ROAS objetivo, do orçamento e da participação.
    money_rows: list[dict[str, Any]] = []
    if rows:
        money_rows = store.list_ads_metrics(
            workspace_id=workspace_id,
            profile_id=profile_id,
            start_date=min(str(r["week_from"]) for r in rows),
            end_date=max(str(r["week_to"]) for r in rows),
        )
    result = campaign_diagnosis.diagnose(rows, weeks=weeks, caps=caps, cap_month=cap_month, money_rows=money_rows)
    result["data_as_of"] = result["period"]["to"] if result["period"] else None
    result["calculated_at"] = datetime.now(UTC).isoformat()
    result["source"] = (
        "Relatório por anúncio (Mercado Ads) para gasto e receita; relatório de campanha para ROAS objetivo, "
        "orçamento e participação de impressões"
        if result["money_source"] == "ads_report"
        else "Relatório de campanha (Mercado Ads › Campanhas), importado das planilhas"
    )
    return result


def _today() -> date:
    """Dia de hoje no fuso do vendedor (o dia em curso não entra na projeção)."""
    return datetime.now(ZoneInfo("America/Sao_Paulo")).date()


@router.get("/routine")
def get_routine(
    request: Request,
    cadence: str = Query("week", pattern="^(day|week|30|60|90)$"),
    anchor: date | None = None,
    align: str = Query("weeks", pattern="^(weeks|days)$"),
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Rotina por janela (diário, semanal, 30/60/90 dias): cobertura por fonte, leituras comparáveis e o que exportar."""
    authorize_workspace(request, workspace_id, principal)
    return routine.build_routine(_store(request), workspace_id=workspace_id, profile_id=profile_id, today=_today(),
                                 cadence=cadence, anchor=anchor, align=align)


@router.get("/projection")
def get_projection(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Fechamento do mês, ritmo semanal para a meta digitada e cenário de Ads (melhor cenário estimado)."""
    authorize_workspace(request, workspace_id, principal)
    return projection_service.build(_store(request), workspace_id=workspace_id, profile_id=profile_id, today=_today())


@router.get("/weekly-indicators")
def get_weekly_indicators(
    request: Request,
    weeks: int = Query(weekly_indicators.DEFAULT_WEEKS, ge=2, le=weekly_indicators.MAX_WEEKS),
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Gasto, receita atribuída, ROAS, ACOS, CTR, CPC e conversão por semana, com o faturamento da loja ao lado."""
    authorize_workspace(request, workspace_id, principal)
    return weekly_indicators_service.build(
        _store(request), workspace_id=workspace_id, profile_id=profile_id, today=_today(), weeks=weeks,
    )


class RevenueGoalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    month: str
    target: str | None = Field(default=None, max_length=20)
    min_contribution_margin_pct: str | None = Field(default=None, max_length=8)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/revenue-goal")
def save_revenue_goal(
    request: Request,
    body: RevenueGoalRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Meta de faturamento do mês e margem mínima de contribuição. Campo enviado vazio apaga o valor; campo omitido não muda."""
    authorize_workspace(request, body.workspace_id, principal)
    if not MONTH.match(body.month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    sent = body.model_fields_set & {"target", "min_contribution_margin_pct"}
    if not sent:
        raise HTTPException(status_code=422, detail="Informe a meta de faturamento ou a margem mínima.")
    store = _store(request)
    saved = 0
    if "target" in sent:
        target = _money_text(body.target, "Meta de faturamento", max_value=Decimal(1_000_000_000))
        if target is not None and target <= 0:
            raise HTTPException(status_code=422, detail="Meta de faturamento deve ser maior que zero.")
        saved += store.save_ads_settings(
            workspace_id=body.workspace_id, profile_id=body.profile_id, name=projection_service.GOAL_SETTING,
            items=[{"scope_key": body.month, "value": target}], author=principal.operator_id,
        )
    if "min_contribution_margin_pct" in sent:
        margin = _money_text(body.min_contribution_margin_pct, "Margem mínima de contribuição", max_value=Decimal(100))
        saved += store.save_ads_settings(
            workspace_id=body.workspace_id, profile_id=body.profile_id, name=projection_service.MARGIN_SETTING,
            items=[{"scope_key": projection_service.MARGIN_KEY, "value": margin}], author=principal.operator_id,
        )
    return {"saved": saved}


class BudgetItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign: str = Field(min_length=1, max_length=200)
    amount: str | None = Field(default=None, max_length=20)


class BudgetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    month: str
    items: list[BudgetItem] = Field(min_length=1, max_length=500)
    note: str | None = Field(default=None, max_length=300)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/ads-budget")
def save_ads_budget(
    request: Request,
    body: BudgetRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Grava uma versão nova da verba (o histórico fica). Valor vazio = campanha sem verba."""
    authorize_workspace(request, body.workspace_id, principal)
    if not MONTH.match(body.month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    items = []
    for item in body.items:
        amount: Decimal | None = None
        if item.amount not in (None, ""):
            try:
                amount = Decimal(str(item.amount).replace(",", "."))
            except InvalidOperation as error:
                raise HTTPException(status_code=422, detail=f"Verba inválida para {item.campaign}.") from error
            if amount < 0 or amount != amount.quantize(Decimal("0.01")):
                raise HTTPException(status_code=422, detail=f"Verba de {item.campaign}: use valor positivo com até 2 casas.")
        items.append({"campaign": item.campaign.strip(), "amount": amount})
    store = _store(request)
    saved = store.save_ads_budget(
        workspace_id=body.workspace_id, profile_id=body.profile_id, month=body.month, items=items,
        author=principal.operator_id, note=body.note,
    )
    result = management.ads_budget(store, workspace_id=body.workspace_id, profile_id=body.profile_id, month=body.month)
    return {"saved": saved, **result}


# --------------------------------------------------------------------------------------------
# Verba por marca e marca dos anúncios
# --------------------------------------------------------------------------------------------

def _money_text(value: str | None, label: str, *, max_value: Decimal | None = None) -> Decimal | None:
    if value in (None, ""):
        return None
    try:
        amount = Decimal(str(value).replace(" ", "").replace(",", "."))
    except InvalidOperation as error:
        raise HTTPException(status_code=422, detail=f"{label}: valor inválido.") from error
    if amount < 0 or amount != amount.quantize(Decimal("0.01")):
        raise HTTPException(status_code=422, detail=f"{label}: use valor positivo com até 2 casas.")
    if max_value is not None and amount > max_value:
        raise HTTPException(status_code=422, detail=f"{label}: no máximo {max_value}.")
    return amount


@router.get("/brand-budget")
def get_brand_budget(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Limite mensal e piso de verba por marca no mês, contra gasto, projeção e faturamento da marca."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    return brand_budget.brand_budget(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)


class BrandRule(BaseModel):
    model_config = ConfigDict(extra="forbid")

    brand: str = Field(min_length=1, max_length=120)
    cap_amount: str | None = Field(default=None, max_length=20)
    floor_pct: str | None = Field(default=None, max_length=8)
    floor_base: str | None = None
    target_revenue: str | None = Field(default=None, max_length=20)
    floor_amount: str | None = Field(default=None, max_length=20)


class BrandRuleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    month: str
    # Vigência: vale de ``month`` até ``valid_to`` (AAAA-MM); vazio = sem fim.
    valid_to: str | None = None
    items: list[BrandRule] = Field(min_length=1, max_length=200)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


def _brand_rule_items(body: BrandRuleRequest) -> list[dict[str, Any]]:
    """Valida as regras (mesma validação para salvar e para simular)."""
    if not MONTH.match(body.month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    if body.valid_to is not None and (not MONTH.match(body.valid_to) or body.valid_to < body.month):
        raise HTTPException(status_code=422, detail="Vigência inválida: o mês final é AAAA-MM e não vem antes do inicial.")
    items = []
    for rule in body.items:
        name = rule.brand.strip()
        if brand_budget.brand_key(name) == brand_budget.brand_key(brand_budget.NO_BRAND):
            raise HTTPException(status_code=422, detail="Informe a marca dos anúncios antes de dar regra a \"Sem marca\".")
        cap = _money_text(rule.cap_amount, f"Limite de {name}")
        floor_pct = _money_text(rule.floor_pct, f"Piso de {name}", max_value=Decimal(100))
        base = rule.floor_base or ("mes_anterior" if floor_pct is not None else None)
        if base is not None and base not in brand_budget.FLOOR_BASES:
            raise HTTPException(status_code=422, detail=f"Base do piso de {name} inválida.")
        target = _money_text(rule.target_revenue, f"Meta de faturamento de {name}")
        if floor_pct is not None and base == "meta" and target is None:
            raise HTTPException(status_code=422, detail=f"Piso de {name} sobre meta: informe a meta de faturamento.")
        floor_amount = _money_text(rule.floor_amount, f"Piso em R$ de {name}")
        if cap is not None and floor_amount is not None and floor_amount > cap:
            raise HTTPException(status_code=422, detail=f"{name}: o piso em R$ não pode passar do limite.")
        items.append({"brand": name, "cap_amount": cap, "floor_pct": floor_pct,
                      "floor_base": base if floor_pct is not None else None, "target_revenue": target,
                      "floor_amount": floor_amount})
    return items


@router.post("/brand-budget/simulate")
def simulate_brand_budget(
    request: Request,
    body: BrandRuleRequest,
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Calcula com as regras informadas no lugar das salvas, sem gravar nada (teste de valores)."""
    authorize_workspace(request, body.workspace_id, principal)
    items = _brand_rule_items(body)
    overrides = [{k: (str(v) if isinstance(v, Decimal) else v) for k, v in item.items()} for item in items]
    return brand_budget.brand_budget(_store(request), workspace_id=body.workspace_id, profile_id=body.profile_id,
                                     month=body.month, rules_override=overrides)


@router.get("/brand-budget/history")
def get_brand_rule_history(
    request: Request,
    month: str,
    brand: str,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Todas as versões da regra de uma marca no mês: valor, autor e quando mudou."""
    authorize_workspace(request, workspace_id, principal)
    if not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    return {"month": month, "brand": brand, "versions": brand_budget.rule_history(
        _store(request), workspace_id=workspace_id, profile_id=profile_id, month=month, brand=brand)}


@router.put("/brand-budget")
def save_brand_budget(
    request: Request,
    body: BrandRuleRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Grava a regra de cada marca (versão nova; o histórico fica). Campos vazios = sem limite ou sem piso."""
    authorize_workspace(request, body.workspace_id, principal)
    items = _brand_rule_items(body)
    store = _store(request)
    saved = store.save_brand_budget_rules(
        workspace_id=body.workspace_id, profile_id=body.profile_id, month=body.month, items=items,
        author=principal.operator_id, valid_to=body.valid_to,
    )
    result = brand_budget.brand_budget(store, workspace_id=body.workspace_id, profile_id=body.profile_id, month=body.month)
    return {"saved": saved, **result}


@router.get("/brands")
def get_listing_brands(
    request: Request,
    month: str | None = None,
    status: str = "pendentes",
    page: int = 1,
    page_size: int = 50,
    search: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Anúncios do mês com a marca de cada um e de onde ela veio; ``pendentes`` = sem marca ou em conflito."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    if status not in ("pendentes", "todos"):
        raise HTTPException(status_code=422, detail="Status deve ser pendentes ou todos.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    return brand_budget.listing_brands(
        store, workspace_id=workspace_id, profile_id=profile_id, month=chosen, status=status,
        page=max(1, page), page_size=max(1, min(page_size, 200)), search=search,
    )


class MappingItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key_type: str = Field(pattern="^(listing|sku|campaign)$")
    key: str = Field(min_length=1, max_length=200)
    brand: str | None = Field(default=None, max_length=120)


class MappingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[MappingItem] = Field(min_length=1, max_length=5000)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/brands")
def save_listing_brands(
    request: Request,
    body: MappingRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Informa a marca de anúncios, SKUs ou campanhas. Marca vazia desfaz a ligação (o histórico fica)."""
    authorize_workspace(request, body.workspace_id, principal)
    saved = _store(request).save_brand_mapping(
        workspace_id=body.workspace_id, profile_id=body.profile_id,
        items=[{"key_type": i.key_type, "key": i.key.strip().upper() if i.key_type == "listing" else i.key.strip(),
                "brand": (i.brand or "").strip()} for i in body.items],
        author=principal.operator_id,
    )
    return {"saved": saved}


@router.post("/brands/upload")
async def upload_listing_brands(
    request: Request,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Planilha (XLSX ou CSV) com Marca e Anúncio (MLB), SKU ou EAN — serve a administração de pedidos do ERP.

    Só as colunas de marca e de chave são lidas. Chave com duas marcas na planilha fica de fora.
    """
    authorize_workspace(request, workspace_id, principal)
    limit = 20 * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status_code=413, detail="A planilha passa de 20 MB.")
    try:
        parsed = await run_in_threadpool(brand_budget.parse_mapping_file, content, file.filename or "marcas.xlsx")
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    items = parsed["items"]
    saved = _store(request).save_brand_mapping(
        workspace_id=workspace_id, profile_id=profile_id, items=items, author=principal.operator_id, source="planilha",
    )
    return {"saved": saved, "listings": sum(1 for i in items if i["key_type"] == "listing"),
            "skus": sum(1 for i in items if i["key_type"] == "sku"), "rows_read": parsed["rows_read"],
            "conflicts": parsed["conflicts"], "brands": parsed["brands"]}


@router.get("/brand-aliases")
def get_brand_aliases(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Marcas vindas de planilha, a que marca de verba cada uma conta e a sugestão de agrupamento."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    return brand_budget.alias_suggestions(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)


class BrandAlias(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str = Field(min_length=1, max_length=120)
    target_brand: str | None = Field(default=None, max_length=120)


class BrandAliasRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[BrandAlias] = Field(min_length=1, max_length=200)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/brand-aliases")
def save_brand_aliases(
    request: Request,
    body: BrandAliasRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Agrupa um nome de marca de origem numa marca de verba. Destino vazio desfaz (o histórico fica)."""
    authorize_workspace(request, body.workspace_id, principal)
    items = []
    for alias in body.items:
        source = alias.source.strip()
        target = (alias.target_brand or "").strip() or None
        if target and brand_budget.brand_key(target) == brand_budget.brand_key(source):
            target = None
        if target and brand_budget.brand_key(target) == brand_budget.brand_key(brand_budget.NO_BRAND):
            raise HTTPException(status_code=422, detail="\"Sem marca\" não é destino de agrupamento.")
        items.append({"source_key": brand_budget.brand_key(source), "source_name": source, "target_brand": target})
    saved = _store(request).save_brand_aliases(
        workspace_id=body.workspace_id, profile_id=body.profile_id, items=items, author=principal.operator_id,
    )
    return {"saved": saved}


# --------------------------------------------------------------------------------------------
# Controle de CPC e ROAS objetivo
# --------------------------------------------------------------------------------------------

@router.get("/cpc")
def get_cpc_control(
    request: Request,
    month: str | None = None,
    acos_max: str | None = None,
    incrementalidade: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """CPC, receita por clique, CPC máximo e recomendação de ROAS objetivo/orçamento por campanha."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    simulated = _money_text(acos_max, "ACOS máximo simulado", max_value=Decimal(100)) if acos_max else None
    if simulated is not None and simulated <= 0:
        raise HTTPException(status_code=422, detail="ACOS máximo deve ser maior que zero.")
    inc = _money_text(incrementalidade, "Venda vinda de Ads simulada", max_value=Decimal(100)) if incrementalidade else None
    if inc is not None and inc <= 0:
        raise HTTPException(status_code=422, detail="Venda vinda de Ads deve ser maior que zero.")
    return cpc_control.cpc_control(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen,
                                   acos_max_override=simulated, incrementality_override=inc)


class AdsTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope: str = Field(pattern="^(conta|campanha)$")
    scope_key: str = Field(min_length=1, max_length=200)
    acos_max_pct: str | None = Field(default=None, max_length=8)


class AdsTargetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[AdsTarget] = Field(min_length=1, max_length=200)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/ads-targets")
def save_ads_targets(
    request: Request,
    body: AdsTargetRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """ACOS máximo da conta (scope_key ``__conta__``) ou de uma campanha. Vazio = volta a usar o da conta."""
    authorize_workspace(request, body.workspace_id, principal)
    items = []
    for item in body.items:
        value = _money_text(item.acos_max_pct, f"ACOS máximo de {item.scope_key}", max_value=Decimal(100))
        if value is not None and value <= 0:
            raise HTTPException(status_code=422, detail="ACOS máximo deve ser maior que zero.")
        items.append({"scope": item.scope, "scope_key": item.scope_key.strip(), "acos_max_pct": value})
    saved = _store(request).save_ads_targets(
        workspace_id=body.workspace_id, profile_id=body.profile_id, items=items, author=principal.operator_id,
    )
    return {"saved": saved}



# --------------------------------------------------------------------------------------------
# Plano de verba por marca e diário de ações: registro local, nada é enviado ao Mercado Livre
# --------------------------------------------------------------------------------------------

PLAN_STATUSES = ("rascunho", "aprovado", "arquivado")
ACTION_STATUSES = ("planejada", "aplicada")
ACTION_KINDS = {
    "orcamento": "Orçamento diário",
    "roas": "ROAS objetivo",
    "pausar": "Pausar campanha",
    "reativar": "Reativar campanha",
    "anuncio": "Novo anúncio",
    "outro": "Outro",
}


def _acos_text(value: str | None, label: str) -> Decimal | None:
    parsed = _money_text(value, label, max_value=Decimal(100))
    if parsed is not None and parsed <= 0:
        raise HTTPException(status_code=422, detail=f"{label} deve ser maior que zero.")
    return parsed


def _plan_list_item(item: dict[str, Any]) -> dict[str, Any]:
    payload = item.pop("payload", {}) or {}
    item = {key: value for key, value in item.items() if key != "v"}
    item["totals"] = payload.get("totals") or {}
    item["days"] = payload.get("days") or {}
    item["budget_amount"] = (payload.get("budget") or {}).get("amount")
    item["status_label"] = {"rascunho": "Rascunho", "aprovado": "Aprovado", "arquivado": "Arquivado",
                            "excluido": "Excluído"}.get(str(item.get("status")), item.get("status"))
    return item


@router.get("/brand-plan")
def get_brand_plan(
    request: Request,
    month: str | None = None,
    brand: str | None = None,
    mode: str = "retorno",
    target_acos: str | None = None,
    max_acos: str | None = None,
    goal_revenue: str | None = None,
    budget: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Plano do mês: verba disponível, campanhas que recebem, cliques e vendas esperados, ROAS necessário."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    if not brand or not brand.strip():
        raise HTTPException(status_code=422, detail="Informe a marca do plano.")
    if mode not in brand_plan.MODES:
        raise HTTPException(status_code=422, detail="Modo inválido: use retorno ou escala.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    result = brand_plan.brand_plan(
        store, workspace_id=workspace_id, profile_id=profile_id, month=chosen, brand=brand.strip(), mode=mode,
        target_acos_pct=_acos_text(target_acos, "ACOS alvo"),
        max_acos_pct=_acos_text(max_acos, "ACOS máximo"),
        goal_revenue=_money_text(goal_revenue, "Meta de faturamento"),
        budget_override=_money_text(budget, "Verba simulada"),
    )
    result["unmapped_shared"] = brand_plan.unmapped_shared_spend(
        store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)
    result["saved"] = [_plan_list_item(dict(item)) for item in store.list_brand_plans(
        workspace_id, profile_id, month=chosen, brand=brand.strip())]
    return result


@router.get("/brand-plan/saved")
def list_saved_brand_plans(
    request: Request,
    month: str | None = None,
    brand: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Versão mais recente de cada plano salvo, com o total calculado na época."""
    authorize_workspace(request, workspace_id, principal)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    items = _store(request).list_brand_plans(workspace_id, profile_id, month=month, brand=brand)
    return {"plans": [_plan_list_item(dict(item)) for item in items]}


@router.get("/brand-plan/{plan_id}")
def get_saved_brand_plan(
    request: Request,
    plan_id: str,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Plano salvo (última versão), as linhas e a comparação com o realizado do mês até a data dos dados."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    item = store.get_brand_plan(plan_id, workspace_id, profile_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Plano não encontrado neste workspace.")
    inputs = brand_plan.month_inputs(store, workspace_id=workspace_id, profile_id=profile_id,
                                     month=str(item["month"]), brand=str(item["brand"]))
    return {"plan": item, "comparison": brand_plan.compare_plan(item["payload"], inputs)}


class BrandPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_id: str | None = Field(default=None, max_length=40)
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    brand: str = Field(min_length=1, max_length=120)
    mode: str = Field(pattern="^(retorno|escala)$")
    target_acos_pct: str | None = Field(default=None, max_length=8)
    max_acos_pct: str | None = Field(default=None, max_length=8)
    goal_revenue: str | None = Field(default=None, max_length=20)
    note: str | None = Field(default=None, max_length=500)
    status: str = Field(default="rascunho", pattern="^(rascunho|aprovado|arquivado)$")
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.post("/brand-plan")
def save_brand_plan(
    request: Request,
    body: BrandPlanRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Salva o plano calculado agora. O cálculo é refeito no servidor; o cliente não envia os números."""
    authorize_workspace(request, body.workspace_id, principal)
    store = _store(request)
    computed = brand_plan.brand_plan(
        store, workspace_id=body.workspace_id, profile_id=body.profile_id, month=body.month,
        brand=body.brand.strip(), mode=body.mode,
        target_acos_pct=_acos_text(body.target_acos_pct, "ACOS alvo"),
        max_acos_pct=_acos_text(body.max_acos_pct, "ACOS máximo"),
        goal_revenue=_money_text(body.goal_revenue, "Meta de faturamento"),
    )
    payload = {key: value for key, value in computed.items() if key not in ("saved", "unmapped_shared")}
    saved = store.save_brand_plan(
        workspace_id=body.workspace_id, profile_id=body.profile_id, plan_id=body.plan_id, month=body.month,
        brand=body.brand.strip(), mode=body.mode, budget=(computed["budget"] or {}).get("amount"),
        target_acos_pct=(computed["acos"] or {}).get("target_acos_pct"),
        max_acos_pct=(computed["acos"] or {}).get("max_acos_pct"),
        goal_revenue=(computed["goal"] or {}).get("revenue"), status=body.status, note=body.note,
        author=principal.operator_id, payload=payload,
    )
    return {"saved": saved, "plan": payload}


@router.delete("/brand-plan/{plan_id}")
def delete_brand_plan(
    request: Request,
    plan_id: str,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Exclui o plano com lápide: o histórico continua legível e nada é apagado do banco."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    try:
        saved = store.delete_brand_plan(plan_id=plan_id, workspace_id=workspace_id, profile_id=profile_id,
                                        author=principal.operator_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return {"deleted": plan_id, "saved": saved}


class BrandActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action_id: str | None = Field(default=None, max_length=40)
    month: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")
    brand: str = Field(min_length=1, max_length=120)
    campaign: str | None = Field(default=None, max_length=200)
    kind: str = Field(pattern="^(orcamento|roas|pausar|reativar|anuncio|outro)$")
    amount: str | None = Field(default=None, max_length=20)
    note: str | None = Field(default=None, max_length=500)
    effective_date: str | None = Field(default=None, max_length=10)
    status: str = Field(default="aplicada", pattern="^(planejada|aplicada)$")
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.get("/brand-actions")
def list_brand_actions(
    request: Request,
    month: str | None = None,
    brand: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Diário manual do que foi aplicado no Mercado Ads (ou está planejado), com autor e data."""
    authorize_workspace(request, workspace_id, principal)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    items = _store(request).list_ads_actions(workspace_id, profile_id, month=month, brand=brand)
    return {"actions": [{**item, "kind_label": ACTION_KINDS.get(str(item.get("kind")), item.get("kind"))}
                        for item in items]}


@router.post("/brand-actions")
def save_brand_action(
    request: Request,
    body: BrandActionRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Registra uma ação manual. Informar ``action_id`` corrige a ação (versão nova, histórico mantido)."""
    authorize_workspace(request, body.workspace_id, principal)
    amount = _money_text(body.amount, "Valor da ação")
    effective = None
    if body.effective_date:
        try:
            effective = date.fromisoformat(body.effective_date).isoformat()
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Data da ação inválida: use AAAA-MM-DD.") from error
    saved = _store(request).save_ads_action(
        workspace_id=body.workspace_id, profile_id=body.profile_id, action_id=body.action_id, month=body.month,
        brand=body.brand.strip(), campaign=(body.campaign or "").strip() or None, kind=body.kind,
        amount=None if amount is None else str(amount), note=body.note, effective_date=effective,
        status=body.status, author=principal.operator_id,
    )
    return {"saved": saved}


@router.delete("/brand-actions/{action_id}")
def delete_brand_action(
    request: Request,
    action_id: str,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Exclui a ação com lápide; o histórico continua legível."""
    authorize_workspace(request, workspace_id, principal)
    try:
        saved = _store(request).delete_ads_action(action_id=action_id, workspace_id=workspace_id,
                                                  profile_id=profile_id, author=principal.operator_id)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return {"deleted": action_id, "saved": saved}


# --------------------------------------------------------------------------------------------
# Premissas de Ads: venda vinda de Ads (incrementalidade) e tipo de campanha
# --------------------------------------------------------------------------------------------

@router.get("/ads-assumptions")
def get_ads_assumptions(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Venda vinda de Ads informada e a parcela das vendas marcada como publicidade no mês (medida)."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    saved = store.list_ads_settings(workspace_id, profile_id, "incrementalidade").get(cpc_control.ACCOUNT)
    start, end = brand_budget._month_bounds(chosen)
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=start.isoformat(), date_to=end.isoformat())
    total = sum((Decimal(str(x["line_amount"])) for x in lines if x.get("line_amount") not in (None, "")), Decimal(0))
    ads = sum((Decimal(str(x["line_amount"])) for x in lines if x.get("ad_sale") and x.get("line_amount") not in (None, "")),
              Decimal(0))
    share = (ads / total * 100).quantize(Decimal("0.1")) if total else None
    return {
        "month": chosen,
        "incrementality_pct": str(Decimal(saved["value"]).quantize(Decimal("0.01"))) if saved else "100.00",
        "incrementality_source": "informado" if saved else "padrão",
        "updated_at": saved["created_at"] if saved else None,
        "measured_ad_sales_share_pct": str(share) if share is not None else None,
        "measured_note": "Vendas marcadas como publicidade na planilha de vendas ÷ faturamento bruto do mês. "
                         "Mostra quanto passou por anúncio, não quanto é venda nova.",
    }


class AdsAssumptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    incrementality_pct: str | None = Field(default=None, max_length=8)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/ads-assumptions")
def save_ads_assumptions(
    request: Request,
    body: AdsAssumptionRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Grava a venda vinda de Ads da conta (% da receita atribuída que é venda nova). Vazio volta ao padrão 100%."""
    authorize_workspace(request, body.workspace_id, principal)
    value = _money_text(body.incrementality_pct, "Venda vinda de Ads", max_value=Decimal(100))
    if value is not None and value <= 0:
        raise HTTPException(status_code=422, detail="Venda vinda de Ads deve ser maior que zero.")
    saved = _store(request).save_ads_settings(
        workspace_id=body.workspace_id, profile_id=body.profile_id, name="incrementalidade",
        items=[{"scope_key": cpc_control.ACCOUNT, "value": value}], author=principal.operator_id,
    )
    return {"saved": saved}


class MinimumRoasRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sale_price: str | None = Field(default=None, max_length=14)
    product_cost: str | None = Field(default=None, max_length=14)
    commission_percent: str | None = Field(default=None, max_length=8)
    freight_cost: str | None = Field(default=None, max_length=14)
    tax_percent: str | None = Field(default=None, max_length=8)
    other_costs: str | None = Field(default=None, max_length=14)
    actual_roas: str | None = Field(default=None, max_length=14)
    currency_code: str = "BRL"


@router.post("/ads-minimum-roas")
def calculate_minimum_roas(
    request: Request,
    body: MinimumRoasRequest,
    workspace_id: str = "ws_principal",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """ROAS mínimo por venda atribuída a partir dos custos digitados (cenário, sem persistir).

    Componente vazio fica indisponível no resultado, nunca vira zero; ``0,00``
    digitado é premissa explícita. ``actual_roas`` é o ROAS apurado do
    relatório, apenas comparado ao mínimo do cenário.
    """
    authorize_workspace(request, workspace_id, principal)
    actual_roas: Decimal | None = None
    if body.actual_roas not in (None, ""):
        try:
            actual_roas = Decimal(str(body.actual_roas).replace(" ", "").replace(",", "."))
        except InvalidOperation as error:
            raise HTTPException(status_code=422, detail="ROAS real: valor inválido.") from error
        if actual_roas < 0:
            raise HTTPException(status_code=422, detail="ROAS real não pode ser negativo.")
    try:
        return calculate_ad_minimum_roas(
            sale_price=_money_text(body.sale_price, "Preço de venda"),
            product_cost=_money_text(body.product_cost, "Custo do produto"),
            platform_fee_percent=_money_text(body.commission_percent, "Comissão", max_value=Decimal(100)),
            freight_cost=_money_text(body.freight_cost, "Frete/envio por venda"),
            tax_rate_percent=_money_text(body.tax_percent, "Imposto", max_value=Decimal(100)),
            other_costs=_money_text(body.other_costs, "Outros custos por venda"),
            actual_roas=actual_roas,
            currency_code=body.currency_code.upper(),
        )
    except InvalidCalculatorInput as error:
        raise HTTPException(status_code=422, detail={"message": str(error)}) from error


class CampaignType(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign: str = Field(min_length=1, max_length=200)
    campaign_type: str | None = None


class CampaignTypeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CampaignType] = Field(min_length=1, max_length=200)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/campaign-types")
def save_campaign_types(
    request: Request,
    body: CampaignTypeRequest,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Tipo de cada campanha como está no Mercado Ads. Vazio volta para o tipo sugerido pelo ROAS objetivo."""
    authorize_workspace(request, body.workspace_id, principal)
    for item in body.items:
        if item.campaign_type is not None and item.campaign_type not in cpc_control.CAMPAIGN_TYPES:
            raise HTTPException(status_code=422, detail="Tipo de campanha: rentabilidade, crescimento ou visibilidade.")
    saved = _store(request).save_ads_settings(
        workspace_id=body.workspace_id, profile_id=body.profile_id, name="tipo_campanha",
        items=[{"scope_key": i.campaign.strip(), "value": i.campaign_type} for i in body.items], author=principal.operator_id,
    )
    return {"saved": saved}


# --------------------------------------------------------------------------------------------
# Custo do produto por planilha (SKU/EAN + custo) e SKUs vendidos sem custo
# --------------------------------------------------------------------------------------------

@router.get("/costs/missing-skus")
def get_missing_cost_skus(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """SKUs vendidos no mês sem custo vigente, do maior faturamento para o menor (modelo para preencher e importar)."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    start, end = brand_budget._month_bounds(chosen)
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=start.isoformat(), date_to=end.isoformat())
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    timeline = _manual_cost_timeline(manual, workspace_id=workspace_id, profile_id=profile_id)
    rows = sku_costs.missing_cost_skus(lines, timeline)
    return {"month": chosen, "items": rows[:5000], "total": len(rows),
            "revenue": str(sum((Decimal(r["revenue"]) for r in rows), Decimal(0)))}


@router.post("/costs/sku-upload")
async def upload_sku_costs(
    request: Request,
    file: UploadFile = File(...),
    valid_from: str = Form(...),
    mode: str = Form("preview"),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Custo unitário por SKU/EAN a partir de planilha. ``mode=preview`` só confere; ``mode=commit`` grava.

    Cada custo vira entrada aprovada de ``sku_unit_cost`` com vigência, autor e justificativa (o arquivo). Reimportar
    o mesmo arquivo não muda nada; valor diferente na mesma vigência vira correção que substitui o anterior.
    """
    authorize_workspace(request, workspace_id, principal)
    if mode not in ("preview", "commit"):
        raise HTTPException(status_code=422, detail="mode: preview ou commit.")
    try:
        start = date.fromisoformat(valid_from)
    except ValueError as error:
        raise HTTPException(status_code=422, detail="Vigência inválida: use AAAA-MM-DD.") from error
    limit = 20 * 1024 * 1024
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status_code=413, detail="A planilha passa de 20 MB.")
    name = file.filename or "custos.xlsx"
    try:
        parsed = await run_in_threadpool(sku_costs.parse_cost_file, content, name)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    store = _store(request)
    manual = store.list_records("manual_entries", "workspace_id = ?", (workspace_id,))
    existing = sku_costs.approved_costs(manual, workspace_id, profile_id)
    sold = {str(line["sku"]) for line in store.list_order_lines(workspace_id, profile_id=profile_id, date_from=None, date_to=None)
            if line.get("sku")}
    plan = sku_costs.plan_import(parsed["items"], existing, start, sold)
    summary = {
        "mode": mode, "file": name, "columns": parsed["columns"], "valid_from": start.isoformat(),
        "rows_read": parsed["rows_read"], "invalid": parsed["invalid"], "conflicts": parsed["conflicts"],
        "new": len(plan["new"]), "same": len(plan["same"]), "corrections": len(plan["corrections"]),
        "matched_sold": plan["matched_sold"], "not_sold": plan["not_sold"],
        "corrections_sample": [{"sku": c["sku"], "previous": c["previous"], "cost": str(c["cost"])} for c in plan["corrections"][:10]],
    }
    if mode == "preview":
        return summary

    def commit() -> int:
        written = 0
        reason = f"Planilha de custos '{name}' importada por {principal.operator_id}"
        for item, kind, supersedes in (
            *((i, "supplement", None) for i in plan["new"]),
            *((i, "correction", i["supersedes"]) for i in plan["corrections"]),
        ):
            entry = create_manual_entry(
                store, workspace_id=workspace_id, profile_id=profile_id, entity_type="sku", entity_id=item["sku"],
                field_code="sku_unit_cost", value=str(item["cost"]), currency_code="BRL", valid_from=start,
                justification=reason, entry_kind=kind, created_by=principal.operator_id, supersedes=supersedes,
                origin="planilha",
            )
            approve_manual_entry(store, entry["entry_id"], principal.operator_id)
            written += 1
        return written

    try:
        summary["written"] = await run_in_threadpool(commit)
    except PlanningValidationError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return summary


# --------------------------------------------------------------------------------------------
# Configuração de cada campanha: nome no app, marca, tipo, ACOS próprio e nomes anteriores
# --------------------------------------------------------------------------------------------

@router.get("/campaigns/names")
def get_campaign_names(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Nomes de campanha já importados (como vieram no arquivo), para juntar uma campanha renomeada no Mercado Ads."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    labels = store.campaign_labels(workspace_id, profile_id)
    items = store.list_campaign_names(workspace_id, profile_id)
    for item in items:
        item["label"] = labels.get(item["current"])
    return {"items": items}


class CampaignSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    campaign: str = Field(min_length=1, max_length=200)
    display_name: str | None = Field(default=None, max_length=120)
    brand: str | None = Field(default=None, max_length=80)
    campaign_type: str | None = None
    acos_max_pct: str | None = Field(default=None, max_length=8)
    previous_names: list[str] | None = Field(default=None, max_length=50)
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.put("/campaigns/settings")
def save_campaign_settings(
    request: Request,
    body: CampaignSettings,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Grava só os campos enviados. Vazio limpa o campo (volta ao sugerido/derivado). Tudo versionado com autor.

    ``previous_names``: nomes que a campanha já teve no Mercado Ads. O histórico com esses nomes passa a ser lido
    como esta campanha em todas as telas; o arquivo importado não muda.
    """
    authorize_workspace(request, body.workspace_id, principal)
    store = _store(request)
    ws, pid, author = body.workspace_id, body.profile_id, principal.operator_id
    campaign = body.campaign.strip()
    sent = body.model_fields_set
    aliases = store.campaign_aliases(ws, pid)
    if campaign in aliases:
        raise HTTPException(
            status_code=422,
            detail=f"'{campaign}' é um nome antigo de '{aliases[campaign]}'. Configure pelo nome atual.",
        )
    changed: list[str] = []
    if "display_name" in sent:
        label = (body.display_name or "").strip() or None
        store.save_ads_settings(workspace_id=ws, profile_id=pid, name=store.CAMPAIGN_LABEL,
                                items=[{"scope_key": campaign, "value": label}], author=author)
        changed.append("nome")
    if "campaign_type" in sent:
        if body.campaign_type not in (None, "") and body.campaign_type not in cpc_control.CAMPAIGN_TYPES:
            raise HTTPException(status_code=422, detail="Tipo de campanha: rentabilidade, crescimento ou visibilidade.")
        store.save_ads_settings(workspace_id=ws, profile_id=pid, name="tipo_campanha",
                                items=[{"scope_key": campaign, "value": body.campaign_type or None}], author=author)
        changed.append("tipo")
    if "brand" in sent:
        brand = (body.brand or "").strip() or None
        store.save_brand_mapping(workspace_id=ws, profile_id=pid, author=author,
                                 items=[{"key_type": "campaign", "key": campaign, "brand": brand}])
        changed.append("marca")
    if "acos_max_pct" in sent:
        value = _money_text(body.acos_max_pct, f"ACOS máximo de {campaign}", max_value=Decimal(100))
        if value is not None and value <= 0:
            raise HTTPException(status_code=422, detail="ACOS máximo deve ser maior que zero.")
        store.save_ads_targets(workspace_id=ws, profile_id=pid, author=author,
                               items=[{"scope": "campanha", "scope_key": campaign, "acos_max_pct": value}])
        changed.append("acos")
    if "previous_names" in sent:
        wanted = {name.strip() for name in (body.previous_names or []) if name and name.strip()}
        wanted.discard(campaign)
        current_targets = {old for old, new in aliases.items() if new == campaign}
        proposal = {**{k: v for k, v in aliases.items() if k not in current_targets}, **{old: campaign for old in wanted}}
        for old in wanted:
            if store.canonical_campaign(proposal, old) != campaign:
                raise HTTPException(status_code=422, detail=f"'{old}' formaria um ciclo de nomes.")
        # Renomear não deixa os dois nomes no mesmo relatório: se aparecem juntos, são campanhas diferentes.
        family = [campaign, *[old for old, new in aliases.items() if new == campaign and old not in wanted]]
        batches = store.campaign_batches(ws, pid, [*family, *wanted])
        current_batches = set().union(*(batches.get(name, set()) for name in family))
        together = sorted(old for old in wanted if batches.get(old, set()) & current_batches)
        if together:
            raise HTTPException(
                status_code=422,
                detail=f"{', '.join(together)} e {campaign} aparecem juntas no mesmo relatório: são campanhas diferentes "
                       "que rodaram ao mesmo tempo, não um nome antigo. Para somar campanhas, use a marca da campanha.",
            )
        items = [{"scope_key": old, "value": campaign} for old in sorted(wanted - current_targets)]
        items += [{"scope_key": old, "value": None} for old in sorted(current_targets - wanted)]
        if items:
            store.save_ads_settings(workspace_id=ws, profile_id=pid, name=store.CAMPAIGN_PREVIOUS,
                                    items=items, author=author)
        changed.append("nomes_anteriores")
    return {"campaign": campaign, "changed": changed}


# --------------------------------------------------------------------------------------------
# Custos gerais com vigência (Custos e despesas › Custos gerais)
# --------------------------------------------------------------------------------------------

@router.get("/costs")
def get_general_costs(
    request: Request,
    month: str | None = None,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    principal: Principal = Depends(get_principal),
) -> dict[str, Any]:
    """Custos gerais: o que vale no mês, o total por categoria e o histórico de cada custo."""
    authorize_workspace(request, workspace_id, principal)
    store = _store(request)
    if month is not None and not MONTH.match(month):
        raise HTTPException(status_code=422, detail="Mês inválido: use AAAA-MM.")
    chosen = month or management.default_budget_month(store, workspace_id, profile_id)
    return general_costs.overview(store.list_general_costs(workspace_id, profile_id), chosen)


class GeneralCost(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cost_id: str | None = Field(default=None, max_length=40)
    name: str | None = Field(default=None, max_length=120)
    kind: str | None = None
    category: str | None = Field(default=None, max_length=60)
    amount: str | None = Field(default=None, max_length=20)
    valid_from: str
    valid_to: str | None = None
    active: bool = True
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


@router.post("/costs")
def save_general_cost(
    request: Request,
    body: GeneralCost,
    principal: Principal = Depends(require_role("admin", "manager")),
) -> dict[str, Any]:
    """Novo custo (sem cost_id), novo valor a partir de um mês ou desativação (active = false).

    Mudança vale a partir de ``valid_from``; os meses anteriores ficam como estavam.
    """
    authorize_workspace(request, body.workspace_id, principal)
    store = _store(request)
    if not MONTH.match(body.valid_from):
        raise HTTPException(status_code=422, detail="\"A partir de\" inválido: use AAAA-MM.")
    if body.valid_to is not None and (not MONTH.match(body.valid_to) or body.valid_to < body.valid_from):
        raise HTTPException(status_code=422, detail="\"Até\" inválido: use AAAA-MM, igual ou depois de \"a partir de\".")
    previous = None
    if body.cost_id:
        parts = [s for s in store.list_general_costs(body.workspace_id, body.profile_id) if s["cost_id"] == body.cost_id]
        if not parts:
            raise HTTPException(status_code=404, detail="Custo não encontrado.")
        previous = parts[-1]
    name = (body.name or (previous or {}).get("name") or "").strip()
    kind = body.kind or (previous or {}).get("kind")
    category = (body.category or (previous or {}).get("category") or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Falta preencher: nome do custo.")
    if kind not in general_costs.KINDS:
        raise HTTPException(status_code=422, detail="Tipo de custo: fixo, variável ou pontual.")
    if not category:
        raise HTTPException(status_code=422, detail="Falta preencher: categoria.")
    amount = _money_text(body.amount, "Valor") if body.active else None
    if body.active and amount is None:
        amount = _d_text((previous or {}).get("amount"))
    if body.active and amount is None:
        raise HTTPException(status_code=422, detail="Falta preencher: valor.")
    cost_id = store.save_general_cost(
        workspace_id=body.workspace_id, profile_id=body.profile_id, author=principal.operator_id,
        item={"cost_id": body.cost_id, "name": name, "kind": kind, "category": category, "amount": amount,
              "valid_from": body.valid_from, "valid_to": body.valid_from if kind == "pontual" else body.valid_to,
              "active": body.active},
    )
    return {"cost_id": cost_id, **general_costs.overview(store.list_general_costs(body.workspace_id, body.profile_id),
                                                         body.valid_from)}


def _d_text(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))
