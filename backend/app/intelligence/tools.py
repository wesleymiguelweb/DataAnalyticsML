"""Ferramentas read-only da camada de inteligência.

Cada ferramenta é um adaptador fino sobre um serviço determinístico já existente
(cockpit, rentabilidade de Ads, previsão, catálogo semântico, recuperação de
conhecimento). Nenhuma aceita SQL, shell, caminho, URL ou escrita.

O agente só pode citar números que apareçam em uma observação de ferramenta.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import date
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol

import yaml

from backend.app.analytics.ad_profitability import build_ad_profitability
from backend.app.analytics.base_inventory import build_base_inventory
from backend.app.analytics.cockpit import build_cockpit
from backend.app.analytics.forecast import ForecastError, build_forecast
from backend.app.analytics.knowledge_service import (
    KnowledgeQueryError,
    base_documents,
    retrieve_knowledge,
    saved_run_documents,
)
from backend.app.intelligence.contracts import RunStatus
from backend.app.semantic import glossary

CATALOG_PATH = Path(__file__).resolve().parents[3] / "metrics" / "metric_catalog.yml"
_METRIC_ID = re.compile(r"^[a-z][a-z0-9_]{2,80}$")
_MAX_ROWS = 50_000
_DATASETS = {"order_items", "product_ads", "all"}
_FORECAST_METRICS = {"units_sold", "net_revenue", "ads_spend"}


class ToolArgumentError(ValueError):
    """Argumento ausente, desconhecido ou fora do allowlist."""


class IntelligenceDataStore(Protocol):
    """Porta de leitura; `LocalStore` e o adaptador de testes a implementam."""

    def list_order_facts_for_analysis(
        self,
        workspace_id: str,
        *,
        dataset_type: str = "order_items",
        profile_id: str | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
        limit: int = 50_000,
    ) -> list[dict[str, Any]]: ...

    def list_ads_metrics(
        self,
        *,
        workspace_id: str | None = None,
        profile_id: str | None = None,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> list[dict[str, Any]]: ...


@dataclass
class ToolContext:
    store: IntelligenceDataStore
    workspace_id: str
    profile_id: str
    date_from: str | None = None
    date_to: str | None = None
    currency: str | None = None
    cache: dict[str, list[dict[str, Any]]] = field(default_factory=dict)

    def orders(self) -> list[dict[str, Any]]:
        if "orders" not in self.cache:
            rows = self.store.list_order_facts_for_analysis(
                self.workspace_id,
                dataset_type="order_items",
                profile_id=self.profile_id,
                date_from=self.date_from,
                date_to=self.date_to,
                limit=_MAX_ROWS,
            )
            self.cache["orders"] = self._filter_currency(rows)
        return self.cache["orders"]

    def ads(self) -> list[dict[str, Any]]:
        if "ads" not in self.cache:
            rows = self.store.list_ads_metrics(
                workspace_id=self.workspace_id,
                profile_id=self.profile_id,
                start_date=self.date_from,
                end_date=self.date_to,
            )
            self.cache["ads"] = self._filter_currency(rows[:_MAX_ROWS])
        return self.cache["ads"]

    def _filter_currency(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not self.currency:
            return rows
        selected: list[dict[str, Any]] = []
        for row in rows:
            payload = _payload(row)
            currency = str(payload.get("currency") or payload.get("currency_code") or "")
            if not currency or currency == self.currency:
                selected.append(row)
        return selected


@dataclass(frozen=True)
class ToolObservation:
    status: RunStatus
    summary: str
    data: dict[str, Any]
    source: str
    warnings: tuple[str, ...] = ()


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    allowed_arguments: tuple[str, ...]
    handler: Callable[[ToolContext, Mapping[str, Any]], ToolObservation]


def _payload(row: Any) -> dict[str, Any]:
    if not isinstance(row, dict):
        return {}
    value = row.get("payload")
    if isinstance(value, dict):
        return value
    return row


def _date_of(row: dict[str, Any], keys: tuple[str, ...]) -> str | None:
    for key in keys:
        value = row.get(key)
        if value:
            return str(value)[:10]
    payload = _payload(row)
    for key in keys:
        value = payload.get(key)
        if value:
            return str(value)[:10]
    return None


def _range(
    rows: list[dict[str, Any]],
    keys: tuple[str, ...],
    end_keys: tuple[str, ...] | None = None,
) -> tuple[str | None, str | None]:
    starts = sorted(filter(None, (_date_of(row, keys) for row in rows)))
    if not starts:
        return (None, None)
    ends = (
        sorted(filter(None, (_date_of(row, end_keys) for row in rows)))
        if end_keys
        else starts
    )
    return starts[0], (ends or starts)[-1]


def _period_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Fatos que declaram um intervalo maior que um dia (total agregado)."""
    selected: list[dict[str, Any]] = []
    for row in rows:
        payload = _payload(row)
        start = payload.get("period_start")
        end = payload.get("period_end")
        if start and end and str(start)[:10] != str(end)[:10]:
            selected.append(row)
    return selected


