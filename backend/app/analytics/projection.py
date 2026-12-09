"""Projeção do fechamento do mês e ritmo para a meta, a partir do faturamento diário.

Predição responsável (AGENTS §6.1): baseline ingênuo, validação walk-forward, erro medido e ``insufficient_history``.

* Série diária de faturamento bruto, só de dias completos; dia faltando no intervalo observado é lacuna, nunca zero.
* Método: realizado do mês + média por dia da semana das últimas 8 semanas para os dias que faltam.
* Baselines: ritmo do mês (realizado ÷ dias passados × dias do mês) e repetir o mês anterior.
* Backtest walk-forward: para cada mês inteiramente observado e cada corte (dia 7, 14 e 21), projeta o mês só com dados
  até o corte e compara com o total real. O método do dia da semana só é usado se errar menos que o ritmo do mês;
  empate não é vitória.
* A faixa é o erro médio medido no backtest (MAPE), não um intervalo de confiança: o pior caso medido vai junto.
* Menos de 6 testes, histórico curto ou dia sem registro: ``insufficient_history`` com o motivo. Nesse caso sobra só o
  ritmo do mês, marcado como não validado.
* Datas promocionais (novembro e dezembro) viram aviso: com menos de um ano de histórico o método não as aprende.
"""

from __future__ import annotations

import calendar
from collections.abc import Mapping
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

CUTS = (7, 14, 21)
TRAIN_DAYS = 56
MIN_TRAIN_DAYS = 28
MIN_BACKTEST_TESTS = 6

_CENT = Decimal("0.01")
_TENTH = Decimal("0.1")
_PROMOTIONAL_MONTHS = {"11", "12"}


def _cents(value: Decimal) -> Decimal:
    return value.quantize(_CENT, rounding=ROUND_HALF_UP)


def _money(value: Decimal | None) -> str | None:
    return None if value is None else str(_cents(value))


def _tenth(value: Decimal) -> str:
    return str(value.quantize(_TENTH, rounding=ROUND_HALF_UP))


def _month_bounds(day: date) -> tuple[date, date]:
    return day.replace(day=1), day.replace(day=calendar.monthrange(day.year, day.month)[1])


def _gaps(daily: Mapping[date, Decimal]) -> list[date]:
    if not daily:
        return []
    first, last = min(daily), max(daily)
    return [first + timedelta(days=i) for i in range((last - first).days + 1) if first + timedelta(days=i) not in daily]


def _dow_means(daily: Mapping[date, Decimal], cut: date) -> dict[int, Decimal] | None:
    """Média por dia da semana nas últimas 8 semanas até ``cut`` (inclusive). ``None`` se não há base."""
    by_weekday: dict[int, list[Decimal]] = {i: [] for i in range(7)}
    known = 0
    for day, value in daily.items():
        if cut - timedelta(days=TRAIN_DAYS - 1) <= day <= cut:
            by_weekday[day.weekday()].append(value)
            known += 1
    if known < MIN_TRAIN_DAYS or any(len(values) < 2 for values in by_weekday.values()):
        return None
    return {i: sum(values, Decimal(0)) / len(values) for i, values in by_weekday.items()}


def _spread(total: Decimal, weights: list[Decimal]) -> list[Decimal]:
    """Reparte ``total`` em centavos pelos pesos, com soma exata (arredonda o acumulado, não cada parte)."""
    whole = sum(weights, Decimal(0))
    out: list[Decimal] = []
    done = Decimal(0)
    running = Decimal(0)
    for weight in weights:
        running += weight
        target = _cents(total * running / whole) if whole > 0 else _cents(total * (len(out) + 1) / len(weights))
        out.append(target - done)
        done = target
    return out


def _mtd(daily: Mapping[date, Decimal], month_start: date, cut: date) -> Decimal:
    return sum((v for d, v in daily.items() if month_start <= d <= cut), Decimal(0))


def _previous_month_total(daily: Mapping[date, Decimal], month_start: date) -> tuple[str, Decimal] | None:
    prev_end = month_start - timedelta(days=1)
    prev_start, _ = _month_bounds(prev_end)
    days = [prev_start + timedelta(days=i) for i in range((prev_end - prev_start).days + 1)]
    if not all(d in daily for d in days):
        return None
    return prev_start.isoformat()[:7], sum((daily[d] for d in days), Decimal(0))


