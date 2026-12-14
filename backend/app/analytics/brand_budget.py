"""Verba de Ads por marca: limite mensal em reais e/ou piso em % do faturamento da marca.

Marca de cada anúncio, nesta ordem (a primeira que existir vale):

1. marca informada para o anúncio (MLB);
2. marca informada para o SKU — só se todos os SKUs vendidos no anúncio apontam para a mesma marca;
3. marca informada para a campanha em que o anúncio está — só se todas apontam para a mesma;
4. marca escrita no nome da campanha, antes do colchete ("Rofer [A]" → Rofer) — mesma condição;
5. sem marca. Duas marcas possíveis = conflito, que fica pendente até alguém informar.

Gasto segue a marca do anúncio (não a da campanha): um anúncio da Rofer numa campanha "1.Em Alta"
conta para a Rofer. Venda segue a marca do anúncio; venda sem anúncio usa a marca do SKU.

Regra por marca e mês (as duas são opcionais e podem coexistir):

- limite mensal: valor máximo aprovado em R$ para o mês (ex.: R$ 3.000 para a Rofer);
- piso em R$: valor mínimo que a marca tem de receber no mês (verba comprometida);
- piso: % do faturamento bruto da marca, sobre uma base escolhida:
  ``mes_anterior`` (conhecida antes do mês, recomendada), ``mes_atual`` (projetada pelo ritmo até o
  mês fechar; estimativa) ou ``meta`` (faturamento-meta informado).

Situação usa a projeção do gasto no fim do mês (gasto ÷ dias cobertos × dias do mês):
passou do limite (gasto > limite) · vai passar do limite (projeção > limite) · abaixo do piso (projeção < piso)
· dentro da regra · sem regra. Sugestões dizem onde pôr ou tirar verba, com o critério escrito; nada
é alterado no Mercado Livre.
"""

from __future__ import annotations

import calendar
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics import sales_completeness
from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
NO_BRAND = "Sem marca"
FLOOR_BASES = ("mes_anterior", "mes_atual", "meta")
_CAMPAIGN_BRAND = re.compile(r"^\s*(.+?)\s*\[")


def brand_key(name: str) -> str:
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text).strip().lower()


def brand_from_campaign(name: str | None) -> str | None:
    match = _CAMPAIGN_BRAND.match(name or "")
    if not match:
        return None
    brand = match.group(1).strip()
    return brand or None


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _s(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(CENT, rounding=ROUND_HALF_UP))


def _pct(num: Decimal | None, den: Decimal | None) -> Decimal | None:
    if num is None or den is None or den == 0:
        return None
    return num / den * HUNDRED


def _month_bounds(month: str) -> tuple[date, date]:
    year, mon = int(month[:4]), int(month[5:7])
    return date(year, mon, 1), date(year, mon, calendar.monthrange(year, mon)[1])


def _days(spans: set[tuple[date, date]]) -> int:
    days: set[date] = set()
    for start, end in spans:
        cursor = start
        while cursor <= end:
            days.add(cursor)
            cursor += timedelta(days=1)
    return len(days)


# --------------------------------------------------------------------------------------------
# Marca de cada anúncio
# --------------------------------------------------------------------------------------------

@dataclass
class BrandResolver:
    canonical: dict[str, str]  # chave normalizada → nome exibido
    by_listing: dict[str, str]
    by_sku: dict[str, str]
    by_campaign_manual: dict[str, str]
    listing_campaigns: dict[str, set[str]]
    listing_skus: dict[str, set[str]]
    resolved: dict[str, tuple[str | None, str, list[str]]] = field(default_factory=dict)
    aliases: dict[str, str] = field(default_factory=dict)  # chave do nome de origem → marca de verba

    def name(self, brand: str) -> str:
        target = self.aliases.get(brand_key(brand))
        if target is not None:
            return self.canonical.setdefault(brand_key(target), target.strip())
        return self.canonical.setdefault(brand_key(brand), brand.strip())

    def listing(self, listing_id: str | None) -> tuple[str | None, str, list[str]]:
        """(marca, origem, candidatas). Origem: anuncio, sku, campanha, nome_da_campanha, conflito, sem_marca."""
        if not listing_id:
            return None, "sem_marca", []
        if listing_id in self.resolved:
            return self.resolved[listing_id]
        result: tuple[str | None, str, list[str]]
        if listing_id in self.by_listing:
            result = (self.name(self.by_listing[listing_id]), "anuncio", [])
        else:
            result = (None, "sem_marca", [])
            sku_brands = {self.name(self.by_sku[s]) for s in self.listing_skus.get(listing_id, set()) if s in self.by_sku}
            campaigns = self.listing_campaigns.get(listing_id, set())
            manual = {self.name(self.by_campaign_manual[c]) for c in campaigns if c in self.by_campaign_manual}
            named = {self.name(b) for c in campaigns if (b := brand_from_campaign(c))}
            for found, origin in ((sku_brands, "sku"), (manual, "campanha"), (named, "nome_da_campanha")):
                if len(found) == 1:
                    result = (next(iter(found)), origin, [])
                    break
                if len(found) > 1:
                    result = (None, "conflito", sorted(found))
                    break
        self.resolved[listing_id] = result
        return result

    def line(self, listing_id: str | None, sku: str | None) -> str | None:
        brand, _, _ = self.listing(listing_id)
        if brand is None and sku and sku in self.by_sku:
            return self.name(self.by_sku[sku])
        return brand