def _reject_unknown(arguments: Mapping[str, Any], allowed: tuple[str, ...]) -> None:
    unknown = sorted(set(arguments) - set(allowed))
    if unknown:
        raise ToolArgumentError("Argumentos não permitidos: " + ", ".join(unknown))


def _text(value: Any) -> str:
    return "indisponível" if value is None else str(value)


@lru_cache(maxsize=1)
def metric_catalog() -> dict[str, Any]:
    payload = yaml.safe_load(CATALOG_PATH.read_text(encoding="utf-8"))
    return payload if isinstance(payload, dict) else {}


def _metric_definition(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("metric_id",))
    metric_id = str(arguments.get("metric_id") or "").strip()
    if _METRIC_ID.fullmatch(metric_id) is None:
        raise ToolArgumentError("metric_id inválido.")
    catalog = metric_catalog()
    metrics = catalog.get("metrics", {})
    entry = metrics.get(metric_id) if isinstance(metrics, dict) else None
    if not isinstance(entry, dict):
        return ToolObservation(
            status="unavailable",
            summary=f"Métrica '{metric_id}' não existe no catálogo semântico.",
            data={"metric_id": metric_id, "catalog_version": catalog.get("catalog_version")},
            source="metrics/metric_catalog.yml",
        )
    data = {
        "metric_id": metric_id,
        "name_pt": entry.get("name_pt"),
        "description": entry.get("description"),
        "unit": entry.get("unit"),
        "aggregation": entry.get("aggregation"),
        "valid_grains": entry.get("valid_grains", []),
        "calculation": entry.get("calculation", {}),
        "null_policy": entry.get("null_policy"),
        "coverage_policy": entry.get("coverage_policy"),
        "catalog_version": catalog.get("catalog_version"),
    }
    summary = f"{metric_id} ({data['name_pt']}): unidade {data['unit']}, agregação {data['aggregation']}."
    return ToolObservation(
        status="ok",
        summary=summary,
        data=data,
        source="metrics/metric_catalog.yml",
    )


def _knowledge_search(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("query", "top_k"))
    query = str(arguments.get("query") or "").strip()
    if not 3 <= len(query) <= 500:
        raise ToolArgumentError("query deve ter entre 3 e 500 caracteres.")
    top_k = int(arguments.get("top_k", 3))
    if not 1 <= top_k <= 5:
        raise ToolArgumentError("top_k deve estar entre 1 e 5.")
    # RAG documental: corpus global aprovado + execuções salvas e inventário da base só deste workspace/perfil.
    list_runs = getattr(context.store, "list_analysis_runs", None)
    runs: tuple = ()
    if callable(list_runs):
        try:
            runs = saved_run_documents(
                list_runs(50), workspace_id=context.workspace_id, profile_id=context.profile_id)
        except Exception:  # noqa: BLE001 - contexto opcional: sem execuções legíveis, segue só o corpus global
            runs = ()
    bases: tuple = ()
    if callable(getattr(context.store, "page_import_batches", None)):
        try:
            bases = base_documents(build_base_inventory(
                context.store, workspace_id=context.workspace_id, profile_id=context.profile_id))
        except Exception:  # noqa: BLE001 - contexto opcional: sem inventário legível, segue sem ele
            bases = ()
    try:
        result = retrieve_knowledge(query, top_k=top_k, extra_documents=runs + bases)
    except KnowledgeQueryError as exc:
        raise ToolArgumentError(str(exc)) from exc
    status: RunStatus = "ok" if result.get("sources") else "unavailable"
    data = {
        "answer": result.get("answer"),
        "sources": result.get("sources", []),
        "retrieval_method": result.get("retrieval_method"),
        "saved_runs_in_corpus": len(runs),
        "base_documents_in_corpus": len(bases),
    }
    summary = (f"{len(data['sources'])} trecho(s) recuperado(s) de catálogos, contratos, inventário da base e "
               "análises salvas do escopo.")
    return ToolObservation(
        status=status,
        summary=summary,
        data=data,
        source="metrics/*.yml + docs/contracts + inventário da base + analysis_runs do escopo (BM25/RAG documental)",
    )


