"""Estimadores estatísticos e previsão de séries usados pelo cockpit.

Este módulo concentra a matemática que o app antigo fazia em ``stats.py`` e
``tab_*``: intervalos de confiança, testes de hipótese com correção para
múltiplas comparações, detecção de outliers, tendência monotônica e previsão
com validação walk-forward.

Regras de contrato:

- A entrada e a saída numérica são ``float`` porque são estimativas
  estatísticas, não lançamentos financeiros. O serviço que serializa valores
  monetários converte para ``Decimal`` antes de responder. A exceção é
  ``wilson_interval``: o intervalo de conversão vira ponto percentual em tela e
  export, então ele trabalha em ``Decimal`` e quem precisa de ``float``
  converte na borda.
- Nenhum modelo é escolhido por ajuste no próprio dado de treino. A escolha
  usa origem móvel (walk-forward) e é comparada ao método ingênuo.
- Sem histórico mínimo, a função devolve ``None``; não inventa previsão.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from decimal import Decimal
from typing import Any

import numpy as np
from scipy import stats as scipy_stats
from scipy.optimize import minimize

MIN_FORECAST_POINTS = 10
MIN_TRAIN_POINTS = 6
INTERVAL_LEVEL = 0.80
Z_80 = 1.2815515655446004
# Mesmos z em Decimal, para o intervalo de Wilson (95% e 80% de confiança).
WILSON_Z_95 = Decimal("1.959963984540054")
WILSON_Z_80 = Decimal("1.2815515655446004")
ZERO = Decimal(0)
ONE = Decimal(1)

MODEL_LABELS: dict[str, str] = {
    "ingenuo": "Ingênuo (repete o último valor)",
    "media_3": "Média móvel de 3 períodos",
    "tendencia_6": "Tendência linear dos últimos 6 períodos",
    "holt_amortecido": "Holt com tendência amortecida",
}


def wilson_interval(
    successes: Decimal | int,
    trials: Decimal | int,
    z: Decimal = WILSON_Z_95,
) -> tuple[Decimal, Decimal] | None:
    """Intervalo de Wilson para uma proporção — a única implementação do projeto.

    É mais confiável que o intervalo normal quando a proporção é pequena ou o
    número de tentativas é moderado, que é o caso típico de conversão de Ads.

    Em Decimal porque o resultado vira ponto percentual em tela e export; quem
    precisa de float converte na borda. Sem tentativas não há intervalo: ``None``,
    nunca ``(0, 0)`` — zero ali seria afirmar uma conversão medida.

    ``z`` escolhe o nível: ``WILSON_Z_95`` (padrão) ou ``WILSON_Z_80``.
    """

    total = Decimal(trials)
    if total <= 0:
        return None
    p = min(max(Decimal(successes) / total, ZERO), ONE)
    z2 = z * z
    denominator = ONE + z2 / total
    centre = (p + z2 / (Decimal(2) * total)) / denominator
    variance = p * (ONE - p) / total + z2 / (Decimal(4) * total * total)
    margin = z * variance.sqrt() / denominator
    # Nos extremos o limite é exato por definição: sem nenhum sucesso o piso é 0 e com
    # todos é 1. Sem isto sobra o resíduo de arredondamento do Decimal (1E-28 em vez de 0).
    low = ZERO if p == ZERO else max(ZERO, centre - margin)
    high = ONE if p == ONE else min(ONE, centre + margin)
    return low, high


def two_proportion_test(
    successes_a: float,
    trials_a: float,
    successes_b: float,
    trials_b: float,
) -> dict[str, Any]:
    """Compara duas proporções independentes.

    Usa Fisher exato quando alguma frequência esperada é menor que 10 e o teste
    z de duas proporções nos demais casos. A diferença e o intervalo de 95% são
    sempre descritivos; o valor-p não prova causalidade.
    """

    if trials_a <= 0 or trials_b <= 0:
        return {
            "p1": None,
            "p2": None,
            "diff": None,
            "ci_low": None,
            "ci_high": None,
            "statistic": None,
            "p_value": None,
            "method": "unavailable",
            "relative_lift": None,
        }

    p1 = successes_a / trials_a
    p2 = successes_b / trials_b
    pooled = (successes_a + successes_b) / (trials_a + trials_b)
    expected = min(
        trials_a * pooled,
        trials_a * (1 - pooled),
        trials_b * pooled,
        trials_b * (1 - pooled),
    )
    standard_error = math.sqrt(p1 * (1 - p1) / trials_a + p2 * (1 - p2) / trials_b)
    diff = p1 - p2
    if standard_error > 0:
        ci_low, ci_high = diff - 1.96 * standard_error, diff + 1.96 * standard_error
    else:
        ci_low = ci_high = None

    if expected < 10:
        table = [
            [max(0.0, successes_a), max(0.0, trials_a - successes_a)],
            [max(0.0, successes_b), max(0.0, trials_b - successes_b)],
        ]
        _, p_value = scipy_stats.fisher_exact(table)
        statistic = None
        method = "Fisher exato"
    else:
        pooled_se = math.sqrt(pooled * (1 - pooled) * (1 / trials_a + 1 / trials_b))
        statistic = diff / pooled_se if pooled_se > 0 else None
        p_value = (
            2 * scipy_stats.norm.sf(abs(statistic)) if statistic is not None else None
        )
        method = "Z de duas proporções"

    return {
        "p1": p1,
        "p2": p2,
        "diff": diff,
        "ci_low": ci_low,
        "ci_high": ci_high,
        "statistic": statistic,
        "p_value": float(p_value) if p_value is not None else None,
        "method": method,
        "relative_lift": (p1 / p2 - 1) if p2 > 0 else None,
    }


def holm_adjust(p_values: Sequence[float]) -> list[float]:
    """Correção de Holm-Bonferroni para múltiplos testes.

    Controla a probabilidade de ao menos um falso positivo no conjunto de
    hipóteses, sem exigir independência entre os testes.
    """

    values = [float(value) for value in p_values]
    total = len(values)
    order = sorted(range(total), key=lambda index: values[index])
    adjusted = [1.0] * total
    running = 0.0
    for rank, index in enumerate(order):
        candidate = min(1.0, (total - rank) * values[index])
        running = max(running, candidate)
        adjusted[index] = running
    return adjusted


def modified_z_scores(values: Sequence[float]) -> list[float]:
    """Z-score modificado (Iglewicz-Hoaglin), resistente a valores extremos.

    Usa mediana e desvio absoluto mediano (MAD). O critério usual é |z| >= 3,5.
    Série constante devolve zeros, não falsos positivos.
    """

    array = np.asarray([float(value) for value in values], dtype=float)
    if array.size == 0:
        return []
    median = float(np.median(array))
    mad = float(np.median(np.abs(array - median)))
    if mad == 0:
        fallback = float(np.mean(np.abs(array - median))) * 1.253314
        if fallback == 0:
            return [0.0] * array.size
        mad = fallback
    scores = 0.6745 * (array - median) / mad
    return [float(score) for score in scores]


def mann_kendall(values: Sequence[float]) -> dict[str, Any]:
    """Teste de tendência monotônica com inclinação de Theil-Sen."""

    array = np.asarray([float(value) for value in values], dtype=float)
    if array.size < 3 or float(np.ptp(array)) == 0:
        return {
            "tau": None,
            "p_value": None,
            "slope_per_period": None,
            "n": int(array.size),
            "direction": "flat" if array.size >= 3 else "unavailable",
            "significant": False,
            "method": "Mann-Kendall",
        }
    result = scipy_stats.kendalltau(np.arange(array.size), array)
    tau = float(result.statistic)
    p_value = float(result.pvalue)
    slope = float(
        scipy_stats.theilslopes(array, np.arange(array.size)).slope
    )
    significant = p_value < 0.05 and tau != 0
    direction = (
        "up" if significant and tau > 0 else "down" if significant and tau < 0 else "flat"
    )
    return {
        "tau": tau,
        "p_value": p_value,
        "slope_per_period": slope,
        "n": int(array.size),
        "direction": direction,
        "significant": significant,
        "method": "Mann-Kendall",
    }


def spearman_correlation(x_values: Sequence[float], y_values: Sequence[float]) -> float | None:
    """Correlação de postos; ``None`` quando não há variação suficiente."""

    x = np.asarray([float(value) for value in x_values], dtype=float)
    y = np.asarray([float(value) for value in y_values], dtype=float)
    if x.size < 3 or y.size != x.size or float(np.ptp(x)) == 0 or float(np.ptp(y)) == 0:
        return None
    return float(scipy_stats.spearmanr(x, y).statistic)


# ---------------------------------------------------------------------------
# Previsão
# ---------------------------------------------------------------------------


def _holt_damped(y: np.ndarray, horizon: int) -> np.ndarray:
    """Holt aditivo com tendência amortecida, estimado por mínimos quadrados."""

    initial_trend = (y[1] - y[0]) if y.size > 1 else 0.0
    span = max(1.0, float(np.ptp(y)))
    initial = np.array([0.5, 0.1, 0.95, y[0], initial_trend])
    bounds = [
        (0.01, 0.99),
        (0.0, 0.99),
        (0.80, 0.98),
        (y[0] - 2 * span, y[0] + 2 * span),
        (-span, span),
    ]

    def objective(params: np.ndarray) -> float:
        alpha, beta, phi, level, trend = params
        error_sum = 0.0
        for value in y:
            forecast = level + phi * trend
            error = value - forecast
            error_sum += error * error
            level, trend = forecast + alpha * error, phi * trend + alpha * beta * error
        return error_sum

    best = minimize(objective, initial, method="L-BFGS-B", bounds=bounds)
    alpha, beta, phi, level, trend = best.x if best.success else initial
    for value in y:
        forecast = level + phi * trend
        error = value - forecast
        level, trend = forecast + alpha * error, phi * trend + alpha * beta * error
    return np.array(
        [
            level + sum(phi**step for step in range(1, k + 1)) * trend
            for k in range(1, horizon + 1)
        ],
        dtype=float,
    )


def _predict(model: str, y: np.ndarray, horizon: int) -> np.ndarray:
    if model == "ingenuo":
        return np.repeat(y[-1], horizon)
    if model == "media_3":
        return np.repeat(float(y[-min(3, y.size) :].mean()), horizon)
    if model == "tendencia_6":
        window = min(6, y.size)
        x = np.arange(window, dtype=float)
        slope, intercept = np.polyfit(x, y[-window:], 1)
        return intercept + slope * (window - 1 + np.arange(1, horizon + 1))
    if model == "holt_amortecido":
        return _holt_damped(y, horizon)
    raise ValueError(f"Modelo de previsão desconhecido: {model}")


def forecast_series(
    values: Sequence[float],
    *,
    horizon: int = 4,
    min_train: int = MIN_TRAIN_POINTS,
    non_negative: bool = True,
) -> dict[str, Any] | None:
    """Previsão com origem móvel, faixa de 80% e comparação ao ingênuo.

    Requer pelo menos ``MIN_FORECAST_POINTS`` observações e dois pontos de
    treino além de ``min_train``. Devolve ``None`` quando não há histórico
    suficiente para validar qualquer modelo.
    """

    if horizon < 1:
        raise ValueError("O horizonte precisa ser pelo menos 1.")
    y = np.asarray([float(value) for value in values], dtype=float)
    if y.size < max(MIN_FORECAST_POINTS, min_train + 3):
        return None
    if not np.all(np.isfinite(y)):
        raise ValueError("A série contém valores não finitos.")

    models = list(MODEL_LABELS)
    errors: dict[str, dict[int, list[float]]] = {
        model: {step: [] for step in range(1, horizon + 1)} for model in models
    }
    percentage_errors: dict[str, list[float]] = {model: [] for model in models}

    for origin in range(min_train, y.size):
        available_steps = min(horizon, y.size - origin)
        for model in models:
            try:
                predictions = _predict(model, y[:origin], available_steps)
            except (ValueError, np.linalg.LinAlgError):
                continue
            for step in range(1, available_steps + 1):
                errors[model][step].append(float(y[origin + step - 1] - predictions[step - 1]))
            if y[origin] != 0:
                percentage_errors[model].append(
                    float(abs(y[origin] - predictions[0]) / abs(y[origin]))
                )

    table: list[dict[str, Any]] = []
    for model in models:
        step_one = errors[model][1]
        if not step_one:
            continue
        mae = float(np.mean(np.abs(step_one)))
        rmse = float(np.sqrt(np.mean(np.square(step_one))))
        table.append(
            {
                "model": model,
                "label": MODEL_LABELS[model],
                "mae": mae,
                "rmse": rmse,
                "mape": (
                    float(np.mean(percentage_errors[model]))
                    if percentage_errors[model]
                    else None
                ),
                "n_test": len(step_one),
            }
        )

    if not table:
        return None
    naive = next((row for row in table if row["model"] == "ingenuo"), None)
    if naive is None:
        return None
    naive_mae = float(naive["mae"])
    for row in table:
        row["skill"] = (
            1 - float(row["mae"]) / naive_mae if naive_mae > 0 else 0.0
        )

    selected = min(table, key=lambda row: float(row["mae"]))
    predictions = _predict(str(selected["model"]), y, horizon)
    lower: list[float] = []
    upper: list[float] = []
    for step in range(1, horizon + 1):
        step_errors = errors[str(selected["model"])][step]
        if len(step_errors) >= 3:
            sigma = float(np.sqrt(np.mean(np.square(step_errors))))
        else:
            sigma = float(selected["rmse"]) * math.sqrt(step)
        sigma = max(sigma, float(selected["rmse"]))
        lower.append(float(predictions[step - 1] - Z_80 * sigma))
        upper.append(float(predictions[step - 1] + Z_80 * sigma))

    forecast_values = [float(value) for value in predictions]
    if non_negative:
        forecast_values = [max(0.0, value) for value in forecast_values]
        lower = [max(0.0, value) for value in lower]
        upper = [max(0.0, value) for value in upper]
        upper = [max(upper[index], forecast_values[index]) for index in range(horizon)]
        lower = [min(lower[index], forecast_values[index]) for index in range(horizon)]

    skill = float(selected["skill"])
    beats_naive = str(selected["model"]) != "ingenuo" and skill > 0.05
    if beats_naive:
        note = (
            "O modelo escolhido teve erro menor que repetir o último valor na "
            "validação com origem móvel."
        )
    elif str(selected["model"]) == "ingenuo":
        note = (
            "Nenhum modelo superou repetir o último valor; a previsão é um "
            "cenário base, não uma vantagem estatística."
        )
    else:
        note = (
            "O modelo escolhido não superou o método ingênuo de forma "
            "relevante; trate o ponto como cenário base e use a faixa."
        )

    return {
        "model": selected["model"],
        "model_label": selected["label"],
        "forecast": forecast_values,
        "lower": lower,
        "upper": upper,
        "backtest": sorted(table, key=lambda row: float(row["mae"])),
        "mae": float(selected["mae"]),
        "mape": selected["mape"],
        "skill": skill,
        "beats_naive": beats_naive,
        "n_obs": int(y.size),
        "min_train": int(min_train),
        "horizon": int(horizon),
        "interval_level": INTERVAL_LEVEL,
        "note": note,
        "method": "Validação com origem móvel; faixa de 80% pelo erro histórico",
    }