def backtest(daily: Mapping[date, Decimal]) -> list[dict[str, Any]]:
    """Walk-forward: cada linha projeta um mês inteiro só com dados até o corte e compara com o total real."""
    if not daily or _gaps(daily):
        return []
    first, last = min(daily), max(daily)
    rows: list[dict[str, Any]] = []
    month_start = first.replace(day=1)
    while True:
        start, end = _month_bounds(month_start)
        if end > last:
            break
        if start >= first:
            actual = sum((daily[start + timedelta(days=i)] for i in range((end - start).days + 1)), Decimal(0))
            previous = _previous_month_total(daily, start)
            for cut_day in CUTS:
                cut = start + timedelta(days=cut_day - 1)
                means = _dow_means(daily, cut)
                if means is None:
                    continue
                done = _mtd(daily, start, cut)
                remaining = [cut + timedelta(days=i) for i in range(1, (end - cut).days + 1)]
                model = done + sum((_cents(means[d.weekday()]) for d in remaining), Decimal(0))
                run_rate = _cents(done / cut_day * (end - start).days + done / cut_day) if cut_day else None
                projections = {"dia_da_semana": model, "ritmo_do_mes": run_rate,
                               "mes_anterior": previous[1] if previous else None}
                rows.append({
                    "month": start.isoformat()[:7], "cut_day": cut_day, "actual": _money(actual),
                    **{name: _money(value) for name, value in projections.items()},
                    "error_pct": {name: None if value is None else _tenth(abs(value - actual) / actual * 100)
                                  for name, value in projections.items()},
                })
        month_start = (end + timedelta(days=1))
    return rows


def _mape(rows: list[dict[str, Any]], method: str) -> Decimal | None:
    errors = [Decimal(r["error_pct"][method]) for r in rows if r["error_pct"][method] is not None]
    return sum(errors, Decimal(0)) / len(errors) if errors else None


def _backtest_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    mape = {name: _mape(rows, name) for name in ("dia_da_semana", "ritmo_do_mes", "mes_anterior")}
    model, naive = mape["dia_da_semana"], mape["ritmo_do_mes"]
    errors = [Decimal(r["error_pct"]["dia_da_semana"]) for r in rows]
    return {
        "tests": len(rows),
        "months": sorted({r["month"] for r in rows}),
        "cuts": list(CUTS),
        "mape": {name: None if value is None else _tenth(value) for name, value in mape.items()},
        "worst_pct": _tenth(max(errors)) if errors else None,
        "beats_baseline": bool(model is not None and naive is not None and model < naive),
        "rows": rows,
    }


def _caveats(month: str, days_elapsed: int, window_start: date | None = None) -> list[str]:
    notes = [
        "A faixa é o erro médio do teste com meses anteriores, não uma garantia: o mês real pode ficar fora dela.",
    ]
    if month[5:7] in _PROMOTIONAL_MONTHS:
        notes.append("Este mês tem datas promocionais que o método não conhece e o histórico tem menos de um ano para aprendê-las; "
                     "o erro real pode passar da faixa.")
    if month[5:7] == "12" and window_start is not None and window_start <= date(int(month[:4]), 11, 30):
        notes.append("O perfil por dia da semana usa as últimas 8 semanas, que incluem a Black Friday; isso tende a "
                     "elevar a projeção de dezembro. Natal e 12.12 também não são aprendidos.")
    if days_elapsed < CUTS[0]:
        notes.append(f"O teste mediu cortes a partir do dia {CUTS[0]}; no começo do mês o erro tende a ser maior que o mostrado.")
    return notes


def _insufficient(base: dict[str, Any], reason: str, run_rate: Decimal | None) -> dict[str, Any]:
    return {**base, "status": "insufficient_history", "reason": reason, "projection": None, "backtest": None,
            "run_rate": {"central": _money(run_rate), "validated": False,
                         "note": "Se mantiver o ritmo do mês. Não foi validado contra meses anteriores, então não é previsão."},
            "remaining_days": [], "baselines": {"ritmo_do_mes": _money(run_rate), "mes_anterior": None},
            "previous_month": None, "growth_vs_previous_pct": None, "caveats": []}


