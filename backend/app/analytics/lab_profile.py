"""Perfil de dados (EDA) do resultado de uma consulta do Laboratório.

Análise exploratória, não causal: descreve cada coluna, aponta qualidade e relações entre colunas numéricas. Correlação
(Spearman e Pearson) usa só as linhas em que as duas colunas existem e avisa quando a amostra é pequena. Dinheiro
chega como ``Decimal``; aqui vira número para estatística, e a conta de negócio continua nas telas oficiais.
"""

from __future__ import annotations

import math
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from itertools import pairwise
from typing import Any

import numpy as np
from scipy.stats import rankdata

PROFILE_VERSION = "lab_profile/v1"
MIN_RELIABLE_ROWS = 30
MAX_CORRELATION_COLUMNS = 12
MAX_PAIRS = 15
TOP_VALUES = 10
HISTOGRAM_BINS = 12
ID_LIKE_MIN_ROWS = 20
ID_LIKE_RATIO = 0.9
NOTES = [
    "Análise exploratória: descreve os dados importados, não explica causas. Correlação não é causa.",
    "Linhas sem valor ficam fora de cada conta; ausente nunca é tratado como zero.",
]


def _number(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float, Decimal)):
        number = float(value)
        return None if math.isnan(number) or math.isinf(number) else number
    return None


def _day(value: Any) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    return value if isinstance(value, date) else None


def _numeric(name: str, values: list[Any], total: int) -> dict[str, Any]:
    present = np.array([n for n in (_number(v) for v in values) if n is not None], dtype=float)
    base = _base(name, "number", total, len(present), len(set(present.tolist())))
    if not len(present):
        return base
    q05, q25, q50, q75, q95 = np.percentile(present, [5, 25, 50, 75, 95])
    iqr = q75 - q25
    low, high = q25 - 1.5 * iqr, q75 + 1.5 * iqr
    counts, edges = np.histogram(present, bins=min(HISTOGRAM_BINS, max(1, base["distinct"])))
    base |= {
        "min": float(present.min()), "max": float(present.max()), "mean": float(present.mean()),
        "std": float(present.std(ddof=1)) if len(present) > 1 else None, "median": float(q50),
        "p05": float(q05), "p25": float(q25), "p75": float(q75), "p95": float(q95),
        "zeros": int((present == 0).sum()), "negatives": int((present < 0).sum()),
        "outliers_iqr": {"low": int((present < low).sum()), "high": int((present > high).sum()),
                         "lower_fence": float(low), "upper_fence": float(high)},
        "histogram": {"edges": [float(e) for e in edges], "counts": [int(c) for c in counts]},
    }
    return base


def _base(name: str, kind: str, total: int, present: int, distinct: int) -> dict[str, Any]:
    missing = total - present
    return {"name": name, "kind": kind, "n": present, "missing": missing,
            "missing_pct": 0.0 if not total else missing * 100 / total, "distinct": distinct}


def _text(name: str, values: list[Any], total: int) -> dict[str, Any]:
    present = [str(v) for v in values if v is not None]
    counter = Counter(present)
    base = _base(name, "text", total, len(present), len(counter))
    base["top"] = [{"value": value, "count": count, "pct": count * 100 / len(present)}
                   for value, count in counter.most_common(TOP_VALUES)]
    base["looks_like_id"] = len(present) >= ID_LIKE_MIN_ROWS and len(counter) >= ID_LIKE_RATIO * len(present)
    base["max_length"] = max((len(v) for v in present), default=0)
    return base


def _granularity(days: list[date]) -> tuple[str | None, int | None]:
    """Granularidade da série (dia, semana ou mês) e quantos períodos faltam entre o primeiro e o último.

    Só responde quando a série tem ritmo claro; datas soltas devolvem (None, None) em vez de um número enganoso, como
    "294 dias sem registro" numa série mensal.
    """
    if len(days) < 3:
        return None, None
    gaps = [(b - a).days for a, b in pairwise(days)]
    span = (days[-1] - days[0]).days + 1
    if gaps.count(1) * 2 >= len(gaps) and span <= 1000:
        return "dia", span - len(days)
    if all(gap % 7 == 0 for gap in gaps) and gaps.count(7) * 2 >= len(gaps):
        return "semana", (days[-1] - days[0]).days // 7 + 1 - len(days)
    if len({d.day for d in days}) == 1:
        months = (days[-1].year - days[0].year) * 12 + days[-1].month - days[0].month + 1
        return "mês", months - len(days)
    return None, None


def _dates(name: str, values: list[Any], total: int) -> dict[str, Any]:
    days = sorted({d for d in (_day(v) for v in values) if d is not None})
    present = sum(1 for v in values if _day(v) is not None)
    base = _base(name, "date", total, present, len(days))
    if days:
        granularity, missing = _granularity(days)
        base |= {"min": days[0].isoformat(), "max": days[-1].isoformat(), "span_days": (days[-1] - days[0]).days + 1,
                 "granularity": granularity, "missing_periods": missing}
    return base