def build_resolver(store: LocalStore, workspace_id: str, profile_id: str, sales_lines: list[dict[str, Any]],
                   ads_facts: list[dict[str, Any]]) -> BrandResolver:
    mapping = store.list_brand_mapping(workspace_id, profile_id)
    # Nome exibido de cada marca: o do nome da campanha vence ("rofer" informado à mão vira "Rofer");
    # marcas que só existem na ligação manual usam a primeira grafia informada.
    canonical: dict[str, str] = {}
    listing_campaigns: dict[str, set[str]] = defaultdict(set)
    for fact in ads_facts:
        if fact.get("ad_id") and fact.get("campaign_name"):
            listing_campaigns[str(fact["ad_id"])].add(str(fact["campaign_name"]))
        named = brand_from_campaign(fact.get("campaign_name"))
        if named:
            canonical.setdefault(brand_key(named), named)
    by_type: dict[str, dict[str, str]] = {"listing": {}, "sku": {}, "campaign": {}}
    for entry in sorted(mapping, key=lambda e: e["created_at"]):
        by_type[entry["key_type"]][entry["key"]] = entry["brand"]
        canonical.setdefault(brand_key(entry["brand"]), entry["brand"].strip())
    listing_skus: dict[str, set[str]] = defaultdict(set)
    for line in sales_lines:
        if line.get("listing_id") and line.get("sku"):
            listing_skus[str(line["listing_id"])].add(str(line["sku"]))
    aliases = {a["source_key"]: a["target_brand"] for a in store.list_brand_aliases(workspace_id, profile_id)}
    return BrandResolver(canonical, by_type["listing"], by_type["sku"], by_type["campaign"], listing_campaigns, listing_skus,
                         aliases=aliases)


# --------------------------------------------------------------------------------------------
# Verba por marca
# --------------------------------------------------------------------------------------------

@dataclass
class BrandAcc:
    revenue_month: Decimal = ZERO
    revenue_prev: Decimal = ZERO
    revenue_ads_days: Decimal = ZERO
    spend: Decimal = ZERO
    attributed: Decimal = ZERO
    listings: dict[str, dict[str, Any]] = field(default_factory=dict)

    def listing(self, listing_id: str, title: str | None) -> dict[str, Any]:
        item = self.listings.setdefault(listing_id, {"listing_id": listing_id, "title": title, "spend": ZERO,
                                                     "revenue": ZERO, "attributed": ZERO, "advertised": False})
        if title and not item["title"]:
            item["title"] = title
        return item


def _money_br(value: Decimal) -> str:
    q = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    whole, _, frac = f"{abs(q):f}".partition(".")
    return f"R$ {'-' if q < 0 else ''}{int(whole):,}".replace(",", ".") + f",{frac}"


