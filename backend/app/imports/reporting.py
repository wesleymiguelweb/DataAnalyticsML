"""Decision notes and safe downloadable bundles for validated offline analyses."""

from __future__ import annotations

import csv
import io
import json
import zipfile
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any


def build_decision_highlights(
    dataset_type: str,
    result: dict[str, Any],
    mapping: dict[str, str],
) -> list[dict[str, str]]:
    metrics = result.get("metrics", {})
    if dataset_type == "product_ads":
        reconciliation_status = result.get("reconciliation_status")
        reconciliation = (
            {
                "severity": "info",
                "title": "Totais reconciliados",
                "observation": "As linhas diárias conferem com a linha de controle do arquivo.",
                "decision_support": "Use os totais do relatório com a reconciliação indicada no manifesto.",
            }
            if reconciliation_status == "passed"
            else {
                "severity": "attention",
                "title": "Reconciliação independente indisponível",
                "observation": "O arquivo não trouxe uma linha de controle para conferir os totais.",
                "decision_support": "Quando possível, exporte também os totais de controle do mesmo período.",
            }
        )
        spend = Decimal(str(metrics.get("spend", "0")))
        revenue = Decimal(str(metrics.get("attributed_revenue", "0")))
        efficiency = (
            {
                "severity": "info",
                "title": "Eficiência de mídia",
                "observation": "ACOS e ROAS foram calculados sobre as somas de gasto e receita atribuída.",
                "decision_support": "Interprete-os como métricas de atribuição de Ads, não como lucro incremental.",
            }
            if spend > 0 and revenue > 0
            else {
                "severity": "attention",
                "title": "Eficiência de mídia incompleta",
                "observation": "Gasto ou receita atribuída é zero; uma ou ambas as razões ficam indisponíveis.",
                "decision_support": "Confira a cobertura e o período de atribuição antes de comparar campanhas.",
            }
        )
        granularity = (
            {
                "severity": "info",
                "title": "Identificadores de anúncio presentes",
                "observation": "O mapeamento inclui identificador de anúncio ou grupo.",
                "decision_support": "Use os registros normalizados para segmentar; recalcule razões a partir das somas.",
            }
            if mapping.get("ad_id") or mapping.get("ad_group_id")
            else {
                "severity": "attention",
                "title": "Detalhe por anúncio indisponível",
                "observation": "Nenhum ID de anúncio ou grupo foi mapeado neste arquivo.",
                "decision_support": "Não atribua os totais agregados a anúncios individuais.",
            }
        )
        return [
            reconciliation,
            efficiency,
            granularity,
            {
                "severity": "limitation",
                "title": "Margem não calculada por este relatório",
                "observation": "O arquivo de Ads não contém todos os componentes de margem nem a receita total do perfil.",
                "decision_support": "Combine dados compatíveis de vendas, custos e encargos antes de avaliar margem ou TACOS.",
            },
        ]

    missing_sku_rows = int(metrics.get("missing_sku_rows", 0))
    sku_highlight = (
        {
            "severity": "attention",
            "title": "Linhas sem SKU",
            "observation": f"{missing_sku_rows} linha(s) não podem ser atribuídas a um SKU.",
            "decision_support": "Resolva os SKUs antes de usar a distribuição por produto para decidir sortimento.",
        }
        if missing_sku_rows
        else {
            "severity": "info",
            "title": "Cobertura de SKU",
            "observation": "Todas as linhas validadas possuem SKU.",
            "decision_support": "A distribuição por SKU representa as linhas deste arquivo.",
        }
    )
    status_highlight = (
        {
            "severity": "attention",
            "title": "Status de pedidos ausente",
            "observation": "O status não foi mapeado; linhas canceladas ou devolvidas não foram identificadas.",
            "decision_support": "Confira status e devoluções antes de comparar valores com pagamentos ou receita líquida.",
        }
        if not mapping.get("order_status")
        else {
            "severity": "info",
            "title": "Status preservado",
            "observation": "O status foi mantido na análise; nenhum status foi excluído automaticamente.",
            "decision_support": "Aplique uma política explícita de status ao comparar períodos ou indicadores.",
        }
    )
    return [
        {
            "severity": "limitation",
            "title": "Valor de linhas não é lucro nem liquidação",
            "observation": "A soma representa os valores informados por item no arquivo.",
            "decision_support": "Concilie pagamentos, tarifas, frete, impostos e COGS antes de avaliar rentabilidade.",
        },
        sku_highlight,
        status_highlight,
        {
            "severity": "info",
            "title": "Ranking por SKU",
            "observation": "O ranking usa valor das linhas, não margem ou contribuição.",
            "decision_support": "Use-o para priorizar investigação de volume; não como ranking de lucro.",
        },
    ]


