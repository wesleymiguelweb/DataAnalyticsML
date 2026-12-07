"""Perfil financeiro da empresa (definições que não pertencem ao canal).

Regime tributário, alíquota efetiva, custos fixos e guardrail de margem são
definições da empresa, não do Mercado Livre. Enquanto não declaradas, métricas
que dependem delas permanecem `unavailable` — nunca são preenchidas com zero.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Literal

TaxRegime = Literal["not_declared", "mei", "simples_nacional", "lucro_presumido", "lucro_real"]
TAX_REGIMES: tuple[TaxRegime, ...] = (
    "not_declared",
    "mei",
    "simples_nacional",
    "lucro_presumido",
    "lucro_real",
)

DreCompetence = Literal["not_declared", "invoice_issuance", "order_approval"]
DRE_COMPETENCES: tuple[DreCompetence, ...] = (
    "not_declared",
    "invoice_issuance",
    "order_approval",
)


class InvalidCompanyProfile(ValueError):
    pass


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(Decimal("0.01")))


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(Decimal("0.01")))


def _decimal(value: str | None, field: str) -> Decimal | None:
    if value is None or str(value).strip() == "":
        return None
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError) as error:
        raise InvalidCompanyProfile(f"{field} deve ser decimal.") from error
    if parsed < 0:
        raise InvalidCompanyProfile(f"{field} não pode ser negativo.")
    return parsed


@dataclass(frozen=True, slots=True)
class CompanyProfile:
    workspace_id: str = "ws_principal"
    profile_id: str = "loja_oficial"
    tax_regime: TaxRegime = "not_declared"
    effective_tax_rate_percent: Decimal | None = None
    monthly_fixed_cost: Decimal | None = None
    min_margin_guardrail_percent: Decimal | None = None
    dre_competence: DreCompetence = "not_declared"
    packaging_cost: Decimal | None = None
    distribute_ads_cost_to_orders: bool = False
    separate_advertising_from_profit: bool = False
    deduct_ads_from_dashboard_profit: bool = False
    full_outsourced_distribution: bool = False
    full_collection_cost_per_m3: Decimal | None = None
    full_items_per_m3: Decimal | None = None
    full_pay_collection_to_warehouse: bool = False
    flex_outsourced_distribution: bool = False
    flex_carrier_cost: Decimal | None = None
    currency_code: str = "BRL"
    timezone: str = "America/Sao_Paulo"
    updated_at: datetime | None = None

    def to_dict(self) -> dict[str, object]:
        return {
            "workspace_id": self.workspace_id,
            "profile_id": self.profile_id,
            "tax_regime": self.tax_regime,
            "tax_regime_label": {
                "not_declared": "Não declarado",
                "mei": "MEI",
                "simples_nacional": "Simples Nacional",
                "lucro_presumido": "Lucro Presumido",
                "lucro_real": "Lucro Real",
            }[self.tax_regime],
            "effective_tax_rate_percent": _percent(self.effective_tax_rate_percent),
            "monthly_fixed_cost": _money(self.monthly_fixed_cost),
            "min_margin_guardrail_percent": _percent(self.min_margin_guardrail_percent),
            "dre_competence": self.dre_competence,
            "dre_competence_label": {
                "not_declared": "Não declarada",
                "invoice_issuance": "Emissão da nota fiscal",
                "order_approval": "Aprovação do pedido",
            }[self.dre_competence],
            "packaging_cost": _money(self.packaging_cost),
            "distribute_ads_cost_to_orders": self.distribute_ads_cost_to_orders,
            "separate_advertising_from_profit": self.separate_advertising_from_profit,
            "deduct_ads_from_dashboard_profit": self.deduct_ads_from_dashboard_profit,
            "full_outsourced_distribution": self.full_outsourced_distribution,
            "full_collection_cost_per_m3": _money(self.full_collection_cost_per_m3),
            "full_items_per_m3": _money(self.full_items_per_m3),
            "full_collection_cost_per_unit": (
                _money(self.full_collection_cost_per_m3 / self.full_items_per_m3)
                if self.full_collection_cost_per_m3 is not None
                and self.full_items_per_m3 not in (None, Decimal("0"))
                else None
            ),
            "full_pay_collection_to_warehouse": self.full_pay_collection_to_warehouse,
            "flex_outsourced_distribution": self.flex_outsourced_distribution,
            "flex_carrier_cost": _money(self.flex_carrier_cost),
            "currency_code": self.currency_code,
            "timezone": self.timezone,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }

    def readiness(self) -> dict[str, object]:
        declared = self.tax_regime != "not_declared" and self.effective_tax_rate_percent is not None
        return {
            "company_net_profit": {
                "enabled": declared,
                "reason": None if declared else "Regime tributário e alíquota efetiva não declarados.",
            },
            "fixed_cost_allocation": {
                "enabled": self.monthly_fixed_cost is not None,
                "reason": None if self.monthly_fixed_cost is not None else "Custo fixo mensal não declarado.",
            },
            "margin_guardrail": {
                "enabled": self.min_margin_guardrail_percent is not None,
                "reason": None if self.min_margin_guardrail_percent is not None else "Guardrail de margem não declarado.",
            },
        }


def apply_update(current: CompanyProfile, payload: dict[str, object]) -> CompanyProfile:
    changes: dict[str, object] = {}
    if "tax_regime" in payload:
        regime = str(payload["tax_regime"])
        if regime not in TAX_REGIMES:
            raise InvalidCompanyProfile("Regime tributário inválido.")
        changes["tax_regime"] = regime
    for field in (
        "effective_tax_rate_percent",
        "monthly_fixed_cost",
        "min_margin_guardrail_percent",
        "packaging_cost",
        "full_collection_cost_per_m3",
        "full_items_per_m3",
        "flex_carrier_cost",
    ):
        if field in payload:
            changes[field] = _decimal(payload[field], field)  # type: ignore[assignment]
    if "dre_competence" in payload:
        competence = str(payload["dre_competence"])
        if competence not in DRE_COMPETENCES:
            raise InvalidCompanyProfile("Competência da DRE inválida.")
        changes["dre_competence"] = competence
    for field in (
        "distribute_ads_cost_to_orders",
        "separate_advertising_from_profit",
        "deduct_ads_from_dashboard_profit",
        "full_outsourced_distribution",
        "full_pay_collection_to_warehouse",
        "flex_outsourced_distribution",
    ):
        if field in payload:
            if not isinstance(payload[field], bool):
                raise InvalidCompanyProfile(f"{field} deve ser verdadeiro ou falso.")
            changes[field] = payload[field]
    for field in ("currency_code", "timezone"):
        if field in payload:
            value = str(payload[field]).strip()
            if not value:
                raise InvalidCompanyProfile(f"{field} não pode ser vazio.")
            changes[field] = value
    changes["updated_at"] = datetime.now(timezone.utc)
    return replace(current, **changes)
