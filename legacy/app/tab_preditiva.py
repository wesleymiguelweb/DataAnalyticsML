"""Análise preditiva: o que deve acontecer, com a incerteza à vista."""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, forecast_series


def _next_months(k: str, h: int) -> list[str]:
    p = pd.Period(k, "M")
    return [(p + i).strftime("%Y-%m") for i in range(1, h + 1)]


def _next_weeks(d: str, h: int) -> list[str]:
    t = pd.Timestamp(d)
    return [(t + pd.Timedelta(days=7 * i)).strftime("%Y-%m-%d") for i in range(1, h + 1)]


def fc_chart(title, hist_labels, hist, fc_labels, res, fmt):
    data = []
    for i, (l, v) in enumerate(zip(hist_labels, hist)):
        last = i == len(hist) - 1
        data.append(dict(x=l, hist=v, fc=v if last else None, lo=v if last else None, hi=v if last else None))
    for l, f, lo, hi in zip(fc_labels, res["forecast"], res["lo"], res["hi"]):
        data.append(dict(x=l, hist=None, fc=f, lo=lo, hi=hi))
    return B.chart(title, "line", data, "x",
                   [dict(key="hist", label="Observado", fmt=fmt), dict(key="fc", label="Previsão", fmt=fmt, dashed=True),
                    dict(key="lo", label="Faixa de 80% (inferior)", fmt=fmt, thin=True), dict(key="hi", label="Faixa de 80% (superior)", fmt=fmt, thin=True)],
                   yfmt=fmt)


def backtest_table(res, fmt="brl"):
    rows = [dict(nome=r["nome"], mae=r["mae"], mape=r["mape"], skill=r["skill"], n=r["n_teste"], escolhido="escolhido" if r["modelo"] == res["model"] else "") for r in res["backtest"]]
    return B.table("Validação com origem móvel (previsão de 1 passo à frente)", [col("nome", "Modelo"), col("mae", "Erro absoluto médio", fmt), col("mape", "Erro %", "pct"),
                                                                                 col("skill", "Ganho sobre o ingênuo", "pct0"), col("n", "Testes", "int"), col("escolhido", "", "tag")],
                   sorted(rows, key=lambda r: r["mae"]), page_size=6,
                   note="O modelo é escolhido pelo menor erro nos testes. Ganho sobre o ingênuo ≤ 0 significa que repetir o último valor é tão bom quanto o modelo.")


