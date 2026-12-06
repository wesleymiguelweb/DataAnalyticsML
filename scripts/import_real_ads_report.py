"""Importa o relatório real de Product Ads por anúncio para um banco local.

Exemplo (Windows/PowerShell):

    python scripts/import_real_ads_report.py `
      --xlsx samples/real/ads_por_anuncio_2026-11.xlsx `
      --db data/sqlite/real_nov_2026.db `
      --profile perfil_dataml_real `
      --data-source src_ml_ads_por_anuncio_2026_11 `
      --manifest data/sqlite/real_nov_2026_import.json `
      --reset

O arquivo original é lido em modo somente leitura. Nenhuma chamada ao Mercado
Livre é feita. O relatório é mensal e vira fato de período, nunca série diária.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.app.core.local_db import DEFAULT_DB_PATH, LocalStore  # noqa: E402
from backend.app.imports.ml_ads_report import (  # noqa: E402
    MlAdsReportError,
    import_ml_ads_report,
    parse_ml_ads_report,
)


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xlsx", required=True, type=Path)
    parser.add_argument("--db", required=True, type=Path)
    parser.add_argument("--workspace", default="ws_principal")
    parser.add_argument("--profile", default="perfil_dataml_real")
    parser.add_argument("--data-source", default="src_ml_ads_por_anuncio_2026_11")
    parser.add_argument("--currency", default="BRL")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--batch-id")
    parser.add_argument(
        "--include-zero-activity",
        action="store_true",
        help="Persiste também linhas sem impressões, cliques, gasto, receita e vendas.",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Apaga o banco de destino antes da importação (somente banco dedicado).",
    )
    return parser.parse_args()


def main() -> int:
    args = _parse_args()
    xlsx = args.xlsx.resolve()
    db_path = args.db.resolve()
    if not xlsx.exists():
        print(f"Arquivo não encontrado: {xlsx}", file=sys.stderr)
        return 2
    if args.reset:
        if db_path == DEFAULT_DB_PATH.resolve():
            print(
                "Recusa de segurança: --reset não é permitido no banco padrão do app. "
                "Use um banco dedicado para a amostra real.",
                file=sys.stderr,
            )
            return 2
        if db_path.exists():
            db_path.unlink()

    try:
        report = parse_ml_ads_report(xlsx)
    except MlAdsReportError as exc:
        print(f"Relatório inválido: {exc}", file=sys.stderr)
        return 1

    store = LocalStore(db_path)
    store.initialize()
    batch_id = args.batch_id or (
        f"ml_ads_{report.period_start.isoformat()}_{report.period_end.isoformat()}_"
        f"{report.file_sha256[:8]}"
    )
    result = import_ml_ads_report(
        store,
        report,
        workspace_id=args.workspace,
        profile_id=args.profile,
        data_source_id=args.data_source,
        currency=args.currency,
        import_batch_id=batch_id,
        include_zero_activity=args.include_zero_activity,
    )

    manifest = {
        "imported_at": datetime.now(timezone.utc).isoformat(),
        "source_file": xlsx.name,
        "file_sha256": result.file_sha256,
        "sheet_name": result.sheet_name,
        "workspace_id": args.workspace,
        "profile_id": args.profile,
        "data_source_id": args.data_source,
        "import_batch_id": batch_id,
        "period": {
            "from": result.period_start.isoformat(),
            "to": result.period_end.isoformat(),
        },
        "observation_grain": "period",
        "currency": args.currency,
        "currency_source": "parametro_informado_pelo_perfil",
        "attribution_window_days": None,
        "attribution_rule": None,
        "attribution_note": (
            "O relatório não declara janela nem regra de atribuição; o sistema não infere."
        ),
        "rows_total": result.rows_total,
        "rows_inserted": result.inserted,
        "rows_duplicate": result.duplicates,
        "rows_skipped_zero_activity": result.skipped_zero_activity,
        "include_zero_activity": args.include_zero_activity,
        "warnings": list(result.warnings),
        "database": str(db_path.relative_to(ROOT)) if db_path.is_relative_to(ROOT) else str(db_path),
    }
    if args.manifest is not None:
        args.manifest.parent.mkdir(parents=True, exist_ok=True)
        args.manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8",
        )

    print("Importação concluída")
    print(f"  arquivo: {xlsx.name}")
    print(f"  aba: {result.sheet_name}")
    print(f"  período: {result.period_start} a {result.period_end}")
    print(f"  linhas no relatório: {result.rows_total}")
    print(f"  inseridas: {result.inserted}")
    print(f"  duplicadas (preservadas): {result.duplicates}")
    print(f"  sem atividade ignoradas: {result.skipped_zero_activity}")
    print(f"  banco: {manifest['database']}")
    for warning in result.warnings:
        print(f"  aviso: {warning}")
    if args.manifest is not None:
        print(f"  manifesto: {args.manifest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
