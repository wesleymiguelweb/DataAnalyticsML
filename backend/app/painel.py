"""Painel por horizonte: o que olhar todo dia, toda semana e todo mês, cada número com a sua origem.

Dia    → conta (relatório de produtos por dia): o último dia completo contra a variação normal dos dias anteriores, e a referência de Ads para o dia.
Semana → Ads (campanhas por semana) e conta: investimento, retorno, o que mudou e o plano de ajuste.
Mês    → resultado (conta por mês, anúncios patrocinados): vendas, margem após Ads, retorno esperado, previsão e distância da meta.

O Mercado Ads não abre o relatório por dia: o painel diz isso e entrega uma faixa de referência (gasto e receita esperados) em vez de inventar um número do dia.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from . import blocks as B
from . import core, custos, origem
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div, forecast_series

DIAS = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]
HORIZONTES = {"dia": "Dia", "semana": "Semana", "mes": "Mês"}


def _dia_txt(k: str) -> str:
    return f"{DIAS[pd.Timestamp(k).weekday()]}, {core.fmt_date(k)}"


def _var(a: float | None, b: float | None) -> float | None:
    return div(a - b, b) if a is not None and b else None


def _faixa(x: pd.Series, z: float = 1.2816) -> tuple[float, float] | None:
    """Faixa normal (80%) dos dias anteriores: média ± 1,28 desvio. Pouca história → sem faixa, em vez de faixa enganosa."""
    x = x.dropna()
    if len(x) < 5:
        return None
    m, s = float(x.mean()), float(x.std(ddof=1))
    return (m - z * s, m + z * s)


# ---------------------------------------------------------------- DIA
def dia(ctx: Ctx) -> list[dict]:
    D = ctx.dia
    if D is None:
        return [B.section("hz_dia", "Hoje", None, [B.text("Envie o relatório de desempenho dos produtos por dia para ver o dia a dia.", "warn")])]
    full = D["full"].copy()
    rows = D["rows"]
    last, ref = full.iloc[-1], full.iloc[max(0, len(full) - 15):-1]
    o_dia = origem.ref(ctx, ["conta_dia"], "medido", periodo=(full.k.iloc[0], full.k.iloc[-1]))
    o_calc = origem.ref(ctx, ["conta_dia"], "calculado", "vendas ÷ visitas únicas", periodo=(full.k.iloc[0], full.k.iloc[-1]))
    nref = len(ref)

    def band(campo: str, v: float):
        f = _faixa(ref[campo]) if nref >= 5 else None
        if f is None:
            return None, None
        return ("alto" if v < f[0] else ("ok" if v > f[1] else None)), f

    kp = []
    sem_ant = full[full.k == (pd.Timestamp(last.k) - pd.Timedelta(days=7)).strftime("%Y-%m-%d")]
    wd = DIAS[pd.Timestamp(last.k).weekday()]
    for lbl, campo, fmt, o in (("Vendas brutas", "rec", "brl", o_dia), ("Pedidos", "vendas", "int", o_dia), ("Visitas únicas", "vis", "int", o_dia)):
        v = float(last[campo])
        base = float(ref[campo].mean()) if nref else None
        tone, f = band(campo, v)
        fm = (lambda x: B.n(x)) if fmt == "int" else (lambda x: B.brl(x))  # noqa: E731
        vs = float(sem_ant[campo].iloc[0]) if len(sem_ant) else None
        # o percentual em destaque compara com o mesmo dia da semana: dia útil, fim de semana e véspera de feriado não se misturam
        partes = []
        if vs is not None:
            partes.append(f"{wd} anterior: {fm(vs)}")
        if base:
            partes.append(f"média dos {nref} dias: {fm(base)}")
        if f and (v < f[0] or v > f[1]):
            partes.append("fora da variação normal")
        kp.append(kpi(f"{lbl}, {_dia_txt(last.k)}", v, fmt, " · ".join(partes) or None, _var(v, vs) if vs else _var(v, base), tone=tone,
                      spark=[float(x) for x in full[campo].tail(14)], origem=o))
    conv_last = div(last.vendas, last.vis)
    conv_ref = div(ref.vendas.sum(), ref.vis.sum()) if nref else None
    kp.append(kpi("Conversão do dia", conv_last, "pct2", f"média dos {nref} dias anteriores: {B.pc(conv_ref, 2)}" if conv_ref else None, _var(conv_last, conv_ref),
                  spark=[div(a, b) for a, b in zip(full.vendas.tail(14), full.vis.tail(14))], origem=o_calc))
    tk_last, tk_ref = div(last.rec, last.vendas), div(ref.rec.sum(), ref.vendas.sum()) if nref else None
    kp.append(kpi("Ticket do dia", tk_last, "brl", f"dias anteriores: {B.brl(tk_ref)}" if tk_ref else None, _var(tk_last, tk_ref), origem=origem.ref(ctx, ["conta_dia"], "calculado", "vendas brutas ÷ pedidos")))
    S = [B.section("hz_dia", f"Último dia completo: {_dia_txt(last.k)}", "Contra a variação normal dos dias anteriores (faixa de 80%): fora dela vale investigar",
                   [B.kpis(kp)])]
    if D["parcial"]:
        p = rows.iloc[-1]
        S[0]["blocks"].insert(0, B.text(f"{_dia_txt(p.k)} está incompleto no relatório ({B.n(p.vis)} visitas e {B.brl(p.rec)} até agora). Fica de fora das comparações até o relatório fechar o dia.", "info"))
    if nref < 5:
        S[0]["blocks"].append(B.text(f"Só {nref} dias anteriores no relatório: sem faixa de variação normal. Exporte o desempenho por dia de um período maior para ter a faixa.", "warn"))
    ch = rows.tail(21).copy()
    ch["dia"] = [_dia_txt(k) for k in ch.k]
    ch["media7"] = full.set_index("k").rec.rolling(7, min_periods=3).mean().reindex(ch.k).to_numpy()
    S.append(B.section("hz_dia_serie", "Vendas por dia", None, [B.com_origem(B.chart("Vendas brutas por dia", "combo", ch[["dia", "rec", "media7"]].to_dict("records"), "dia", [
        dict(key="rec", label="Vendas brutas", fmt="brl", kind="bar"), dict(key="media7", label="Média móvel de 7 dias", fmt="brl", kind="line")], height=260), o_dia)]))
    # referência de Ads para o dia
    if ctx.ca4 is not None:
        t4 = ctx.ca4["tot"]
        d4 = max(1, (pd.Timestamp(ctx.ca4["rows"].ate.max()) - pd.Timestamp(ctx.ca4["de"])).days + 1)
        C = ctx.ca4["C"]
        orc = float(C[C.inv > 0].orc.sum())
        o = origem.ref(ctx, ["campanhas"], "calculado", "investimento das últimas 4 semanas ÷ dias; orçamento diário somado das campanhas com gasto", nota="O relatório do Mercado Ads não abre por dia.")
        S.append(B.section("hz_dia_ads", "Referência de Ads para hoje", "O Mercado Ads não entrega o relatório por dia: confira o painel dele contra esta faixa", [B.kpis([
            kpi("Gasto médio por dia, 4 semanas", t4["inv"] / d4, "brl", "o que o painel deve mostrar num dia comum", origem=o),
            kpi("Orçamento diário somado", orc, "brl", "campanhas que gastaram nas últimas 4 semanas: teto do dia", origem=o),
            kpi("Receita atribuída esperada por dia", (t4["rec"] - t4["rec_atip"]) / d4, "brl",
                f"ROAS sem pedidos atípicos: {B.xx(t4['roas_limpo'])}" + (f" · {B.brl(t4['rec_atip'])} de pedidos atípicos ficam de fora" if t4["rec_atip"] > 0 else ""), origem=o)])]))
    return S


# ---------------------------------------------------------------- SEMANA
def semana(ctx: Ctx) -> list[dict]:
    from .tab_semanal import _var as _v
    from .tab_semanal import ctx_tacos_semana, plano

    pl = plano(ctx)
    if pl is None:
        return [B.section("hz_sem", "Esta semana", None, [B.text("Envie o relatório de campanhas por espaço de publicidade para ver a semana.", "warn")])]
    tw, tp, tb, nb = pl["tw"], pl["tp"], pl["tb"], pl["nb"]
    if pl.get("parcial"):  # semana em andamento: a base vai para o mesmo número de dias
        f = pl["dias"] / 7
        tb = dict(tb, inv=tb["inv"] * f, rec=tb["rec"] * f, vendas=tb["vendas"] * f)
    base = (f"média das {nb} semanas fechadas anteriores" + (f", nos mesmos {pl['dias']} dias" if pl.get("parcial") else "")) if pl["base"] else "sem semanas anteriores"
    per = (pl["sel"], pl["ate"])
    oc = origem.ref(ctx, ["campanhas"], "medido", periodo=per)
    ocalc = origem.ref(ctx, ["campanhas"], "calculado", "receita ÷ investimento; pedidos atípicos fora no ROAS limpo", periodo=per)
    ws = ctx.ca_full["semanas"]
    ws = ws[~ws.parcial] if "parcial" in ws else ws
    sp = lambda c: [float(x) for x in ws[c].tail(10)]  # noqa: E731
    rec_l = [float(a - b) for a, b in zip(ws.rec.tail(10), ws.rec_atip.tail(10))]
    roas_l = [div(a - b, c) for a, b, c in zip(ws.rec.tail(10), ws.rec_atip.tail(10), ws.inv.tail(10))]
    k = [kpi("Investimento em Ads", tw["inv"], "brl", f"{base}: {B.brl(tb['inv'] / nb)}", _v(tw["inv"], tb["inv"] / nb), spark=sp("inv"), origem=oc),
         kpi("Receita atribuída a Ads (sem atípicos)", tw["rec"], "brl", f"{base}: {B.brl(tb['rec'] / nb)}", _v(tw["rec"], tb["rec"] / nb), spark=rec_l, origem=oc),
         kpi("ROAS", tw["roas"], "x", f"{base}: {B.xx(tb['roas'])}", _v(tw["roas"], tb["roas"]), spark=roas_l, origem=ocalc),
         kpi("Conversão do clique", tw["cvr"], "pct2", f"{base}: {B.pc(tb['cvr'], 2)}", _v(tw["cvr"], tb["cvr"]), origem=ocalc),
         kpi("Custo por clique", tw["cpc"], "brl", f"{base}: {B.brl(tb['cpc'], 2)}", _v(tw["cpc"], tb["cpc"]), origem=ocalc)]
    tacos = ctx_tacos_semana(ctx, pl["sel"])
    if tacos is not None:
        k.append(kpi("TACOS da semana", tacos, "pct2", "Ads ÷ vendas brutas da conta", origem=origem.ref(ctx, ["campanhas", "conta_dia"], "calculado", "investimento da semana ÷ vendas brutas da semana", periodo=per)))
    # conta na semana, quando o relatório diário cobre os 7 dias
    D = ctx.ds("conta_dia")
    kc = []
    if D is not None:
        x = D.df
        for lbl, de in (("esta", pl["sel"]), ("anterior", pl["prev"])):
            if not de:
                continue
            ate = (pd.Timestamp(de) + pd.Timedelta(days=6)).strftime("%Y-%m-%d")
            y = x[(x.k >= de) & (x.k <= ate)]
            if len(y) == 7:
                kc.append((lbl, y))
        if kc:
            a = kc[0][1]
            b = kc[1][1] if len(kc) > 1 else None
            o = origem.ref(ctx, ["conta_dia"], "medido", periodo=(a.k.iloc[0], a.k.iloc[-1]))
            k.insert(0, kpi("Vendas brutas da conta", float(a.rec.sum()), "brl", f"semana anterior: {B.brl(b.rec.sum())}" if b is not None else None, _v(a.rec.sum(), b.rec.sum()) if b is not None else None, origem=o))
            k.insert(1, kpi("Conversão da conta", div(a.vendas.sum(), a.vis.sum()), "pct2", f"semana anterior: {B.pc(div(b.vendas.sum(), b.vis.sum()), 2)}" if b is not None else None,
                            _v(div(a.vendas.sum(), a.vis.sum()), div(b.vendas.sum(), b.vis.sum())) if b is not None else None, origem=origem.ref(ctx, ["conta_dia"], "calculado", "vendas ÷ visitas únicas", periodo=(a.k.iloc[0], a.k.iloc[-1]))))
    S = [B.section("hz_sem", f"Semana de {core.fmt_date(pl['sel'])} a {core.fmt_date(pl['ate'])}" + (f" (em andamento, {pl['dias']} de 7 dias)" if pl.get("parcial") else ""),
                   "Contra a média das semanas fechadas anteriores", [B.kpis(k)])]
    W = ws.tail(12).copy()
    W["sem"] = [core.fmt_date(d) for d in W.de]
    W["roas_limpo"] = [div(a - b, c) for a, b, c in zip(W.rec, W.rec_atip, W.inv)]
    S.append(B.section("hz_sem_serie", "Investimento e retorno por semana", None, [B.com_origem(B.chart("Investimento (barras) e ROAS sem atípicos (linha)", "combo", W[["sem", "inv", "roas_limpo"]].to_dict("records"), "sem", [
        dict(key="inv", label="Investimento", fmt="brl", kind="bar"), dict(key="roas_limpo", label="ROAS", fmt="x", kind="line", axis="right")], height=260), oc)]))
    chaves = ("camp", "acao", "de_para", "inv", "roas", "motivo")
    mov = [{k: r[k] for k in chaves} for r in pl["rows"] if r["acao"] not in ("Manter", "Pouco dado")][:8]
    if mov:
        cols_pl = [col("camp", "Campanha"), col("acao", "Ação", "tag")]
        if any(r.get("de_para") not in (None, "", "—") for r in mov):  # coluna toda vazia só ocupa lugar
            cols_pl.append(col("de_para", "Mudança"))
        cols_pl += [col("inv", "Investimento", "brl"), col("roas", "ROAS", "x"), col("motivo", "Por quê")]
        S.append(B.section("hz_sem_plano", "Decisões de Ads da semana", "O plano completo, com os passos, está em Ajuste semanal", [B.com_origem(B.table(None, cols_pl,
            mov, page_size=8), origem.ref(ctx, ["campanhas"], "calculado", "regras do Ajuste semanal sobre a semana e as 4 anteriores", periodo=per))]))
    return S


# ---------------------------------------------------------------- MÊS
def mes(ctx: Ctx) -> list[dict]:
    M = ctx.mes
    S = []
    if M is None or not len(M):
        return [B.section("hz_mes", "Mês", None, [B.text("Envie o desempenho dos produtos por mês para ver o fechamento mensal.", "warn")])]
    last, prev = M.iloc[-1], (M.iloc[-2] if len(M) >= 2 else None)
    om = origem.ref(ctx, ["conta_mes"], "medido", periodo=origem.periodo_mes(ctx, last.k))
    k = [kpi(f"Vendas brutas, {core.mes_label(last.k)}", float(last.rec), "brl", f"{core.mes_label(prev.k)}: {B.brl(prev.rec)}" if prev is not None else None, _var(last.rec, prev.rec) if prev is not None else None,
             spark=[float(x) for x in M.rec], origem=om),
         kpi("Conversão do mês", float(last.conv), "pct2", f"{core.mes_label(prev.k)}: {B.pc(prev.conv, 2)}" if prev is not None else None, _var(last.conv, prev.conv) if prev is not None else None,
             origem=origem.ref(ctx, ["conta_mes"], "calculado", "vendas ÷ visitas únicas", periodo=origem.periodo_mes(ctx, last.k)))]
    from .tab_resultado import dados as resultado

    try:
        R = resultado(ctx)
    except Exception:
        R = None
    if R:
        a = R["atual"]
        if a["completo"] and a["rap"] is not None:
            k.append(kpi(f"Resultado após Ads, {a['mes']}", a["rap"], "brl", f"margem {B.pc(a['mc_pct'], 1)} antes de Ads", tone="ok" if a["rap"] > 0 else "alto", link="resultado",
                         origem=origem.ref(ctx, ["conta_mes", "premissas"], "calculado", "vendas − custos de venda − Ads (custos são premissas)")))
        else:
            be_ = custos.base_equilibrio(ctx)
            if be_:
                k.append(kpi("Resultado após Ads", "sem margem real", "text", "Ads medido pelo equilíbrio da tabela de preço" + (" (provisório)" if be_["provisorio"] else ""), link="custos",
                             origem=origem.ref(ctx, ["tabela_preco", "premissas"], "calculado", "sem a margem real, o equilíbrio de Ads vem da tabela de preço")))
            else:
                k.append(kpi("Resultado após Ads", "falta custo", "text", "informe os custos de venda", tone="warn", link="resultado", origem=origem.ref(ctx, ["premissas"], "premissa")))
    tc = ctx.P.medidas.get("tacos")
    if tc is not None:
        k.append(kpi("TACOS", tc, "pct2", f"meses completos: {ctx.P.medidas.get('tacos_meses')}", link="investimento",
                     origem=origem.ref(ctx, ["campanhas", "conta_mes"], "calculado", "investimento em Ads ÷ vendas brutas, nos meses que o relatório de campanhas cobre inteiros",
                                      periodo=(ctx.P.medidas["tacos_de"], ctx.P.medidas["tacos_ate"]) if ctx.P.medidas.get("tacos_de") else None)))
    # retorno esperado de Ads no mês do relatório por anúncio
    from . import tab_investimento

    try:
        X = tab_investimento.dados(ctx)
    except Exception:
        X = None
    if X:
        c = X["conta"]
        seg = {s["seg"]: s for s in X["segmentos"]}
        j = X["janela"]
        oa = origem.ref(ctx, ["ads_anuncio"], "estimado", "modelo beta-binomial por anúncio, prior da campanha e da faixa de preço; intervalo de 80%", periodo=(j["de"], j["ate"]))
        k.append(kpi(f"Investimento em Ads, {core.fmt_date(j['de'])} a {core.fmt_date(j['ate'])}", c["inv"], "brl", f"receita atribuída {B.brl(c['rec'])}", link="investimento",
                     origem=origem.ref(ctx, ["ads_anuncio"], "medido", periodo=(j["de"], j["ate"]))))
        k.append(kpi("ROAS medido", c["roas"], "x", f"intervalo de 80%: {B.xx(c.get('roas_lo'))} a {B.xx(c.get('roas_hi'))} · sem vendas atípicas {B.xx(c['roas_limpo'])}", link="investimento",
                     intervalo=(c["roas_lo"], c["roas_hi"]) if c.get("roas_lo") else None, origem=origem.ref(ctx, ["ads_anuncio"], "calculado", "receita ÷ investimento; intervalo por bootstrap dos anúncios", periodo=(j["de"], j["ate"]))))
        z = seg["zero"]
        k.append(kpi("Gasto sem venda comprovada", z["inv"], "brl", f"{z['n']} anúncios · {B.pc(z['share_inv'], 1)} do investimento", tone="alto" if z["inv"] else "ok", link="investimento", origem=oa))
        if X["sugestao"]:
            e = X["sugestao"]["efeito"]["d_rec"]
            k.append(kpi("Realocação possível: receita extra", e["p50"], "brl", f"mover {B.brl(X['sugestao']['valor'])} sem gastar mais · intervalo {B.brl(e['p10'])} a {B.brl(e['p90'])}", link="investimento",
                         intervalo=(e["p10"], e["p90"]), origem=origem.ref(ctx, ["ads_anuncio", "campanhas"], "estimado", "ROAS esperado por campanha × elasticidade do gasto (histórico semanal); intervalo por simulação", periodo=(j["de"], j["ate"]))))
    S.append(B.section("hz_mes", f"Fechamento: {core.mes_label(last.k)}", "Números do mês e o que o retorno esperado de Ads diz para o próximo", [B.kpis(k)]))
    # previsão e meta
    v = [float(x) for x in M.rec]
    fc = forecast_series(v, h=1, min_train=4)
    if fc:
        prox = pd.Period(last.k).asfreq("M") + 1
        ctx.__dict__["_prev_mes"] = dict(rotulo=core.mes_label(str(prox)), ponto=float(fc["forecast"][0]), lo=float(fc["lo"][0]), hi=float(fc["hi"][0]),
                                         modelo=fc["model_name"], supera=bool(fc["beats_naive"]))
        meta = ctx.P.values.get("meta_receita_mes")
        faixa = f"faixa de 80%: {B.brl(fc['lo'][0])} a {B.brl(fc['hi'][0])}"
        if fc["beats_naive"]:
            txt = f"Previsão para {core.mes_label(str(prox))}: {B.brl(fc['forecast'][0])} ({faixa}; modelo {fc['model_name']}, melhor que repetir o último mês no teste com dados passados)."
        else:
            txt = (f"Nenhum modelo previu os meses passados melhor do que repetir o mês anterior. Para {core.mes_label(str(prox))}, o ponto seria {B.brl(fc['forecast'][0])}, mas o que vale é a {faixa}: "
                   "com este histórico, o teste não encontrou nada que supere isso.")
        txt += " Com menos de dois anos de histórico não há como estimar sazonalidade; novembro e dezembro costumam fugir da tendência."
        bl = [B.text(txt, "info")]
        if not meta:
            bl.append(B.text("Sem meta de vendas definida: informe a meta mensal em Premissas (grupo Metas) para ver quanto falta e quanto o Ads precisaria investir para cobrir a diferença.", "info"))
        if meta:
            gap = meta - fc["forecast"][0]
            bl.append(B.text(f"Meta mensal informada: {B.brl(meta)}. Pela previsão central, {'faltam ' + B.brl(gap) if gap > 0 else 'a meta é superada em ' + B.brl(-gap)}.", "warn" if gap > 0 else "ok"))
            if X and X.get("elasticidade") and gap > 0:
                el, ra = X["elasticidade"], X["conta"]["rec"] / max(1, X["janela"]["dias"]) * 30
                inv0 = X["conta"]["inv"] / max(1, X["janela"]["dias"]) * 30
                par = []
                for b in (el["b_hi"], el["b"], el["b_lo"]):
                    par.append(inv0 * (((ra + gap) / ra) ** (1 / b) - 1))
                bl.append(B.text(
                    f"Para cobrir esse buraco só com Ads, o investimento teria de subir cerca de {B.brl(par[1])} por mês (faixa {B.brl(par[0])} a {B.brl(par[2])}, a partir de {B.brl(inv0)}). "
                    + ("Isso passa de 50% do gasto atual: está fora da faixa que o histórico cobre e a estimativa deixa de ser confiável." if par[1] > 0.5 * inv0 else "Dentro da faixa que o histórico cobre."), "info"))
        S.append(B.section("hz_mes_prev", "Próximo mês e meta", None, [B.com_origem(b, origem.ref(ctx, ["conta_mes"], "estimado", "previsão por modelo de série temporal escolhido por backtest; faixa de 80%")) for b in bl]))
    # mês a mês: conta e Ads
    from .tab_campanhas import _aporte_mensal

    ap = {}
    if ctx.ds("campanhas") is not None:
        try:
            ap = {r["k"]: r for r in _aporte_mensal(ctx, ctx.ds("campanhas").df)}
        except Exception:
            ap = {}
    rows = []
    for r in M.tail(8).itertuples():
        a = ap.get(r.k)
        rows.append(dict(mes=core.mes_label(r.k), rec=float(r.rec), var=_var(r.rec, M[M.k < r.k].rec.iloc[-1]) if (M.k < r.k).any() else None, conv=float(r.conv), ticket=float(r.ticket),
                         inv=a["inv"] if a else None, tacos=a["tacos"] if a else None, share=a["share"] if a else None))
    S.append(B.section("hz_mes_tab", "Mês a mês", "Ads e TACOS pela regra única (Ads × faturamento): só nos meses com relatório de Ads em pelo menos 80% dos dias", [B.com_origem(B.table(None, [
        col("mes", "Mês"), col("rec", "Vendas brutas", "brl"), col("var", "Variação", "pcts"), col("conv", "Conversão", "pct2"), col("ticket", "Ticket", "brl"),
        col("inv", "Gasto em Ads", "brl"), col("tacos", "TACOS", "pct2"), col("share", "Receita de Ads na conta", "pct")], rows, page_size=8),
        origem.ref(ctx, ["conta_mes", "ads_anuncio", "campanhas"], "calculado", "gasto em Ads ÷ vendas brutas nos mesmos dias: relatório de anúncios no mês inteiro, senão campanhas"))]))
    return S


def build(ctx: Ctx, hz: str) -> list[dict]:
    return {"dia": dia, "semana": semana, "mes": mes}[hz](ctx)