def _bools(name: str, values: list[Any], total: int) -> dict[str, Any]:
    flags = [v for v in values if isinstance(v, bool)]
    base = _base(name, "bool", total, len(flags), len(set(flags)))
    base |= {"true": sum(1 for v in flags if v), "false": sum(1 for v in flags if not v)}
    return base


def _strength(value: float) -> str:
    size = abs(value)
    return "forte" if size >= 0.7 else "moderada" if size >= 0.4 else "fraca" if size >= 0.2 else "desprezível"


def _correlations(numeric: dict[str, list[float | None]]) -> dict[str, Any]:
    usable = [name for name, values in numeric.items()
              if len({v for v in values if v is not None}) > 1][:MAX_CORRELATION_COLUMNS]
    pairs: list[dict[str, Any]] = []
    matrix: list[list[float | None]] = [[None] * len(usable) for _ in usable]
    for i, first in enumerate(usable):
        matrix[i][i] = 1.0
        for j in range(i + 1, len(usable)):
            second = usable[j]
            both = [(a, b) for a, b in zip(numeric[first], numeric[second], strict=True) if a is not None and b is not None]
            if len(both) < 3:
                continue
            x, y = np.array([p[0] for p in both]), np.array([p[1] for p in both])
            if np.ptp(x) == 0 or np.ptp(y) == 0:
                continue
            spearman = float(np.corrcoef(rankdata(x), rankdata(y))[0, 1])
            pearson = float(np.corrcoef(x, y)[0, 1])
            matrix[i][j] = matrix[j][i] = spearman
            pairs.append({"a": first, "b": second, "n": len(both), "spearman": spearman, "pearson": pearson,
                          "strength": _strength(spearman), "low_sample": len(both) < MIN_RELIABLE_ROWS})
    pairs.sort(key=lambda p: abs(p["spearman"]), reverse=True)
    return {"method": "spearman", "columns": usable, "matrix": matrix, "pairs": pairs[:MAX_PAIRS],
            "min_reliable_rows": MIN_RELIABLE_ROWS}


def profile(columns: list[dict[str, str]], rows: list[tuple[Any, ...]], *, truncated: bool = False) -> dict[str, Any]:
    total = len(rows)
    result: dict[str, Any] = {"analysis_type": "exploratory_profile", "version": PROFILE_VERSION, "rows": total,
                              "status": "ok" if total else "empty", "columns": [], "warnings": [], "notes": list(NOTES),
                              "correlations": {"method": "spearman", "columns": [], "matrix": [], "pairs": [],
                                               "min_reliable_rows": MIN_RELIABLE_ROWS},
                              "quality": {"duplicate_rows": 0, "constant_columns": [], "empty_columns": [],
                                          "high_missing_columns": []}}
    if not total:
        return result
    numeric: dict[str, list[float | None]] = {}
    for index, column in enumerate(columns):
        values = [row[index] for row in rows]
        kind = column["kind"]
        if kind == "number":
            stats = _numeric(column["name"], values, total)
            numeric[column["name"]] = [_number(v) for v in values]
        elif kind == "date":
            stats = _dates(column["name"], values, total)
        elif kind == "bool":
            stats = _bools(column["name"], values, total)
        else:
            stats = _text(column["name"], values, total)
        stats["type"] = column.get("type", "")
        result["columns"].append(stats)
    quality = result["quality"]
    for stats in result["columns"]:
        if stats["n"] == 0:
            quality["empty_columns"].append(stats["name"])
        elif stats["distinct"] == 1 and stats["missing"] == 0:
            quality["constant_columns"].append(stats["name"])
        if stats["n"] and stats["missing_pct"] >= 50:
            quality["high_missing_columns"].append(stats["name"])
    quality["duplicate_rows"] = total - len({tuple(map(repr, row)) for row in rows})
    result["correlations"] = _correlations(numeric)
    warnings = result["warnings"]
    if total < MIN_RELIABLE_ROWS:
        warnings.append(f"Poucas linhas ({total}): estatística e correlação instáveis; trate como pista, não como conclusão.")
    if truncated:
        warnings.append("O perfil usou só as primeiras linhas do resultado; filtre ou agregue para cobrir tudo.")
    if quality["empty_columns"]:
        warnings.append("Colunas sem nenhum valor: " + ", ".join(quality["empty_columns"]) + ".")
    if quality["high_missing_columns"]:
        warnings.append("Colunas com metade ou mais dos valores ausentes: " + ", ".join(quality["high_missing_columns"]) + ".")
    if quality["duplicate_rows"]:
        warnings.append(f"{quality['duplicate_rows']} linha(s) repetida(s) no resultado.")
    return result
