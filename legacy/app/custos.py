"""Custo por código do produto, equilíbrio de Ads e controle do investimento, a partir da tabela de preço do fornecedor.

A tabela dá, para cada código (EAN), o preço de varejo pretendido S. Sobre S, percentuais fixos pagam impostos, operação, reserva de
marketplaces, contribuição, frete e embalagem; o que sobra é o líquido que paga o produto. Nos marketplaces o anúncio custa S + um valor fixo
(R$ 12,00), que é o repasse do canal. A margem real nunca entra: o que a conta responde é quanto cada venda pode gastar com Ads sem o canal
ficar no prejuízo.

    T            = S + acréscimo                                preço final do anúncio
    comissão     = c(tipo) × T
    reserva      = prov × (mkt% + frete%) × S                   volta ao equilíbrio quando a tabela já provisiona o Mercado Livre
    equilíbrio   = acréscimo + reserva − comissão − custo do ML − outros          R$ por venda que Ads pode custar
    ACOS eq.     = equilíbrio ÷ T        ROAS eq. = T ÷ equilíbrio        CPC eq. = equilíbrio × conversão
    objetivo     = equilíbrio × parcela (premissa; folga contra erro de estimativa)

Nada aqui usa valor inventado sem dizer: padrões do Mercado Livre saem como "padrão" e deixam o resultado marcado como provisório.
"""
from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
import pandas as pd

from . import blocks as B
from . import casamento, origem
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import idn, key

ROTULOS = {"imp": "Impostos", "op": "Operação", "mkt": "Marketplaces (reserva para o ML)", "contrib": "Contribuição (margem antes da operação)",
           "fre": "Frete (reserva para o ML)", "emb": "Embalagem"}
ORDEM = ("imp", "op", "mkt", "contrib", "fre", "emb")
MIN_VENDAS_REF = 30        # abaixo disso o custo de Ads por venda medido é ruído
SIT_ORDEM = ["Dentro do objetivo", "Entre objetivo e equilíbrio", "Acima do equilíbrio", "Sem equilíbrio", "Sem venda, cliques ≥ mínimo", "Sem venda, poucos cliques",
             "Fora da faixa da tabela"]
NOTA_MIN_SUG = 0.60        # nota mínima de semelhança de título para sugerir um item da tabela


def idn_ml(v: Any) -> str:
    return idn(v)


def _cod(v: Any) -> str:
    """Código sem pontuação, em minúsculas: '55_1621' → '551621'."""
    return re.sub(r"[^0-9a-z]", "", key(v)) if v not in (None, "") else ""


def _f(x: Any) -> float | None:
    if x is None or x == "":
        return None
    try:
        v = float(str(x).replace(",", "."))
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def _memo(ctx: Ctx, k: str, fn):
    c = ctx.__dict__.setdefault("_custos_memo", {})
    if k not in c:
        c[k] = fn()
    return c[k]


# ------------------------------------------------------------------ a tabela
def tabela(ctx: Ctx) -> dict | None:
    """Itens da tabela, com preço final, líquido e os índices de código usados para ligar anúncios."""
    def make():
        d = ctx.ds("tabela_preco")
        if d is None:
            return None
        df = d.df.copy().reset_index(drop=True)
        A, pcts = float(d.meta.get("acrescimo", 12.0)), dict(d.meta["pcts"])
        df["T"] = df.S + A
        df["liq"] = df.S * (1 - sum(pcts.values()))
        busca, auto, dup = {}, {}, set()
        for i, r in enumerate(df.itertuples(index=False)):
            for campo, val, curto in (("EAN OPECO", r.ean, False), ("EAN MARCA", r.ean_marca, False), ("SKU OPECO", r.sku_opeco, False), ("SKU MARCA", r.sku_marca, True)):
                c = _cod(val)
                if not c:
                    continue
                busca.setdefault(c, []).append((i, campo))
                if curto and len(c) < 5:
                    continue  # SKU curto ('1621') coincide com SKU de outro produto: só vale se o analista digitar
                if c in auto and auto[c][0] != i:
                    dup.add(c)
                auto.setdefault(c, (i, campo))
        for c in dup:
            auto.pop(c, None)
        ean2i = {_cod(e): i for i, e in enumerate(df.ean) if e}
        return dict(df=df, A=A, pcts=pcts, soma=sum(pcts.values()), fmin=float(df["T"].min()), fmax=float(df["T"].max()), busca=busca, auto=auto, ean2i=ean2i,
                    acresc_fonte=d.meta.get("acrescimo_fonte", "tabela"))
    return _memo(ctx, "tabela", make)


def item_por_ean(ctx: Ctx, ean: str) -> dict | None:
    t = tabela(ctx)
    if t is None:
        return None
    i = t["ean2i"].get(_cod(ean))
    return None if i is None else _item(t, i)


def _item(t: dict, i: int) -> dict:
    r = t["df"].iloc[i]
    return dict(i=int(i), ean=r.ean, sku_opeco=r.sku_opeco, sku_marca=r.sku_marca, ean_marca=r.ean_marca, variacao=r.variacao, ncm=r.ncm, desc=r.desc,
                S=float(r.S), T=float(r["T"]), liquido=float(r.liq), liquido_planilha=(None if pd.isna(r.liquido) else float(r.liquido)))


# ------------------------------------------------------------------ premissas do cálculo
def modelo(ctx: Ctx) -> dict:
    """Parâmetros do equilíbrio, cada um com a fonte (tabela, informado, padrão, medido)."""
    def make():
        P = ctx.P
        v, fo = P.values, P.fonte
        t = tabela(ctx)
        tipo = v["tp_tipo_padrao"]
        com = dict(classico=v["tp_comissao_classico_pct"] / 100, premium=v["tp_comissao_premium_pct"] / 100)
        m = dict(
            tabela=t is not None, pcts=dict(t["pcts"]) if t else None, A=t["A"] if t else None, tipo=tipo, com=com, ml=float(v["tp_custo_ml_unit"]),
            outros=float(v["tp_outros_unit"]), prov=1.0 if v["tp_provisao"] == "sim" else 0.0, parcela=v["tp_parcela_pct"] / 100, conv_min=v["tp_conv_min_pct"] / 100,
            div=v["tp_faixa_div_pct"] / 100,
            fontes=dict(acrescimo=(t["acresc_fonte"] if t else None), pcts=("tabela" if t else None), tipo=fo["tp_tipo_padrao"], comissao_classico=fo["tp_comissao_classico_pct"],
                        comissao_premium=fo["tp_comissao_premium_pct"], ml=fo["tp_custo_ml_unit"], outros=fo["tp_outros_unit"], prov=fo["tp_provisao"], parcela=fo["tp_parcela_pct"],
                        conv_min=fo["tp_conv_min_pct"]),
        )
        com_fonte = fo["tp_comissao_premium_pct" if tipo == "premium" else "tp_comissao_classico_pct"]
        prov = [n for n, f in (("tipo de anúncio", fo["tp_tipo_padrao"]), (f"comissão {'Premium' if tipo == 'premium' else 'Clássico'}", com_fonte),
                               ("frete e custo fixo do ML", fo["tp_custo_ml_unit"]), ("provisão da tabela para o ML", fo["tp_provisao"])) if f != "informado"]
        m["provisorio"] = prov
        if t is not None:
            ref = ads_ref(ctx, t["fmin"], t["fmax"])
            m["ads_ref"] = ref
            inf = _f(P.values.get("tp_ads_venda_unit"))
            if inf is not None and fo["tp_ads_venda_unit"] == "informado":
                m["ads_venda"], m["ads_venda_fonte"] = inf, "informado"
            elif ref and ref.get("ok"):
                m["ads_venda"], m["ads_venda_fonte"] = ref["cps"], "medido"
            else:
                m["ads_venda"], m["ads_venda_fonte"] = None, None
            m["cpc_ref"] = ref["cpc"] if ref and ref.get("ok") else None
            m["conv_ref"] = ref["conv"] if ref and ref.get("ok") else None
        else:
            m.update(ads_ref=None, ads_venda=None, ads_venda_fonte=None, cpc_ref=None, conv_ref=None)
        m["cliques_min"] = cliques_teste(m["conv_min"])
        return m
    return _memo(ctx, "modelo", make)


