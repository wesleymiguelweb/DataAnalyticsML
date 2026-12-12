"""Importação direta dos relatórios do Mercado Livre, sem mapear colunas à mão.

Sete relatórios são reconhecidos pelo cabeçalho, não pelo nome do arquivo (os outros conhecidos recebem
uma explicação de ``report_catalog``):

- ``ml_sales``: Vendas BR (Seller Center → Vendas → Exportar). Vira fatos ``order_items`` com a
  versão mais recente de cada item valendo quando exportações se sobrepõem.
- ``ml_ads``: relatório de Product Ads por anúncio (Mercado Ads → Exportar). Vira fatos de período
  em ``ads_metrics_daily``; um período que se sobrepõe a outro já publicado (sem ser idêntico) é
  recusado, porque somar os dois contaria o gasto duas vezes.
- ``ml_campaigns``: campanhas por semana e espaço (Mercado Ads → Relatórios → Campanhas).
- ``ml_campaign_summary``: relatório de campanha por período, com participação de impressões (perdidas por orçamento × classificação).
- ``ml_ads_sales``: vendas por publicidade (anúncio patrocinado × anúncio vendido, por campanha, num período). Mostra para
  onde vai a receita atribuída (próprio anúncio × outro anúncio da loja). A receita é conferida contra o relatório de
  campanha do mesmo período; períodos que se sobrepõem são recusados para não contar a receita em dobro.
- ``ml_traffic``: Métricas do desempenho dos seus produtos (visitas, intenção e vendas da conta por dia ou mês).
  Cada dia/mês vale pela exportação mais recente.
- ``ml_business_evolution``: Evolução do negócio (compradores novos × recorrentes, visitas, vendas e conversão por mês;
  composição por faixa de preço e tipo de comprador). Cada mês vale pela exportação mais recente.
- ``ml_listing_performance``: Métricas de desempenho dos seus anúncios (visitas e vendas por anúncio e variação, num
  período). Cada anúncio e variação vale pela exportação mais recente do mesmo período.

O fluxo é sempre prévia → confirmação. A prévia não grava nada e mostra o que foi reconhecido,
o período tirado dos dados, os totais, o que vai para quarentena e o que muda na base.

Base tratada como Tabela do Excel sem o título: quando o arquivo é reconhecido mas falta o período (ou o dia da
captura da planilha de preços), a prévia responde ``needs`` em vez de recusar, e a tela pergunta ao vendedor. O valor
informado vai junto na publicação e fica registrado no manifesto do lote (``period_source = informed``).
"""

from __future__ import annotations

import dataclasses
import hashlib
import json
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from backend.app.core.local_db import LocalStore
from backend.app.imports import (
    base_profile,
    ml_ads_sales_report,
    ml_business_report,
    ml_campaign_report,
    ml_campaign_summary_report,
    ml_listing_performance_report,
    ml_listing_prices_report,
    ml_sales_report,
    ml_traffic_report,
    report_catalog,
)
from backend.app.imports.ml_ads_report import (
    MlAdsReport,
    MlAdsReportError,
    import_ml_ads_report,
    parse_ml_ads_workbook,
)
from backend.app.imports.report_hints import HintError, InputNeeded, ReportHints
from backend.app.semantic import glossary

KINDS = ("ml_sales", "ml_ads", "ml_ads_sales", "ml_campaigns", "ml_campaign_summary", "ml_traffic",
         "ml_listing_performance", "ml_business_evolution", "ml_listing_prices")
ADS_PERIOD_NOTE = (
    "Gasto e receita atribuída vêm por anúncio e campanha, para o período inteiro do relatório. "
    "Telas com recorte menor que esse período não usam este relatório (o gasto não é repartido por dia)."
)
MAX_BYTES = ml_sales_report.MAX_BYTES


class MlReportError(ValueError):
    """Arquivo não reconhecido ou publicação recusada."""


# Erros de leitura de cada relatório: a rota devolve 422 com a mensagem, nunca 500.
READ_ERRORS: tuple[type[Exception], ...] = (
    MlReportError, ml_sales_report.MlSalesReportError, ml_campaign_report.MlCampaignReportError,
    ml_campaign_summary_report.MlCampaignSummaryError,
    ml_traffic_report.MlTrafficReportError, ml_listing_performance_report.MlListingPerformanceError, MlAdsReportError,
    ml_business_report.MlBusinessReportError, ml_listing_prices_report.MlListingPricesError,
    ml_ads_sales_report.MlAdsSalesError, InputNeeded, HintError,
)


def _ratio(numerator: Decimal, denominator: Decimal) -> str | None:
    return None if denominator == 0 else str((numerator / denominator).quantize(Decimal("0.0001")))


def _parse_ads(content: bytes, file_name: str) -> MlAdsReport | None:
    try:
        return parse_ml_ads_workbook(content, file_name=file_name)
    except (MlAdsReportError, ValueError, KeyError):
        return None


def detect(content: bytes, file_name: str) -> str | None:
    if ml_sales_report.detect(content, file_name):
        return "ml_sales"
    if ml_ads_sales_report.detect(content, file_name):  # só olha as primeiras linhas: antes da leitura inteira do Ads
        return "ml_ads_sales"
    if file_name.lower().endswith((".xlsx", ".xlsm")) and _parse_ads(content, file_name) is not None:
        return "ml_ads"
    if ml_campaign_report.detect(content, file_name):
        return "ml_campaigns"
    if ml_campaign_summary_report.detect(content, file_name):
        return "ml_campaign_summary"
    if ml_traffic_report.detect(content, file_name):
        return "ml_traffic"
    if ml_listing_performance_report.detect(content, file_name):
        return "ml_listing_performance"
    if ml_business_report.detect(content, file_name):
        return "ml_business_evolution"
    if ml_listing_prices_report.detect(content, file_name):
        return "ml_listing_prices"
    return None


