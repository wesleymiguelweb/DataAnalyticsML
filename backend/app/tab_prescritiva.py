"""Análise prescritiva: o que fazer, quanto vale e simulação de cenários."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from scipy import stats as st

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div

MONTH_DAYS = 30.4


def estimate_beta(ca: dict) -> dict:
    """Elasticidade da receita ao investimento (receita ∝ investimento^β), dentro de cada campanha.
    Regressão log-log com efeito fixo por campanha. Não é causal: semanas de gasto maior coincidem com datas de pico."""
    d = ca["rows"].groupby(["camp", "de"]).agg(inv=("inv", "sum"), rec=("rec_limpa", "sum")).reset_index()
    d = d[(d.inv >= 20) & (d.rec > 0)]
    d = d[d.groupby("camp").camp.transform("size") >= 4]
    if len(d) < 15:
        return dict(ok=False, n=len(d))
    x, y = np.log(d.inv.to_numpy()), np.log(d.rec.to_numpy())
    g = d.camp.to_numpy()
    xd = x - pd.Series(x).groupby(g).transform("mean").to_numpy()
    yd = y - pd.Series(y).groupby(g).transform("mean").to_numpy()
    sxx = float((xd ** 2).sum())
    if sxx == 0:
        return dict(ok=False, n=len(d))
    b = float((xd * yd).sum() / sxx)
    dof = len(d) - d.camp.nunique() - 1
    s2 = float(((yd - b * xd) ** 2).sum() / max(dof, 1))
    se = math.sqrt(s2 / sxx)
    t = st.t.ppf(0.975, max(dof, 1))
    return dict(ok=True, beta=b, lo=b - t * se, hi=b + t * se, n=len(d), camps=int(d.camp.nunique()))


def beta_default(est: dict) -> tuple[float, str]:
    if est.get("ok") and 0.2 <= est["beta"] <= 0.95:
        return est["beta"], "estimada nos próprios dados"
    if est.get("ok") and est["beta"] > 0.95:
        return 0.7, "premissa conservadora: os dados não mostram retorno decrescente nesta faixa de gasto, mas isso não vale para gastos bem maiores"
    return 0.7, "premissa, por falta de dados para estimar"


def action_plan(ctx: Ctx) -> list[dict]:
    it = []
    ca, lst, M = ctx.ca, ctx.lst, ctx.mes
    if ctx.ritmo and ctx.ritmo["r1"] < ctx.ritmo["r0"] * 0.9:
        r = ctx.ritmo
        it.append(dict(chave="ritmo", area="Conta", tipo="medido", impacto=(r["r0"] - r["r1"]) * r["dias"],
                       frente=f"De {core.fmt_date(r['de'])} a {core.fmt_date(r['ate'])} a conta vendeu {B.brl(r['r1'])} por dia, {B.pc(1 - r['r1'] / r['r0'], 0)} abaixo do restante do mês ({B.brl(r['r0'])}).",
                       acao="Se coincide com data de pico, revisar preço, estoque e lances antes da próxima data; cruzar com o investimento semanal."))
    if M is not None and len(M) >= 2:
        d = core.lmdi(M.iloc[-2], M.iloc[-1])
        k = min(d["parts"], key=d["parts"].get)
        if d["parts"][k] < 0:
            nome = {"visitas": "visitas", "conversao": "conversão", "ticket": "ticket médio"}[k]
            it.append(dict(chave=f"lmdi:{k}", area="Conta", tipo="medido", impacto=-d["parts"][k],
                           frente=f"A queda de {nome} tirou {B.brl(-d['parts'][k])} da receita de {core.mes_label(M.k.iloc[-1])} contra {core.mes_label(M.k.iloc[-2])}.",
                           acao={"visitas": "Recuperar exposição: Ads nos itens A, posicionamento e catálogo.", "conversao": "Atacar conversão nos anúncios com mais visitas: preço, frete, fotos e reputação.",
                                 "ticket": "Rever mix e kits: o valor por pedido caiu."}[k]))
    if lst is not None:
        L = lst["L"]
        inat = L[(~L.ativo) & (L.vendas > 0)]
        if len(inat):
            it.append(dict(chave="inativos", area="Anúncios", tipo="medido", impacto=inat.rec.sum(), frente=f"{len(inat)} anúncios venderam no período e hoje estão inativos.",
                           acao="Repor estoque ou reativar, começando pelos de maior receita."))
        ruim = L[L.exp == "Ruim"]
        if len(ruim):
            it.append(dict(chave="experiencia", area="Anúncios", tipo="medido", impacto=ruim.rec.sum(), frente=f"{len(ruim)} anúncios com experiência de compra ruim.",
                           acao="Resolver a causa (atraso, defeito, descrição) antes de investir em tráfego."))
        g = L[L.quad == "Gargalo de conversão"].sort_values("oport", ascending=False)
        if len(g):
            it.append(dict(chave="conversao20", area="Anúncios", tipo="teto estimado", impacto=g.oport.head(20).sum(),
                           frente=f"{len(g)} anúncios com muita visita convertem abaixo de anúncios de preço parecido. Se os 20 maiores alcançassem a mediana dos vizinhos, este seria o ganho no período.",
                           acao="Revisar preço contra concorrentes, frete, fotos e título nesses 20 primeiro."))
        z = L[L.quad == "Tráfego sem venda"]
        if len(z):
            it.append(dict(area="Anúncios", tipo="sem estimativa", impacto=0, frente=f"{len(z)} anúncios recebem visitas acima da mediana e não venderam nada ({B.n(z.vis.sum())} visitas).",
                           acao="Checar preço contra a concorrência, frete e estoque; se não houver ajuste possível, tirar de campanha."))
        p = L[(L.quad == "Potencial escondido") & L.ativo]
        if len(p):
            it.append(dict(area="Anúncios", tipo="sem estimativa", impacto=0, frente=f"{len(p)} anúncios convertem acima de anúncios de preço parecido e recebem pouca visita.",
                           acao="Colocá-los em campanha de Ads com ROAS objetivo próximo do equilíbrio."))
    if ca is not None:
        C = ca["C"]
        if (C.be > 0).any():
            pr = C[(C.inv >= 20) & (C.be > 0) & (C.roas_limpo < C.be)]
            if len(pr):
                it.append(dict(chave="campanhas_prejuizo", area="Campanhas", tipo="medido", impacto=float((pr.inv - (pr.rec - pr.rec_atip) * pr.margem).clip(lower=0).sum()),
                               frente=f"{len(pr)} campanha(s) gastam mais do que geram de margem: {', '.join(pr.camp)}.", acao="Subir o ROAS objetivo acima do equilíbrio ou pausar."))
        tr = [r for r in C.to_dict("records") if any(d["s"] == "Travada" for d in r["diag"])]
        if tr:
            it.append(dict(area="Campanhas", tipo="sem estimativa", impacto=0, frente=f"{len(tr)} campanha(s) travadas: objetivo acima do que entregam e verba sobrando.",
                           acao="Melhorar CTR e conversão dos anúncios nelas; depois recalibrar o objetivo pela margem."))
        for a in ca["alertas"]:
            if "atípico" in a["t"]:
                it.append(dict(area="Campanhas", tipo="qualidade do dado", impacto=0, frente=a["t"], acao="Confirmar se foi atacado ou B2B e avaliar as campanhas pelo ROAS limpo."))
            if "caiu" in a["t"]:
                it.append(dict(area="Campanhas", tipo="alerta", impacto=0, frente=a["t"], acao="Em datas de pico, baixar temporariamente o ROAS objetivo das campanhas boas para não perder o leilão."))
    from .conta_extra import queda_plano

    it += queda_plano(ctx)
    if ctx.ca_full is not None:
        from .tab_semanal import plano

        pl = plano(ctx)
        n = [r for r in pl["rows"] if r["acao"] in ("Pausar ou reestruturar", "Subir ROAS objetivo", "Aumentar orçamento", "Baixar ROAS objetivo", "Investigar")]
        if n:
            it.append(dict(area="Campanhas", tipo="sem estimativa", impacto=0, frente=f"{len(n)} ajuste(s) de Ads recomendados para a semana de {core.fmt_date(pl['sel'])}.",
                           acao="Ver a aba Ads semanal e registrar no diário o que for aplicado."))
    if ctx.ds("promo_modelo") is not None or ctx.lst is not None:
        it.append(dict(area="Promoções", tipo="sem estimativa", impacto=0, frente="A Central de Promoções aceita um teto de desconto por anúncio.",
                       acao="Ver a aba Promoções, baixar a planilha com o desconto suportado pela margem e enviar ao Mercado Livre antes da próxima data comercial."))
    g = lambda r: 0 if r["tipo"] == "medido" else 1 if r["impacto"] else 2
    return sorted(it, key=lambda r: (g(r), -r["impacto"]))


def realocar(ctx: Ctx, beta: float) -> dict | None:
    ca = ctx.ca
    if ca is None or not (ca["C"].margem > 0).any():
        return None
    C = ca["C"]
    rows = []
    for r in C.to_dict("records"):
        m = r["margem"]
        if r["inv"] < 20 or not m:
            continue
        rec0 = r["rec"] - r["rec_atip"]
        roas = div(rec0, r["inv"])
        if roas <= 0:
            continue
        s_opt = r["inv"] * (m * beta * roas) ** (1 / (1 - beta))
        cap = r["orc"] * r["dias"] if r["orc"] else float("inf")
        s_teto = min(s_opt, 3 * r["inv"], cap)
        s_passo = min(max(s_teto, 0.5 * r["inv"]), 1.5 * r["inv"], cap)
        rec_p = rec0 * (s_passo / r["inv"]) ** beta
        rows.append(dict(camp=r["camp"], inv=r["inv"], roas=roas, marginal=beta * roas, s_opt=s_teto, passo=s_passo / r["inv"] - 1, s_passo=s_passo,
                         rec=rec0, rec_passo=rec_p, margem_atual=m * rec0 - r["inv"], margem_passo=m * rec_p - s_passo,
                         acao="Aumentar" if s_passo > r["inv"] * 1.02 else "Reduzir" if s_passo < r["inv"] * 0.98 else "Manter"))
    return dict(rows=rows)


def plan_blocks(ctx: Ctx) -> list[dict]:
    P = action_plan(ctx)
    bl = [B.text("Valores “medidos” saem direto dos relatórios; “teto estimado” é limite superior para priorizar, não previsão. As frentes podem se sobrepor "
                 "(um anúncio inativo também aparece como anúncio em queda), então os valores não devem ser somados. O que não tem valor calculável aparece por último."
                 + ("" if ctx.margem else " Informe a margem de contribuição na aba Premissas para calcular prejuízo por campanha."), "info"),
          B.table("Plano de ação", [col("area", "Área", "tag"), col("tipo", "Tipo"), col("frente", "O que os dados mostram"), col("acao", "O que fazer"), col("impacto", "Valor", "brl")],
                  P, note="Ordenado: medido, depois estimado, depois sem valor.", page_size=20)]
    return bl


def build(ctx: Ctx) -> dict:
    S = [B.section("plano", "Plano de ação", None, plan_blocks(ctx))]
    if ctx.ca is not None:
        est = estimate_beta(ctx.ca)
        beta, origem = beta_default(est)
        bl = []
        if est.get("ok"):
            bl.append(B.text(f"Elasticidade estimada da receita ao investimento (receita ∝ investimento^β): β = {B.n(est['beta'], 2)} (IC 95%: {B.n(est['lo'], 2)} a {B.n(est['hi'], 2)}), "
                             f"com {est['n']} campanhas-semana de {est['camps']} campanhas. Usada neste quadro: β = {B.n(beta, 2)} ({origem}). "
                             "Não é causal: as semanas de maior gasto coincidem com datas de pico.", "info"))
        else:
            bl.append(B.text(f"Dados insuficientes para estimar a elasticidade. Usando β = {B.n(beta, 2)} ({origem}).", "warn"))
        R = realocar(ctx, beta)
        if R is None:
            bl.append(B.text("Informe a margem de contribuição na aba Premissas para calcular a distribuição ideal do investimento.", "warn"))
        else:
            rows = R["rows"]
            tot_a = sum(r["margem_atual"] for r in rows)
            tot_p = sum(r["margem_passo"] for r in rows)
            bl += [B.text(f"Regra: aumentar o investimento enquanto o ROAS marginal (β × ROAS médio) ficar acima do ROAS de equilíbrio ({B.xx(1 / (ctx.margem * ctx.incr))}, com a margem e a incrementalidade das Premissas; por marca quando informada). "
                          "O passo recomendado é limitado a ±50% por rodada e ao orçamento da campanha; meça o ROAS por duas semanas antes de repetir. "
                          "Atenção: se a campanha usa pouco do orçamento (veja “Uso do orçamento” no diagnóstico), o gasto é limitado pelo ROAS objetivo, não pela verba. Para gastar mais, é preciso baixar o ROAS objetivo; subir a verba não muda nada.", "info"),
                   B.kpis([kpi("Margem de Ads hoje (período)", tot_a, "brl"), kpi("Após o passo", tot_p, "brl"), kpi("Diferença", tot_p - tot_a, "brls", "se β se mantiver")]),
                   B.table("Distribuição do investimento", [col("camp", "Campanha"), col("inv", "Invest. atual", "brl"), col("roas", "ROAS limpo", "x"), col("marginal", "ROAS marginal", "x"),
                                                            col("acao", "Ação", "tag"), col("passo", "Variação do passo", "pcts"), col("s_passo", "Invest. no passo", "brl"),
                                                            col("margem_atual", "Margem atual", "brl"), col("margem_passo", "Margem no passo", "brl")], rows, sort="inv", page_size=20,
                           note="Margem = receita limpa × margem de contribuição − investimento. Pedidos atípicos ficam fora.")]
        S.append(B.section("orcamento", "Quanto investir em cada campanha", None, bl))
    return dict(sections=S)


def scenario(ctx: Ctx, p: dict) -> dict:
    """Simula alavancas e mostra o resultado mensal. Tudo é cenário: muda com as premissas informadas."""
    m = ctx.margem
    beta = float(p.get("beta") or 0.7)
    spend = float(p.get("spend_pct", 0)) / 100
    incr = float(p["incrementalidade"]) / 100 if p.get("incrementalidade") is not None else ctx.incr
    close = float(p.get("conv_close", 0)) / 100
    topn = int(p.get("top_n", 20))
    reativ = float(p.get("reativar", 0)) / 100
    target = float(p.get("target") or 0) or ctx.P.num("meta_receita_mes")
    base = float(ctx.mes.rec.iloc[-1]) if ctx.mes is not None else (ctx.lst["tot"]["rec"] if ctx.lst else 0.0)
    rows, d_total, d_margem = [], 0.0, 0.0
    if ctx.ca is not None and spend != 0:
        ca = ctx.ca
        W = ca["semanas"]
        dias = max(1, core.days_between(W.de.iloc[0], W.ate.iloc[-1]) + 1)
        esc = MONTH_DAYS / dias
        C = ca["C"][ca["C"].inv >= 20]
        inv_m = float(C.inv.sum()) * esc
        rec_m = float((C.rec - C.rec_atip).sum()) * esc
        k = 1 + spend
        d_rec = rec_m * (k ** beta - 1) * incr
        d_inv = inv_m * (k - 1)
        rows.append(dict(alavanca=f"Investimento em Ads {spend:+.0%}".replace(".", ","), d_rec=d_rec, d_custo=d_inv, d_margem=m * d_rec - d_inv))
        d_total += d_rec
        d_margem += m * d_rec - d_inv
    if ctx.lst is not None and close > 0:
        L = ctx.lst["L"]
        g = L[L.quad == "Gargalo de conversão"].sort_values("oport", ascending=False).head(topn)
        pm = ctx.lst_meta
        dias = max(1, core.days_between(pm["de"], pm["ate"]) + 1) if pm.get("de") and pm.get("ate") else 31
        d_rec = float(g.oport.sum()) * close * MONTH_DAYS / dias
        rows.append(dict(alavanca=f"Fechar {close:.0%} da diferença de conversão nos {len(g)} maiores gargalos".replace(".", ","), d_rec=d_rec, d_custo=0.0, d_margem=m * d_rec))
        d_total += d_rec
        d_margem += m * d_rec
    if ctx.lst is not None and reativ > 0:
        L = ctx.lst["L"]
        pm = ctx.lst_meta
        dias = max(1, core.days_between(pm["de"], pm["ate"]) + 1) if pm.get("de") and pm.get("ate") else 31
        inat = L[(~L.ativo) & (L.vendas > 0)]
        d_rec = float(inat.rec.sum()) * reativ * MONTH_DAYS / dias
        rows.append(dict(alavanca=f"Reativar {len(inat)} anúncios inativos que venderam, recuperando {reativ:.0%} do que faturavam".replace(".", ","), d_rec=d_rec, d_custo=0.0, d_margem=m * d_rec))
        d_total += d_rec
        d_margem += m * d_rec
    bl = []
    if not m:
        bl.append(B.text("Sem margem de contribuição informada, o cenário mostra só receita. Preencha a margem na aba Premissas para ver o efeito no lucro.", "warn"))
    bl.append(B.kpis([kpi("Base mensal (último mês da conta)", base, "brl"), kpi("Receita extra por mês", d_total, "brls"),
                      kpi("Receita no cenário", base + d_total, "brl", f"{B.pc(div(d_total, base), 1, True)} vs base"),
                      kpi("Margem extra por mês", d_margem if m else None, "brls" if m else "text", "depois do custo extra de Ads" if m else "informe a margem")]))
    if rows:
        bl.append(B.table("Efeito de cada alavanca (por mês)", [col("alavanca", "Alavanca"), col("d_rec", "Receita extra", "brls"), col("d_custo", "Custo extra de Ads", "brl"), col("d_margem", "Margem extra", "brls")],
                          rows, page_size=6, note=f"Ads: receita ∝ investimento^β com β = {B.n(beta, 2)} e {incr:.0%} da receita atribuída tratada como incremental. Conversão e reativação não têm custo de mídia, mas pressupõem estoque. "
                               "Cuidado com a alavanca de conversão: os maiores gargalos são escolhidos justamente por terem conversão baixa, e parte dessa baixa é acaso (regressão à média). Trate o valor como teto, não como expectativa."))
    else:
        bl.append(B.text("Mexa em pelo menos uma alavanca para ver o cenário.", "info"))
    if ctx.ca is not None and spend != 0:
        sens = []
        ca = ctx.ca
        W = ca["semanas"]
        dias = max(1, core.days_between(W.de.iloc[0], W.ate.iloc[-1]) + 1)
        esc = MONTH_DAYS / dias
        C = ca["C"][ca["C"].inv >= 20]
        rec_m, inv_m = float((C.rec - C.rec_atip).sum()) * esc, float(C.inv.sum()) * esc
        for b in (0.5, 0.7, 0.9):
            row = dict(beta=b)
            for i in (0.25, 0.5, 1.0):
                dr = rec_m * ((1 + spend) ** b - 1) * i
                row[f"i{int(i * 100)}"] = m * dr - inv_m * spend if m else dr
            sens.append(row)
        bl.append(B.table("Sensibilidade do efeito do investimento em Ads" + (" (margem extra por mês)" if m else " (receita extra por mês)"),
                          [col("beta", "β (quanto a receita responde)", "num2"), col("i25", "25% incremental", "brls"), col("i50", "50% incremental", "brls"), col("i100", "100% incremental", "brls")],
                          sens, page_size=4, note="Incrementalidade é a parte das vendas atribuídas que não aconteceria sem o anúncio. Só um teste (pausar uma campanha por 2 semanas) mede isso."))
    if target > 0 and base > 0:
        g = target / base - 1
        eq = (1 + g) ** (1 / 3) - 1
        bl.append(B.table(f"Para chegar a {B.brl(target)} por mês ({B.pc(g, 1, True)} sobre a base)", [col("via", "Caminho"), col("exig", "Variação necessária", "pcts"), col("obs", "Leitura")], [
            dict(via="Só visitas", exig=g, obs="Mantendo conversão e ticket."), dict(via="Só conversão", exig=g, obs=f"De {B.pc(ctx.mes.conv.iloc[-1], 2)} para {B.pc(ctx.mes.conv.iloc[-1] * (1 + g), 2)}." if ctx.mes is not None else ""),
            dict(via="Só ticket médio", exig=g, obs=f"De {B.brl(ctx.mes.ticket.iloc[-1])} para {B.brl(ctx.mes.ticket.iloc[-1] * (1 + g))}." if ctx.mes is not None else ""),
            dict(via="Os três em partes iguais", exig=eq, obs="Cada fator sobe o mesmo percentual."),
            dict(via="Falta depois das alavancas acima", exig=div(target - base - d_total, base), obs=f"Receita ainda a conquistar: {B.brl(max(0, target - base - d_total))}."),
        ], page_size=6, note="Receita = visitas × conversão × ticket, então as variações se multiplicam."))
    return dict(sections=[B.section("cenario", "Resultado do cenário", None, bl)])
