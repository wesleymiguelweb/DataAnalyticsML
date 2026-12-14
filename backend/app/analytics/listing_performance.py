"""Desempenho por anúncio (visitas × vendas) a partir do relatório "Métricas de desempenho dos seus anúncios".

Responde, para um período, onde o tráfego vira venda e onde não vira — sem custo, tarifa nem Ads, que este relatório
não traz. Por isso nada aqui fala de margem ou lucro: é diagnóstico de funil por anúncio.

Regras (AGENTS.md §6 e §8):
- Dinheiro e contagens em ``Decimal``; saem como texto. Ausente é ``None``, nunca zero.
- Razão calculada sobre somas (conversão = Σ vendas ÷ Σ visitas), nunca média de percentuais.
- Tabela paginada e ordenada no servidor, com desempate estável por linha de origem.
- Um período por vez: retratos de períodos diferentes nunca são somados.

Segmentos (exclusivos, definidos pelo que o anúncio fez no período):
- ``vendem``: ao menos 1 venda.
- ``trafego_sem_venda``: recebeu visitas suficientes para a conversão fazer sentido e não vendeu — problema de
  conversão (preço, foto, título, ficha técnica, estoque, frete).
- ``pouco_trafego``: não vendeu e quase ninguém viu — problema de exposição.
- ``sem_visita``: zero visitas.
- ``sem_dados``: visitas ou vendas ausentes no arquivo.
Filtros sobrepostos (não exclusivos): ``converte_acima_media`` e ``experiencia_ruim``.
"""

from __future__ import annotations

import re
import unicodedata
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from backend.app.analytics import listing_costs, listing_economics
from backend.app.api.pagination import PageParams, page_envelope
from backend.app.core.local_db import LocalStore

DEFAULT_MIN_VISITS = 30
SEGMENTS = {
    "vendem": "Vendem",
    "trafego_sem_venda": "Visitas sem venda",
    "pouco_trafego": "Pouco tráfego",
    "sem_visita": "Sem visita",
    "sem_dados": "Sem dados",
}
OVERLAYS = {
    "converte_acima_media": "Convertem acima da média",
    "experiencia_ruim": "Experiência de compra ruim",
}
FILTERS = (*SEGMENTS, *OVERLAYS)
SORTS = ("gross", "visits", "sales", "units", "conversion", "title", "listing_id", "result")
PERIOD_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$")
NOTES = (
    ("Vendas brutas deste relatório podem vir arredondadas em reais inteiros (exportações até nov/2026): servem para "
    "comparar anúncios, não para fechar faturamento."),
    ("Visitas são únicas por anúncio: a soma dos anúncios passa das visitas únicas da conta, então só compare "
    "anúncios entre si."),
    ("Este relatório não traz tarifa, frete nem Ads. O resultado de cada anúncio vem do relatório de Vendas (tarifa, "
    "frete, cancelamentos, bônus e o que cai na conta) e do relatório de anúncios patrocinados (gasto com Ads): vendas "
    "brutas com e sem Ads, sobra antes e após o Ads. O custo do produto é opcional e só acrescenta a contribuição."),
    ("O gasto com Ads só entra quando o relatório de Ads cobre ao menos 95% dos dias do período; senão fica em branco, "
    "nunca zero. Imposto e embalagem entram só se declarados em Configurações. Venda de pacote com vários produtos é "
    "repartida pelo preço: estimativa."),
    ("Custo, tarifa e taxa vêm da planilha de custos ou de vendas; onde elas não trazem o dado, o campo aceita digitação "
    "(vale a partir do início do período, fica no histórico e só se corrige). O custo é por SKU e vale para todos os "
    "anúncios com o mesmo SKU. Sem o relatório de Vendas, a sobra estimada usa o relatório de desempenho "
    "(vendas brutas − custo − tarifa − taxas) e serve só para comparar anúncios."),
)


def _norm(value: Any) -> str:
    return unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()


def _d(row: dict[str, Any], name: str) -> Decimal | None:
    value = row.get(name)
    return None if value is None else Decimal(value)


def _text(value: Decimal | None) -> str | None:
    return None if value is None else str(value)


def _pct(numerator: Decimal, denominator: Decimal) -> Decimal | None:
    return None if denominator == 0 else (numerator * 100 / denominator).quantize(Decimal("0.01"))


def segment_of(row: dict[str, Any], min_visits: int) -> str:
    sales, visits = _d(row, "sales_count"), _d(row, "visits_unique")
    if sales is None:
        return "sem_dados"
    if sales > 0:
        return "vendem"
    if visits is None:
        return "sem_dados"
    if visits == 0:
        return "sem_visita"
    return "trafego_sem_venda" if visits >= min_visits else "pouco_trafego"


def _sum(rows: list[dict[str, Any]], name: str) -> Decimal:
    return sum((Decimal(r[name]) for r in rows if r.get(name) is not None), Decimal(0))