def unrecognized(content: bytes, file_name: str) -> dict[str, Any]:
    """Resposta para arquivo que não é publicado: diz o que ele é (quando conhecido) e quais relatórios são lidos."""
    known = report_catalog.identify(content, file_name)
    supported = [item["label"] for item in report_catalog.SUPPORTED]
    if known:
        return {"detected": None, "recognized_as": known["label"], "recognized_id": known["id"],
                "recognized_status": known["status"], "message": known["message"], "supported": supported}
    return {
        "detected": None, "recognized_as": None, "recognized_status": None,
        "message": ("Arquivo não reconhecido como relatório do Mercado Livre. Os relatórios lidos direto são: "
                    + "; ".join(supported) + ". Para outra planilha, use a importação com mapeamento de colunas."),
        "supported": supported,
    }


def _traffic_check(store: LocalStore, workspace_id: str, profile_id: str,
                   report: ml_traffic_report.TrafficReport) -> dict[str, Any] | None:
    """Confere vendas brutas e unidades por dia contra o relatório de Vendas já publicado (mesmos dias)."""
    if report.grain != "day":
        return None
    days = {r["period_date"]: r for r in report.rows if r.get("gross") is not None}
    if not days:
        return None
    lines = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=min(days), date_to=max(days))
    if not lines:
        return {"days_compared": 0, "message": "Sem vendas publicadas nesses dias para conferir."}
    sales_range = store.get_order_lines_date_range(workspace_id, profile_id) or {}
    first, last = str(sales_range.get("from") or "")[:10], str(sales_range.get("to") or "")[:10]
    gross: dict[str, Decimal] = {}
    for line in lines:
        day = str(line["order_date"])[:10]
        gross[day] = gross.get(day, Decimal(0)) + Decimal(str(line.get("line_amount") or 0))
    compared = [d for d in sorted(days) if first <= d < last]  # o último dia do relatório de Vendas pode estar incompleto
    diffs = {d: Decimal(days[d]["gross"]) - gross.get(d, Decimal(0)) for d in compared}
    matching = [d for d, diff in diffs.items() if abs(diff) <= Decimal("0.05")]
    worst = max(diffs.items(), key=lambda item: abs(item[1])) if diffs else None
    return {
        "days_compared": len(compared),
        "days_matching": len(matching),
        "worst_day": None if worst is None else {"date": worst[0], "difference": str(worst[1])},
        "message": (f"Vendas brutas conferem com o relatório de Vendas em {len(matching)} de {len(compared)} dias."
                    if compared else "Os dias deste relatório ficam fora do período de Vendas publicado."),
    }


def _ads_summary(report: MlAdsReport) -> dict[str, Any]:
    active = [row for row in report.rows if row.has_activity]
    spend = sum((row.spend for row in active), Decimal(0))
    revenue = sum((row.attributed_revenue for row in active), Decimal(0))
    return {
        "detected": "ml_ads",
        "label": "Product Ads por anúncio (Mercado Ads)",
        "file_name": report.file_name,
        "file_hash": report.file_sha256,
        "sheet": report.sheet_name,
        "currency_code": "BRL",
        "period": {"from": report.period_start.isoformat(), "to": report.period_end.isoformat()},
        "periods": [{"from": start.isoformat(), "to": end.isoformat()} for start, end in report.periods],
        "rows_read": report.total_rows,
        "rows_valid": len(active),
        "rows_without_activity": report.total_rows - len(active),
        "rows_quarantined": 0,
        "campaigns": len({row.campaign for row in active}),
        "ads": len({row.ad_id for row in active}),
        "impressions": sum(row.impressions for row in active),
        "clicks": sum(row.clicks for row in active),
        "orders": sum(row.total_orders for row in active),
        "spend": str(spend),
        "attributed_revenue": str(revenue),
        "acos_percent": _ratio(spend * 100, revenue),
        "roas": _ratio(revenue, spend),
        "warnings": [*report.notes, ADS_PERIOD_NOTE],
    }


def _classify_many(published: list[dict[str, Any]], spans: list[tuple[str, str]]) -> dict[str, Any]:
    """A classificação de ``_classify_periods`` para todos os períodos de um arquivo (o export mensal traz vários).

    Basta um bloco idêntico ou sobreposto para o arquivo inteiro ser tratado assim: os fatos entram juntos, nunca pela
    metade. Os períodos repetidos entre blocos são contados uma vez.
    """
    identical: list[dict[str, Any]] = []
    superseded: list[dict[str, Any]] = []
    overlapping: list[dict[str, Any]] = []
    for start, end in spans:
        found = _classify_periods(published, start, end)
        for bucket, key in ((identical, "identical"), (superseded, "superseded"), (overlapping, "overlapping")):
            for period in found[key]:
                if period not in bucket:
                    bucket.append(period)
    return {"identical": identical, "superseded": superseded, "overlapping": overlapping}


def _ads_overlap(store: LocalStore, workspace_id: str, profile_id: str,
                 periods: list[tuple[str, str]]) -> dict[str, Any]:
    """Classifica cada período do arquivo contra os relatórios de Ads já publicados."""
    return _classify_many(store.list_ads_report_periods(workspace_id, profile_id), periods)


def _ads_sales_overlap(store: LocalStore, workspace_id: str, profile_id: str,
                       periods: list[tuple[str, str]]) -> dict[str, Any]:
    """O mesmo para as vendas por publicidade: a receita de períodos que se sobrepõem seria contada em dobro."""
    return _classify_many(store.list_fact_periods(workspace_id, profile_id, "ml_ads_sales"), periods)


def _ads_sales_replaced(overlap: dict[str, Any]) -> list[dict[str, Any]]:
    """Versões anteriores que a nova publicação substitui por inteiro.

    O mesmo período é uma nova versão do mesmo relatório (o Mercado Livre revisa a atribuição de períodos fechados, e uma
    campanha renomeada vira outra chave: manter as duas contaria a receita em dobro). O mesmo mês em andamento mais
    curto (01–07/12 → 01–14/12) também sai. Qualquer outra sobreposição é recusada, não substituída.
    """
    found: list[dict[str, Any]] = []
    for period in [*overlap["identical"], *overlap["superseded"]]:
        found.append({"from": period["period_start"], "to": period["period_end"],
                      "batch_ids": [b for b in str(period.get("batch_ids") or period.get("batch_id") or "").split(",") if b]})
    return found


