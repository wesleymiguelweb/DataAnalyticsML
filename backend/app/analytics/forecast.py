"""Previsão de séries diárias do cockpit a partir dos fatos persistidos.

O serviço monta uma série diária de uma métrica declarada, com período,
moeda, origem e cobertura explícitos, e delega a matemática para
``backend.app.analytics.statistics``. Nada aqui inventa valor:

- dias sem lançamento **dentro** do período observado são tratados como zero
  apenas quando a densidade da série permite essa premissa, e isso fica
  declarado em ``assumptions``;
- fora do período observado não há extrapolação de cobertura;
- histórico curto, esparso ou constante devolve ``insufficient_history`` com
  motivo, nunca uma previsão sem base;
- pedidos cancelados/devolvidos não entram em demanda nem em receita, e
  grãos diferentes de Ads nunca são somados entre si.
"""

from __future__ import annotations

import hashlib
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any, Literal

from backend.app.analytics.statistics import (
    MIN_FORECAST_POINTS,
    forecast_series,
)
from backend.app.analytics.sku_portfolio import metric_catalog_version

ZERO = Decimal("0")
MONEY_QUANT = Decimal("0.01")
RATIO_QUANT = Decimal("0.0001")
MAX_WINDOW_DAYS = 120
MIN_DENSITY = 0.5
DEFAULT_HORIZON = 7
MAX_HORIZON = 30

ForecastMetric = Literal["units_sold", "net_revenue", "ads_spend"]
ForecastGrain = Literal["account", "sku"]

METRICS: dict[str, dict[str, str]] = {
    "units_sold": {
        "label": "Unidades vendidas",
        "unit": "count",
        "short": "unidades",
    },
    "net_revenue": {
        "label": "Receita líquida",
        "unit": "currency",
        "short": "receita",
    },
    "ads_spend": {
        "label": "Gasto de Ads",
        "unit": "currency",
        "short": "gasto",
    },
}

CANCELLED_STATUSES = frozenset(
    {"cancelled", "canceled", "cancelado", "cancelada", "order_cancelled"}
)
RETURNED_STATUSES = frozenset(
    {
        "returned",
        "refunded",
        "devolvido",
        "devolvida",
        "order_returned",
        "order_refunded",
        "reembolsado",
        "reembolsada",
    }
)
ADS_GRAIN_PREFERENCE = ("aggregate_profile", "campaign", "ad_group", "ad")


class ForecastError(ValueError):
    """Pedido de previsão inválido ou sem fonte declarada."""


def _payload(row: dict[str, Any]) -> dict[str, Any]:
    value = row.get("payload")
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return value if isinstance(value, dict) else {}


def _decimal(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    if isinstance(value, Decimal):
        return value
    try:
        return Decimal(str(value).replace(",", "."))
    except (InvalidOperation, ValueError):
        return None


def _money(value: float | Decimal | None) -> str | None:
    if value is None:
        return None
    return str(Decimal(str(value)).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP))


def _ratio(value: float | Decimal | None) -> str | None:
    if value is None:
        return None
    return str(Decimal(str(value)).quantize(RATIO_QUANT, rounding=ROUND_HALF_UP))


def _date(value: Any) -> date | None:
    text = str(value or "").strip()[:10]
    if not text:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _order_status(payload: dict[str, Any]) -> str:
    return str(payload.get("order_status") or payload.get("status") or "").strip().lower()


def _order_value(payload: dict[str, Any], metric: ForecastMetric) -> Decimal | None:
    status = _order_status(payload)
    if status in CANCELLED_STATUSES or status in RETURNED_STATUSES:
        return None
    if metric == "units_sold":
        return _decimal(payload.get("quantity"))
    amount = _decimal(payload.get("line_amount"))
    if amount is None:
        return None
    mapped = payload.get("mapped_fields") or []
    if "discount_amount" in mapped:
        discount = _decimal(payload.get("discount_amount"))
        if discount is None:
            return None
        return amount - discount
    return amount


def _currency(payload: dict[str, Any]) -> str | None:
    value = payload.get("currency_code") or payload.get("currency")
    text = str(value or "").strip().upper()
    return text if len(text) == 3 else None


def _select_ads_grain(
    facts: list[dict[str, Any]], requested: str | None
) -> tuple[str | None, list[dict[str, Any]]]:
    available = {
        str(fact.get("metric_grain") or "").strip()
        for fact in facts
        if str(fact.get("metric_grain") or "").strip()
    }
    if requested:
        if requested not in available:
            return None, []
        return requested, [fact for fact in facts if fact.get("metric_grain") == requested]
    for grain in ADS_GRAIN_PREFERENCE:
        if grain in available:
            return grain, [fact for fact in facts if fact.get("metric_grain") == grain]
    return None, []