def month_end_projection(daily: Mapping[date, Decimal], *, as_of: date) -> dict[str, Any]:
    """Projeta o fechamento do mês que contém o dia seguinte a ``as_of`` (último dia completo)."""
    first_day = as_of + timedelta(days=1)
    month_start, month_end = _month_bounds(first_day)
    days_in_month = (month_end - month_start).days + 1
    elapsed = (as_of - month_start).days + 1 if as_of >= month_start else 0
    remaining = [as_of + timedelta(days=i) for i in range(1, (month_end - as_of).days + 1)]
    actual = _mtd(daily, month_start, as_of) if elapsed else Decimal(0)
    run_rate = _cents(actual / elapsed * days_in_month) if elapsed else None
    base = {
        "month": month_start.isoformat()[:7], "as_of": as_of.isoformat(), "days_elapsed": elapsed,
        "days_in_month": days_in_month, "days_remaining": len(remaining), "actual_to_date": _money(actual),
        "actual_days": [{"date": d.isoformat(), "value": _money(daily[d])}
                        for d in sorted(daily) if month_start <= d <= as_of],
    }

    gaps = _gaps({d: v for d, v in daily.items() if d <= as_of})
    if gaps:
        return _insufficient(base, f"Há {len(gaps)} dia(s) sem registro entre {min(daily).isoformat()} e {as_of.isoformat()} "
                                   f"(o primeiro é {gaps[0].isoformat()}); dia sem registro não é lido como zero.", run_rate)
    history = {d: v for d, v in daily.items() if d <= as_of}
    means = _dow_means(history, as_of)
    if means is None:
        return _insufficient(base, "Histórico curto: o método precisa de pelo menos 4 semanas de vendas diárias completas.", run_rate)
    rows = backtest(history)
    if len(rows) < MIN_BACKTEST_TESTS:
        return _insufficient(
            base, f"Histórico insuficiente para validar: {len(rows)} teste(s) com meses anteriores; são necessários "
                  f"{MIN_BACKTEST_TESTS} (pelo menos 2 meses inteiros além do mês em andamento).", run_rate)

    summary = _backtest_summary(rows)
    beats = summary["beats_baseline"]
    use_model = beats or run_rate is None
    method = "dia_da_semana" if use_model else "ritmo_do_mes"
    if use_model:
        weights = [means[d.weekday()] for d in remaining]
        per_day = [_cents(w) for w in weights]
    else:
        per_day = _spread(actual / elapsed * len(remaining), [Decimal(1)] * len(remaining))
    central = actual + sum(per_day, Decimal(0))
    band = Decimal(summary["mape"][method]) if summary["mape"][method] is not None else Decimal(0)
    previous = _previous_month_total(daily, month_start)
    growth = None
    if previous and previous[1] > 0:
        growth = _tenth((central / previous[1] - 1) * 100)
    return {
        **base, "status": "ok",
        "projection": {
            "central": _money(central), "method": method, "error_band_pct": _tenth(band),
            "low": _money(central * (1 - Decimal(_tenth(band)) / 100)),
            "high": _money(central * (1 + Decimal(_tenth(band)) / 100)),
        },
        "remaining_days": [{"date": d.isoformat(), "projected": _money(v)} for d, v in zip(remaining, per_day, strict=True)],
        "baselines": {"ritmo_do_mes": _money(run_rate),
                      "mes_anterior": None if previous is None else _money(previous[1])},
        "backtest": summary,
        "previous_month": None if previous is None else {"month": previous[0], "total": _money(previous[1])},
        "growth_vs_previous_pct": growth,
        "caveats": _caveats(base["month"], elapsed, as_of - timedelta(days=TRAIN_DAYS - 1)),
        "run_rate": None,
    }


def _weeks(projection: dict[str, Any]) -> list[dict[str, Any]]:
    """Semanas (segunda a domingo) dos dias que faltam no mês, com a projeção de cada uma."""
    grouped: dict[date, list[tuple[date, Decimal]]] = {}
    for item in projection["remaining_days"]:
        day = date.fromisoformat(item["date"])
        grouped.setdefault(day - timedelta(days=day.weekday()), []).append((day, Decimal(item["projected"])))
    weeks = []
    for monday in sorted(grouped):
        days = grouped[monday]
        weeks.append({
            "from": days[0][0].isoformat(), "to": days[-1][0].isoformat(), "days": len(days),
            "partial": len(days) < 7, "projected": _money(sum((v for _, v in days), Decimal(0))), "required": None,
        })
    return weeks


def goal_pace(
    projection: dict[str, Any], *, target: Decimal | None,
    cost_coverage_pct: Decimal | None = None, min_margin_pct: Decimal | None = None,
) -> dict[str, Any]:
    """Ritmo necessário para a meta do mês, por semana. Sem projeção validada não inventa semanas."""
    contribution = {
        "status": "unavailable",
        "reason": ("A margem de contribuição precisa do custo do produto"
                   + (f" e ele cobre {_tenth(cost_coverage_pct)}% do faturamento." if cost_coverage_pct is not None else ".")
                   + " Sem isso, a margem mínima não pode ser conferida."),
    }
    base = {"min_contribution_margin_pct": None if min_margin_pct is None else str(min_margin_pct), "contribution": contribution}
    if projection.get("status") != "ok":
        return {**base, "status": "sem_projecao", "target": _money(target) if target and target > 0 else None, "weeks": []}

    weeks = _weeks(projection)
    actual = Decimal(projection["actual_to_date"])
    central = Decimal(projection["projection"]["central"])
    remaining_count = projection["days_remaining"]
    projected_remaining = central - actual
    if target is None or target <= 0:
        return {**base, "status": "sem_meta", "target": None, "weeks": weeks}

    remaining_goal = max(target - actual, Decimal(0))
    required = _spread(remaining_goal, [Decimal(w["projected"]) for w in weeks]) if weeks else []
    for week, value in zip(weeks, required, strict=True):
        week["required"] = _money(value)
    return {
        **base,
        "status": "meta_batida" if target <= actual else "ok",
        "target": _money(target), "actual_to_date": _money(actual), "projected_central": _money(central),
        "gap": _money(target - central), "on_track": central >= target,
        "pct_projected_of_target": _tenth(central / target * 100),
        "remaining_to_goal": _money(remaining_goal),
        "required_per_day": _money(remaining_goal / remaining_count) if remaining_count else None,
        "projected_per_day": _money(projected_remaining / remaining_count) if remaining_count else None,
        "weeks": weeks,
    }