def _safe_csv_value(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    if value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
        return "'" + value
    return value


def _csv_bytes(headers: list[str], rows: list[list[Any]]) -> bytes:
    output = io.StringIO(newline="")
    writer = csv.writer(output, delimiter=";", lineterminator="\r\n")
    writer.writerow([_safe_csv_value(value) for value in headers])
    for row in rows:
        writer.writerow([_safe_csv_value(value) for value in row])
    return ("\ufeff" + output.getvalue()).encode("utf-8")


def _record_csv(records: list[dict[str, Any]], headers: list[str]) -> bytes:
    return _csv_bytes(headers, [[record.get(header) for header in headers] for record in records])


def _ads_daily_summary(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    days: dict[str, dict[str, Any]] = {}
    for record in records:
        day = record.get("date")
        if not day:
            continue
        aggregate = days.setdefault(
            str(day),
            {
                "date": str(day),
                "clicks": 0,
                "impressions": 0,
                "spend": Decimal(0),
                "attributed_revenue": Decimal(0),
                "attributed_orders": 0,
            },
        )
        aggregate["clicks"] += int(record["clicks"])
        aggregate["impressions"] += int(record["impressions"])
        aggregate["spend"] += Decimal(str(record["spend"]))
        aggregate["attributed_revenue"] += Decimal(str(record["attributed_revenue"]))
        aggregate["attributed_orders"] += int(record["attributed_orders"])

    rows = []
    for day in sorted(days):
        aggregate = days[day]
        spend = aggregate["spend"]
        revenue = aggregate["attributed_revenue"]
        rows.append(
            {
                **aggregate,
                "spend": str(spend),
                "attributed_revenue": str(revenue),
                "acos_percent": str(spend / revenue * 100) if revenue else None,
                "roas": str(revenue / spend) if spend else None,
            }
        )
    return rows


def build_analysis_export_archive(
    dataset_type: str,
    result: dict[str, Any],
    export_context: dict[str, Any],
) -> bytes:
    metrics = result.get("metrics", {})
    records = result.get("records", [])
    output = io.BytesIO()

    if dataset_type == "product_ads":
        summary_rows = [
            ["Cliques", metrics.get("clicks"), "cliques", "Cliques nas linhas diárias."],
            ["Impressões", metrics.get("impressions"), "impressões", "Impressões nas linhas diárias."],
            ["Gasto Ads", metrics.get("spend"), export_context.get("currency_code", "BRL"), "Gasto informado pela origem."],
            ["Receita atribuída", metrics.get("attributed_revenue"), export_context.get("currency_code", "BRL"), "Receita atribuída pelo relatório de Ads."],
            ["Contagem atribuída", metrics.get("attributed_orders"), "contagens", "Contagem informada pelo relatório de Ads; não equivale necessariamente a pedidos distintos."],
            ["ACOS", metrics.get("acos_percent"), "%", "Gasto dividido pela receita atribuída, calculado sobre somas."],
            ["ROAS", metrics.get("roas"), "x", "Receita atribuída dividida pelo gasto, calculado sobre somas."],
        ]
        record_headers = [
            "source_row", "date", "campaign_id", "ad_group_id", "ad_id", "clicks",
            "impressions", "spend", "attributed_revenue", "attributed_orders",
            "direct_attributed_revenue", "direct_attributed_orders",
            "indirect_attributed_revenue", "indirect_attributed_orders",
        ]
        daily = _ads_daily_summary(records)
        daily_headers = [
            "date", "clicks", "impressions", "spend", "attributed_revenue",
            "attributed_orders", "acos_percent", "roas",
        ]
        extra_files: dict[str, bytes] = {}
    elif dataset_type == "order_items":
        summary_rows = [
            ["Valor das linhas", metrics.get("line_revenue"), export_context.get("currency_code", "BRL"), "Valor informado por item; não representa liquidação ou lucro."],
            ["Pedidos distintos", metrics.get("order_count"), "pedidos", "Contagem de IDs distintos no arquivo."],
            ["Linhas de itens", metrics.get("line_count"), "linhas", "Linhas validadas."],
            ["Quantidade", metrics.get("quantity"), "unidades", "Soma das quantidades por item."],
            ["Valor médio por pedido", metrics.get("average_line_revenue_per_order"), export_context.get("currency_code", "BRL"), "Valor das linhas dividido por pedidos distintos."],
            ["Linhas sem SKU", metrics.get("missing_sku_rows"), "linhas", "Linhas que não podem ser atribuídas a produto."],
        ]
        record_headers = [
            "source_row", "order_id", "order_item_id", "order_date", "sku",
            "quantity", "line_amount", "currency_code", "order_status",
        ]
        daily = result.get("daily", [])
        daily_headers = ["date", "order_count", "quantity", "line_revenue"]
        extra_files = {
            "por_sku.csv": _record_csv(
                result.get("top_skus", []),
                ["sku", "line_count", "order_count", "quantity", "line_revenue"],
            ),
            "por_status.csv": _record_csv(
                result.get("status_breakdown", []),
                ["order_status", "order_count", "line_revenue"],
            ),
        }
    else:
        raise ValueError(f"Tipo de análise sem exportação suportada: {dataset_type}")

    highlights = result.get("decision_highlights", [])
    manifest = {
        "dataset_type": dataset_type,
        "generated_at": datetime.now(UTC).isoformat(),
        "status": result.get("status"),
        "persistence_status": result.get("persistence_status", "preview_only"),
        "source": result.get("lineage", {}),
        "export_context": export_context,
        "warnings": result.get("warnings", []),
        "decision_highlights": highlights,
        "files": [
            "resumo.csv",
            "dados_analisados.csv",
            "serie_temporal.csv",
            "pontos_para_decisao.csv",
            *extra_files.keys(),
        ],
    }

    with zipfile.ZipFile(output, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(
            "resumo.csv",
            _csv_bytes(["Indicador", "Valor", "Unidade", "Interpretação"], summary_rows),
        )
        archive.writestr(
            "dados_analisados.csv",
            _record_csv(records, record_headers),
        )
        archive.writestr(
            "serie_temporal.csv",
            _record_csv(daily, daily_headers),
        )
        archive.writestr(
            "pontos_para_decisao.csv",
            _csv_bytes(
                ["Prioridade", "Ponto", "Observação", "Uso na decisão"],
                [
                    [
                        item["severity"],
                        item["title"],
                        item["observation"],
                        item["decision_support"],
                    ]
                    for item in highlights
                ],
            ),
        )
        for name, content in extra_files.items():
            archive.writestr(name, content)
        archive.writestr(
            "manifesto.json",
            json.dumps(manifest, ensure_ascii=False, indent=2, default=str),
        )
        archive.writestr(
            "LEIA-ME.txt",
            (
                "Exportacao de uma analise validada em staging; nao e um lote persistido.\n"
                "Revise manifesto.json, avisos e pontos_para_decisao.csv antes de tomar decisoes.\n"
                "Valores de Ads sao de atribuicao; valores de itens sao valores brutos por linha.\n"
                "A exportacao nao representa lucro liquido, liquidacao financeira ou causalidade.\n"
            ),
        )

    return output.getvalue()
