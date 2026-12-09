"""Consultas livres sobre vendas e Ads, compiladas a partir de listas fechadas de dimensões e métricas.

A interface escolhe base, agrupamentos, métricas, filtros, período, ordem e página. Nada disso vira
SQL livre: a leitura no banco é sempre a mesma consulta parametrizada (itens de pedido ou fatos de
Ads do escopo), e o agrupamento é feito aqui com ``Decimal``.

Regras de cálculo:

- somas em ``Decimal``; razões (ticket, ACOS, TACOS, CTR…) sempre como razão das somas do grupo,
  nunca média de percentuais;
- percentuais em pontos percentuais (``7.2`` = 7,2%);
- componente que falta em parte das linhas sai com a soma das linhas conhecidas e cobertura
  ``partial`` (quantas linhas têm o valor); componente sem nenhuma linha conhecida sai ``None``;
- vendas × Ads cruzam só por anúncio (MLB), depois de agregar cada lado no mesmo período; título é
  só rótulo, nunca chave;
- fatos de Ads de período (relatório mensal) só entram se o período inteiro cabe no recorte.
"""

from __future__ import annotations

import csv
import io
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from backend.app.analytics import sales_completeness
from backend.app.core.local_db import LocalStore
from backend.app.core.request_scope import Period, current_period, reset_period, set_period
from backend.app.imports.ml_sales_report import status_group

ZERO = Decimal(0)
CENT = Decimal("0.01")
HUNDRED = Decimal(100)
DATASETS = ("vendas", "ads", "vendas_x_ads")
MAX_EXPORT_ROWS = 50_000


class QueryError(ValueError):
    """Consulta fora do catálogo permitido."""


