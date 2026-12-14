"""Investimento: para onde o dinheiro de Ads foi, o que ele deve render no próximo período e como mover para render mais.

Fonte principal: relatório “Anúncios patrocinados” do Mercado Ads (campanha × anúncio, com vendas diretas e indiretas).
Cruzamentos: relatório de campanhas por semana (orçamento, objetivo, histórico para a elasticidade), publicações (visitas e
conversão de cada anúncio, inclusive os que ainda não estão em campanha) e vendas por publicidade (qual anúncio puxa a venda de qual).

Regra de leitura: todo retorno “esperado” traz intervalo; todo número mostra a origem (ver origem.py); a margem só entra quando o analista a informou.
"""
from __future__ import annotations

import json
import math
from collections import OrderedDict
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats as st

from . import ads_modelo as M
from . import blocks as B
from . import core, origem
from .blocks import kpi
from .clock import hoje
from .ctx import Ctx
from .stats import div
from .tab_campanhas import _curva, _grupo

MAX_ANUNCIOS = 800
PASSO_MOVER = 0.30      # fração do gasto de uma campanha que a sugestão aceita tirar
FOLGA_TETO = 1.25       # o modelo só extrapola até 25% acima do maior gasto semanal já observado
CPC_MIN_CLI = 20


def _r(x, d=6):
    return None if x is None or (isinstance(x, float) and not math.isfinite(x)) else round(float(x), d)


def _janela(df: pd.DataFrame, semana: str | None) -> tuple[tuple[str, str], tuple[str, str] | None, list[dict]]:
    js = M.janelas(df)
    sel = next((j for j in js if semana and j[0] == semana), js[-1])
    ant = [j for j in js if j[1] < sel[0]]
    return sel, (ant[-1] if ant else None), [dict(de=a, ate=b, dias=M.dias_janela((a, b))) for a, b in js]


def _painel(ctx: Ctx, jan: tuple[str, str], inv: float, rec: float) -> dict | None:
    """Confere o relatório com os totais copiados do painel do Mercado Ads, quando o período é o mesmo."""
    de, ate, ip, rp = (ctx.P.values.get(k) for k in ("painel_de", "painel_ate", "painel_inv", "painel_rec"))
    if not de or not ate or ip is None or (de, ate) != jan:
        return None
    return dict(inv_p=float(ip), rec_p=float(rp) if rp is not None else None, gap_inv=div(inv - ip, ip), gap_rec=div(rec - rp, rp) if rp else None)


def _seg_resumo(g: pd.DataFrame) -> list[dict]:
    tot_i, tot_r = float(g.inv.sum()), float(g.rec.sum())
    out = []
    for k, (nome, acao, nivel) in M.SEGMENTOS.items():
        s = g[g.seg == k]
        out.append(dict(seg=k, nome=nome, acao=acao, nivel=nivel, n=int(len(s)), inv=float(s.inv.sum()), rec=float(s.rec.sum()), cli=float(s.cli.sum()),
                        share_inv=div(s.inv.sum(), tot_i) if tot_i else None, share_rec=div(s.rec.sum(), tot_r) if tot_r else None,
                        custo_decidir=float(s.custo_decidir.sum()) if k == "zero_duvida" else None,
                        rec_esp=float(s.rec_esp.sum()) if k in ("zero", "abaixo") else None))
    return out


def _pareto(g: pd.DataFrame) -> dict:
    a = g[g.inv > 0].sort_values("inv", ascending=False)
    n = len(a)
    if not n:
        return dict(pontos=[], n=0)
    ci, cr = a.inv.cumsum() / a.inv.sum(), (a.rec.cumsum() / a.rec.sum()) if a.rec.sum() else a.rec.cumsum()
    idx = sorted({int(round(i)) for i in np.linspace(0, n - 1, 41)})
    pts = [dict(pct_ads=(i + 1) / n, inv=float(ci.iloc[i]), rec=float(cr.iloc[i])) for i in idx]
    por_rec = np.sort(a.rec.to_numpy())[::-1]
    cum = np.cumsum(por_rec) / por_rec.sum() if por_rec.sum() else por_rec
    return dict(pontos=pts, n=n, n80_inv=int((ci <= 0.8).sum() + 1), n80_rec=int(np.searchsorted(cum, 0.8) + 1) if por_rec.sum() else None)


def _lumpy(g: pd.DataFrame) -> dict:
    """Quanto da receita de Ads vem de anúncios com poucas vendas: o ROAS desses anúncios muda muito de um mês para o outro."""
    a = g[g.inv > 0]
    pouco = a[a.vendas <= 3]
    return dict(n_poucas=int(len(pouco)), inv_poucas=float(pouco.inv.sum()), rec_poucas=float(pouco.rec.sum()),
                share_rec=div(pouco.rec.sum(), a.rec.sum()), share_inv=div(pouco.inv.sum(), a.inv.sum()),
                n_atip=int(a.atip.sum()), rec_atip=float((a.rec - a.rec_limpa).sum()))


