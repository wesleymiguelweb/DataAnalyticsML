"""Análises da conta inteira que usam os relatórios de evolução do negócio e de publicações de período longo."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import key
from .stats import div, mann_kendall, two_prop


# ---------------------------------------------------------------- compradores (descritiva)
def compradores(ctx: Ctx) -> dict | None:
    N = ctx.neg
    if N is None:
        return None
    d = ctx.ds("negocio")
    labs = [core.mes_label(k) for k in N.k]
    tot_c, tot_e = float(N.comp.sum()), float(N.exist.sum())
    mk = mann_kendall(N.share_exist) if len(N) >= 6 else None
    k = [kpi("Compradores únicos (soma dos meses)", tot_c, "int"), kpi("Novos compradores", float(N.novos.sum()) / tot_c if tot_c else None, "pct", "sem compra nos 12 meses anteriores"),
         kpi("Compradores que voltaram", tot_e, "int", f"{B.pc(div(tot_e, tot_c), 1)} dos compradores"),
         kpi("Vendas por comprador", div(N.vendas.sum(), tot_c), "num2"),
         kpi(f"Recorrentes em {labs[-1]}", float(N.share_exist.iloc[-1]), "pct", f"em {labs[0]}: {B.pc(float(N.share_exist.iloc[0]), 1)}")]
    bl = [B.kpis(k),
          B.chart("Compradores por mês: novos e recorrentes", "combo", [dict(m=l, novos=float(r.novos), exist=float(r.exist), share=float(r.share_exist)) for l, r in zip(labs, N.itertuples())], "m",
                  [dict(key="novos", label="Novos", fmt="int", kind="bar"), dict(key="exist", label="Recorrentes", fmt="int", kind="bar"),
                   dict(key="share", label="% recorrentes (eixo direito)", fmt="pct", kind="line", axis="right")], stacked=True, yfmt="int", y2fmt="pct")]
    txt = (f"{B.pc(div(N.novos.sum(), tot_c), 1)} dos compradores do período são novos. A conta cresce quase só por aquisição: tráfego e conversão de quem nunca comprou. "
           "Recompra não é alavanca relevante hoje; kits, variedade e pós-venda podem mudar isso, mas o efeito em receita é pequeno no curto prazo.")
    if mk and mk["p"] < 0.05 and mk["tau"] < 0:
        txt += f" A parcela de recorrentes caiu de forma consistente ao longo dos meses (Kendall τ = {B.n(mk['tau'], 2)}, p = {B.n(mk['p'], 3)})."
    bl.append(B.text(txt, "info"))
    canc = float(N.canc_n.sum() + N.dev_n.sum())
    if canc == 0:
        bl.append(B.text("O relatório traz zero cancelamentos e zero devoluções em todos os meses. Isso quase certamente é falta de dado no exporte, não ausência de problema: "
                         "não use este relatório para medir perda pós-venda.", "warn"))
    fx = d.meta.get("faixas") or []
    if fx:
        tr = sum(f["rec"] for f in fx)
        bl.append(B.table("Vendas por faixa de preço (período inteiro)", [col("faixa", "Faixa de preço (R$)"), col("comp", "Compradores", "int"), col("share_comp", "% dos compradores", "pct"),
                                                                           col("rec", "Vendas brutas", "brl"), col("share_rec", "% das vendas", "pct"), col("rec_comp", "R$ por comprador", "brl")],
                          [dict(f, share_rec=div(f["rec"], tr), rec_comp=div(f["rec"], f["comp"])) for f in fx], page_size=6,
                          note="As faixas do Mercado Livre se sobrepõem (79–130 e “maior que 129”) e um comprador pode aparecer em mais de uma. Leia como composição aproximada."))
    tp = d.meta.get("tipos") or []
    if tp:
        bl.append(B.table("Vendas por tipo de comprador (período inteiro)", [col("tipo", "Tipo"), col("comp", "Compradores", "int"), col("share_comp", "% dos compradores", "pct"),
                                                                              col("rec", "Vendas brutas", "brl"), col("share_rec", "% das vendas", "pct")], tp, page_size=4))
    return B.section("compradores", "Compradores (evolução do negócio)", "Quem compra: novos, recorrentes e faixas de preço", bl)


# ---------------------------------------------------------------- anúncios em queda (diagnóstica)
def queda_anuncios(ctx: Ctx) -> dict | None:
    r, h = ctx.ds("publicacoes"), ctx.ds("publicacoes_hist")
    if r is None or h is None:
        return None
    rd, ra, hd, ha = r.meta.get("de"), r.meta.get("ate"), h.meta.get("de"), h.meta.get("ate")
    if not all([rd, ra, hd, ha]) or not (hd <= rd and ha >= ra):
        return B.section("queda", "Anúncios em queda", None, [B.text("O período longo precisa conter o recente para comparar antes e agora. Envie relatórios com períodos encaixados.", "warn")])
    dr = core.days_between(rd, ra) + 1
    dp = core.days_between(hd, ha) + 1 - dr
    if dp < 30:
        return None
    agg = dict(titulo=("titulo", "first"), status=("status", "first"), vis=("vis", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum"))
    R = r.df.groupby("id").agg(**agg)
    H = h.df.groupby("id").agg(**agg)
    D = H.join(R[["vis", "vendas", "rec", "status"]], rsuffix="_r", how="left").fillna({"vis_r": 0, "vendas_r": 0, "rec_r": 0})
    D["status"] = D.status_r.where(D.status_r.notna(), D.status)
    for c in ("vis", "vendas", "rec"):
        D[c + "_p"] = (D[c] - D[c + "_r"]).clip(lower=0)  # período anterior = longo − recente
    f = 30.4
    D["rec_mes_antes"], D["rec_mes_agora"] = D.rec_p / dp * f, D.rec_r / dr * f
    D["vis_mes_antes"], D["vis_mes_agora"] = D.vis_p / dp * f, D.vis_r / dr * f
    D["conv_antes"], D["conv_agora"] = D.vendas_p / D.vis_p.where(D.vis_p > 0), D.vendas_r / D.vis_r.where(D.vis_r > 0)
    D["delta"] = D.rec_mes_agora - D.rec_mes_antes
    tot_antes, tot_agora = float(D.rec_mes_antes.sum()), float(D.rec_mes_agora.sum())
    rel = D[D.rec_mes_antes >= 300].copy()

    def causa(x):
        if not str(x.status).lower().startswith("ativ"):
            return "Inativo"
        if x.vis_mes_antes > 0 and x.vis_mes_agora < 0.6 * x.vis_mes_antes:
            if x.conv_antes and x.conv_agora is not None and x.conv_agora == x.conv_agora and x.conv_agora < 0.6 * x.conv_antes:
                return "Tráfego e conversão"
            return "Tráfego"
        if x.conv_antes and (x.conv_agora != x.conv_agora or x.conv_agora < 0.6 * x.conv_antes):
            return "Conversão"
        return "Ticket ou mix"

    cai = rel[rel.delta < -0.3 * rel.rec_mes_antes].copy()
    cai["causa"] = cai.apply(causa, axis=1)
    cai = cai.sort_values("delta")
    sobe = rel[rel.delta > 0.3 * rel.rec_mes_antes]
    resumo = cai.groupby("causa").agg(n=("titulo", "size"), perda=("delta", "sum")).reset_index().sort_values("perda")
    bl = [B.text(f"Compara o ritmo mensal de cada anúncio no período recente ({core.fmt_date(rd)} a {core.fmt_date(ra)}) com o período anterior ({core.fmt_date(hd)} até a véspera; {dp} dias). "
                 "Período anterior = relatório longo menos o recente. Valores em R$ por mês. Só entram anúncios que faziam pelo menos R$ 300 por mês antes. "
                 "A comparação mistura sazonalidade: um mês forte ou fraco do calendário move todos os anúncios juntos.", "info"),
          B.kpis([kpi("Ritmo mensal antes (todos os anúncios)", tot_antes, "brl"), kpi("Ritmo mensal agora", tot_agora, "brl", None, div(tot_agora - tot_antes, tot_antes)),
                  kpi("Anúncios em queda (−30% ou mais)", len(cai), "int", f"perda de {B.brl(-cai.delta.sum())} por mês", tone="alto" if len(cai) else None),
                  kpi("Anúncios em alta (+30% ou mais)", len(sobe), "int", f"ganho de {B.brl(sobe.delta.sum())} por mês", tone="ok" if len(sobe) else None)]),
          B.table("Onde está a perda", [col("causa", "Causa provável", "tag"), col("n", "Anúncios", "int"), col("perda", "R$ por mês", "brls")], resumo.to_dict("records"), page_size=6,
                  note="Inativo: o anúncio está parado hoje. Tráfego: visitas caíram 40% ou mais. Conversão: as visitas se mantiveram e a taxa de venda caiu 40% ou mais. Ticket ou mix: o resto."),
          B.table("Anúncios em queda", [col("titulo", "Anúncio"), col("status", "Status"), col("causa", "Causa provável", "tag"), col("rec_mes_antes", "R$/mês antes", "brl"),
                                        col("rec_mes_agora", "R$/mês agora", "brl"), col("delta", "Diferença", "brls"), col("vis_mes_antes", "Visitas/mês antes", "int"),
                                        col("vis_mes_agora", "Visitas/mês agora", "int"), col("conv_antes", "Conv. antes", "pct2"), col("conv_agora", "Conv. agora", "pct2")],
                  cai.reset_index().to_dict("records"), page_size=15, sort="delta", desc=False)]
    return B.section("queda", "Anúncios em queda: recente × período anterior", "Onde a conta perdeu ritmo e por quê", bl)


def queda_plano(ctx: Ctx) -> list[dict]:
    s = queda_anuncios(ctx)
    if not s or len(s["blocks"]) < 3:
        return []
    rows = s["blocks"][2]["rows"]
    out = []
    acao = {"Inativo": "Reativar ou repor estoque.", "Tráfego": "Recuperar exposição: Ads, posição no catálogo, preço competitivo para voltar à busca.",
            "Conversão": "Rever preço contra concorrentes, frete, fotos e estoque das variações.", "Tráfego e conversão": "Checar se perdeu a vitrine (catálogo/buy box) e o preço.",
            "Ticket ou mix": "Ver se mudou o mix de variações ou se houve desconto."}
    for r in rows:
        if r["perda"] < 0:
            out.append(dict(chave=f"queda:{key(r['causa'])}", area="Anúncios", tipo="medido", impacto=-r["perda"], frente=f"{r['n']} anúncios em queda por “{r['causa'].lower()}” perderam {B.brl(-r['perda'])} por mês de ritmo.",
                            acao=acao.get(r["causa"], "")))
    return out


# ---------------------------------------------------------------- coorte de compradores
def coorte_compradores(ctx: Ctx) -> dict | None:
    N = ctx.neg
    if N is None:
        return None
    labs = [core.mes_label(k) for k in N.k]
    rows = [dict(mes=l, comp=float(r.comp), novos=float(r.novos), exist=float(r.exist), share=float(r.share_exist), vpc=float(r.vendas_por_comp), ticket=float(r.ticket))
            for l, r in zip(labs, N.itertuples())]
    return B.section("co_comp", "Compradores novos e recorrentes por mês", "Coorte agregada: o relatório não identifica o comprador", [
        B.text("O relatório de evolução do negócio separa, a cada mês, quem comprou pela primeira vez em 12 meses e quem voltou. Não acompanha cada comprador ao longo do tempo, "
               "então não dá para montar a tabela clássica de retenção por mês de primeira compra. Dá para ver o peso da base que retorna.", "info"),
        B.table(None, [col("mes", "Mês"), col("comp", "Compradores", "int"), col("novos", "Novos", "int"), col("exist", "Recorrentes", "int"), col("share", "% recorrentes", "pct"),
                       col("vpc", "Vendas por comprador", "num2"), col("ticket", "Ticket", "brl")], rows, page_size=12)])


# ---------------------------------------------------------------- auditoria entre relatórios
def audit_extra(ctx: Ctx, add) -> None:
    n, m = ctx.ds("negocio"), ctx.ds("conta_mes")
    if n is not None and m is not None:
        a = n.df.set_index("k")
        b = m.df.set_index("k")
        ks = [k for k in a.index if k in b.index]
        for c, nome in (("rec", "vendas brutas"), ("vendas", "quantidade de vendas"), ("vis", "visitas")):
            x, y = float(a.loc[ks, c].sum()), float(b.loc[ks, c].sum())
            add("Entre relatórios", f"Evolução do negócio × desempenho mensal: {nome} ({len(ks)} meses)", y, x, max(0.005, 0.01 * abs(y)), "num2", tipo="divergência entre relatórios do ML")
    h = ctx.ds("publicacoes_hist")
    if h is not None and m is not None and h.meta.get("de") and h.meta.get("ate"):
        ks = [k for k in m.df.k if h.meta["de"][:7] <= k <= h.meta["ate"][:7]]
        y = float(m.df[m.df.k.isin(ks)].rec.sum())
        add("Entre relatórios", f"Publicações (período longo) × desempenho mensal: vendas brutas ({len(ks)} meses)", y, math.fsum(h.df.rec), max(0.005, 0.05 * abs(y)), "num2",
            tipo="divergência entre relatórios do ML")
