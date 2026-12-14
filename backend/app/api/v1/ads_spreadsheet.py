"""Rotas de gestão de Ads via planilha (importação, listagem e drill-down).

Permite ao analista:
1. Fazer upload de CSV/XLSX de métricas de Ads (campanha → grupo → anúncio).
2. Fazer upload de CSV/XLSX de vendas orgânicas por anúncio (listing_id).
3. Consultar a árvore de campanhas com KPIs agregados.
4. Consultar KPIs detalhados de um anúncio específico (Ads + Orgânico + Margem).
5. Baixar os templates de planilha.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from backend.app.core.local_db import LocalStore
from backend.app.imports.ads_import_service import (
    AdsImportError,
    AdsImportRow,
    OrganicImportRow,
    parse_ads_rows,
    parse_organic_rows,
)

router = APIRouter(prefix="/api/v1/ads-spreadsheet", tags=["ads-spreadsheet"])

ZERO = Decimal("0")
QUANT = Decimal("0.01")


def _store(request: Request) -> LocalStore:
    store = getattr(request.app.state, "local_store", None)
    if store is None:
        raise HTTPException(status_code=503, detail="Persistência local indisponível.")
    return store


def _d(v: Decimal | None) -> str | None:
    return None if v is None else str(v.quantize(QUANT, rounding=ROUND_HALF_UP))


def _ratio(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == ZERO:
        return None
    return num / den


def _pct(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    r = _ratio(num, den)
    return None if r is None else r * Decimal("100")


# ─── Importação de Ads ────────────────────────────────────────────────────


@router.post("/import/ads", status_code=201)
async def import_ads_spreadsheet(
    request: Request,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    sheet_name: str | None = Form(None),
    number_format: str = Form("auto"),
) -> dict[str, Any]:
    """Importa CSV/XLSX de métricas de Ads (campanha → anúncio)."""
    content = await file.read()
    try:
        rows: list[AdsImportRow] = parse_ads_rows(
            content,
            file.filename or "ads.csv",
            sheet_name,
            number_format,
        )
    except AdsImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    batch_id = str(uuid.uuid4())
    store = _store(request)

    accepted = 0
    rejected = 0
    errors: list[str] = []

    for i, row in enumerate(rows):
        try:
            # Determine entity_id and grain
            if row.ad_id or row.listing_id:
                entity_id = row.ad_id or row.listing_id
                grain = "ad"
            elif row.ad_group_id:
                entity_id = row.ad_group_id
                grain = "ad_group"
            elif row.campaign_id:
                entity_id = row.campaign_id
                grain = "campaign"
            else:
                errors.append(f"Linha {i + 2}: sem campaign_id, grupo_id ou anuncio_id.")
                rejected += 1
                continue

            payload = {
                "workspace_id": workspace_id,
                "profile_id": profile_id,
                "data_source_id": f"spreadsheet:{file.filename}",
                "import_batch_id": batch_id,
                "metric_grain": grain,
                "entity_id": entity_id,
                "fact_date": row.fact_date.isoformat(),
                "campaign_id": row.campaign_id,
                "campaign_name": row.campaign_name,
                "ad_group_id": row.ad_group_id,
                "ad_group_name": row.ad_group_name,
                "ad_id": row.ad_id,
                "listing_id": row.listing_id,
                "listing_title": row.listing_title,
                "sku": row.sku,
                "listing_type": row.listing_type,
                "impressions": row.impressions,
                "clicks": row.clicks,
                "attributed_orders": row.attributed_orders,
                "attributed_units": row.attributed_units,
                "attributed_revenue": str(row.attributed_revenue) if row.attributed_revenue is not None else None,
                "spend": str(row.spend),
                "attribution_window_days": row.attribution_window_days,
                "attribution_rule": row.attribution_rule,
                "currency": row.currency,
                "value_origin": "imported",
                "created_at": datetime.now(UTC).isoformat(),
            }
            store.insert_generic("ads_daily_facts", payload)
            accepted += 1
        # Planilha é entrada não confiável: o erro de uma linha é reportado nela e as
        # outras seguem sendo importadas, em vez de abortar o arquivo inteiro.
        except Exception as exc:  # noqa: BLE001
            errors.append(f"Linha {i + 2}: {exc}")
            rejected += 1

    return {
        "status": "ok" if rejected == 0 else "partial",
        "rows_accepted": accepted,
        "rows_rejected": rejected,
        "errors": errors[:20],
        "warnings": [],
        "import_batch_id": batch_id,
        "data_as_of": datetime.now(UTC).isoformat(),
    }


# ─── Importação de Orgânicos ──────────────────────────────────────────────


@router.post("/import/organic", status_code=201)
async def import_organic_spreadsheet(
    request: Request,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws_principal"),
    profile_id: str = Form("loja_oficial"),
    sheet_name: str | None = Form(None),
    number_format: str = Form("auto"),
) -> dict[str, Any]:
    """Importa CSV/XLSX de vendas orgânicas por listing_id."""
    content = await file.read()
    try:
        rows: list[OrganicImportRow] = parse_organic_rows(
            content,
            file.filename or "organic.csv",
            sheet_name,
            number_format,
        )
    except AdsImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    batch_id = str(uuid.uuid4())
    store = _store(request)
    accepted = 0
    rejected = 0
    errors: list[str] = []

    for i, row in enumerate(rows):
        try:
            payload = {
                "workspace_id": workspace_id,
                "profile_id": profile_id,
                "data_source_id": f"spreadsheet:{file.filename}",
                "import_batch_id": batch_id,
                "fact_date": row.fact_date.isoformat(),
                "listing_id": row.listing_id,
                "listing_title": row.listing_title,
                "sku": row.sku,
                "listing_type": row.listing_type,
                "organic_impressions": row.organic_impressions,
                "organic_clicks": row.organic_clicks,
                "organic_orders": row.organic_orders,
                "organic_units": row.organic_units,
                "organic_revenue": str(row.organic_revenue) if row.organic_revenue is not None else None,
                "sale_fee": str(row.sale_fee) if row.sale_fee is not None else None,
                "seller_shipping": str(row.seller_shipping) if row.seller_shipping is not None else None,
                "packaging": str(row.packaging) if row.packaging is not None else None,
                "cogs": str(row.cogs) if row.cogs is not None else None,
                "taxes": str(row.taxes) if row.taxes is not None else None,
                "cancellations": str(row.cancellations) if row.cancellations is not None else None,
                "returns": str(row.returns) if row.returns is not None else None,
                "currency": row.currency,
                "value_origin": "imported",
                "created_at": datetime.now(UTC).isoformat(),
            }
            store.insert_generic("organic_daily_facts", payload)
            accepted += 1
        # Mesmo motivo da importação de Ads: erro por linha, arquivo segue.
        except Exception as exc:  # noqa: BLE001
            errors.append(f"Linha {i + 2}: {exc}")
            rejected += 1

    return {
        "status": "ok" if rejected == 0 else "partial",
        "rows_accepted": accepted,
        "rows_rejected": rejected,
        "errors": errors[:20],
        "warnings": [],
        "import_batch_id": batch_id,
        "data_as_of": datetime.now(UTC).isoformat(),
    }


# ─── Consultas analíticas ─────────────────────────────────────────────────


@router.get("/campaigns")
async def list_campaigns(
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    period_start: str | None = None,
    period_end: str | None = None,
    currency: str = "BRL",
) -> dict[str, Any]:
    """Retorna a árvore de campanhas → grupos → anúncios com KPIs agregados."""
    store = _store(request)
    rows = store.list_generic(
        "ads_daily_facts",
        filters={
            "workspace_id": workspace_id,
            "profile_id": profile_id,
        },
    )

    # Filter by period
    if period_start:
        rows = [r for r in rows if r.get("fact_date", "") >= period_start]
    if period_end:
        rows = [r for r in rows if r.get("fact_date", "") <= period_end]
    if currency:
        rows = [r for r in rows if r.get("currency", "BRL") == currency]

    # Aggregate by campaign
    campaigns: dict[str, dict[str, Any]] = {}
    for row in rows:
        cid = row.get("campaign_id") or "__sem_campanha__"
        if cid not in campaigns:
            campaigns[cid] = {
                "campaign_id": cid,
                "campaign_name": row.get("campaign_name"),
                "spend": ZERO,
                "attributed_revenue": ZERO,
                "impressions": 0,
                "clicks": 0,
                "attributed_orders": 0,
                "groups": {},
            }
        c = campaigns[cid]
        c["spend"] += Decimal(row.get("spend") or "0")
        if row.get("attributed_revenue"):
            c["attributed_revenue"] += Decimal(row["attributed_revenue"])
        if row.get("impressions"):
            c["impressions"] += int(row["impressions"])
        if row.get("clicks"):
            c["clicks"] += int(row["clicks"])
        if row.get("attributed_orders"):
            c["attributed_orders"] += int(row["attributed_orders"])

        # Groups
        gid = row.get("ad_group_id") or "__sem_grupo__"
        grp = c["groups"]
        if gid not in grp:
            grp[gid] = {
                "group_id": gid if gid != "__sem_grupo__" else None,
                "group_name": row.get("ad_group_name"),
                "spend": ZERO,
                "attributed_revenue": ZERO,
                "ads": {},
            }
        g = grp[gid]
        g["spend"] += Decimal(row.get("spend") or "0")
        if row.get("attributed_revenue"):
            g["attributed_revenue"] += Decimal(row["attributed_revenue"])

        # Ads
        aid = row.get("listing_id") or row.get("ad_id") or "__sem_anuncio__"
        if aid not in g["ads"]:
            g["ads"][aid] = {
                "ad_id": row.get("ad_id"),
                "listing_id": row.get("listing_id"),
                "listing_title": row.get("listing_title"),
                "sku": row.get("sku"),
                "listing_type": row.get("listing_type"),
                "spend": ZERO,
                "attributed_revenue": ZERO,
            }
        a = g["ads"][aid]
        a["spend"] += Decimal(row.get("spend") or "0")
        if row.get("attributed_revenue"):
            a["attributed_revenue"] += Decimal(row["attributed_revenue"])

    # Build response
    campaign_list = []
    for cid, c in campaigns.items():
        groups_list = []
        for g in c["groups"].values():
            ads_list = []
            for a in g["ads"].values():
                acos = _pct(a["spend"], a["attributed_revenue"])
                ads_list.append({
                    "ad_id": a["ad_id"],
                    "listing_id": a["listing_id"],
                    "listing_title": a["listing_title"],
                    "sku": a["sku"],
                    "listing_type": a["listing_type"],
                    "spend": _d(a["spend"]),
                    "attributed_revenue": _d(a["attributed_revenue"]) if a["attributed_revenue"] != ZERO else None,
                    "acos_percent": _d(acos),
                    "coverage_status": "complete_actual" if a["attributed_revenue"] != ZERO else "partial_actual",
                })
            g_acos = _pct(g["spend"], g["attributed_revenue"])
            groups_list.append({
                "group_id": g["group_id"],
                "group_name": g["group_name"],
                "spend": _d(g["spend"]),
                "attributed_revenue": _d(g["attributed_revenue"]) if g["attributed_revenue"] != ZERO else None,
                "acos_percent": _d(g_acos),
                "ad_count": len(ads_list),
                "ads": ads_list,
            })
        c_acos = _pct(c["spend"], c["attributed_revenue"])
        campaign_list.append({
            "campaign_id": cid if cid != "__sem_campanha__" else None,
            "campaign_name": c["campaign_name"],
            "spend": _d(c["spend"]),
            "attributed_revenue": _d(c["attributed_revenue"]) if c["attributed_revenue"] != ZERO else None,
            "acos_percent": _d(c_acos),
            "group_count": len(groups_list),
            "groups": groups_list,
        })

    return {
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "period_start": period_start,
        "period_end": period_end,
        "currency": currency,
        "campaigns": campaign_list,
        "coverage_status": "complete_actual" if rows else "unavailable",
        "data_as_of": datetime.now(UTC).isoformat(),
    }


@router.get("/ad-detail/{listing_id}")
async def get_ad_detail(
    listing_id: str,
    request: Request,
    workspace_id: str = "ws_principal",
    profile_id: str = "loja_oficial",
    period_start: str | None = None,
    period_end: str | None = None,
) -> dict[str, Any]:
    """Retorna KPIs completos de Ads + Orgânico + Margem para um listing_id."""
    store = _store(request)

    ads_rows = [
        r for r in store.list_generic("ads_daily_facts", filters={"workspace_id": workspace_id, "profile_id": profile_id})
        if r.get("listing_id") == listing_id
    ]
    org_rows = [
        r for r in store.list_generic("organic_daily_facts", filters={"workspace_id": workspace_id, "profile_id": profile_id})
        if r.get("listing_id") == listing_id
    ]

    if period_start:
        ads_rows = [r for r in ads_rows if r.get("fact_date", "") >= period_start]
        org_rows = [r for r in org_rows if r.get("fact_date", "") >= period_start]
    if period_end:
        ads_rows = [r for r in ads_rows if r.get("fact_date", "") <= period_end]
        org_rows = [r for r in org_rows if r.get("fact_date", "") <= period_end]

    # Aggregate Ads
    ads_spend = sum((Decimal(r["spend"]) for r in ads_rows if r.get("spend")), ZERO)
    ads_rev = sum((Decimal(r["attributed_revenue"]) for r in ads_rows if r.get("attributed_revenue")), ZERO)
    ads_impr = sum(int(r["impressions"]) for r in ads_rows if r.get("impressions"))
    ads_clicks = sum(int(r["clicks"]) for r in ads_rows if r.get("clicks"))
    ads_orders = sum(int(r["attributed_orders"]) for r in ads_rows if r.get("attributed_orders"))

    # Aggregate Organic
    org_impr = sum(int(r["organic_impressions"]) for r in org_rows if r.get("organic_impressions"))
    org_clicks = sum(int(r["organic_clicks"]) for r in org_rows if r.get("organic_clicks"))
    org_orders = sum(int(r["organic_orders"]) for r in org_rows if r.get("organic_orders"))
    org_rev = sum((Decimal(r["organic_revenue"]) for r in org_rows if r.get("organic_revenue")), ZERO)

    # Financial
    sale_fee = sum((Decimal(r["sale_fee"]) for r in org_rows if r.get("sale_fee")), ZERO)
    seller_ship = sum((Decimal(r["seller_shipping"]) for r in org_rows if r.get("seller_shipping")), ZERO)
    packaging = sum((Decimal(r["packaging"]) for r in org_rows if r.get("packaging")), ZERO)
    cogs = sum((Decimal(r["cogs"]) for r in org_rows if r.get("cogs")), ZERO)
    taxes = sum((Decimal(r["taxes"]) for r in org_rows if r.get("taxes")), ZERO)
    cancellations = sum((Decimal(r["cancellations"]) for r in org_rows if r.get("cancellations")), ZERO)
    returns = sum((Decimal(r["returns"]) for r in org_rows if r.get("returns")), ZERO)

    # Derived metrics
    total_revenue = org_rev + ads_rev
    total_costs = cogs + sale_fee + seller_ship + packaging + taxes + cancellations + returns
    contribution = total_revenue - total_costs if total_revenue > ZERO else None
    contribution_pct = _pct(contribution, total_revenue) if contribution is not None else None
    acos = _pct(ads_spend, ads_rev) if ads_rev > ZERO else None
    roas = _ratio(ads_rev, ads_spend) if ads_spend > ZERO else None
    ctr = _pct(Decimal(ads_clicks), Decimal(ads_impr)) if ads_impr > 0 else None
    cpc = _ratio(ads_spend, Decimal(ads_clicks)) if ads_clicks > 0 else None
    cvr = _pct(Decimal(ads_orders), Decimal(ads_clicks)) if ads_clicks > 0 else None
    tacos = _pct(ads_spend, org_rev) if org_rev > ZERO else None
    break_even = _pct(contribution, ads_rev) if (contribution is not None and ads_rev > ZERO) else None

    listing_info = (ads_rows + org_rows)[0] if (ads_rows or org_rows) else {}

    coverage_parts = []
    if not ads_rows:
        coverage_parts.append("sem dados de Ads")
    if not org_rows:
        coverage_parts.append("sem dados orgânicos")
    coverage_status = "complete_actual" if (ads_rows and org_rows) else "partial_actual" if (ads_rows or org_rows) else "unavailable"

    return {
        "listing_id": listing_id,
        "listing_title": listing_info.get("listing_title"),
        "sku": listing_info.get("sku"),
        "listing_type": listing_info.get("listing_type"),
        "campaign_id": listing_info.get("campaign_id"),
        "campaign_name": listing_info.get("campaign_name"),
        "period_start": period_start,
        "period_end": period_end,
        "currency": listing_info.get("currency", "BRL"),
        # Ads
        "ads_spend": _d(ads_spend) if ads_rows else None,
        "ads_attributed_revenue": _d(ads_rev) if ads_rev > ZERO else None,
        "ads_impressions": ads_impr if ads_impr > 0 else None,
        "ads_clicks": ads_clicks if ads_clicks > 0 else None,
        "ads_attributed_orders": ads_orders if ads_orders > 0 else None,
        "acos_percent": _d(acos),
        "roas_multiple": _d(roas),
        "ctr_percent": _d(ctr),
        "cpc": _d(cpc),
        "cvr_percent": _d(cvr),
        # Orgânico
        "organic_impressions": org_impr if org_impr > 0 else None,
        "organic_clicks": org_clicks if org_clicks > 0 else None,
        "organic_orders": org_orders if org_orders > 0 else None,
        "organic_revenue": _d(org_rev) if org_rev > ZERO else None,
        # Financeiro
        "sale_fee": _d(sale_fee) if org_rows else None,
        "seller_shipping": _d(seller_ship) if org_rows else None,
        "packaging": _d(packaging) if org_rows else None,
        "cogs": _d(cogs) if org_rows else None,
        "taxes": _d(taxes) if org_rows else None,
        "cancellations": _d(cancellations) if org_rows else None,
        "returns": _d(returns) if org_rows else None,
        # Rentabilidade
        "contribution_margin": _d(contribution),
        "contribution_margin_pct": _d(contribution_pct),
        "tacos_percent": _d(tacos),
        "break_even_acos": _d(break_even),
        "coverage_status": coverage_status,
        "coverage_detail": "; ".join(coverage_parts) if coverage_parts else None,
    }


# ─── Download de templates ────────────────────────────────────────────────

# Caminho a partir da raiz do projeto: com caminho relativo, a rota dava 500 sempre que o servidor
# era iniciado fora da pasta do repositório (serviço do Windows, atalho, teste em outra pasta).
TEMPLATES_DIR = Path(__file__).resolve().parents[4] / "data" / "templates"


@router.get("/templates/ads")
async def download_ads_template() -> FileResponse:
    """Baixa o template CSV de métricas de Ads."""
    path = TEMPLATES_DIR / "ads_campanha_modelo.csv"
    return FileResponse(
        path,
        media_type="text/csv",
        filename="template_ads_campanha.csv",
        headers={"Content-Disposition": "attachment; filename=template_ads_campanha.csv"},
    )


@router.get("/templates/organic")
async def download_organic_template() -> FileResponse:
    """Baixa o template CSV de vendas orgânicas."""
    path = TEMPLATES_DIR / "vendas_organicas_modelo.csv"
    return FileResponse(
        path,
        media_type="text/csv",
        filename="template_vendas_organicas.csv",
        headers={"Content-Disposition": "attachment; filename=template_vendas_organicas.csv"},
    )