def _precos(ctx: Ctx) -> dict[str, float]:
    """Número do anúncio → preço por unidade: do período do relatório de publicações; sem venda nele, do histórico do ano."""
    def num(x):
        return "".join(ch for ch in str(x) if ch.isdigit())

    out: dict[str, float] = {}
    for t in ("publicacoes_hist", "publicacoes"):  # o recente sobrescreve o histórico
        d = ctx.ds(t)
        if d is None:
            continue
        a = d.df.assign(n=d.df.id.map(num)).groupby("n").agg(rec=("rec", "sum"), uni=("uni", "sum"))
        a = a[a.uni > 0]
        out.update((a.rec / a.uni).to_dict())
    return out


def _camp_extra(ctx: Ctx) -> dict[str, dict]:
    """Orçamento, objetivo e uso do orçamento (últimas 4 semanas) e maior gasto semanal já visto, por campanha."""
    out: dict[str, dict] = {}
    d = ctx.ds("campanhas")
    if d is None:
        return out
    C = ctx.ca4["C"] if ctx.ca4 is not None else None
    if C is not None:
        for r in C.to_dict("records"):
            out[r["camp"]] = dict(obj=float(r["obj"]), orc=float(r["orc"]), uso_orc=r["uso_orc"], status=r["status"], inv_4s=float(r["inv"]))
    w = d.df.groupby(["camp", "de"]).inv.sum().reset_index()
    ult = w.de.max()
    for c, g in w.groupby("camp"):
        o = out.setdefault(c, {})
        o["max_semana"] = float(g.inv.max())
        o["semanas"] = int(len(g))
        o["inv_ult"] = float(g[g.de == ult].inv.sum())
    return out


def _lever(ex: dict, sobe: bool) -> str:
    """Qual botão mexer no Mercado Ads para mudar o gasto da campanha: depende de o orçamento ser ou não o limite."""
    uso = ex.get("uso_orc")
    if sobe:
        if uso is not None and uso >= 0.9:
            return "Subir o orçamento diário (ele é o limite: usa " + f"{uso * 100:.0f}%)"
        return "Baixar o ROAS objetivo (o orçamento não é o limite" + (f": usa {uso * 100:.0f}%)" if uso is not None else ")")
    if uso is not None and uso >= 0.9:
        return "Reduzir o orçamento diário"
    return "Subir o ROAS objetivo (o gasto cai porque o leilão fica mais seletivo)"


def _sugerir(cc: pd.DataFrame, ex: dict, dias: int, el: dict | None, margem: float | None, incr: float, mu: float) -> dict | None:
    """Realocação com confiança: tira de campanhas cujo ROAS esperado está, com folga, abaixo do da conta e põe nas que estão acima.
    Cada destino é limitado pelo maior gasto já observado na campanha: fora dessa faixa o modelo não sabe o que acontece."""
    if el is None:
        return None
    # campanha sazonal (Em Alta, 11.11, Liquida…) vive de calendário: o ROAS dela não é um retrato do que dinheiro novo renderia
    ativa = lambda c: (ex.get(c) or {}).get("inv_ult", 0) >= 5 and _grupo(c) != "Sazonais e temáticas"  # noqa: E731
    doa = cc[(cc.fut_hi < mu) & (cc.inv >= 100) & cc.camp.map(ativa)]
    rec = cc[(cc.fut_lo > mu) & cc.camp.map(ativa)].copy()
    if doa.empty or rec.empty:
        return None
    rec["teto"] = [max((ex.get(c) or {}).get("max_semana", 0) * FOLGA_TETO * dias / 7, i) for c, i in zip(rec.camp, rec.inv)]
    rec["folga"] = np.minimum((rec.teto - rec.inv).clip(lower=0), rec.inv * 1.0)  # no máximo dobrar por rodada: passos grandes reiniciam o aprendizado do leilão
    rec = rec[rec.folga >= 20]
    if rec.empty:
        return None
    pool = float((doa.inv * PASSO_MOVER).sum())
    mover = min(pool, float(rec.folga.sum()))
    if mover < 30:
        return None
    esc = mover / pool
    deltas, moves = {}, []
    for r in doa.itertuples():
        deltas[r.camp] = -PASSO_MOVER * esc
    w = (rec.folga * (rec.fut_lo - mu).clip(lower=0.01)).to_numpy()
    w = w / w.sum()
    alloc = np.minimum(rec.folga.to_numpy(), w * mover)
    # sobra de teto (receptoras saturadas) volta para as demais
    for _ in range(3):
        resto = mover - alloc.sum()
        livre = rec.folga.to_numpy() - alloc
        if resto < 1 or livre.sum() < 1:
            break
        alloc = np.minimum(rec.folga.to_numpy(), alloc + resto * livre / livre.sum())
    for r, a in zip(rec.itertuples(), alloc):
        if a >= 1:
            deltas[r.camp] = a / r.inv
    for r in doa.itertuples():
        moves.append(dict(camp=r.camp, tipo="tirar", valor=-PASSO_MOVER * esc * r.inv, delta=deltas[r.camp], roas=r.roas_fut, lever=_lever(ex.get(r.camp) or {}, False)))
    for r, a in zip(rec.itertuples(), alloc):
        if a >= 1:
            moves.append(dict(camp=r.camp, tipo="pôr", valor=float(a), delta=float(a / r.inv), roas=r.roas_fut, lever=_lever(ex.get(r.camp) or {}, True)))
    base = _base_sim(cc)
    sim = M.simular(base, deltas, el, margem, incr)
    pess = M.simular(base, deltas, el, margem, incr, eficiencia_nova=0.5)
    return dict(moves=moves, deltas=deltas, valor=float(sum(m["valor"] for m in moves if m["tipo"] == "pôr")), efeito=sim, efeito_pess=pess,
                inv_dia=float(sum(m["valor"] for m in moves if m["tipo"] == "pôr")) / dias)