def _kpis(rows: list[dict[str, Any]], min_visits: int) -> dict[str, Any]:
    comparable = [r for r in rows if r.get("visits_unique") is not None and r.get("sales_count") is not None]
    visits = _sum(comparable, "visits_unique")
    idle_visits = _sum([r for r in comparable if Decimal(r["sales_count"]) == 0], "visits_unique")
    gross_rows = [r for r in rows if r.get("gross") is not None]
    return {
        "rows": len(rows),
        "listings": len({r["listing_id"] for r in rows}),
        "listings_active": len({r["listing_id"] for r in rows if r.get("active")}),
        "listings_with_visits": len({r["listing_id"] for r in comparable if Decimal(r["visits_unique"]) > 0}),
        "listings_with_sales": len({r["listing_id"] for r in comparable if Decimal(r["sales_count"]) > 0}),
        "visits_unique": str(_sum(rows, "visits_unique")),
        "sales_count": str(_sum(rows, "sales_count")),
        "units": str(_sum(rows, "units")),
        "gross": _text(_sum(gross_rows, "gross")) if gross_rows else None,
        "conversion_pct": _text(_pct(_sum(comparable, "sales_count"), visits)),
        "visits_without_sales_pct": _text(_pct(idle_visits, visits)),
        "min_visits": min_visits,
    }


