"""Gera cockpit, rentabilidade e previsão sobre um workspace local real.

O script não calcula métricas de negócio: apenas chama os motores existentes e
imprime o que eles devolvem, com cobertura e limitações. Nenhum pedido é
inventado para preencher a série de vendas.

Exemplo:

    python scripts/analyze_real_workspace.py `
      --db data/sqlite/real_nov_2026.db `
      --profile perfil_dataml_real `
      --date-from 2026-11-01 --date-to 2026-11-30 `
      --json-out data/sqlite/real_nov_2026_analysis.json
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.app.analytics.ad_profitability import build_ad_profitability  # noqa: E402
from backend.app.analytics.cockpit import build_cockpit  # noqa: E402
from backend.app.analytics.forecast import build_forecast  # noqa: E402
from backend.app.core.local_db import LocalStore  # noqa: E402


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", required=True, type=Path)
    parser.add_argument("--workspace", default="ws_principal")
    parser.add_argument("--profile", default="perfil_dataml_real")
    parser.add_argument("--date-from", type=date.fromisoformat, default=date(2026, 11, 1))
    parser.add_argument("--date-to", type=date.fromisoformat, default=date(2026, 11, 30))
    parser.add_argument("--granularity", choices=("week", "month"), default="month")
    parser.add_argument("--top", type=int, default=10)
    parser.add_argument("--json-out", type=Path)
    return parser.parse_args()


def _money(value: Any) -> str:
    if value in (None, ""):
        return "indisponível"
    return str(value)


def _period_facts(facts: list[dict[str, Any]]) -> int:
    count = 0
    for fact in facts:
        start = str(fact.get("period_start") or "")[:10]
        end = str(fact.get("period_end") or "")[:10]
        if start and end and start != end:
            count += 1
    return count


def _top(
    items: list[dict[str, Any]], field: str, *, reverse: bool = True
) -> list[dict[str, Any]]:
    candidates = [item for item in items if item.get(field) is not None]
    return sorted(candidates, key=lambda item: Decimal(str(item[field])), reverse=reverse)


def main() -> int:
    args = _parse_args()
    if not args.db.exists():
        print(f"Banco não encontrado: {args.db}", file=sys.stderr)
        return 2
    store = LocalStore(args.db)
    store.initialize()
    ads = store.list_ads_metrics(
        workspace_id=args.workspace,
        profile_id=args.profile,
        start_date=args.date_from.isoformat(),
        end_date=args.date_to.isoformat(),
    )
    orders = store.list_order_facts_for_analysis(
        args.workspace,
        profile_id=args.profile,
        date_from=args.date_from.isoformat(),
        date_to=args.date_to.isoformat(),
    )
    if not ads:
        print("Sem fatos de Ads no escopo/período.", file=sys.stderr)
        return 1

    ads_source = "ads_period" if _period_facts(ads) else "ads_daily"
    cockpit = build_cockpit(
        ads,
        orders,
        [],
        workspace_id=args.workspace,
        profile_id=args.profile,
        granularity=args.granularity,
        date_from=args.date_from.isoformat(),
        date_to=args.date_to.isoformat(),
        ads_source=ads_source,
    )
    profit = build_ad_profitability(
        ads,
        orders,
        workspace_id=args.workspace,
        profile_id=args.profile,
        date_from=args.date_from.isoformat(),
        date_to=args.date_to.isoformat(),
    )
    forecasts = {}
    for metric in ("ads_spend", "units_sold", "net_revenue"):
        forecasts[metric] = build_forecast(
            store,
            workspace_id=args.workspace,
            profile_id=args.profile,
            metric=metric,  # type: ignore[arg-type]
            grain="account",
            date_from=args.date_from,
            date_to=args.date_to,
        )

    kpis = cockpit.get("kpis") or {}
    observation = cockpit.get("ads_observation") or {}
    print("=" * 90)
    print("DADOS REAIS — PRODUCT ADS (MERCADO LIVRE)")
    print("=" * 90)
    print(f"workspace: {args.workspace}")
    print(f"profile:   {args.profile}")
    print(f"origem:    {ads_source}")
    print(f"período:   {args.date_from} a {args.date_to}")
    print(f"fatos:     {len(ads)} ({_period_facts(ads)} de período)")
    print(f"observação: {json.dumps(observation, ensure_ascii=False)}")
    print()
    print("COCKPIT (determinístico)")
    print(f"  status: {cockpit.get('status')} | cobertura: {cockpit.get('coverage_status')}")
    print(f"  moeda: {cockpit.get('currency_code')}")
    print(f"  impressões: {kpis.get('impressions')}")
    print(f"  cliques: {kpis.get('clicks')}")
    print(f"  gasto: {_money(kpis.get('spend'))}")
    print(f"  receita atribuída: {_money(kpis.get('attributed_revenue'))}")
    print(f"  vendas atribuídas: {kpis.get('attributed_orders')} "
          f"(diretas {kpis.get('direct_orders')}, indiretas {kpis.get('indirect_orders')})")
    print(f"  ACOS: {_money(kpis.get('acos_percent'))}% | ROAS: {_money(kpis.get('roas'))}x")
    print(f"  CTR: {_money(kpis.get('ctr_percent'))}% | CPC: {_money(kpis.get('cpc'))}")
    tacos = kpis.get("tacos_percent")
    tacos_text = f"{tacos}%" if tacos is not None else "indisponível"
    print(f"  TACOS: {tacos_text} | receita da conta: "
          f"{_money(kpis.get('account_revenue'))}")
    print("  série:")
    for row in cockpit.get("series") or []:
        print(
            f"    {row.get('label')}: gasto {row.get('spend')}, receita {row.get('attributed_revenue')}, "
            f"ACOS {row.get('acos_percent')}%, vendas {row.get('attributed_orders')}"
        )
    print("  avisos:")
    for warning in cockpit.get("warnings") or []:
        print(f"    - {warning}")
    print("  destaques acionáveis:")
    for item in (cockpit.get("highlights") or [])[:8]:
        print(
            f"    - [{item.get('severity')}] {item.get('title')}: "
            f"{item.get('observation')}"
        )
    print("  indisponíveis:")
    for item in cockpit.get("unavailable_components") or []:
        print(f"    - {item}")

    print()
    print("RENTABILIDADE POR ANÚNCIO")
    print(f"  status: {profit.get('status')} | cobertura: {profit.get('coverage_status')}")
    print(f"  entidades: {profit.get('ad_count')}")
    print(f"  gasto: {_money(profit.get('total_spend'))}")
    print(f"  receita atribuída: {_money(profit.get('total_attributed_revenue'))}")
    counts = profit.get("status_counts") or {}
    print(f"  estados: {counts}")
    print(f"  indisponíveis: {profit.get('unavailable_components')}")
    print(f"  avisos: {profit.get('warnings')}")
    print("  top gasto:")
    for item in _top(profit.get("items") or [], "spend")[: args.top]:
        print(
            f"    {item.get('ad_id')} [{item.get('campaign_id')}] gasto {item.get('spend')} "
            f"receita {item.get('attributed_revenue')} ACOS {item.get('acos_percent')}% "
            f"vendas {item.get('attributed_orders')} status {item.get('status')}"
        )
    print("  top receita:")
    for item in _top(profit.get("items") or [], "attributed_revenue")[: args.top]:
        print(
            f"    {item.get('ad_id')} [{item.get('campaign_id')}] receita "
            f"{item.get('attributed_revenue')} gasto {item.get('spend')} "
            f"ACOS {item.get('acos_percent')}%"
        )
    print("  maior ACOS (gasto e receita > 0):")
    with_acos = [
        item
        for item in profit.get("items") or []
        if item.get("acos_percent") is not None
        and Decimal(str(item.get("spend") or "0")) > 0
        and Decimal(str(item.get("attributed_revenue") or "0")) > 0
    ]
    for item in _top(with_acos, "acos_percent")[: args.top]:
        print(
            f"    {item.get('ad_id')} [{item.get('campaign_id')}] ACOS "
            f"{item.get('acos_percent')}% gasto {item.get('spend')} receita "
            f"{item.get('attributed_revenue')}"
        )

    print()
    print("PREVISÃO (guardas de histórico)")
    for metric, result in forecasts.items():
        print(f"  {metric}: {result.get('status')}")
        if result.get("reason"):
            print(f"    motivo: {result.get('reason')}")
        if result.get("status") == "ok":
            print(f"    pontos: {len(result.get('forecast') or [])} | modelo: "
                  f"{(result.get('model') or {}).get('label')}")
        for warning in result.get("warnings") or []:
            print(f"    aviso: {warning}")

    if args.json_out is not None:
        summary = {
            "workspace_id": args.workspace,
            "profile_id": args.profile,
            "period": {"from": args.date_from.isoformat(), "to": args.date_to.isoformat()},
            "ads_source": ads_source,
            "facts": len(ads),
            "period_facts": _period_facts(ads),
            "cockpit": {
                "status": cockpit.get("status"),
                "coverage_status": cockpit.get("coverage_status"),
                "currency_code": cockpit.get("currency_code"),
                "period": cockpit.get("period"),
                "data_as_of": cockpit.get("data_as_of"),
                "calculated_at": cockpit.get("calculated_at"),
                "kpis": kpis,
                "series": cockpit.get("series"),
                "observation": observation,
                "highlights": cockpit.get("highlights"),
                "funnel": cockpit.get("funnel"),
                "unavailable_components": cockpit.get("unavailable_components"),
                "warnings": cockpit.get("warnings"),
            },
            "profitability": {
                "status": profit.get("status"),
                "coverage_status": profit.get("coverage_status"),
                "ad_count": profit.get("ad_count"),
                "status_counts": profit.get("status_counts"),
                "total_spend": profit.get("total_spend"),
                "total_attributed_revenue": profit.get("total_attributed_revenue"),
                "items": profit.get("items"),
                "warnings": profit.get("warnings"),
                "unavailable_components": profit.get("unavailable_components"),
            },
            "forecasts": forecasts,
        }
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(
            json.dumps(summary, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )
        print()
        print(f"Resumo JSON: {args.json_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
