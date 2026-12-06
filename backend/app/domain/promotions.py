"""Módulo de Simulação e Gestão da Central de Promoções (Modo Sem Vínculo / Offline).

Permite avaliar promoções do Mercado Livre em lote (via planilha exportada)
ou individualmente através do Simulador Rápido de Promoções.
Calcula o preço promocional real, quem financia (Cofinanciamento),
a incidência da taxa fixa (< R$ 79) e o Breakeven Volume.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Any


@dataclass(slots=True)
class PromotionSimulationInput:
    sku_or_title: str
    original_price: Decimal
    cogs: Decimal
    platform_fee_percent: Decimal  # ex: 16.0%
    seller_shipping: Decimal      # ex: R$ 18.00
    packaging_cost: Decimal       # ex: R$ 3.00
    tax_rate_percent: Decimal     # ex: 6.0%
    min_company_margin_percent: Decimal  # ex: 12.0%
    
    # Premissas da Promoção da Central do ML
    proposed_discount_percent: Decimal   # ex: 15.0%
    marketplace_cofunded_percent: Decimal = Decimal("0.0")  # % bancado pelo ML
    current_monthly_units: int = 100


@dataclass(slots=True)
class PromotionSimulationResult:
    sku_or_title: str
    original_price: Decimal
    proposed_promo_price: Decimal
    effective_seller_price: Decimal  # Preço que o seller recebe (com cofinanciamento do ML)
    marketplace_rebate_amount: Decimal

    # Margem Original
    original_profit: Decimal
    original_margin_percent: Decimal

    # Margem na Promoção
    has_fixed_fee_trap: bool
    fixed_fee_applied: Decimal
    promo_profit: Decimal
    promo_margin_percent: Decimal

    # Ponto de Equilíbrio e Preço Piso
    min_allowed_promo_price: Decimal  # Piso para bater a margem mínima
    max_safe_discount_percent: Decimal
    breakeven_volume_increase_percent: Decimal | None
    required_units_for_same_profit: int | None

    # Veredito
    verdict: str  # "APPROVED", "REJECTED", "COFUNDED_OPPORTUNITY"
    verdict_badge: str
    rationale: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "sku_or_title": self.sku_or_title,
            "original_price": str(self.original_price),
            "proposed_promo_price": str(self.proposed_promo_price),
            "effective_seller_price": str(self.effective_seller_price),
            "marketplace_rebate_amount": str(self.marketplace_rebate_amount),
            "original_profit": str(self.original_profit),
            "original_margin_percent": str(self.original_margin_percent),
            "has_fixed_fee_trap": self.has_fixed_fee_trap,
            "fixed_fee_applied": str(self.fixed_fee_applied),
            "promo_profit": str(self.promo_profit),
            "promo_margin_percent": str(self.promo_margin_percent),
            "min_allowed_promo_price": str(self.min_allowed_promo_price),
            "max_safe_discount_percent": str(self.max_safe_discount_percent),
            "breakeven_volume_increase_percent": str(self.breakeven_volume_increase_percent) if self.breakeven_volume_increase_percent is not None else None,
            "required_units_for_same_profit": self.required_units_for_same_profit,
            "verdict": self.verdict,
            "verdict_badge": self.verdict_badge,
            "rationale": self.rationale,
        }


class PromotionSimulatorService:
    """Motor de cálculo exato de promoções e precificação piso."""

    @staticmethod
    def simulate(input_data: PromotionSimulationInput) -> PromotionSimulationResult:
        orig_price = input_data.original_price
        cogs = input_data.cogs
        packaging = input_data.packaging_cost
        shipping = input_data.seller_shipping
        tax_pct = input_data.tax_rate_percent / Decimal("100")
        fee_pct = input_data.platform_fee_percent / Decimal("100")
        min_margin_pct = input_data.min_company_margin_percent / Decimal("100")

        # 1. Margem Original sem promoção
        orig_fixed_fee = Decimal("6.00") if (orig_price > Decimal("0") and orig_price < Decimal("79.00")) else Decimal("0.00")
        orig_variable_costs = cogs + packaging + shipping + (orig_price * fee_pct) + orig_fixed_fee + (orig_price * tax_pct)
        orig_profit = orig_price - orig_variable_costs
        orig_margin_pct = (orig_profit / orig_price * Decimal("100")) if orig_price > Decimal("0") else Decimal("0")

        # 2. Preço Promocional ao Consumidor
        discount_factor = input_data.proposed_discount_percent / Decimal("100")
        promo_price = orig_price * (Decimal("1.0") - discount_factor)

        # 3. Tratamento de Cofinanciamento do Mercado Livre
        # Ex: se o desconto for 15% e o ML pagar 5%, o seller arca com 10%
        ml_cofunded_pct = input_data.marketplace_cofunded_percent / Decimal("100")
        ml_rebate = orig_price * ml_cofunded_pct
        effective_seller_price = promo_price + ml_rebate

        # 4. Alerta da Armadilha de R$ 79,00
        # Se antes era >= 79 e agora caiu para < 79, passa a incidir taxa fixa de R$ 6,00!
        has_trap = False
        promo_fixed_fee = Decimal("0.00")
        if promo_price < Decimal("79.00"):
            promo_fixed_fee = Decimal("6.00")
            if orig_price >= Decimal("79.00"):
                has_trap = True

        # Custos na Promoção
        promo_fee_amount = effective_seller_price * fee_pct + promo_fixed_fee
        promo_tax_amount = effective_seller_price * tax_pct
        promo_variable_costs = cogs + packaging + shipping + promo_fee_amount + promo_tax_amount
        promo_profit = effective_seller_price - promo_variable_costs
        promo_margin_pct = (promo_profit / effective_seller_price * Decimal("100")) if effective_seller_price > Decimal("0") else Decimal("0")

        # 5. Cálculo do Preço Piso Promocional (Floor Price para garantir a margem mínima da empresa)
        # Preço * (1 - fee - tax - min_margin) = cogs + packaging + shipping + fixed_fee
        divisor = Decimal("1.0") - fee_pct - tax_pct - min_margin_pct
        fixed_sum = cogs + packaging + shipping + promo_fixed_fee
        min_allowed_price = (fixed_sum / divisor) if divisor > Decimal("0") else orig_price

        max_safe_discount = ((orig_price - min_allowed_price) / orig_price * Decimal("100")) if orig_price > Decimal("0") else Decimal("0")

        # 6. Breakeven Volume (Quantas unidades a mais precisa vender para empatar o lucro em R$)
        breakeven_pct = None
        req_units = None
        if orig_profit > Decimal("0") and promo_profit > Decimal("0"):
            breakeven_pct = ((orig_profit / promo_profit) - Decimal("1.0")) * Decimal("100")
            req_units = int(Decimal(input_data.current_monthly_units) * (orig_profit / promo_profit))
        elif orig_profit > Decimal("0") and promo_profit <= Decimal("0"):
            breakeven_pct = Decimal("9999.0")  # Impossível empatar, pois cada venda dá prejuízo

        # 7. Veredito e Justificativa
        if promo_margin_pct >= input_data.min_company_margin_percent:
            if input_data.marketplace_cofunded_percent > Decimal("0"):
                verdict = "COFUNDED_OPPORTUNITY"
                badge = "🟢 APROVADO (Cofinanciado pelo ML)"
                rationale = f"Excelente oportunidade: ML subsidia {input_data.marketplace_cofunded_percent:.1f}% e sua margem permanece em {promo_margin_pct:.1f}% (> {input_data.min_company_margin_percent:.1f}% mín)."
            else:
                verdict = "APPROVED"
                badge = "🟢 APROVADO (Margem Segura)"
                rationale = f"Margem na promoção é de {promo_margin_pct:.1f}%, acima do piso mínimo de {input_data.min_company_margin_percent:.1f}% da empresa."
        else:
            verdict = "REJECTED"
            badge = "🔴 VETADO (Prejuízo ou Margem Insuficiente)"
            if has_trap:
                rationale = f"VETADO: Preço promocional caiu para R$ {promo_price:.2f} (< R$ 79), ativando taxa fixa de R$ 6,00. Margem caiu para {promo_margin_pct:.1f}% (< {input_data.min_company_margin_percent:.1f}% mín)."
            else:
                rationale = f"VETADO: Margem de {promo_margin_pct:.1f}% fica abaixo da política mínima de {input_data.min_company_margin_percent:.1f}% da empresa. Preço piso recomendado: R$ {min_allowed_price:.2f}."

        return PromotionSimulationResult(
            sku_or_title=input_data.sku_or_title,
            original_price=orig_price,
            proposed_promo_price=promo_price,
            effective_seller_price=effective_seller_price,
            marketplace_rebate_amount=ml_rebate,
            original_profit=orig_profit,
            original_margin_percent=orig_margin_pct,
            has_fixed_fee_trap=has_trap,
            fixed_fee_applied=promo_fixed_fee,
            promo_profit=promo_profit,
            promo_margin_percent=promo_margin_pct,
            min_allowed_promo_price=min_allowed_price,
            max_safe_discount_percent=max_safe_discount,
            breakeven_volume_increase_percent=breakeven_pct,
            required_units_for_same_profit=req_units,
            verdict=verdict,
            verdict_badge=badge,
            rationale=rationale,
        )