def ml_listings(ctx: Ctx) -> list[dict]:
    from sklearn.ensemble import GradientBoostingClassifier
    from sklearn.linear_model import LogisticRegression
    from sklearn.metrics import roc_auc_score
    from sklearn.model_selection import StratifiedKFold, cross_val_predict
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler

    L = ctx.lst["L"]
    L = L[L.vis >= 5].copy()
    y = (L.vendas > 0).astype(int).to_numpy()
    if y.sum() < 30 or (1 - y).sum() < 30:
        return [B.text("Poucos anúncios com e sem venda para treinar um modelo confiável.", "warn")]
    L["marca"] = L.titulo.map(core.brand_of)
    X = pd.DataFrame(dict(
        log_visitas=np.log1p(L.vis), ativo=L.ativo.astype(int), qualidade_basica=(L.qual == "Básica").astype(int),
        exp_boa=(L.exp == "Boa").astype(int), exp_media=(L.exp == "Média").astype(int), exp_ruim=(L.exp == "Ruim").astype(int),
        log_variacoes=np.log1p(L.n_var), log_opinioes=np.log1p(L.op)))
    for m in ["Toyng", "Silver", "Opeco", "Rofer", "Aiká"]:
        X[f"marca_{m}"] = (L.marca == m).astype(int)
    names = {"log_visitas": "Visitas (log)", "ativo": "Anúncio ativo", "qualidade_basica": "Qualidade básica", "exp_boa": "Experiência boa", "exp_media": "Experiência média",
             "exp_ruim": "Experiência ruim", "log_variacoes": "Variações (log)", "log_opinioes": "Opiniões (log)"}
    cv = StratifiedKFold(5, shuffle=True, random_state=0)
    out = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        base = make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000))
        p0 = cross_val_predict(base, X[["log_visitas"]], y, cv=cv, method="predict_proba")[:, 1]
        p1 = cross_val_predict(base, X, y, cv=cv, method="predict_proba")[:, 1]
        gb = GradientBoostingClassifier(n_estimators=150, max_depth=2, learning_rate=0.05, random_state=0)
        p2 = cross_val_predict(gb, X, y, cv=cv, method="predict_proba")[:, 1]
        auc = dict(base=roc_auc_score(y, p0), log=roc_auc_score(y, p1), gb=roc_auc_score(y, p2))
        # coeficientes com IC (máxima verossimilhança)
        coef_rows = []
        try:
            from .stats import logit_ic

            Xs = (X - X.mean()) / X.std(ddof=0).replace(0, 1)
            Xs = Xs.loc[:, X.std(ddof=0) > 0]
            r = logit_ic(np.column_stack([np.ones(len(Xs)), Xs.to_numpy()]), y)
            for j, c in enumerate(Xs.columns, start=1):
                coef_rows.append(dict(f=names.get(c, c.replace("marca_", "Marca ")), odds=float(np.exp(r["beta"][j])), lo=float(np.exp(r["lo"][j])),
                                      hi=float(np.exp(r["hi"][j])), p=float(r["p"][j])))
        except Exception:
            pass
    # calibração fora da amostra
    q = pd.qcut(pd.Series(p1), 5, duplicates="drop")
    cal = [dict(faixa=f"{iv.left:.0%} a {iv.right:.0%}", n=int(len(g)), previsto=float(p1[g.index].mean()), observado=float(y[g.index].mean())) for iv, g in pd.Series(range(len(p1))).groupby(q, observed=True)]
    bl = [B.text(f"Modelo para estimar a chance de um anúncio vender no período, a partir de visitas, status, qualidade, experiência, opiniões, variações e marca. "
                 f"{len(y)} anúncios com 5 visitas ou mais, {int(y.sum())} venderam. A avaliação é fora da amostra (validação cruzada em 5 partes).", "info"),
          B.kpis([kpi("AUC só com visitas", auc["base"], "num2"), kpi("AUC regressão logística", auc["log"], "num2"), kpi("AUC gradient boosting", auc["gb"], "num2")]),
          B.text("AUC 0,5 é palpite; 1,0 é perfeito. Se as variáveis extras quase não elevam o AUC acima do modelo só com visitas, o que decide a venda não está nos dados do relatório. "
                 "O preço do anúncio sem venda não existe no relatório; é provavelmente a variável que mais falta. Opiniões e status ativo podem refletir vendas passadas (vazamento): leia como correlação.", "warn")]
    if coef_rows:
        bl.append(B.table("Efeito de cada variável (razão de chances por 1 desvio-padrão)", [col("f", "Variável"), col("odds", "Razão de chances", "num2"), col("lo", "IC 95% inf.", "num2"), col("hi", "IC 95% sup.", "num2"), col("p", "p", "p")],
                          sorted(coef_rows, key=lambda r: r["p"]), page_size=14, note="Acima de 1 aumenta a chance de vender; abaixo de 1 reduz. IC que inclui 1 não se distingue de zero efeito."))
    bl.append(B.table("Calibração fora da amostra", [col("faixa", "Faixa de chance prevista"), col("n", "Anúncios", "int"), col("previsto", "Previsto", "pct"), col("observado", "Observado", "pct")], cal,
                      note="Se previsto e observado andam juntos, as probabilidades do modelo são confiáveis.", page_size=6))
    return bl