def _classify_periods(periods: list[dict[str, Any]], start: str, end: str) -> dict[str, Any]:
    """Classifica os períodos já publicados em relação ao novo.

    - ``identical``: mesmo período (republicar não duplica);
    - ``superseded``: mesmo início e fim anterior, dentro do mesmo mês — é o acompanhamento do mês em
      andamento (01–07/12 e depois 01–14/12). O mais curto é revertido e o novo entra no lugar;
    - ``overlapping``: qualquer outra sobreposição, recusada para não contar o valor em dobro.
    """
    same = [p for p in periods if p["period_start"] == start and p["period_end"] == end]
    superseded = [
        p for p in periods
        if p["period_start"] == start and p["period_end"] < end and p["period_start"][:7] == end[:7]
        and str(p.get("batch_id") or "").startswith("batch-")
    ]
    overlapping = [
        p for p in periods
        if not (p["period_end"] < start or p["period_start"] > end) and p not in same and p not in superseded
    ]
    return {"identical": same, "superseded": superseded, "overlapping": overlapping}


SALES_CHECK_TOLERANCE = Decimal("0.05")


def _ads_sales_check(store: LocalStore, workspace_id: str, profile_id: str,
                     report: ml_ads_sales_report.AdsSalesReport) -> dict[str, Any]:
    """Receita por campanha deste arquivo contra a do relatório de campanha publicado para o mesmo período.

    As duas são a receita atribuída pelo Mercado Ads: se o relatório está completo, os totais batem. Diferença não é
    erro de leitura: mostra onde o Mercado Livre não separou a venda por anúncio (ou o arquivo foi filtrado).
    """
    start, end = report.period_start.isoformat(), report.period_end.isoformat()
    spans = {(s.isoformat(), e.isoformat()) for s, e in report.periods} or {(start, end)}
    where = f"de {start} a {end}" if len(spans) <= 1 else f"de {start} a {end}, em {len(spans)} períodos"
    aliases = store.campaign_aliases(workspace_id, profile_id)
    mine: dict[str, Decimal] = {}
    for row in report.rows:
        name = store.canonical_campaign(aliases, row["campaign_name"])
        mine[name] = mine.get(name, Decimal(0)) + Decimal(row["revenue"])
    published = [r for r in store.list_campaign_summary_weeks(workspace_id, profile_id, start, end)
                 if (r["week_from"], r["week_to"]) in spans]
    if not published:
        return {"status": "sem_base", "campaigns_compared": 0, "campaigns_matching": 0,
                "message": f"Ainda não há relatório de campanha {where} publicado para conferir a receita. "
                           "Publique-o para ver se os totais batem."}
    theirs: dict[str, Decimal] = {}
    for row in published:
        theirs[row["campaign_name"]] = theirs.get(row["campaign_name"], Decimal(0)) + Decimal(row["revenue"])
    compared = sorted(set(mine) & set(theirs))
    gaps = {name: mine[name] - theirs[name] for name in compared}
    matching = [name for name in compared
                if abs(gaps[name]) <= max(SALES_CHECK_TOLERANCE, theirs[name] * Decimal("0.0001"))]
    only_file = sorted(set(mine) - set(theirs))
    only_report = sorted(set(theirs) - set(mine))
    worst = max(gaps.items(), key=lambda item: abs(item[1])) if gaps else None
    total_file, total_report = sum(mine.values(), Decimal(0)), sum(theirs.values(), Decimal(0))
    ok = len(matching) == len(compared) and not only_file and not only_report
    if ok:
        message = (f"A receita por campanha confere com o relatório de campanha {where}: "
                   f"{len(matching)} de {len(compared)} campanhas iguais.")
    else:
        parts = [f"{len(matching)} de {len(compared)} campanhas conferem com o relatório de campanha"]
        if only_report:
            parts.append(f"{len(only_report)} campanha(s) do relatório de campanha não aparecem neste arquivo")
        if only_file:
            parts.append(f"{len(only_file)} campanha(s) deste arquivo não estão no relatório de campanha")
        message = "; ".join(parts) + "."
    return {
        "status": "confere" if ok else "diverge",
        "campaigns_compared": len(compared), "campaigns_matching": len(matching),
        "revenue_file": str(total_file), "revenue_campaign_report": str(total_report),
        "difference": str(total_file - total_report),
        "campaigns_only_in_file": only_file, "campaigns_only_in_campaign_report": only_report,
        "worst": None if worst is None else {"campaign": worst[0], "difference": str(worst[1])},
        "message": message,
    }


AD_TOTALS = ("spend", "attributed_revenue", "impressions", "clicks", "orders")


def _same_content_batch(store: LocalStore, workspace_id: str, identical: list[dict[str, Any]],
                        summary: dict[str, Any]) -> str | None:
    """Lote já publicado do mesmo período com os mesmos totais (gasto, receita, impressões, cliques, pedidos).

    É o caso de exportar de novo o mesmo período e receber outro arquivo (outro formato de data, outra hora de
    exportação) com o mesmo conteúdo: publicar não muda nada, então não há o que bloquear nem o que substituir.
    """
    for period in identical:
        batch = store.get_import_batch(str(period.get("batch_id") or ""), workspace_id)
        if not batch or batch.get("status") != "active":
            continue
        try:
            totals = json.loads(batch.get("manifest") or "{}").get("totals") or {}
        except (TypeError, ValueError):
            continue
        if all(str(totals.get(k)) == str(summary.get(k)) for k in AD_TOTALS):
            return str(batch["batch_id"])
    return None