def _base_sim(cc: pd.DataFrame) -> list[dict]:
    """Base da simulação: receita ESPERADA (investimento × ROAS esperado encolhido), não a observada: quem foi escolhido por estar no topo tende a voltar para a média."""
    return [dict(camp=r.camp, inv=r.inv, rec=r.inv * r.roas_fut, roas_lo=r.fut_lo, roas_mid=r.roas_fut, roas_hi=r.fut_hi) for r in cc.itertuples()]


def _candidatos(ctx: Ctx, g: pd.DataFrame, mu_cpc: dict[str, float], cpc_conta: float, be_de, n: int = 40) -> list[dict]:
    """Anúncios ativos, com venda e visita, que não gastaram nada em Ads no período: quanto um clique pago deveria render neles.

    Proxy: conversão orgânica (vendas ÷ visitas) no lugar da conversão do clique pago, com prior da faixa de preço do anúncio. Estimado, não medido."""
    from . import tab_produtos

    P = tab_produtos.dados(ctx)
    if P is None:
        return []
    gasto = set(g[g.inv > 0].idn)
    out = []
    for r in P["anuncios"]:
        if r["id"] in gasto or str(r["status"]).lower().startswith("inativ") or r["vis"] < 50 or r["vendas"] < 3 or not r["ticket"]:
            continue
        ref = r["ref"] or P["ref"] or 0.01
        k = 40.0
        s_ = min(r["vendas"], r["vis"])
        a, b = ref * k + s_, (1 - ref) * k + (r["vis"] - s_)
        marca = r["marca"]
        cpc = mu_cpc.get(marca, cpc_conta)
        f = r["ticket"] / cpc
        lam = a / (a + b)
        q = [float(st.beta.ppf(x, a, b)) * f for x in M.Q]
        be = be_de(marca)
        n_teste = math.ceil(5 / lam)
        out.append(dict(id=r["id"], titulo=r["titulo"], marca=marca, vis=r["vis"], vendas=r["vendas"], rec=r["rec"], conv=r["conv"], ticket=r["ticket"],
                        cpc_ref=cpc, roas_p10=q[0], roas_p50=q[1], roas_p90=q[2], roas_esp=lam * f, be=be, margem_min=div(1, lam * f) if lam * f else None,
                        cli_teste=n_teste, custo_teste=n_teste * cpc, rec_teste=n_teste * lam * r["ticket"]))
    out.sort(key=lambda x: -x["roas_p10"])
    return out[:n]


def _tokens(t: str) -> frozenset:
    from .parsers import key

    return frozenset(w for w in key(t).replace("-", " ").split() if len(w) >= 3)


def _familia(a: str, b: str) -> bool:
    """Dois títulos do mesmo produto (Jaccard das palavras ≥ 0,5): o clique foi num anúncio e a venda caiu no irmão dele."""
    x, y = _tokens(a), _tokens(b)
    return bool(x and y and len(x & y) / len(x | y) >= 0.5)


def _assistidas(ctx: Ctx, g: pd.DataFrame) -> dict | None:
    d = ctx.ds("vendas_pub")
    if d is None:
        return None
    s = d.df.copy()
    s["familia"] = [(not dr) and _familia(a, b) for dr, a, b in zip(s.direta, s.t_pat, s.t_ven)]
    jan = (s.de.min(), s.ate.max())
    tot_v, tot_r = float(s.vendas.sum()), float(s.rec.sum())
    dr, as_ = s[s.direta], s[~s.direta]
    por_camp = []
    for c, x in s.groupby("camp"):
        xa = x[~x.direta]
        por_camp.append(dict(camp=c, vendas=float(x.vendas.sum()), rec=float(x.rec.sum()), rec_dir=float(x[x.direta].rec.sum()), rec_ass=float(xa.rec.sum()), share_ass=div(xa.rec.sum(), x.rec.sum())))
    por_camp.sort(key=lambda r: -r["rec"])
    pontes = (as_.groupby(["idn_pat", "t_pat", "camp"]).agg(vendas=("vendas", "sum"), rec=("rec", "sum"), destinos=("idn_ven", "nunique")).reset_index().sort_values("rec", ascending=False).head(20))
    dest = (as_.groupby(["idn_ven", "t_ven"]).agg(vendas=("vendas", "sum"), rec=("rec", "sum"), fontes=("idn_pat", "nunique")).reset_index().sort_values("rec", ascending=False).head(20))
    # anúncios patrocinados cuja receita direta é pequena perto da assistida: cortar pelo ROAS direto perde a venda que eles puxam
    por_pat = s.groupby(["idn_pat", "t_pat"]).apply(lambda x: pd.Series(dict(rec=x.rec.sum(), rec_ass=x[~x.direta].rec.sum(), vendas=x.vendas.sum())), include_groups=False).reset_index()
    carregam = por_pat[(por_pat.rec_ass > 0) & (por_pat.rec_ass >= por_pat.rec * 0.6)].sort_values("rec_ass", ascending=False).head(15)
    fam = s[s.familia]
    return dict(de=jan[0], ate=jan[1], dias=M.dias_janela(jan), vendas=tot_v, rec=tot_r, vendas_dir=float(dr.vendas.sum()), rec_dir=float(dr.rec.sum()),
                rec_familia=float(fam.rec.sum()), vendas_familia=float(fam.vendas.sum()), share_familia=div(fam.rec.sum(), as_.rec.sum()),
                pares_familia=[dict(pat=r.t_pat, ven=r.t_ven, vendas=float(r.vendas), rec=float(r.rec)) for r in fam.sort_values("rec", ascending=False).head(10).itertuples()],
                vendas_ass=float(as_.vendas.sum()), rec_ass=float(as_.rec.sum()), share_ass=div(as_.rec.sum(), tot_r), por_camp=por_camp,
                pontes=[dict(id=r.idn_pat, titulo=r.t_pat, camp=r.camp, vendas=float(r.vendas), rec=float(r.rec), destinos=int(r.destinos)) for r in pontes.itertuples()],
                destinos=[dict(id=r.idn_ven, titulo=r.t_ven, vendas=float(r.vendas), rec=float(r.rec), fontes=int(r.fontes)) for r in dest.itertuples()],
                carregam=[dict(id=r.idn_pat, titulo=r.t_pat, rec=float(r.rec), rec_ass=float(r.rec_ass), vendas=float(r.vendas)) for r in carregam.itertuples()])