def _pace(spend: Decimal | None, days_done: int, remaining: int, cap: Decimal | None, floor: Decimal | None,
          campaigns: dict[str, Any] | None) -> dict[str, Any]:
    """Quanto gastar por dia daqui ao fim do mês para cumprir a regra, contra o ritmo atual e o orçamento
    diário configurado nas campanhas com o nome da marca. Mês fechado (sem dias restantes) = só o ritmo."""
    current = spend / Decimal(days_done) if (spend is not None and days_done) else None
    daily_max = max((cap - spend) / Decimal(remaining), ZERO) if (cap is not None and spend is not None and remaining) else None
    daily_min = max((floor - spend) / Decimal(remaining), ZERO) if (floor is not None and spend is not None and remaining) else None
    configured = campaigns["daily"] if campaigns else None
    # Quanto dá para gastar até o fim do mês no ritmo do orçamento diário configurado hoje.
    max_possible = spend + configured * Decimal(remaining) if (spend is not None and configured is not None and remaining) else None
    floor_unreachable = bool(max_possible is not None and floor is not None and max_possible < floor)
    budget_allows_over_cap = bool(max_possible is not None and cap is not None and max_possible > cap)
    text: str | None = None
    if remaining and spend is not None and (daily_max is not None or daily_min is not None):
        if daily_min is not None and daily_max is not None:
            parts = [f"Entre {_money_br(daily_min)} e {_money_br(daily_max)} por dia nos {remaining} dias restantes"]
        elif daily_max is not None:
            parts = [f"Até {_money_br(daily_max)} por dia nos {remaining} dias restantes"]
        else:
            parts = [f"Pelo menos {_money_br(daily_min or ZERO)} por dia nos {remaining} dias restantes"]
        if current is not None:
            parts.append(f" (ritmo atual {_money_br(current)}/dia)")
        if configured is not None:
            parts.append(f"; orçamento diário das campanhas da marca: {_money_br(configured)}")
        parts.append(".")
        if floor_unreachable and max_possible is not None and floor is not None:
            parts.append(f" No ritmo desse orçamento o mês fecha em no máximo {_money_br(max_possible)}: não chega ao piso de "
                         f"{_money_br(floor)} sem subir o orçamento diário.")
        elif budget_allows_over_cap and daily_max is not None and configured is not None:
            parts.append(f" O orçamento diário permite passar do limite: limite as campanhas a {_money_br(daily_max)}/dia "
                         "no total ou acompanhe o gasto.")
        text = "".join(parts)
    return {
        "remaining_days": remaining,
        "current_daily": _s(current),
        "daily_max_to_cap": _s(daily_max),
        "daily_min_to_floor": _s(daily_min),
        "campaigns_daily_budget": _s(configured),
        "campaigns": sorted(campaigns["campaigns"]) if campaigns else [],
        "max_possible": _s(max_possible),
        "floor_unreachable": floor_unreachable,
        "budget_allows_over_cap": budget_allows_over_cap,
        "text": text,
    }


def _status(cap: Decimal | None, floor: Decimal | None, spend: Decimal, projection: Decimal | None) -> str:
    if cap is None and floor is None:
        return "sem_regra"
    if projection is None:
        return "sem_gasto_publicado"
    if cap is not None and spend > cap:
        return "passou_do_teto"
    if cap is not None and projection > cap:
        return "vai_passar_do_teto"
    if floor is not None and projection < floor:
        return "abaixo_do_piso"
    return "dentro_da_regra"


