"""Visualizações analíticas derivadas do motor de análise.

Cada visual é calculado no servidor a partir dos mesmos fatos, filtros e
catálogo usados pelos KPIs. O React apenas apresenta o `data` recebido; não
calcula ACOS, margem, participação nem acumulado.

Regras preservadas:

- dinheiro e percentuais usam `Decimal` e são serializados como string;
- nulo não vira zero: visual sem base retorna `unavailable` com motivo;
- nenhuma etapa de waterfall é inventada: a ponte reconcilia ou é recusada;
- razões usam somas compatíveis, nunca média de percentuais;
- toda visualização declara quando usar, como ler e o que fazer com ela.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from backend.app.domain.analysis import OperationalAnalysis

ZERO = Decimal("0")
MONEY_QUANT = Decimal("0.01")
PERCENT_QUANT = Decimal("0.01")
CHART_GUIDE_VERSION = "1.0.0"
MAX_RANKING = 12
MAX_PARETO = 40
MAX_SCATTER = 200

METRIC_UNITS: dict[str, str] = {
    "net_sales": "currency",
    "units_sold": "count",
    "ads_spend": "currency",
    "ads_attributed_revenue": "currency",
    "attributed_ads_revenue": "currency",
    "contribution_before_ads": "currency",
    "contribution_after_ads": "currency",
    "contribution_margin_after_ads": "percent",
    "acos": "percent",
    "tacos": "percent",
    "roas": "multiple",
    "ads_revenue_share_percent": "percent",
    "inventory_coverage_days": "days",
}

METRIC_LABELS: dict[str, str] = {
    "net_sales": "receita líquida",
    "units_sold": "unidades vendidas",
    "ads_spend": "gasto em Ads",
    "attributed_ads_revenue": "receita atribuída a Ads",
    "contribution_before_ads": "contribuição antes de Ads",
    "contribution_after_ads": "contribuição após Ads",
    "contribution_margin_after_ads": "margem após Ads",
    "acos": "ACOS",
    "tacos": "TACOS",
    "roas": "ROAS",
    "ads_revenue_share_percent": "participação de Ads na receita",
}

# Guia de storytelling: quando usar, exemplo e o erro comum a evitar.
CHART_GUIDE: dict[str, dict[str, str]] = {
    "bar": {
        "when_to_use": "Comparar quantidades entre poucas categorias.",
        "example": "Contribuição por SKU em um mês.",
        "avoid": "Usar quando os rótulos são longos ou as categorias passam de ~12.",
    },
    "hbar": {
        "when_to_use": "Ranquear categorias com nomes longos.",
        "example": "Anúncios por contribuição ou ACOS.",
        "avoid": "Ocultar valores negativos; eles precisam de cor e leitura próprias.",
    },
    "waterfall": {
        "when_to_use": "Decompor um total em etapas que somam o resultado.",
        "example": "Receita líquida → custos → Ads → contribuição.",
        "avoid": "Etapas que não reconciliam com o total ou saltos sem rótulo.",
    },
    "pareto": {
        "when_to_use": "Mostrar concentração: poucos itens explicam a maior parte.",
        "example": "20% dos anúncios que geram 80% da receita.",
        "avoid": "Chamar concentração de causa ou mérito.",
    },
    "histogram": {
        "when_to_use": "Mostrar a distribuição, a forma e os extremos.",
        "example": "Margem por SKU: quantos estão abaixo de zero.",
        "avoid": "Bins diferentes entre telas que deveriam ser comparáveis.",
    },
    "scatter": {
        "when_to_use": "Relacionar duas variáveis do mesmo grão.",
        "example": "Gasto por anúncio x receita atribuída.",
        "avoid": "Afirmar causalidade ou misturar grãos, moedas e janelas.",
    },
    "funnel": {
        "when_to_use": "Etapas sequenciais do mesmo processo.",
        "example": "Impressões → cliques → unidades atribuídas.",
        "avoid": "Misturar contagem e receita na mesma escala.",
    },
    "line": {
        "when_to_use": "Mostrar tendência ao longo do tempo.",
        "example": "Contribuição mês a mês.",
        "avoid": "Série com um único período ou meses incompletos sem aviso.",
    },
    "area": {
        "when_to_use": "Tendência com ênfase no volume acumulado.",
        "example": "Receita e gasto ao longo dos meses.",
        "avoid": "Empilhar métricas que não são aditivas.",
    },
}

SELLER_TEMPLATES = {
    "seller_economics_overview",
    "sku_profitability_review",
    "sku_margin_turnover_exploration",
    "profit_change_diagnosis",
}
ADS_TEMPLATES = {
    "ads_efficiency_review",
    "ads_efficiency_patterns",
    "advertising_profit_leak",
}

# Perguntas de rotina → template/grão. Cada clique responde uma pergunta sem
# exigir que o usuário monte a consulta.
ROUTINE_QUESTIONS: list[dict[str, str]] = [
    {
        "question_id": "q_result",
        "label": "O que vendeu, recebeu e contribuiu?",
        "hint": "Resumo econômico do perfil no período.",
        "template_id": "seller_economics_overview",
        "grain": "account",
    },
    {
        "question_id": "q_skus",
        "label": "Quais SKUs deixam contribuição?",
        "hint": "Ranking e distribuição de margem por SKU.",
        "template_id": "sku_profitability_review",
        "grain": "sku",
    },
    {
        "question_id": "q_ads_loss",
        "label": "Quais anúncios consomem contribuição?",
        "hint": "Gasto, ACOS e contribuição por anúncio.",
        "template_id": "advertising_profit_leak",
        "grain": "ad",
    },
    {
        "question_id": "q_ads_efficiency",
        "label": "Como está a eficiência do Ads?",
        "hint": "Funil, ROAS e distribuição de ACOS.",
        "template_id": "ads_efficiency_review",
        "grain": "campaign",
    },
    {
        "question_id": "q_change",
        "label": "O que mudou no resultado?",
        "hint": "Decomposição observacional da diferença.",
        "template_id": "profit_change_diagnosis",
        "grain": "sku",
    },
]


def _dec(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP))


def _int(value: int | Decimal | None) -> int:
    return int(value or 0)


def _ratio_percent(numerator: Decimal, denominator: Decimal) -> Decimal | None:
    if denominator == ZERO:
        return None
    return (numerator / denominator) * Decimal("100")


def _sum(items: Iterable[OperationalAnalysis], field: str) -> Decimal:
    return sum((getattr(item, field) for item in items), ZERO)


def _visual(
    *,
    visual_id: str,
    kind: str,
    title: str,
    unit: str,
    reading: str,
    action: str | None,
    data: list[dict[str, Any]],
    series: list[dict[str, str]] | None = None,
    headline: str | None = None,
    summary: dict[str, Any] | None = None,
    status: str = "ok",
    reason: str | None = None,
) -> dict[str, Any]:
    return {
        "visual_id": visual_id,
        "kind": kind,
        "title": title,
        "headline": headline,
        "reading": reading,
        "action": action,
        "guide": CHART_GUIDE[kind],
        "status": status,
        "reason": reason,
        "unit": unit,
        "x_field": "label",
        "series": series or [],
        "data": data,
        "summary": summary or {},
    }


def _unavailable(
    *,
    visual_id: str,
    kind: str,
    title: str,
    reason: str,
    reading: str,
    unit: str = "currency",
) -> dict[str, Any]:
    return _visual(
        visual_id=visual_id,
        kind=kind,
        title=title,
        unit=unit,
        reading=reading,
        action=None,
        data=[],
        status="unavailable",
        reason=reason,
    )


def _primary_metric(template_id: str, rows: list[dict[str, Any]]) -> str | None:
    preferred = (
        "contribution_after_ads"
        if template_id in SELLER_TEMPLATES
        else "acos"
        if template_id in ADS_TEMPLATES
        else "contribution_after_ads"
    )
    if rows and preferred in rows[0]:
        return preferred
    for candidate in (
        "contribution_after_ads",
        "net_sales",
        "ads_spend",
        "attributed_ads_revenue",
    ):
        if rows and candidate in rows[0]:
            return candidate
    return None


def _ranking(
    rows: list[dict[str, Any]],
    metric: str,
    *,
    limit: int = MAX_RANKING,
    visual_id: str = "ranking",
) -> dict[str, Any]:
    pairs: list[tuple[str, Decimal]] = []
    for row in rows:
        value = _dec(row.get(metric))
        if value is None:
            continue
        pairs.append((str(row.get("entity_id") or "sem identificação"), value))
    if not pairs:
        return _unavailable(
            visual_id="ranking",
            kind="hbar",
            title=f"Ranking por {METRIC_LABELS.get(metric, metric)}",
            reason="Nenhuma entidade tem valor para esta métrica no recorte.",
            reading="O ranking só existe quando a métrica está disponível em pelo menos uma entidade.",
        )

    pairs.sort(key=lambda item: item[1], reverse=True)
    top = pairs[:limit]
    data = [
        {
            "label": label,
            "value": _money(value)
            if METRIC_UNITS.get(metric) == "currency"
            else _percent(value)
            if METRIC_UNITS.get(metric) == "percent"
            else str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP)),
        }
        for label, value in top
    ]
    best_label, best_value = pairs[0]
    worst_label, worst_value = pairs[-1]
    negative = sum(1 for _, value in pairs if value < ZERO)
    unit = METRIC_UNITS.get(metric, "ratio")
    label = METRIC_LABELS.get(metric, metric)
    headline = (
        f"Maior {label}: {best_label}."
        if best_value >= ZERO
        else f"Todas as entidades estão negativas; a menos ruim é {best_label}."
    )
    action = (
        f"{negative} entidade(s) com {label} negativa. Revisar preço, custo e Ads dessas antes de ampliar volume."
        if negative
        else "Nenhuma entidade negativa no recorte; acompanhar a concentração antes de escalar."
    )
    return _visual(
        visual_id="ranking",
        kind="hbar",
        title=f"Ranking por {label}",
        unit=unit,
        reading="Ordena as entidades pela métrica; não mostra o que causou o resultado.",
        action=action,
        data=data,
        series=[{"key": "value", "label": label}],
        headline=headline,
        summary={
            "entities": len(pairs),
            "shown": len(data),
            "negative_entities": negative,
            "best": {"entity_id": best_label, "value": _serialize(best_value, unit)},
            "worst": {"entity_id": worst_label, "value": _serialize(worst_value, unit)},
        },
    )


def build_ranking_visual(
    rows: list[dict[str, Any]],
    metric: str,
    *,
    limit: int = MAX_RANKING,
) -> dict[str, Any]:
    """Ranking reutilizável por endpoints de análise self-service."""
    return _ranking(rows, metric, limit=limit)


def _serialize(value: Decimal, unit: str) -> str:
    if unit == "currency":
        return _money(value) or "0.00"
    if unit == "percent":
        return _percent(value) or "0.00"
    if unit in {"count", "days"}:
        return str(int(value))
    if unit == "multiple":
        return str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP))
    return str(value.quantize(PERCENT_QUANT, rounding=ROUND_HALF_UP))


def _pareto(rows: list[dict[str, Any]], template_id: str) -> dict[str, Any]:
    metric = "attributed_ads_revenue" if template_id in ADS_TEMPLATES else "net_sales"
    if rows and metric not in rows[0]:
        metric = "net_sales" if "net_sales" in rows[0] else metric
    pairs = [
        (str(row.get("entity_id") or "sem identificação"), value)
        for row in rows
        if (value := _dec(row.get(metric))) is not None and value > ZERO
    ]
    if not pairs:
        return _unavailable(
            visual_id="pareto",
            kind="pareto",
            title="Concentração do resultado",
            reason=f"Sem {METRIC_LABELS.get(metric, metric)} positiva no recorte.",
            reading="Concentração exige valores positivos; zero ou negativo não entra no acumulado.",
        )

    pairs.sort(key=lambda item: item[1], reverse=True)
    total = sum((value for _, value in pairs), ZERO)
    cumulative = ZERO
    full_rows: list[dict[str, Any]] = []
    entities_for_80: int | None = None
    for index, (label, value) in enumerate(pairs, start=1):
        cumulative += value
        cumulative_percent = _ratio_percent(cumulative, total) or ZERO
        if entities_for_80 is None and cumulative >= total * Decimal("0.8"):
            entities_for_80 = index
        full_rows.append(
            {
                "label": label,
                "value": _money(value),
                "cumulative_percent": _percent(cumulative_percent),
            }
        )

    if len(full_rows) > MAX_PARETO:
        head = full_rows[: MAX_PARETO - 1]
        remainder = sum((_dec(row["value"]) or ZERO for row in full_rows[MAX_PARETO - 1 :]), ZERO)
        head.append(
            {
                "label": f"Demais ({len(full_rows) - (MAX_PARETO - 1)})",
                "value": _money(remainder),
                "cumulative_percent": "100.00",
            }
        )
        data = head
    else:
        data = full_rows

    count_for_80 = entities_for_80 or len(pairs)
    share_for_80 = _percent(
        Decimal(count_for_80) / Decimal(len(pairs)) * Decimal("100")
    )
    label = METRIC_LABELS.get(metric, metric)
    return _visual(
        visual_id="pareto",
        kind="pareto",
        title=f"Concentração de {label}",
        unit="currency",
        reading="A barra é o valor por entidade; a linha é o acumulado. Concentração é dependência, não mérito.",
        action=(
            "Poucas entidades sustentam a maior parte do resultado: proteger estoque, criativo e preço delas "
            "e reduzir a dependência antes de cortar verba."
        ),
        data=data,
        series=[
            {"key": "value", "label": label},
            {"key": "cumulative_percent", "label": "Acumulado (%)"},
        ],
        headline=(
            f"{count_for_80} de {len(pairs)} entidades ({share_for_80}%) respondem por 80% de {label}."
        ),
        summary={
            "entities": len(pairs),
            "entities_for_80_percent": count_for_80,
            "share_for_80_percent": share_for_80,
            "total": _money(total),
        },
    )


MARGIN_BINS: list[tuple[Decimal | None, str]] = [
    (Decimal("-10"), "abaixo de -10%"),
    (Decimal("0"), "-10% a 0%"),
    (Decimal("10"), "0% a 10%"),
    (Decimal("20"), "10% a 20%"),
    (Decimal("30"), "20% a 30%"),
    (None, "30% ou mais"),
]

ACOS_BINS: list[tuple[Decimal | None, str]] = [
    (Decimal("0"), "abaixo de 0%"),
    (Decimal("5"), "0% a 5%"),
    (Decimal("10"), "5% a 10%"),
    (Decimal("15"), "10% a 15%"),
    (Decimal("20"), "15% a 20%"),
    (Decimal("30"), "20% a 30%"),
    (Decimal("50"), "30% a 50%"),
    (None, "50% ou mais"),
]


def _binize(values: list[Decimal], bins: list[tuple[Decimal | None, str]]) -> list[dict[str, Any]]:
    counts = [0] * len(bins)
    for value in values:
        placed = False
        for index, (upper, _) in enumerate(bins):
            if upper is None or value < upper:
                counts[index] += 1
                placed = True
                break
        if not placed:
            counts[-1] += 1
    return [
        {"label": label, "value": counts[index]}
        for index, (_, label) in enumerate(bins)
        if counts[index] > 0 or index in (0, len(bins) - 1)
    ]


def _histogram(rows: list[dict[str, Any]], metric: str) -> dict[str, Any]:
    values = [value for row in rows if (value := _dec(row.get(metric))) is not None]
    missing = len(rows) - len(values)
    if not values:
        return _unavailable(
            visual_id="distribution",
            kind="histogram",
            title=f"Distribuição de {METRIC_LABELS.get(metric, metric)}",
            reason="Nenhuma entidade tem valor para esta métrica no recorte.",
            reading="Sem valores não há distribuição; o estado é indisponível, não zero.",
        )

    unit = METRIC_UNITS.get(metric, "percent")
    bins = ACOS_BINS if metric == "acos" else MARGIN_BINS
    data = _binize(values, bins)
    ordered = sorted(values)
    median = (
        ordered[len(ordered) // 2]
        if len(ordered) % 2
        else (ordered[len(ordered) // 2 - 1] + ordered[len(ordered) // 2]) / Decimal("2")
    )
    negatives = sum(1 for value in values if value < ZERO)
    label = METRIC_LABELS.get(metric, metric)
    headline = (
        f"{negatives} de {len(values)} entidades com {label} negativa; mediana {_percent(median)}%."
        if negatives
        else f"Mediana de {label}: {_percent(median)}%; {len(values)} entidade(s) com valor."
    )
    action = (
        "A cauda negativa concentra o risco: identificar as entidades do extremo e revisar preço/custo antes de Ads."
        if negatives
        else "Distribuição sem valores negativos; comparar a cauda superior com o máximo de contribuição antes de escalar."
    )
    return _visual(
        visual_id="distribution",
        kind="histogram",
        title=f"Distribuição de {label}",
        unit=unit,
        reading="Mostra forma e extremos; não identifica quais entidades estão em cada faixa.",
        action=action,
        data=data,
        series=[{"key": "value", "label": "Entidades"}],
        headline=headline,
        summary={
            "entities": len(values),
            "missing": missing,
            "negative_entities": negatives,
            "median": _percent(median),
        },
    )


def _scatter(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if rows and "ads_spend" in rows[0] and "attributed_ads_revenue" in rows[0]:
        x_metric, y_metric = "ads_spend", "attributed_ads_revenue"
        unit = "currency"
        title = "Gasto em Ads x receita atribuída"
    elif rows and "ads_revenue_share_percent" in rows[0] and "contribution_margin_after_ads" in rows[0]:
        x_metric, y_metric = "ads_revenue_share_percent", "contribution_margin_after_ads"
        unit = "percent"
        title = "Dependência de Ads x margem após Ads"
    else:
        return _unavailable(
            visual_id="relationship",
            kind="scatter",
            title="Relação entre variáveis",
            reason="O recorte não tem duas métricas compatíveis para relacionar.",
            reading="Dispersão exige duas métricas no mesmo grão, período e moeda.",
        )

    points: list[dict[str, Any]] = []
    for row in rows:
        x, y = _dec(row.get(x_metric)), _dec(row.get(y_metric))
        if x is None or y is None:
            continue
        points.append(
            {
                "label": str(row.get("entity_id") or "sem identificação"),
                "x": _serialize(x, METRIC_UNITS.get(x_metric, unit)),
                "y": _serialize(y, METRIC_UNITS.get(y_metric, unit)),
            }
        )
        if len(points) >= MAX_SCATTER:
            break

    if len(points) < 3:
        return _unavailable(
            visual_id="relationship",
            kind="scatter",
            title=title,
            reason="Menos de três pontos: não há relação observável para exibir.",
            reading="Com poucos pontos, a dispersão sugere padrão onde existe apenas ruído.",
            unit=unit,
        )

    return _visual(
        visual_id="relationship",
        kind="scatter",
        title=title,
        unit=unit,
        reading="Cada ponto é uma entidade; associação não é causalidade e pode refletir o mesmo gasto.",
        action=(
            "Alto gasto com baixa receita pede revisão de lance, preço e página; "
            "alta receita com gasto baixo é candidata a teste controlado, não a aumento automático."
        ),
        data=points,
        series=[
            {"key": "x", "label": METRIC_LABELS.get(x_metric, x_metric)},
            {"key": "y", "label": METRIC_LABELS.get(y_metric, y_metric)},
        ],
        headline=f"{len(points)} entidade(s) com as duas métricas disponíveis.",
        summary={"points": len(points), "x_metric": x_metric, "y_metric": y_metric},
    )


def _funnel(items: list[OperationalAnalysis]) -> dict[str, Any]:
    impressions = _int(sum((item.ads_impressions for item in items), 0))
    clicks = _int(sum((item.ads_clicks for item in items), 0))
    units = _int(sum((item.ads_units for item in items), 0))
    if impressions <= 0 or clicks <= 0:
        return _unavailable(
            visual_id="ads_funnel",
            kind="funnel",
            title="Funil de publicidade",
            reason="Impressões e cliques não estão declarados em quantidade suficiente.",
            reading="O funil exige contagens do mesmo processo; receita não entra na mesma escala.",
            unit="count",
        )

    ctr = _ratio_percent(Decimal(clicks), Decimal(impressions))
    cvr = _ratio_percent(Decimal(units), Decimal(clicks))
    data = [
        {"label": "Impressões", "value": impressions, "rate_percent": None},
        {"label": "Cliques", "value": clicks, "rate_percent": _percent(ctr)},
        {"label": "Unidades via Ads", "value": units, "rate_percent": _percent(cvr)},
    ]
    click_drop = Decimal("100") - (ctr or ZERO)
    unit_drop = Decimal("100") - (cvr or ZERO)
    weakest = "cliques" if click_drop >= unit_drop else "unidades"
    action = (
        "Maior queda em cliques: revisar título, imagem e preço antes de mexer no lance."
        if weakest == "cliques"
        else "Maior queda em unidades: revisar página, frete, prazo e reputação; mídia não compensa oferta fraca."
    )
    return _visual(
        visual_id="ads_funnel",
        kind="funnel",
        title="Funil de publicidade",
        unit="count",
        reading="As etapas são contagens do mesmo processo; a taxa é calculada entre etapas consecutivas.",
        action=action,
        data=data,
        series=[
            {"key": "value", "label": "Contagem"},
            {"key": "rate_percent", "label": "Taxa da etapa (%)"},
        ],
        headline=(
            f"{impressions} impressões → {clicks} cliques ({_percent(ctr)}%) → "
            f"{units} unidades ({_percent(cvr)}%)."
        ),
        summary={
            "impressions": impressions,
            "clicks": clicks,
            "units": units,
            "ctr_percent": _percent(ctr),
            "conversion_percent": _percent(cvr),
            "weakest_stage": weakest,
        },
    )


def _bridge(items: list[OperationalAnalysis]) -> dict[str, Any]:
    net = _sum(items, "total_net_revenue")
    before = _sum(items, "contribution_before_ads")
    spend = _sum(items, "current_spend")
    after = _sum(items, "contribution_after_ads")
    costs = {
        "COGS": _sum(items, "total_cogs"),
        "Embalagem": _sum(items, "total_packaging"),
        "Tarifa do marketplace": _sum(items, "total_platform_fees"),
        "Frete do vendedor": _sum(items, "total_shipping"),
        "Impostos": _sum(items, "total_taxes"),
    }
    if net == ZERO:
        return _unavailable(
            visual_id="profit_bridge",
            kind="waterfall",
            title="Ponte de resultado",
            reason="Receita líquida ausente ou zero no recorte.",
            reading="Sem receita não há ponte; zero não é sinônimo de equilíbrio.",
        ), []
    if abs((before - spend) - after) > Decimal("0.01"):
        return _unavailable(
            visual_id="profit_bridge",
            kind="waterfall",
            title="Ponte de resultado",
            reason="Contribuição após Ads não reconcilia com contribuição antes de Ads menos gasto.",
            reading="A ponte só é publicada quando as etapas fecham com o total declarado.",
        ), []

    stages: list[dict[str, Any]] = []
    current = net
    stages.append(
        {
            "label": "Receita líquida",
            "start": "0.00",
            "end": _money(net),
            "delta": _money(net),
            "total": True,
        }
    )
    for label, cost in costs.items():
        if cost == ZERO:
            continue
        end = current - cost
        stages.append(
            {
                "label": label,
                "start": _money(current),
                "end": _money(end),
                "delta": _money(-cost),
                "total": False,
            }
        )
        current = end

    residual = before - current
    if abs(residual) > Decimal("0.01"):
        end = current + residual
        stages.append(
            {
                "label": "Ajustes não detalhados",
                "start": _money(current),
                "end": _money(end),
                "delta": _money(residual),
                "total": False,
            }
        )
        current = end

    if abs(current - before) > Decimal("0.01"):
        return _unavailable(
            visual_id="profit_bridge",
            kind="waterfall",
            title="Ponte de resultado",
            reason="Componentes de custo não fecham com a contribuição antes de Ads.",
            reading="A ponte não é publicada com etapas que não reconciliam.",
        )

    stages.append(
        {
            "label": "Contribuição antes de Ads",
            "start": "0.00",
            "end": _money(before),
            "delta": _money(before),
            "total": True,
        }
    )
    if spend != ZERO:
        stages.append(
            {
                "label": "Ads",
                "start": _money(before),
                "end": _money(after),
                "delta": _money(-spend),
                "total": False,
            }
        )
    stages.append(
        {
            "label": "Contribuição após Ads",
            "start": "0.00",
            "end": _money(after),
            "delta": _money(after),
            "total": True,
        }
    )

    warnings: list[str] = []
    if abs(residual) > Decimal("0.01"):
        warnings.append(
            "Ponte de resultado inclui ajustes não detalhados de "
            f"R$ {_money(residual)} para reconciliar os componentes informados."
        )
    ads_share = _ratio_percent(spend, before) if before > ZERO else None
    if after < ZERO:
        action = "Contribuição negativa: revisar preço, custo e Ads antes de ampliar volume."
    elif ads_share is not None and ads_share > Decimal("50"):
        action = (
            f"Ads consome {_percent(ads_share)}% da contribuição pré-Ads; comparar ACOS com o ACOS "
            "de equilíbrio antes de escalar."
        )
    else:
        action = "Contribuição positiva; acompanhar concentração e custo de Ads no próximo período."
    return _visual(
        visual_id="profit_bridge",
        kind="waterfall",
        title="Ponte de resultado",
        unit="currency",
        reading="Cada etapa mostra o efeito no resultado gerencial; as etapas fecham na contribuição declarada.",
        action=action,
        data=stages,
        series=[
            {"key": "delta", "label": "Efeito no resultado"},
            {"key": "end", "label": "Saldo após a etapa"},
        ],
        headline=(
            f"R$ {_money(net)} de receita líquida deixam R$ {_money(after)} de contribuição após custos e Ads."
            if after >= ZERO
            else f"O recorte consome R$ {_money(-after)} além da receita: contribuição negativa."
        ),
        summary={
            "net_sales": _money(net),
            "contribution_before_ads": _money(before),
            "ads_spend": _money(spend),
            "contribution_after_ads": _money(after),
            "ads_share_of_before_percent": _percent(ads_share) if ads_share is not None else None,
            "undetailed_adjustment": _money(residual),
        },
    ), warnings


def _trend(items: list[OperationalAnalysis]) -> dict[str, Any]:
    groups: dict[str, dict[str, Decimal]] = {}
    for item in items:
        if item.period_start is None:
            continue
        key = f"{item.period_start.year:04d}-{item.period_start.month:02d}"
        bucket = groups.setdefault(
            key,
            {"net_sales": ZERO, "ads_spend": ZERO, "contribution_after_ads": ZERO},
        )
        bucket["net_sales"] += item.total_net_revenue
        bucket["ads_spend"] += item.current_spend
        bucket["contribution_after_ads"] += item.contribution_after_ads

    if len(groups) < 2:
        return _unavailable(
            visual_id="trend",
            kind="line",
            title="Tendência no tempo",
            reason="Menos de dois períodos declarados; série temporal não é inferida.",
            reading="Um único total de período não vira tendência; dias não são inventados.",
        )

    labels = sorted(groups)
    data = [
        {
            "label": label,
            "net_sales": _money(groups[label]["net_sales"]),
            "ads_spend": _money(groups[label]["ads_spend"]),
            "contribution_after_ads": _money(groups[label]["contribution_after_ads"]),
        }
        for label in labels
    ]
    first = groups[labels[0]]["contribution_after_ads"]
    last = groups[labels[-1]]["contribution_after_ads"]
    change = _ratio_percent(last - first, abs(first)) if first != ZERO else None
    return _visual(
        visual_id="trend",
        kind="line",
        title="Tendência de receita, Ads e contribuição",
        unit="currency",
        reading="Compara totais de períodos declarados; meses incompletos distorcem a leitura.",
        action="Investigar os componentes do mês com queda antes de atribuir causa ou mudar verba.",
        data=data,
        series=[
            {"key": "net_sales", "label": "Receita líquida"},
            {"key": "ads_spend", "label": "Gasto em Ads"},
            {"key": "contribution_after_ads", "label": "Contribuição após Ads"},
        ],
        headline=(
            f"Contribuição variou {_percent(change)}% de {labels[0]} para {labels[-1]}."
            if change is not None
            else f"Contribuição final de R$ {_money(last)} em {labels[-1]}."
        ),
        summary={"periods": len(labels), "from": labels[0], "to": labels[-1]},
    )


def build_visuals(
    items: list[OperationalAnalysis],
    rows: list[dict[str, Any]],
    *,
    template_id: str,
    analysis_type: str,
    grain: str,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Monta os visuais aplicáveis ao template, sem inventar dados."""
    warnings: list[str] = []
    if analysis_type == "predictive" or not items:
        return [], warnings

    visuals: list[dict[str, Any]] = []
    primary = _primary_metric(template_id, rows)

    if template_id in SELLER_TEMPLATES:
        bridge, bridge_warnings = _bridge(items)
        visuals.append(bridge)
        warnings.extend(bridge_warnings)

    # Ranking, concentração, distribuição e dispersão só têm leitura com mais
    # de uma entidade; em grão de conta o painel mostra a ponte e o funil.
    if len(rows) >= 2:
        if primary:
            visuals.append(_ranking(rows, primary))
        visuals.append(_pareto(rows, template_id))
        if primary:
            visuals.append(_histogram(rows, "contribution_margin_after_ads" if primary != "acos" else "acos"))
        visuals.append(_scatter(rows))
    if template_id in ADS_TEMPLATES or any(item.ads_impressions for item in items):
        visuals.append(_funnel(items))
    visuals.append(_trend(items))

    # Remove duplicatas por id mantendo a ordem editorial.
    seen: set[str] = set()
    unique = []
    for visual in visuals:
        if visual["visual_id"] in seen:
            continue
        seen.add(visual["visual_id"])
        unique.append(visual)
    return unique, warnings