def _base_inventory(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    """Relatórios do Mercado Livre publicados no escopo: períodos, lacunas, lotes e o que falta exportar."""
    _reject_unknown(arguments, ("source",))
    keys = tuple(glossary.load().fontes)
    raw = arguments.get("source")
    source = None if raw in (None, "") else str(raw)
    if source is not None and source not in keys:
        raise ToolArgumentError("source deve ser uma das fontes do glossário: " + ", ".join(keys) + ".")
    if not callable(getattr(context.store, "page_import_batches", None)):
        return ToolObservation(
            status="unavailable",
            summary="Inventário da base indisponível neste armazenamento.",
            data={},
            source="import_batches",
        )
    inventory = build_base_inventory(
        context.store, workspace_id=context.workspace_id, profile_id=context.profile_id, source=source)
    published = int(inventory["published"])
    total = len(inventory["sources"])
    status: RunStatus = "ok" if published else "unavailable"
    summary = f"{published} de {total} relatório(s) do Mercado Livre publicados neste perfil."
    return ToolObservation(
        status=status,
        summary=summary,
        data=inventory,
        source="import_batches (lotes ativos do escopo) + metrics/glossary.yml",
    )


def _coverage_for(
    rows: list[dict[str, Any]],
    dataset: str,
    keys: tuple[str, ...],
    *,
    truncated: bool,
    end_keys: tuple[str, ...] | None = None,
) -> dict[str, Any]:
    date_min, date_max = _range(rows, keys, end_keys)
    period_rows = _period_rows(rows)
    if not rows:
        status: RunStatus = "unavailable"
    elif truncated or period_rows:
        status = "partial"
    else:
        status = "ok"
    return {
        "dataset": dataset,
        "row_count": len(rows),
        "period_row_count": len(period_rows),
        "observation_grain": "period" if period_rows else "day",
        "date_min": date_min,
        "date_max": date_max,
        "truncated": truncated,
        "status": status,
    }


def _data_coverage(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("dataset",))
    dataset = str(arguments.get("dataset") or "all")
    if dataset not in _DATASETS:
        raise ToolArgumentError("dataset deve ser order_items, product_ads ou all.")

    blocks: list[dict[str, Any]] = []
    warnings: list[str] = []
    if dataset in ("order_items", "all"):
        orders = context.orders()
        blocks.append(
            _coverage_for(
                orders,
                "order_items",
                ("order_date", "fact_date"),
                truncated=len(orders) >= _MAX_ROWS,
            )
        )
    if dataset in ("product_ads", "all"):
        ads = context.ads()
        blocks.append(
            _coverage_for(
                ads,
                "product_ads",
                ("period_start", "date", "fact_date"),
                end_keys=("period_end", "date", "fact_date"),
                truncated=len(ads) >= _MAX_ROWS,
            )
        )

    available = [block for block in blocks if block["row_count"] > 0]
    status: RunStatus = "unavailable" if not available else "ok"
    if any(block["truncated"] for block in blocks):
        status = "partial"
        warnings.append("Leitura limitada a 50.000 linhas por dataset; cobertura pode ser parcial.")
    for block in blocks:
        if block["row_count"] == 0:
            warnings.append(f"Sem fatos de {block['dataset']} no período/escopo.")
        elif block["period_row_count"]:
            status = "partial"
            warnings.append(
                f"{block['dataset']}: {block['period_row_count']} fato(s) são totais de "
                f"período ({block['date_min']} a {block['date_max']}); não há detalhe diário."
            )
    summary = "; ".join(
        f"{block['dataset']}: {block['row_count']} linha(s), {block['date_min']} a {block['date_max']}"
        for block in blocks
    )
    return ToolObservation(
        status=status,
        summary=summary,
        data={"datasets": blocks, "currency": context.currency},
        source="silver_facts + ads_metrics_daily",
        warnings=tuple(warnings),
    )


def _cockpit_summary(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("granularity",))
    requested = arguments.get("granularity")
    granularity = str(requested or "week")
    if granularity not in ("week", "month"):
        raise ToolArgumentError("granularity deve ser week ou month.")
    orders = context.orders()
    ads = context.ads()
    if not orders and not ads:
        return ToolObservation(
            status="unavailable",
            summary="Sem fatos de vendas ou Ads para montar o cockpit.",
            data={"currency_code": context.currency, "granularity": granularity},
            source="silver_facts + ads_metrics_daily",
        )
    period_facts = _period_rows(ads)
    auto_month = False
    if requested is None and period_facts and len(period_facts) == len(ads):
        # Só existem totais de período: a leitura semanal ficaria vazia.
        granularity = "month"
        auto_month = True
    cockpit = build_cockpit(
        ads,
        orders,
        [],
        workspace_id=context.workspace_id,
        profile_id=context.profile_id,
        granularity=granularity,
        date_from=context.date_from,
        date_to=context.date_to,
    )
    kpis = cockpit.get("kpis") or {}
    split = cockpit.get("revenue_split") or {}
    warnings = list(cockpit.get("warnings") or [])
    if auto_month:
        warnings.append(
            "Granularidade mensal escolhida automaticamente porque só há totais de "
            "período; o total não foi distribuído em semanas."
        )
    data = {
        "status": cockpit.get("status"),
        "coverage_status": cockpit.get("coverage_status"),
        "currency_code": cockpit.get("currency_code"),
        "period": cockpit.get("period"),
        "data_as_of": cockpit.get("data_as_of"),
        "granularity": granularity,
        "ads_observation": cockpit.get("ads_observation"),
        "kpis": kpis,
        "revenue_split": split,
        "series": (cockpit.get("series") or [])[-8:],
        "highlights": (cockpit.get("highlights") or [])[:6],
        "unavailable_components": cockpit.get("unavailable_components", []),
        "warnings": warnings,
    }
    currency = data["currency_code"] or context.currency or ""
    tacos = kpis.get("tacos_percent")
    tacos_text = f"TACOS {tacos}%" if tacos is not None else "TACOS indisponível"
    summary = (
        f"Receita atribuída Ads {_text(kpis.get('attributed_revenue'))} {currency}; "
        f"gasto {_text(kpis.get('spend'))}; ACOS {_text(kpis.get('acos_percent'))}%; "
        f"{tacos_text}; "
        f"receita orgânica {_text(kpis.get('organic_revenue'))}."
    )
    status: RunStatus = "ok" if cockpit.get("series") else "unavailable"
    return ToolObservation(
        status=status,
        summary=summary,
        data=data,
        source="cockpit determinístico (fatos processados)",
        warnings=tuple(warnings),
    )


def _ads_profitability(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("limit",))
    limit = int(arguments.get("limit", 10))
    if not 1 <= limit <= 50:
        raise ToolArgumentError("limit deve estar entre 1 e 50.")
    orders = context.orders()
    ads = context.ads()
    if not ads:
        return ToolObservation(
            status="unavailable",
            summary="Sem fatos de Product Ads no período/escopo.",
            data={"ad_count": 0},
            source="ads_metrics_daily",
        )
    result = build_ad_profitability(
        ads,
        orders,
        workspace_id=context.workspace_id,
        profile_id=context.profile_id,
        date_from=context.date_from,
        date_to=context.date_to,
    )
    items = result.get("items") or []
    losses = [item for item in items if item.get("status") == "loss"]
    indeterminate = [item for item in items if item.get("status") == "indeterminate"]
    profitable = [item for item in items if item.get("status") == "profitable"]
    data = {
        "status": result.get("status"),
        "coverage_status": result.get("coverage_status"),
        "ad_count": result.get("ad_count"),
        "total_spend": result.get("total_spend"),
        "total_attributed_revenue": result.get("total_attributed_revenue"),
        "items": items[:limit],
        "allocation_recommendations": (result.get("allocation_recommendations") or [])[:limit],
        "warnings": result.get("warnings", []),
        "unavailable_components": result.get("unavailable_components", []),
        "counts": {
            "profitable": len(profitable),
            "loss": len(losses),
            "indeterminate": len(indeterminate),
        },
    }
    summary = (
        f"{data['ad_count']} anúncio(s); gasto {_text(data['total_spend'])}; "
        f"receita atribuída {_text(data['total_attributed_revenue'])}; "
        f"{len(profitable)} rentável(is), {len(losses)} em prejuízo, "
        f"{len(indeterminate)} indeterminado(s)."
    )
    status: RunStatus = "unavailable" if result.get("status") == "unavailable" else "ok"
    return ToolObservation(
        status=status,
        summary=summary,
        data=data,
        source="ad_profitability determinístico",
        warnings=tuple(data["warnings"]),
    )


def _forecast(context: ToolContext, arguments: Mapping[str, Any]) -> ToolObservation:
    _reject_unknown(arguments, ("metric", "horizon", "grain", "sku"))
    metric = str(arguments.get("metric") or "units_sold")
    if metric not in _FORECAST_METRICS:
        raise ToolArgumentError("metric deve ser units_sold, net_revenue ou ads_spend.")
    horizon = int(arguments.get("horizon", 7))
    if not 1 <= horizon <= 30:
        raise ToolArgumentError("horizon deve estar entre 1 e 30 dias.")
    grain = str(arguments.get("grain") or "account")
    if grain not in ("account", "sku"):
        raise ToolArgumentError("grain deve ser account ou sku.")
    sku = arguments.get("sku")
    if sku is not None:
        sku = str(sku).strip()
        if not sku and grain == "sku":
            raise ToolArgumentError("sku é obrigatório para grain=sku.")
    try:
        result = build_forecast(
            context.store,
            workspace_id=context.workspace_id,
            profile_id=context.profile_id,
            metric=metric,
            grain=grain,
            sku=sku or None,
            horizon=horizon,
            date_from=date.fromisoformat(context.date_from) if context.date_from else None,
            date_to=date.fromisoformat(context.date_to) if context.date_to else None,
        )
    except (ForecastError, ValueError) as exc:
        return ToolObservation(
            status="unavailable",
            summary=f"Previsão indisponível: {exc}",
            data={"metric_id": metric, "reason": str(exc)},
            source="forecast determinístico",
        )

    if result.get("status") != "ok":
        return ToolObservation(
            status="unavailable",
            summary=f"Previsão indisponível: {result.get('reason') or result.get('status')}",
            data={
                "metric_id": metric,
                "reason": result.get("reason"),
                "coverage": result.get("coverage"),
                "status": result.get("status"),
            },
            source="forecast determinístico",
        )
    points = result.get("forecast") or []
    data = {
        "metric_id": result.get("metric_id"),
        "label": result.get("label"),
        "unit": result.get("unit"),
        "currency_code": result.get("currency_code"),
        "period": result.get("period"),
        "data_as_of": result.get("data_as_of"),
        "coverage": result.get("coverage"),
        "forecast": points[:7],
        "model": result.get("model"),
        "skill": result.get("skill"),
        "beats_naive": result.get("beats_naive"),
        "interval_level": result.get("interval_level"),
        "assumptions": result.get("assumptions", []),
        "warnings": result.get("warnings", []),
        "methodology": result.get("methodology"),
    }
    first = points[0] if points else {}
    summary = (
        f"Previsão de {data['label']} para {len(points)} dia(s); "
        f"primeiro ponto {first.get('value')}; modelo {data['model'].get('label')}."
    )
    return ToolObservation(
        status="ok",
        summary=summary,
        data=data,
        source="forecast determinístico",
        warnings=tuple(data["warnings"]),
    )


def build_registry() -> dict[str, ToolSpec]:
    return {
        "metric_definition": ToolSpec(
            name="metric_definition",
            description="Explica fórmula, unidade, grão e política de nulos de uma métrica.",
            allowed_arguments=("metric_id",),
            handler=_metric_definition,
        ),
        "knowledge_search": ToolSpec(
            name="knowledge_search",
            description="Recupera trechos dos catálogos aprovados (métricas e análises).",
            allowed_arguments=("query", "top_k"),
            handler=_knowledge_search,
        ),
        "data_coverage": ToolSpec(
            name="data_coverage",
            description="Informa contagem e intervalo de datas dos fatos processados.",
            allowed_arguments=("dataset",),
            handler=_data_coverage,
        ),
        "base_inventory": ToolSpec(
            name="base_inventory",
            description=("Lista os relatórios do Mercado Livre publicados no perfil, com períodos, lacunas, lotes e "
                         "onde exportar o que falta."),
            allowed_arguments=("source",),
            handler=_base_inventory,
        ),
        "cockpit_summary": ToolSpec(
            name="cockpit_summary",
            description="Lê KPIs, série e destaques do cockpit determinístico.",
            allowed_arguments=("granularity",),
            handler=_cockpit_summary,
        ),
        "ads_profitability": ToolSpec(
            name="ads_profitability",
            description="Lê rentabilidade por anúncio e classifica o que é indeterminado.",
            allowed_arguments=("limit",),
            handler=_ads_profitability,
        ),
        "forecast": ToolSpec(
            name="forecast",
            description="Executa previsão allowlisted com baseline e backtest temporal.",
            allowed_arguments=("metric", "horizon", "grain", "sku"),
            handler=_forecast,
        ),
    }