def _hint_tag(source: str, informed: str) -> str:
    """Valor informado entra na identidade do lote: corrigir o período e publicar de novo não vira "já publicado"."""
    return f"|informado={informed}" if source == "informed" else ""


def _profile(report: Any) -> dict[str, Any]:
    """Perfil (info + describe) das linhas tratadas de qualquer relatório: vai na prévia e no manifesto do lote."""
    if isinstance(report, MlAdsReport):
        rows: list[dict[str, Any]] = [dataclasses.asdict(row) for row in report.rows]
    else:
        rows = list(getattr(report, "records", None) or getattr(report, "rows", []))
    merged = len(getattr(report, "merged", {})) + sum(int(r.get("duplicate_rows") or 0) for r in rows)
    quarantined = len(getattr(report, "quarantine", []))
    personal = {name: "dado do comprador: nunca é lido" for name in getattr(report, "personal_columns", [])}
    return base_profile.profile(
        rows, columns_read=getattr(report, "columns_read", None), file_columns=getattr(report, "file_columns", None),
        rows_read=getattr(report, "rows_read", None) or None, rows_quarantined=quarantined, rows_merged=merged,
        ignore_reason=personal, columns_used=getattr(report, "columns_used", None),
    )


def preview(content: bytes, file_name: str, store: LocalStore, workspace_id: str, profile_id: str,
            hints: ReportHints | None = None) -> dict[str, Any]:
    kind = detect(content, file_name)
    if kind is None:
        return unrecognized(content, file_name)
    source = glossary.load().source_for_kind(kind)
    named = {"label": source.nome, "label_description": source.descricao, "export_path": source.onde_exportar}
    try:
        result = _preview(kind, content, file_name, store, workspace_id, profile_id, hints)
    except InputNeeded as need:
        return {"detected": kind, **named, "file_name": file_name, "needs": [need.need], "message": str(need),
                "warnings": []}
    return {**result, **named}  # o mesmo nome do glossário em todas as telas


def _preview(kind: str, content: bytes, file_name: str, store: LocalStore, workspace_id: str, profile_id: str,
             hints: ReportHints | None) -> dict[str, Any]:
    if kind == "ml_ads_sales":
        pairs = ml_ads_sales_report.parse(content, file_name)
        result = ml_ads_sales_report.summary(pairs)
        result["profile"] = _profile(pairs)
        result["check_against_campaigns"] = _ads_sales_check(store, workspace_id, profile_id, pairs)
        start, end = pairs.period_start.isoformat(), pairs.period_end.isoformat()
        spans = [(s.isoformat(), e.isoformat()) for s, e in pairs.periods]
        overlap = _ads_sales_overlap(store, workspace_id, profile_id, spans)
        result["changes"] = {
            "replaces_periods": [{"from": p["from"], "to": p["to"]} for p in _ads_sales_replaced(overlap)],
            "conflicting_periods": [{"from": p["period_start"], "to": p["period_end"], "source": p["data_source_id"]}
                                    for p in overlap["overlapping"]],
            "rule": "O relatório do mesmo período vale pela versão desta exportação (ela substitui a anterior por "
                    "inteiro, inclusive se a campanha mudou de nome). Períodos que se sobrepõem são recusados: a mesma "
                    "receita seria contada em dobro.",
        }
        if overlap["overlapping"]:
            periods = ", ".join(f"{p['period_start']}–{p['period_end']}" for p in overlap["overlapping"])
            result["blocking"] = (
                f"Já há vendas por publicidade em {periods}. Publicar {start}–{end} contaria a receita em dobro. "
                "Reverta o lote anterior em Dados › Configurações › Acesso, backup e lotes ou exporte um período que não se sobreponha."
            )
        return result
    if kind == "ml_traffic":
        traffic = ml_traffic_report.parse(content, file_name, hints)
        result = ml_traffic_report.summary(traffic)
        result["profile"] = _profile(traffic)
        check = _traffic_check(store, workspace_id, profile_id, traffic)
        result["check_against_sales"] = check
        if check and check.get("days_compared") and check["days_matching"] == check["days_compared"]:
            result["warnings"] = [w.replace("foram lidos como R$", "foram lidos como R$ (conferidos contra o relatório de Vendas)")
                                  for w in result["warnings"]]
        result["changes"] = {"rule": "Cada dia (ou mês) já publicado é substituído pela versão desta exportação."}
        return result
    if kind == "ml_listing_prices":
        prices = ml_listing_prices_report.parse(content, file_name, hints)
        result = ml_listing_prices_report.summary(prices)
        result["profile"] = _profile(prices)
        result["changes"] = {
            "rule": "Cada planilha é um retrato do dia da captura e fica guardada ao lado das anteriores (histórico de "
                    "preço). A mesma captura publicada de novo não duplica. O app nunca altera preço no Mercado Livre."
        }
        return result
    if kind == "ml_business_evolution":
        business = ml_business_report.parse(content, file_name)
        result = ml_business_report.summary(business)
        result["profile"] = _profile(business)
        result["changes"] = {
            "rule": "Cada mês já publicado é substituído pela versão desta exportação; mês incompleto não substitui um "
                    "completo. Faixa de preço e tipo de comprador de períodos diferentes ficam lado a lado, sem somar.",
        }
        return result
    if kind == "ml_listing_performance":
        listings = ml_listing_performance_report.parse(content, file_name, hints)
        result = ml_listing_performance_report.summary(listings, today=datetime.now(UTC).date())
        result["profile"] = _profile(listings)
        result["changes"] = {
            "rule": "Cada anúncio e variação do mesmo período já publicado é substituído pela versão desta exportação. "
                    "Períodos diferentes ficam lado a lado e nunca são somados.",
        }
        return result
    if kind == "ml_campaigns":
        campaigns = ml_campaign_report.parse(content, file_name)
        result = ml_campaign_report.summary(campaigns)
        result["profile"] = _profile(campaigns)
        result["changes"] = {"rule": "Semanas já publicadas da mesma campanha e espaço são substituídas por esta versão."}
        return result
    if kind == "ml_campaign_summary":
        summary_report = ml_campaign_summary_report.parse(content, file_name)
        result = ml_campaign_summary_report.summary(summary_report)
        result["profile"] = _profile(summary_report)
        result["changes"] = {"rule": "Períodos já publicados da mesma campanha são substituídos por esta versão. "
                                     "Reexportar o mesmo relatório não duplica nada."}
        return result
    if kind == "ml_sales":
        report = ml_sales_report.parse(content, file_name)
        result = ml_sales_report.summary(report)
        result["profile"] = _profile(report)
        period = report.period
        if period:
            existing = store.existing_order_item_keys(workspace_id, profile_id, period[0].isoformat(), period[1].isoformat())
            keys = {f"{r['order_id']}|{r['order_item_id']}" for r in report.records}
            result["changes"] = {
                "new_items": len(keys - existing),
                "updated_items": len(keys & existing),
                "rule": "Itens já publicados são substituídos pela versão deste arquivo (status e valores mais recentes).",
            }
        return result
    ads = _parse_ads(content, file_name)
    assert ads is not None
    result = _ads_summary(ads)
    result["profile"] = _profile(ads)
    start, end = ads.period_start.isoformat(), ads.period_end.isoformat()
    spans = [(p.isoformat(), q.isoformat()) for p, q in ads.periods]
    overlap = _ads_overlap(store, workspace_id, profile_id, spans)
    _, same_file = _batch_id(store, workspace_id, profile_id, "ml_ads", ads.file_sha256, "ml_ads_por_anuncio/v1")
    result["changes"] = {
        "already_published_same_period": bool(overlap["identical"]),
        "same_file_already_published": same_file,
        "replaces_periods": [{"from": p["period_start"], "to": p["period_end"]} for p in overlap["superseded"]],
        "conflicting_periods": [
            {"from": p["period_start"], "to": p["period_end"], "source": p["data_source_id"]}
            for p in overlap["overlapping"]
        ],
        "rule": "Períodos de Ads não podem se sobrepor: o mesmo gasto seria contado duas vezes.",
    }
    if same_file:
        return result  # o mesmo arquivo de novo é idempotente: nada a bloquear
    same_content = None if overlap["overlapping"] else _same_content_batch(store, workspace_id, overlap["identical"], result)
    result["changes"]["same_content_already_published"] = same_content is not None
    if same_content is not None:
        result["warnings"] = [*result.get("warnings", []),
                              (f"Este arquivo tem o mesmo conteúdo do relatório de Ads já publicado para {start}–{end} "
                               "(mesmo gasto, receita, impressões, cliques e pedidos). Publicar não muda nada.")]
        return result
    if overlap["overlapping"] or overlap["identical"]:
        periods = ", ".join(f"{p['period_start']}–{p['period_end']}" for p in overlap["overlapping"] + overlap["identical"])
        result["blocking"] = (
            f"Já há Ads publicados em {periods}. Publicar {start}–{end} contaria gasto em dobro. "
            "Reverta o lote anterior em Dados › Configurações › Acesso, backup e lotes ou exporte um período que não se sobreponha."
        )
    return result


