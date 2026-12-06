"""Estatística e séries temporais usadas pelas análises."""
from __future__ import annotations

import math
import warnings
from typing import Sequence

import numpy as np
from scipy import stats as st


def div(a: float, b: float) -> float:
    return float(a) / float(b) if b else 0.0


def wilson(k: float, n: float, z: float = 1.96) -> tuple[float, float]:
    """Intervalo de Wilson para uma proporção (bom para proporções pequenas e n moderado)."""
    if n <= 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


def two_prop(s1: float, n1: float, s2: float, n2: float) -> dict:
    """Compara duas proporções. Usa Fisher exato quando alguma frequência esperada é < 10 (sempre válido, só um pouco conservador)."""
    p1, p2 = div(s1, n1), div(s2, n2)
    tot_s, tot_n = s1 + s2, n1 + n2
    pp = div(tot_s, tot_n)
    exp_min = min(n1 * pp, n1 * (1 - pp), n2 * pp, n2 * (1 - pp))
    se_u = math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2) if n1 and n2 else float("nan")
    diff = p1 - p2
    ci = (diff - 1.96 * se_u, diff + 1.96 * se_u)
    if exp_min < 10:
        _, p = st.fisher_exact([[s1, n1 - s1], [s2, n2 - s2]])
        method, stat = "Fisher exato", float("nan")
    else:
        se = math.sqrt(pp * (1 - pp) * (1 / n1 + 1 / n2))
        stat = diff / se if se else float("nan")
        p = 2 * (1 - st.norm.cdf(abs(stat)))
        method = "Z de duas proporções"
    return dict(p1=p1, p2=p2, diff=diff, ci=ci, stat=stat, p=float(p), method=method,
                rr=div(p1, p2))


def holm(pvals: Sequence[float]) -> list[float]:
    m = len(pvals)
    order = sorted(range(m), key=lambda i: pvals[i])
    adj = [0.0] * m
    run = 0.0
    for rank, i in enumerate(order):
        run = max(run, min(1.0, (m - rank) * pvals[i]))
        adj[i] = run
    return adj


def robust_z(x: Sequence[float]) -> np.ndarray:
    """Z-score modificado (Iglewicz–Hoaglin): |z|>3,5 é outlier. Usa mediana e MAD."""
    a = np.asarray(x, float)
    med = np.median(a)
    mad = np.median(np.abs(a - med))
    if mad == 0:
        mad = np.mean(np.abs(a - med)) * 1.2533 or 1.0  # fallback: desvio médio
        return (a - med) / mad
    return 0.6745 * (a - med) / mad


def quantile(a: Sequence[float], q: float) -> float:
    a = [x for x in a if x is not None and math.isfinite(x)]
    return float(np.quantile(a, q)) if a else 0.0


# ---------------------------------------------------------------- previsão
def _fit_predict(name: str, y: np.ndarray, h: int) -> np.ndarray:
    n = len(y)
    if name == "ingenuo":
        return np.repeat(y[-1], h)
    if name == "media_3":
        return np.repeat(y[-3:].mean(), h)
    if name == "tendencia_6":
        k = min(6, n)
        t = np.arange(k)
        b, a = np.polyfit(t, y[-k:], 1)
        return a + b * (k - 1 + np.arange(1, h + 1))
    if name == "holt_amortecido":
        return holt_amortecido(y, h)
    raise ValueError(name)


def _holt_sse(p: np.ndarray, y: np.ndarray) -> float:
    a, b, phi, l, t = p
    sse = 0.0
    for v in y:
        f = l + phi * t
        e = v - f
        sse += e * e
        l_new = f + a * e
        t = phi * t + a * b * e
        l = l_new
    return sse


def holt_amortecido(y: np.ndarray, h: int) -> np.ndarray:
    """Holt aditivo com tendência amortecida (forma de correção de erro), parâmetros e estado inicial por mínimos quadrados."""
    from scipy.optimize import minimize

    y = np.asarray(y, float)
    t0 = (y[1] - y[0]) if len(y) > 1 else 0.0
    x0 = np.array([0.5, 0.1, 0.95, y[0], t0])
    span = max(1.0, float(np.ptp(y)))
    bounds = [(0.01, 0.99), (0.0, 0.99), (0.8, 0.98), (y[0] - 2 * span, y[0] + 2 * span), (-span, span)]
    best = minimize(_holt_sse, x0, args=(y,), method="L-BFGS-B", bounds=bounds)
    a, b, phi, l, t = best.x
    for v in y:
        f = l + phi * t
        e = v - f
        l, t = f + a * e, phi * t + a * b * e
    return np.array([l + sum(phi ** j for j in range(1, k + 1)) * t for k in range(1, h + 1)])