def cliques_teste(conv: float, conf: float = 0.95) -> int | None:
    """Cliques para ter 95% de chance de ver ao menos uma venda se a conversão fosse `conv`."""
    if not conv or conv <= 0 or conv >= 1:
        return None
    return int(math.ceil(math.log(1 - conf) / math.log(1 - conv)))


def ads_ref(ctx: Ctx, fmin: float, fmax: float) -> dict | None:
    """Custo de Ads por venda medido nas campanhas cujo ticket cai na faixa de preços finais da tabela.

    Escolher por campanha (e não por anúncio) evita o viés de só olhar anúncios que venderam. A faixa de 80% sai de um bootstrap por anúncio, com semente fixa."""
    cache = ctx.store.__dict__.setdefault("_cache_custos", {})
    d = ctx.ds("ads_anuncio")
    if d is None:
        return None
    k = (ctx.store.version, round(fmin, 4), round(fmax, 4))
    if k in cache:
        return cache[k]
    df = d.df
    c = df.groupby("camp").agg(inv=("inv", "sum"), v=("vendas", "sum"), rec=("rec", "sum"))
    c = c[c.v > 0]
    c["ticket"] = c.rec / c.v
    sel = c[(c.ticket >= fmin) & (c.ticket <= fmax)]
    out: dict | None = None
    if not sel.empty:
        sub = df[df.camp.isin(sel.index)]
        inv, v, cli = float(sub.inv.sum()), float(sub.vendas.sum()), float(sub.cli.sum())
        out = dict(ok=v >= MIN_VENDAS_REF and inv > 0, campanhas=sorted(sel.index), inv=inv, vendas=v, cliques=cli, cps=inv / v if v else None,
                   cpc=inv / cli if cli else None, conv=v / cli if cli else None, lo=None, hi=None, n=0)
        if out["ok"]:
            g = sub.groupby("idn").agg(inv=("inv", "sum"), v=("vendas", "sum"))
            I, V = g.inv.to_numpy(), g.v.to_numpy()
            rng = np.random.default_rng(20261201)
            idx = rng.integers(0, len(g), size=(2000, len(g)))
            si, sv = I[idx].sum(1), V[idx].sum(1)
            ok = sv > 0
            r = si[ok] / sv[ok]
            out.update(lo=float(np.percentile(r, 10)), hi=float(np.percentile(r, 90)), n=len(g))
    cache[k] = out
    return out


# ------------------------------------------------------------------ a conta (uma função só, usada por tudo)
def eq_de_T(T, A: float, pcts: dict, prov: float, c: float, ml: float, outros: float):
    """Equilíbrio de Ads em R$ por venda para o preço final T (número ou vetor numpy)."""
    pv = prov * (pcts["mkt"] + pcts["fre"])
    return A * (1 - pv) + (pv - c) * T - ml - outros


def situacao(eq: float | None, teto: float | None, ads: float | None) -> tuple[str, str]:
    if eq is None or eq <= 0:
        return "Sem equilíbrio", "alto"
    if ads is None:
        return "Falta o custo de Ads por venda", "warn"
    if ads > eq:
        return "Acima do equilíbrio", "alto"
    if ads > (teto or 0):
        return "Entre objetivo e equilíbrio", "warn"
    return "Dentro do objetivo", "ok"


def preco_zero(A: float, pcts: dict, prov: float, c: float, ml: float, outros: float) -> dict:
    """Preço final em que o equilíbrio zera e o que isso significa para a faixa de preços."""
    pv = prov * (pcts["mkt"] + pcts["fre"])
    a0, a1 = A * (1 - pv) - ml - outros, pv - c
    if abs(a1) < 1e-12:
        return dict(valor=None, texto=f"O equilíbrio não muda com o preço: R$ {a0:.2f}".replace(".", ","))
    z = -a0 / a1
    brl = f"R$ {z:.2f}".replace(".", ",")
    if a1 < 0:
        return dict(valor=z, texto=(f"O equilíbrio zera em {brl}: acima desse preço a comissão consome o repasse." if z > 0 else "O equilíbrio é negativo em qualquer preço."))
    if z <= 0:
        return dict(valor=z, texto="A reserva da tabela cresce mais que a comissão: o equilíbrio é positivo em qualquer preço, mas pequeno nos preços baixos.")
    return dict(valor=z, texto=f"O equilíbrio só fica positivo a partir de {brl}.")