def build(ctx: Ctx) -> dict:
    S = []
    if ctx.mes is not None:
        M = ctx.mes
        h = 3
        labs = [core.mes_label(k) for k in M.k]
        fl = [core.mes_label(k) for k in _next_months(M.k.iloc[-1], h)]
        r_rec = forecast_series(M.rec, h)
        if r_rec is None:
            S.append(B.section("prev_conta", "Previsão da conta", None, [B.text("Menos de 7 meses de histórico: sem base para prever.", "warn")]))
        else:
            r_v, r_c, r_t = forecast_series(M.vis, h), forecast_series(M.conv, h), forecast_series(M.ticket, h)
            fac = [dict(mes=fl[i], direto=r_rec["forecast"][i], vis=r_v["forecast"][i], conv=r_c["forecast"][i], ticket=r_t["forecast"][i],
                        produto=r_v["forecast"][i] * r_c["forecast"][i] * r_t["forecast"][i], lo=r_rec["lo"][i], hi=r_rec["hi"][i]) for i in range(h)]
            bl = [B.text(f"Com {len(M)} meses de histórico não existe como aprender sazonalidade (dezembro, Black Friday, Dia das Mães). "
                         "A previsão abaixo é tendência e nível, e a faixa foi calculada pelo erro real dos testes. Trate dezembro como cenário-base, sem efeito de calendário.", "warn"),
                  B.kpis([kpi(f"Previsão {fl[i]}", fac[i]["direto"], "brl", f"faixa 80%: {B.brl(fac[i]['lo'])} a {B.brl(fac[i]['hi'])}") for i in range(h)]),
                  fc_chart("Vendas brutas: observado e previsão", labs, M.rec.tolist(), fl, r_rec, "brl"),
                  B.text(f"Modelo escolhido: {r_rec['model_name']}. " + ("Supera o método ingênuo nos testes." if r_rec["beats_naive"] else "Não supera o método ingênuo de forma relevante: a previsão tem pouco valor além de repetir o último mês."), "info"),
                  backtest_table(r_rec),
                  B.table("Previsão por fatores (visitas × conversão × ticket)", [col("mes", "Mês"), col("vis", "Visitas", "int"), col("conv", "Conversão", "pct2"), col("ticket", "Ticket", "brl"),
                                                                                    col("produto", "Produto dos fatores", "brl"), col("direto", "Previsão direta", "brl")], fac, page_size=5,
                          note="Cada fator é previsto por seu próprio modelo. Se o produto e a previsão direta divergem muito, a incerteza é maior que a faixa mostrada.")]
            S.append(B.section("prev_conta", "Vendas da conta nos próximos meses", None, bl))
    if ctx.ca is not None:
        W = ctx.ca["semanas"]
        fora = W[W.parcial] if "parcial" in W else W.iloc[0:0]
        W = W[~W.parcial].reset_index(drop=True) if "parcial" in W else W  # a semana em andamento puxaria a previsão para baixo
        h = 4
        r_inv, r_roas = forecast_series(W.inv, h), forecast_series(W.roas_limpo, h)
        if r_inv and r_roas:
            labs = [core.fmt_date(d) for d in W.de]
            fl = [core.fmt_date(d) for d in _next_weeks(W.de.iloc[-1], h)]
            bl = [B.text(f"{len(W)} semanas fechadas de campanha. O investimento semanal e o ROAS oscilam por eventos (Black Friday, pedido atípico), então a previsão é ampla. "
                         "Use a faixa, não o ponto." + (f" A semana de {core.fmt_date(fora.de.iloc[-1])} ficou de fora: tem só {int(fora.dias.iloc[-1])} dias no relatório."
                                                        if len(fora) else ""), "warn"),
                  fc_chart("Investimento semanal em Ads", labs, W.inv.tolist(), fl, r_inv, "brl"),
                  fc_chart("ROAS sem pedido atípico", labs, W.roas_limpo.tolist(), fl, r_roas, "x"),
                  B.table("Próximas semanas", [col("sem", "Semana"), col("inv", "Invest. previsto", "brl"), col("inv_lo", "Faixa inf.", "brl"), col("inv_hi", "Faixa sup.", "brl"),
                                               col("roas", "ROAS previsto", "x"), col("roas_lo", "Faixa inf.", "x"), col("roas_hi", "Faixa sup.", "x")],
                          [dict(sem=fl[i], inv=r_inv["forecast"][i], inv_lo=r_inv["lo"][i], inv_hi=r_inv["hi"][i], roas=r_roas["forecast"][i], roas_lo=r_roas["lo"][i], roas_hi=r_roas["hi"][i]) for i in range(h)], page_size=5),
                  B.text(f"Investimento: {r_inv['model_name']} ({'supera' if r_inv['beats_naive'] else 'não supera'} o ingênuo). ROAS: {r_roas['model_name']} ({'supera' if r_roas['beats_naive'] else 'não supera'} o ingênuo).", "info")]
            S.append(B.section("prev_ads", "Publicidade nas próximas semanas", None, bl))
    if ctx.lst is not None:
        S.append(B.section("ml", "Machine learning: o que leva um anúncio a vender", "Classificação com validação cruzada", ml_listings(ctx)))
    if not S:
        S.append(B.section("vazio", "Sem dados", None, [B.text("Envie ao menos um relatório pelo botão acima.", "warn")]))
    return dict(sections=S)
