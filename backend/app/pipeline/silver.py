"""Camada Silver: Limpeza, tipagem estrita Decimal, reconciliação e validação matemática.

Identifica linhas de controle/totais, valida integridade matemática (soma de parcelas,
soma diária vs controle) e separa staging válido de erros com rastreabilidade total.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from backend.app.domain.models import (
    DatasetType,
    ValidationStatus,
    ValueOrigin,
)
from backend.app.pipeline.bronze import BronzeExtractionResult, RawRecord
from backend.app.pipeline.mapping import ColumnMapper, ValueNormalizer


@dataclass(frozen=True, slots=True)
class SilverRowValidationError:
    row_number: int
    field_name: str
    error_code: str
    message: str
    raw_value: Any


@dataclass(frozen=True, slots=True)
class SilverProductAdsRow:
    row_number: int
    row_type: str  # "daily", "control_total", "period"
    date_val: date | None
    clicks: int
    impressions: int
    spend: Decimal
    attributed_revenue: Decimal
    attributed_orders: int
    direct_attributed_revenue: Decimal | None
    direct_attributed_orders: int | None
    indirect_attributed_revenue: Decimal | None
    indirect_attributed_orders: int | None
    campaign_id: str | None
    ad_group_id: str | None
    ad_id: str | None
    raw_data: dict[str, Any]
    campaign_name: str | None = None
    ad_group_name: str | None = None
    listing_title: str | None = None
    validation_status: ValidationStatus = ValidationStatus.VALID


@dataclass(frozen=True, slots=True)
class SilverValidationReport:
    total_rows: int
    valid_rows_count: int
    invalid_rows_count: int
    control_rows_count: int
    errors: list[SilverRowValidationError]
    reconciliation_passed: bool
    reconciliation_details: dict[str, Any]


class SilverTransformationEngine:
    """Transforma e valida registros brutos da camada Bronze para a camada Silver."""

    def __init__(
        self,
        column_mapper: ColumnMapper | None = None,
        number_format: str = "auto",
    ) -> None:
        self.column_mapper = column_mapper or ColumnMapper()
        if number_format not in {"auto", "pt-BR", "en-US"}:
            raise ValueError(f"Formato numérico não suportado: {number_format}")
        self.number_format = number_format

    def process_product_ads(
        self,
        bronze_result: BronzeExtractionResult,
    ) -> tuple[list[SilverProductAdsRow], SilverValidationReport]:
        mapping = self.column_mapper.suggest_mapping(bronze_result.headers)

        rows: list[SilverProductAdsRow] = []
        errors: list[SilverRowValidationError] = []

        daily_rows: list[SilverProductAdsRow] = []
        control_rows: list[SilverProductAdsRow] = []

        for record in bronze_result.records:
            # Transforma as chaves do dicionário de dados brutos para os campos canônicos
            canon_row: dict[str, Any] = {}
            for raw_k, raw_v in record.data.items():
                canon_k = mapping.get(raw_k, raw_k)
                canon_row[canon_k] = raw_v

            # Determinar tipo de linha
            raw_type = canon_row.get("report_row_type", "").lower()
            raw_date_str = str(canon_row.get("date", "")).lower()

            if "total" in raw_type or "total" in raw_date_str or "control" in raw_type:
                row_type = "control_total"
            else:
                row_type = "daily"

            # Parse dos campos essenciais
            parsed_date = ValueNormalizer.parse_date(canon_row.get("date"))
            if row_type == "daily" and parsed_date is None:
                errors.append(
                    SilverRowValidationError(
                        row_number=record.row_number,
                        field_name="date",
                        error_code="INVALID_DATE",
                        message="Data obrigatória em linhas diárias não pôde ser convertida.",
                        raw_value=canon_row.get("date"),
                    )
                )

            clicks = ValueNormalizer.parse_integer(canon_row.get("clicks"), self.number_format) or 0
            impressions = ValueNormalizer.parse_integer(canon_row.get("impressions"), self.number_format) or 0
            spend = ValueNormalizer.parse_decimal(canon_row.get("spend"), self.number_format) or Decimal("0")
            attributed_revenue = ValueNormalizer.parse_decimal(
                canon_row.get("attributed_revenue"), self.number_format
            ) or Decimal("0")
            attributed_orders = ValueNormalizer.parse_integer(
                canon_row.get("attributed_orders"), self.number_format
            ) or 0

            # Vendas diretas e indiretas (se existirem)
            direct_rev = ValueNormalizer.parse_decimal(
                canon_row.get("direct_attributed_revenue"), self.number_format
            )
            direct_orders = ValueNormalizer.parse_integer(
                canon_row.get("direct_attributed_orders"), self.number_format
            )
            indirect_rev = ValueNormalizer.parse_decimal(
                canon_row.get("indirect_attributed_revenue"), self.number_format
            )
            indirect_orders = ValueNormalizer.parse_integer(
                canon_row.get("indirect_attributed_orders"), self.number_format
            )

            # Validação matemática interna da linha:
            # se diretas e indiretas estiverem presentes, a soma deve igualar o total
            if direct_rev is not None and indirect_rev is not None:
                sum_rev = direct_rev + indirect_rev
                if abs(sum_rev - attributed_revenue) > Decimal("0.05"):
                    errors.append(
                        SilverRowValidationError(
                            row_number=record.row_number,
                            field_name="attributed_revenue",
                            error_code="SUM_MISMATCH_REVENUE",
                            message=f"Soma direta ({direct_rev}) + indireta ({indirect_rev}) != total ({attributed_revenue})",
                            raw_value=canon_row.get("attributed_revenue"),
                        )
                    )

            if direct_orders is not None and indirect_orders is not None:
                sum_orders = direct_orders + indirect_orders
                if sum_orders != attributed_orders:
                    errors.append(
                        SilverRowValidationError(
                            row_number=record.row_number,
                            field_name="attributed_orders",
                            error_code="SUM_MISMATCH_ORDERS",
                            message=f"Soma pedidos diretos ({direct_orders}) + indiretos ({indirect_orders}) != total ({attributed_orders})",
                            raw_value=canon_row.get("attributed_orders"),
                        )
                    )

            campaign_id = canon_row.get("campaign_id") or None
            if campaign_id == "":
                campaign_id = None
            ad_group_id = canon_row.get("ad_group_id") or None
            if ad_group_id == "":
                ad_group_id = None
            ad_id = canon_row.get("ad_id") or None
            if ad_id == "":
                ad_id = None

            def _label(value: Any) -> str | None:
                text = str(value or "").strip()
                return text or None

            silver_row = SilverProductAdsRow(
                row_number=record.row_number,
                row_type=row_type,
                date_val=parsed_date,
                clicks=clicks,
                impressions=impressions,
                spend=spend,
                attributed_revenue=attributed_revenue,
                attributed_orders=attributed_orders,
                direct_attributed_revenue=direct_rev,
                direct_attributed_orders=direct_orders,
                indirect_attributed_revenue=indirect_rev,
                indirect_attributed_orders=indirect_orders,
                campaign_id=campaign_id,
                ad_group_id=ad_group_id,
                ad_id=ad_id,
                raw_data=record.data,
                campaign_name=_label(canon_row.get("campaign_name")),
                ad_group_name=_label(canon_row.get("ad_group_name")),
                listing_title=_label(canon_row.get("listing_title")),
                validation_status=ValidationStatus.VALID,
            )

            rows.append(silver_row)
            if row_type == "daily":
                daily_rows.append(silver_row)
            else:
                control_rows.append(silver_row)

        # Validação de Reconciliação Global:
        # Se houver linha de controle, soma das linhas diárias DEVE coincidir com o controle
        reconciliation_passed = True
        reconciliation_details: dict[str, Any] = {}

        if control_rows:
            control = control_rows[0]
            sum_clicks = sum(r.clicks for r in daily_rows)
            sum_impressions = sum(r.impressions for r in daily_rows)
            sum_spend = sum(r.spend for r in daily_rows)
            sum_rev = sum(r.attributed_revenue for r in daily_rows)
            sum_orders = sum(r.attributed_orders for r in daily_rows)

            diff_clicks = sum_clicks - control.clicks
            diff_impressions = sum_impressions - control.impressions
            diff_spend = sum_spend - control.spend
            diff_rev = sum_rev - control.attributed_revenue
            diff_orders = sum_orders - control.attributed_orders

            reconciliation_details = {
                "control_row_number": control.row_number,
                "daily_rows_count": len(daily_rows),
                "sum_clicks": sum_clicks,
                "control_clicks": control.clicks,
                "diff_clicks": diff_clicks,
                "sum_impressions": sum_impressions,
                "control_impressions": control.impressions,
                "diff_impressions": diff_impressions,
                "sum_spend": sum_spend,
                "control_spend": control.spend,
                "diff_spend": diff_spend,
                "sum_revenue": sum_rev,
                "control_revenue": control.attributed_revenue,
                "diff_revenue": diff_rev,
                "sum_orders": sum_orders,
                "control_orders": control.attributed_orders,
                "diff_orders": diff_orders,
            }

            if any([
                diff_clicks != 0,
                diff_impressions != 0,
                abs(diff_spend) > Decimal("0.01"),
                abs(diff_rev) > Decimal("0.01"),
                diff_orders != 0,
            ]):
                reconciliation_passed = False
                errors.append(
                    SilverRowValidationError(
                        row_number=control.row_number,
                        field_name="control_reconciliation",
                        error_code="RECONCILIATION_FAILED",
                        message=f"Divergência entre somatório dos dias e linha de controle do período: {reconciliation_details}",
                        raw_value=control.raw_data,
                    )
                )

        report = SilverValidationReport(
            total_rows=len(rows),
            valid_rows_count=len([r for r in rows if r.validation_status == ValidationStatus.VALID]),
            invalid_rows_count=len(errors),
            control_rows_count=len(control_rows),
            errors=errors,
            reconciliation_passed=reconciliation_passed,
            reconciliation_details=reconciliation_details,
        )

        return rows, report