def logit_ic(X: np.ndarray, y: np.ndarray, max_iter: int = 100) -> dict:
    """Regressão logística por máxima verossimilhança (Newton/IRLS) com erros-padrão da informação de Fisher.
    Mesmo modelo do Logit do statsmodels; X já inclui a constante na coluna 0."""
    from scipy import stats as _st

    X = np.asarray(X, float)
    y = np.asarray(y, float)
    beta = np.zeros(X.shape[1])
    for _ in range(max_iter):
        p = 1 / (1 + np.exp(-(X @ beta)))
        W = p * (1 - p)
        H = X.T @ (X * W[:, None]) + 1e-9 * np.eye(X.shape[1])
        step = np.linalg.solve(H, X.T @ (y - p))
        beta += step
        if np.max(np.abs(step)) < 1e-10:
            break
    p = 1 / (1 + np.exp(-(X @ beta)))
    cov = np.linalg.inv(X.T @ (X * (p * (1 - p))[:, None]))
    se = np.sqrt(np.diag(cov))
    z = beta / se
    return dict(beta=beta, se=se, p=2 * _st.norm.sf(np.abs(z)), lo=beta - 1.959963984540054 * se, hi=beta + 1.959963984540054 * se)


MODELS = {
    "ingenuo": "Ingênuo (repete o último valor)",
    "media_3": "Média móvel de 3",
    "tendencia_6": "Tendência linear (últimos 6)",
    "holt_amortecido": "Holt com tendência amortecida",
}


def forecast_series(values: Sequence[float], h: int = 3, min_train: int = 5, nonneg: bool = True) -> dict | None:
    """Escolhe o modelo por validação com origem móvel (backtest) e devolve previsão com faixa de 80%.

    Com poucos pontos a faixa é larga de propósito. Sem 2 anos de histórico não há como estimar sazonalidade.
    """
    y = np.asarray([float(v) for v in values])
    n = len(y)
    if n < min_train + 2:
        return None
    errs = {m: {k: [] for k in range(1, h + 1)} for m in MODELS}
    pct = {m: [] for m in MODELS}
    for t in range(min_train, n):
        for m in MODELS:
            try:
                f = _fit_predict(m, y[:t], min(h, n - t))
            except Exception:
                continue
            for k in range(1, len(f) + 1):
                errs[m][k].append(y[t + k - 1] - f[k - 1])
            if y[t] != 0:
                pct[m].append(abs(y[t] - f[0]) / abs(y[t]))
    table = []
    for m in MODELS:
        e1 = errs[m][1]
        if not e1:
            continue
        table.append(dict(modelo=m, nome=MODELS[m], mae=float(np.mean(np.abs(e1))),
                          rmse=float(np.sqrt(np.mean(np.square(e1)))), mape=float(np.mean(pct[m])) if pct[m] else None,
                          n_teste=len(e1)))
    if not table:
        return None
    best = min(table, key=lambda r: r["mae"])
    naive = next(r for r in table if r["modelo"] == "ingenuo")
    for r in table:
        r["skill"] = 1 - div(r["mae"], naive["mae"])
    f = _fit_predict(best["modelo"], y, h)
    lo, hi = [], []
    s1 = best["rmse"]
    for k in range(1, h + 1):
        e = errs[best["modelo"]][k]
        sk = float(np.sqrt(np.mean(np.square(e)))) if len(e) >= 3 else s1 * math.sqrt(k)
        sk = max(sk, s1)
        lo.append(float(f[k - 1] - 1.2816 * sk))
        hi.append(float(f[k - 1] + 1.2816 * sk))
    fc = [float(v) for v in f]
    if nonneg:
        fc = [max(0.0, v) for v in fc]
        lo = [max(0.0, v) for v in lo]
    return dict(model=best["modelo"], model_name=best["nome"], forecast=fc, lo=lo, hi=hi, backtest=table,
                beats_naive=best["modelo"] != "ingenuo" and best["skill"] > 0.05, n=n)


def mann_kendall(y: Sequence[float]) -> dict:
    """Teste de tendência monotônica (tau de Kendall contra o tempo)."""
    y = list(y)
    tau, p = st.kendalltau(np.arange(len(y)), y)
    slope = st.theilslopes(y, np.arange(len(y)))[0] if len(y) >= 3 else float("nan")
    return dict(tau=float(tau), p=float(p), slope=float(slope), n=len(y))