_COMPARTILHADO: "OrderedDict[tuple, tuple]" = OrderedDict()   # resultado do modelo por versão dos dados: Início, cockpit e aba usam o mesmo


def _chave(ctx: Ctx) -> tuple:
    s = ctx.store
    try:
        saved = json.dumps(ctx.saved, sort_keys=True, default=str)
    except Exception:  # premissas fora do padrão: sem cache em vez de risco de resposta velha
        return ("sem-cache", id(ctx))
    return (id(s), s.version, s.premissas.version, s.ajustes.version, s.vinculos.version, hoje().isoformat(), ctx.de, ctx.ate, ctx.semana, saved)


def dados(ctx: Ctx) -> dict | None:
    """O modelo custa segundos (dezenas no navegador): calcula uma vez por versão dos dados e premissas, e o painel, a Início e a aba leem o mesmo resultado.
    Quem chama só lê o resultado; nenhuma tela o altera."""
    if "_inv_dados" in ctx.__dict__:
        return ctx.__dict__["_inv_dados"]
    k = _chave(ctx)
    if k in _COMPARTILHADO:
        _COMPARTILHADO.move_to_end(k)
        d, g = _COMPARTILHADO[k]
    else:
        d = _dados(ctx)
        g = ctx.__dict__.get("_inv_g")
        if k[0] != "sem-cache":
            _COMPARTILHADO[k] = (d, g)
            while len(_COMPARTILHADO) > 4:
                _COMPARTILHADO.popitem(last=False)
    ctx.__dict__["_inv_dados"] = d
    if g is not None:
        ctx.__dict__["_inv_g"] = g
    return d


