"""Reconcilia a fixture de Product Ads e recalcula seus KPIs com Decimal."""

from __future__ import annotations

import csv
import sys
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.app.analytics.metric_math import calculate_ads_metrics

FIXTURE = ROOT / "fixtures" / "product_ads_report_reference.csv"


def parse_brl(value: str) -> Decimal:
    normalized = value.replace("R$", "").replace(" ", "").replace(".", "").replace(",", ".")
    return Decimal(normalized)


def parse_integer(value: str) -> Decimal:
    return Decimal(value.strip())


def main() -> int:
    with FIXTURE.open("r", encoding="utf-8-sig", newline="") as file:
        rows = list(csv.DictReader(file, delimiter=";"))

    daily = [row for row in rows if row["report_row_type"] == "daily"]
    controls = [row for row in rows if row["report_row_type"] == "control_total"]
    if len(daily) != 7 or len(controls) != 1:
        raise SystemExit("Fixture inválida: esperado 7 linhas diárias e 1 controle do período.")
    control = controls[0]

    totals = {
        "clicks": sum((parse_integer(r["cliques"]) for r in daily), Decimal("0")),
        "impressions": sum((parse_integer(r["impressoes"]) for r in daily), Decimal("0")),
        "spend": sum((parse_brl(r["custo_fonte"]) for r in daily), Decimal("0")),
        "attributed_revenue": sum((parse_brl(r["vendas_totais_valor"]) for r in daily), Decimal("0")),
        "attributed_orders": sum((parse_integer(r["vendas_totais_qtd"]) for r in daily), Decimal("0")),
    }
    expected = {
        "clicks": parse_integer(control["cliques"]),
        "impressions": parse_integer(control["impressoes"]),
        "spend": parse_brl(control["custo_fonte"]),
        "attributed_revenue": parse_brl(control["vendas_totais_valor"]),
        "attributed_orders": parse_integer(control["vendas_totais_qtd"]),
    }
    for key, actual in totals.items():
        if actual != expected[key]:
            raise SystemExit(f"Falha de reconciliação em {key}: diário={actual}, controle={expected[key]}")

    metrics = calculate_ads_metrics(
        spend_amount=totals["spend"],
        attributed_revenue_amount=totals["attributed_revenue"],
        total_net_sales_amount=None,  # Não existe receita total da conta nesta fixture.
        clicks=totals["clicks"],
        impressions=totals["impressions"],
        attributed_orders=totals["attributed_orders"],
    )
    print("OK: 7 dias reconciliados com 1 linha de controle; a linha de controle não foi somada.")
    print(f"Cliques={totals['clicks']} | Impressões={totals['impressions']}")
    print(f"Gasto Ads=R$ {totals['spend']} | Receita atribuída=R$ {totals['attributed_revenue']}")
    print(f"CTR={metrics.ctr_percent:.6f}%")
    print(f"CPC=R$ {metrics.cpc_amount:.6f}")
    print(f"ACOS={metrics.acos_percent:.6f}%")
    print(f"ROAS={metrics.roas_multiple:.6f}x")
    print(f"ROI bruto de mídia={metrics.gross_media_roi_percent:.4f}%")
    print(f"TACOS={metrics.tacos_percent} (indisponível: receita total da conta ausente)")
    print("Não há IDs de campanha/grupo/anúncio nesta fixture; não existe rateio granular comprovável.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