def brand_budget(store: LocalStore, *, workspace_id: str, profile_id: str, month: str,
                 rules_override: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Limite mensal e piso por marca contra gasto e projeção.

    ``rules_override`` = simulação: as regras informadas substituem as salvas só neste cálculo, sem
    gravar nada. Serve para testar valores (hoje R$ 3.000, amanhã outro) antes de aprovar.
    """
    month_start, month_end = _month_bounds(month)
    prev_end = month_start - timedelta(days=1)
    prev_start = prev_end.replace(day=1)
    days_in_month = month_end.day

    lines_month = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=month_start.isoformat(), date_to=month_end.isoformat())
    lines_prev = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=prev_start.isoformat(), date_to=prev_end.isoformat())
    all_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
    month_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                       start_date=month_start.isoformat(), end_date=month_end.isoformat())
    resolver = build_resolver(store, workspace_id, profile_id, lines_month + lines_prev, all_ads)

    spans: set[tuple[date, date]] = set()
    for fact in month_ads:
        start = fact.get("period_start") or fact.get("date")
        end = fact.get("period_end") or fact.get("date")
        if start and end:
            spans.add((date.fromisoformat(str(start)[:10]), date.fromisoformat(str(end)[:10])))
    ads_days = _days(spans)
    ads_from = min((s for s, _ in spans), default=None)
    ads_to = max((e for _, e in spans), default=None)
    # TACOS da marca = gasto ÷ faturamento nos dias dos Ads: só com vendas completas nesses dias.
    sales_ok = bool(ads_from and ads_to) and sales_completeness.evidence(store, workspace_id, profile_id).covers(ads_from, ads_to)
    factor = Decimal(days_in_month) / Decimal(ads_days) if ads_days else None

    # Dias que faltam depois do último dia com gasto publicado: é onde ainda dá para agir.
    remaining_days = (month_end - ads_to).days if (ads_to and ads_to < month_end) else 0
    campaign_budgets: dict[str, dict[str, Any]] = defaultdict(lambda: {"daily": ZERO, "campaigns": []})
    config = store.latest_campaign_config(workspace_id, profile_id)  # exportação mais recente entre os dois relatórios
    for name, row in config.items():
        named = brand_from_campaign(name)
        budget = _d(row.get("daily_budget"))
        if not named or budget is None or str(row.get("status") or "").lower().startswith("paus"):
            continue
        entry = campaign_budgets[resolver.name(named)]
        entry["daily"] += budget
        entry["campaigns"].append(name)

    sales_dates = [str(line["order_date"])[:10] for line in lines_month if line.get("order_date")]
    sales_to = date.fromisoformat(max(sales_dates)) if sales_dates else None
    sales_days = (sales_to - month_start).days + 1 if sales_to else 0
    sales_complete = sales_to is not None and sales_to >= month_end

    brands: dict[str, BrandAcc] = defaultdict(BrandAcc)
    for line in lines_month:
        brand: str = resolver.line(line.get("listing_id"), line.get("sku")) or NO_BRAND
        value = _d(line.get("line_amount")) or ZERO
        acc = brands[brand]
        acc.revenue_month += value
        day = date.fromisoformat(str(line["order_date"])[:10])
        if ads_from and ads_to and ads_from <= day <= ads_to:
            acc.revenue_ads_days += value
            if line.get("listing_id"):
                acc.listing(str(line["listing_id"]), line.get("product_name"))["revenue"] += value
    for line in lines_prev:
        brand = resolver.line(line.get("listing_id"), line.get("sku")) or NO_BRAND
        brands[brand].revenue_prev += _d(line.get("line_amount")) or ZERO
    for fact in month_ads:
        listing_id = str(fact.get("ad_id") or "")
        found, _, _ = resolver.listing(listing_id)
        acc = brands[found or NO_BRAND]
        spend = _d(fact.get("spend")) or ZERO
        attributed = _d(fact.get("total_attributed_revenue")) or ZERO
        acc.spend += spend
        acc.attributed += attributed
        item = acc.listing(listing_id, fact.get("listing_title"))
        item["spend"] += spend
        item["attributed"] += attributed
        item["advertised"] = True

    rules = {brand_key(r["brand"]): r for r in store.list_brand_budget_rules(workspace_id, profile_id, month)}
    for override in rules_override or []:
        rules[brand_key(override["brand"])] = {**override, "valid_from": month, "author": "simulação", "created_at": None}
    for saved_rule in rules.values():
        brands.setdefault(resolver.name(saved_rule["brand"]), BrandAcc())

    rows: list[dict[str, Any]] = []
    for brand, acc in brands.items():
        rule: dict[str, Any] | None = rules.get(brand_key(brand)) if brand != NO_BRAND else None
        cap = _d((rule or {}).get("cap_amount"))
        floor_pct = _d((rule or {}).get("floor_pct"))
        base_kind = (rule or {}).get("floor_base") or "mes_anterior"
        target = _d((rule or {}).get("target_revenue"))
        base_value: Decimal | None = None
        base_estimated = False
        if floor_pct is not None:
            if base_kind == "mes_anterior":
                # Sem nenhuma venda importada no mês anterior a base é ausente: piso de "X% do faturamento" sobre
                # R$ 0 daria um piso de R$ 0 que parece real. Marca sem venda COM relatório do mês é zero legítimo.
                base_value = acc.revenue_prev if lines_prev else None
            elif base_kind == "mes_atual":
                if sales_complete:
                    base_value = acc.revenue_month
                elif sales_days:
                    base_value = acc.revenue_month / Decimal(sales_days) * Decimal(days_in_month)
                    base_estimated = True
            elif base_kind == "meta":
                base_value = target
        floor_pct_amount = (floor_pct / HUNDRED * base_value) if (floor_pct is not None and base_value is not None) else None
        floor_fixed = _d((rule or {}).get("floor_amount"))
        # Com piso em % e piso em R$, valem os dois: o piso efetivo é o maior.
        floor_options = [v for v in (floor_pct_amount, floor_fixed) if v is not None]
        floor = max(floor_options) if floor_options else None
        projection = (acc.spend * factor) if factor is not None else None
        effective = acc.spend if ads_days >= days_in_month else projection
        status = _status(cap, floor, acc.spend, effective) if brand != NO_BRAND else "sem_marca"

        pace = _pace(acc.spend if ads_days else None, ads_days, remaining_days, cap, floor,
                     campaign_budgets.get(brand) if brand != NO_BRAND else None)

        listings = list(acc.listings.values())
        # Gasto mínimo para um anúncio contar como "provado": R$ 10 ou 1% do gasto da marca, o maior.
        # Abaixo disso, venda ÷ gasto vira número enorme por acaso (R$ 0,30 de gasto e R$ 5 mil de venda).
        min_spend = max(Decimal(10), acc.spend * Decimal("0.01"))
        # Onde pôr verba: anúncios da marca com gasto provado e venda própria, maior venda por real gasto.
        receive = sorted(
            (i for i in listings if i["spend"] >= min_spend and i["revenue"] > 0),
            key=lambda i: i["revenue"] / i["spend"], reverse=True,
        )[:5]
        # Sem anúncio: os que mais vendem sem gasto nenhum — candidatos a entrar numa campanha.
        not_advertised = sorted((i for i in listings if not i["advertised"] and i["revenue"] > 0),
                                key=lambda i: i["revenue"], reverse=True)[:3]
        # Onde cortar: primeiro gasto sem venda própria nem receita atribuída (maior gasto primeiro);
        # depois, com gasto provado, a menor venda própria por real gasto.
        wasted = sorted((i for i in listings if i["spend"] > 0 and i["revenue"] + i["attributed"] == 0),
                        key=lambda i: i["spend"], reverse=True)
        weak = sorted((i for i in listings if i["spend"] >= min_spend and i["revenue"] + i["attributed"] > 0),
                      key=lambda i: i["revenue"] / i["spend"])
        cut = (wasted + weak)[:5]

        def item_out(i: dict[str, Any]) -> dict[str, Any]:
            return {"listing_id": i["listing_id"], "title": i["title"], "spend": _s(i["spend"]),
                    "revenue": _s(i["revenue"]), "attributed_revenue": _s(i["attributed"]),
                    "own_roas": _s(i["revenue"] / i["spend"]) if i["spend"] else None}

        rows.append({
            "brand": brand,
            "rule": {
                "cap_amount": _s(cap), "floor_pct": _s(floor_pct), "floor_base": base_kind if floor_pct is not None else None,
                "target_revenue": _s(target), "floor_amount": _s(floor_fixed),
                "valid_from": (rule or {}).get("valid_from"), "valid_to": (rule or {}).get("valid_to"),
                "updated_at": (rule or {}).get("created_at"), "author": (rule or {}).get("author"),
            },
            "floor_pct_amount": _s(floor_pct_amount),
            # Ausente é ausente: sem venda nenhuma importada na janela, o faturamento não é R$ 0,00.
            "revenue_month": _s(acc.revenue_month) if lines_month else None,
            "revenue_previous_month": _s(acc.revenue_prev) if lines_prev else None,
            "revenue_ads_days": _s(acc.revenue_ads_days) if ads_days else None,
            "floor_base_value": _s(base_value),
            "floor_base_estimated": base_estimated,
            "floor_amount": _s(floor),
            "spend": _s(acc.spend) if ads_days else None,
            "projection": _s(projection),
            "attributed_revenue": _s(acc.attributed) if ads_days else None,
            "tacos": _s(_pct(acc.spend, acc.revenue_ads_days)) if ads_days and sales_ok else None,
            "to_floor": _s(max(floor - effective, ZERO)) if (floor is not None and effective is not None) else None,
            "room_to_cap": _s(cap - effective) if (cap is not None and effective is not None) else None,
            "status": status,
            "pace": pace,
            "listings_advertised": sum(1 for i in listings if i["advertised"]),
            "suggestions": {
                "receive": [item_out(i) for i in receive],
                "start_advertising": [item_out(i) for i in not_advertised],
                "cut": [item_out(i) for i in cut],
            },
        })
    rows.sort(key=lambda r: (r["brand"] == NO_BRAND, -(Decimal(r["spend"] or "0")), -(Decimal(r["revenue_month"] or "0"))))

    unmapped = next((r for r in rows if r["brand"] == NO_BRAND), None)
    total_revenue = sum((Decimal(r["revenue_month"] or "0") for r in rows), ZERO)
    total_spend = sum((Decimal(r["spend"] or "0") for r in rows), ZERO)
    conflicts = sum(1 for v in resolver.resolved.values() if v[1] == "conflito")
    warnings = []
    if ads_days and not sales_ok:
        warnings.append("As vendas importadas não cobrem o período dos Ads: TACOS por marca fica indisponível e o faturamento "
                        "por marca é de um recorte. Importe as vendas do mês inteiro.")
    if not ads_days:
        warnings.append("Nenhum relatório de Ads publicado dentro do mês: gasto, projeção e situação ficam vazios.")
    elif ads_days < days_in_month:
        warnings.append(
            f"Gasto até {ads_to.strftime('%d/%m/%Y') if ads_to else '?'} ({ads_days} de {days_in_month} dias); "
            "a situação usa a projeção do gasto até o fim do mês (estimativa)."
        )
    if unmapped and total_revenue and Decimal(unmapped["revenue_month"] or "0") > 0:
        share = _pct(Decimal(unmapped["revenue_month"] or "0"), total_revenue) or ZERO
        share_text = str(share.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)).replace(".", ",")
        warnings.append(
            f"{share_text}% do faturamento do mês está sem marca e não entra em piso nem limite de nenhuma marca. "
            "Informe a marca dos anúncios pendentes."
        )
    if conflicts:
        warnings.append(f"{conflicts} anúncios estão em campanhas de marcas diferentes; informe a marca de cada um.")

    return {
        "month": month,
        "simulated": bool(rules_override),
        "remaining_days": remaining_days,
        "days_in_month": days_in_month,
        "ads_coverage": {"days": ads_days, "from": ads_from.isoformat() if ads_from else None,
                         "to": ads_to.isoformat() if ads_to else None, "complete": ads_days >= days_in_month},
        "sales_coverage": {"to": sales_to.isoformat() if sales_to else None, "complete": sales_complete},
        "previous_month": prev_start.isoformat()[:7],
        "rows": rows,
        "totals": {"revenue_month": _s(total_revenue) if lines_month else None, "spend": _s(total_spend) if ads_days else None,
                   "unmapped_revenue": unmapped["revenue_month"] if unmapped else "0.00",
                   "unmapped_spend": unmapped["spend"] if unmapped else None, "conflicts": conflicts},
        "rules_help": {
            "teto": "valor máximo aprovado em R$ por mês; passou do limite = gasto maior que o limite; vai passar = projeção maior que o limite.",
            "vigencia": ("cada regra vale a partir de um mês, até outro ou sem fim; nos meses seguintes ela continua valendo "
                         "até você salvar outra. Mudar a regra de um mês não apaga as anteriores."),
            "ritmo": ("por dia daqui ao fim do mês = (limite ou piso − gasto até o último dia publicado) ÷ dias restantes; "
                      "orçamento diário = soma das campanhas ativas com o nome da marca no relatório de campanhas."),
            "piso": "% do faturamento bruto da marca e/ou valor mínimo em R$ (vale o maior); abaixo do piso = projeção do gasto menor que o piso.",
            "mes_anterior": "faturamento da marca no mês anterior inteiro (conhecido antes do mês).",
            "mes_atual": "faturamento da marca no mês; enquanto o mês não fecha, projetado pelo ritmo (estimativa).",
            "meta": "faturamento-meta da marca informado por você.",
            "receive": "anúncios da marca com gasto de pelo menos R$ 10 (ou 1% do gasto da marca) e venda própria, em ordem de venda própria por real gasto.",
            "start_advertising": "anúncios da marca que mais venderam no mês sem nenhum gasto de Ads.",
            "cut": "primeiro anúncios com gasto e nenhuma venda própria nem receita atribuída (maior gasto primeiro); depois os de menor venda própria por real gasto.",
        },
        "warnings": warnings,
    }


def listing_brands(store: LocalStore, *, workspace_id: str, profile_id: str, month: str, status: str = "pendentes",
                   page: int = 1, page_size: int = 50, search: str | None = None) -> dict[str, Any]:
    """Anúncios com venda ou gasto no mês e a marca de cada um (para revisar e informar)."""
    month_start, month_end = _month_bounds(month)
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=month_start.isoformat(), date_to=month_end.isoformat())
    all_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
    month_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                       start_date=month_start.isoformat(), end_date=month_end.isoformat())
    resolver = build_resolver(store, workspace_id, profile_id, lines, all_ads)
    items: dict[str, dict[str, Any]] = {}

    def item(listing_id: str) -> dict[str, Any]:
        return items.setdefault(listing_id, {"listing_id": listing_id, "title": None, "skus": set(), "campaigns": set(),
                                             "revenue": ZERO, "spend": ZERO})

    for line in lines:
        if not line.get("listing_id"):
            continue
        it = item(str(line["listing_id"]))
        it["revenue"] += _d(line.get("line_amount")) or ZERO
        it["title"] = it["title"] or line.get("product_name")
        if line.get("sku"):
            it["skus"].add(str(line["sku"]))
    for fact in month_ads:
        it = item(str(fact.get("ad_id")))
        it["spend"] += _d(fact.get("spend")) or ZERO
        it["title"] = it["title"] or fact.get("listing_title")
    for fact in all_ads:
        if str(fact.get("ad_id")) in items and fact.get("campaign_name"):
            items[str(fact["ad_id"])]["campaigns"].add(str(fact["campaign_name"]))
    rows = []
    needle = (search or "").strip().lower()
    for listing_id, it in items.items():
        brand, origin, candidates = resolver.listing(listing_id)
        if status == "pendentes" and brand is not None:
            continue
        if needle and needle not in f"{listing_id} {it['title'] or ''} {' '.join(it['skus'])}".lower():
            continue
        rows.append({"listing_id": listing_id, "title": it["title"], "skus": sorted(it["skus"]),
                     "campaigns": sorted(it["campaigns"]), "revenue": _s(it["revenue"]), "spend": _s(it["spend"]),
                     "brand": brand, "origin": origin, "candidates": candidates})
    rows.sort(key=lambda r: (Decimal(r["revenue"]) + Decimal(r["spend"]) * 10), reverse=True)
    total = len(rows)
    start = (page - 1) * page_size
    known = sorted({resolver.name(b) for b in resolver.canonical.values()} | {
        resolver.name(b) for f in all_ads if (b := brand_from_campaign(f.get("campaign_name")))})
    return {"month": month, "rows": rows[start:start + page_size], "total": total, "page": page, "page_size": page_size,
            "has_more": start + page_size < total, "brands": known,
            "pending_revenue": _s(sum((Decimal(r["revenue"]) for r in rows if r["brand"] is None), ZERO)) if status == "pendentes" else None}


MAPPING_KEY_COLUMNS = {
    "listing": ("anuncio", "mlb", "# de anuncio", "listing", "listing_id", "anuncio (mlb)", "codigo do anuncio"),
    "sku": ("sku",),
    # EAN/GTIN do ERP: o SKU das vendas desta conta é o próprio EAN.
    "ean": ("ean", "gtin", "codigo de barras", "ean13"),
}


def parse_mapping_file(content: bytes, file_name: str) -> dict[str, Any]:
    """Planilha com a coluna Marca e Anúncio (MLB), SKU ou EAN — por exemplo, a administração de pedidos do ERP.

    Só as colunas de marca e de chave são lidas (nome de cliente, endereço e o resto ficam de fora).
    Chave repetida com a mesma marca vira uma linha; chave com marcas diferentes fica de fora e é contada.
    """
    def norm(value: Any) -> str:
        return brand_key(str(value or ""))

    def pick(keys: list[str]) -> tuple[int | None, dict[str, int]]:
        brand_col = next((i for i, k in enumerate(keys) if k in ("marca", "brand")), None)
        found: dict[str, int] = {}
        for kind, names in MAPPING_KEY_COLUMNS.items():
            index = next((i for i, k in enumerate(keys) if k in names), None)
            if index is not None:
                found[kind] = index
        return brand_col, found

    def rows_iter() -> Any:
        if file_name.lower().endswith((".xlsx", ".xlsm")):
            import io

            from openpyxl import load_workbook

            book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            try:
                yield from book.worksheets[0].iter_rows(values_only=True)
            finally:
                book.close()
        else:
            import csv
            import io

            text = content.decode("utf-8-sig", errors="replace")
            dialect = csv.Sniffer().sniff(text[:2000], delimiters=";,\t") if text.strip() else csv.excel
            yield from csv.reader(io.StringIO(text), dialect)

    brand_col: int | None = None
    key_cols: dict[str, int] = {}
    header_seen = False
    chosen: dict[tuple[str, str], str] = {}
    conflicts: set[tuple[str, str]] = set()
    read = 0
    for number, raw in enumerate(rows_iter()):
        row = list(raw)
        if not header_seen:
            if number >= 10:
                break
            brand_col, key_cols = pick([norm(v) for v in row])
            header_seen = brand_col is not None and bool(key_cols)
            continue
        read += 1
        if read > 300_000:
            break

        def cell(col: int | None, r: list[Any] = row) -> str:
            return str(r[col]).strip() if col is not None and col < len(r) and r[col] is not None else ""

        brand = cell(brand_col)
        if not brand:
            continue
        listing = cell(key_cols.get("listing")).upper().replace("-", "")
        sku = cell(key_cols.get("sku")) or cell(key_cols.get("ean"))
        sku = sku.removesuffix(".0")
        if listing:
            key = ("listing", listing)
        elif sku:
            key = ("sku", sku)
        else:
            continue
        if key in conflicts:
            continue
        if key in chosen and brand_key(chosen[key]) != brand_key(brand):
            conflicts.add(key)
            del chosen[key]
            continue
        chosen.setdefault(key, brand)
    if not header_seen:
        raise ValueError("A planilha precisa da coluna Marca e de Anúncio (MLB), SKU ou EAN.")
    items = [{"key_type": kind, "key": key, "brand": brand} for (kind, key), brand in chosen.items()]
    if not items:
        raise ValueError("Nenhuma linha com marca e anúncio, SKU ou EAN preenchidos.")
    return {"items": items, "rows_read": read, "conflicts": len(conflicts),
            "brands": sorted({brand_key(b): b for b in chosen.values()}.values(), key=brand_key)}


def rule_history(store: LocalStore, *, workspace_id: str, profile_id: str, month: str, brand: str) -> list[dict[str, Any]]:
    """Versões da regra da marca que cobrem o mês (a primeira é a que vale), com a vigência de cada uma."""
    key = brand_key(brand)
    return [
        {k: v.get(k) for k in ("cap_amount", "floor_pct", "floor_base", "target_revenue", "floor_amount", "valid_from",
                               "valid_to", "author", "created_at")}
        for v in store.list_brand_budget_rule_versions(workspace_id, profile_id, month)
        if brand_key(v["brand"]) == key
    ]


def alias_suggestions(store: LocalStore, *, workspace_id: str, profile_id: str, month: str) -> dict[str, Any]:
    """Marcas que vieram de planilha (ERP) e ainda não contam como uma marca de verba.

    Sugestão: quando a maior parte do faturamento de uma marca de origem está em anúncios de campanhas com o
    nome de uma marca de verba ("LAGUIOLE LA TOUR" em anúncios das campanhas "Rofer"), o app propõe agrupar.
    Nada é agrupado sem confirmação.
    """
    month_start, month_end = _month_bounds(month)
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=month_start.isoformat(), date_to=month_end.isoformat())
    all_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
    mapping = store.list_brand_mapping(workspace_id, profile_id)
    aliases = {a["source_key"]: a for a in store.list_brand_aliases(workspace_id, profile_id)}
    by_listing = {m["key"]: m["brand"] for m in mapping if m["key_type"] == "listing"}
    by_sku = {m["key"]: m["brand"] for m in mapping if m["key_type"] == "sku"}
    listing_campaign_brands: dict[str, set[str]] = defaultdict(set)
    campaign_brands: dict[str, str] = {}
    for fact in all_ads:
        named = brand_from_campaign(fact.get("campaign_name"))
        if named:
            campaign_brands.setdefault(brand_key(named), named)
            if fact.get("ad_id"):
                listing_campaign_brands[str(fact["ad_id"])].add(brand_key(named))
    revenue: dict[str, Decimal] = defaultdict(lambda: ZERO)
    advertised: dict[str, Decimal] = defaultdict(lambda: ZERO)
    overlap: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(lambda: ZERO))
    names: dict[str, str] = {}
    for line in lines:
        listing = str(line.get("listing_id") or "")
        source = by_listing.get(listing) or by_sku.get(str(line.get("sku") or ""))
        if not source:
            continue
        key = brand_key(source)
        names.setdefault(key, source)
        value = _d(line.get("line_amount")) or ZERO
        revenue[key] += value
        targets = listing_campaign_brands.get(listing, set())
        if targets:
            advertised[key] += value
        if len(targets) == 1:
            overlap[key][next(iter(targets))] += value
    rows = []
    for key, total in sorted(revenue.items(), key=lambda kv: kv[1], reverse=True):
        if key in campaign_brands:
            continue  # já é uma marca de verba (mesmo nome das campanhas)
        best_key, best_value = max(overlap[key].items(), key=lambda kv: kv[1], default=(None, ZERO))
        # Onde a marca de origem é anunciada, quanto vai para as campanhas de uma marca de verba; e quanto do
        # faturamento dela isso representa. Sugere com 80%+ dos anunciados e 20%+ do faturamento.
        share_ads = (best_value / advertised[key] * HUNDRED) if advertised[key] else None
        share_total = (best_value / total * HUNDRED) if total else None
        current = aliases.get(key)
        strong = share_ads is not None and share_total is not None and share_ads >= 80 and share_total >= 20
        rows.append({
            "source": names[key],
            "revenue_month": _s(total),
            "grouped_as": current["target_brand"] if current else None,
            "suggested": campaign_brands[best_key] if (best_key and strong and not current) else None,
            "evidence": (f"Nos anúncios em campanha, {int(share_ads)}% do faturamento de {names[key]} está nas campanhas "
                         f"{campaign_brands[best_key]} ({int(share_total)}% do faturamento total)")
            if best_key and share_ads is not None and share_total is not None else None,
        })
    return {"month": month, "rows": rows, "brands": sorted(campaign_brands.values(), key=brand_key)}