def _dados(ctx: Ctx) -> dict | None:
    d = ctx.ds("ads_anuncio")
    if d is None:
        return None
    sel, ant_j, opcoes = _janela(d.df, ctx.semana)
    win = M.recorte(d.df, sel)
    dias = M.dias_janela(sel)
    incr = ctx.incr
    P = ctx.P

    def be_de(marca: str):
        m = P.margem_marca(marca)
        return 1 / (m * incr) if m else None

    be_conta = (1 / (ctx.margem * incr)) if ctx.margem else None
    g, info = M.por_anuncio(win, be_de, core.brand_of, _precos(ctx))

    # ---- conta
    tot = M.metricas(win.inv.sum(), win.rec.sum(), win.cli.sum(), win.imp.sum(), win.vendas.sum(), win.rec_i.sum())
    tot.update(vd=float(win.vd.sum()), vi=float(win.vi.sum()), rec_d=float(win.rec_d.sum()), rec_i=float(win.rec_i.sum()),
               n_gasto=int((g.inv > 0).sum()), n_total=int(len(g)), n_venda=int((g.vendas > 0).sum()), dias=dias,
               rec_esp=float(g.rec_esp.sum()), roas_esp=div(g.rec_esp.sum(), win.inv.sum()) if win.inv.sum() else None, rec_atip=float((g.rec - g.rec_limpa).sum()))
    tot["roas_limpo"] = div(win.rec.sum() - tot["rec_atip"], win.inv.sum()) if win.inv.sum() else None
    cc0 = M.por_campanha(win)
    # ROAS da conta com intervalo (bootstrap das linhas campanha × anúncio com movimento)
    act = win[(win.inv > 0) | (win.rec > 0)]
    if len(act) >= 10 and tot["inv"] > 0:
        rng = np.random.default_rng(3)
        iv, rv = act.inv.to_numpy(float), act.rec.to_numpy(float)
        ix = rng.integers(0, len(act), (400, len(act)))
        r = rv[ix].sum(1) / np.maximum(iv[ix].sum(1), 1e-9)
        tot["roas_lo"], tot["roas_hi"] = float(np.quantile(r, 0.1)), float(np.quantile(r, 0.9))
    anterior = None
    if ant_j:
        wa = M.recorte(d.df, ant_j)
        anterior = M.metricas(wa.inv.sum(), wa.rec.sum(), wa.cli.sum(), wa.imp.sum(), wa.vendas.sum(), wa.rec_i.sum())
        anterior.update(de=ant_j[0], ate=ant_j[1], dias=M.dias_janela(ant_j))
    # ---- elasticidade e campanhas
    camp_df = ctx.ds("campanhas")
    el = M.elasticidade(camp_df.df) if camp_df is not None else None
    ex = _camp_extra(ctx)
    cc = M.encolher_roas(cc0)
    mu = float(cc.attrs.get("mu") or tot["roas"] or 0)
    segs_c = g.groupby(["camp", "seg"]).inv.agg(["size", "sum"]).reset_index()
    campanhas = []
    for r in cc.to_dict("records"):
        e = ex.get(r["camp"], {})
        alv = M.alavanca(r)
        sc = segs_c[segs_c.camp == r["camp"]].set_index("seg")
        n_seg = lambda k: int(sc.loc[k, "size"]) if k in sc.index else 0  # noqa: E731
        i_seg = lambda k: float(sc.loc[k, "sum"]) if k in sc.index else 0.0  # noqa: E731
        be_c = be_de(core.brand_of(r["camp"]))
        campanhas.append(dict(
            camp=r["camp"], grupo=_grupo(r["camp"]), curva=_curva(r["camp"]), status=e.get("status"), obj=e.get("obj"), orc=e.get("orc"), uso_orc=e.get("uso_orc"),
            n_ads=r["n_ads"], n_ads_total=r["n_ads_total"], inv=r["inv"], rec=r["rec"], vendas=r["vendas"], cli=r["cli"], imp=r["imp"],
            share_inv=div(r["inv"], tot["inv"]), share_rec=div(r["rec"], tot["rec"]), roas=r["roas"], roas_dir=r["roas_dir"], ind=r["ind"],
            roas_lo=r["roas_lo"], roas_mid=r["roas_mid"], roas_hi=r["roas_hi"], roas_fut=r["roas_fut"], fut_lo=r["fut_lo"], fut_hi=r["fut_hi"],
            cvr=r["cvr"], cpc=r["cpc"], ctr=r["ctr"], ticket=r["ticket"], f_cvr=r.get("f_cvr"), f_ticket=r.get("f_ticket"), f_cpc=r.get("f_cpc"),
            alavanca=alv[1] if alv else None, alavanca_problema=alv[2] if alv else None, margem_min=div(1, r["roas_fut"] * incr) if r["roas_fut"] else None,
            be=be_c, abaixo=bool(be_c and r["fut_hi"] < be_c), n_zero=n_seg("zero"), inv_zero=i_seg("zero"), n_abaixo=n_seg("abaixo"), inv_abaixo=i_seg("abaixo"),
            n_duvida=n_seg("zero_duvida"), inv_duvida=i_seg("zero_duvida"), max_semana=e.get("max_semana"), inv_4s=e.get("inv_4s"), inv_ult=e.get("inv_ult"),
            teto=max(e.get("max_semana", 0) * FOLGA_TETO * dias / 7, r["inv"]) if e.get("max_semana") else None,
            ativa=e.get("inv_ult", 0) >= 5, sazonal=_grupo(r["camp"]) == "Sazonais e temáticas", roas_fut_inv=r["inv"] * r["roas_fut"]))
    grupos = []
    for gn in sorted({c["grupo"] for c in campanhas}, key=lambda x: -sum(c["inv"] for c in campanhas if c["grupo"] == x)):
        cs = [c for c in campanhas if c["grupo"] == gn]
        inv, rec = sum(c["inv"] for c in cs), sum(c["rec"] for c in cs)
        grupos.append(dict(grupo=gn, n=len(cs), inv=inv, rec=rec, vendas=sum(c["vendas"] for c in cs), roas=div(rec, inv) if inv else None,
                           share_inv=div(inv, tot["inv"]), share_rec=div(rec, tot["rec"])))
    # ---- por anúncio: junção com visitas
    pub = ctx.ds("publicacoes")
    vis_map: dict[str, dict] = {}
    if pub is not None:
        pp = pub.df.assign(idn=pub.df.id.map(lambda x: "".join(ch for ch in str(x) if ch.isdigit()))).groupby("idn").agg(vis=("vis", "sum"), vend=("vendas", "sum"), rec=("rec", "sum"))
        vis_map = pp.to_dict("index")
    cols = ["id", "idn", "titulo", "marca", "camp", "status", "n_camp", "imp", "cli", "inv", "rec", "rec_d", "rec_i", "vd", "vi", "vendas", "cpc", "ctr", "cvr", "ticket", "roas", "roas_dir", "ind",
            "roas_p10", "roas_p50", "roas_p90", "roas_esp", "cvr_post", "p0", "margem_min", "seg", "cli_prova", "cli_faltam", "custo_decidir", "rec_esp", "atip", "certeza_abaixo", "be"]
    ctx.__dict__["_inv_g"] = g
    A = g[g.inv > 0].sort_values("inv", ascending=False).head(MAX_ANUNCIOS)
    anuncios = []
    for r in A[cols].to_dict("records"):
        v = vis_map.get(r["idn"])
        row = {k: (_r(x) if isinstance(x, (float, np.floating)) else (bool(x) if isinstance(x, (bool, np.bool_)) else x)) for k, x in r.items()}
        row["vis"] = float(v["vis"]) if v else None
        row["rec_tot"] = float(v["rec"]) if v else None
        row["dep"] = div(r["rec_d"], v["rec"]) if v and v["rec"] else None
        anuncios.append(row)
    # CPC de referência por marca (para quem ainda não está em campanha)
    ativos = g[(g.inv > 0) & (g.cli >= CPC_MIN_CLI)]
    cpc_marca = {m: div(x.inv.sum(), x.cli.sum()) for m, x in ativos.groupby("marca") if x.cli.sum() >= 100}
    cpc_conta = div(win.inv.sum(), win.cli.sum()) or 0.2
    cand = _candidatos(ctx, g, cpc_marca, cpc_conta, be_de)
    # campanha de destino sugerida: a de maior gasto entre as ativas da marca
    for c in cand:
        cs = [x for x in campanhas if x["ativa"] and not x["sazonal"] and core.brand_of(x["camp"]) == c["marca"]]
        c["camp_sug"] = max(cs, key=lambda x: x["inv"])["camp"] if cs else None
    sug = _sugerir(cc, ex, dias, el, ctx.margem or None, incr, mu)
    cenario = [dict(camp=c["camp"], grupo=c["grupo"], inv=c["inv"], rec=c["rec"], roas_lo=c["roas_lo"], roas_mid=c["roas_mid"], roas_hi=c["roas_hi"], roas_fut=c["roas_fut"],
                    teto=c["teto"], ativa=c["ativa"], uso_orc=c["uso_orc"], lever_sobe=_lever(ex.get(c["camp"]) or {}, True), lever_desce=_lever(ex.get(c["camp"]) or {}, False))
               for c in campanhas if c["inv"] >= 20]
    O, per = origem.ref, sel
    assist = _assistidas(ctx, g)
    origens = dict(
        anuncios=O(ctx, ["ads_anuncio", "publicacoes"], "estimado", "taxa de venda por clique de cada anúncio: prior da campanha e da faixa de preço, atualizada com os cliques e vendas do próprio anúncio (beta-binomial). "
                   "ROAS = conversão × ticket ÷ custo por clique; faixa de 80% do posterior", periodo=per),
        segmentos=O(ctx, ["ads_anuncio"], "estimado", "teste binomial unilateral de cada anúncio contra a taxa de venda esperada para ele; falsas descobertas limitadas a 10% (Benjamini–Hochberg)", periodo=per),
        campanhas=O(ctx, ["ads_anuncio", "campanhas"], "estimado", "ROAS medido por campanha; ROAS esperado puxa campanhas com pouco dado para a média da conta; faixa de 80% por bootstrap dos anúncios", periodo=per),
        equilibrio=O(ctx, ["ads_anuncio", "premissas"], "calculado", "ROAS de equilíbrio = 1 ÷ (margem × incrementalidade); anúncios cujo ROAS esperado (ou o limite de 90%) fica abaixo dele", periodo=per),
        simulacao=O(ctx, ["ads_anuncio", "campanhas"], "estimado", "Δ receita = receita esperada × ((1 + Δ gasto)^b − 1), com b (elasticidade) estimado nas semanas de campanha; faixa de 80% por simulação (4.000 sorteios)"),
        candidatos=O(ctx, ["publicacoes", "ads_anuncio"], "estimado", "conversão orgânica do anúncio × ticket ÷ CPC médio da marca (o CPC real só aparece depois do teste)", periodo=per),
        assistidas=O(ctx, ["vendas_pub", "ads_anuncio"], "medido", periodo=(assist["de"], assist["ate"]) if assist else per),
        modelo=O(ctx, ["ads_anuncio"], "calculado", "vendas que a prior esperava (cliques × taxa de venda esperada) contra as vendas do relatório, por faixa de cliques", periodo=per),
    )
    return dict(
        origens=origens,
        janela=dict(de=sel[0], ate=sel[1], dias=dias, ant=dict(de=ant_j[0], ate=ant_j[1]) if ant_j else None, opcoes=opcoes),
        conta=dict(tot, anterior=anterior, painel=_painel(ctx, sel, tot["inv"], tot["rec"])),
        margem=dict(valor=ctx.margem or None, fonte=P.margem_fonte, be=be_conta, incr=incr, nota=P.margem_nota, marcas=len(P.marcas)),
        segmentos=_seg_resumo(g), equilibrio=M.tabela_equilibrio(g, incr=incr), pareto=_pareto(g), poucas_vendas=_lumpy(g),
        campanhas=campanhas, grupos=grupos, anuncios=anuncios, elasticidade=el, cenario=cenario, mu_roas=mu, sugestao=sug,
        candidatos=cand, assistidas=assist, modelo=dict(prior_cvr=info["prior_conta"][0], kappa=info["prior_conta"][1], teto_ticket=info["teto_ticket"], n_testes=info["n_testes"],
                                                                      zero_obs=int(((g.cli > 0) & (g.vendas == 0)).sum()), zero_esp=_zero_esperado(g, info), calibracao=_calibracao(g)),
    )