def calcular(p: dict, mod: dict, item: dict | None = None) -> dict:
    """Conta completa de um item: custos em R$, líquido, equilíbrio e Ads. `p` traz os campos digitados; o que falta vem de `mod`."""
    avisos: list[str] = []
    fontes: dict[str, str] = {}
    A = _f(p.get("acrescimo"))
    fontes["acrescimo"] = "digitado" if A is not None else (mod["fontes"].get("acrescimo") or "")
    if A is None:
        A = mod.get("A")
    pc_in = p.get("pcts") or {}
    pcts, ap = {}, False
    for k in ORDEM:
        v = _f(pc_in.get(k))
        if v is not None:
            pcts[k], ap = v / 100, True
        elif mod.get("pcts") and k in mod["pcts"]:
            pcts[k] = mod["pcts"][k]
    fontes["pcts"] = "digitado" if ap else (mod["fontes"].get("pcts") or "")
    faltam = []
    if A is None:
        faltam.append("o acréscimo do canal (R$ 12 na tabela)")
    if len(pcts) < len(ORDEM):
        faltam.append("os percentuais da tabela (impostos, operação, marketplaces, contribuição, frete, embalagem)")
    S_in, Tin = _f(p.get("S")), _f(p.get("T"))
    S = S_in if S_in is not None else (item["S"] if item else None)
    if S is None and Tin is None:
        faltam.append("o preço de varejo (S) ou o preço final (T)")
    if faltam:
        return dict(ok=False, avisos=["Falta informar " + "; ".join(faltam) + "."])
    if S is None:
        S = Tin - A
    T = S + A
    fontes["S"] = "digitado" if (S_in is not None or (item is None)) else "tabela"
    if S <= 0:
        return dict(ok=False, avisos=["O preço de varejo (S) precisa ser maior que zero."])
    tipo = p.get("tipo") if p.get("tipo") in ("classico", "premium") else mod["tipo"]
    fontes["tipo"] = "digitado" if p.get("tipo") in ("classico", "premium") else mod["fontes"]["tipo"]
    cin = _f(p.get("comissao_pct"))
    c = cin / 100 if cin is not None else mod["com"][tipo]
    fontes["comissao"] = "digitado" if cin is not None else mod["fontes"]["comissao_premium" if tipo == "premium" else "comissao_classico"]
    ml_in, out_in = _f(p.get("custo_ml")), _f(p.get("outros"))
    ml, outros = (ml_in if ml_in is not None else mod["ml"]), (out_in if out_in is not None else mod["outros"])
    fontes["ml"] = "digitado" if ml_in is not None else mod["fontes"]["ml"]
    fontes["outros"] = "digitado" if out_in is not None else mod["fontes"]["outros"]
    pr_in = p.get("prov")
    prov = (1.0 if str(pr_in).lower() in ("1", "sim", "true") else 0.0) if pr_in not in (None, "") else mod["prov"]
    fontes["prov"] = "digitado" if pr_in not in (None, "") else mod["fontes"]["prov"]
    par_in = _f(p.get("parcela_pct"))
    parcela = par_in / 100 if par_in is not None else mod["parcela"]
    fontes["parcela"] = "digitado" if par_in is not None else mod["fontes"]["parcela"]
    cv_in = _f(p.get("conv_min_pct"))
    conv_min = cv_in / 100 if cv_in is not None else mod["conv_min"]
    ads_in = _f(p.get("ads_venda"))
    ac = (item or {}).get("ads_codigo")          # o que o Ads gastou e vendeu em anúncios ligados a este código
    if ads_in is not None:
        ads, fontes["ads"] = ads_in, "digitado"
    elif ac and ac.get("cps") is not None:
        ads, fontes["ads"] = ac["cps"], "código"
    else:
        ads, fontes["ads"] = mod.get("ads_venda"), (mod.get("ads_venda_fonte") or "")
    soma = sum(pcts.values())
    linhas = [dict(k=k, rotulo=ROTULOS[k], pct=pcts[k], valor=S * pcts[k]) for k in ORDEM]
    liquido = S * (1 - soma)
    pv = prov * (pcts["mkt"] + pcts["fre"])
    reserva, com_rs = pv * S, c * T
    eq = A + reserva - com_rs - ml - outros
    base = max(0.0, eq)
    teto = base * parcela
    cpc_min = base * conv_min
    conv_ref = mod.get("conv_ref")
    sit, tom = situacao(eq, teto, ads)
    if ads_in is None and ac and ac.get("n") and ac.get("cps") is None:   # anúncio ligado que gastou e não vendeu: a referência de outros anúncios não vale para ele
        ads, fontes["ads"] = None, "código"
        sit, tom = ac["sit"], ("alto" if "≥" in ac["sit"] else "warn")
    if eq <= 0:
        avisos.append("O repasse do canal não cobre a comissão e o custo do ML: qualquer venda com Ads dá prejuízo. Revise preço, tipo de anúncio ou custo do ML.")
    if liquido <= 0:
        avisos.append("Os percentuais somam 100% ou mais de S: não sobra líquido para pagar o produto.")
    if mod.get("provisorio") and not any(p.get(k) not in (None, "") for k in ("comissao_pct", "custo_ml", "prov", "tipo")):
        avisos.append("Equilíbrio provisório: usa valores padrão de " + ", ".join(mod["provisorio"]) + ". Informe os seus em Premissas ou nos campos desta calculadora.")
    if item is not None and item.get("liquido_planilha") is not None and abs(liquido - item["liquido_planilha"]) > 0.005:
        avisos.append(f"O líquido calculado (R$ {liquido:.2f}) difere da coluna K da tabela (R$ {item['liquido_planilha']:.2f}): confira os percentuais.".replace(".", ","))
    return dict(
        ok=True, S=S, T=T, A=A, tipo=tipo, comissao=c, ml=ml, outros=outros, prov=prov, parcela=parcela, conv_min=conv_min, fontes=fontes,
        linhas=linhas, total_pct=soma, total_rs=S * soma, liquido=liquido, liquido_pct=1 - soma,
        canal=dict(repasse=A, reserva=reserva, comissao_rs=com_rs, ml=ml, outros=outros),
        equilibrio=eq, acos_eq=eq / T, roas_eq=(T / eq if eq > 0 else None), cpc_eq_min=cpc_min, cpc_eq_ref=(base * conv_ref if conv_ref else None),
        teto=teto, acos_obj=teto / T, roas_obj=(T / teto if teto > 0 else None),
        ads=dict(valor=ads, sobra=(eq - ads if ads is not None else None), situacao=sit, tom=tom, acos=(ads / T if ads is not None else None),
                 referencia=fontes["ads"] not in ("digitado", "código")),
        preco_zero=preco_zero(A, pcts, prov, c, ml, outros), cliques_teste=cliques_teste(conv_min),
        avisos=avisos, provisorio=mod.get("provisorio", []), item=item,
        liquido_planilha=(item or {}).get("liquido_planilha"),
    )


# ------------------------------------------------------------------ busca por código
def _tokens_desc(desc: str) -> tuple[list[str], set[str]]:
    d = re.sub(r"\(\s*\d+\s*[xX]\s*\d+\s*\)|\b\d+\s*[xX]\s*\d+\b", " ", str(desc))  # embalagem: (16 x 20), 60X20
    return casamento._tok(d)


def sugerir(ctx: Ctx, titulo: str, k: int = 3) -> list[dict]:
    """Itens da tabela mais parecidos com o título de um anúncio (peso de palavras, cor e medida), para o analista confirmar."""
    t = tabela(ctx)
    if t is None or not titulo:
        return []
    cache = _memo(ctx, "sug_base", lambda: _sug_base(t))
    words, cores = casamento._tok(titulo)
    tq = casamento._qtd(titulo)
    tset = set(words)
    out = []
    for i, (iw, ic, iq, idf, first) in enumerate(cache):
        if ic and cores and not (ic & cores):
            continue
        tot = sum(idf[w] for w in iw)
        if tot <= 0:
            continue
        nota = sum(idf[w] for w in iw if w in tset) / tot
        if nota < 0.3:
            continue
        if any(not (iq[u] & tq[u]) for u in iq.keys() & tq.keys()):
            nota *= 0.4
        if first and first not in tset:
            nota *= 0.6
        out.append((nota, i))
    out.sort(reverse=True)
    r = []
    for nota, i in out[:k]:
        if nota >= NOTA_MIN_SUG:
            it = _item(t, i)
            r.append(dict(ean=it["ean"], desc=it["desc"], T=it["T"], nota=round(nota, 3)))
    return r


def _sug_base(t: dict) -> list:
    docs = [_tokens_desc(d) for d in t["df"].desc]
    n = len(docs)
    freq: dict[str, int] = {}
    for w, _ in docs:
        for x in set(w):
            freq[x] = freq.get(x, 0) + 1
    idf = {w: math.log((1 + n) / (1 + f)) + 1 for w, f in freq.items()}
    out = []
    for (w, c), desc in zip(docs, t["df"].desc):
        out.append((w, c, casamento._qtd(re.sub(r"\(\s*\d+\s*[xX]\s*\d+\s*\)|\b\d+\s*[xX]\s*\d+\b", " ", str(desc))), idf, casamento._first(w)))
    return out


def anuncios_base(ctx: Ctx) -> dict[str, dict]:
    """Anúncios conhecidos (relatórios de publicações) por número: id, título, SKU, status."""
    def make():
        out: dict[str, dict] = {}
        for tp in ("publicacoes_hist", "publicacoes"):
            d = ctx.ds(tp)
            if d is None:
                continue
            for r in d.df[["id", "titulo", "sku", "status"]].itertuples(index=False):
                out[idn(r.id)] = dict(id=r.id, titulo=r.titulo, sku=r.sku, status=r.status)
        return out
    return _memo(ctx, "anuncios_base", make)


def elos(ctx: Ctx) -> dict[str, dict]:
    """Anúncio (número) → item da tabela. Primeiro o SKU do anúncio; o vínculo do analista vale mais e pode recusar ("-")."""
    def make():
        t = tabela(ctx)
        if t is None:
            return {}
        out: dict[str, dict] = {}
        for k, a in anuncios_base(ctx).items():
            c = _cod(a["sku"])
            if c and c in t["auto"]:
                i, campo = t["auto"][c]
                out[k] = dict(i=i, metodo=f"SKU do anúncio = {campo}")
        for k, e in ctx.store.elos.data.items():
            if e == "-":
                out[k] = dict(i=None, metodo="analista: não é da tabela")
            else:
                i = t["ean2i"].get(_cod(e))
                if i is not None:
                    out[k] = dict(i=i, metodo="vínculo do analista")
        return out
    return _memo(ctx, "elos", make)