def _dec(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except InvalidOperation:
        return None


def _br(iso: str | None) -> str:
    if not iso:
        return "?"
    return f"{iso[8:10]}/{iso[5:7]}/{iso[0:4]}"


def _week(day: str) -> str:
    d = date.fromisoformat(day[:10])
    return (d - timedelta(days=d.weekday())).isoformat()


# --------------------------------------------------------------------------------------------
# Catálogo
# --------------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Dimension:
    id: str
    label: str
    key: Callable[[dict[str, Any]], str | None]
    time: bool = False


@dataclass(frozen=True)
class Metric:
    id: str
    label: str
    unit: str  # money | count | percent | ratio
    kind: str  # sum | count | distinct | ratio | derived
    field: str | None = None
    num: str | None = None
    den: str | None = None
    factor: Decimal = Decimal(1)
    help: str = ""


def _yes_no(value: Any) -> str | None:
    if value is None:
        return None
    return "sim" if value in (1, True, "1", "true", "sim") else "nao"


SALES_DIMENSIONS: dict[str, Dimension] = {d.id: d for d in (
    Dimension("dia", "Dia", lambda r: (r.get("order_date") or "")[:10] or None, time=True),
    Dimension("semana", "Semana (início)", lambda r: _week(r["order_date"]) if r.get("order_date") else None, time=True),
    Dimension("mes", "Mês", lambda r: (r.get("order_date") or "")[:7] or None, time=True),
    Dimension("sku", "SKU", lambda r: r.get("sku")),
    Dimension("anuncio", "Anúncio (MLB)", lambda r: r.get("listing_id")),
    Dimension("status", "Status", lambda r: r.get("status_group")),
    Dimension("status_original", "Status do Mercado Livre", lambda r: r.get("order_status_original") or r.get("order_status")),
    Dimension("tipo_anuncio", "Tipo de anúncio", lambda r: r.get("listing_type")),
    Dimension("venda_por_ads", "Venda por publicidade", lambda r: _yes_no(r.get("ad_sale"))),
    Dimension("forma_entrega", "Forma de entrega", lambda r: r.get("delivery")),
    Dimension("pedido", "Pedido", lambda r: r.get("order_id")),
)}

ADS_DIMENSIONS: dict[str, Dimension] = {d.id: d for d in (
    Dimension("anuncio", "Anúncio (MLB)", lambda r: r.get("ad_id")),
    Dimension("campanha", "Campanha", lambda r: r.get("campaign_name") or r.get("campaign_id")),
    Dimension("periodo", "Período do relatório", lambda r: f"{r.get('period_start') or r.get('date')}..{r.get('period_end') or r.get('date')}"),
)}

CROSS_DIMENSIONS: dict[str, Dimension] = {"anuncio": SALES_DIMENSIONS["anuncio"]}

SALES_METRICS: dict[str, Metric] = {m.id: m for m in (
    Metric("faturamento_bruto", "Faturamento bruto", "money", "sum", field="line_amount",
           help="Receita por produtos, todos os status."),
    Metric("faturamento_cancelado", "Faturamento cancelado/devolvido", "money", "sum", field="line_amount_cancelled"),
    Metric("faturamento_liquido", "Faturamento líquido", "money", "derived",
           help="Bruto − reembolsos."),
    Metric("pedidos", "Pedidos", "count", "distinct", field="order_id"),
    Metric("itens", "Itens", "count", "count"),
    Metric("unidades", "Unidades", "count", "sum", field="quantity"),
    Metric("tarifas", "Tarifas de venda", "money", "sum", field="sale_fee"),
    Metric("frete", "Frete líquido", "money", "sum", field="shipping_cost",
           help="Tarifas de envio − frete pago pelo comprador."),
    Metric("reembolsos", "Reembolsos", "money", "sum", field="refund_amount"),
    Metric("bonus", "Bônus do Mercado Livre", "money", "sum", field="bonus_amount"),
    Metric("repasse_ml", "Repasse (Total do ML)", "money", "sum", field="ml_total",
           help="Coluna Total do relatório de vendas."),
    Metric("ticket_medio", "Ticket médio", "money", "ratio", num="line_amount", den="#orders"),
    Metric("preco_medio", "Preço médio por unidade", "money", "ratio", num="line_amount", den="quantity"),
    Metric("tarifa_pct", "Tarifa % do faturamento", "percent", "ratio", num="sale_fee", den="line_amount", factor=HUNDRED),
    Metric("frete_pct", "Frete % do faturamento", "percent", "ratio", num="shipping_cost", den="line_amount", factor=HUNDRED),
    Metric("cancelamento_pct", "Cancelado/devolvido %", "percent", "ratio", num="line_amount_cancelled", den="line_amount", factor=HUNDRED),
    Metric("repasse_pct", "Repasse % do faturamento", "percent", "ratio", num="ml_total", den="line_amount", factor=HUNDRED),
)}

ADS_METRICS: dict[str, Metric] = {m.id: m for m in (
    Metric("gasto_ads", "Gasto em Ads", "money", "sum", field="spend"),
    Metric("receita_ads", "Receita atribuída a Ads", "money", "sum", field="ads_revenue"),
    Metric("impressoes", "Impressões", "count", "sum", field="impressions"),
    Metric("cliques", "Cliques", "count", "sum", field="clicks"),
    Metric("pedidos_ads", "Vendas por Ads", "count", "sum", field="ads_orders"),
    Metric("ctr", "CTR", "percent", "ratio", num="clicks", den="impressions", factor=HUNDRED),
    Metric("cpc", "CPC", "money", "ratio", num="spend", den="clicks"),
    Metric("cvr", "Conversão dos cliques", "percent", "ratio", num="ads_orders", den="clicks", factor=HUNDRED),
    Metric("acos", "ACOS", "percent", "ratio", num="spend", den="ads_revenue", factor=HUNDRED,
           help="Gasto ÷ receita atribuída."),
    Metric("roas", "ROAS", "ratio", "ratio", num="ads_revenue", den="spend"),
)}

CROSS_METRICS: dict[str, Metric] = {
    **{k: v for k, v in SALES_METRICS.items() if k in (
        "faturamento_bruto", "faturamento_liquido", "pedidos", "unidades", "tarifas", "frete", "reembolsos",
        "repasse_ml", "ticket_medio", "cancelamento_pct")},
    **ADS_METRICS,
    "tacos": Metric("tacos", "TACOS do anúncio", "percent", "ratio", num="spend", den="line_amount", factor=HUNDRED,
                    help="Gasto do anúncio ÷ faturamento bruto do mesmo anúncio no mesmo período."),
    "participacao_ads": Metric("participacao_ads", "Receita de Ads % do faturamento", "percent", "ratio",
                               num="ads_revenue", den="line_amount", factor=HUNDRED,
                               help="Atribuição do Mercado Ads; não é incremento causal."),
    "resultado_apos_ads": Metric("resultado_apos_ads", "Resultado após Ads (antes do CMV)", "money", "derived",
                                 help="Bruto − reembolsos − tarifas − frete + bônus − gasto em Ads. Sem custo do produto."),
}

# Cruzam gasto/receita de Ads com vendas: exigem os dois lados no mesmo período, com vendas completas.
MIXED_METRICS = frozenset({"tacos", "participacao_ads", "resultado_apos_ads"})

CATALOG = {
    "vendas": (SALES_DIMENSIONS, SALES_METRICS, ("sku", "anuncio", "status", "tipo_anuncio", "venda_por_ads", "busca")),
    "ads": (ADS_DIMENSIONS, ADS_METRICS, ("anuncio", "campanha", "busca")),
    "vendas_x_ads": (CROSS_DIMENSIONS, CROSS_METRICS, ("anuncio", "busca")),
}
STATUS_LABELS = {
    "entregue": "Entregue", "em_andamento": "Em andamento", "cancelada": "Cancelada", "devolvida": "Devolvida",
    "em_reclamacao": "Reclamação/mediação", "nao_entregue": "Não entregue", "nao_informado": "Não informado",
}


def catalog() -> dict[str, Any]:
    def metric_doc(m: Metric) -> dict[str, Any]:
        return {"id": m.id, "label": m.label, "unit": m.unit, "help": m.help or None}

    return {
        dataset: {
            "dimensions": [{"id": d.id, "label": d.label, "time": d.time} for d in dims.values()],
            "metrics": [metric_doc(m) for m in metrics.values()],
            "filters": list(filters),
        }
        for dataset, (dims, metrics, filters) in CATALOG.items()
    } | {"status_labels": STATUS_LABELS}


# --------------------------------------------------------------------------------------------
# Acumulação
# --------------------------------------------------------------------------------------------

SALES_SUM_FIELDS = ("line_amount", "line_amount_cancelled", "quantity", "sale_fee", "shipping_cost",
                    "refund_amount", "bonus_amount", "ml_total")
ADS_SUM_FIELDS = ("spend", "ads_revenue", "impressions", "clicks", "ads_orders")


@dataclass
class Acc:
    sums: dict[str, Decimal] = field(default_factory=dict)
    known: dict[str, int] = field(default_factory=dict)
    lines: int = 0
    ads_lines: int = 0
    orders: set[str] = field(default_factory=set)
    label: str | None = None
    label_date: str = ""

    def add(self, name: str, value: Decimal | None) -> None:
        if value is None:
            return
        self.sums[name] = self.sums.get(name, ZERO) + value
        self.known[name] = self.known.get(name, 0) + 1

    def merge(self, other: Acc) -> None:
        for name, value in other.sums.items():
            self.sums[name] = self.sums.get(name, ZERO) + value
        for name, count in other.known.items():
            self.known[name] = self.known.get(name, 0) + count
        self.lines += other.lines
        self.ads_lines += other.ads_lines
        self.orders |= other.orders
        if other.label and other.label_date >= self.label_date:
            self.label, self.label_date = other.label, other.label_date


def _sales_row(acc: Acc, row: dict[str, Any]) -> None:
    acc.lines += 1
    line = _dec(row.get("line_amount"))
    acc.add("line_amount", line)
    group = row.get("status_group")
    acc.add("line_amount_cancelled", line if group in ("cancelada", "devolvida") else (ZERO if line is not None else None))
    for name in ("quantity", "sale_fee", "shipping_cost", "refund_amount", "bonus_amount", "ml_total"):
        acc.add(name, _dec(row.get(name)))
    if row.get("order_id"):
        acc.orders.add(str(row["order_id"]))
    title = row.get("product_name")
    day = str(row.get("order_date") or "")
    if title and day >= acc.label_date:
        acc.label, acc.label_date = str(title), day


def _ads_row(acc: Acc, row: dict[str, Any]) -> None:
    acc.ads_lines += 1
    acc.add("spend", _dec(row.get("spend")))
    acc.add("ads_revenue", _dec(row.get("total_attributed_revenue")))
    acc.add("impressions", _dec(row.get("impressions")))
    acc.add("clicks", _dec(row.get("clicks")))
    acc.add("ads_orders", _dec(row.get("attributed_orders")))
    title = row.get("listing_title")
    if title and not acc.label:
        acc.label = str(title)


def _value(acc: Acc, metric: Metric) -> Decimal | None:
    s = acc.sums
    if metric.kind == "count":
        return Decimal(acc.lines)
    if metric.kind == "distinct":
        return Decimal(len(acc.orders))
    if metric.kind == "sum":
        return s.get(metric.field or "")
    if metric.kind == "ratio":
        num = s.get(metric.num or "")
        den = Decimal(len(acc.orders)) if metric.den == "#orders" else s.get(metric.den or "")
        if num is None or den is None or den == 0:
            return None
        return num / den * metric.factor
    if metric.id == "faturamento_liquido":
        gross, refund = s.get("line_amount"), s.get("refund_amount")
        return None if gross is None or refund is None else gross - refund
    if metric.id == "resultado_apos_ads":
        gross, refund = s.get("line_amount"), s.get("refund_amount")
        fee, ship, spend = s.get("sale_fee"), s.get("shipping_cost"), s.get("spend")
        if gross is None or refund is None or fee is None or ship is None or spend is None:
            return None
        return gross - refund - fee - ship + s.get("bonus_amount", ZERO) - spend
    return None


def _coverage_fields(metric: Metric) -> tuple[str, ...]:
    if metric.kind == "sum":
        return (metric.field or "",)
    if metric.kind == "ratio":
        return tuple(f for f in (metric.num, metric.den) if f and not f.startswith("#"))
    if metric.id == "faturamento_liquido":
        return ("line_amount", "refund_amount")
    if metric.id == "resultado_apos_ads":
        return ("line_amount", "refund_amount", "sale_fee", "shipping_cost")
    return ()


def _coverage(acc: Acc, metric: Metric) -> dict[str, Any]:
    fields_ = _coverage_fields(metric)
    if not fields_:
        return {"status": "complete"}
    worst = None
    for name in fields_:
        total = acc.ads_lines if name in ADS_SUM_FIELDS else acc.lines
        known = acc.known.get(name, 0)
        if total == 0:
            continue
        status = "complete" if known == total else ("unavailable" if known == 0 else "partial")
        rank = {"complete": 0, "partial": 1, "unavailable": 2}[status]
        if worst is None or rank > worst[0]:
            worst = (rank, status, known, total, name)
    if worst is None:
        return {"status": "unavailable"}
    return {"status": worst[1], "known_lines": worst[2], "lines": worst[3], "field": worst[4]}


def _fmt(value: Decimal | None, unit: str) -> str | None:
    if value is None:
        return None
    if unit == "count":
        return str(value.quantize(Decimal(1), rounding=ROUND_HALF_UP)) if value == value.to_integral_value() else str(value)
    return str(value.quantize(CENT, rounding=ROUND_HALF_UP))


# --------------------------------------------------------------------------------------------
# Execução
# --------------------------------------------------------------------------------------------

@dataclass
class QuerySpec:
    dataset: str
    dimensions: list[str]
    metrics: list[str]
    filters: dict[str, Any]
    period: Period | None
    sort: str | None = None
    sort_dir: str = "desc"
    page: int = 1
    page_size: int = 50
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"


def validate(spec: QuerySpec) -> None:
    if spec.dataset not in CATALOG:
        raise QueryError("Base de consulta desconhecida.")
    dims, metrics, filters = CATALOG[spec.dataset]
    bad_dims = [d for d in spec.dimensions if d not in dims]
    if bad_dims:
        raise QueryError(f"Agrupamento não permitido nesta base: {', '.join(bad_dims)}.")
    if len(spec.dimensions) > 3 or len(set(spec.dimensions)) != len(spec.dimensions):
        raise QueryError("Use até 3 agrupamentos diferentes.")
    if not spec.metrics:
        raise QueryError("Escolha ao menos uma métrica.")
    bad_metrics = [m for m in spec.metrics if m not in metrics]
    if bad_metrics:
        raise QueryError(f"Métrica não disponível nesta base: {', '.join(bad_metrics)}.")
    bad_filters = [k for k, v in spec.filters.items() if v not in (None, "", []) and k not in filters]
    if bad_filters:
        raise QueryError(f"Filtro não disponível nesta base: {', '.join(bad_filters)}.")
    if spec.sort and spec.sort not in metrics and spec.sort not in spec.dimensions:
        raise QueryError("Ordene por uma métrica escolhida ou por um agrupamento.")


def _text_match(row: dict[str, Any], needle: str, fields_: Iterable[str]) -> bool:
    return any(needle in str(row.get(f) or "").lower() for f in fields_)


def _sales_lines(store: LocalStore, spec: QuerySpec) -> list[dict[str, Any]]:
    period = spec.period
    rows = store.list_order_lines(
        spec.workspace_id, profile_id=spec.profile_id,
        date_from=period.iso_from if period else None, date_to=period.iso_to if period else None,
    )
    f = spec.filters
    skus, listings = set(f.get("sku") or []), set(f.get("anuncio") or [])
    statuses, types = set(f.get("status") or []), set(f.get("tipo_anuncio") or [])
    ad_sale, needle = f.get("venda_por_ads"), str(f.get("busca") or "").strip().lower()
    out = []
    for row in rows:
        if not row.get("status_group"):
            row["status_group"] = status_group(row.get("order_status_original") or row.get("order_status"))
        if skus and row.get("sku") not in skus:
            continue
        if listings and row.get("listing_id") not in listings:
            continue
        if statuses and row["status_group"] not in statuses:
            continue
        if types and row.get("listing_type") not in types:
            continue
        if ad_sale and _yes_no(row.get("ad_sale")) != ad_sale:
            continue
        if needle and not _text_match(row, needle, ("sku", "listing_id", "product_name", "order_id")):
            continue
        out.append(row)
    return out


def _ads_facts(store: LocalStore, spec: QuerySpec) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Fatos de Ads por anúncio que cabem no período e os períodos que ficaram de fora por sobreposição parcial."""
    token = set_period(spec.period)
    try:
        facts = store.list_ads_metrics(workspace_id=spec.workspace_id, profile_id=spec.profile_id, grain="ad")
    finally:
        reset_period(token)
    excluded = []
    if spec.period is not None:
        for p in store.list_ads_report_periods(spec.workspace_id, spec.profile_id):
            inside = (not spec.period.iso_from or p["period_start"] >= spec.period.iso_from) and (
                not spec.period.iso_to or p["period_end"] <= spec.period.iso_to)
            overlaps = not ((spec.period.iso_to and p["period_start"] > spec.period.iso_to) or (
                spec.period.iso_from and p["period_end"] < spec.period.iso_from))
            if overlaps and not inside:
                excluded.append({"from": p["period_start"], "to": p["period_end"]})
    f = spec.filters
    listings, campaigns = set(f.get("anuncio") or []), set(f.get("campanha") or [])
    needle = str(f.get("busca") or "").strip().lower()
    out = []
    for row in facts:
        if listings and row.get("ad_id") not in listings:
            continue
        if campaigns and (row.get("campaign_name") or row.get("campaign_id")) not in campaigns:
            continue
        if needle and not _text_match(row, needle, ("ad_id", "listing_title", "campaign_name")):
            continue
        out.append(row)
    return out, excluded


def run(store: LocalStore, spec: QuerySpec, *, paginate: bool = True) -> dict[str, Any]:
    validate(spec)
    dims, metrics_catalog, _ = CATALOG[spec.dataset]
    chosen_dims = [dims[d] for d in spec.dimensions]
    metrics = [metrics_catalog[m] for m in spec.metrics]
    groups: dict[tuple[str | None, ...], Acc] = {}
    total = Acc()
    warnings: list[str] = []
    alignment: dict[str, Any] | None = None
    sales_range = store.get_order_lines_date_range(spec.workspace_id, spec.profile_id)
    ads_periods = store.list_ads_report_periods(spec.workspace_id, spec.profile_id)

    def key_of(row: dict[str, Any]) -> tuple[str | None, ...]:
        return tuple(d.key(row) for d in chosen_dims)

    sales_used = ads_used = 0
    ads_excluded: list[dict[str, Any]] = []
    if spec.dataset in ("vendas", "vendas_x_ads"):
        lines = _sales_lines(store, spec)
        sales_used = len(lines)
        for row in lines:
            k = key_of(row)
            _sales_row(groups.setdefault(k, Acc()), row)
            _sales_row(total, row)
    if spec.dataset in ("ads", "vendas_x_ads"):
        facts, excluded = _ads_facts(store, spec)
        ads_used = len(facts)
        for row in facts:
            k = tuple(d.key(row) if spec.dataset == "ads" else row.get("ad_id") for d in chosen_dims)
            _ads_row(groups.setdefault(k, Acc()), row)
            _ads_row(total, row)
        ads_excluded = excluded
        if excluded:
            spans = ", ".join(f"{_br(e['from'])} a {_br(e['to'])}" for e in excluded)
            warnings.append(
                f"Relatórios de Ads de {spans} não entram: o período deles não cabe inteiro no recorte "
                "escolhido e o gasto não é repartido por dia."
            )
        if spec.dataset == "vendas_x_ads":
            ads_span = (min((f["period_start"] for f in facts), default=None), max((f["period_end"] for f in facts), default=None))
            alignment = {"ads_from": ads_span[0], "ads_to": ads_span[1],
                         "sales_from": spec.period.iso_from if spec.period and spec.period.iso_from else (sales_range or {}).get("from"),
                         "sales_to": spec.period.iso_to if spec.period and spec.period.iso_to else (sales_range or {}).get("to")}
            # Mesmo período no papel não basta: as vendas precisam cobrir todos os dias dos Ads (e passar na
            # conferência com o relatório de desempenho do Mercado Livre). Sem isso, gasto do mês ÷ vendas de
            # poucos dias vira um TACOS absurdo.
            evidence = sales_completeness.evidence(store, spec.workspace_id, spec.profile_id)
            alignment["sales_complete"] = bool(ads_span[0]) and evidence.covers(ads_span[0], ads_span[1])
            alignment["aligned"] = (bool(ads_span[0]) and ads_span == (alignment["sales_from"], alignment["sales_to"])
                                    and alignment["sales_complete"])
            if not facts:
                warnings.append("Nenhum relatório de Ads cabe no período escolhido: as métricas de Ads ficam indisponíveis.")
            elif not alignment["sales_complete"]:
                reasons = evidence.period(date.fromisoformat(ads_span[0][:10]), date.fromisoformat(ads_span[1][:10]))["reasons"]
                warnings.append(
                    f"As vendas importadas não cobrem todo o período dos Ads ({_br(ads_span[0])} a {_br(ads_span[1])}). "
                    + " ".join(reasons)
                    + " TACOS, receita de Ads % do faturamento e resultado após Ads ficam indisponíveis."
                )
            elif not alignment["aligned"]:
                warnings.append(
                    f"Ads cobrem {_br(ads_span[0])} a {_br(ads_span[1])} e as vendas "
                    f"{_br(alignment['sales_from'])} a {_br(alignment['sales_to'])}. "
                    "TACOS e resultado após Ads só são comparáveis com o mesmo período: ajuste o período para o dos Ads."
                )
    if spec.dataset == "vendas_x_ads" and ads_used:
        # Com relatório de Ads cobrindo o período, anúncio que não aparece nele não teve gasto
        # (o relatório só traz anúncios com atividade): zero declarado, não lacuna. O mesmo vale
        # para o lado de vendas: anúncio com gasto e sem nenhuma venda no período vendeu zero.
        for acc in groups.values():
            if acc.ads_lines == 0:
                for name in ADS_SUM_FIELDS:
                    acc.sums.setdefault(name, ZERO)
            if acc.lines == 0 and sales_used:
                for name in SALES_SUM_FIELDS:
                    acc.sums.setdefault(name, ZERO)
    if spec.dataset == "vendas_x_ads":
        no_listing = groups.get((None,))
        if no_listing is not None and no_listing.lines:
            warnings.append(f"{no_listing.lines} itens de venda sem número de anúncio ficam numa linha à parte.")

    rows: list[dict[str, Any]] = []
    # Métricas que dividem gasto de Ads por vendas (ou somam os dois) só valem com os dois lados no mesmo período.
    mixed_blocked = spec.dataset == "vendas_x_ads" and ads_used > 0 and not (alignment or {}).get("aligned")
    blocked = {m.id for m in metrics if mixed_blocked and m.id in MIXED_METRICS}

    def value_of(acc: Acc, m: Metric) -> Decimal | None:
        return None if m.id in blocked else _value(acc, m)

    def coverage_of(acc: Acc, m: Metric) -> dict[str, Any]:
        if m.id in blocked:
            return {"status": "unavailable", "reason": "periodos_diferentes"}
        return _coverage(acc, m)

    for k, acc in groups.items():
        values = {m.id: value_of(acc, m) for m in metrics}
        label = acc.label if any(d.id == "anuncio" for d in chosen_dims) else None
        rows.append({
            "keys": {
                d.id: (STATUS_LABELS.get(v, v) if d.id == "status" and v is not None else v)
                for d, v in zip(chosen_dims, k, strict=True)
            },
            "label": label,
            "values": values,
            "coverage": {m.id: coverage_of(acc, m) for m in metrics},
        })

    sort_key = spec.sort or (chosen_dims[0].id if chosen_dims and chosen_dims[0].time else spec.metrics[0])
    descending = spec.sort_dir == "desc"
    if sort_key in spec.metrics:
        present = [r for r in rows if r["values"][sort_key] is not None]
        missing = [r for r in rows if r["values"][sort_key] is None]
        present.sort(key=lambda r: tuple(str(v or "") for v in r["keys"].values()))
        present.sort(key=lambda r: r["values"][sort_key], reverse=descending)
        rows = present + missing
    else:
        rows.sort(key=lambda r: tuple(str(v or "") for v in r["keys"].values()))
        rows.sort(key=lambda r: str(r["keys"].get(sort_key) or ""), reverse=descending)

    total_groups = len(rows)
    if paginate:
        start = (spec.page - 1) * spec.page_size
        page_rows = rows[start:start + spec.page_size]
    else:
        page_rows = rows[:MAX_EXPORT_ROWS]
        if total_groups > MAX_EXPORT_ROWS:
            warnings.append(f"Exportação limitada a {MAX_EXPORT_ROWS:,} linhas.".replace(",", "."))
    units = {m.id: m.unit for m in metrics}
    for r in page_rows:
        r["values"] = {mid: _fmt(v, units[mid]) for mid, v in r["values"].items()}
    totals = {m.id: _fmt(value_of(total, m), m.unit) for m in metrics}

    return {
        "dataset": spec.dataset,
        "dimensions": [{"id": d.id, "label": d.label} for d in chosen_dims],
        "metrics": [{"id": m.id, "label": m.label, "unit": m.unit, "help": m.help or None} for m in metrics],
        "rows": page_rows,
        "totals": totals,
        "totals_coverage": {m.id: coverage_of(total, m) for m in metrics},
        "page": spec.page if paginate else 1,
        "page_size": spec.page_size if paginate else len(page_rows),
        "total": total_groups,
        "filtered_total": total_groups,
        "has_more": paginate and spec.page * spec.page_size < total_groups,
        "sort": {"by": sort_key, "dir": spec.sort_dir},
        "filters": {k: v for k, v in spec.filters.items() if v not in (None, "", [])},
        "period": spec.period.as_dict() if spec.period else {"from": None, "to": None},
        "data_range": {
            "vendas": sales_range,
            "ads": [{"from": p["period_start"], "to": p["period_end"]} for p in ads_periods],
        },
        "lines_used": {"vendas": sales_used, "ads": ads_used},
        "alignment": alignment,
        "ads_excluded_periods": ads_excluded,
        "currency": "BRL",
        "warnings": warnings,
        "calculated_at": datetime.now(UTC).isoformat(),
        "lineage": {
            "sales": "silver_facts order_items (versão mais recente de cada item)",
            "ads": "ads_metrics_daily grão anúncio, períodos inteiros dentro do recorte",
        },
    }


def spec_from_request(payload: dict[str, Any]) -> QuerySpec:
    period: Period | None
    if payload.get("date_from") or payload.get("date_to"):
        period = Period(payload.get("date_from"), payload.get("date_to"))
    else:
        period = current_period()
    return QuerySpec(
        dataset=payload["dataset"], dimensions=list(payload.get("dimensions") or []),
        metrics=list(payload.get("metrics") or []), filters=dict(payload.get("filters") or {}), period=period,
        sort=payload.get("sort"), sort_dir=payload.get("sort_dir") or "desc", page=int(payload.get("page") or 1),
        page_size=int(payload.get("page_size") or 50), workspace_id=payload.get("workspace_id") or "ws_principal",
        profile_id=payload.get("profile_id") or "loja_oficial",
    )


def _safe(value: Any) -> Any:
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


def to_csv(result: dict[str, Any]) -> bytes:
    """CSV pt-BR (; e vírgula decimal) com manifesto no topo e proteção contra fórmula."""
    out = io.StringIO(newline="")
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    period = result["period"]
    writer.writerow([f"# Consulta: {result['dataset']}"])
    writer.writerow([f"# Período: {period.get('from') or 'início'} a {period.get('to') or 'fim'}"])
    writer.writerow([f"# Filtros: {result['filters'] or 'nenhum'}"])
    writer.writerow([f"# Calculado em: {result['calculated_at']} | moeda {result['currency']}"])
    for warning in result["warnings"]:
        writer.writerow([_safe(f"# Aviso: {warning}")])
    headers = [d["label"] for d in result["dimensions"]]
    if any(r.get("label") for r in result["rows"]):
        headers.append("Título (rótulo)")
    headers += [m["label"] for m in result["metrics"]]
    writer.writerow(headers)
    with_label = "Título (rótulo)" in headers

    def num(value: str | None) -> str:
        return "" if value is None else value.replace(".", ",")

    for r in result["rows"]:
        line = [_safe(v if v is not None else "") for v in r["keys"].values()]
        if with_label:
            line.append(_safe(r.get("label") or ""))
        line += [num(r["values"][m["id"]]) for m in result["metrics"]]
        writer.writerow(line)
    total_line = ["Total"] + [""] * (len(result["dimensions"]) - 1 + (1 if with_label else 0))
    if not result["dimensions"]:
        total_line = ["Total"] if with_label else []
    writer.writerow(total_line + [num(result["totals"][m["id"]]) for m in result["metrics"]])
    return ("﻿" + out.getvalue()).encode("utf-8")