def _zero_esperado(g: pd.DataFrame, info: dict) -> float:
    """Quantos anúncios com clique o modelo esperaria ver sem nenhuma venda (beta-binomial): confere se o modelo descreve bem os dados."""
    from scipy import special as sp

    a = g[g.cli > 0]
    if a.empty:
        return 0.0
    A0, B0 = a.p0.to_numpy() * a.kappa.to_numpy(), (1 - a.p0.to_numpy()) * a.kappa.to_numpy()
    return float(np.exp(sp.betaln(A0, B0 + a.cli.to_numpy()) - sp.betaln(A0, B0)).sum())


def _calibracao(g: pd.DataFrame) -> dict:
    """Confere o modelo contra o próprio relatório: vendas e receita que a prior esperava versus o que houve, em faixas de cliques."""
    a = g[g.cli > 0].copy()
    a["esp_v"] = a.cli * a.p0
    a["esp_r"] = a.cli * a.p0 * a.ticket_post
    a["fx"] = pd.cut(a.cli, [0, 5, 20, 50, 100, 300, 1e9], labels=["1 a 5", "6 a 20", "21 a 50", "51 a 100", "101 a 300", "mais de 300"])
    out = []
    for k, x in a.groupby("fx", observed=True):
        out.append(dict(faixa=str(k), n=int(len(x)), cli=float(x.cli.sum()), vendas=float(x.vendas.sum()), esp_vendas=float(x.esp_v.sum()), rec=float(x.rec.sum()), esp_rec=float(x.esp_r.sum())))
    return dict(faixas=out, vendas=float(a.vendas.sum()), esp_vendas=float(a.esp_v.sum()), rec=float(a.rec.sum()), esp_rec=float(a.esp_r.sum()))