def _insufficient(
    *,
    metric: ForecastMetric,
    grain: str,
    scope: dict[str, Any],
    reason: str,
    period: dict[str, str | None] | None,
    currency: str | None,
    coverage: dict[str, Any],
    calculated_at: str,
    data_as_of: str | None,
    last_observation_date: str | None,
    warnings: list[str],
    assumptions: list[str],
    fingerprint: str,
    ads_grain: str | None = None,
    history: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    return {
        "status": "insufficient_history",
        "reason": reason,
        "metric_id": metric,
        "label": METRICS[metric]["label"],
        "unit": METRICS[metric]["unit"],
        "currency_code": currency,
        "grain": grain,
        "ads_grain": ads_grain,
        "scope": scope,
        "period": period,
        "data_as_of": data_as_of,
        "last_observation_date": last_observation_date,
        "calculated_at": calculated_at,
        # Forma estável: toda resposta traz `is_complete`. Sem histórico suficiente a cobertura não está completa
        # (o valor calculado, quando existe, vence o padrão).
        "coverage": {"is_complete": False, **coverage},
        "history": history or [],
        "forecast": [],
        "model": None,
        "backtest": [],
        "skill": None,
        "beats_naive": False,
        "interval_level": None,
        "assumptions": assumptions,
        "warnings": warnings,
        "fingerprint": fingerprint,
        "methodology": {
            "method": "Validação com origem móvel; faixa de 80% pelo erro histórico",
            "min_points": MIN_FORECAST_POINTS,
            "min_density": MIN_DENSITY,
        },
        "lineage": {"transform_ids": ["forecast_daily"], "metric_catalog_version": metric_catalog_version()},
    }


def build_forecast(
    store: Any,
    *,
    workspace_id: str,
    profile_id: str,
    metric: ForecastMetric = "units_sold",
    grain: ForecastGrain = "account",
    sku: str | None = None,
    horizon: int = DEFAULT_HORIZON,
    date_from: date | None = None,
    date_to: date | None = None,
    ads_grain: str | None = None,
    max_window_days: int = MAX_WINDOW_DAYS,
) -> dict[str, Any]:
    """Monta a série e prevê, devolvendo contrato pronto para a API."""

    if metric not in METRICS:
        raise ForecastError(f"Métrica de previsão desconhecida: {metric}")
    if grain == "sku" and not sku:
        raise ForecastError("Previsão por SKU exige o parâmetro sku.")
    if grain == "account" and sku:
        raise ForecastError("sku só é aceito com grain='sku'.")
    if not 1 <= horizon <= MAX_HORIZON:
        raise ForecastError(f"Horizonte deve estar entre 1 e {MAX_HORIZON} dias.")
    if date_from and date_to and date_from > date_to:
        raise ForecastError("date_from não pode ser posterior a date_to.")

    calculated_at = datetime.now(timezone.utc).isoformat()
    warnings: list[str] = []
    assumptions: list[str] = []
    scope = {
        "workspace_id": workspace_id,
        "profile_id": profile_id,
        "sku": sku if grain == "sku" else None,
    }
    values_by_day: dict[date, Decimal] = {}
    currencies: set[str] = set()
    created_at: list[str] = []
    incomplete_rows = 0
    excluded_rows = 0
    aggregated_ads_rows = 0
    total_rows = 0
    selected_ads_grain: str | None = None
    source_label = "order_items"

    if metric == "ads_spend":
        if grain == "sku":
            raise ForecastError(
                "Gasto de Ads é previsto no escopo da conta; não há rateio por SKU "
                "sem mapeamento explícito."
            )
        if not hasattr(store, "list_ads_metrics"):
            raise ForecastError("Persistência local sem fatos de Ads.")
        all_ads = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id)
        selected_ads_grain, facts = _select_ads_grain(all_ads, ads_grain)
        if selected_ads_grain is None:
            reason = (
                f"Sem fatos diários de Ads no grão {ads_grain}."
                if ads_grain
                else "Sem fatos diários de Ads; planilha agregada não permite série diária."
            )
            fingerprint = _fingerprint(
                store, metric, grain, scope, horizon, date_from, date_to, ads_grain
            )
            return _insufficient(
                metric=metric,
                grain="day",
                scope=scope,
                reason=reason,
                period=None,
                currency=None,
                coverage={
                    "observed_days": 0,
                    "calendar_days": 0,
                    "density": None,
                    "missing_days": 0,
                    "incomplete_rows": 0,
                },
                calculated_at=calculated_at,
                data_as_of=None,
                last_observation_date=None,
                warnings=warnings,
                assumptions=assumptions,
                fingerprint=fingerprint,
                ads_grain=selected_ads_grain,
            )
        source_label = f"ads_metrics_daily:{selected_ads_grain}"
        if len({fact.get("metric_grain") for fact in all_ads}) > 1:
            warnings.append(
                "Há fatos de Ads em mais de um grão; somente "
                f"{selected_ads_grain} foi usado para não somar níveis."
            )
        for fact in facts:
            total_rows += 1
            period_start = _date(fact.get("period_start"))
            period_end = _date(fact.get("period_end"))
            if (
                period_start is not None
                and period_end is not None
                and period_start != period_end
            ):
                # Um total mensal não é um dia. Ratear seria inventar a série.
                aggregated_ads_rows += 1
                continue
            day = _date(fact.get("date") or fact.get("fact_date"))
            value = _decimal(fact.get("spend"))
            if day is None:
                incomplete_rows += 1
                continue
            if value is None:
                incomplete_rows += 1
                continue
            currency = _currency(fact)
            if currency:
                currencies.add(currency)
            values_by_day[day] = values_by_day.get(day, ZERO) + value
        if aggregated_ads_rows:
            warnings.append(
                f"{aggregated_ads_rows} fato(s) de Ads agregados por período foram excluídos "
                "da série diária; eles não são rateados entre dias."
            )
    else:
        if not hasattr(store, "list_order_facts_for_analysis"):
            raise ForecastError("Persistência local sem fatos de pedidos.")
        facts = store.list_order_facts_for_analysis(workspace_id, profile_id=profile_id)
        for fact in facts:
            payload = _payload(fact)
            if grain == "sku" and str(payload.get("sku") or "").strip() != str(sku).strip():
                continue
            total_rows += 1
            day = _date(payload.get("order_date") or fact.get("fact_date"))
            if day is None:
                incomplete_rows += 1
                continue
            status = _order_status(payload)
            if status in CANCELLED_STATUSES or status in RETURNED_STATUSES:
                excluded_rows += 1
                continue
            value = _order_value(payload, metric)
            if value is None:
                incomplete_rows += 1
                continue
            currency = _currency(payload)
            if currency:
                currencies.add(currency)
            created = str(fact.get("created_at") or "").strip()
            if created:
                created_at.append(created)
            values_by_day[day] = values_by_day.get(day, ZERO) + value

    if len(currencies) > 1:
        raise ForecastError(
            "A série mistura moedas (" + ", ".join(sorted(currencies)) + "); filtre uma moeda."
        )
    currency = next(iter(currencies), None)

    if not values_by_day and aggregated_ads_rows:
        bounds = sorted(
            (
                str(fact.get("period_start"))[:10],
                str(fact.get("period_end"))[:10],
            )
            for fact in facts
            if fact.get("period_start") and fact.get("period_end")
        )
        first_start, last_end = bounds[0][0], bounds[-1][1]
        fingerprint = _fingerprint(
            store, metric, grain, scope, horizon, date_from, date_to, ads_grain
        )
        return _insufficient(
            metric=metric,
            grain="day",
            scope=scope,
            reason=(
                f"Os {aggregated_ads_rows} fato(s) de Ads disponíveis são totais de período "
                f"({first_start} a {last_end}) e não sustentam uma previsão diária. "
                "Importe a série diária da fonte ou use uma leitura mensal."
            ),
            period={"from": first_start, "to": last_end},
            currency=currency,
            coverage={
                "observed_days": 0,
                "calendar_days": 0,
                "density": None,
                "missing_days": 0,
                "incomplete_rows": incomplete_rows,
                "excluded_rows": aggregated_ads_rows,
            },
            calculated_at=calculated_at,
            data_as_of=None,
            last_observation_date=None,
            warnings=warnings,
            assumptions=assumptions,
            fingerprint=fingerprint,
            ads_grain=selected_ads_grain,
        )

    data_as_of = max(created_at) if created_at else None
    if metric == "ads_spend":
        data_as_of = None
        warnings.append(
            "O fato diário de Ads não guarda timestamp de ingestão; a referência é "
            "a última data observada."
        )

    if not values_by_day:
        fingerprint = _fingerprint(
            store, metric, grain, scope, horizon, date_from, date_to, ads_grain
        )
        return _insufficient(
            metric=metric,
            grain="day",
            scope=scope,
            reason=(
                "Nenhum lançamento com data e valor para esta métrica e escopo."
                if total_rows == 0
                else "Os lançamentos existentes não têm data ou valor utilizável."
            ),
            period=None,
            currency=currency,
            coverage={
                "observed_days": 0,
                "calendar_days": 0,
                "density": None,
                "missing_days": 0,
                "incomplete_rows": incomplete_rows,
                "excluded_rows": excluded_rows,
            },
            calculated_at=calculated_at,
            data_as_of=data_as_of,
            last_observation_date=None,
            warnings=warnings,
            assumptions=assumptions,
            fingerprint=fingerprint,
            ads_grain=selected_ads_grain,
        )

    first_day = min(values_by_day)
    last_day = max(values_by_day)
    start = date_from or max(first_day, last_day - timedelta(days=max_window_days - 1))
    end = date_to or last_day
    if start < first_day:
        start = first_day
        warnings.append(
            "O início pedido é anterior à primeira observação; a série começa na "
            "primeira data com lançamento."
        )
    if end > last_day:
        end = last_day
        warnings.append(
            "O fim pedido é posterior à última observação; não há extrapolação de cobertura."
        )
    if start > end:
        fingerprint = _fingerprint(
            store, metric, grain, scope, horizon, date_from, date_to, ads_grain
        )
        return _insufficient(
            metric=metric,
            grain="day",
            scope=scope,
            reason="O período solicitado não cruza nenhuma data observada.",
            period=None,
            currency=currency,
            coverage={
                "observed_days": 0,
                "calendar_days": 0,
                "density": None,
                "missing_days": 0,
                "incomplete_rows": incomplete_rows,
                "excluded_rows": excluded_rows,
            },
            calculated_at=calculated_at,
            data_as_of=data_as_of,
            last_observation_date=last_day.isoformat(),
            warnings=warnings,
            assumptions=assumptions,
            fingerprint=fingerprint,
            ads_grain=selected_ads_grain,
        )

    history: list[dict[str, Any]] = []
    numeric: list[float] = []
    observed_days = 0
    missing_days = 0
    day = start
    while day <= end:
        if day in values_by_day:
            value = values_by_day[day]
            observed_days += 1
            observed = True
        else:
            value = ZERO
            missing_days += 1
            observed = False
        history.append(
            {
                "date": day.isoformat(),
                "value": _money(value),
                "observed": observed,
            }
        )
        numeric.append(float(value))
        day += timedelta(days=1)

    calendar_days = len(numeric)
    density = observed_days / calendar_days if calendar_days else 0.0
    coverage = {
        "observed_days": observed_days,
        "calendar_days": calendar_days,
        "density": _ratio(density),
        "missing_days": missing_days,
        "incomplete_rows": incomplete_rows,
        "excluded_rows": excluded_rows,
        "is_complete": missing_days == 0 and incomplete_rows == 0,
    }
    period = {"from": start.isoformat(), "to": end.isoformat()}
    fingerprint = _fingerprint(
        store, metric, grain, scope, horizon, start, end, selected_ads_grain
    )

    if missing_days:
        assumptions.append(
            f"{missing_days} dia(s) sem lançamento dentro de {period['from']}..{period['to']} "
            "foram tratados como zero. A planilha pode simplesmente não listar dias sem "
            "venda; confirme a completude da fonte."
        )
    if metric in ("units_sold", "net_revenue") and excluded_rows:
        assumptions.append(
            f"{excluded_rows} linha(s) de pedidos cancelados ou devolvidos foram "
            "excluídas da demanda e da receita."
        )
    if incomplete_rows:
        warnings.append(
            f"{incomplete_rows} linha(s) sem data ou valor utilizável foram ignoradas."
        )
    if metric == "ads_spend" and selected_ads_grain:
        assumptions.append(
            f"Somente o grão {selected_ads_grain} de Ads foi agregado; grãos não são "
            "somados entre si."
        )
    assumptions.append(
        "A previsão é um cenário estatístico; não representa garantia de venda, "
        "receita ou gasto futuro."
    )

    reason = None
    if not numeric or max(numeric) == 0:
        reason = "A série é constante em zero; não há variação para prever."
    elif observed_days < MIN_FORECAST_POINTS:
        reason = (
            f"São necessários ao menos {MIN_FORECAST_POINTS} dias observados; "
            f"a série tem {observed_days}."
        )
    elif density < MIN_DENSITY:
        reason = (
            f"Cobertura insuficiente: {observed_days} dias observados em "
            f"{calendar_days} ({density * 100:.1f}%). A previsão exigiria densidade "
            f"de pelo menos {MIN_DENSITY * 100:.0f}%."
        )

    if reason:
        return _insufficient(
            metric=metric,
            grain="day",
            scope=scope,
            reason=reason,
            period=period,
            currency=currency,
            coverage=coverage,
            calculated_at=calculated_at,
            data_as_of=data_as_of,
            last_observation_date=last_day.isoformat(),
            warnings=warnings,
            assumptions=assumptions,
            fingerprint=fingerprint,
            ads_grain=selected_ads_grain,
            history=history,
        )

    forecast = forecast_series(numeric, horizon=horizon)
    if forecast is None:
        return _insufficient(
            metric=metric,
            grain="day",
            scope=scope,
            reason="O histórico não permitiu validar nenhum modelo com origem móvel.",
            period=period,
            currency=currency,
            coverage=coverage,
            calculated_at=calculated_at,
            data_as_of=data_as_of,
            last_observation_date=last_day.isoformat(),
            warnings=warnings,
            assumptions=assumptions,
            fingerprint=fingerprint,
            ads_grain=selected_ads_grain,
            history=history,
        )

    forecast_points = []
    for offset, (value, lower, upper) in enumerate(
        zip(forecast["forecast"], forecast["lower"], forecast["upper"]), start=1
    ):
        forecast_points.append(
            {
                "date": (end + timedelta(days=offset)).isoformat(),
                "value": _money(value),
                "lower": _money(lower),
                "upper": _money(upper),
            }
        )

    backtest = [
        {
            "model": row["model"],
            "label": row["label"],
            "mae": _money(row["mae"]),
            "rmse": _money(row["rmse"]),
            "mape_percent": _ratio(
                None if row.get("mape") is None else row["mape"] * 100
            ),
            "skill": _ratio(row.get("skill")),
            "n_test": row.get("n_test"),
        }
        for row in forecast["backtest"]
    ]

    if not forecast["beats_naive"]:
        warnings.append(
            "O modelo escolhido não superou o método ingênuo de forma relevante; "
            "trate a projeção como cenário base e use a faixa de 80%."
        )
    warnings.append(
        "Intervalo de 80% calculado pelo erro histórico do modelo; não é uma "
        "probabilidade de o resultado acontecer."
    )

    return {
        "status": "ok",
        "reason": None,
        "metric_id": metric,
        "label": METRICS[metric]["label"],
        "unit": METRICS[metric]["unit"],
        "currency_code": currency,
        "grain": "day",
        "ads_grain": selected_ads_grain,
        "scope": scope,
        "period": period,
        "data_as_of": data_as_of,
        "last_observation_date": last_day.isoformat(),
        "calculated_at": calculated_at,
        "coverage": coverage,
        "history": history,
        "forecast": forecast_points,
        "model": {
            "id": forecast["model"],
            "label": forecast["model_label"],
            "mae": _money(forecast["mae"]),
            "mape_percent": _ratio(
                None if forecast.get("mape") is None else forecast["mape"] * 100
            ),
            "skill": _ratio(forecast["skill"]),
            "beats_naive": forecast["beats_naive"],
            "n_obs": forecast["n_obs"],
            "min_train": forecast["min_train"],
            "horizon": forecast["horizon"],
        },
        "backtest": backtest,
        "skill": _ratio(forecast["skill"]),
        "beats_naive": forecast["beats_naive"],
        "interval_level": forecast["interval_level"],
        "assumptions": assumptions,
        "warnings": warnings + [forecast["note"]],
        "fingerprint": fingerprint,
        "methodology": {
            "method": forecast["method"],
            "model_selection": "Menor MAE na validação com origem móvel",
            "min_points": MIN_FORECAST_POINTS,
            "min_density": MIN_DENSITY,
            "source": source_label,
        },
        "lineage": {
            "transform_ids": ["forecast_daily"],
            "metric_catalog_version": metric_catalog_version(),
            "data_fingerprint": store.data_fingerprint() if hasattr(store, "data_fingerprint") else None,
        },
    }


def _fingerprint(
    store: Any,
    metric: str,
    grain: str,
    scope: dict[str, Any],
    horizon: int,
    date_from: date | None,
    date_to: date | None,
    ads_grain: str | None,
) -> str:
    payload = {
        "metric": metric,
        "grain": grain,
        "scope": scope,
        "horizon": horizon,
        "date_from": date_from.isoformat() if date_from else None,
        "date_to": date_to.isoformat() if date_to else None,
        "ads_grain": ads_grain,
        "data_fingerprint": store.data_fingerprint() if hasattr(store, "data_fingerprint") else None,
        "metric_catalog_version": metric_catalog_version(),
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()
