"""Painel do vendedor: composição das leituras do mês para a tela Painel completo.

Uma fonte por widget, declarada no payload: KPIs/barras/tendência vêm do relatório de campanha
(`ml_campaign_week`, somas no grão campanha×período); a tabela por marca reaproveita o serviço de
verba por marca (gasto segue a marca do anúncio, inclusive em compartilhadas). Nada é calculado
na interface; ausência de relatório devolve estrutura vazia com `status: unavailable`, nunca zero.
"""

from __future__ import annotations

import calendar
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import brand_budget
from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)


def _dec(value: Any) -> Decimal:
    return ZERO if value in (None, "") else Decimal(str(value))


def _s(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _ratio(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


def _month_bounds(month: str) -> tuple[str, str]:
    year, mon = int(month[:4]), int(month[5:7])
    last = calendar.monthrange(year, mon)[1]
    return f"{month}-01", f"{month}-{last:02d}"


def build_dashboard(
    store: LocalStore,
    *,
    workspace_id: str,
    profile_id: str,
    month: str | None = None,
    brand: str | None = None,
    campaign: str | None = None,
) -> dict[str, Any]:
    """KPIs, barras por campanha, tendência por bloco e tabela por marca do mês escolhido."""
    all_rows = store.list_campaign_summary_weeks(workspace_id, profile_id)
    months_available = sorted({str(r["week_from"])[:7] for r in all_rows if r.get("week_from")})
    chosen = month or (months_available[-1] if months_available else None)
    if not chosen:
        return {
            "status": "unavailable",
            "month": None,
            "months_available": [],
            "brand": brand,
            "brands_available": [],
            "campaign": campaign,
            "campaigns_available": [],
            "kpis": {"spend": None, "revenue": None, "roas": None, "acos_pct": None, "clicks": None, "orders": None},
            "bars": [],
            "trend": [],
            "brands": [],
            "notes": ["Nenhum relatório de campanha publicado: importe em Importar planilhas para montar o painel."],
            "source": "Relatório de campanha (Mercado Ads › Campanhas), importado das planilhas",
        }

    start, end = _month_bounds(chosen)
    month_rows = [r for r in all_rows
                  if start <= str(r.get("week_from") or "") and str(r.get("week_to") or "") <= end]

    # Barras: agregação campanha × mês (uma fonte só). Participação ponderada por impressões.
    by_campaign: dict[str, dict[str, Any]] = {}
    for row in month_rows:
        name = str(row["campaign_name"])
        acc = by_campaign.setdefault(name, {
            "spend": ZERO, "revenue": ZERO, "clicks": ZERO, "orders": ZERO,
            "lost_budget": ZERO, "lost_budget_w": ZERO, "lost_rank": ZERO, "lost_rank_w": ZERO,
        })
        impressions = _dec(row.get("impressions"))
        acc["spend"] += _dec(row.get("spend"))
        acc["revenue"] += _dec(row.get("revenue"))
        acc["clicks"] += _dec(row.get("clicks"))
        acc["orders"] += _dec(row.get("orders"))
        for key, field in (("share_lost_budget", "lost_budget"), ("share_lost_rank", "lost_rank")):
            if row.get(key) not in (None, "") and impressions > 0:
                acc[field] += _dec(row[key]) * impressions
                acc[field + "_w"] += impressions

    def named_brand(campaign_name: str) -> str | None:
        return brand_budget.brand_from_campaign(campaign_name)

    def weighted(acc: dict[str, Any], field: str) -> Decimal | None:
        weight = acc[field + "_w"]
        return acc[field] / weight if weight > 0 else None

    bars_all = [
        {
            "campaign": name,
            "brand": named_brand(name),
            "kind": "own" if named_brand(name) else "shared",
            "spend": _s(acc["spend"]),
            "revenue": _s(acc["revenue"]),
            "roas": _s(_ratio(acc["revenue"], acc["spend"])),
            "clicks": _s(acc["clicks"]),
            "orders": _s(acc["orders"]),
            "lost_budget_pct": _s(weighted(acc, "lost_budget")),
            "lost_rank_pct": _s(weighted(acc, "lost_rank")),
        }
        for name, acc in sorted(by_campaign.items(), key=lambda item: (-item[1]["spend"], item[0]))
    ]

    brands_available = sorted({b for b in (named_brand(n) for n in by_campaign) if b})
    campaigns_available = sorted(by_campaign)

    if campaign:
        bars = [b for b in bars_all if b["campaign"] == campaign]
        scope_label = f"campanha {campaign}"
    elif brand:
        bars = [b for b in bars_all if b["brand"] and brand_budget.brand_key(b["brand"]) == brand_budget.brand_key(brand)]
        scope_label = f"campanhas próprias de {brand}"
    else:
        bars = bars_all
        scope_label = "todas as campanhas do mês"

    def total(field: str, rows: list[dict[str, Any]]) -> Decimal:
        return sum((_dec(r.get(field)) for r in rows), ZERO)

    if campaign:
        scope_rows = [r for r in month_rows if str(r["campaign_name"]) == campaign]
    elif brand:
        scope_rows = [r for r in month_rows
                      if named_brand(str(r["campaign_name"]))
                      and brand_budget.brand_key(named_brand(str(r["campaign_name"]))) == brand_budget.brand_key(brand)]
    else:
        scope_rows = month_rows
    kpi_spend = total("spend", scope_rows)
    kpi_revenue = total("revenue", scope_rows)
    month_start = min((str(r["week_from"]) for r in month_rows), default=None)
    month_to = max((str(r["week_to"]) for r in month_rows), default=None)

    # Tendência: blocos do relatório (week_from..week_to) da conta inteira, em ordem cronológica.
    blocks: dict[tuple[str, str], dict[str, Decimal]] = defaultdict(lambda: {"spend": ZERO, "revenue": ZERO})
    for row in all_rows:
        key = (str(row.get("week_from") or ""), str(row.get("week_to") or ""))
        blocks[key]["spend"] += _dec(row.get("spend"))
        blocks[key]["revenue"] += _dec(row.get("revenue"))
    trend = [
        {
            "from": frm,
            "to": to,
            "spend": _s(values["spend"]),
            "revenue": _s(values["revenue"]),
            "roas": _s(_ratio(values["revenue"], values["spend"])),
        }
        for (frm, to), values in sorted(blocks.items())
    ]

    # Tabela por marca: reaproveita o serviço de verba (gasto segue o anúncio, inclusive compartilhadas).
    budget_view = brand_budget.brand_budget(store, workspace_id=workspace_id, profile_id=profile_id, month=chosen)
    brand_rows = []
    for row in budget_view["rows"]:
        if brand and row["brand"] != "Sem marca" and brand_budget.brand_key(row["brand"]) != brand_budget.brand_key(brand):
            continue
        spend = _dec(row.get("spend"))
        revenue = _dec(row.get("attributed_revenue"))
        brand_rows.append({
            "brand": row["brand"],
            "spend": _s(spend) if row.get("spend") is not None else None,
            "revenue": _s(revenue) if row.get("attributed_revenue") is not None else None,
            "roas": _s(_ratio(revenue, spend)),
            "acos_pct": _s((_ratio(spend, revenue) or ZERO) * 100 if revenue else None),
            "cap_amount": (row.get("rule") or {}).get("cap_amount"),
            "status": row.get("status"),
        })

    notes = [f"KPIs e barras: {scope_label} (relatório de campanha). Tendência: conta inteira por bloco do relatório."]
    if month_to and month_to < end:
        notes.append(f"Mês parcial: dados de Ads até {month_to}; meses fechados usam o relatório completo.")
    notes.append("Pedidos aqui são os atribuídos pelo Ads; DRE e lucro exigem Relatório de Vendas e custos importados.")

    return {
        "status": "ok",
        "month": chosen,
        "months_available": months_available,
        "brand": brand,
        "brands_available": brands_available,
        "campaign": campaign,
        "campaigns_available": campaigns_available,
        "period": {"from": month_start, "to": month_to},
        "data_as_of": month_to,
        "kpis": {
            "spend": _s(kpi_spend),
            "revenue": _s(kpi_revenue),
            "roas": _s(_ratio(kpi_revenue, kpi_spend)),
            "acos_pct": _s((_ratio(kpi_spend, kpi_revenue) or ZERO) * 100 if kpi_revenue else None),
            "clicks": _s(total("clicks", scope_rows)),
            "orders": _s(total("orders", scope_rows)) if any(r.get("orders") not in (None, "") for r in scope_rows) else None,
        },
        "bars": bars,
        "trend": trend,
        "brands": brand_rows,
        "notes": notes,
        "source": "Relatório de campanha (Mercado Ads › Campanhas) agregado no servidor; marcas pela verba por marca",
    }
