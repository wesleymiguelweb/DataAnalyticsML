"""Semântica de mensuração publicitária do Mercado Ads.

Regras confirmadas nas páginas oficiais consultadas (Knowledge Hub, nov/2026):

- Product Ads: janela de atribuição de 14 dias, cobrança por clique (CPC).
- Display Ads / Extended Network: janela de 14 dias, click-through e
  view-through; em caso de múltiplas interações, o clique tem prioridade.
- Brand Ads: desde 26/10/2026 a atribuição é exclusivamente por clique.
- A atribuição é last-touch (o crédito fica com o ponto de contato vencedor),
  com prioridade clique > visualização e regras de deduplicação entre canais.
- Vendas diretas (mesmo produto), indiretas (outros produtos do vendedor) e
  halo são conceitos distintos. Halo só existe quando a fonte o reporta.

O sistema não infere janela, regra de atribuição, halo nem divisão
direta/indireta. Um valor ausente permanece ``None`` e deve ser apresentado
como indisponível.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

from backend.app.domain.models import (
    AdMetricsDaily,
    AdMetricsPeriod,
    AttributionRule,
)

MAX_ATTRIBUTION_WINDOW_DAYS = 90
MIN_ATTRIBUTION_WINDOW_DAYS = 1
# As plataformas arredondam participações de impressões em pontos percentuais.
IMPRESSION_SHARE_TOLERANCE = Decimal("0.05")
ONE_HUNDRED = Decimal("100")


class AttributionConsistencyError(ValueError):
    """Fato de Ads com atribuição matematicamente inconsistente."""


@dataclass(frozen=True, slots=True)
class AttributedRevenueBreakdown:
    """Decomposição explícita da receita atribuída reportada pela fonte."""

    total_revenue: Decimal
    direct_revenue: Decimal | None
    indirect_revenue: Decimal | None
    halo_revenue: Decimal | None
    direct_indirect_status: str
    halo_status: str
    halo_included_in_total: bool = False


@dataclass(frozen=True, slots=True)
class AttributionPolicyRule:
    product: str
    attribution_window_days: int | None
    attribution_rule: AttributionRule | None
    interaction_priority: str
    source_reference: str
    notes: str


ATTRIBUTION_POLICIES: tuple[AttributionPolicyRule, ...] = (
    AttributionPolicyRule(
        product="product_ads",
        attribution_window_days=14,
        attribution_rule=AttributionRule.LAST_CLICK,
        interaction_priority="click",
        source_reference="https://knowledgehub.academy.mercadoads.com/pt/product-ads",
        notes=(
            "A página oficial declara janela de 14 dias e cobrança por clique (CPC). "
            "A janela efetiva deve ser confirmada na origem de cada fato."
        ),
    ),
    AttributionPolicyRule(
        product="display_ads",
        attribution_window_days=14,
        attribution_rule=AttributionRule.LAST_CLICK_OR_VIEW,
        interaction_priority="click_over_view",
        source_reference="https://knowledgehub.academy.mercadoads.com/pt/display-ads",
        notes=(
            "Click-through e view-through em 14 dias; o clique tem prioridade "
            "sobre a visualização quando há múltiplas interações."
        ),
    ),
    AttributionPolicyRule(
        product="brand_ads",
        attribution_window_days=None,
        attribution_rule=AttributionRule.LAST_CLICK,
        interaction_priority="click_only",
        source_reference="https://knowledgehub.academy.mercadoads.com/pt/brand-ads",
        notes=(
            "Atribuição exclusivamente por clique desde 26/10/2026. A página "
            "consultada não declara a janela; usar a janela informada pela fonte."
        ),
    ),
)


def _as_decimal(value: Decimal | None, field_name: str) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, (bool, float)):
        raise AttributionConsistencyError(f"{field_name} deve ser Decimal ou None; float não é permitido.")
    if not isinstance(value, Decimal):
        raise AttributionConsistencyError(f"{field_name} deve ser Decimal ou None.")
    return value


def validate_metric_attribution(fact: AdMetricsDaily | AdMetricsPeriod) -> None:
    """Valida consistência de atribuição sem completar dados ausentes.

    Regras:
    - janela declarada deve estar entre 1 e 90 dias;
    - direta + indireta = total quando os três valores foram reportados;
    - halo não faz parte do total atribuído;
    - participações de impressões, quando completas, somam 100 p.p. (tolerância 0,05).
    """

    errors: list[str] = []

    window = fact.attribution_window_days
    if window is not None and not (
        MIN_ATTRIBUTION_WINDOW_DAYS <= window <= MAX_ATTRIBUTION_WINDOW_DAYS
    ):
        errors.append(
            f"attribution_window_days={window} fora do intervalo "
            f"{MIN_ATTRIBUTION_WINDOW_DAYS}..{MAX_ATTRIBUTION_WINDOW_DAYS}."
        )

    rule = fact.attribution_rule
    if rule is not None and not isinstance(rule, AttributionRule):
        errors.append("attribution_rule deve ser AttributionRule ou None.")

    total = _as_decimal(fact.total_attributed_revenue, "total_attributed_revenue")
    direct = _as_decimal(fact.direct_attributed_revenue, "direct_attributed_revenue")
    indirect = _as_decimal(fact.indirect_attributed_revenue, "indirect_attributed_revenue")
    halo = _as_decimal(fact.halo_attributed_revenue, "halo_attributed_revenue")

    if total is None:
        errors.append("total_attributed_revenue é obrigatório no fato de Ads.")
    if halo is not None and halo < Decimal("0"):
        errors.append("halo_attributed_revenue não pode ser negativo.")
    if direct is not None and direct < Decimal("0"):
        errors.append("direct_attributed_revenue não pode ser negativo.")
    if indirect is not None and indirect < Decimal("0"):
        errors.append("indirect_attributed_revenue não pode ser negativo.")

    if direct is not None and indirect is not None and total is not None:
        combined = direct + indirect
        if combined != total:
            errors.append(
                "direct_attributed_revenue + indirect_attributed_revenue "
                f"({combined}) difere do total reportado ({total})."
            )

    order_fields = (
        getattr(fact, "attributed_orders", None),
        getattr(fact, "direct_attributed_orders", None),
        getattr(fact, "indirect_attributed_orders", None),
    )
    for field_name, value in zip(
        ("attributed_orders", "direct_attributed_orders", "indirect_attributed_orders"),
        order_fields,
        strict=True,
    ):
        if value is not None and value < 0:
            errors.append(f"{field_name} não pode ser negativo.")
    orders, direct_orders, indirect_orders = order_fields
    if (
        orders is not None
        and direct_orders is not None
        and indirect_orders is not None
        and direct_orders + indirect_orders != orders
    ):
        errors.append(
            "direct_attributed_orders + indirect_attributed_orders "
            f"({direct_orders + indirect_orders}) difere do total reportado ({orders})."
        )

    if isinstance(fact, AdMetricsDaily):
        observation_grain = str(getattr(fact, "observation_grain", "day") or "day")
        if observation_grain not in ("day", "period"):
            errors.append("observation_grain deve ser 'day' ou 'period'.")
        if observation_grain == "period":
            if fact.period_start is None or fact.period_end is None:
                errors.append("Fato de período exige period_start e period_end.")
            elif fact.period_start > fact.period_end:
                errors.append("period_start não pode ser posterior a period_end.")
            elif fact.date != fact.period_end:
                errors.append("Em fato de período, date deve ser igual a period_end.")
        else:
            for field_name in ("period_start", "period_end"):
                value = getattr(fact, field_name)
                if value is not None and value != fact.date:
                    errors.append(
                        f"{field_name} só pode ser declarado em observation_grain='period'."
                    )

    shares = (
        fact.impressions_earned_share_percent,
        fact.impressions_lost_to_budget_share_percent,
        fact.impressions_lost_to_rank_share_percent,
    )
    reported_shares = [share for share in shares if share is not None]
    for share in reported_shares:
        _as_decimal(share, "impressions_share_percent")
        if share < Decimal("0") or share > ONE_HUNDRED:
            errors.append("Participação de impressões deve estar entre 0 e 100 p.p.")
    if len(reported_shares) == 3:
        share_total = sum(reported_shares, Decimal("0"))
        if abs(share_total - ONE_HUNDRED) > IMPRESSION_SHARE_TOLERANCE:
            errors.append(
                f"Participações de impressões somam {share_total} p.p.; esperado 100 p.p. "
                f"(tolerância {IMPRESSION_SHARE_TOLERANCE})."
            )

    if errors:
        raise AttributionConsistencyError(" ".join(errors))


def attributed_revenue_breakdown(fact: AdMetricsDaily | AdMetricsPeriod) -> AttributedRevenueBreakdown:
    """Retorna a decomposição disponível sem preencher lacunas com zero."""

    total = fact.total_attributed_revenue
    direct = fact.direct_attributed_revenue
    indirect = fact.indirect_attributed_revenue
    halo = fact.halo_attributed_revenue

    if direct is None or indirect is None:
        split_status = "unavailable_source_did_not_split_direct_and_indirect"
    else:
        split_status = "reported"

    halo_status = "reported" if halo is not None else "unavailable_source_did_not_report_halo"

    return AttributedRevenueBreakdown(
        total_revenue=total,
        direct_revenue=direct,
        indirect_revenue=indirect,
        halo_revenue=halo,
        direct_indirect_status=split_status,
        halo_status=halo_status,
    )


def policies_as_dicts() -> list[dict[str, object]]:
    return [
        {
            "product": policy.product,
            "attribution_window_days": policy.attribution_window_days,
            "attribution_rule": policy.attribution_rule.value if policy.attribution_rule else None,
            "interaction_priority": policy.interaction_priority,
            "source_reference": policy.source_reference,
            "notes": policy.notes,
        }
        for policy in ATTRIBUTION_POLICIES
    ]
