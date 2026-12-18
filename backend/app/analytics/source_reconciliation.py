"""Conferência de fontes: onde os números divergem entre os relatórios do Mercado Livre.

Pergunta: quando a tela mostra um valor diferente do painel do Mercado Livre, de quem é a diferença?

Esta leitura não corrige nada: ela mede. O mesmo mês tem mais de uma fonte, e as fontes não concordam entre
si. Enquanto isso fica implícito, qualquer tela parece "errada" quando comparada à outra. Aqui a diferença é
calculada, classificada e atribuída a uma causa conhecida:

1. **Vendas brutas por mês** aparecem em dois relatórios: *Métricas do desempenho dos seus produtos* (com
   centavos) e *Evolução do negócio* (arredondado ao real). Diferença até R$ 1,00 por mês é arredondamento da
   origem, não erro de cálculo; acima disso é divergência de verdade e fica marcada.
2. **Ads** tem quatro exportações que medem o mesmo período por recortes diferentes: campanhas, anúncios,
   espaços (placements) e vendas por publicidade. O gasto é quase igual; as *vendas atribuídas* divergem de
   forma sistemática porque cada relatório conta uma coisa (venda da campanha, venda do anúncio, item vendido).
   Em mês parcial o desencontro cresce: cada relatório para em um dia diferente.
3. **A própria planilha de evolução do negócio não fecha entre os blocos**: a soma dos meses, a soma das faixas
   de preço e a soma dos tipos de comprador dão três totais diferentes para o mesmo período. Nenhum deles é
   "o certo"; cada bloco responde a uma pergunta e arredonda por conta própria.
4. **Cancelados e devolvidos** aparecem na evolução do negócio (por mês) e na planilha de vendas (por pedido).
   Quando o relatório declara zero e a planilha tem pedidos cancelados ou devolvidos no mesmo mês, o zero não
   representa a conta e a leitura avisa; valores dos dois lados aparecem lado a lado, sem vencedor.

Regra desta leitura: nunca escolher um vencedor em silêncio. Cada linha diz o valor de cada fonte, a diferença,
a causa provável e em que telas aquela fonte é usada — para a conferência com o painel do Mercado Livre ser
feita nos mesmos termos.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from backend.app.analytics.account_health import monthly_status_counts
from backend.app.analytics.br_text import money as br_money
from backend.app.analytics.business_intelligence import latest_period_blocks
from backend.app.core.local_db import LocalStore

ZERO = Decimal(0)
HUNDRED = Decimal(100)
WIDE = ("0001-01-01", "9999-12-31")  # explícito: o período do topo da tela não recorta esta conferência
MONTH_ABBR = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")

# Diferença de vendas brutas do mês tolerada como arredondamento da origem (a evolução do negócio é inteira).
ROUNDING_TOLERANCE = Decimal("1.00")
# Faixas de desencontro entre as exportações de Ads, em pontos percentuais do maior valor.
SPREAD_BANDS = ((Decimal(1), "igual"), (Decimal(5), "pequena"), (Decimal(15), "relevante"))

ADS_SOURCES = (
    {
        "id": "campaigns",
        "label": "Relatório de campanhas",
        "grain": "campanha × período do relatório",
        "definition": ("Vendas da campanha na janela de atribuição do Mercado Ads, somando vendas diretas e "
                       "indiretas da própria campanha."),
        "used_in": ["Campanhas", "Diagnóstico", "Painel da loja", "Rotina semanal", "Projeção e meta",
                    "Verba por marca"],
    },
    {
        "id": "ads",
        "label": "Relatório de anúncios (Product Ads)",
        "grain": "anúncio × período do relatório",
        "definition": ("Vendas atribuídas ao anúncio patrocinado. É a fonte mais detalhada de gasto e a única "
                       "com métrica por anúncio."),
        "used_in": ["Anúncios", "Funil de Ads", "Evolução da conta", "Mês atual", "CPC e ROAS objetivo",
                    "Limite por campanha", "Consulta livre"],
    },
    {
        "id": "placements",
        "label": "Relatório de espaços (placements)",
        "grain": "campanha × espaço × período",
        "definition": ("Mesma campanha repartida por onde o anúncio apareceu. A soma dos espaços não fecha com "
                       "o total da campanha quando um espaço não é exportado."),
        "used_in": ["CPC e ROAS objetivo", "Verba por marca", "Rotina semanal"],
    },
    {
        "id": "ads_sales",
        "label": "Relatório de vendas por publicidade",
        "grain": "anúncio patrocinado × anúncio vendido",
        "definition": ("Uma linha por item vendido depois do clique, inclusive de outro anúncio do mesmo "
                       "vendedor. Não traz gasto, cliques nem impressões."),
        "used_in": ["Inteligência comercial", "Laboratório SQL"],
    },
)

ADS_FIELDS = (
    {"id": "spend", "label": "Investimento", "unit": "money"},
    {"id": "revenue", "label": "Receita de Ads", "unit": "money"},
    {"id": "orders", "label": "Vendas atribuídas", "unit": "count"},
    {"id": "clicks", "label": "Cliques", "unit": "count"},
    {"id": "impressions", "label": "Impressões", "unit": "count"},
)

NOTES = {
    "orders": ("Cada relatório conta uma venda diferente: a campanha conta a venda dela, o relatório de "
               "anúncios conta a venda atribuída ao anúncio e o de vendas por publicidade conta cada item "
               "vendido. Divergir aqui é esperado — somar as fontes, não."),
    "partial": ("Mês sem todos os dias: cada relatório para em um dia diferente e o desencontro cresce. "
                "Compare só meses fechados."),
    "placements": ("Os espaços só fecham com o total da campanha quando todo espaço foi exportado; é o "
                   "relatório com a maior chance de ficar incompleto."),
}


def _d(value: Any) -> Decimal | None:
    return None if value in (None, "") else Decimal(str(value))


def _q(value: Decimal | None, places: str = "0.01") -> str | None:
    return None if value is None else str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _label(month: str) -> str:
    return f"{MONTH_ABBR[int(month[5:7]) - 1]}/{month[2:4]}"


def _spread_verdict(spread: Decimal | None) -> str:
    if spread is None:
        return "fonte_unica"
    for limit, name in SPREAD_BANDS:
        if spread < limit:
            return name
    return "grande"


# --------------------------------------------------------------------------------------------
# 1. Vendas brutas do mês: desempenho dos produtos × evolução do negócio
# --------------------------------------------------------------------------------------------

def _revenue_block(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    traffic = {str(r["period_date"])[:7]: r for r in store.list_traffic(workspace_id, profile_id, "month", *WIDE)
               if r.get("period_date")}
    business = {str(r["period_date"])[:7]: r for r in store.list_business(workspace_id, profile_id, "month")
                if r.get("period_date")}
    rows: list[dict[str, Any]] = []
    for month in sorted(set(traffic) | set(business)):
        t, b = traffic.get(month), business.get(month)
        t_gross, b_gross = _d(t.get("gross")) if t else None, _d(b.get("gross")) if b else None
        diff = (b_gross - t_gross) if (t_gross is not None and b_gross is not None) else None
        if diff is None:
            verdict = "uma_fonte"
        elif abs(diff) <= ROUNDING_TOLERANCE:
            verdict = "igual"
        else:
            verdict = "divergente"
        rows.append({
            "month": month,
            "label": _label(month),
            "desempenho": {"gross": _q(t_gross), "sales_count": _q(_d(t.get("sales_count")), "1") if t else None,
                           "days_covered": (t or {}).get("days_covered"),
                           "days_in_period": (t or {}).get("days_in_period")} if t else None,
            "negocio": {"gross": _q(b_gross), "sales_count": _q(_d(b.get("sales_count")), "1") if b else None,
                        "days_covered": (b or {}).get("days_covered"),
                        "days_in_period": (b or {}).get("days_in_month")} if b else None,
            "diff": _q(diff),
            "diff_pct": _q(diff * HUNDRED / t_gross) if (diff is not None and t_gross) else None,
            "verdict": verdict,
            "only_in": ("negocio" if t is None else "desempenho") if diff is None else None,
        })
    missing = [r["label"] for r in rows if r["verdict"] == "uma_fonte" and r["only_in"] == "negocio"]
    divergent = [r["label"] for r in rows if r["verdict"] == "divergente"]
    return {
        "status": "ok" if rows else "unavailable",
        "rows": rows,
        "reason": None if rows else "Nenhum relatório da conta publicado (desempenho dos produtos ou evolução do negócio).",
        "tolerance": str(ROUNDING_TOLERANCE),
        "notes": [
            ("A evolução do negócio arredonda as vendas brutas ao real; o desempenho dos produtos traz centavos. "
             f"Até R$ {ROUNDING_TOLERANCE} de diferença no mês é esse arredondamento."),
            *([(f"Mês que só a evolução do negócio cobre: {', '.join(missing)}. A série mensal usa essa fonte "
                "nesses meses, declarando a origem.")] if missing else []),
            *([(f"Divergência acima do arredondamento em {', '.join(divergent)}: confira se os dois relatórios "
                "foram exportados com o mesmo intervalo.")] if divergent else []),
        ],
    }


# --------------------------------------------------------------------------------------------
# 2. Ads: quatro exportações do mesmo período
# --------------------------------------------------------------------------------------------

def _ads_by_source(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, dict[str, dict[str, Decimal]]]:
    """{fonte: {mês: {campo: soma}}} — cada relatório somado no mês em que o período dele começa."""
    out: dict[str, dict[str, dict[str, Decimal]]] = {s["id"]: defaultdict(lambda: defaultdict(Decimal))
                                                     for s in ADS_SOURCES}

    def add(source: str, month: str, field: str, value: Decimal | None) -> None:
        if value is not None:
            out[source][month][field] += value

    for row in store.list_campaign_summary_weeks(workspace_id, profile_id):
        month = str(row.get("week_from") or "")[:7]
        if month:
            for field in ("spend", "revenue", "clicks", "impressions", "orders"):
                add("campaigns", month, field, _d(row.get(field)))
    for row in store.list_campaign_weeks(workspace_id, profile_id):
        month = str(row.get("week_from") or "")[:7]
        if month:
            for field in ("spend", "revenue", "clicks", "impressions", "orders"):
                add("placements", month, field, _d(row.get(field)))
    for row in store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad",
                                      start_date=WIDE[0], end_date=WIDE[1]):
        month = str(row.get("period_start") or row.get("date") or "")[:7]
        if not month:
            continue
        add("ads", month, "spend", _d(row.get("spend")))
        add("ads", month, "revenue", _d(row.get("total_attributed_revenue")))
        add("ads", month, "orders", _d(row.get("attributed_orders")))
        add("ads", month, "clicks", _d(row.get("clicks")))
        add("ads", month, "impressions", _d(row.get("impressions")))
    for row in store.list_ads_sales(workspace_id, profile_id):
        month = str(row.get("period_start") or "")[:7]
        if month:
            add("ads_sales", month, "revenue", _d(row.get("revenue")))
            add("ads_sales", month, "orders", _d(row.get("orders")))
    return out


def _ads_block(store: LocalStore, workspace_id: str, profile_id: str,
               partial_months: set[str]) -> dict[str, Any]:
    by_source = _ads_by_source(store, workspace_id, profile_id)
    months = sorted({month for source in by_source.values() for month in source})
    rows: list[dict[str, Any]] = []
    for field in ADS_FIELDS:
        for month in months:
            values = {sid: by_source[sid][month].get(field["id"]) for sid in by_source if month in by_source[sid]}
            present = [v for v in values.values() if v is not None and v != ZERO]
            spread = ((max(present) - min(present)) * HUNDRED / max(present)) if len(present) > 1 and max(present) else None
            unit = "1" if field["unit"] == "count" else "0.01"
            rows.append({
                "field": field["id"],
                "field_label": field["label"],
                "unit": field["unit"],
                "month": month,
                "label": _label(month),
                "partial": month in partial_months,
                "values": {sid: _q(value, unit) for sid, value in values.items() if value is not None and value != ZERO},
                "spread_pct": _q(spread, "0.1"),
                "verdict": _spread_verdict(spread),
            })
    worst = max((r for r in rows if r["spread_pct"] is not None), key=lambda r: Decimal(r["spread_pct"]), default=None)
    return {
        "status": "ok" if rows else "unavailable",
        "reason": None if rows else "Nenhum relatório de Ads publicado.",
        "sources": list(ADS_SOURCES),
        "fields": list(ADS_FIELDS),
        "rows": rows,
        "worst": {"field": worst["field_label"], "label": worst["label"], "spread_pct": worst["spread_pct"]} if worst else None,
        "notes": [NOTES["orders"], NOTES["partial"], NOTES["placements"]],
    }


# --------------------------------------------------------------------------------------------
# 3. A evolução do negócio contra si mesma
# --------------------------------------------------------------------------------------------

def _internal_block(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    # Um período só (o mais recente): faixas e tipos de exportações de períodos diferentes nunca se somam, e os meses
    # entram só os do mesmo período, para os três totais falarem do mesmo intervalo (ADR 0030).
    latest = latest_period_blocks(store, workspace_id, profile_id)
    period = latest["period"]
    months = store.list_business(workspace_id, profile_id, "month")
    if period is not None:
        months = [r for r in months if period["from"][:7] <= str(r.get("period_date"))[:7] <= period["to"][:7]]
    blocks = {
        "months": ("Soma dos meses", months),
        "price_band": ("Soma das faixas de preço", latest["bands"]),
        "buyer_type": ("Soma dos tipos de comprador", latest["buyer_types"]),
    }
    rows: list[dict[str, Any]] = []
    reference: Decimal | None = None
    for key, (label, items) in blocks.items():
        values = [_d(r.get("gross")) for r in items]
        total = sum((v for v in values if v is not None), ZERO) if values else None
        if key == "months":
            reference = total
        diff = (total - reference) if (total is not None and reference is not None) else None
        rows.append({
            "block": key,
            "label": label,
            "parts": len(items),
            "gross": _q(total),
            "diff": _q(diff) if key != "months" else None,
            "diff_pct": _q(diff * HUNDRED / reference, "0.01") if (diff is not None and reference) else None,
        })
    spread = None
    totals = [Decimal(r["gross"]) for r in rows if r["gross"] is not None]
    if len(totals) > 1 and max(totals):
        spread = (max(totals) - min(totals)) * HUNDRED / max(totals)
    note = ("O mesmo relatório dá três totais para o mesmo período, porque cada bloco responde a uma "
            "pergunta e arredonda por conta própria. Nenhum é 'o certo': a soma dos meses é a série "
            "temporal, as faixas respondem onde está o dinheiro e os tipos de comprador, quem compra. "
            "Não somar blocos entre si.")
    if period is not None:
        def br(iso: str) -> str:
            return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}"

        note += f" Período conferido: {br(period['from'])} a {br(period['to'])}"
        note += " (o mais recente publicado; outros períodos não entram)." if latest["other_periods"] else "."
    return {
        "status": "ok" if any(r["gross"] is not None for r in rows) else "unavailable",
        "reason": None if any(r["gross"] is not None for r in rows) else "Relatório de evolução do negócio não publicado.",
        "rows": rows,
        "spread_pct": _q(spread, "0.01"),
        "note": note,
    }


# --------------------------------------------------------------------------------------------
# 4. Cancelados e devolvidos: evolução do negócio × planilha de vendas
# --------------------------------------------------------------------------------------------

def _cancellations_block(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, Any]:
    business = {str(r["period_date"])[:7]: r for r in store.list_business(workspace_id, profile_id, "month")
                if r.get("period_date")}
    sheet = monthly_status_counts(
        store.list_order_lines(workspace_id, profile_id=profile_id, date_from=WIDE[0], date_to=WIDE[1])
    )
    rows: list[dict[str, Any]] = []
    for month in sorted(set(business) & set(sheet)):
        b, s = business[month], sheet[month]
        canceled, returned = _d(b.get("canceled_count")), _d(b.get("returned_count"))
        sheet_has = bool(s["cancelled_orders"] or s["returned_orders"])
        if canceled is None and returned is None:
            verdict = "sem_declaracao"
        elif (canceled or ZERO) == ZERO and (returned or ZERO) == ZERO and sheet_has:
            verdict = "zero_no_relatorio"
        else:
            verdict = "lado_a_lado"
        rows.append({
            "month": month,
            "label": _label(month),
            "negocio": {
                "canceled_count": _q(canceled, "1"), "returned_count": _q(returned, "1"),
                "canceled_value": _q(_d(b.get("canceled_value"))), "returned_value": _q(_d(b.get("returned_value"))),
            },
            "vendas": {
                "orders": s["orders"], "cancelled_orders": s["cancelled_orders"],
                "returned_orders": s["returned_orders"],
                "cancelled_value": _q(s["cancelled_value"]), "returned_value": _q(s["returned_value"]),
            },
            "verdict": verdict,
        })
    return {
        "status": "ok" if rows else "unavailable",
        "reason": None if rows else ("Para conferir cancelados e devolvidos, publique a evolução do negócio e a "
                                     "planilha de vendas de um mesmo mês."),
        "rows": rows,
        "notes": [
            ("A planilha de vendas conta o pedido no mês da venda, com um status só (cancelado > devolvido > "
             "reconhecido), como a DRE por pedido e a saúde da conta. Valores = itens fora da receita reconhecida."),
            ("Só o zero do relatório contra pedidos cancelados ou devolvidos na planilha, no mesmo mês, é marcado "
             "como divergência; valores diferentes de zero dos dois lados aparecem lado a lado, sem vencedor."),
        ],
    }


def build_source_reconciliation(store: LocalStore, *, workspace_id: str, profile_id: str) -> dict[str, Any]:
    """Conferência de fontes do perfil: uma linha por valor que tem mais de uma origem."""
    calculated_at = datetime.now(UTC).isoformat(timespec="seconds")
    revenue = _revenue_block(store, workspace_id, profile_id)
    partial_months = {
        str(r["period_date"])[:7]
        for r in store.list_business(workspace_id, profile_id, "month")
        if r.get("period_date") and (r.get("partial") or int(r.get("days_covered") or 0) < int(r.get("days_in_month") or 0))
    }
    ads = _ads_block(store, workspace_id, profile_id, partial_months)
    internal = _internal_block(store, workspace_id, profile_id)
    cancellations = _cancellations_block(store, workspace_id, profile_id)
    blocks = (revenue, ads, internal, cancellations)
    if all(b["status"] == "unavailable" for b in blocks):
        return {
            "status": "unavailable",
            "calculated_at": calculated_at,
            "reason": ("Nenhum relatório do Mercado Livre publicado. Importe em Dados › Importar planilhas para "
                       "conferir as fontes entre si."),
            "revenue": revenue, "ads": ads, "internal": internal, "cancellations": cancellations, "verdicts": [],
        }
    return {
        "status": "ok",
        "currency": "BRL",
        "calculated_at": calculated_at,
        "revenue": revenue,
        "ads": ads,
        "internal": internal,
        "cancellations": cancellations,
        "verdicts": _verdicts(revenue, ads, internal, cancellations),
        "rules": {
            "scope": ("Esta tela compara fontes entre si, não o sistema contra o painel do Mercado Livre: o "
                      "painel é ao vivo e revisa a atribuição depois da exportação."),
            "tolerance": (f"Diferença de até R$ {ROUNDING_TOLERANCE} nas vendas brutas do mês é arredondamento "
                          "da origem."),
            "no_sum": "Fontes do mesmo valor nunca são somadas: uma é escolhida e declarada.",
        },
    }


def _verdicts(revenue: dict[str, Any], ads: dict[str, Any], internal: dict[str, Any],
              cancellations: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    rows = revenue.get("rows") or []
    comparable = [r for r in rows if r["verdict"] in ("igual", "divergente")]
    divergent = [r for r in comparable if r["verdict"] == "divergente"]
    if comparable:
        out.append({
            "id": "revenue",
            "tone": "negative" if divergent else "positive",
            "text": (f"Vendas brutas por mês: {len(comparable)} mês(es) com as duas fontes, "
                     f"{len(divergent)} acima do arredondamento."
                     if divergent else
                     f"Vendas brutas por mês: os dois relatórios do Mercado Livre batem nos {len(comparable)} "
                     "mês(es) em que ambos existem (só arredondamento de centavos)."),
        })
    only_business = [r["label"] for r in rows if r.get("only_in") == "negocio"]
    if only_business:
        out.append({
            "id": "revenue-gap",
            "tone": "warning",
            "text": (f"{', '.join(only_business)}: mês que só a evolução do negócio cobre. A série usa essa "
                     "fonte e marca a origem; exporte o desempenho dos produtos desse período para ter "
                     "centavos, visitas totais e intenção."),
        })
    worst = ads.get("worst")
    if worst:
        out.append({
            "id": "ads-spread",
            "tone": "warning" if Decimal(worst["spread_pct"]) >= SPREAD_BANDS[1][0] else "neutral",
            "text": (f"Ads: o maior desencontro entre as exportações é de {worst['spread_pct']}% em "
                     f"{worst['field'].lower()} ({worst['label']}). Comparar com o painel exige escolher a mesma "
                     "exportação; somar duas conta a mesma venda duas vezes."),
        })
    if internal.get("spread_pct") and Decimal(internal["spread_pct"]) > ZERO:
        out.append({
            "id": "internal",
            "tone": "neutral",
            "text": (f"A evolução do negócio difere de si mesma em {internal['spread_pct']}% entre os blocos "
                     "(meses, faixas de preço e tipos de comprador). Use um bloco por pergunta, sem somar."),
        })
    zero = [r for r in ((cancellations or {}).get("rows") or []) if r["verdict"] == "zero_no_relatorio"]
    if zero:
        cancelled = sum(r["vendas"]["cancelled_orders"] for r in zero)
        returned = sum(r["vendas"]["returned_orders"] for r in zero)
        value = sum((Decimal(r["vendas"]["cancelled_value"]) + Decimal(r["vendas"]["returned_value"]) for r in zero), ZERO)
        out.append({
            "id": "cancellations",
            "tone": "warning",
            "text": (f"Cancelados e devolvidos: a evolução do negócio declara zero em {', '.join(r['label'] for r in zero)}, "
                     f"mas a planilha de vendas tem {cancelled} pedido(s) cancelado(s) e {returned} devolvido(s) "
                     f"nesses meses ({br_money(value, compact=False)} fora da receita reconhecida). O zero desse "
                     "relatório não representa a conta: para cancelamentos e devoluções, use a planilha de vendas "
                     "(DRE por pedido e saúde da conta)."),
        })
    return out
