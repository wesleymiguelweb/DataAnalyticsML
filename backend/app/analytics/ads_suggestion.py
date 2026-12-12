"""Sugestão de ACOS e TACOS máximos calculada a partir dos dados (sem valor digitado).

ACOS e TACOS reais vêm dos relatórios. O limite sugerido vem do processamento:

1. **Pela margem** (quando há custo do produto): margem de contribuição antes de Ads de cada anúncio (MLB) nas
   vendas reconhecidas do mês = faturamento − tarifa − frete − imposto (alíquota do perfil) − embalagem (perfil,
   por unidade, se informada) − CMV (custo do SKU vigente na data da venda). Só entram linhas com custo conhecido.

   - ACOS de equilíbrio (Ads) = margem das vendas por Ads: margens dos anúncios ponderadas pela receita atribuída.
     Acima dele, cada venda por Ads dá prejuízo.
   - TACOS de equilíbrio = margem de toda a venda reconhecida, levada ao faturamento bruto (base do TACOS exibido).
   - Margem a preservar (g): margem mínima declarada no perfil › custos fixos do mês ÷ faturamento › nenhuma.
   - ACOS máximo sugerido = equilíbrio (Ads) − g. TACOS máximo sugerido = equilíbrio (total) − g.

2. **Pela eficiência** (sem custo do produto em ao menos metade da receita atribuída): não existe limite de lucro
   calculável. A referência é o ACOS até o qual estão os anúncios que somam 90% da receita atribuída, com os anúncios
   ordenados do menor para o maior ACOS: preserva o núcleo que traz 90% da receita e mira a cauda (os 10% finais e os
   anúncios sem venda), que costuma consumir boa parte do investimento.
   TACOS de referência = ACOS de referência × receita atribuída ÷ faturamento bruto.

A base 1 é sobre venda nova (o CPC aplica a "venda vinda de Ads"); a base 2 já é sobre a receita atribuída.
Nada aqui altera campanhas: é a sugestão que o controle de CPC usa quando nenhum ACOS foi informado.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any

from backend.app.analytics.general_costs import month_total as general_month_total
from backend.app.company.profile import CompanyProfile

ZERO = Decimal(0)
HUNDRED = Decimal(100)
EXCLUDED_GROUPS = frozenset({"cancelada", "devolvida"})
MIN_COST_COVERAGE = Decimal(50)  # % da receita atribuída com custo do produto para usar a base de margem
REFERENCE_SHARE = Decimal("0.90")  # receita atribuída que define a referência de eficiência
UNLOCK_SHARE = Decimal("0.80")  # parte da receita sem custo que a lista de SKUs a preencher cobre
MIN_LISTINGS_FOR_REFERENCE = 10
MIN_CAMPAIGN_ATTRIBUTED = Decimal(500)  # R$ de receita atribuída para a campanha ter sugestão própria


def _d(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value))
    except (ArithmeticError, ValueError):
        return None


def _s(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places)))


def _br(value: Decimal, places: int = 2) -> str:
    """Número no formato brasileiro (vírgula decimal) para os textos explicativos."""
    text = f"{value.quantize(Decimal(1).scaleb(-places)):,.{places}f}"
    return text.replace(",", "§").replace(".", ",").replace("§", ".")


def _div(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den


def _cost_timeline(manual_entries: list[dict[str, Any]], workspace_id: str, profile_id: str) -> dict[str, list[tuple[date, Decimal]]]:
    """Custo unitário aprovado por SKU com vigência (mesma regra da DRE por pedido)."""
    from backend.app.analytics.order_dre import _manual_cost_timeline  # regra única do CMV vigente

    return _manual_cost_timeline(manual_entries, workspace_id=workspace_id, profile_id=profile_id)


def _unit_cost(timeline: dict[str, list[tuple[date, Decimal]]], sku: str | None, on: date) -> Decimal | None:
    if not sku:
        return None
    eligible = [cost for start, cost in timeline.get(sku, []) if start <= on]
    return eligible[-1] if eligible else None


class _Margin:
    __slots__ = ("contribution", "covered_revenue", "revenue", "units")

    def __init__(self) -> None:
        self.revenue = ZERO
        self.covered_revenue = ZERO
        self.contribution = ZERO
        self.units = ZERO

    def pct(self) -> Decimal | None:
        return _div(self.contribution * HUNDRED, self.covered_revenue)


def listing_margins(
    sales_lines: list[dict[str, Any]],
    manual_entries: list[dict[str, Any]],
    profile: CompanyProfile,
    *,
    workspace_id: str,
    profile_id: str,
) -> dict[str, Any]:
    """Margem de contribuição antes de Ads por anúncio e no total, só sobre linhas com custo do produto."""
    tax_rate = profile.effective_tax_rate_percent
    packaging = profile.packaging_cost
    timeline = _cost_timeline(manual_entries, workspace_id, profile_id)
    by_listing: dict[str, _Margin] = defaultdict(_Margin)
    total = _Margin()
    gross_all = ZERO
    missing_cost: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for line in sales_lines:
        amount = _d(line.get("line_amount"))
        if amount is None:
            continue
        gross_all += amount
        if str(line.get("status_group") or "") in EXCLUDED_GROUPS:
            continue
        listing = str(line.get("listing_id") or "")
        quantity = _d(line.get("quantity")) or Decimal(1)
        acc = by_listing[listing] if listing else _Margin()
        acc.revenue += amount
        total.revenue += amount
        try:
            sold_on = date.fromisoformat(str(line.get("order_date") or "")[:10])
        except ValueError:
            continue
        cost = _unit_cost(timeline, line.get("sku"), sold_on)
        fee = _d(line.get("sale_fee"))
        shipping = _d(line.get("shipping_cost"))
        if cost is None or fee is None or shipping is None or tax_rate is None:
            if cost is None and line.get("sku"):
                missing_cost[str(line["sku"])] += amount
            continue
        contribution = amount - fee - shipping - amount * tax_rate / HUNDRED - cost * quantity
        if packaging is not None:
            contribution -= packaging * quantity
        for target in (acc, total):
            target.covered_revenue += amount
            target.contribution += contribution
            target.units += quantity
    return {
        "by_listing": dict(by_listing),
        "total": total,
        "gross_all": gross_all,
        "missing_cost": dict(missing_cost),
    }


def _reserve(profile: CompanyProfile, general_costs: list[dict[str, Any]], month: str,
             recognized_revenue: Decimal) -> tuple[Decimal, str, str]:
    """Margem a preservar (pontos percentuais), origem e explicação."""
    if profile.min_margin_guardrail_percent is not None:
        value = profile.min_margin_guardrail_percent
        return value, "margem_minima", f"margem mínima declarada em Empresa e impostos ({_br(value, 1)}%)"
    fixed = general_month_total(general_costs, month) if general_costs else profile.monthly_fixed_cost
    share = _div(fixed * HUNDRED, recognized_revenue) if fixed is not None else None
    if share is not None and share > 0:
        return share, "custos_fixos", f"custos gerais do mês ÷ faturamento ({_br(share, 1)}%)"
    return ZERO, "nenhuma", "sem margem mínima nem custos fixos cadastrados: o limite sugerido é o de equilíbrio (lucro zero)"


def efficiency_reference(listing_ads: dict[str, dict[str, Decimal]]) -> dict[str, Any] | None:
    """ACOS até o qual estão os anúncios que somam 90% da receita atribuída (do menor para o maior ACOS)."""
    rows = [(v["spend"], v["revenue"]) for v in listing_ads.values() if v["spend"] > 0 or v["revenue"] > 0]
    with_revenue = [r for r in rows if r[1] > 0]
    total_revenue = sum((r[1] for r in rows), ZERO)
    total_spend = sum((r[0] for r in rows), ZERO)
    if len(with_revenue) < MIN_LISTINGS_FOR_REFERENCE or total_revenue <= 0:
        return None
    ordered = sorted(with_revenue, key=lambda r: r[0] / r[1])
    cumulative = ZERO
    threshold = None
    for spend, revenue in ordered:
        cumulative += revenue
        if cumulative >= total_revenue * REFERENCE_SHARE:
            threshold = spend / revenue * HUNDRED
            break
    if threshold is None:
        return None
    above_spend = sum((s for s, r in rows if r == 0 or s / r * HUNDRED > threshold), ZERO)
    above_revenue = sum((r for s, r in rows if r > 0 and s / r * HUNDRED > threshold), ZERO)
    above_count = sum(1 for s, r in rows if r == 0 or s / r * HUNDRED > threshold)
    return {
        "acos": threshold,
        "above_count": above_count,
        "above_spend": above_spend,
        "above_spend_share": _div(above_spend * HUNDRED, total_spend),
        "above_revenue_share": _div(above_revenue * HUNDRED, total_revenue),
    }


def suggest_ads_targets(
    *,
    month: str,
    sales_lines: list[dict[str, Any]],
    ads_facts: list[dict[str, Any]],
    manual_entries: list[dict[str, Any]],
    general_costs: list[dict[str, Any]],
    profile: CompanyProfile,
    workspace_id: str,
    profile_id: str,
    campaign_of: Any = None,
    sales_complete: bool = True,
) -> dict[str, Any]:
    """Sugestão para a conta e por campanha. ``campaign_of`` normaliza o nome da campanha (nomes anteriores).

    ``sales_complete`` False: as vendas não cobrem o período dos Ads. Tudo que divide gasto ou receita atribuída
    pelo faturamento (TACOS real, máximo e de equilíbrio, participação dos Ads) fica indisponível; ACOS, que só
    usa números do próprio relatório de Ads, continua.
    """
    canonical = campaign_of or (lambda name: name)
    margins = listing_margins(sales_lines, manual_entries, profile, workspace_id=workspace_id, profile_id=profile_id)
    by_listing: dict[str, _Margin] = margins["by_listing"]
    total: _Margin = margins["total"]
    gross_all: Decimal = margins["gross_all"]

    listing_ads: dict[str, dict[str, Decimal]] = defaultdict(lambda: {"spend": ZERO, "revenue": ZERO})
    campaign_listing: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: ZERO))
    total_spend = total_attributed = ZERO
    for fact in ads_facts:
        listing = str(fact.get("ad_id") or "")
        spend = _d(fact.get("spend")) or ZERO
        revenue = _d(fact.get("attributed_revenue") if fact.get("attributed_revenue") is not None
                     else fact.get("total_attributed_revenue")) or ZERO
        listing_ads[listing]["spend"] += spend
        listing_ads[listing]["revenue"] += revenue
        name = canonical(str(fact.get("campaign_name") or fact.get("campaign_id") or "(sem campanha)"))
        campaign_listing[name][listing] += revenue
        total_spend += spend
        total_attributed += revenue

    def ads_margin(weights: dict[str, Decimal]) -> tuple[Decimal | None, Decimal | None]:
        """Margem ponderada pela receita atribuída e cobertura (% da receita atribuída com margem)."""
        weighted = covered = whole = ZERO
        for listing, revenue in weights.items():
            if revenue <= 0:
                continue
            whole += revenue
            margin = by_listing[listing].pct() if listing in by_listing else None
            if margin is not None:
                weighted += margin * revenue
                covered += revenue
        return _div(weighted, covered), _div(covered * HUNDRED, whole)

    account_weights = {listing: values["revenue"] for listing, values in listing_ads.items()}
    ads_break_even, ads_coverage = ads_margin(account_weights)
    total_margin = total.pct()
    sales_coverage = _div(total.covered_revenue * HUNDRED, total.revenue)
    reserve, reserve_source, reserve_text = _reserve(profile, general_costs, month, total.revenue)
    recognized_share = _div(total.revenue, gross_all)

    missing: list[str] = []
    if profile.effective_tax_rate_percent is None:
        missing.append("imposto (Empresa e impostos)")
    if total.covered_revenue == 0 and profile.effective_tax_rate_percent is not None:
        missing.append("custo do produto")

    tacos_real = _div(total_spend * HUNDRED, gross_all)
    acos_real = _div(total_spend * HUNDRED, total_attributed)
    margin_ready = (ads_break_even is not None and ads_coverage is not None and ads_coverage >= MIN_COST_COVERAGE)
    reference = efficiency_reference(listing_ads)

    acos_max: Decimal | None
    tacos_max: Decimal | None
    tacos_break_even: Decimal | None
    basis: str | None
    if margin_ready:
        assert ads_break_even is not None
        acos_max = ads_break_even - reserve
        tacos_break_even = total_margin * recognized_share if (total_margin is not None and recognized_share is not None) else None
        tacos_max = (total_margin - reserve) * recognized_share if (total_margin is not None and recognized_share is not None) else None
        basis = "margem"
        status = "complete_actual" if (ads_coverage or ZERO) >= Decimal(95) else "estimated"
        explanation = (
            f"Margem de contribuição das vendas por Ads {_br(ads_break_even)}% (ACOS de equilíbrio) − {reserve_text}. "
            f"Custo do produto em {_br(ads_coverage or ZERO, 0)}% da receita atribuída."
        )
    elif reference is not None:
        acos_max = reference["acos"]
        tacos_break_even = None
        attributed_share = _div(total_attributed, gross_all)
        tacos_max = acos_max * attributed_share if attributed_share is not None else None
        basis = "eficiencia"
        status = "estimated"
        explanation = (
            f"Sem custo do produto suficiente ({_br(ads_coverage or ZERO, 0)}% da receita atribuída), não há limite de lucro. "
            f"Referência de eficiência: 90% da receita atribuída vem de anúncios com ACOS até {_br(acos_max)}%. "
            f"Os {reference['above_count']} anúncios acima disso (incluindo os sem venda) gastam "
            f"{_br(reference['above_spend_share'] or ZERO, 0)}% do investimento para trazer "
            f"{_br(reference['above_revenue_share'] or ZERO, 0)}% da receita atribuída. "
            f"Cadastre o custo do produto para a sugestão passar a ser pelo lucro."
        )
    else:
        acos_max = tacos_max = tacos_break_even = None
        basis = None
        status = "unavailable"
        explanation = "Sem relatório de Ads com vendas suficientes no mês para sugerir um limite."

    if acos_max is not None and acos_max <= 0:
        explanation += " A margem não comporta Ads com essa margem a preservar: rever preço, custo ou a margem mínima."
    attributed_share_pct = _div(total_attributed * HUNDRED, gross_all)
    if not sales_complete:
        tacos_real = tacos_max = tacos_break_even = attributed_share_pct = None
        explanation += (" As vendas importadas não cobrem o período dos Ads: TACOS e a participação dos Ads no "
                        "faturamento ficam indisponíveis até importar as vendas do período inteiro.")

    campaigns: dict[str, dict[str, Any]] = {}
    for name, weights in campaign_listing.items():
        attributed = sum(weights.values(), ZERO)
        break_even, coverage = ads_margin(weights)
        own = (
            margin_ready and break_even is not None and coverage is not None
            and coverage >= MIN_COST_COVERAGE and attributed >= MIN_CAMPAIGN_ATTRIBUTED
        )
        campaigns[name] = {
            "break_even_acos": _s(break_even) if own else None,
            "acos_max": _s(break_even - reserve) if own and break_even is not None else None,
            "cost_coverage_pct": _s(coverage, "1"),
            "margin_pct": break_even if own else None,
        }

    top_missing = sorted(margins["missing_cost"].items(), key=lambda item: item[1], reverse=True)
    missing_revenue = sum((value for _, value in top_missing), ZERO)
    unlock: list[dict[str, str | None]] = []
    running = ZERO
    for sku, revenue in top_missing:
        if missing_revenue and running >= missing_revenue * UNLOCK_SHARE:
            break
        running += revenue
        unlock.append({"sku": sku, "revenue": _s(revenue)})

    return {
        "month": month,
        "basis": basis,
        "status": status,
        "acos_max": _s(acos_max),
        "tacos_max": _s(tacos_max),
        "acos_break_even": _s(ads_break_even) if margin_ready else None,
        "tacos_break_even": _s(tacos_break_even),
        "acos_real": _s(acos_real),
        "tacos_real": _s(tacos_real),
        "attributed_share_pct": _s(attributed_share_pct, "0.1"),
        "sales_complete": sales_complete,
        "gross_revenue": _s(gross_all),
        "recognized_revenue": _s(total.revenue),
        "reserve_pct": _s(reserve),
        "reserve_source": reserve_source,
        "cost_coverage_ads_pct": _s(ads_coverage, "1"),
        "cost_coverage_sales_pct": _s(sales_coverage, "1"),
        "contribution_margin_pct": _s(total_margin),
        "missing": missing,
        "explanation": explanation,
        "reference": (
            {
                "acos": _s(reference["acos"]),
                "above_count": reference["above_count"],
                "above_spend": _s(reference["above_spend"]),
                "above_spend_share_pct": _s(reference["above_spend_share"], "1"),
                "above_revenue_share_pct": _s(reference["above_revenue_share"], "1"),
            } if reference else None
        ),
        "unlock_skus": unlock[:200],
        "unlock_skus_count": len(unlock),
        "unlock_revenue": _s(running),
        "campaigns": campaigns,
        "incremental_basis": basis == "margem",
    }