def simular_cenario(ctx: Ctx, deltas: dict[str, float]) -> dict:
    """Operação do front: soma as mudanças de gasto por campanha e devolve receita, investimento e lucro com intervalo."""
    x = dados(ctx)
    if x is None or x["elasticidade"] is None:
        return dict(ok=False, motivo="Sem relatório de anúncios patrocinados ou sem histórico semanal de campanhas para estimar a resposta do gasto.")
    base = [c for c in x["campanhas"]]
    d = {k: max(-0.9, min(2.0, float(v))) for k, v in deltas.items() if v}
    b_sim = [dict(camp=c["camp"], inv=c["inv"], rec=c["roas_fut_inv"], roas_lo=c["fut_lo"], roas_mid=c["roas_fut"], roas_hi=c["fut_hi"]) for c in base]
    sim = M.simular(b_sim, d, x["elasticidade"], ctx.margem or None, ctx.incr)
    pess = M.simular(b_sim, d, x["elasticidade"], ctx.margem or None, ctx.incr, eficiencia_nova=0.5)
    dias = x["janela"]["dias"]
    fora = [dict(camp=c["camp"], gasto=c["inv"] * (1 + d[c["camp"]]), teto=c["teto"]) for c in base
            if c["camp"] in d and d[c["camp"]] > 0 and c["teto"] and c["inv"] * (1 + d[c["camp"]]) > c["teto"] + 1]
    inv0 = sum(c["inv"] for c in base)
    return dict(ok=True, **sim, pess=pess, inv0=inv0, inv1=inv0 + sim["d_inv"], inv_dia0=inv0 / dias, inv_dia1=(inv0 + sim["d_inv"]) / dias, rec0=sum(c["roas_fut_inv"] for c in base),
                fora_da_faixa=fora, dias=dias)