def _concentration(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Pareto por anúncio (variações somadas) sobre vendas brutas arredondadas."""
    gross: dict[str, Decimal] = {}
    for row in rows:
        if row.get("gross") is not None:
            gross[row["listing_id"]] = gross.get(row["listing_id"], Decimal(0)) + Decimal(row["gross"])
    ranked = sorted((v for v in gross.values() if v > 0), reverse=True)
    total = sum(ranked, Decimal(0))
    if total == 0:
        return None
    running, count80 = Decimal(0), 0
    for value in ranked:
        running += value
        count80 += 1
        if running * 100 >= total * 80:
            break
    top = sum(ranked[:10], Decimal(0))
    return {
        "listings_with_gross": len(ranked),
        "listings_for_80_pct": count80,
        "top_10_share_pct": _text(_pct(top, total)),
    }


def _quality(rows: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    out: dict[str, dict[str, int]] = {"quality": {}, "experience": {}}
    for row in rows:
        for field, key in (("quality", "quality"), ("experience", "experience")):
            label = row.get(field) or "Sem informação"
            out[key][label] = out[key].get(label, 0) + 1
    return out


def _item(row: dict[str, Any], min_visits: int) -> dict[str, Any]:
    sales, visits = _d(row, "sales_count"), _d(row, "visits_unique")
    conversion = None if sales is None or visits is None else _pct(sales, visits)
    return {
        "listing_id": row["listing_id"], "listing_key": row.get("listing_key"), "title": row.get("title"),
        "variation": row.get("variation"), "sku": row.get("sku"), "status": row.get("status"), "active": row.get("active"),
        "visits_unique": row.get("visits_unique"), "sales_count": row.get("sales_count"), "units": row.get("units"),
        "buyers": row.get("buyers"), "gross": row.get("gross"),
        "conversion_pct": _text(conversion),
        "conversion_reliable": visits is not None and visits >= min_visits,
        "share_pct": row.get("share_pct"), "quality": row.get("quality"), "experience": row.get("experience"),
        "reviews_total": row.get("reviews_total"), "reviews_bad": row.get("reviews_bad"),
        "segment": segment_of(row, min_visits), "above_average": False, "source_row": row.get("source_row"),
    }


def _sort_value(item: dict[str, Any], key: str) -> Any:
    if key == "title":
        return _norm(item["title"]) if item["title"] else None
    if key == "listing_id":
        return int(item["listing_key"]) if str(item.get("listing_key") or "").isdigit() else None
    if key == "result":
        # Com vendas no relatório de Vendas: sobra após Ads (ou antes, sem Ads), sempre antes do custo do produto.
        # Sem elas: a estimativa pelo relatório de desempenho, que só existe com custo, tarifa e taxas.
        if item.get("economics") is not None:
            return listing_economics.sort_value(item["economics"])
        return None if item.get("estimated_result") is None else Decimal(item["estimated_result"])
    name = {"gross": "gross", "visits": "visits_unique", "sales": "sales_count", "units": "units",
            "conversion": "conversion_pct"}[key]
    return None if item[name] is None else Decimal(item[name])

SOLD_ONLY_NOTE = (
    "Esta exportação só traz anúncios que venderam no período: a conversão geral fica acima da real da conta e "
    "\"Visitas sem venda\" aparece vazio por falta de dado, não por ausência do problema. Para o funil completo, "
    "exporte o período com todos os anúncios."
)


def resolve_period(periods: list[dict[str, Any]], requested: str | None) -> dict[str, Any] | None:
    if not periods:
        return None
    if requested:
        start, _, end = requested.partition("_")
        return next((p for p in periods if p["period_start"] == start and p["period_end"] == end), None)
    # Mais recente; no empate de fim, o período mais longo (início mais cedo). max() devolve o primeiro empatado.
    return max(sorted(periods, key=lambda p: p["period_start"]), key=lambda p: p["period_end"])


def listing_performance(
    store: LocalStore, workspace_id: str, profile_id: str, *, params: PageParams, period: str | None = None,
    segment: str | None = None, status: str | None = None, q: str | None = None, sort: str = "gross",
    direction: str = "desc", min_visits: int = DEFAULT_MIN_VISITS, mask_costs: bool = False,
) -> dict[str, Any]:
    periods = store.list_listing_performance_periods(workspace_id, profile_id)
    base: dict[str, Any] = {"available": False, "periods": periods, "notes": list(NOTES),
                            "calculated_at": datetime.now(UTC).isoformat()}
    if not periods:
        return {**base, "reason": "Nenhum relatório de desempenho dos anúncios publicado. Exporte em Métricas › "
                                  "Desempenho das publicações e publique em Custos e dados › Importar planilhas."}
    chosen = resolve_period(periods, period)
    if chosen is None:
        return {**base, "reason": "Período não encontrado entre os relatórios publicados."}
    rows = store.list_listing_performance(workspace_id, profile_id, chosen["period_start"], chosen["period_end"])
    sold_only = bool(rows) and all(r.get("sold_only_export") for r in rows)
    if sold_only:
        base["notes"].insert(0, SOLD_ONLY_NOTE)
    kpis = _kpis(rows, min_visits)
    items = [_item(r, min_visits) for r in rows]
    company = store.load_company_profile()
    costs_ctx = listing_costs.build_context(
        store, workspace_id, profile_id, chosen["period_start"], chosen["period_end"], rows,
        tax_rate=getattr(company, "effective_tax_rate_percent", None), packaging=getattr(company, "packaging_cost", None))
    listing_costs.enrich(items, costs_ctx)  # custo, tarifa, taxa e a cascata de resultado de cada anúncio
    scoped = items
    if status in ("ativa", "inativa"):
        scoped = [i for i in scoped if i["active"] is (status == "ativa")]
    needle = _norm(q).strip()
    if needle:
        scoped = [i for i in scoped if needle in _norm(" ".join(
            str(i[k] or "") for k in ("title", "sku", "listing_id", "variation")))]
    pooled = _d(kpis, "conversion_pct")
    counts = {key: 0 for key in FILTERS}
    for item in scoped:
        counts[item["segment"]] += 1
        if (item["segment"] == "vendem" and Decimal(item["sales_count"]) >= 2 and item["conversion_reliable"]
                and pooled is not None and Decimal(item["conversion_pct"]) > pooled):
            item["above_average"] = True  # amostra mínima: 2 vendas e visitas suficientes, senão é ruído
            counts["converte_acima_media"] += 1
        if item["experience"] == "Ruim":
            counts["experiencia_ruim"] += 1
    if segment in SEGMENTS:
        listed = [i for i in scoped if i["segment"] == segment]
    elif segment == "converte_acima_media":
        listed = [i for i in scoped if i.get("above_average")]
    elif segment == "experiencia_ruim":
        listed = [i for i in scoped if i["experience"] == "Ruim"]
    else:
        listed = scoped
    key = sort if sort in SORTS else "gross"
    if mask_costs and key == "result":
        key = "gross"  # com os custos ocultos, a ordem pela sobra revelaria a margem relativa dos anúncios
    reverse = direction != "asc"
    present = [i for i in listed if _sort_value(i, key) is not None]
    absent = [i for i in listed if _sort_value(i, key) is None]  # ausente fica por último nos dois sentidos
    present.sort(key=lambda i: i["source_row"] or 0)
    present.sort(key=lambda i: _sort_value(i, key), reverse=reverse)
    ordered = present + sorted(absent, key=lambda i: i["source_row"] or 0)
    page = ordered[params.offset: params.offset + params.limit]
    economics = listing_economics.summarize(items, costs_ctx)
    if mask_costs:
        for item in page:
            listing_costs.mask_item(item)
        listing_costs.mask_summary(economics)
    envelope = page_envelope(page, params, total=len(items), filtered_total=len(ordered),
                             sort=f"{key}:{'desc' if reverse else 'asc'}", tie_breaker="source_row")
    return {
        **base, **envelope, "available": True, "costs_masked": mask_costs, "economics": economics,
        "period": {"from": chosen["period_start"], "to": chosen["period_end"]},
        "data_as_of": chosen["period_end"], "currency_code": "BRL",
        "kpis": kpis, "segments": counts, "sold_only": sold_only,
        "segment_labels": {**SEGMENTS, **OVERLAYS},
        "concentration": _concentration(rows), "quality": _quality(rows),
        "filters": {"segment": segment if segment in FILTERS else None,
                    "status": status if status in ("ativa", "inativa") else None, "q": needle or None},
    }
