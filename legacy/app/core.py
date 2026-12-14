"""Cálculos-base compartilhados pelas abas: conta, anúncios e campanhas."""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .blocks import brl as _brl, n as _n, pc as _pc, xx as _xx
from .stats import div, quantile

MES_NOME = ["", "jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]


def fmt_date(iso: str | None) -> str:
    if not iso:
        return ""
    p = iso.split("-")
    if len(p) == 3:
        return f"{int(p[2])} {MES_NOME[int(p[1])]}"
    return f"{MES_NOME[int(p[1])]}/{p[0][2:]}"


def mes_label(k: str) -> str:
    return fmt_date(k) if len(k) == 10 else f"{MES_NOME[int(k[5:7])]}/{k[2:4]}"


def days_between(a: str, b: str) -> int:
    return (pd.Timestamp(b) - pd.Timestamp(a)).days


# ================================================================ CONTA
def conta_enrich(df: pd.DataFrame) -> pd.DataFrame:
    d = df.copy()
    d["conv"] = [div(a, b) for a, b in zip(d.vendas, d.vis)]
    d["ticket"] = [div(a, b) for a, b in zip(d.rec, d.vendas)]
    d["int_conv"] = [div(a, b) for a, b in zip(d.int_uni, d.vis)]
    d["upv"] = [div(a, b) for a, b in zip(d.uni, d.vendas)]
    return d


def lmdi(a: pd.Series, b: pd.Series) -> dict:
    """Decomposição exata: Receita = Visitas × Conversão × Ticket (método LMDI).
    A soma das três contribuições é igual à variação da receita (identidade verificada nos testes)."""
    r0, r1 = float(a.rec), float(b.rec)
    f0 = dict(visitas=float(a.vis), conversao=div(a.vendas, a.vis), ticket=div(a.rec, a.vendas))
    f1 = dict(visitas=float(b.vis), conversao=div(b.vendas, b.vis), ticket=div(b.rec, b.vendas))
    dr = r1 - r0
    if r0 > 0 and r1 > 0 and r1 != r0:
        L = dr / (math.log(r1) - math.log(r0))
    else:
        L = r1 if r1 > 0 and r0 > 0 else 0.0
    parts = {k: (L * math.log(f1[k] / f0[k]) if f0[k] > 0 and f1[k] > 0 else 0.0) for k in f0}
    return dict(dR=dr, R0=r0, R1=r1, f0=f0, f1=f1, parts=parts)


def conta_dia(df: pd.DataFrame) -> dict:
    e = conta_enrich(df)
    last = e.iloc[-1]
    med = float(np.median(e.vis.iloc[:-1])) if len(e) > 2 else float(last.vis)
    parcial = bool((last.vis_tot == 0 and last.vis > 0) or (len(e) > 2 and last.vis < 0.4 * med))
    full = e.iloc[:-1] if parcial else e
    return dict(rows=e, full=full, parcial=parcial)


def ritmo_diario(mes: pd.DataFrame, dia: dict, mes_ate: str | None) -> dict | None:
    """Venda/dia no período do relatório diário contra o restante do mesmo mês (do relatório mensal)."""
    full = dia["full"]
    if full.empty:
        return None
    mk = full.k.iloc[-1][:7]
    mr = mes[mes.k == mk]
    do_mes = full[full.k.str[:7] == mk]
    if mr.empty or do_mes.empty:
        return None
    y, m = int(mk[:4]), int(mk[5:7])
    dim = pd.Period(mk).days_in_month
    ate = int(mes_ate[8:10]) if mes_ate and mes_ate[:7] == mk else dim
    ult = dia["rows"].iloc[-1]
    parcial_in_mes = dia["parcial"] and ult.k[:7] == mk
    parcial_rec = float(ult.rec) if parcial_in_mes else 0.0
    dias = len(do_mes)
    resto_dias = ate - dias - (1 if parcial_in_mes else 0)
    rec_p = float(do_mes.rec.sum())
    resto_rec = float(mr.rec.iloc[0]) - rec_p - parcial_rec
    if resto_dias <= 3 or resto_rec <= 0:
        return None
    return dict(mk=mk, dias=dias, de=do_mes.k.iloc[0], ate=do_mes.k.iloc[-1], r1=rec_p / dias,
                r0=resto_rec / resto_dias, resto_dias=resto_dias)


# ================================================================ ANÚNCIOS
def listings(df: pd.DataFrame, min_vis: int = 30, k_viz: int = 30) -> dict:
    """Agrega variações por ID, classifica ABC e compara a conversão de cada anúncio com a mediana dos
    anúncios de preço mais parecido (leave-one-out), porque item caro converte menos por natureza."""
    g = df.groupby("id", sort=False)
    L = g.agg(titulo=("titulo", "first"), n_var=("id", "size"), vis=("vis", "sum"), vendas=("vendas", "sum"),
              comp=("comp", "sum"), uni=("uni", "sum"), rec=("rec", "sum"), op=("op", "sum"),
              ruins=("ruins", "sum"), boas=("boas", "sum")).reset_index()
    st_ = g["status"].agg(lambda s: "Ativa" if any(x.lower().startswith("ativ") for x in s) else "Inativa")
    L["status"] = L.id.map(st_)
    L["ativo"] = L.status == "Ativa"

    def first_known(s):
        for x in s:
            if x != "Sem calcular":
                return x
        return "Sem calcular"

    L["qual"] = L.id.map(g["qual"].agg(first_known))
    L["exp"] = L.id.map(g["exp"].agg(lambda s: "Ruim" if (s == "Ruim").any() else first_known(s)))
    L["conv"] = [div(a, b) for a, b in zip(L.vendas, L.vis)]
    L["ticket"] = [div(a, b) for a, b in zip(L.rec, L.vendas)]
    tot = dict(n=len(L), ativos=int(L.ativo.sum()), inativos=int((~L.ativo).sum()), com_venda=int((L.vendas > 0).sum()),
               vis=float(L.vis.sum()), vendas=float(L.vendas.sum()), uni=float(L.uni.sum()), rec=float(L.rec.sum()),
               op=float(L.op.sum()), ruins=float(L.ruins.sum()))
    tot["conv"] = div(tot["vendas"], tot["vis"])
    tot["ticket"] = div(tot["rec"], tot["vendas"])

    # curva ABC
    L = L.sort_values(["rec", "id"], ascending=[False, True]).reset_index(drop=True)
    cum = L.rec.cumsum() / tot["rec"] if tot["rec"] else L.rec * 0
    before = cum - L.rec / tot["rec"] if tot["rec"] else cum
    L["cum"] = np.where(L.rec > 0, cum, np.nan)
    L["abc"] = np.where(L.rec <= 0, "—", np.where(before < 0.8, "A", np.where(before < 0.95, "B", "C")))
    L["rank"] = np.where(L.rec > 0, np.arange(1, len(L) + 1), 0)

    # vizinhos de preço
    base_mask = (L.vendas > 0) & (L.vis >= min_vis)
    base = L[base_mask]
    lt = np.log(base.ticket.to_numpy()) if len(base) else np.array([])
    cv = base.conv.to_numpy()
    base_ix = {i: j for j, i in enumerate(base.index)}
    alvo = np.zeros(len(L))
    for i in base.index:
        j = base_ix[i]
        d = np.abs(lt - lt[j])
        d[j] = np.inf  # leave-one-out
        k = min(k_viz, len(lt) - 1)
        if k >= 5:
            alvo[L.index.get_loc(i)] = float(np.median(cv[np.argpartition(d, k - 1)[:k]]))
        else:
            alvo[L.index.get_loc(i)] = tot["conv"]
    L["alvo"] = alvo
    L["idx"] = [div(c, a) for c, a in zip(L.conv, L.alvo)]
    vis_corte = max(min_vis, float(np.median(L.vis[L.vis >= min_vis]))) if (L.vis >= min_vis).any() else min_vis

    def quad(r):
        if r.vis < min_vis:
            return "Pouco tráfego"
        if r.vendas == 0:
            return "Tráfego sem venda" if r.vis >= vis_corte else "Fraco"
        if r.vis >= vis_corte:
            return "Estrela" if r.conv >= r.alvo else "Gargalo de conversão"
        return "Potencial escondido" if r.conv >= r.alvo else "Fraco"

    L["quad"] = L.apply(quad, axis=1)
    L["oport"] = np.where(L.quad == "Gargalo de conversão", (L.alvo - L.conv) * L.vis * L.ticket, 0.0)

    acoes = []
    for r in L.itertuples():
        a = []
        if not r.ativo and r.vendas > 0:
            a.append(("reativar", "Reativar", "Vendeu no período e está inativo", 1, r.rec))
        if r.exp == "Ruim":
            a.append(("experiencia", "Corrigir experiência", "Corrigir experiência de compra (reclamações, atrasos, cancelamentos)", 1, r.rec))
        if r.quad == "Tráfego sem venda":
            a.append(("zero", "Visita sem venda", "Muita visita e nenhuma venda: revisar preço, frete e oferta", 1, 0.0))
        elif r.quad == "Gargalo de conversão":
            a.append(("conversao", "Melhorar conversão", "Converte abaixo de anúncios de preço parecido: revisar preço, fotos, título e frete", 2, r.oport))
        if r.quad == "Potencial escondido" and r.ativo:
            a.append(("impulsionar", "Impulsionar com Ads", "Converte bem e recebe pouca visita: candidato a campanha de Ads", 2, r.rec))
        if r.op >= 3 and div(r.ruins, r.op) >= 0.2:
            a.append(("opinioes", "Opiniões ruins", "Opiniões ruins acima de 20%: investigar produto e descrição", 2, r.rec))
        if r.abc in ("A", "B") and r.qual == "Básica" and r.ativo:
            a.append(("qualidade", "Subir qualidade", "Qualidade básica em item que fatura: completar ficha técnica e fotos", 3, r.rec))
        if r.abc == "A" and r.ativo and not a:
            a.append(("proteger", "Proteger", "Proteger estoque, preço competitivo e posição", 3, r.rec))
        acoes.append(a)
    L["acoes"] = acoes
    return dict(L=L, tot=tot, vis_corte=vis_corte, min_vis=min_vis, conv_ref=tot["conv"])


# ================================================================ CAMPANHAS
BRAND_RULES = [("toyng", "Toyng"), ("silver", "Silver"), ("opeco", "Opeco"), ("rofer", "Rofer"), ("laguiole", "Rofer"),
               ("aika", "Aiká"), ("rafimex", "Rafimex"), ("carson", "Carson")]


MARCAS_CONHECIDAS = {n for _, n in BRAND_RULES}


def brand_of(text: str) -> str:
    from .parsers import key

    k = key(text)
    for token, name in BRAND_RULES:
        if token in k:
            return name
    return "Sem marca"


def semanas(df: pd.DataFrame) -> list[str]:
    return sorted(df.de.unique().tolist())


def semanas_completas(df: pd.DataFrame) -> list[str]:
    """Semanas com os 7 dias no relatório. A semana em andamento (exportada antes de domingo) fica de fora de comparações,
    previsões e alarmes: 4 dias contra médias de 7 dias dão quedas falsas."""
    w = df.groupby("de").ate.max()
    return sorted(d for d, a in w.items() if days_between(d, a) + 1 >= 7)


def _agg(g: pd.DataFrame) -> dict:
    o = dict(inv=float(g.inv.sum()), rec=float(g.rec.sum()), vendas=float(g.vendas.sum()),
             cli=float(g.cli.sum()), imp=float(g.imp.sum()))
    o.update(roas=div(o["rec"], o["inv"]), acos=div(o["inv"], o["rec"]), cpc=div(o["inv"], o["cli"]),
             ctr=div(o["cli"], o["imp"]), cvr=div(o["vendas"], o["cli"]), ticket=div(o["rec"], o["vendas"]))
    return o


def campanhas(df: pd.DataFrame, de: str | None = None, ate: str | None = None, margem: float = 0.0,
              margem_marca: dict[str, float] | None = None) -> dict:
    """`margem` e `margem_marca` já vêm multiplicadas pela incrementalidade: são a margem por R$ de receita atribuída."""
    margem_marca = margem_marca or {}
    sem = semanas(df)
    de = de or sem[0]
    ate = ate or sem[-1]
    if de > ate:
        de, ate = ate, de
    d = df[(df.de >= de) & (df.de <= ate)].copy()
    be = 1 / margem if margem > 0 else 0.0
    tot = _agg(d)

    # pedidos atípicos
    v = d[d.vendas > 0]
    tk = (v.rec / v.vendas)
    med = float(tk.median()) if len(tk) else 0.0
    q1, q3 = quantile(tk, 0.25), quantile(tk, 0.75)
    corte = max(5 * med, q3 + 3 * (q3 - q1))
    at = v[(tk > corte) & (v.rec > 0.03 * tot["rec"])].copy()
    at["ticket"] = at.rec / at.vendas
    d["atip"] = d.index.isin(at.index)
    d["rec_limpa"] = np.where(d.atip, 0.0, d.rec)
    rec_atip = float(at.rec.sum())
    tot.update(rec_atip=rec_atip, roas_limpo=div(tot["rec"] - rec_atip, tot["inv"]))

    sem_rows = []
    for w, g in d.groupby("de"):
        o = _agg(g)
        o.update(de=w, ate=g.ate.iloc[0], rec_atip=float(g[g.atip].rec.sum()))
        o["roas_limpo"] = div(o["rec"] - o["rec_atip"], o["inv"])
        o["dias"] = days_between(w, g.ate.iloc[0]) + 1
        o["parcial"] = o["dias"] < 7
        sem_rows.append(o)
    semanas_df = pd.DataFrame(sem_rows).sort_values("de").reset_index(drop=True)

    camp_rows = []
    for n, g in d.groupby("camp"):
        o = _agg(g)
        g2 = g.sort_values("de")
        last = g2.iloc[-1]
        sts = [s for s in g2.status if s]
        o.update(camp=n, obj=float(last.obj), orc=float(last.orc), status=sts[-1] if sts else "Sem status")
        ws = g.groupby("de").agg(imp=("imp", "sum"), ate=("ate", "first")).reset_index()
        o["dias"] = int(sum(days_between(r.de, r.ate) + 1 for r in ws.itertuples()))
        o["semanas_ativas"] = int((ws.imp > 0).sum())
        o["uso_orc"] = div(o["inv"], o["orc"] * o["dias"])
        o["share_inv"] = div(o["inv"], tot["inv"])
        o["share_rec"] = div(o["rec"], tot["rec"])
        o["rec_atip"] = float(g[g.atip].rec.sum())
        o["roas_limpo"] = div(o["rec"] - o["rec_atip"], o["inv"])
        o["gap_obj"] = o["roas_limpo"] / o["obj"] - 1 if o["obj"] else 0.0
        o["marca"] = brand_of(n)
        mc = margem_marca.get(o["marca"], margem)
        o["margem"] = mc
        o["be"] = 1 / mc if mc else 0.0
        o["margem_gerada"] = (o["rec"] - o["rec_atip"]) * mc - o["inv"] if mc else None
        first_w = g[g.inv > 0].de.min() if (g.inv > 0).any() else None
        o["primeira_semana"] = first_w
        camp_rows.append(o)
    C = pd.DataFrame(camp_rows).sort_values("inv", ascending=False).reset_index(drop=True)
    tot["uso_orc"] = div(tot["inv"], float((C.orc * C.dias).sum()))
    C["diag"] = [diagnostico(r, tot, r["be"]) for r in C.to_dict("records")]

    pk = d.assign(esp=d.pagina + " · " + d.espaco)
    P = pd.DataFrame([dict(_agg(g), esp=k) for k, g in pk.groupby("esp")]).sort_values("inv", ascending=False)
    P["share_inv"] = P.inv / tot["inv"] if tot["inv"] else 0

    alertas = []
    cheias = semanas_df[~semanas_df.parcial] if len(semanas_df) else semanas_df  # semana em andamento não entra no alarme
    if len(cheias) >= 3:
        last = cheias.iloc[-1]
        prev = cheias.iloc[max(0, len(cheias) - 5):-1]
        avg = float(prev.inv.mean())
        if avg and last.inv < 0.6 * avg:
            gl = d[d.de == last.de].groupby("camp").inv.sum().sort_values(ascending=False)
            lider = gl.index[0] if len(gl) else None
            alertas.append(dict(nivel="alto", t=f"Investimento da última semana fechada ({fmt_date(last.de)}) caiu "
                                f"{_pc(1 - last.inv / avg, 0)} contra a média das {len(prev)} anteriores.",
                                d=(f"{lider} ficou com {_pc(gl.iloc[0] / last.inv, 0)} do que foi gasto. "
                                   "Quando o leilão encarece, campanhas com ROAS objetivo alto param de ganhar e a verba "
                                   "escorre para a de objetivo mais baixo.") if lider and last.inv else ""))
    if rec_atip > 0:
        n_at = len(at)
        alertas.append(dict(nivel="medio", t=(f"{'Um pedido atípico soma' if n_at == 1 else f'{n_at} linhas com pedido atípico somam'} "
                                              f"{_pc(rec_atip / tot['rec'], 0)} da receita."),
                            d=f"Sem {'ele' if n_at == 1 else 'elas'} o ROAS cai de {_xx(tot['roas'])} para {_xx(tot['roas_limpo'])}."))
    ativos = C[C.inv >= 20]
    abaixo = ativos[(ativos.obj > 0) & (ativos.roas_limpo < ativos.obj)]
    if len(abaixo):
        alertas.append(dict(nivel="medio", t=f"{len(abaixo)} de {len(ativos)} campanhas com gasto entregam ROAS abaixo do próprio objetivo.",
                            d="Objetivo inalcançável trava o lance sem trazer o retorno prometido."))
    if be or margem_marca:
        prej = ativos[(ativos.be > 0) & (ativos.roas_limpo < ativos.be)]
        if len(prej):
            alertas.append(dict(nivel="alto", t=f"{len(prej)} campanha(s) abaixo do ROAS de equilíbrio" + (f" ({_xx(be)})." if not margem_marca else " da sua marca."),
                                d=f"Juntas consomem {_pc(prej.inv.sum() / tot['inv'], 0)} do investimento."))
    for r in C.itertuples():
        if r.share_inv > 0.08 and r.share_inv > 1.5 * r.share_rec:
            alertas.append(dict(nivel="medio", t=f"{r.camp} leva {_pc(r.share_inv, 0)} do investimento e devolve {_pc(r.share_rec, 0)} da receita.", d=""))
    return dict(de=de, ate=ate, sem_disp=sem, rows=d, tot=tot, semanas=semanas_df, C=C, P=P, at=at, alertas=alertas,
                be=be, margem=margem, ticket_med=med)


def diagnostico(c: dict, tot: dict, be: float) -> list[dict]:
    d = []
    if c["inv"] < 20:
        return [dict(s="Gasto irrelevante" if c["inv"] else "Sem entrega", nivel="baixo",
                     t="Gasto irrelevante no período: sem base para avaliar." if c["inv"] else "Sem entrega no período: a campanha não gastou.")]
    r = c["roas_limpo"]
    if be and r < be:
        d.append(dict(s="Abaixo do equilíbrio", nivel="alto", t=f"Abaixo do equilíbrio ({_xx(be)}): cada R$ 1 investido gera {_brl(r / be, 2)} de margem. Suba o ROAS objetivo ou pause."))
    if c["obj"] and r < c["obj"] and c["uso_orc"] < 0.6:
        d.append(dict(s="Travada", nivel="medio", t=f"Travada: entrega {_xx(r)} com objetivo de {_xx(c['obj'])} e usa só {_pc(c['uso_orc'], 0)} do orçamento. Melhore CTR e conversão antes de mexer no lance."))
    if c["uso_orc"] >= 0.9 and (not be or r >= be * 1.3) and (not c["obj"] or r >= c["obj"]):
        d.append(dict(s="Limitada por orçamento", nivel="oportunidade", t=f"Limitada por orçamento ({_pc(c['uso_orc'], 0)} usado) com retorno acima da meta: aumente o orçamento."))
    elif c["obj"] and r >= c["obj"] and c["uso_orc"] < 0.6 and (not be or c["obj"] > be * 1.3):
        d.append(dict(s="Espaço para escalar", nivel="oportunidade", t=f"Bate o objetivo e sobra verba ({_pc(c['uso_orc'], 0)} usado). Há espaço para baixar o ROAS objetivo{f' até perto de {_n(be * 1.3)}x' if be else ''} e ganhar volume."))
    if c["rec_atip"] > 0.25 * c["rec"]:
        d.append(dict(s="Pedido atípico", nivel="medio", t=f"O ROAS depende de pedido atípico: sem ele cai de {_xx(c['roas'])} para {_xx(c['roas_limpo'])}."))
    if tot["cvr"] and c["cli"] > 100 and c["cvr"] < 0.6 * tot["cvr"]:
        d.append(dict(s="Clica e não compra", nivel="medio", t=f"Conversão do clique de {_pc(c['cvr'])} contra {_pc(tot['cvr'])} da conta: revise preço, frete e avaliações da página."))
    if tot["ctr"] and c["imp"] > 1000 and c["ctr"] < 0.6 * tot["ctr"]:
        d.append(dict(s="CTR baixo", nivel="medio", t=f"CTR de {_pc(c['ctr'], 2)} contra {_pc(tot['ctr'], 2)} da conta: foto, título ou preço perdem o clique."))
    return d or [dict(s="Sem alerta", nivel="baixo", t="Sem alerta relevante no período.")]