def build(ctx: Ctx) -> Any:
    x = dados(ctx)
    if x is None:
        return dict(sections=[B.section("sem", "Sem relatório de anúncios patrocinados", None, [B.text(
            "Envie o relatório “Anúncios patrocinados” do Mercado Ads (Publicidade › Relatórios). Ele traz investimento e retorno de cada anúncio, "
            "com vendas diretas e indiretas. É a fonte desta aba.", "warn")])], extra={})
    c, j = x["conta"], x["janela"]
    notas = [
        f"Período do relatório: {core.fmt_date(j['de'])} a {core.fmt_date(j['ate'])} ({j['dias']} dias). Cada anúncio recebe um retorno esperado com intervalo: "
        "a taxa de venda por clique é estimada com a taxa da própria campanha como ponto de partida (anúncio com poucos cliques herda a campanha; com muitos, vale o que aconteceu com ele).",
        "ROAS = conversão × ticket ÷ custo por clique. A aba mostra qual dos três separa cada campanha da média da conta.",
        "Sem margem informada, a aba mostra a margem mínima que cada campanha e anúncio precisa ter para pagar o próprio Ads, e uma tabela de “e se a minha margem for X”.",
    ]
    if c["painel"] and c["painel"]["gap_inv"] is not None:
        notas.append(f"Conferência com o painel: investimento {B.pc(c['painel']['gap_inv'], 1, True)} e receita {B.pc(c['painel']['gap_rec'], 1, True) if c['painel']['gap_rec'] is not None else '—'} contra o painel do Mercado Ads.")
    per = (j["de"], j["ate"])
    O = origem.ref
    seg = {s["seg"]: s for s in x["segmentos"]}
    z, zd = seg["zero"], seg["zero_duvida"]
    pv, ass = x["poucas_vendas"], x["assistidas"]
    k = [kpi("Investimento em Ads", c["inv"], "brl", f"{B.n(c['n_gasto'])} anúncios gastaram, de {B.n(c['n_total'])} no relatório", origem=O(ctx, ["ads_anuncio"], "medido", periodo=per)),
         kpi("Receita atribuída a Ads", c["rec"], "brl", f"{B.n(c['vendas'])} vendas" + (f" · {B.brl(c['rec_atip'])} vêm de pedidos atípicos" if c["rec_atip"] > 0 else ""), origem=O(ctx, ["ads_anuncio"], "medido", periodo=per)),
         kpi("ROAS medido", c["roas"], "x", f"sem pedidos atípicos: {B.xx(c['roas_limpo'])}", intervalo=(c["roas_lo"], c["roas_hi"]) if c.get("roas_lo") else None,
             origem=O(ctx, ["ads_anuncio"], "calculado", "receita ÷ investimento; faixa de 80% por bootstrap sobre os anúncios", periodo=per)),
         kpi("ROAS esperado", c["roas_esp"], "x", f"cada anúncio volta para a média da sua campanha e faixa de preço: quem vendeu por sorte desce, quem não vendeu por azar sobe. No total fica {B.pc(abs(c['roas_esp'] / c['roas'] - 1), 0)} "
                                                 f"{'acima' if c['roas_esp'] >= c['roas'] else 'abaixo'} do medido" if c["roas"] else None, origem=x["origens"]["anuncios"]),
         kpi("Gasto sem venda comprovada", z["inv"], "brl", f"{z['n']} anúncios onde a chance de ser acaso é menor que 5%; mais {B.brl(zd['inv'])} em {B.n(zd['n'])} sem cliques para concluir",
             tone="alto" if z["inv"] > 0 else "ok", origem=x["origens"]["segmentos"]),
         kpi("Receita de poucas vendas", pv["share_rec"], "pct", f"{B.pc(pv['share_rec'], 0)} da receita vem de anúncios com até 3 vendas: o ROAS depende de poucos pedidos", tone="warn" if (pv["share_rec"] or 0) > 0.4 else None,
             origem=O(ctx, ["ads_anuncio"], "calculado", "receita dos anúncios com até 3 vendas ÷ receita total", periodo=per))]
    if ass:
        k.append(kpi("Receita por venda assistida", ass["share_ass"], "pct", f"{B.pc(ass['share_ass'], 0)} da receita de Ads é venda de outro anúncio que não o clicado", origem=x["origens"]["assistidas"]))
    if x["sugestao"]:
        e = x["sugestao"]["efeito"]["d_rec"]
        k.append(kpi("Realocação possível", e["p50"], "brl", f"mover {B.brl(x['sugestao']['valor'])} sem gastar mais", intervalo=(e["p10"], e["p90"]), tone="ok", origem=x["origens"]["simulacao"]))
    return dict(sections=[B.section("resumo", "Resumo do período", f"{core.fmt_date(j['de'])} a {core.fmt_date(j['ate'])}", [B.kpis(k)]),
                          B.section("notas", "Como ler", None, [B.text(" ".join(notas), "info")])], extra=dict(inv_dados=x))


_LOOKUP: dict = {}


def anuncio_ads(ctx: Ctx, idn: str) -> dict | None:
    """Desempenho de Ads de um anúncio na janela mais recente do relatório por anúncio (para a calculadora de preço).
    Guardado por versão dos dados: a primeira consulta calcula o modelo, as seguintes só leem."""
    ver = (id(ctx.store), ctx.store.version, ctx.store.premissas.version, ctx.store.vinculos.version)
    if _LOOKUP.get("ver") != ver:
        _LOOKUP.clear()
        X = dados(ctx)
        g = ctx.__dict__.get("_inv_g")
        rows = {}
        if X is not None and g is not None:
            cols = ["id", "camp", "inv", "cli", "vendas", "rec", "cvr", "cpc", "roas", "roas_esp", "roas_p10", "roas_p90", "margem_min", "seg", "n_camp", "atip"]
            rows = {r["idn"]: r for r in g[g.inv > 0].assign(idn=lambda x: x.idn)[["idn"] + cols].to_dict("records")}
        _LOOKUP.update(ver=ver, rows=rows, janela=X["janela"] if X else None)
    r = _LOOKUP["rows"].get(idn)
    if r is None:
        return None
    j = _LOOKUP["janela"]
    out = {k: (_r(v) if isinstance(v, (float, np.floating)) else (bool(v) if isinstance(v, (bool, np.bool_)) else v)) for k, v in r.items() if k != "idn"}
    out.update(de=j["de"], ate=j["ate"])
    return out