def build_profile(rows: list[dict[str, Any]], *, grain: str) -> dict[str, Any]:
    """Perfil estatístico por entidade (equivalente a describe/value_counts)."""
    metrics = [
        metric
        for metric in (
            "net_sales",
            "units_sold",
            "ads_spend",
            "contribution_before_ads",
            "contribution_after_ads",
            "contribution_margin_after_ads",
            "acos",
            "roas",
        )
        if rows and metric in rows[0]
    ]
    items: list[dict[str, Any]] = []
    for metric in metrics:
        values = [value for row in rows if (value := _dec(row.get(metric))) is not None]
        missing = len(rows) - len(values)
        if not values:
            items.append(
                {
                    "metric_id": metric,
                    "unit": METRIC_UNITS.get(metric, "ratio"),
                    "status": "unavailable",
                    "count": 0,
                    "missing": missing,
                    "min": None,
                    "median": None,
                    "p90": None,
                    "max": None,
                }
            )
            continue
        ordered = sorted(values)
        count = len(ordered)
        median = (
            ordered[count // 2]
            if count % 2
            else (ordered[count // 2 - 1] + ordered[count // 2]) / Decimal("2")
        )
        p90_index = max(0, math.ceil(0.9 * count) - 1)
        unit = METRIC_UNITS.get(metric, "ratio")
        items.append(
            {
                "metric_id": metric,
                "unit": unit,
                "status": "ok",
                "count": count,
                "missing": missing,
                "min": _serialize(ordered[0], unit),
                "median": _serialize(median, unit),
                "p90": _serialize(ordered[p90_index], unit),
                "max": _serialize(ordered[-1], unit),
            }
        )
    return {
        "entity_grain": grain,
        "entity_count": len(rows),
        "metrics": items,
    }
