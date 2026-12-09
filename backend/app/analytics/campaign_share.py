"""Causa da perda de impressões de uma campanha, a partir dos valores nativos do relatório do Mercado Ads.

A participação de impressões é um percentual por campanha e por período. O catálogo de métricas a marca como
``native_period_only``: não é aditiva entre campanhas nem entre períodos. Por isso este módulo nunca tira média
de percentuais. Cada linha (campanha-semana) é classificada sozinha, e o que se soma entre linhas são grandezas
aditivas: contagem de linhas e gasto.

Limites (inclusivos), em pontos percentuais da própria linha:

* perdeu ``BUDGET_LOSS_LIMIT`` ou mais por orçamento → ``orcamento`` (o orçamento diário acabou; mais verba resolve);
* senão, perdeu ``RANK_LOSS_LIMIT`` ou mais por classificação → ``classificacao`` (outros vendedores ficaram
  acima; mais verba não aumenta as impressões);
* caso contrário → ``sem_gargalo``.

O orçamento vence quando os dois limites são atingidos: é a causa que o vendedor resolve sozinho e de imediato.
Os limites são regras de leitura, não parâmetros do Mercado Livre.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

BUDGET_LOSS_LIMIT = Decimal(15)
RANK_LOSS_LIMIT = Decimal(50)

CLASS_ORDER = ("orcamento", "classificacao", "sem_gargalo")

_ONE_DECIMAL = Decimal("0.1")


def classify_share(lost_budget: Decimal, lost_rank: Decimal) -> str:
    """Classifica uma linha pelos próprios percentuais de perda."""
    if lost_budget >= BUDGET_LOSS_LIMIT:
        return "orcamento"
    if lost_rank >= RANK_LOSS_LIMIT:
        return "classificacao"
    return "sem_gargalo"


def _decimal(raw: Any) -> Decimal | None:
    if raw is None:
        return None
    return Decimal(str(raw))


def _text(value: Decimal) -> str:
    return format(value.normalize(), "f") if value != value.to_integral() else str(int(value))


def summarize_classes(rows: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """Conta linhas e reparte o gasto por classe. Linhas sem participação calculada ficam fora da base.

    ``spend_pct`` é a fatia do gasto das linhas com participação (uma casa decimal), ou ``None`` quando essa base
    é zero ou quando alguma linha da base não traz gasto. Gasto ausente nunca vira zero.
    """
    with_share: list[tuple[str, Decimal | None, Decimal, Decimal]] = []
    without = 0
    for row in rows:
        lost_budget = _decimal(row.get("share_lost_budget"))
        lost_rank = _decimal(row.get("share_lost_rank"))
        if not row.get("shares_available") or lost_budget is None or lost_rank is None:
            without += 1
            continue
        with_share.append((classify_share(lost_budget, lost_rank), _decimal(row.get("spend")), lost_budget, lost_rank))

    if not with_share:
        return {"rows_with_share": 0, "rows_without_share": without, "classes": [], "lost_budget_max": None, "lost_rank_min": None}

    spend_known = all(spend is not None for _, spend, _, _ in with_share)
    total_spend = sum((spend for _, spend, _, _ in with_share if spend is not None), Decimal(0))

    classes: list[dict[str, Any]] = []
    for code in CLASS_ORDER:
        members = [item for item in with_share if item[0] == code]
        if not members:
            continue
        pct: str | None = None
        if spend_known and total_spend > 0:
            class_spend = sum((spend for _, spend, _, _ in members if spend is not None), Decimal(0))
            pct = str((class_spend * 100 / total_spend).quantize(_ONE_DECIMAL, rounding=ROUND_HALF_UP))
        classes.append({"code": code, "rows": len(members), "spend_pct": pct})

    return {
        "rows_with_share": len(with_share),
        "rows_without_share": without,
        "classes": classes,
        "lost_budget_max": _text(max(lost_budget for _, _, lost_budget, _ in with_share)),
        "lost_rank_min": _text(min(lost_rank for _, _, _, lost_rank in with_share)),
    }