def buscar(ctx: Ctx, q: str, limite: int = 12) -> list[dict]:
    """Procura por EAN, SKU OPECO, SKU da marca, número do anúncio ou palavras da descrição. Devolve itens da tabela e, se for anúncio, o item ligado ou sugerido."""
    t = tabela(ctx)
    q = (q or "").strip()
    if not q:
        return []
    out: list[dict] = []
    seen: set[int] = set()
    c = _cod(q)

    def add(i, como, anuncio=None):
        if i in seen:
            return
        seen.add(i)
        it = _item(t, i)
        it.update(como=como, tipo="item")
        if anuncio:
            it["anuncio"] = anuncio
        out.append(it)

    if t is not None and c in t["busca"]:
        for i, campo in t["busca"][c]:
            add(i, campo)
    elif t is not None and len(c) >= 4 and any(ch.isdigit() for ch in c):
        for k, hits in t["busca"].items():                       # final ou trecho do código (últimos dígitos do EAN, por exemplo)
            if c in k:
                for i, campo in hits:
                    add(i, f"{campo} (trecho)")
    # anúncio pelo número (MLB123… ou só os dígitos) ou título
    ads_ids = idn(q)
    base = anuncios_base(ctx)
    L = _ads_listings(ctx)
    ids = []
    if len(ads_ids) >= 8 and (ads_ids in base or (L is not None and ads_ids in set(L.idn))):
        ids = [ads_ids]
    if ids:
        k = ids[0]
        a = base.get(k, {})
        row = None if L is None else L[L.idn == k]
        info = dict(id=a.get("id") or (row.id.iloc[0] if row is not None and len(row) else k), idn=k, titulo=a.get("titulo") or (row.titulo.iloc[0] if row is not None and len(row) else ""),
                    sku=a.get("sku", ""), status=a.get("status", ""))
        if row is not None and len(row):
            r = row.iloc[0]
            info.update(inv=float(r.inv), vendas=float(r.vendas), rec=float(r.rec), cli=float(r.cli), preco=(float(r.rec / r.vendas) if r.vendas > 0 else None))
        e = elos(ctx).get(k)
        if t is not None and e and e["i"] is not None:
            info["metodo"] = e["metodo"]
            add(e["i"], "anúncio ligado", info)
        else:
            if e and e["i"] is None:
                info["metodo"] = e["metodo"]
            info["sugestoes"] = sugerir(ctx, info["titulo"]) if t is not None else []
            out.append(dict(tipo="anuncio", anuncio=info, como="número do anúncio"))
    if not out:
        termos = [w for w in re.findall(r"[a-z0-9]+", key(q)) if len(w) > 1]
        if termos and t is not None:
            for i, desc in enumerate(t["df"].desc):
                kd = key(desc)
                if all(w in kd for w in termos):
                    add(i, "descrição")
                if len(out) >= limite:
                    break
        if termos and L is not None:
            # anúncios que gastaram em Ads, pelo título: o caminho para ligar um anúncio a um item
            ok = L[L.titulo.map(lambda x: all(w in key(x) for w in termos))].sort_values("inv", ascending=False).head(8)
            el = elos(ctx)
            for r in ok.itertuples():
                e = el.get(r.idn)
                info = dict(id=r.id, idn=r.idn, titulo=r.titulo, sku=(base.get(r.idn) or {}).get("sku", ""), status=r.status, inv=float(r.inv), vendas=float(r.vendas),
                            rec=float(r.rec), cli=float(r.cli), preco=(float(r.rec / r.vendas) if r.vendas > 0 else None))
                if t is not None and e and e["i"] is not None:
                    info["metodo"] = e["metodo"]
                    it = _item(t, e["i"])
                    it.update(como="anúncio ligado", tipo="item", anuncio=info)
                    out.append(it)
                else:
                    if e and e["i"] is None:
                        info["metodo"] = e["metodo"]
                    info["sugestoes"] = sugerir(ctx, r.titulo) if t is not None else []
                    out.append(dict(tipo="anuncio", anuncio=info, como="título do anúncio"))
    return out[:limite]