def _batch_id(store: LocalStore, workspace_id: str, profile_id: str, kind: str, file_hash: str, version: str) -> tuple[str, bool]:
    base = "batch-" + hashlib.sha256(f"{workspace_id}|{profile_id}|{kind}|{version}|{file_hash}".encode()).hexdigest()[:16]
    existing = store.get_import_batch(base, workspace_id)
    if existing and existing["status"] == "active":
        return base, True
    if existing:
        # O mesmo arquivo foi publicado e revertido: nova versão do lote, sem reaproveitar os fatos antigos.
        return f"{base}-{uuid.uuid4().hex[:6]}", False
    return base, False


def commit(
    store: LocalStore, content: bytes, file_name: str, *, workspace_id: str, profile_id: str, principal_id: str,
    hints: ReportHints | None = None,
) -> dict[str, Any]:
    kind = detect(content, file_name)
    if kind is None:
        raise MlReportError(unrecognized(content, file_name)["message"])
    committed_at = datetime.now(UTC).isoformat()
    if kind == "ml_ads_sales":
        return _commit_ads_sales(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)
    if kind == "ml_traffic":
        return _commit_traffic(store, content, file_name, workspace_id, profile_id, principal_id, committed_at, hints)
    if kind == "ml_business_evolution":
        return _commit_business(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)
    if kind == "ml_listing_prices":
        return _commit_listing_prices(store, content, file_name, workspace_id, profile_id, principal_id, committed_at,
                                      hints)
    if kind == "ml_listing_performance":
        return _commit_listing_performance(store, content, file_name, workspace_id, profile_id, principal_id,
                                           committed_at, hints)
    if kind == "ml_sales":
        return _commit_sales(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)
    if kind == "ml_campaigns":
        return _commit_campaigns(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)
    if kind == "ml_campaign_summary":
        return _commit_campaign_summary(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)
    return _commit_ads(store, content, file_name, workspace_id, profile_id, principal_id, committed_at)


def _audit(principal_id: str, batch_id: str, kind: str, rows: int) -> dict[str, Any]:
    return {
        "audit_id": str(uuid.uuid4()), "principal": principal_id, "action": "import.commit",
        "entity_type": "import_batch", "entity_id": batch_id,
        "after": {"dataset_type": kind, "rows_valid": rows}, "reason": "relatorio_mercado_livre",
    }


