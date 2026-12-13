"""Painel do vendedor: composição das leituras do mês para a tela Painel completo.

Uma fonte por widget, declarada no payload: KPIs/barras/tendência vêm do relatório de campanha
(`ml_campaign_week`, somas no grão campanha×período); a tabela por marca reaproveita o serviço de
verba por marca (gasto segue a marca do anúncio, inclusive em compartilhadas). Nada é calculado
na interface; ausência de relatório devolve estrutura vazia com `status: unavailable`, nunca zero.
"""

from __future__ import annotations

import calendar
import json
from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from backend.app.analytics import brand_budget
from backend.app.core.local_db import LocalStore
from backend.app.imports.ml_sales_report import status_group

ZERO = Decimal(0)


def _dec(value: Any) -> Decimal:
    return ZERO if value in (None, "") else Decimal(str(value))


def _s(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _ratio(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


RECONCILIATION_TOLERANCE_PCT = Decimal("0.5")


def _brl(value: Decimal) -> str:
    whole, _, cents = f"{value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):f}".partition(".")
    sign = "-" if whole.startswith("-") else ""
    return f"{sign}R$ {int(whole.lstrip('-')):,}".replace(",", ".") + f",{cents}"


def reconciliation_note(
    brand_spend: Decimal | None, brand_revenue: Decimal | None, kpi_spend: Decimal, kpi_revenue: Decimal
) -> str | None:
    """Avisa quando as marcas (relatório por anúncio) e os KPIs (relatório de campanha) não fecham.

    São duas exportações diferentes do Mercado Ads para o mesmo mês; a tela mostra as duas e cada número
    usa a sua fonte. Sem este aviso, o mesmo cartão traz ROAS diferentes sem explicação. Diferença menor
    que 0,5% não é avisada; a diferença nunca é distribuída entre marcas.
    """
    differs = any(
        mine is not None and kpi > 0 and abs(mine - kpi) / kpi * 100 >= RECONCILIATION_TOLERANCE_PCT
        for mine, kpi in ((brand_spend, kpi_spend), (brand_revenue, kpi_revenue))
    )
    if not differs:
        return None
    parts = []
    if brand_spend is not None:
        parts.append(f"{_brl(brand_spend)} de gasto contra {_brl(kpi_spend)}")
    if brand_revenue is not None:
        parts.append(f"{_brl(brand_revenue)} de receita contra {_brl(kpi_revenue)}")
    return (
        "As marcas (relatório por anúncio) e os indicadores do topo (relatório de campanha) vêm de duas exportações "
        f"do Mercado Ads que não fecham neste mês: {' e '.join(parts)}. Cada número usa a sua fonte; "
        "a diferença não foi distribuída entre as marcas."
    )


STATUS_LABELS = {
    "entregue": "Entregue",
    "em_andamento": "Em andamento",
    "cancelada": "Cancelada",
    "devolvida": "Devolvida",
    "nao_entregue": "Não entregue",
    "em_reclamacao": "Em reclamação",
    "nao_informado": "Não informado",
}
# Mesma regra do DRE por anúncio (listing_economics): cancelada/devolvida não são receita reconhecida.
NOT_RECOGNIZED_GROUPS = {"cancelada", "devolvida"}


def _fact_payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return row
        return parsed if isinstance(parsed, dict) else row
    return value if isinstance(value, dict) else row


def sales_by_status(facts: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str | None]:
    """Vendas por grupo de status a partir dos fatos do Relatório de Vendas (só bases importadas).

    Pedidos são contados pelo ``order_id`` distinto (item não é pedido); receita
    bruta soma ``line_amount`` só quando todas as linhas do grupo têm valor —
    ausente nunca vira zero. Moedas diferentes no mês não são somadas: o bloco
    volta vazio com a explicação. Cancelada/devolvida ficam fora da receita
    reconhecida, mesma regra do DRE por anúncio.
    """
    groups: dict[str, dict[str, Any]] = {}
    currencies: set[str] = set()
    for fact in facts:
        payload = _fact_payload(fact)
        group = str(payload.get("status_group") or "") or status_group(
            payload.get("order_status_original") or payload.get("order_status"))
        acc = groups.setdefault(group, {
            "order_ids": set(), "has_order_id": False, "items": 0,
            "revenue": ZERO, "revenue_missing": 0,
        })
        acc["items"] += 1
        order_id = payload.get("order_id")
        if order_id not in (None, ""):
            acc["has_order_id"] = True
            acc["order_ids"].add(str(order_id))
        currency = payload.get("currency_code") or payload.get("currency")
        if currency:
            currencies.add(str(currency))
        amount = payload.get("line_amount")
        try:
            value = None if amount in (None, "") else Decimal(str(amount))
        except InvalidOperation:
            value = None
        if value is None:
            acc["revenue_missing"] += 1
        else:
            acc["revenue"] += value
    if len(currencies) > 1:
        return [], "Vendas por status: moedas diferentes na base do mês; nada foi somado sem conversão registrada."

    def orders_of(acc: dict[str, Any]) -> int | None:
        return len(acc["order_ids"]) if acc["has_order_id"] else None

    total_orders = (
        sum(o for o in (orders_of(a) for a in groups.values()) if o is not None)
        if groups and all(orders_of(a) is not None for a in groups.values())
        else None
    )
    rows = []
    for group, acc in groups.items():
        orders = orders_of(acc)
        revenue = acc["revenue"] if acc["revenue_missing"] == 0 else None
        rows.append({
            "status_group": group,
            "label": STATUS_LABELS.get(group, group),
            "recognized": group not in NOT_RECOGNIZED_GROUPS,
            "orders": str(orders) if orders is not None else None,
            "items": acc["items"],
            "gross_revenue": _s(revenue),
            "avg_ticket": _s(_ratio(revenue, Decimal(orders) if orders else None)),
            "share_pct": _s(_ratio(Decimal(orders) * 100, Decimal(total_orders))
                            if orders is not None and total_orders else None),
        })
    rows.sort(key=lambda r: (r["gross_revenue"] is None,
                             -Decimal(r["gross_revenue"]) if r["gross_revenue"] is not None else ZERO,
                             r["label"]))
    return rows, None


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
            "brands_note": None,
            "sales_by_status": [],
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

    brands_note = None
    if not brand and not campaign:
        brand_spends = [_dec(r["spend"]) for r in budget_view["rows"] if r.get("spend") is not None]
        brand_revenues = [_dec(r["attributed_revenue"]) for r in budget_view["rows"] if r.get("attributed_revenue") is not None]
        brands_note = reconciliation_note(
            sum(brand_spends, ZERO) if brand_spends else None,
            sum(brand_revenues, ZERO) if brand_revenues else None,
            kpi_spend, kpi_revenue,
        )

    sales_rows, sales_note = sales_by_status(store.list_order_facts_for_analysis(
        workspace_id, profile_id=profile_id, date_from=start, date_to=end))
    notes = [f"KPIs e barras: {scope_label} (relatório de campanha). Tendência: conta inteira por bloco do relatório."]
    if sales_note:
        notes.append(sales_note)
    elif sales_rows:
        notes.append(
            "Vendas por status: Relatório de Vendas importado no mês; canceladas e devolvidas ficam fora da receita "
            "reconhecida.")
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
        "brands_note": brands_note,
        "sales_by_status": sales_rows,
        "notes": notes,
        "source": "Relatório de campanha (Mercado Ads › Campanhas) agregado no servidor; marcas pela verba por marca; "
                  "vendas por status do Relatório de Vendas importado",
    }