# ------------------------------------------------------------------ Ads por anúncio
def _ads_listings(ctx: Ctx) -> pd.DataFrame | None:
    def make():
        d = ctx.ds("ads_anuncio")
        if d is None:
            return None
        g = d.df.groupby("idn").agg(id=("id", "first"), titulo=("titulo", "first"), status=("status", "first"), inv=("inv", "sum"), cli=("cli", "sum"),
                                    imp=("imp", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum"),
                                    camps=("camp", lambda x: ", ".join(sorted(set(x))))).reset_index()
        return g[g.inv > 0].reset_index(drop=True)
    return _memo(ctx, "ads_listings", make)


def controle(ctx: Ctx) -> dict | None:
    """Investimento em Ads de cada anúncio contra o equilíbrio do item da tabela (ou do preço médio, se estiver na faixa)."""
    def make():
        mod, t, L = modelo(ctx), tabela(ctx), _ads_listings(ctx)
        if t is None or L is None:
            return None
        L = L.copy()
        el = elos(ctx)
        A, pc = t["A"], t["pcts"]
        c = mod["com"][mod["tipo"]]
        L["preco"] = L.rec / L.vendas.where(L.vendas > 0)
        L["item"] = [(el.get(k) or {}).get("i") for k in L.idn]
        L["metodo"] = [(el.get(k) or {}).get("metodo", "") for k in L.idn]
        L["ligado"] = L.item.notna()
        Titem = L.item.map(lambda i: float(t["df"]["T"].iloc[int(i)]) if pd.notna(i) else np.nan)
        faixa = (L.preco >= t["fmin"]) & (L.preco <= t["fmax"])
        L["T"] = np.where(L.ligado, Titem, np.where(faixa, L.preco, np.nan))
        L["ref"] = np.where(L.ligado, "item da tabela", np.where(faixa, "preço médio na faixa", ""))
        L["equil"] = eq_de_T(L["T"].to_numpy(dtype=float), A, pc, mod["prov"], c, mod["ml"], mod["outros"])
        L["teto"] = np.maximum(0, L.equil) * mod["parcela"]
        L["cps"] = L.inv / L.vendas.where(L.vendas > 0)
        L["conv"] = L.vendas / L.cli.where(L.cli > 0)
        L["acos"] = L.inv / L.rec.where(L.rec > 0)
        clq = mod["cliques_min"] or 99
        sit = []
        for r in L.itertuples():
            if r.vendas <= 0:
                sit.append("Sem venda, cliques ≥ mínimo" if r.cli >= clq else "Sem venda, poucos cliques")
            elif not np.isfinite(r.T):
                sit.append("Fora da faixa da tabela")
            elif r.equil <= 0:
                sit.append("Sem equilíbrio")
            elif r.cps > r.equil:
                sit.append("Acima do equilíbrio")
            elif r.cps > r.teto:
                sit.append("Entre objetivo e equilíbrio")
            else:
                sit.append("Dentro do objetivo")
        L["sit"] = sit
        L["razao"] = np.where((L.vendas > 0) & np.isfinite(L.equil) & (L.equil > 0), L.cps / L.equil, np.nan)
        # preço do anúncio × preço final da tabela (só onde há ligação e venda)
        L["div"] = np.where(L.ligado & (L.vendas > 0), L.preco / L["T"] - 1, np.nan)
        L["alerta_preco"] = np.where(np.isfinite(L["div"]) & (np.abs(L["div"]) > mod["div"]), True, False)
        return dict(L=L, mod=mod, t=t, clq=clq)
    return _memo(ctx, "controle", make)


# ------------------------------------------------------------------ relações entre as bases
def relacoes(ctx: Ctx) -> dict:
    """Mapa das bases: o que cada uma tem, por qual chave se liga à outra e quanto da conta (itens, anúncios e R$) a ligação cobre."""
    t, base = tabela(ctx), anuncios_base(ctx)
    C = controle(ctx)
    L = C["L"] if C else None
    ads = ctx.ds("ads_anuncio")
    inv_total = float(ads.df.inv.sum()) if ads is not None else None
    nodes = []
    for tp, rot, chave in (("tabela_preco", "Tabela de preço", "EAN · SKU OPECO · SKU da marca"), ("publicacoes", "Publicações", "número do anúncio · SKU"),
                           ("ads_anuncio", "Ads por anúncio", "número do anúncio · campanha"), ("campanhas", "Campanhas", "nome da campanha"),
                           ("vendas_pub", "Vendas por publicidade", "número do anúncio patrocinado e vendido"), ("custos", "Arquivo de custos", "ID · SKU · código do ERP"),
                           ("canais", "ERP: estoque e vendas", "código do ERP")):
        d = ctx.ds(tp) if tp != "publicacoes" else (ctx.ds("publicacoes") or ctx.ds("publicacoes_hist"))
        nodes.append(dict(id=tp, rotulo=rot, chave=chave, carregado=d is not None, linhas=(len(d.df) if d is not None else 0),
                          arquivo=(d.meta.get("file") if d is not None else None)))
    edges = []

    def edge(de, para, chave, num, den, dinheiro, inv_den, obs, minimo=None):
        """num/den: cobertura em unidades; dinheiro/inv_den: cobertura em R$ de Ads."""
        pct = num / den if den else None
        if den is None or (num is None):
            est = "falta base"
        elif minimo == "manual":
            est = "manual" if num else "baixo"
        else:
            est = "ok" if pct is not None and pct >= 0.8 else ("parcial" if pct is not None and pct >= 0.4 else "baixo")
        edges.append(dict(de=de, para=para, chave=chave, num=num, den=den, pct=pct, dinheiro=dinheiro, inv_den=inv_den, pct_inv=(dinheiro / inv_den if dinheiro is not None and inv_den else None),
                          obs=obs, estado=est))

    if t is not None:
        el = elos(ctx)
        itens_com_anuncio = {v["i"] for v in el.values() if v["i"] is not None}
        auto = {k for k, v in el.items() if v["i"] is not None and not v["metodo"].startswith("vínculo")}
        manual = {k for k, v in el.items() if v["i"] is not None and v["metodo"].startswith("vínculo")}
        n_itens = len(t["df"])
        auto_itens = {el[k]["i"] for k in auto}
        edge("tabela_preco", "publicacoes", "SKU do anúncio = EAN OPECO, EAN da marca ou SKU OPECO", len(auto_itens), n_itens, None, None,
             f"{len(auto)} anúncios têm SKU igual a um código da tabela; o SKU curto da marca não entra sozinho porque coincide com SKU de outros produtos.")
        edge("tabela_preco", "publicacoes", "vínculo do analista (número do anúncio → EAN)", len({el[k]["i"] for k in manual}), n_itens, None, None,
             f"{len(manual)} anúncios ligados à mão. É o caminho para cobrir o resto: a tela sugere pelo título.", minimo="manual")
        if L is not None:
            ligado = L[L.idn.isin([k for k, v in el.items() if v["i"] is not None])]
            edge("tabela_preco", "ads_anuncio", "item da tabela com anúncio que gastou em Ads", ligado.item.nunique() if len(ligado) else 0, n_itens, float(ligado.inv.sum()), inv_total,
                 "Quanto do investimento do período está em anúncios ligados a um item: só neles o equilíbrio vem do código; nos demais, do preço médio.")
        else:
            edge("tabela_preco", "ads_anuncio", "item da tabela com anúncio que gastou em Ads", None, None, None, None, "Falta o relatório de anúncios patrocinados.")
    else:
        edge("tabela_preco", "publicacoes", "SKU do anúncio = EAN OPECO, EAN da marca ou SKU OPECO", None, None, None, None, "Falta a tabela de preço.")
    if ads is not None and base:
        g = ads.df.groupby("idn").inv.sum()
        g = g[g > 0]
        n_ok = int(g.index.isin(list(base)).sum())
        edge("publicacoes", "ads_anuncio", "número do anúncio (sem o prefixo MLB)", n_ok, len(g), float(g[g.index.isin(list(base))].sum()), float(g.sum()),
             "Anúncios que gastaram em Ads e aparecem nos relatórios de publicações (com SKU e status); os demais ficam só com o título do relatório de Ads.")
    else:
        edge("publicacoes", "ads_anuncio", "número do anúncio (sem o prefixo MLB)", None, None, None, None, "Falta o relatório de anúncios patrocinados ou o de publicações.")
    ca = ctx.ds("campanhas")
    if ads is not None and ca is not None:
        cn = set(ca.df.camp)
        gc = ads.df.groupby("camp").inv.sum()
        n_ok = int(sum(c in cn for c in gc.index))
        edge("ads_anuncio", "campanhas", "nome da campanha", n_ok, len(gc), float(gc[[c in cn for c in gc.index]].sum()), float(gc.sum()),
             "O relatório de campanhas não tem número de anúncio: a ligação é só pelo nome da campanha, que vem nos dois relatórios.")
    else:
        edge("ads_anuncio", "campanhas", "nome da campanha", None, None, None, None, "Falta o relatório de campanhas ou o de anúncios patrocinados.")
    vp = ctx.ds("vendas_pub")
    if ads is not None and vp is not None:
        g = ads.df.groupby("idn").inv.sum()
        g = g[g > 0]
        ids = set(vp.df.idn_pat)
        n_ok = int(g.index.isin(list(ids)).sum())
        edge("ads_anuncio", "vendas_pub", "número do anúncio patrocinado", n_ok, len(g), float(g[g.index.isin(list(ids))].sum()), float(g.sum()),
             "Anúncios patrocinados com linha em “vendas por publicidade” (venda direta ou assistida).")
    else:
        edge("ads_anuncio", "vendas_pub", "número do anúncio patrocinado", None, None, None, None, "Falta um dos dois relatórios.")
    cu = ctx.ds("custos")
    if cu is not None and base:
        base_skus = {_cod(a["sku"]) for a in base.values() if a["sku"]}
        n_ok = sum(1 for r in cu.df.itertuples() if (r.id and idn(r.id) in base) or (_cod(r.sku) and _cod(r.sku) in base_skus))
        edge("custos", "publicacoes", "ID do anúncio ou SKU", n_ok, len(cu.df), None, None, f"{n_ok} das {len(cu.df)} linhas do arquivo de custos têm anúncio nos relatórios de publicações.")
    else:
        edge("custos", "publicacoes", "ID do anúncio ou SKU", None, None, None, None, "Sem arquivo de custos por anúncio carregado.")
    ca2 = ctx.store.vinculos.data
    if ctx.ds("canais") is not None:
        edge("canais", "publicacoes", "código do ERP (vínculo ou título)", len([v for v in ca2.values() if v != "-"]), None, None, None, "O casamento ERP × anúncio fica em Estoque e catálogo; aqui só se conta o que você confirmou.", minimo="manual")
    else:
        edge("canais", "publicacoes", "código do ERP (vínculo ou título)", None, None, None, None, "Falta o relatório do ERP.")
    return dict(nodes=nodes, edges=edges)


# ------------------------------------------------------------------ pendências de vínculo
def pendentes(ctx: Ctx, limite: int = 12) -> list[dict]:
    """Anúncios que mais gastaram e ainda não têm item da tabela, com a sugestão por título quando há."""
    C = controle(ctx)
    if C is None:
        return []
    L = C["L"]
    rej = {k for k, v in elos(ctx).items() if v["i"] is None}
    out = []
    for r in L[~L.ligado & ~L.idn.isin(rej)].sort_values("inv", ascending=False).itertuples():
        s = sugerir(ctx, r.titulo)
        if s:
            out.append(dict(idn=r.idn, id=r.id, titulo=r.titulo, inv=float(r.inv), vendas=float(r.vendas), preco=(None if pd.isna(r.preco) else float(r.preco)), sug=s))
        if len(out) >= limite:
            break
    return out


# ------------------------------------------------------------------ tela
def _org(ctx: Ctx, tipos, nat, formula, nota=None):
    return origem.ref(ctx, tipos, nat, formula, nota=nota)


def base_equilibrio(ctx: Ctx) -> dict | None:
    """Há tabela de preço: o equilíbrio de Ads existe, mesmo sem a margem real (que o analista nunca terá). `provisorio` lista o que ainda é padrão."""
    t = tabela(ctx)
    if t is None:
        return None
    return dict(itens=len(t["df"]), provisorio=modelo(ctx)["provisorio"])


def roas_equilibrio_ticket(ctx: Ctx, ticket) -> dict | None:
    """ROAS de equilíbrio para um ticket médio: vale só se o ticket cai na faixa de preços finais da tabela."""
    t = tabela(ctx)
    try:
        tk = float(ticket)
    except (TypeError, ValueError):
        return None
    if t is None or not math.isfinite(tk) or tk <= 0:
        return None
    m = modelo(ctx)
    eq = float(eq_de_T(tk, t["A"], t["pcts"], m["prov"], m["com"][m["tipo"]], m["ml"], m["outros"]))
    return dict(ticket=tk, dentro=bool(t["fmin"] <= tk <= t["fmax"]), fmin=t["fmin"], fmax=t["fmax"], eq=eq, roas=(tk / eq if eq > 0 else None), provisorio=m["provisorio"])


def _resumo(C: dict | None) -> dict | None:
    """A leitura de uma frase para o topo da tela: onde está o dinheiro de Ads em relação ao equilíbrio."""
    if C is None:
        return None
    L = C["L"]
    inv = float(L.inv.sum())
    if inv <= 0:
        return None

    def g(*ks):
        return float(L.loc[L.sit.isin(ks), "inv"].sum())
    ver = g("Dentro do objetivo", "Entre objetivo e equilíbrio", "Acima do equilíbrio", "Sem equilíbrio")
    acima, corte, sem = g("Acima do equilíbrio", "Sem equilíbrio"), g("Sem venda, cliques ≥ mínimo"), g("Fora da faixa da tabela")
    partes = [f"{B.brl(ver, 0)} têm veredito ({B.pc(ver / inv, 0)})"]
    if acima:
        partes.append(f"{B.brl(acima, 0)} estão acima do equilíbrio")
    if corte:
        partes.append(f"{B.brl(corte, 0)} foram para anúncios sem venda que já tiveram {C['clq']} cliques ou mais")
    if sem:
        partes.append(f"{B.brl(sem, 0)} ficam sem veredito: preço fora da faixa da tabela e anúncio sem item ligado")
    txt = f"{B.brl(inv, 0)} em Ads em {B.n(len(L))} anúncios: " + "; ".join(partes) + "."
    return dict(texto=txt, tom="alto" if (acima + corte) > 0 else "info")


def build(ctx: Ctx) -> dict:
    t, mod = tabela(ctx), modelo(ctx)
    extra = dict(custos=dict(tem_tabela=t is not None, modelo=_modelo_json(mod, t), itens=_itens_json(t, mod, controle(ctx) if t is not None else None), relacoes=relacoes(ctx),
                             elos=_elos_json(ctx), pendentes=pendentes(ctx), ads_ref=mod.get("ads_ref")))
    extra["custos"]["resumo"] = _resumo(controle(ctx)) if t is not None else None
    if t is None:
        return dict(sections=[B.section("tabela", "A tabela de preço", "Fonte do custo por código", [
            B.text("Envie a tabela de preço do fornecedor (a planilha com EAN, SKU e “varejo pretendido”) em Dados: o app lê os percentuais e o acréscimo do canal e calcula custo e equilíbrio de Ads por código. "
                   "A calculadora abaixo funciona sem ela: informe o preço e os percentuais à mão.", "warn")])], extra=extra)
    secs = [_sec_tabela(ctx, t, mod), _sec_equilibrio(ctx, t, mod)]
    C = controle(ctx)
    if C is None:
        secs.append(B.section("controle", "Controle do investimento", "Ads por anúncio contra o equilíbrio", [
            B.text("Envie o relatório de anúncios patrocinados (Mercado Ads) em Dados para ver o investimento de cada anúncio contra o equilíbrio.", "warn")]))
    else:
        secs += _sec_controle(ctx, C)
    secs.append(_sec_relacoes(ctx, extra["custos"]["relacoes"]))
    return dict(sections=secs, extra=extra)


def _modelo_json(mod: dict, t: dict | None) -> dict:
    m = {k: v for k, v in mod.items() if k not in ("ads_ref",)}
    m["fmin"], m["fmax"] = (t["fmin"], t["fmax"]) if t else (None, None)
    return m


def _itens_json(t: dict | None, mod: dict, C: dict | None) -> list[dict]:
    """Itens da tabela para a tela: preço, equilíbrio e o que o Ads já gastou e vendeu em anúncios ligados a eles."""
    return [] if t is None else por_codigo(t, mod, C)


def _elos_json(ctx: Ctx) -> list[dict]:
    t = tabela(ctx)
    base = anuncios_base(ctx)
    out = []
    for k, e in ctx.store.elos.data.items():
        it = _item(t, t["ean2i"][_cod(e)]) if t is not None and e != "-" and _cod(e) in t["ean2i"] else None
        out.append(dict(idn=k, titulo=(base.get(k) or {}).get("titulo") or "", ean=e, desc=(it or {}).get("desc") if it else ("não é da tabela" if e == "-" else "item fora da tabela atual")))
    return out


def _sec_tabela(ctx: Ctx, t: dict, mod: dict) -> dict:
    df, pc = t["df"], t["pcts"]
    o = _org(ctx, ["tabela_preco"], "calculado", "Percentuais lidos da linha abaixo do cabeçalho da tabela; líquido = S × (1 − soma dos percentuais); preço final = S + acréscimo do canal.")
    ks = [kpi("Itens na tabela", len(df), "int", origem=o),
          kpi("Varejo pretendido (S)", float(df.S.median()), "brl", f"de {B.brl(float(df.S.min()), 2)} a {B.brl(float(df.S.max()), 2)}; mediana", origem=o),
          kpi("Preço final do anúncio (S + acréscimo)", float(df["T"].median()), "brl", f"de {B.brl(t['fmin'], 2)} a {B.brl(t['fmax'], 2)}; acréscimo de {B.brl(t['A'], 2)} ({t['acresc_fonte']})", origem=o),
          kpi("Custos sobre S", t["soma"], "pct", " + ".join(f"{ROTULOS[k].split(' (')[0].lower()} {B.pc(pc[k], 0)}" for k in ORDEM), origem=o),
          kpi("Líquido que paga o produto", 1 - t["soma"], "pct", "do S; é o que sobra para pagar o produto, não a margem real", origem=o)]
    blocos: list[dict] = [B.kpis(ks)]
    if mod["provisorio"]:
        blocos.append(B.text("Equilíbrio provisório: estes valores ainda são padrão e podem estar longe dos seus: " + ", ".join(mod["provisorio"]) + ". Troque em Premissas › Tabela de preço e custos do Mercado Livre.", "warn"))
    chk = df[df.liquido.notna()]
    if len(chk):
        dif = float((chk.S * (1 - t["soma"]) - chk.liquido).abs().max())
        if dif > 0.005:
            blocos.append(B.text(f"O líquido recalculado difere da coluna K da tabela em até {B.brl(dif, 2)} por item: confira os percentuais lidos.", "alto"))
    return B.section("tabela", "A tabela de preço", "O que a tabela do fornecedor diz", blocos)


def _faixas(t: dict, mod: dict) -> list[dict]:
    df = t["df"]
    c = mod["com"][mod["tipo"]]
    cortes = [(0, 19, "até R$ 19"), (19, 29, "R$ 19 a R$ 29"), (29, 1e9, "acima de R$ 29")]
    out = []
    for lo, hi, nome in cortes:
        s = df[(df["T"] >= lo) & (df["T"] < hi)]
        if s.empty:
            continue
        eq = eq_de_T(s["T"].to_numpy(), t["A"], t["pcts"], mod["prov"], c, mod["ml"], mod["outros"])
        mx, mn = float(eq.max()), float(eq.min())
        mid = float(np.median(eq))
        Tm = float(s["T"].median())
        out.append(dict(faixa=nome, itens=len(s), T=Tm, eq=mid, eq_min=mn, eq_max=mx, acos=mid / Tm, roas=(Tm / mid if mid > 0 else None),
                        cpc=max(0.0, mid) * mod["conv_min"], teto=max(0.0, mid) * mod["parcela"]))
    return out


def _sec_equilibrio(ctx: Ctx, t: dict, mod: dict) -> dict:
    fx = _faixas(t, mod)
    o = _org(ctx, ["tabela_preco", "premissas"], "calculado",
             "equilíbrio = acréscimo + reserva da tabela para o ML − comissão × preço final − frete e custo fixo do ML − outros; ACOS = equilíbrio ÷ preço final; ROAS = preço final ÷ equilíbrio; "
             "CPC máximo = equilíbrio × conversão mínima.",
             nota="Comissão, custo do ML e provisão vêm de Premissas; valores padrão deixam o resultado provisório." if mod["provisorio"] else None)
    tb = B.com_origem(B.table("Equilíbrio de Ads por faixa de preço final (mediana de cada faixa)", [
        col("faixa", "Faixa do preço final"), col("itens", "Itens", "int"), col("eq", "Equilíbrio por venda", "brl"), col("teto", "Objetivo por venda", "brl"),
        col("acos", "ACOS de equilíbrio", "pct"), col("roas", "ROAS de equilíbrio", "x"), col("cpc", "CPC máximo na conversão mínima", "brl")],
        fx, page_size=6), o)
    ads_ref_ = mod.get("ads_ref")
    bl = [tb]
    pz = preco_zero(t["A"], t["pcts"], mod["prov"], mod["com"][mod["tipo"]], mod["ml"], mod["outros"])
    bl.append(B.text(pz["texto"], "info"))
    if ads_ref_ and ads_ref_.get("ok"):
        bl.append(B.com_origem(B.kpis([
            kpi("Custo de Ads por venda medido", ads_ref_["cps"], "brl", f"faixa de 80%: {B.brl(ads_ref_['lo'], 2)} a {B.brl(ads_ref_['hi'], 2)}; {len(ads_ref_['campanhas'])} campanhas com ticket na faixa da tabela",
                intervalo=(ads_ref_["lo"], ads_ref_["hi"])),
            kpi("CPC medido", ads_ref_["cpc"], "brl"), kpi("Conversão medida", ads_ref_["conv"], "pct", f"{B.n(ads_ref_['vendas'])} vendas em {B.n(ads_ref_['cliques'])} cliques"),
            kpi("Cliques para um teste justo", mod["cliques_min"], "int", f"≈ {B.brl(mod['cliques_min'] * ads_ref_['cpc'], 2)} por item, na conversão mínima de {B.pc(mod['conv_min'], 0)}")]),
            _org(ctx, ["ads_anuncio", "tabela_preco"], "estimado", "Campanhas cujo ticket médio (receita ÷ vendas) cai na faixa de preços finais da tabela; custo por venda = investimento ÷ vendas; faixa de 80% por bootstrap dos anúncios.",
                 nota="O valor é de campanhas parecidas com a tabela, não dos itens da tabela: ainda não há anúncio ligado com volume.")))
    else:
        bl.append(B.text("Sem custo de Ads por venda medido nas campanhas de ticket parecido com a tabela (ou menos de 30 vendas). Informe o valor em Premissas para ver a situação de cada item.", "warn"))
    return B.section("equilibrio", "Equilíbrio de Ads por faixa", "Quanto cada venda pode gastar em Ads sem o canal entrar no prejuízo", bl)


def por_codigo(t: dict, mod: dict, C: dict | None) -> list[dict]:
    """Cada item da tabela com o equilíbrio e, se houver anúncio ligado, o que foi gasto e vendido nele."""
    lig = C["L"][C["L"].ligado] if C else None
    out = []
    for i, r in enumerate(t["df"].itertuples(index=False)):
        eq = float(eq_de_T(r.T, t["A"], t["pcts"], mod["prov"], mod["com"][mod["tipo"]], mod["ml"], mod["outros"]))
        teto = max(0.0, eq) * mod["parcela"]
        s = lig[lig.item == i] if lig is not None else None
        if s is None or s.empty:
            sit_, cps, n, iv, vd, rc = ("Sem anúncio ligado" if lig is not None else None), None, 0, 0.0, 0.0, 0.0
        else:
            n, iv, vd, rc = len(s), float(s.inv.sum()), float(s.vendas.sum()), float(s.rec.sum())
            cps = iv / vd if vd > 0 else None
            sit_ = ("Sem venda, cliques ≥ mínimo" if s.cli.sum() >= C["clq"] else "Sem venda, poucos cliques") if vd <= 0 else (
                "Sem equilíbrio" if eq <= 0 else "Acima do equilíbrio" if cps > eq else "Entre objetivo e equilíbrio" if cps > teto else "Dentro do objetivo")
        out.append(dict(ean=r.ean, desc=r.desc, sku_opeco=r.sku_opeco, S=float(r.S), T=float(r.T), liq=float(r.S * (1 - t["soma"])), eq=eq, teto=teto, n=n, inv=iv, vendas=vd, rec=rc, cps=cps, sit=sit_))
    return out


def codigos(ctx: Ctx) -> dict[str, dict]:
    """EAN → situação do item no Ads (investimento, vendas, custo por venda dos anúncios ligados a ele)."""
    def make():
        t, mod = tabela(ctx), modelo(ctx)
        return {} if t is None else {x["ean"]: x for x in por_codigo(t, mod, controle(ctx))}
    return _memo(ctx, "codigos", make)


def _sec_controle(ctx: Ctx, C: dict) -> list[dict]:
    L, mod, t = C["L"], C["mod"], C["t"]
    ads = ctx.ds("ads_anuncio")
    de, ate = ads.meta.get("de"), ads.meta.get("ate")
    per = f"{de} a {ate}" if de and ate else None
    inv = float(L.inv.sum())
    por = L.groupby("sit").agg(n=("idn", "count"), inv=("inv", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum")).reindex(SIT_ORDEM).dropna(how="all").reset_index()
    o = origem.ref(ctx, ["ads_anuncio", "tabela_preco", "premissas"], "calculado",
                   "Por anúncio: custo por venda = investimento ÷ vendas por publicidade, comparado ao equilíbrio do item da tabela (ou, sem vínculo, do preço médio quando está na faixa de preços da tabela).",
                   nota="Sem vínculo e fora da faixa de preços da tabela, o app não emite veredito: a estrutura de custo pode ser outra.")
    g = lambda s: float(L[L.sit == s].inv.sum())  # noqa: E731
    lig = L[L.ligado]
    veredito = L[L.sit.isin(["Dentro do objetivo", "Entre objetivo e equilíbrio", "Acima do equilíbrio", "Sem equilíbrio"])]
    ks = [kpi("Investimento no período", inv, "brl", f"{len(L)} anúncios com gasto", origem=o),
          kpi("Com veredito (ligado ou na faixa)", float(veredito.inv.sum()), "brl", f"{B.pc(veredito.inv.sum() / inv, 0)} do investimento; {len(lig)} anúncios ligados a um item", origem=o),
          kpi("Acima do equilíbrio", g("Acima do equilíbrio") + g("Sem equilíbrio"), "brl", "cada venda custa mais de Ads do que o canal repassa", tone="alto" if g("Acima do equilíbrio") + g("Sem equilíbrio") > 0 else None, origem=o),
          kpi("Sem venda e cliques suficientes", g("Sem venda, cliques ≥ mínimo"), "brl", f"já teve ≥ {mod['cliques_min']} cliques: o corte mais seguro", tone="alto" if g("Sem venda, cliques ≥ mínimo") > 0 else None, origem=o),
          kpi("Sem venda e poucos cliques", g("Sem venda, poucos cliques"), "brl", "ainda não dá para julgar cada anúncio", origem=o),
          kpi("Sem veredito", g("Fora da faixa da tabela"), "brl", "vendeu, mas fora da faixa de preços da tabela e sem vínculo", origem=o)]
    bl1 = [B.kpis(ks)]
    pv = float(L[L.ligado & L.alerta_preco].inv.sum()) if "alerta_preco" in L else 0.0
    nal = int((L.ligado & L.alerta_preco).sum())
    if nal:
        bl1.append(B.text(f"{nal} anúncios ligados vendem por preço médio mais de {B.pc(mod['div'], 0)} distante do preço final da tabela ({B.brl(pv)} de Ads): confira se é kit, promoção ou preço errado. O equilíbrio desses usa o preço da tabela.", "warn"))
    tb_sit = B.com_origem(B.table("Investimento por situação", [col("sit", "Situação", "tag"), col("n", "Anúncios", "int"), col("inv", "Investimento", "brl"), col("pct", "% do investimento", "pct"),
                                                                col("vendas", "Vendas", "int"), col("rec", "Receita", "brl")],
                                  [dict(sit=r.sit, n=int(r.n), inv=float(r.inv), pct=float(r.inv) / inv, vendas=float(r.vendas), rec=float(r.rec)) for r in por.itertuples()], page_size=10, sort="inv"), o)
    # campanhas: cada linha (campanha × anúncio) herda a situação do anúncio
    rows = ads.df[ads.df.inv > 0].merge(L[["idn", "sit"]], on="idn", how="inner")
    gc = rows.groupby("camp").agg(inv=("inv", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum"), n=("idn", "nunique")).reset_index()
    pv_sit = rows.pivot_table(index="camp", columns="sit", values="inv", aggfunc="sum", fill_value=0.0)
    camp = []
    for r in gc.itertuples():
        row = pv_sit.loc[r.camp] if r.camp in pv_sit.index else pd.Series(dtype=float)
        def s_(k):
            return float(row.get(k, 0.0))
        camp.append(dict(camp=r.camp, n=int(r.n), inv=float(r.inv), vendas=float(r.vendas), cps=(float(r.inv / r.vendas) if r.vendas > 0 else None),
                         dentro=s_("Dentro do objetivo") + s_("Entre objetivo e equilíbrio"), acima=s_("Acima do equilíbrio") + s_("Sem equilíbrio"),
                         corte=s_("Sem venda, cliques ≥ mínimo"), poucos=s_("Sem venda, poucos cliques"), sem=s_("Fora da faixa da tabela")))
    tb_camp = B.com_origem(B.table("Campanhas: onde o dinheiro está em relação ao equilíbrio", [
        col("camp", "Campanha"), col("inv", "Investimento", "brl"), col("n", "Anúncios", "int"), col("vendas", "Vendas", "int"), col("cps", "Custo por venda", "brl"),
        col("dentro", "No equilíbrio", "brl"), col("acima", "Acima do equilíbrio", "brl"), col("corte", "Sem venda, cliques ≥ mín.", "brl"), col("poucos", "Sem venda, poucos cliques", "brl"),
        col("sem", "Sem veredito", "brl")], camp, page_size=12, sort="inv",
        note="Cada anúncio herda a situação calculada para ele; o investimento da campanha é o do relatório. “Sem veredito” é o que fica fora da faixa de preços da tabela."), o)
    sec1 = B.section("controle", "Controle do investimento", f"Ads por anúncio contra o equilíbrio{(' · ' + per) if per else ''}", bl1 + [tb_sit, tb_camp])
    # por código
    it = por_codigo(t, mod, C)
    n_lig = sum(1 for x in it if x["n"])
    tb_cod = B.com_origem(B.table(f"Por código da tabela: {n_lig} de {len(it)} itens têm anúncio ligado", [
        col("ean", "EAN OPECO"), col("desc", "Descrição"), col("S", "S", "brl"), col("T", "Preço final", "brl"), col("liq", "Líquido", "brl"), col("eq", "Equilíbrio por venda", "brl"),
        col("n", "Anúncios", "int"), col("inv", "Investimento", "brl"), col("vendas", "Vendas", "int"), col("cps", "Custo por venda", "brl"), col("sit", "Situação", "tag")],
        it, page_size=15, sort="liq",
        note="Itens sem anúncio ligado não têm custo de Ads medido: ligue um anúncio pelo SKU (EAN no SKU do anúncio) ou à mão, abaixo."), o)
    sec2 = B.section("codigos", "Custo e investimento por código", "Cada item da tabela com o equilíbrio e, se houver anúncio ligado, o que foi gasto", [tb_cod])
    # anúncios
    top = L.sort_values("inv", ascending=False).head(60)
    arows = [dict(id=r.id, titulo=r.titulo, camps=r.camps, inv=float(r.inv), vendas=float(r.vendas), preco=(None if pd.isna(r.preco) else float(r.preco)),
                  cps=(None if pd.isna(r.cps) else float(r.cps)), T=(None if pd.isna(r.T) else float(r.T)), eq=(None if not np.isfinite(r.equil) else float(r.equil)),
                  ref=r.ref or "—", sit=r.sit) for r in top.itertuples()]
    tb_an = B.com_origem(B.table("Anúncios que mais gastaram (60 primeiros)", [
        col("id", "Anúncio"), col("titulo", "Título"), col("camps", "Campanhas"), col("inv", "Investimento", "brl"), col("vendas", "Vendas", "int"), col("preco", "Preço médio", "brl"),
        col("cps", "Custo por venda", "brl"), col("eq", "Equilíbrio por venda", "brl"), col("ref", "Equilíbrio vem de"), col("sit", "Situação", "tag")], arows, page_size=15, sort="inv"), o)
    sec3 = B.section("anuncios", "Anúncios", "Os anúncios que mais gastaram, com a situação de cada um", [tb_an])
    return [sec1, sec2, sec3]


def _sec_relacoes(ctx: Ctx, rel: dict) -> dict:
    nome = {n["id"]: n["rotulo"] for n in rel["nodes"]}
    rows = []
    for e in rel["edges"]:
        cob = "—" if e["num"] is None else (f"{B.n(e['num'])} de {B.n(e['den'])}" if e["den"] else f"{B.n(e['num'])} confirmados")
        rows.append(dict(de=nome[e["de"]], para=nome[e["para"]], chave=e["chave"], cob=cob, pct=e["pct"], dinheiro=e["dinheiro"], pct_inv=e["pct_inv"],
                         estado={"ok": "ok", "parcial": "parcial", "baixo": "baixo", "manual": "manual", "falta base": "falta base"}[e["estado"]], obs=e["obs"]))
    o = _org(ctx, ["tabela_preco", "publicacoes", "ads_anuncio", "campanhas", "vendas_pub", "custos", "canais"], "calculado",
             "Cada linha conta quantos itens ou anúncios de uma base aparecem na outra pela chave indicada; o R$ é o investimento de Ads desses anúncios.")
    tb = B.com_origem(B.table("Como as bases se ligam", [col("de", "Base"), col("para", "Liga com"), col("chave", "Chave"), col("cob", "Cobertura"), col("pct", "%", "pct0"), col("dinheiro", "Ads coberto", "brl"),
                                                          col("pct_inv", "% do Ads", "pct0"), col("estado", "Situação", "tag"), col("obs", "O que significa")], rows, page_size=10), o)
    return B.section("relacoes", "Relação entre as bases", "Por qual chave cada relatório se liga ao outro e quanto da conta a ligação cobre", [tb])


# ------------------------------------------------------------------ auditoria
def audit(ctx: Ctx, add) -> None:
    t = tabela(ctx)
    if t is None:
        return
    df = t["df"]
    chk = df[df.liquido.notna()]
    if len(chk):
        add("Tabela de preço", "Líquido da tabela (coluna K) × S × (1 − soma dos percentuais), maior diferença por item (R$)", 0.0, float((chk.S * (1 - t["soma"]) - chk.liquido).abs().max()), 0.005)
    add("Tabela de preço", "Códigos EAN repetidos", 0, int(df.ean.duplicated().sum()), 0, "int")
