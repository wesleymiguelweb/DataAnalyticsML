"""Inteligência dos anúncios de Ads: do que aconteceu ao que fazer, com a evidência de cada número.

Entrada: as linhas do relatório "Anúncios patrocinados" (uma por campanha × anúncio, período inteiro). Saída: um painel
que responde, na ordem em que a pessoa decide, o que o curso de ciência de dados chama de tipos de análise
(``docs/references/icd-bi-guide.md``):

* **Descritiva** - totais, concentração (Pareto) e gasto por situação do anúncio;
* **Diagnóstica** - por que o ROAS de cada campanha difere do da conta: ``ROAS = conversão × ticket ÷ CPC`` é uma
  identidade, então a diferença se decompõe em três efeitos exatos (em logaritmo), sem afirmar causa;
* **Inferencial** - intervalo de 95% da conversão (Wilson) e do ROAS (bootstrap por anúncio) de cada campanha, e a
  pergunta "este anúncio vende menos (ou mais) do que as irmãs da campanha?" como teste binomial, com correção de
  falsas descobertas (Benjamini-Hochberg);
* **Prescritiva** - o que fazer com cada anúncio e a regra de parada: quantos cliques sem venda bastam para concluir
  que o anúncio não converte como a campanha, e quanto isso custa;
* **Exploratória / agrupamento** - perfis de anúncio por K-means (K escolhido por silhueta) sobre gasto, custo por
  clique, conversão e retorno;
* **Texto** - termos dos títulos associados a retorno acima ou abaixo da conta (associação, nunca causa).

Preditiva, coorte e sentimento dependem de dados que os relatórios deste período não trazem (série por dia, vários
períodos, texto de avaliações): saem em ``coverage`` como indisponíveis, com o motivo e o que importar.

Regras (AGENTS.md §5, §6.1 e §8): dinheiro em ``Decimal``; razão = razão das somas; ausente nunca vira zero (pedido
desconhecido fica fora do teste); tudo é determinístico (semente fixa) e reproduzível; os textos são moldes preenchidos
com números calculados aqui, nunca texto livre de modelo; nada altera campanha ou anúncio no Mercado Livre.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from itertools import pairwise
from typing import Any

import numpy as np
from scipy.spatial.distance import cdist
from scipy.stats import binom

VERSION = "ads_intelligence/v1"
SEED = 20261212
ALPHA = 0.05                 # "sem venda com evidência": a chance de 0 vendas por acaso fica abaixo de 5%
FDR = 0.10                   # falsas descobertas aceitas nas listas de anúncios fora do esperado
Z95 = 1.959964
BOOTSTRAP = 1000
MIN_CLICKS_HIGHLIGHT = 30
MIN_ORDERS_HIGHLIGHT = 2
HIGHLIGHT_LIFT = 1.25        # ROAS ajustado pelo menos 25% acima do da campanha
PRACTICAL_GAP = 0.05         # diferença menor que 5% contra a conta não conta como acima ou abaixo, mesmo "significativa"
MIN_ROWS_PROFILES = 60
MAX_SILHOUETTE_POINTS = 1500
MAX_SCATTER_POINTS = 1200
MAX_K = 6
WEAK_SILHOUETTE = 0.20
SILHOUETTE_TOLERANCE = 0.02  # K mais simples cuja silhueta fica a até 0,02 da melhor
TERM_MIN_ADS = 15
TERM_MIN_SPEND = Decimal(50)
TERM_LIMIT = 24
CENT = Decimal("0.01")

ACTIVE, PAUSED, INACTIVE, MOVED, UNKNOWN = "ativo", "pausado", "desativado", "movido", "desconhecido"
OUT_OF_AIR = {PAUSED, INACTIVE, MOVED}
STATUS_LABEL = {ACTIVE: "Ativo", PAUSED: "Pausado", INACTIVE: "Desativado", MOVED: "Movido para outra campanha",
                UNKNOWN: "Status não informado"}

VERDICTS: dict[str, tuple[str, str]] = {
    "sem_venda_forte": ("Sem venda, com evidência forte",
                        "Gastou e não vendeu, e isso é improvável por acaso mesmo corrigindo pelos muitos anúncios testados."),
    "sem_venda_provavel": ("Sem venda, com evidência",
                           "Gastou e não vendeu; a chance de ser acaso é menor que 5%, mas pode ser fruto de testar muitos anúncios."),
    "sem_venda_aguardar": ("Sem venda, ainda inconclusivo",
                           "Gastou e não vendeu, mas com poucos cliques isso ainda é compatível com acaso."),
    "abaixo_do_esperado": ("Vende abaixo do esperado",
                           "Vende, mas bem menos do que os demais da campanha, mesmo corrigindo pelos muitos testes."),
    "acima_do_esperado": ("Vende acima do esperado",
                          "Vende bem mais do que os demais da campanha, mesmo corrigindo pelos muitos testes."),
    "dentro_do_esperado": ("Dentro do esperado", "Converte como os demais anúncios da campanha, dentro do acaso."),
    "sem_cliques": ("Sem cliques", "Não teve cliques: não há conversão para avaliar."),
    "sem_base": ("Sem base de comparação",
                 "Os demais anúncios da campanha não tiveram venda, ou o pedido não foi informado: não dá para comparar."),
}
WASTE_VERDICTS = ("sem_venda_forte", "sem_venda_provavel", "sem_venda_aguardar")

HOW_TO_READ = [
    "Receita e vendas são as atribuídas pelo Mercado Ads (bruta, janela não declarada): não é lucro nem prova de que a venda só aconteceu por causa do anúncio.",
    "Cada anúncio é comparado com as outras da própria campanha (sem ele mesmo). Poucos cliques sem venda é compatível com acaso; por isso o painel mostra quantos cliques faltam para concluir.",
    "A correção de falsas descobertas (Benjamini-Hochberg, 10%) evita apontar anúncio só porque se testaram milhares: quanto mais testes, mais exigente a evidência.",
    "Os intervalos de 95% mostram a incerteza: se o intervalo da campanha inclui o ROAS da conta, ou a diferença é menor que 5%, não dá para dizer que ela é melhor ou pior.",
    "Os perfis (agrupamento) e os termos dos títulos descrevem associações. Eles sugerem onde olhar, não explicam causa.",
    "Nada aqui altera campanha, orçamento ou anúncio no Mercado Livre: as ações são hipóteses a testar.",
]

# Uma lista longa de palavras soltas fica mais legível (e mais fácil de acrescentar) como texto separado por espaço.
STOPWORDS = frozenset(
    "de da do das dos para com sem em e a o as os um uma uns umas por no na nos nas ao aos que se ou kit pcs pc un und "  # noqa: SIM905
    "unidade unidades cm mm ml kg lt litro litros mt metro metros original novo nova promocao oferta frete gratis "
    "pronta entrega peca pecas jogo conjunto cor cores".split()
)


# ------------------------------------------------------------------------------------------------ entrada
@dataclass(frozen=True)
class AdRow:
    campaign: str
    ad_id: str
    title: str | None
    status: str | None
    impressions: int
    clicks: int
    spend: Decimal
    revenue: Decimal
    orders: int | None

    @property
    def key(self) -> str:
        return f"{self.campaign}::{self.ad_id}"


def _dec(value: Any) -> Decimal:
    try:
        return Decimal(str(value if value not in (None, "") else "0"))
    except InvalidOperation:
        return Decimal(0)


def _int(value: Any) -> int | None:
    if value in (None, ""):
        return None
    try:
        return int(Decimal(str(value)))
    except (InvalidOperation, ValueError):
        return None


def rows_from_facts(facts: Iterable[Mapping[str, Any]]) -> list[tuple[AdRow, str | None, str | None]]:
    """Linhas de Ads por anúncio com o período de cada uma: (linha, início, fim). Linha sem campanha ou anúncio sai."""
    out: list[tuple[AdRow, str | None, str | None]] = []
    for fact in facts:
        campaign = str(fact.get("campaign_name") or fact.get("campaign_id") or "").strip()
        ad_id = str(fact.get("ad_id") or "").strip()
        if not campaign or not ad_id:
            continue
        title = str(fact.get("listing_title") or "").strip() or None
        status = str(fact.get("ad_status") or "").strip() or None
        row = AdRow(campaign=campaign, ad_id=ad_id, title=title, status=status,
                    impressions=_int(fact.get("impressions")) or 0, clicks=_int(fact.get("clicks")) or 0,
                    spend=_dec(fact.get("spend")), revenue=_dec(fact.get("total_attributed_revenue")),
                    orders=_int(fact.get("attributed_orders")))
        start, end = fact.get("period_start"), fact.get("period_end") or fact.get("date") or fact.get("fact_date")
        out.append((row, str(start)[:10] if start else None, str(end)[:10] if end else None))
    return out


def periods_of(items: Sequence[tuple[AdRow, str | None, str | None]]) -> list[dict[str, Any]]:
    seen: dict[tuple[str | None, str | None], int] = defaultdict(int)
    for _, start, end in items:
        seen[(start, end)] += 1
    return [{"from": s, "to": e, "rows": n} for (s, e), n in sorted(seen.items(), key=lambda kv: (kv[0][1] or "", kv[0][0] or ""))]


def merge_periods(items: Sequence[tuple[AdRow, str | None, str | None]]) -> list[AdRow]:
    """Um anúncio por campanha + código, somando os períodos do arquivo.

    O export mensal repete o mesmo anúncio em cada mês. Como os períodos não se sobrepõem, somar impressões, cliques,
    gasto, receita e pedidos é o total do arquivo inteiro. Título e status ficam com o do período mais recente (o status
    de hoje é o que interessa para decidir); se algum período não informa pedidos, o total de pedidos fica desconhecido em
    vez de virar uma soma parcial apresentada como completa.
    """
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for row, _start, end in items:
        key = (row.campaign, row.ad_id)
        entry = merged.get(key)
        if entry is None:
            merged[key] = {
                "campaign": row.campaign, "ad_id": row.ad_id, "title": row.title, "status": row.status, "end": end,
                "impressions": row.impressions, "clicks": row.clicks, "spend": row.spend, "revenue": row.revenue,
                "orders": row.orders,
            }
            continue
        entry["impressions"] += row.impressions
        entry["clicks"] += row.clicks
        entry["spend"] += row.spend
        entry["revenue"] += row.revenue
        entry["orders"] = None if entry["orders"] is None or row.orders is None else entry["orders"] + row.orders
        if end and (entry["end"] or "") <= end:
            entry["end"] = end
            entry["title"] = row.title or entry["title"]
            entry["status"] = row.status or entry["status"]
    return [AdRow(campaign=e["campaign"], ad_id=e["ad_id"], title=e["title"], status=e["status"],
                  impressions=e["impressions"], clicks=e["clicks"], spend=e["spend"], revenue=e["revenue"],
                  orders=e["orders"]) for e in merged.values()]


def _days(period: tuple[str | None, str | None]) -> int | None:
    if not all(period):
        return None
    try:
        return (date.fromisoformat(str(period[1])) - date.fromisoformat(str(period[0]))).days + 1
    except ValueError:
        return None


# ------------------------------------------------------------------------------------------------ utilidades
def _fold(text: Any) -> str:
    return unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode().lower().strip()


def status_group(status: str | None) -> str:
    key = _fold(status)
    if not key:
        return UNKNOWN
    if key.startswith(("ativ", "activ", "active")):
        return ACTIVE
    if key.startswith(("pausad", "pause")):
        return PAUSED
    if key.startswith(("desativ", "inativ", "inactiv")):
        return INACTIVE
    if key.startswith(("movid", "move")):
        return MOVED
    return UNKNOWN


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(CENT, rounding=ROUND_HALF_UP))


def _ratio(num: Decimal, den: Decimal, places: str = "0.01") -> str | None:
    return None if den <= 0 else str((num / den).quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _pct(num: Decimal | int, den: Decimal | int, places: str = "0.01") -> str | None:
    return None if not den else str((Decimal(num) * 100 / Decimal(den)).quantize(Decimal(places), rounding=ROUND_HALF_UP))


def wilson_interval(successes: int, trials: int, z: float = Z95) -> tuple[float, float] | None:
    """Intervalo de Wilson para uma proporção (conversão = vendas ÷ cliques). ``None`` sem tentativas."""
    if trials <= 0:
        return None
    p = successes / trials
    denom = 1 + z * z / trials
    centre = (p + z * z / (2 * trials)) / denom
    half = z * math.sqrt(p * (1 - p) / trials + z * z / (4 * trials * trials)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def benjamini_hochberg(pvalues: Sequence[float], q: float = FDR) -> list[bool]:
    """Quais hipóteses sobrevivem ao controle da taxa de falsas descobertas em ``q`` (procedimento de Benjamini-Hochberg)."""
    m = len(pvalues)
    order = sorted(range(m), key=lambda i: pvalues[i])
    cutoff = 0
    for rank, index in enumerate(order, start=1):
        if pvalues[index] <= q * rank / m:
            cutoff = rank
    flags = [False] * m
    for rank, index in enumerate(order, start=1):
        if rank <= cutoff:
            flags[index] = True
    return flags


def bootstrap_ratio_interval(numerator: np.ndarray, denominator: np.ndarray, rng: np.random.Generator,
                             level: float = 0.95) -> tuple[float, float] | None:
    """Intervalo percentil da razão das somas, reamostrando os anúncios com reposição."""
    n = len(numerator)
    if n < 5 or float(denominator.sum()) <= 0:
        return None
    draws = min(BOOTSTRAP, max(200, 2_000_000 // n))
    index = rng.integers(0, n, size=(draws, n))
    sums_d = denominator[index].sum(axis=1)
    keep = sums_d > 0
    if not keep.any():
        return None
    ratios = numerator[index].sum(axis=1)[keep] / sums_d[keep]
    low, high = np.percentile(ratios, [(1 - level) / 2 * 100, (1 + level) / 2 * 100])
    return float(low), float(high)


def _sig(point: float | None, interval: tuple[float, float] | None, reference: float | None,
         min_gap: float = PRACTICAL_GAP) -> str:
    """Contra a referência: ``acima``/``abaixo`` só se o intervalo exclui a referência E a diferença importa (>= 5%).

    Com amostra homogênea o intervalo fica estreito e uma diferença de 0,5% seria "estatisticamente diferente": para
    decidir, diferença sem relevância prática não conta. ``indistinguivel`` cobre os dois casos (ruído ou diferença pequena).
    """
    if point is None or interval is None or reference is None:
        return "indisponivel"
    if interval[0] > reference and point >= reference * (1 + min_gap):
        return "acima"
    if interval[1] < reference and point <= reference * (1 - min_gap):
        return "abaixo"
    return "indistinguivel"


def _totals(rows: Sequence[AdRow]) -> dict[str, Any]:
    clicks, impressions = sum(r.clicks for r in rows), sum(r.impressions for r in rows)
    spend, revenue = sum((r.spend for r in rows), Decimal(0)), sum((r.revenue for r in rows), Decimal(0))
    known = all(r.orders is not None for r in rows)
    orders = sum(r.orders or 0 for r in rows) if known else None
    return {
        "ads": len({r.ad_id for r in rows}), "rows": len(rows), "campaigns": len({r.campaign for r in rows}),
        "impressions": impressions, "clicks": clicks, "orders": orders, "spend": _money(spend), "revenue": _money(revenue),
        "roas": _ratio(revenue, spend), "acos_percent": _ratio(spend * 100, revenue),
        "cpc": _ratio(spend, Decimal(clicks), "0.01"), "ctr_percent": _pct(clicks, impressions),
        "cvr_percent": _pct(orders, clicks) if orders is not None else None,
        "ticket": _ratio(revenue, Decimal(orders)) if orders else None,
        "orders_known": known,
    }


# ------------------------------------------------------------------------------------------------ concentração
def concentration(rows: Sequence[AdRow]) -> dict[str, Any]:
    """Pareto por anúncio (somando as campanhas em que ele aparece): quantos anúncios concentram a receita e o gasto."""
    per_ad: dict[str, list[Decimal]] = defaultdict(lambda: [Decimal(0), Decimal(0)])
    for row in rows:
        per_ad[row.ad_id][0] += row.revenue
        per_ad[row.ad_id][1] += row.spend
    ranked = sorted(per_ad.items(), key=lambda item: (-item[1][0], -item[1][1], item[0]))
    n = len(ranked)
    total_revenue = sum((v[0] for _, v in ranked), Decimal(0))
    total_spend = sum((v[1] for _, v in ranked), Decimal(0))
    if not n or total_revenue <= 0 or total_spend <= 0:
        return {"status": "indisponivel", "ads": n, "reason": "Sem receita ou sem gasto para medir concentração."}
    cum_revenue = cum_spend = Decimal(0)
    curve: list[dict[str, Any]] = []
    ads_for_80 = None
    for rank, (_, (revenue, spend)) in enumerate(ranked, start=1):
        cum_revenue += revenue
        cum_spend += spend
        if ads_for_80 is None and cum_revenue / total_revenue >= Decimal("0.8"):
            ads_for_80 = rank
        curve.append({"ads_pct": float(Decimal(rank) * 100 / n), "revenue_pct": float(cum_revenue * 100 / total_revenue),
                      "spend_pct": float(cum_spend * 100 / total_spend)})
    step = max(1, math.ceil(n / 100))
    sampled = [curve[i] for i in range(0, n, step)]
    if sampled[-1] is not curve[-1]:
        sampled.append(curve[-1])
    top = ranked[: min(10, n)]
    zero_revenue = [(a, v) for a, v in ranked if v[0] == 0]
    spend_zero = sum((v[1] for _, v in zero_revenue), Decimal(0))
    top_spend = sum((v[1] for _, v in top), Decimal(0))
    return {
        "status": "ok", "ads": n, "ads_for_80_percent_revenue": ads_for_80,
        "ads_for_80_percent_revenue_share_pct": _pct(ads_for_80 or 0, n),
        "top10_revenue_share_pct": _pct(sum((v[0] for _, v in top), Decimal(0)), total_revenue),
        "top10_spend_share_pct": _pct(top_spend, total_spend),
        "ads_without_revenue": len(zero_revenue), "spend_without_revenue": _money(spend_zero),
        "spend_without_revenue_share_pct": _pct(spend_zero, total_spend),
        "curve": sampled,
    }


def by_status(rows: Sequence[AdRow]) -> list[dict[str, Any]]:
    groups: dict[str, list[AdRow]] = defaultdict(list)
    for row in rows:
        groups[status_group(row.status)].append(row)
    total_spend = sum((r.spend for r in rows), Decimal(0))
    out = []
    for group in (ACTIVE, PAUSED, MOVED, INACTIVE, UNKNOWN):
        members = groups.get(group)
        if not members:
            continue
        spend = sum((r.spend for r in members), Decimal(0))
        revenue = sum((r.revenue for r in members), Decimal(0))
        out.append({"status": group, "label": STATUS_LABEL[group], "rows": len(members), "spend": _money(spend),
                    "spend_share_pct": _pct(spend, total_spend), "revenue": _money(revenue), "roas": _ratio(revenue, spend)})
    return out


# ------------------------------------------------------------------------------------------------ campanhas
def _campaign_table(rows: Sequence[AdRow], account: dict[str, Any], rng: np.random.Generator) -> list[dict[str, Any]]:
    groups: dict[str, list[AdRow]] = defaultdict(list)
    for row in rows:
        groups[row.campaign].append(row)
    account_roas = float(account["roas"]) if account["roas"] else None
    a_spend, a_revenue = Decimal(account["spend"]), Decimal(account["revenue"])
    table = []
    for name in sorted(groups, key=lambda c: (-sum((r.spend for r in groups[c]), Decimal(0)), c)):
        members = groups[name]
        totals = _totals(members)
        spend_f = np.array([float(r.spend) for r in members])
        revenue_f = np.array([float(r.revenue) for r in members])
        roas_ci = bootstrap_ratio_interval(revenue_f, spend_f, rng)
        roas = float(totals["roas"]) if totals["roas"] else None
        cvr_ci = wilson_interval(totals["orders"], totals["clicks"]) if totals["orders"] is not None else None
        spend, revenue = sum((r.spend for r in members), Decimal(0)), sum((r.revenue for r in members), Decimal(0))
        item: dict[str, Any] = {
            "campaign": name, **{k: totals[k] for k in ("ads", "rows", "impressions", "clicks", "orders", "spend", "revenue",
                                                       "roas", "acos_percent", "cpc", "ctr_percent", "cvr_percent", "ticket")},
            "spend_share_pct": _pct(spend, a_spend), "revenue_share_pct": _pct(revenue, a_revenue),
            "roas_ci": None if roas_ci is None else [round(roas_ci[0], 2), round(roas_ci[1], 2)],
            "cvr_ci_percent": None if cvr_ci is None else [round(cvr_ci[0] * 100, 2), round(cvr_ci[1] * 100, 2)],
            "roas_vs_account": _sig(roas, roas_ci, account_roas),
            "factors": _factors(totals, account),
        }
        table.append(item)
    return table


def _num(value: float, places: int) -> str:
    """Número em formato brasileiro (vírgula decimal), só para texto."""
    return f"{value:.{places}f}".replace(".", ",")


def _signed_pct(value: float) -> str:
    return ("+" if value >= 0 else "−") + _num(abs(value), 1) + "%"


def _factors(campaign: dict[str, Any], account: dict[str, Any]) -> dict[str, Any] | None:
    """ROAS = conversão × ticket ÷ CPC. Em logaritmo, a diferença contra a conta é a soma de três efeitos exatos."""
    try:
        parts = {"cvr": (campaign["orders"] / campaign["clicks"], account["orders"] / account["clicks"]),
                 "ticket": (float(campaign["revenue"]) / campaign["orders"], float(account["revenue"]) / account["orders"]),
                 "cpc": (float(campaign["spend"]) / campaign["clicks"], float(account["spend"]) / account["clicks"])}
        if any(v <= 0 for pair in parts.values() for v in pair):
            return None
    except (TypeError, ZeroDivisionError):
        return None
    logs = {"cvr": math.log(parts["cvr"][0] / parts["cvr"][1]),
            "ticket": math.log(parts["ticket"][0] / parts["ticket"][1]),
            "cpc": -math.log(parts["cpc"][0] / parts["cpc"][1])}  # clique mais caro reduz o ROAS
    total = sum(logs.values())
    labels = {"cvr": "conversão do clique", "ticket": "ticket de Ads", "cpc": "custo por clique"}
    driver = max(logs, key=lambda k: abs(logs[k]))
    effects = {k: round((math.exp(v) - 1) * 100, 1) for k, v in logs.items()}
    gap = round((math.exp(total) - 1) * 100, 1)
    ordered = ", ".join(f"{labels[k]} {_signed_pct(effects[k])}" for k in sorted(logs, key=lambda k: -abs(logs[k])))
    return {"log_effects": {k: round(v, 6) for k, v in logs.items()}, "effects_percent": effects,
            "total_log": round(total, 6), "roas_gap_percent": gap,
            "main_driver": driver, "main_driver_label": labels[driver],
            "text": (f"ROAS {_num(abs(gap), 1)}% {'acima' if total >= 0 else 'abaixo'} da conta. Efeitos no ROAS, que se "
                     f"multiplicam entre si: {ordered}.")}


# ------------------------------------------------------------------------------------------------ anúncios
def _row_table(rows: Sequence[AdRow]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Linha a linha: esperado × observado, evidência, regra de parada e ROAS ajustado. Devolve também a síntese."""
    n = len(rows)
    campaigns: dict[str, list[int]] = defaultdict(list)
    for i, row in enumerate(rows):
        campaigns[row.campaign].append(i)
    clicks = np.array([r.clicks for r in rows], dtype=float)
    orders = np.array([(r.orders if r.orders is not None else np.nan) for r in rows], dtype=float)
    known = ~np.isnan(orders)
    p_base = np.full(n, np.nan)
    shrunk = np.full(n, np.nan)
    campaign_cpc: dict[str, Decimal] = {}
    campaign_roas: dict[str, Decimal] = {}
    for name, idx in campaigns.items():
        members = [rows[i] for i in idx]
        spend = sum((r.spend for r in members), Decimal(0))
        revenue = sum((r.revenue for r in members), Decimal(0))
        total_clicks = sum(r.clicks for r in members)
        campaign_cpc[name] = spend / total_clicks if total_clicks else Decimal(0)
        campaign_roas[name] = revenue / spend if spend > 0 else Decimal(0)
        ok = np.array([known[i] for i in idx])
        k_c = float(clicks[idx][ok].sum())
        o_c = float(orders[idx][ok].sum())
        for position, i in enumerate(idx):
            if not ok[position]:
                continue
            others_clicks = k_c - clicks[i]
            if others_clicks > 0:
                p_base[i] = (o_c - orders[i]) / others_clicks
        positive = sorted(float(r.spend) for r in members if r.spend > 0)
        lam = positive[len(positive) // 2] if positive else 0.0
        for i in idx:
            r = rows[i]
            if lam > 0 and spend > 0:
                shrunk[i] = (float(r.revenue) + lam * float(campaign_roas[name])) / (float(r.spend) + lam)

    with np.errstate(invalid="ignore"):   # p_base é NaN onde a campanha não tem base: a comparação vale False
        testable = known & (clicks > 0) & (p_base > 0)
    p_clamped = np.clip(p_base, 1e-12, 1 - 1e-12)
    p_low = np.full(n, np.nan)
    p_high = np.full(n, np.nan)
    expected = np.full(n, np.nan)
    idx_t = np.flatnonzero(testable)
    if len(idx_t):
        k_t, o_t, p_t = clicks[idx_t], orders[idx_t], p_clamped[idx_t]
        p_low[idx_t] = binom.cdf(o_t, k_t, p_t)
        p_high[idx_t] = np.where(o_t >= 1, binom.sf(o_t - 1, k_t, p_t), 1.0)
        expected[idx_t] = k_t * p_t
    sig_low = np.zeros(n, dtype=bool)
    sig_high = np.zeros(n, dtype=bool)
    if len(idx_t):
        sig_low[idx_t] = benjamini_hochberg(p_low[idx_t].tolist())
        sig_high[idx_t] = benjamini_hochberg(p_high[idx_t].tolist())

    out: list[dict[str, Any]] = []
    for i, r in enumerate(rows):
        group = status_group(r.status)
        verdict, action, evidence = _verdict(r, group, testable[i], sig_low[i], sig_high[i], p_low[i], p_base[i], expected[i])
        own_roas, campaign_roas_here = (r.revenue / r.spend if r.spend > 0 else None), campaign_roas[r.campaign]
        if verdict == "abaixo_do_esperado" and own_roas is not None and campaign_roas_here > 0 and own_roas >= campaign_roas_here:
            # A leitura é por pedidos por clique. Com ticket maior, o retorno pode estar acima do da campanha: dizer isso.
            evidence += (f" Mas o ROAS dele ({_num(float(own_roas), 2)}x) está acima do da campanha "
                         f"({_num(float(campaign_roas_here), 2)}x): o ticket maior compensa a conversão menor.")
            action += " O retorno (ROAS) dele está acima do da campanha: confira se o ticket alto sustenta."
        n_star = None
        missing = None
        stop_loss = None
        if r.orders == 0 and testable[i]:
            n_star = math.ceil(math.log(ALPHA) / math.log1p(-float(p_clamped[i])))
            missing = max(0, n_star - r.clicks)
            stop_loss = campaign_cpc[r.campaign] * n_star
        highlight = bool(
            r.orders is not None and r.orders >= MIN_ORDERS_HIGHLIGHT and r.clicks >= MIN_CLICKS_HIGHLIGHT
            and group not in OUT_OF_AIR and not np.isnan(shrunk[i]) and campaign_roas[r.campaign] > 0
            and shrunk[i] >= HIGHLIGHT_LIFT * float(campaign_roas[r.campaign]))
        out.append({
            "key": r.key, "campaign": r.campaign, "ad_id": r.ad_id, "title": r.title, "status": r.status or None,
            "status_group": group, "impressions": r.impressions, "clicks": r.clicks, "orders": r.orders,
            "spend": _money(r.spend), "revenue": _money(r.revenue),
            "roas": _ratio(r.revenue, r.spend), "roas_shrunk": None if np.isnan(shrunk[i]) else round(float(shrunk[i]), 2),
            "cvr_percent": _pct(r.orders, r.clicks) if r.orders is not None and r.clicks else None,
            "cpc": _ratio(r.spend, Decimal(r.clicks)) if r.clicks else None,
            "ticket": _ratio(r.revenue, Decimal(r.orders)) if r.orders else None,
            "expected_orders": None if np.isnan(expected[i]) else round(float(expected[i]), 2),
            "campaign_cvr_percent": None if np.isnan(p_base[i]) else round(float(p_base[i]) * 100, 2),
            "p_value_low": None if np.isnan(p_low[i]) else round(float(p_low[i]), 6),
            "p_value_high": None if np.isnan(p_high[i]) else round(float(p_high[i]), 6),
            "verdict": verdict, "verdict_label": VERDICTS[verdict][0], "action": action, "evidence": evidence,
            "clicks_to_conclude": n_star, "clicks_missing": missing, "stop_loss_spend": _money(stop_loss),
            "highlight": highlight, "cluster": None,
        })
    return out, {"campaign_cpc": campaign_cpc, "campaign_roas": campaign_roas, "tested": int(testable.sum())}


def _chance(p: float) -> str:
    """Probabilidade de acaso em percentual legível, sem notação científica."""
    percent = p * 100
    if percent < 0.01:
        return "menos de 0,01%"
    return _num(percent, 2 if percent < 1 else 1) + "%"


def _verdict(row: AdRow, group: str, testable: bool, sig_low: bool, sig_high: bool, p_low: float, p_base: float,
             expected: float) -> tuple[str, str, str]:
    out_of_air = group in OUT_OF_AIR
    where = f" O anúncio já está {STATUS_LABEL[group].lower()}." if out_of_air else ""
    if row.clicks == 0:
        return "sem_cliques", "Sem cliques: nada a avaliar.", "Sem cliques no período."
    if row.orders is None or not testable:
        return "sem_base", "Sem base para comparar com a campanha.", VERDICTS["sem_base"][1]
    rate = _num(p_base * 100, 2) + "%"
    exp_text = _num(expected, 1)
    if row.orders == 0:
        if sig_low:
            return ("sem_venda_forte",
                    "Pausar ou revisar o anúncio (hipótese): a falta de venda dificilmente é acaso." + where,
                    (f"{row.clicks} cliques sem venda; a campanha converte {rate}, o esperado era {exp_text} vendas "
                     f"(chance de acaso {_chance(p_low)}, já corrigida por múltiplos testes)."))
        if p_low <= ALPHA:
            return ("sem_venda_provavel",
                    "Revisar o anúncio (hipótese); confirme com mais cliques antes de pausar." + where,
                    (f"{row.clicks} cliques sem venda; esperado {exp_text} vendas pela campanha ({rate}); chance de acaso "
                     f"{_chance(p_low)} antes da correção por múltiplos testes."))
        return ("sem_venda_aguardar",
                "Ainda inconclusivo: espere mais cliques antes de decidir." + where,
                (f"{row.clicks} cliques sem venda; esperado {exp_text} vendas pela campanha ({rate}); "
                 f"chance de acaso {_chance(p_low)}."))
    seen = f"{row.orders} venda(s) em {row.clicks} cliques; esperado {exp_text} pela campanha ({rate})."
    if sig_low:
        return "abaixo_do_esperado", "Revisar o anúncio (hipótese): vende bem menos que os demais da campanha." + where, seen
    if sig_high:
        return "acima_do_esperado", "Candidato a mais espaço (hipótese): vende bem mais que os demais da campanha." + where, seen
    return "dentro_do_esperado", "Manter e acompanhar.", seen


def _waste(rows: Sequence[AdRow], table: Sequence[dict[str, Any]], aux: dict[str, Any]) -> dict[str, Any]:
    spend_total = sum((r.spend for r in rows), Decimal(0))
    zero = [(r, t) for r, t in zip(rows, table, strict=True) if r.orders == 0 and r.spend > 0]
    zero_spend = sum((r.spend for r, _ in zero), Decimal(0))
    summary: dict[str, dict[str, Any]] = {}
    for code in WASTE_VERDICTS:
        members = [(r, t) for r, t in zero if t["verdict"] == code]
        spend = sum((r.spend for r, _ in members), Decimal(0))
        in_air = sum((r.spend for r, t in members if t["status_group"] in OUT_OF_AIR), Decimal(0))
        summary[code] = {"code": code, "label": VERDICTS[code][0], "rows": len(members), "spend": _money(spend),
                         "spend_share_pct": _pct(spend, spend_total), "spend_still_running": _money(spend - in_air),
                         "rows_still_running": sum(1 for _, t in members if t["status_group"] not in OUT_OF_AIR)}
    no_base = [(r, t) for r, t in zero if t["verdict"] in ("sem_base", "sem_cliques")]
    wait = [(r, t) for r, t in zero if t["verdict"] == "sem_venda_aguardar" and t["status_group"] not in OUT_OF_AIR]
    cost_to_conclude = sum((Decimal(t["clicks_missing"] or 0) * aux["campaign_cpc"][r.campaign] for r, t in wait), Decimal(0))
    evidence_rows = [(r, t) for r, t in zero if t["verdict"] in ("sem_venda_forte", "sem_venda_provavel")
                     and t["status_group"] not in OUT_OF_AIR]
    evidence_spend = sum((r.spend for r, _ in evidence_rows), Decimal(0))
    return {
        "zero_order_rows": len(zero), "zero_order_spend": _money(zero_spend),
        "zero_order_spend_share_pct": _pct(zero_spend, spend_total),
        "by_verdict": [summary[code] for code in WASTE_VERDICTS],
        "running_with_evidence": {"rows": len(evidence_rows), "spend": _money(evidence_spend),
                                  "spend_share_pct": _pct(evidence_spend, spend_total)},
        "already_out_of_air": {"rows": sum(1 for _, t in zero if t["status_group"] in OUT_OF_AIR),
                               "spend": _money(sum((r.spend for r, t in zero if t["status_group"] in OUT_OF_AIR), Decimal(0)))},
        "still_inconclusive": {"rows": len(wait), "spend": _money(sum((r.spend for r, _ in wait), Decimal(0))),
                               "clicks_missing": sum(int(t["clicks_missing"] or 0) for _, t in wait),
                               "cost_to_conclude": _money(cost_to_conclude)},
        "without_baseline": {"rows": len(no_base), "spend": _money(sum((r.spend for r, _ in no_base), Decimal(0)))},
        "tested_rows": aux["tested"],
        "text": _waste_text(zero_spend, spend_total, evidence_spend, len(evidence_rows), cost_to_conclude, len(wait)),
    }


RECONCILE_ABS = Decimal("0.05")     # diferença de até R$ 0,05 por campanha (ou 0,01% do valor dela, o que for maior) é arredondamento
RECONCILE_REL = Decimal("0.0001")
RECONCILE_TOP = 5


def _gap_text(gap_pct: str | None) -> str:
    if gap_pct is None:
        return "sem base para comparar"
    value = Decimal(gap_pct)
    if value == 0:
        return "o mesmo valor"
    return f"{_pt(abs(value))} a {'mais' if value > 0 else 'menos'}"


def reconcile(rows: Sequence[AdRow], reference: Mapping[str, tuple[Decimal, Decimal]] | None,
              period: tuple[str | None, str | None], *, label: str | None = None) -> dict[str, Any]:
    """Totais do relatório por anúncio contra os do relatório de campanha do **mesmo período** (ou dos mesmos períodos).

    ``reference`` é campanha → (gasto, receita) do relatório de campanha; ``None`` quando não há relatório publicado para
    esse período. A diferença não é erro de leitura: o relatório por anúncio pode não trazer todos os anúncios que a
    campanha gastou (os arquivos não dizem por quê). A tela mostra o tamanho da diferença para que ninguém compare este
    painel com o do Mercado Ads sem saber que os totais podem não bater.
    """
    start, end = period
    where = label or f"de {start} a {end}"
    mine: dict[str, list[Decimal]] = defaultdict(lambda: [Decimal(0), Decimal(0)])
    for row in rows:
        mine[row.campaign][0] += row.spend
        mine[row.campaign][1] += row.revenue
    if not reference:
        return {"status": "sem_base", "campaigns_compared": 0, "campaigns_matching": 0,
                "message": (f"Ainda não há relatório de campanha {where} publicado: sem ele não dá para conferir se "
                            "este relatório traz todo o gasto e toda a receita das campanhas. Publique-o em Importar planilhas.")}
    compared = sorted(set(mine) & set(reference))
    only_ads, only_reference = sorted(set(mine) - set(reference)), sorted(set(reference) - set(mine))

    def within(a: Decimal, b: Decimal) -> bool:
        return abs(a - b) <= max(RECONCILE_ABS, abs(b) * RECONCILE_REL)

    gaps = {name: (mine[name][0] - reference[name][0], mine[name][1] - reference[name][1]) for name in compared}
    matching = [name for name in compared if within(mine[name][0], reference[name][0]) and within(mine[name][1], reference[name][1])]
    spend_ads = sum((v[0] for v in mine.values()), Decimal(0))
    revenue_ads = sum((v[1] for v in mine.values()), Decimal(0))
    spend_ref = sum((v[0] for v in reference.values()), Decimal(0))
    revenue_ref = sum((v[1] for v in reference.values()), Decimal(0))
    spend_pct, revenue_pct = _pct(spend_ads - spend_ref, spend_ref), _pct(revenue_ads - revenue_ref, revenue_ref)
    ok = len(matching) == len(compared) and not only_ads and not only_reference
    largest = sorted(((n, g) for n, g in gaps.items() if n not in matching), key=lambda item: (-abs(item[1][1]), item[0]))[:RECONCILE_TOP]
    if ok:
        message = f"Os totais conferem com o relatório de campanha {where}: {len(matching)} de {len(compared)} campanhas iguais."
    else:
        same_totals = spend_pct is not None and revenue_pct is not None and Decimal(spend_pct) == 0 and Decimal(revenue_pct) == 0
        message = ("Os totais de gasto e de receita são iguais aos do relatório de campanha "
                   f"{where}"
                   if same_totals else
                   f"Este relatório soma {_gap_text(spend_pct)} de gasto e {_gap_text(revenue_pct)} de receita do que o relatório de "
                   f"campanha {where}")
        if only_reference:
            message += f"; {_count(len(only_reference), 'campanha do relatório de campanha não aparece', 'campanhas do relatório de campanha não aparecem')} aqui"
        if only_ads:
            message += f"; {_count(len(only_ads), 'campanha daqui não está', 'campanhas daqui não estão')} no relatório de campanha"
        message += ". Os arquivos não dizem o motivo: esta tela analisa só o que o relatório por anúncio traz."
    return {
        "status": "confere" if ok else "diverge", "message": message,
        "campaigns_compared": len(compared), "campaigns_matching": len(matching),
        "spend": {"ads": _money(spend_ads), "campaigns": _money(spend_ref), "gap": _money(spend_ads - spend_ref), "gap_pct": spend_pct},
        "revenue": {"ads": _money(revenue_ads), "campaigns": _money(revenue_ref), "gap": _money(revenue_ads - revenue_ref),
                    "gap_pct": revenue_pct},
        "campaigns_only_in_ads": only_ads, "campaigns_only_in_campaign_report": only_reference,
        "largest_gaps": [{"campaign": name, "spend_gap": _money(g[0]), "revenue_gap": _money(g[1]),
                          "revenue_gap_pct": _pct(g[1], reference[name][1])} for name, g in largest],
    }


def _verdicts(rows: Sequence[AdRow], table: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Quantos anúncios e quanto gasto em cada leitura (veredito), na ordem em que a tela os mostra. Cada anúncio cai em uma só."""
    spend_total = sum((r.spend for r in rows), Decimal(0))
    out = []
    for code, (label, meaning) in VERDICTS.items():
        members = [(r, t) for r, t in zip(rows, table, strict=True) if t["verdict"] == code]
        spend = sum((r.spend for r, _ in members), Decimal(0))
        out.append({"code": code, "label": label, "meaning": meaning, "rows": len(members), "spend": _money(spend),
                    "spend_share_pct": _pct(spend, spend_total),
                    "rows_still_running": sum(1 for _, t in members if t["status_group"] not in OUT_OF_AIR)})
    return out


def _pt(value: str | Decimal | None, places: int = 1) -> str:
    """Percentual em texto brasileiro (``12,3%``); ``—`` quando não existe."""
    if value is None:
        return "—"
    return str(Decimal(value).quantize(Decimal(1).scaleb(-places))).replace(".", ",") + "%"


def _thousands(value: int) -> str:
    """Inteiro com ponto de milhar (``2.156``)."""
    return f"{value:,}".replace(",", ".")


def _count(n: int, one: str, many: str) -> str:
    """``1 anúncio`` / ``12 anúncios``: o texto concorda com o número em vez de usar ``anúncio(s)``."""
    return f"{_thousands(n)} {one if n == 1 else many}"


def _names(campaigns: Sequence[dict[str, Any]], limit: int = 3) -> str:
    names = [c["campaign"] for c in campaigns]
    return ", ".join(names[:limit]) + (f" e mais {len(names) - limit}" if len(names) > limit else "")


def _spend_share(campaigns: Sequence[dict[str, Any]]) -> str:
    shares = [Decimal(c["spend_share_pct"]) for c in campaigns if c["spend_share_pct"] is not None]
    return _pt(sum(shares, Decimal(0))) if shares else "—"


def _story(account: dict[str, Any], conc: dict[str, Any], waste: dict[str, Any], highlights: dict[str, Any],
           campaigns: Sequence[dict[str, Any]], statuses: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """Os achados do período em ordem de leitura (o que mais pede decisão primeiro), cada um com os números do próprio painel.

    ``section`` é a seção da página onde o achado se explica; ``cut`` é o recorte da tabela de anúncios que lista os casos.
    Nada aqui é novo cálculo: só junta, em texto, o que o painel já mediu.
    """
    story: list[dict[str, Any]] = []

    def add(ident: str, tone: str, title: str, text: str, section: str, cut: str | None = None) -> None:
        story.append({"id": ident, "tone": tone, "title": title, "text": text, "section": section, "cut": cut})

    if Decimal(waste["zero_order_spend"]) > 0:
        evidence = waste["running_with_evidence"]["rows"]
        add("desperdicio", "negative" if evidence else "warning", "Gasto em anúncios que não venderam", waste["text"],
            "anuncios", "stop" if evidence else "waste")
    if highlights["rows"]:
        n = highlights["rows"]
        add("destaques", "positive", "Anúncios que merecem mais espaço",
            f"{_count(n, 'anúncio no ar tem', 'anúncios no ar têm')} retorno ajustado bem acima da campanha, com "
            f"{MIN_CLICKS_HIGHLIGHT}+ cliques e {MIN_ORDERS_HIGHLIGHT}+ pedidos ({_brl(Decimal(highlights['spend']))} de gasto). "
            "É hipótese a testar, não efeito medido.",
            "anuncios", "highlight")
    below = [c for c in campaigns if c["roas_vs_account"] == "abaixo"]
    above = [c for c in campaigns if c["roas_vs_account"] == "acima"]
    if below or above:
        parts = []
        if below:
            parts.append(f"abaixo da conta: {_names(below)} ({_spend_share(below)} do gasto)")
        if above:
            parts.append(f"acima da conta: {_names(above)} ({_spend_share(above)} do gasto)")
        add("campanhas", "warning" if below else "positive", "Campanhas que se distinguem da conta",
            "Com 95% de confiança e diferença de pelo menos 5%, " + "; ".join(parts) + ".", "campanhas")
    elif len(campaigns) > 1:
        add("campanhas", "neutral", "Nenhuma campanha se distingue da conta",
            "Com 95% de confiança e diferença de pelo menos 5%, nenhum ROAS de campanha difere do da conta: "
            "as diferenças entre elas podem ser acaso.", "campanhas")
    if conc["status"] == "ok" and conc.get("ads_for_80_percent_revenue"):
        add("concentracao", "info", "Poucos anúncios sustentam a receita",
            f"{_count(conc['ads_for_80_percent_revenue'], 'anúncio', 'anúncios')} "
            f"({_pt(conc['ads_for_80_percent_revenue_share_pct'])} dos {_thousands(conc['ads'])}) "
            f"{'traz' if conc['ads_for_80_percent_revenue'] == 1 else 'trazem'} 80% da receita de Ads; "
            f"os 10 maiores, {_pt(conc['top10_revenue_share_pct'])}.", "concentracao")
    gone = sum((Decimal(s["spend"]) for s in statuses if s["status"] in OUT_OF_AIR), Decimal(0))
    total = Decimal(account["spend"])
    if total > 0 and gone > 0:
        add("fora_do_ar", "info", "Gasto em linhas que já não rodam",
            f"{_pt(gone * 100 / total)} do gasto ({_brl(gone)}) está em linhas de anúncio que já não rodam nessa campanha: pausadas, "
            "desativadas ou movidas para outra. Esse gasto já passou: não conta como economia possível.", "anuncios", "gone")
    return story


def _brl(value: Decimal) -> str:
    return "R$ " + f"{value.quantize(CENT):,.2f}".replace(",", "§").replace(".", ",").replace("§", ".")


def _waste_text(zero: Decimal, total: Decimal, evidence: Decimal, evidence_rows: int, cost: Decimal, waiting: int) -> str:
    if zero <= 0:
        return "Nenhum anúncio com gasto e sem venda neste período."
    share = (zero * 100 / total).quantize(Decimal("0.1")) if total > 0 else Decimal(0)
    base = f"{_brl(zero)} ({str(share).replace('.', ',')}% do gasto) foram para anúncios que não venderam."
    if evidence_rows:
        who = _count(evidence_rows, "anúncio ainda ativo", "anúncios ainda ativos")
        base += (f" Só {who}, com {_brl(evidence)} de gasto, {'tem' if evidence_rows == 1 else 'têm'} evidência de que a falta "
                 "de venda não é acaso.")
    else:
        base += " Nenhum anúncio ainda ativo tem evidência suficiente de que a falta de venda não é acaso."
    if waiting:
        base += (f" O restante é inconclusivo: faltam cliques para decidir em {_count(waiting, 'anúncio', 'anúncios')} "
                 f"(cerca de {_brl(cost)} de gasto para tirar a dúvida).")
        if cost > total > 0:
            base += (" Decidir anúncio por anúncio custaria mais do que todo o gasto do período: decida por grupo "
                     "(campanha, perfil ou termo) e use a regra de parada nos anúncios novos.")
    return base


# ------------------------------------------------------------------------------------------------ agrupamento
def _kmeans_pp(x: np.ndarray, k: int, rng: np.random.Generator) -> np.ndarray:
    centers = [x[int(rng.integers(len(x)))]]
    for _ in range(1, k):
        d2 = cdist(x, np.array(centers), "sqeuclidean").min(axis=1)
        total = float(d2.sum())
        centers.append(x[int(rng.choice(len(x), p=d2 / total))] if total > 0 else x[int(rng.integers(len(x)))])
    return np.array(centers)


def kmeans(x: np.ndarray, k: int, rng: np.random.Generator, *, n_init: int = 5, max_iter: int = 100
           ) -> tuple[np.ndarray, np.ndarray, float]:
    """K-means (Lloyd) com inicialização k-means++ e o melhor de ``n_init`` partidas. Devolve rótulos, centros e inércia."""
    best: tuple[np.ndarray, np.ndarray, float] | None = None
    for _ in range(n_init):
        centers = _kmeans_pp(x, k, rng)
        for _ in range(max_iter):
            distance = cdist(x, centers, "sqeuclidean")
            labels = distance.argmin(axis=1)
            moved = np.array([x[labels == j].mean(axis=0) if (labels == j).any() else x[int(distance.min(axis=1).argmax())]
                              for j in range(k)])
            if np.allclose(moved, centers):
                break
            centers = moved
        distance = cdist(x, centers, "sqeuclidean")
        labels = distance.argmin(axis=1)
        inertia = float(distance[np.arange(len(x)), labels].sum())
        if best is None or inertia < best[2] - 1e-12:
            best = (labels, centers, inertia)
    assert best is not None
    return best


def silhouette(x: np.ndarray, labels: np.ndarray) -> float:
    """Silhueta média (-1 a 1): quanto cada ponto está mais perto do próprio grupo do que do grupo vizinho."""
    clusters = np.unique(labels)
    if len(clusters) < 2 or len(x) < 3:
        return -1.0
    distance = cdist(x, x)
    sizes = {c: int((labels == c).sum()) for c in clusters}
    mean_to = {c: distance[:, labels == c].sum(axis=1) / sizes[c] for c in clusters}
    scores = np.zeros(len(x))
    for i in range(len(x)):
        own = labels[i]
        if sizes[own] < 2:
            continue  # grupo de um ponto só tem silhueta 0 por convenção
        a = distance[i, labels == own].sum() / (sizes[own] - 1)
        b = min(mean_to[c][i] for c in clusters if c != own)
        scores[i] = (b - a) / max(a, b) if max(a, b) > 0 else 0.0
    return float(scores.mean())


def _profiles(rows: Sequence[AdRow], table: list[dict[str, Any]], account: dict[str, Any], rng: np.random.Generator
              ) -> dict[str, Any]:
    use = [i for i, (r, t) in enumerate(zip(rows, table, strict=True))
           if r.clicks > 0 and r.spend > 0 and t["roas_shrunk"] is not None and r.orders is not None]
    if len(use) < MIN_ROWS_PROFILES:
        return {"status": "poucos_dados", "rows": len(use),
                "reason": f"Perfis precisam de pelo menos {MIN_ROWS_PROFILES} anúncios com cliques e gasto; há {len(use)}."}
    spend = np.array([float(rows[i].spend) for i in use])
    cpc = np.array([float(rows[i].spend) / rows[i].clicks for i in use])
    cvr = np.array([(rows[i].orders + 0.5) / (rows[i].clicks + 25) for i in use])   # encolhida: poucos cliques não geram 0% nem 100%
    roas = np.array([table[i]["roas_shrunk"] for i in use], dtype=float)
    features = np.column_stack([np.log1p(spend), np.log(np.maximum(cpc, 1e-6)), np.log(cvr), np.log(np.maximum(roas, 1e-3))])
    std = features.std(axis=0)
    std[std == 0] = 1.0
    x = (features - features.mean(axis=0)) / std

    sample = np.arange(len(x)) if len(x) <= MAX_SILHOUETTE_POINTS else np.sort(rng.choice(len(x), MAX_SILHOUETTE_POINTS, replace=False))
    scores: list[dict[str, Any]] = []
    fits: dict[int, tuple[np.ndarray, np.ndarray]] = {}
    for k in range(2, min(MAX_K, max(2, len(x) // 20)) + 1):
        labels, centers, inertia = kmeans(x, k, rng)
        fits[k] = (labels, centers)
        scores.append({"k": k, "silhouette": round(silhouette(x[sample], labels[sample]), 4), "inertia": round(inertia, 2)})
    # Parcimônia: o menor K cuja silhueta fica a até SILHOUETTE_TOLERANCE da melhor. Dividir um grupo por ganho marginal
    # só cria "perfis" que são ruído de arredondamento.
    top = max(s["silhouette"] for s in scores)
    best = min((s for s in scores if s["silhouette"] >= top - SILHOUETTE_TOLERANCE), key=lambda s: s["k"])
    labels, _ = fits[best["k"]]
    account_roas = float(account["roas"]) if account["roas"] else 0.0
    median_spend = float(np.median(spend))
    groups = []
    order = sorted(range(best["k"]), key=lambda c: -float(spend[labels == c].sum()))
    renumber = {old: new for new, old in enumerate(order)}
    total_spend, total_revenue = float(spend.sum()), sum(float(rows[i].revenue) for i in use)
    for old in order:
        member = np.flatnonzero(labels == old)
        idx = [use[j] for j in member]
        g_spend = sum((rows[i].spend for i in idx), Decimal(0))
        g_revenue = sum((rows[i].revenue for i in idx), Decimal(0))
        g_roas = float(g_revenue / g_spend) if g_spend > 0 else 0.0
        big, good = float(np.median(spend[member])) >= median_spend, g_roas >= account_roas
        # Nomes descritivos e neutros: "grande" é gasto acima da mediana dos anúncios; retorno é o ROAS do grupo × o da conta.
        # O número do perfil (1 = o que mais gasta) mantém o nome único quando dois grupos têm a mesma descrição.
        descriptor = ("Grandes, com retorno acima da conta" if big and good else
                      "Grandes, com retorno abaixo da conta" if big else
                      "Pequenos, com retorno acima da conta" if good else
                      "Pequenos, com retorno abaixo da conta")
        name = f"Perfil {renumber[old] + 1}: {descriptor}"
        groups.append({
            "cluster": renumber[old], "label": name, "rows": len(idx), "spend": _money(g_spend),
            "spend_share_pct": f"{float(g_spend) * 100 / total_spend:.1f}", "revenue": _money(g_revenue),
            "revenue_share_pct": f"{float(g_revenue) * 100 / total_revenue:.1f}" if total_revenue else None,
            "roas": _ratio(g_revenue, g_spend), "median_spend": f"{float(np.median(spend[member])):.2f}",
            "median_cpc": f"{float(np.median(cpc[member])):.2f}",
            "median_cvr_percent": f"{float(np.median([rows[i].orders / rows[i].clicks * 100 for i in idx])):.2f}",
        })
    for j, i in enumerate(use):
        table[i]["cluster"] = renumber[int(labels[j])]
    step = max(1, math.ceil(len(use) / MAX_SCATTER_POINTS))
    points = [{"key": table[i]["key"], "ad_id": rows[i].ad_id, "campaign": rows[i].campaign, "title": rows[i].title,
               "spend": float(rows[i].spend), "roas": table[i]["roas_shrunk"], "clicks": rows[i].clicks,
               "cluster": table[i]["cluster"]} for i in use[::step]]
    weak = best["silhouette"] < WEAK_SILHOUETTE
    return {
        "status": "ok", "rows": len(use), "k": best["k"], "silhouette": best["silhouette"],
        "structure": "fraca" if weak else "clara", "selection": scores, "groups": sorted(groups, key=lambda g: g["cluster"]),
        "points": points, "sampled": step > 1,
        "note": ("A separação entre os grupos é fraca (silhueta abaixo de 0,20): leia como uma divisão por faixas, "
                 "não como tipos distintos de anúncio. " if weak else
                 "Grupos com comportamento parecido em gasto, custo por clique, conversão e retorno. ")
                + "Os nomes são descritivos: grande é gasto mediano do grupo igual ou acima do gasto mediano dos anúncios, "
                  "e o retorno é o ROAS do grupo contra o da conta.",
    }


# ------------------------------------------------------------------------------------------------ texto
def tokens(title: str | None) -> list[str]:
    """Palavras úteis do título: minúsculas, sem acento, sem número solto nem palavra de ligação."""
    words = re.findall(r"[a-z0-9]+", _fold(title))
    return [w for w in words if len(w) >= 3 and not w.isdigit() and w not in STOPWORDS]


def _terms(rows: Sequence[AdRow], account: dict[str, Any], rng: np.random.Generator) -> dict[str, Any]:
    per_ad: dict[str, dict[str, Any]] = {}
    for r in rows:
        item = per_ad.setdefault(r.ad_id, {"title": r.title, "spend": Decimal(0), "revenue": Decimal(0)})
        item["spend"] += r.spend
        item["revenue"] += r.revenue
        item["title"] = item["title"] or r.title
    docs: dict[str, set[str]] = {}
    for ad, value in per_ad.items():
        words = tokens(value["title"])
        if words:
            docs[ad] = set(words) | {f"{a} {b}" for a, b in pairwise(words)}
    index: dict[str, list[str]] = defaultdict(list)
    for ad, grams in docs.items():
        for gram in grams:
            index[gram].append(ad)
    account_roas = float(account["roas"]) if account["roas"] else None
    candidates = []
    for gram, ads in index.items():
        spend = sum((per_ad[a]["spend"] for a in ads), Decimal(0))
        if len(ads) < TERM_MIN_ADS or spend < TERM_MIN_SPEND:
            continue
        candidates.append((gram, ads, spend))
    candidates.sort(key=lambda c: (-c[2], c[0]))
    items = []
    for gram, ads, spend in candidates[:TERM_LIMIT]:
        revenue = sum((per_ad[a]["revenue"] for a in ads), Decimal(0))
        s_f = np.array([float(per_ad[a]["spend"]) for a in ads])
        r_f = np.array([float(per_ad[a]["revenue"]) for a in ads])
        interval = bootstrap_ratio_interval(r_f, s_f, rng)
        roas = float(revenue / spend) if spend > 0 else None
        items.append({"term": gram, "ads": len(ads), "spend": _money(spend), "revenue": _money(revenue),
                      "roas": _ratio(revenue, spend), "roas_ci": None if interval is None else [round(interval[0], 2), round(interval[1], 2)],
                      "signal": _sig(roas, interval, account_roas)})
    if not items:
        return {"status": "indisponivel", "reason": (f"Nenhum termo aparece em {TERM_MIN_ADS} anúncios ou mais com "
                                                    f"{_brl(TERM_MIN_SPEND)} de gasto: pouco texto repetido para comparar."),
                "items": []}
    return {"status": "ok", "items": items, "min_ads": TERM_MIN_ADS, "min_spend": _money(TERM_MIN_SPEND),
            "note": "Termo associado a retorno acima ou abaixo da conta pode refletir a categoria do produto, não o texto do título."}


# ------------------------------------------------------------------------------------------------ cobertura
def coverage(*, rows: int, periods: int, history_weeks: int, has_text: bool, has_status: bool) -> list[dict[str, Any]]:
    return [
        {"type": "descritiva", "label": "Descritiva", "status": "disponivel", "where": "Resumo, concentração e gasto por situação",
         "note": "O que aconteceu no período importado."},
        {"type": "diagnostica", "label": "Diagnóstica", "status": "disponivel", "where": "Campanhas: por que o ROAS difere",
         "note": "Decomposição exata do ROAS em conversão, ticket e custo por clique (identidade, não causa)."},
        {"type": "inferencial", "label": "Inferencial", "status": "disponivel", "where": "Intervalos de 95% e teste por anúncio",
         "note": "Intervalos da conversão e do ROAS por campanha; teste binomial com correção de múltiplos testes."},
        {"type": "prescritiva", "label": "Prescritiva", "status": "disponivel" if has_status else "parcial",
         "where": "Anúncios: o que fazer e a regra de parada",
         "note": "Ação por anúncio com a evidência ao lado." + ("" if has_status else " Sem o status do anúncio (reimporte o relatório), não dá para separar o que já saiu do ar.")},
        {"type": "exploratoria", "label": "Exploratória e agrupamento", "status": "disponivel" if rows >= MIN_ROWS_PROFILES else "parcial",
         "where": "Perfis de anúncio (K-means) e mapa de gasto × retorno",
         "note": "Agrupamento por comportamento." if rows >= MIN_ROWS_PROFILES else f"Precisa de {MIN_ROWS_PROFILES} anúncios com cliques."},
        {"type": "texto", "label": "Texto (títulos)", "status": "disponivel" if has_text else "indisponivel", "where": "Termos dos títulos",
         "note": "Termos frequentes e retorno associado." if has_text else "O relatório não trouxe títulos."},
        {"type": "preditiva", "label": "Preditiva", "status": "indisponivel", "where": "Projeção e meta (vendas por dia)",
         "note": ("Ads vem como um período só, sem série por dia ou semana: não há histórico para prever. "
                  + (f"Há {history_weeks} semana(s) de Ads por campanha; a previsão exige pelo menos 8." if history_weeks < 8
                     else "Há semanas suficientes: use Projeção e meta e Indicadores semanais."))},
        {"type": "coorte", "label": "Coorte", "status": "indisponivel" if periods < 3 else "parcial", "where": "Evolução da conta",
         "note": (f"Comparar grupos ao longo do tempo pede pelo menos 3 períodos do mesmo relatório; há {periods}."
                  if periods < 3 else "Há períodos suficientes: compare os mesmos anúncios período a período.")},
        {"type": "sentimento", "label": "Sentimento", "status": "indisponivel", "where": "-",
         "note": "Os relatórios trazem só a contagem de opiniões boas e ruins, não o texto das avaliações ou perguntas: sentimento não é calculável."},
    ]


# ------------------------------------------------------------------------------------------------ painel
def build(items: Sequence[tuple[AdRow, str | None, str | None]], *, period: tuple[str | None, str | None] | None = None,
          history_weeks: int = 0, seed: int = SEED,
          reference: Mapping[str, tuple[Decimal, Decimal]] | None = None) -> dict[str, Any]:
    """Painel completo. Sem ``period``, soma todos os períodos do arquivo (que não se sobrepõem); com ``period``, só ele.

    ``items`` vem de ``rows_from_facts``. ``reference`` (campanha → gasto e receita do relatório de campanha dos mesmos
    períodos) alimenta a conferência dos totais.
    """
    periods = periods_of(items)
    if not items:
        return {"status": "sem_dados", "version": VERSION, "periods": [], "ads": [], "coverage": coverage(
            rows=0, periods=0, history_weeks=history_weeks, has_text=False, has_status=False), "how_to_read": HOW_TO_READ}
    if period:
        chosen = period
        rows = [r for r, s, e in items if (s, e) == chosen]
        where = f"de {chosen[0]} a {chosen[1]}"
        days = _days(chosen)
    else:
        # O export mensal repete os anúncios em cada mês. Somar os períodos (que não se sobrepõem) mostra o arquivo
        # inteiro, em vez de apresentar os 11 dias do último mês como se fossem o resultado da conta.
        chosen = (min((p["from"] for p in periods if p["from"]), default=None),
                  max((p["to"] for p in periods if p["to"]), default=None))
        rows = merge_periods(items)
        days = sum(_days((p["from"], p["to"])) or 0 for p in periods) or None
        where = (f"de {chosen[0]} a {chosen[1]}" if len(periods) <= 1
                 else f"de {chosen[0]} a {chosen[1]}, em {len(periods)} períodos")
    if not rows:
        return {"status": "sem_dados", "version": VERSION, "periods": periods,
                "period": {"from": chosen[0], "to": chosen[1], "days": None, "scope": "todos" if not period else "periodo"},
                "ads": [], "coverage": coverage(rows=0, periods=len(periods), history_weeks=history_weeks, has_text=False,
                                                has_status=False), "how_to_read": HOW_TO_READ}
    rng = np.random.default_rng(seed)
    account = _totals(rows)
    table, aux = _row_table(rows)
    waste = _waste(rows, table, aux)
    profiles = _profiles(rows, table, account, rng)
    highlights = sorted((t for t in table if t["highlight"]), key=lambda t: -float(t["spend"]))
    has_status = any(status_group(r.status) != UNKNOWN for r in rows)
    conc, statuses, campaign_table = concentration(rows), by_status(rows), _campaign_table(rows, account, rng)
    highlight_summary = {"rows": len(highlights), "spend": _money(sum((Decimal(t["spend"]) for t in highlights), Decimal(0))),
                         "top": highlights[:10], "rule": (f"ROAS ajustado pelo menos {int((HIGHLIGHT_LIFT - 1) * 100)}% acima do da "
                                                           f"campanha, com {MIN_CLICKS_HIGHLIGHT}+ cliques, {MIN_ORDERS_HIGHLIGHT}+ vendas e anúncio no ar.")}
    return {
        "status": "ok", "version": VERSION, "seed": seed,
        "period": {"from": chosen[0], "to": chosen[1], "days": days,
                   "scope": "todos" if not period else "periodo"}, "periods": periods,
        "totals": account, "reconciliation": reconcile(rows, reference, chosen, label=where), "concentration": conc,
        "by_status": statuses,
        "story": _story(account, conc, waste, highlight_summary, campaign_table, statuses),
        "campaigns": campaign_table, "waste": waste, "verdicts": _verdicts(rows, table),
        "highlights": highlight_summary,
        "profiles": profiles, "terms": _terms(rows, account, rng),
        "coverage": coverage(rows=len(rows), periods=len(periods), history_weeks=history_weeks,
                             has_text=any(r.title for r in rows), has_status=has_status),
        "ads": table,
        "method": {"alpha": ALPHA, "fdr": FDR, "bootstrap": BOOTSTRAP, "min_clicks_highlight": MIN_CLICKS_HIGHLIGHT,
                   "min_orders_highlight": MIN_ORDERS_HIGHLIGHT, "highlight_lift": HIGHLIGHT_LIFT,
                   "shrinkage": "ROAS do anúncio puxado para o da campanha, com peso igual ao gasto mediano da campanha."},
        "how_to_read": HOW_TO_READ,
    }