def _commit_sales(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = ml_sales_report.parse(content, file_name)
    if not report.records:
        raise MlReportError("Nenhuma venda legível no arquivo; nada foi publicado.")
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_sales", report.file_hash, ml_sales_report.SOURCE_VERSION)
    summary = ml_sales_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_sales", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "rows_quarantined": current.get("rows_quarantined"),
                "period": summary["period"]}
    data_source_id = f"src-ml-vendas-{profile_id}"
    manifest = {
        "kind": "ml_sales", "source_version": ml_sales_report.SOURCE_VERSION, "file_name": file_name,
        "file_hash": report.file_hash, "sheet_or_table": report.sheet, "header_row": report.header_row,
        "mapping": summary["mapping"], "mapping_version": ml_sales_report.SOURCE_VERSION,
        "currency_code": report.currency, "period": summary["period"], "workspace_id": workspace_id,
        "profile_id": profile_id, "data_source_id": data_source_id, "write_mode": "upsert_por_item",
        "reconciliation": summary["reconciliation"], "warnings": summary["warnings"], "committed_at": committed_at,
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": "order_item", "entity_id": record["order_id"],
         "fact_date": record["order_date"], "source_row": record["source_row"],
         "payload": {**record, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for record in report.records
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="order_items", file_hash=report.file_hash, rows_total=report.rows_read,
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_sales", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_sales", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_ads(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = _parse_ads(content, file_name)
    if report is None:
        raise MlReportError("Relatório de Ads ilegível.")
    start, end = report.period_start.isoformat(), report.period_end.isoformat()
    spans = [(p.isoformat(), q.isoformat()) for p, q in report.periods]
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_ads", report.file_sha256, "ml_ads_por_anuncio/v1")
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_ads", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": {"from": start, "to": end}}
    overlap = _ads_overlap(store, workspace_id, profile_id, spans)
    same_content = None if overlap["overlapping"] else _same_content_batch(
        store, workspace_id, overlap["identical"], _ads_summary(report))
    if same_content is not None:
        current = store.get_import_batch(same_content, workspace_id) or {}
        return {"batch_id": same_content, "kind": "ml_ads", "status": "active", "idempotent": True,
                "same_content": True, "rows_valid": current.get("rows_valid"), "period": {"from": start, "to": end}}
    if overlap["overlapping"] or overlap["identical"]:
        periods = ", ".join(f"{p['period_start']}–{p['period_end']}" for p in overlap["overlapping"] + overlap["identical"])
        raise MlReportError(
            f"Já há Ads publicados em {periods}. Publicar {start}–{end} contaria gasto em dobro. "
            "Reverta o lote anterior em Dados › Configurações › Acesso, backup e lotes ou exporte um período que não se sobreponha."
        )
    data_source_id = f"src-{batch_id.removeprefix('batch-')}"
    summary = _ads_summary(report)
    manifest = {
        "kind": "ml_ads", "source_version": "ml_ads_por_anuncio/v1", "file_name": file_name,
        "file_hash": report.file_sha256, "sheet_or_table": report.sheet_name, "period": {"from": start, "to": end},
        "periods": summary["periods"],
        "workspace_id": workspace_id, "profile_id": profile_id, "data_source_id": data_source_id,
        "write_mode": "append_periodos_nao_sobrepostos", "warnings": summary["warnings"], "committed_at": committed_at,
        "totals": {k: summary[k] for k in ("spend", "attributed_revenue", "impressions", "clicks", "orders")},
        "profile": _profile(report),
    }
    # O lote é registrado antes dos fatos para a leitura de Ads já respeitar o status dele.
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_ads_period", file_hash=report.file_sha256, rows_total=report.total_rows,
        rows_valid=summary["rows_valid"], rows_quarantined=0, committed_at=committed_at, manifest=manifest,
        facts=[], quarantine=[], audit=_audit(principal_id, batch_id, "ml_ads", summary["rows_valid"]),
    )
    result = import_ml_ads_report(
        store, report, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        import_batch_id=batch_id,
    )
    # Só depois de o novo estar gravado: o relatório mais curto do mesmo mês sai (os dados saem, o registro fica;
    # ADR 0019).
    replaced = []
    for previous in overlap["superseded"]:
        store.rollback_import_batch(
            str(previous["batch_id"]), workspace_id,
            f"Substituído pelo relatório de Ads {start}–{end}, que amplia o mesmo mês.",
        )
        replaced.append({"from": previous["period_start"], "to": previous["period_end"]})
    return {"batch_id": batch_id, "kind": "ml_ads", "status": "active", "idempotent": False,
            "rows_valid": result.inserted, "rows_quarantined": 0, "duplicates": result.duplicates,
            "period": {"from": start, "to": end}, "replaced": replaced, "warnings": list(result.warnings)}


def _commit_ads_sales(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = ml_ads_sales_report.parse(content, file_name)
    if not report.rows:
        raise MlReportError("Nenhuma linha de vendas por publicidade legível no arquivo; nada foi publicado.")
    start, end = report.period_start.isoformat(), report.period_end.isoformat()
    spans = [(s.isoformat(), e.isoformat()) for s, e in report.periods]
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_ads_sales", report.file_hash,
                                     ml_ads_sales_report.SOURCE_VERSION)
    summary = ml_ads_sales_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_ads_sales", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    overlap = _ads_sales_overlap(store, workspace_id, profile_id, spans)
    if overlap["overlapping"]:
        periods = ", ".join(f"{p['period_start']}–{p['period_end']}" for p in overlap["overlapping"])
        raise MlReportError(
            f"Já há vendas por publicidade em {periods}. Publicar {start}–{end} contaria a receita em dobro. "
            "Reverta o lote anterior em Dados › Configurações › Acesso, backup e lotes ou exporte um período que não se sobreponha."
        )
    data_source_id = f"src-ml-vendas-publicidade-{profile_id}"
    check = _ads_sales_check(store, workspace_id, profile_id, report)
    manifest = {
        "kind": "ml_ads_sales", "source_version": ml_ads_sales_report.SOURCE_VERSION, "file_name": file_name,
        "file_hash": report.file_hash, "sheet_or_table": report.sheet, "period": summary["period"],
        "periods": summary["periods"],
        "workspace_id": workspace_id, "profile_id": profile_id, "data_source_id": data_source_id,
        "write_mode": "upsert_por_campanha_patrocinado_vendido_periodo", "warnings": summary["warnings"],
        "committed_at": committed_at, "totals": {k: summary[k] for k in ("orders", "attributed_revenue")},
        "check_against_campaigns": {k: check.get(k) for k in ("status", "campaigns_compared", "campaigns_matching",
                                                              "revenue_file", "revenue_campaign_report", "difference")},
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": ml_ads_sales_report.GRAIN,
         "entity_id": f"{row['campaign_name']}::{row['sponsored_id']}", "fact_date": row["period_end"],
         "source_row": row["source_row"],
         # workspace e perfil no fato: é com eles que a leitura aplica o nome atual de uma campanha renomeada.
         "payload": {**row, "workspace_id": workspace_id, "profile_id": profile_id,
                     "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in report.rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_ads_sales", file_hash=report.file_hash, rows_total=report.rows_read,
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_ads_sales", len(facts)),
    )
    # Só depois de o novo estar gravado: a versão anterior do mesmo período (ou o mês em andamento mais curto) sai.
    # Os dados saem, o registro do lote fica (ADR 0019).
    replaced = []
    for previous in _ads_sales_replaced(overlap):
        for old_batch in previous["batch_ids"]:
            if old_batch != batch_id:
                store.rollback_import_batch(
                    old_batch, workspace_id,
                    f"Substituído pelas vendas por publicidade {start}–{end}, que trazem a versão mais recente do período.",
                )
        replaced.append({"from": previous["from"], "to": previous["to"]})
    return {"batch_id": batch_id, "kind": "ml_ads_sales", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "replaced": replaced, "warnings": summary["warnings"]}


def _commit_campaigns(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = ml_campaign_report.parse(content, file_name)
    if not report.rows:
        raise MlReportError("Nenhuma linha de campanha legível no arquivo; nada foi publicado.")
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_campaigns", report.file_hash,
                                     ml_campaign_report.SOURCE_VERSION)
    summary = ml_campaign_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_campaigns", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-campanhas-{profile_id}"
    manifest = {
        "kind": "ml_campaigns", "source_version": ml_campaign_report.SOURCE_VERSION, "file_name": file_name,
        "file_hash": report.file_hash, "sheet_or_table": report.sheet, "period": summary["period"],
        "workspace_id": workspace_id, "profile_id": profile_id, "data_source_id": data_source_id,
        "write_mode": "upsert_por_campanha_semana_espaco", "warnings": summary["warnings"], "committed_at": committed_at,
        "campaign_settings": summary["campaign_settings"], "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": "campaign_week_placement", "entity_id": row["campaign_name"],
         "fact_date": row["week_to"], "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in report.rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_campaign_placement", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_campaigns", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_campaigns", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_campaign_summary(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = ml_campaign_summary_report.parse(content, file_name)
    if not report.rows:
        raise MlReportError("Nenhuma linha de campanha legível no arquivo; nada foi publicado.")
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_campaign_summary", report.file_hash,
                                     ml_campaign_summary_report.SOURCE_VERSION)
    summary = ml_campaign_summary_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_campaign_summary", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-campanha-periodo-{profile_id}"
    manifest = {
        "kind": "ml_campaign_summary", "source_version": ml_campaign_summary_report.SOURCE_VERSION,
        "file_name": file_name, "file_hash": report.file_hash, "sheet_or_table": report.sheet,
        "ignored_sheets": report.ignored_sheets, "period": summary["period"], "workspace_id": workspace_id,
        "profile_id": profile_id, "data_source_id": data_source_id, "write_mode": "upsert_por_campanha_periodo",
        "warnings": summary["warnings"], "committed_at": committed_at, "campaign_settings": summary["campaign_settings"],
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": ml_campaign_summary_report.GRAIN, "entity_id": row["campaign_name"],
         "fact_date": row["week_to"], "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in report.rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_campaign_week", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_campaign_summary", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_campaign_summary", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_traffic(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str, hints: ReportHints | None = None,
) -> dict[str, Any]:
    report = ml_traffic_report.parse(content, file_name, hints)
    informed = _hint_tag(report.period_source, f"{report.period_start}/{report.period_end}")
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_traffic", report.file_hash + informed,
                                     ml_traffic_report.SOURCE_VERSION)
    summary = ml_traffic_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_traffic", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-desempenho-{profile_id}"
    # Dia (ou mês) incompleto do dia da exportação não substitui uma versão completa já publicada. A versão do
    # mesmo arquivo publicado antes não conta: ela sai na publicação (ADR 0019), e com a data corrigida o dia da
    # exportação pode ser outro.
    same_file = store.active_batches_for_file(workspace_id, profile_id, "ml_traffic", report.file_hash)
    complete = {
        row["period_date"]
        for row in store.list_traffic(workspace_id, profile_id, report.grain,
                                      report.period_start.isoformat(), report.period_end.isoformat())
        if not row.get("partial") and row.get("import_batch_id") not in same_file
    }
    kept_back = [row for row in report.rows if row["partial"] and row["period_date"] in complete]
    rows = [row for row in report.rows if row not in kept_back]
    if kept_back:
        summary["warnings"].append(
            "Mantida a versão completa já publicada de " + ", ".join(r["period_date"] for r in kept_back) + "."
        )
    manifest = {
        "kind": "ml_traffic", "source_version": ml_traffic_report.SOURCE_VERSION, "file_name": file_name,
        "file_hash": report.file_hash, "sheet_or_table": report.sheet, "grain": report.grain, "period": summary["period"],
        "period_source": report.period_source, "workspace_id": workspace_id, "profile_id": profile_id, "data_source_id": data_source_id,
        "write_mode": "upsert_por_dia_ou_mes", "warnings": summary["warnings"], "committed_at": committed_at,
        "columns_missing": report.columns_missing,
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": f"account_{row['grain']}", "entity_id": row["grain"],
         "fact_date": row["period_date"], "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_traffic", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_traffic", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_traffic", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_listing_performance(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str, hints: ReportHints | None = None,
) -> dict[str, Any]:
    report = ml_listing_performance_report.parse(content, file_name, hints)
    informed = _hint_tag(report.period_source, f"{report.period_start}/{report.period_end}")
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_listing_performance",
                                     report.file_hash + informed, ml_listing_performance_report.SOURCE_VERSION)
    summary = ml_listing_performance_report.summary(report, today=datetime.now(UTC).date())
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_listing_performance", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-anuncios-{profile_id}"
    manifest = {
        "kind": "ml_listing_performance", "source_version": ml_listing_performance_report.SOURCE_VERSION,
        "file_name": file_name, "file_hash": report.file_hash, "sheet_or_table": report.sheet,
        "period": summary["period"], "period_source": report.period_source, "workspace_id": workspace_id,
        "profile_id": profile_id, "data_source_id": data_source_id, "write_mode": "upsert_por_anuncio_variacao_periodo",
        "warnings": summary["warnings"], "committed_at": committed_at, "columns_missing": report.columns_missing,
        "duplicates": summary["duplicates"],
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": "listing_variation_period", "entity_id": row["listing_id"],
         "fact_date": row["period_end"], "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in report.rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_listing_performance", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine,
        audit=_audit(principal_id, batch_id, "ml_listing_performance", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_listing_performance", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_listing_prices(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str, hints: ReportHints | None = None,
) -> dict[str, Any]:
    report = ml_listing_prices_report.parse(content, file_name, hints)
    informed = _hint_tag(report.captured_source, report.captured_at.date().isoformat())
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_listing_prices", report.file_hash + informed,
                                     ml_listing_prices_report.SOURCE_VERSION)
    summary = ml_listing_prices_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_listing_prices", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-precos-{profile_id}"
    manifest = {
        "kind": "ml_listing_prices", "source_version": ml_listing_prices_report.SOURCE_VERSION,
        "file_name": file_name, "file_hash": report.file_hash, "sheet_or_table": report.sheet,
        "period": summary["period"], "captured_at": summary["captured_at"],
        "captured_source": summary["captured_source"], "workspace_id": workspace_id, "profile_id": profile_id,
        "data_source_id": data_source_id, "write_mode": "retrato_por_data_de_captura",
        "warnings": summary["warnings"], "committed_at": committed_at,
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": "listing_variation_snapshot", "entity_id": row["listing_id"],
         "fact_date": row["captured_at"][:10], "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in report.rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_listing_prices", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_listing_prices", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_listing_prices", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}


def _commit_business(
    store: LocalStore, content: bytes, file_name: str, workspace_id: str, profile_id: str,
    principal_id: str, committed_at: str,
) -> dict[str, Any]:
    report = ml_business_report.parse(content, file_name)
    batch_id, idempotent = _batch_id(store, workspace_id, profile_id, "ml_business_evolution", report.file_hash,
                                     ml_business_report.SOURCE_VERSION)
    summary = ml_business_report.summary(report)
    if idempotent:
        current = store.get_import_batch(batch_id, workspace_id) or {}
        return {"batch_id": batch_id, "kind": "ml_business_evolution", "status": "active", "idempotent": True,
                "rows_valid": current.get("rows_valid"), "period": summary["period"]}
    data_source_id = f"src-ml-negocio-{profile_id}"
    # Mês incompleto não substitui uma versão completa já publicada do mesmo mês (a do mesmo arquivo não conta: sai
    # na publicação, ADR 0019).
    same_file = store.active_batches_for_file(workspace_id, profile_id, "ml_business", report.file_hash)
    complete = {row["period_date"] for row in store.list_business(workspace_id, profile_id, "month")
                if not row.get("partial") and row.get("import_batch_id") not in same_file}
    kept_back = [r for r in report.rows if r["grain"] == "month" and r["partial"] and r["period_date"] in complete]
    rows = [r for r in report.rows if r not in kept_back]
    if kept_back:
        summary["warnings"].append(
            "Mantida a versão completa já publicada de " + ", ".join(r["period_date"] for r in kept_back) + "."
        )
    manifest = {
        "kind": "ml_business_evolution", "source_version": ml_business_report.SOURCE_VERSION, "file_name": file_name,
        "file_hash": report.file_hash, "sheet_or_table": report.sheet, "period": summary["period"],
        "workspace_id": workspace_id, "profile_id": profile_id, "data_source_id": data_source_id,
        "write_mode": "upsert_por_mes_faixa_e_tipo", "warnings": summary["warnings"], "committed_at": committed_at,
        "columns_missing": report.columns_missing,
        "profile": _profile(report),
    }
    facts = [
        {"fact_id": str(uuid.uuid4()), "grain": f"business_{row['grain']}",
         "entity_id": row.get("band") or row.get("buyer_type") or "account", "fact_date": row["period_date"],
         "source_row": row["source_row"],
         "payload": {**row, "import_batch_id": batch_id, "data_source_id": data_source_id}}
        for row in rows
    ]
    quarantine = [
        {"quarantine_id": str(uuid.uuid4()), "source_row": q["source_row"], "reason_code": q["reason_code"],
         "payload": {"message": q["message"]}}
        for q in report.quarantine
    ]
    store.publish_import_batch(
        batch_id=batch_id, workspace_id=workspace_id, profile_id=profile_id, data_source_id=data_source_id,
        dataset_type="ml_business", file_hash=report.file_hash, rows_total=summary["rows_read"],
        rows_valid=len(facts), rows_quarantined=len(quarantine), committed_at=committed_at, manifest=manifest,
        facts=facts, quarantine=quarantine, audit=_audit(principal_id, batch_id, "ml_business", len(facts)),
    )
    return {"batch_id": batch_id, "kind": "ml_business_evolution", "status": "active", "idempotent": False,
            "rows_valid": len(facts), "rows_quarantined": len(quarantine), "period": summary["period"],
            "warnings": summary["warnings"]}
