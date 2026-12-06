"""Base de custos: o custo de uma venda de cada anúncio, montado a partir do que você informa por produto (EAN).

Duas camadas, para você preencher o mínimo:
  Produto (EAN)   custo de compra de 1 unidade. Um custo serve para todos os anúncios e kits que usam o produto.
  Anúncio         do que o anúncio é feito (composição: EAN × quantidade) ou o custo direto, quando não há produto (revenda fora do ERP).

Custo do produto por unidade vendida do anúncio, na ordem (vale a primeira que existir):
  1. custo direto informado para o anúncio;
  2. composição × custo de cada EAN. A composição vem, nesta ordem: informada no cadastro › pedidos do ERP casados com as vendas do ML
     (o ERP lança o kit pelos componentes) › ligação do anúncio com a tabela do fornecedor › EAN do anúncio, 1 unidade;
  3. custo médio da marca (% do preço) da grade do Orçamento.
Custo de 1 unidade de um EAN, na ordem: informado no cadastro › arquivo de custos › tabela do fornecedor (preço de atacado; sem ele, o
líquido da operação, que é o teto que a tabela deixa para o produto).

Margem antes do Ads por unidade vendida = preço − custo do produto − embalagem − frete − preço × (tarifa + imposto + outros).
ROAS de empate = preço ÷ margem antes do Ads. Tarifa e frete vêm das vendas do ML (vendas_ml.py) quando há; senão, das Premissas.
"""
from __future__ import annotations

import io
import math
import re
from collections import Counter
from typing import Any

import numpy as np
import pandas as pd

from . import blocks as B
from . import cadastro as CD
from . import vendas_ml as VML
from .parsers import idn, key

COMP_MIN_PARTE = 0.6      # a composição mais comum nos pedidos casados precisa responder por 60% deles
KIT_TITULO = [re.compile(p, re.I) for p in (r"\bkit\s*(?:com|c/)?\s*(\d{1,2})\b", r"\b(\d{1,2})\s*(?:unidades|unids?|un)\b", r"\bpack\s*(?:com|c/)?\s*(\d{1,2})\b")]
FONTES_EAN_FORTES = ("informado no cadastro", "arquivo de custos", "tabela do fornecedor (atacado)")
LER_PRIMEIRO = "Leia antes"
ABA_ANUNCIOS = "Anúncios"
ABA_PRODUTOS = "Produtos (EAN)"
# colunas que você preenche (o app lê só estas na volta)
IN_P = ("Custo unitário (R$)", "Embalagem por venda (R$)", "Marca", "Observação")
IN_A = ("Composição (EAN x quantidade)", "Seu custo por unidade vendida (R$)", "Embalagem por venda (R$)", "Observação")


def _memo(ctx, k: str, fn):
    c = ctx.__dict__.setdefault("_cb_memo", {})
    if k not in c:
        c[k] = fn()
    return c[k]


def _f(x: Any) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def kit_no_titulo(titulo: Any) -> int | None:
    """Quantidade que o título sugere (“Kit 3”, “6 unidades”). Só sugestão: o app não usa sem confirmação."""
    t = str(titulo or "")
    for p in KIT_TITULO:
        m = p.search(t)
        if m and 1 < int(m.group(1)) <= 50:
            return int(m.group(1))
    return None


# ------------------------------------------------------------------ composição pelos pedidos do ERP
def composicao_erp(ctx) -> dict[str, dict]:
    """Anúncio → composição por unidade vendida, lida nos pedidos do ERP casados um a um com as vendas do ML (mesmo dia e mesmo valor).
    Vale a composição mais comum do anúncio, se responder por pelo menos COMP_MIN_PARTE dos pedidos casados."""
    def f():
        from . import ads_base as AB

        d, V = AB._pedidos(ctx), AB.vendas(ctx)
        if d is None or V is None or not len(d) or not len(V) or "venda" not in V:
            return {}
        E = d[d.canal_g == AB.ML].groupby("pedido").agg(dia=("dia", "first"), tot=("total", "sum")).reset_index()
        Vg = V[V.idn != ""].groupby("venda").agg(dia=("dia", "first"), tot=("rec", "sum"), n_idn=("idn", "nunique"), idn=("idn", "first"),
                                                  uni=("unidades", "sum")).reset_index()
        E["k"], Vg["k"] = E.tot.round(2), Vg.tot.round(2)
        E = E[E.groupby(["dia", "k"]).pedido.transform("count") == 1]
        Vg = Vg[Vg.groupby(["dia", "k"]).venda.transform("count") == 1]
        m = Vg.merge(E, on=["dia", "k"])
        m = m[(m.n_idn == 1) & (m.uni > 0)]
        if not len(m):
            return {}
        it = d[d.pedido.isin(set(m.pedido)) & (d.ean != "")].groupby(["pedido", "ean"]).qtde.sum()
        comp: dict[str, list] = {}
        for (p, e), q in it.items():
            comp.setdefault(p, []).append((e, float(q)))
        out: dict[str, dict] = {}
        for i, g in m.groupby("idn"):
            cs = []
            for p, u in zip(g.pedido, g.uni):
                c = comp.get(p)
                if c:
                    cs.append(tuple(sorted((e, round(q / float(u), 3)) for e, q in c)))
            if not cs:
                continue
            top, n = Counter(cs).most_common(1)[0]
            parte = n / len(cs)
            if parte >= COMP_MIN_PARTE:
                out[i] = dict(comp=[[e, q] for e, q in top], n=n, total=len(cs), parte=parte)
        return out
    return _memo(ctx, "comp_erp", f)


# ------------------------------------------------------------------ custo de 1 unidade de cada EAN
def _tabela_por_ean(ctx) -> dict[str, dict]:
    def f():
        from . import custos as CU

        t = CU.tabela(ctx)
        if t is None:
            return {}
        out = {}
        for r in t["df"].itertuples(index=False):
            item = dict(S=_f(r.S), liquido=_f(r.liq), atacado=_f(getattr(r, "atacado", None)), desc=str(r.desc or ""), ean=str(r.ean or ""))
            for e in (r.ean, r.ean_marca):
                e = str(e or "").strip()
                if e and CD.ean_valido(e):
                    out.setdefault(e, item)
        return out
    return _memo(ctx, "tab_ean", f)


def _arquivo(ctx) -> dict[str, float]:
    """Custo do arquivo de custos antigo (modelo por anúncio), por EAN."""
    def f():
        cu = ctx.ds("custos")
        if cu is None or cu.df is None or cu.df.empty:
            return {}
        from . import ads_base as AB

        a2e = AB.anuncio_ean(ctx)
        out = {}
        for r in cu.df.itertuples(index=False):
            c = _f(getattr(r, "custo", None))
            e = CD.ean_do_relatorio(getattr(r, "sku", ""))[0] or a2e.get(idn(getattr(r, "id", "")), "")
            if c is not None and e:
                out[e] = c
        return out
    return _memo(ctx, "arq", f)


def custo_ean(ctx) -> dict[str, dict]:
    """EAN → {custo, fonte, sugestao}. Só entra quem tem algum custo; a sugestão da tabela aparece mesmo quando o cadastro já informou."""
    def f():
        cad = CD.mapa(getattr(ctx, "cadastro", None) or {})
        arq, tab = _arquivo(ctx), _tabela_por_ean(ctx)
        out: dict[str, dict] = {}
        for e in set(cad) | set(arq) | set(tab):
            t = tab.get(e) or {}
            sug, sug_fonte = (t.get("atacado"), "tabela do fornecedor (atacado)") if t.get("atacado") else (t.get("liquido"), "tabela do fornecedor (líquido da operação)")
            c = (cad.get(e) or {}).get("custo_unitario")
            if c is not None:
                out[e] = dict(custo=float(c), fonte="informado no cadastro", sugestao=sug, sugestao_fonte=sug_fonte if sug else "")
            elif e in arq:
                out[e] = dict(custo=arq[e], fonte="arquivo de custos", sugestao=sug, sugestao_fonte=sug_fonte if sug else "")
            elif sug:
                out[e] = dict(custo=float(sug), fonte=sug_fonte, sugestao=sug, sugestao_fonte=sug_fonte)
        return out
    return _memo(ctx, "custo_ean", f)


# ------------------------------------------------------------------ anúncio: composição, custo e margem
def _universo(ctx) -> pd.DataFrame:
    """Um anúncio por linha: período das publicações (mês fechado), ano, vendas do ML e Ads. Inclui anúncio com algo informado."""
    def f():
        from .tab_sku import _prepara

        man = CD.ean_dos_anuncios(getattr(ctx, "cadastro", None) or {})
        partes = []
        for t, suf in (("publicacoes", ""), ("publicacoes_hist", "_ano")):
            d = ctx.ds(t)
            if d is None or d.df is None or d.df.empty:
                continue
            P0 = _prepara(d.df, man)
            g = P0.groupby("idn").agg(titulo=("titulo", "last"), status=("status", lambda s: "Ativa" if (s == "Ativa").any() else str(s.iloc[-1])),
                                      vendas=("vendas", "sum"), uni=("uni", "sum"), rec=("rec", "sum"), vis=("vis", "sum"))
            ge = P0[P0.ean != ""].sort_values("rec").groupby("idn").agg(ean=("ean", "last"), ean_origem=("ean_origem", "last"))
            g = g.join(ge)
            sit = P0.sort_values("rec").groupby("idn").ean_situacao.last()
            g["ean_situacao"] = sit
            partes.append(g.add_suffix(suf))
        if not partes:
            U = pd.DataFrame(columns=["titulo", "status", "vendas", "uni", "rec", "vis", "ean", "ean_origem", "ean_situacao"])
        else:
            U = partes[0] if len(partes) == 1 else partes[0].join(partes[1], how="outer")
            if "titulo" not in U and "titulo_ano" in U:
                for c in ("titulo", "status", "ean", "ean_origem", "ean_situacao"):
                    U[c] = U.get(c + "_ano")
                for c in ("vendas", "uni", "rec", "vis"):
                    U[c] = 0.0
            if "titulo_ano" in U:
                for c in ("titulo", "status", "ean", "ean_origem", "ean_situacao"):
                    U[c] = U[c].where(U[c].notna(), U[c + "_ano"])
        for c in ("vendas", "uni", "rec", "vis", "rec_ano", "uni_ano", "vendas_ano"):
            if c not in U:
                U[c] = 0.0
            U[c] = pd.to_numeric(U[c], errors="coerce").fillna(0.0)
        for c in ("titulo", "status", "ean", "ean_origem", "ean_situacao"):
            U[c] = U[c].fillna("") if c in U else ""
        U = U[["titulo", "status", "vendas", "uni", "rec", "vis", "ean", "ean_origem", "ean_situacao", "rec_ano", "uni_ano", "vendas_ano"]]
        # anúncio só nas vendas do ML ou só com algo informado
        from . import ads_base as AB

        V = AB.vendas(ctx)
        extra = set(CD.por_anuncio(getattr(ctx, "cadastro", None) or {}))
        if V is not None and len(V):
            extra |= set(V.idn[V.idn != ""])
        novos = sorted(extra - set(U.index))
        if novos:
            tit = V.drop_duplicates("idn").set_index("idn").titulo if V is not None else pd.Series(dtype=str)
            add = pd.DataFrame(dict(titulo=[str(tit.get(i, "")) for i in novos], status="", vendas=0.0, uni=0.0, rec=0.0, vis=0.0, ean="", ean_origem="",
                                    ean_situacao="", rec_ano=0.0, uni_ano=0.0, vendas_ano=0.0), index=novos)
            U = pd.concat([U, add])
        # fica quem vendeu no ano ou no período, gastou em Ads, aparece nas vendas do ML ou tem algo informado
        ativos = set(extra) | set(_ads(ctx))
        U = U[(U.rec > 0) | (U.rec_ano > 0) | U.index.isin(ativos)]
        a2e = AB.anuncio_ean(ctx)
        sem = U.ean == ""
        U.loc[sem, "ean"] = [a2e.get(i, "") for i in U.index[sem]]
        U.loc[sem & (U.ean != ""), "ean_origem"] = "vendas do ML"
        U.index.name = "idn"
        return U.reset_index()
    return _memo(ctx, "universo", f)


def _ads(ctx) -> dict[str, dict]:
    def f():
        aa = ctx.ds("ads_anuncio")
        if aa is None or aa.df is None or aa.df.empty:
            return {}
        df = aa.df if "camp" in aa.df else aa.df.assign(camp="")
        g = df.groupby(["idn", "camp"]).agg(inv=("inv", "sum"), rec=("rec", "sum")).reset_index().sort_values("inv")
        out = {}
        for i, h in g.groupby("idn"):
            out[i] = dict(inv=float(h.inv.sum()), rec_ads=float(h.rec.sum()), campanha=str(h.camp.iloc[-1]), campanhas=int(len(h)))
        return out
    return _memo(ctx, "ads", f)


def _vendas_idn(ctx) -> dict[str, dict]:
    """Tipo, entrega e preço do anúncio nas vendas do ML (entregues)."""
    def f():
        VM = VML.medidas(ctx)
        if not VM:
            return {}
        d = VM["d"]
        E = d[(d.grupo == "entregue") & (d.idn != "")]
        if not len(E):
            return {}

        def comum(c: str) -> dict:
            x = E[E[c] != ""].groupby(["idn", c]).size().reset_index(name="n").sort_values("n")
            return x.drop_duplicates("idn", keep="last").set_index("idn")[c].to_dict()
        tp, en = comum("tipo"), comum("entrega")
        g = E.groupby("idn").agg(rec=("rec", "sum"), uni=("unidades", "sum"), n=("rec", "size"))
        return {i: dict(tipo=tp.get(i, ""), entrega=en.get(i, ""), preco=(r.rec / r.uni) if r.uni else None, n=int(r.n)) for i, r in g.iterrows()}
    return _memo(ctx, "vend_idn", f)


def linhas(ctx) -> pd.DataFrame:
    """Uma linha por anúncio com composição, custo do produto por unidade vendida, fonte, o que falta e a margem antes do Ads."""
    def f():
        from . import ads_base as AB
        from . import custos as CU
        from .tab_sku import _tarifa, _por_venda

        U = _universo(ctx).copy()
        if U.empty:
            return U
        cad = getattr(ctx, "cadastro", None) or {}
        man_a, cad_p = CD.por_anuncio(cad), CD.mapa(cad)
        CE, CERP, ADS, VI = custo_ean(ctx), composicao_erp(ctx), _ads(ctx), _vendas_idn(ctx)
        try:
            EL = CU.elos(ctx)
            T = CU.tabela(ctx)
        except Exception:
            EL, T = {}, None
        VM = VML.medidas(ctx)
        P = ctx.P
        custo_marca = {k: float(v) for k, v in (AB.config(ctx).get("custo_pct") or {}).items() if v is not None}
        tipo_padrao = "Clássico" if P.values.get("tp_tipo_padrao") == "classico" else "Premium"
        imposto, outros = P.pct("imposto_pct"), P.pct("outros_var_pct")
        rows = []
        for r in U.itertuples(index=False):
            i, ean = r.idn, r.ean
            m_a = man_a.get(i) or {}
            vi = VI.get(i) or {}
            preco = (r.rec / r.uni) if r.uni > 0 else (r.rec_ano / r.uni_ano) if r.uni_ano > 0 else vi.get("preco")
            # composição
            if m_a.get("comp"):
                comp, comp_fonte = m_a["comp"], "informada"
            elif i in CERP:
                x = CERP[i]
                comp, comp_fonte = x["comp"], f"pedidos do ERP ({x['n']} de {x['total']} vendas)"
            elif i in EL and EL[i].get("i") is not None and T is not None:
                comp, comp_fonte = [[str(T["df"].iloc[EL[i]["i"]].ean), 1.0]], "ligação com a tabela do fornecedor"
            elif ean:
                comp, comp_fonte = [[ean, 1.0]], "EAN do anúncio (1 unidade)"
            else:
                comp, comp_fonte = [], ""
            kit_t = kit_no_titulo(r.titulo)
            sinal_kit = bool(kit_t and comp and comp_fonte.startswith("EAN do anúncio"))
            # custo do produto por unidade vendida
            faltam = [e for e, _ in comp if e not in CE]
            fontes = sorted({CE[e]["fonte"] for e, _ in comp if e in CE})
            marca = AB.marca_do_anuncio(ctx, i)[0]
            if m_a.get("custo_unit") is not None:
                custo, fonte = float(m_a["custo_unit"]), "informado para o anúncio"
            elif comp and not faltam:
                custo = sum(CE[e]["custo"] * q for e, q in comp)
                fonte = ("composição × " if len(comp) > 1 or comp[0][1] != 1 else "") + " + ".join(fontes)
            elif marca in custo_marca and preco:
                custo, fonte = custo_marca[marca] / 100 * preco, f"custo médio da marca ({B.n(custo_marca[marca], 0)}% do preço)"
            else:
                custo, fonte = None, ""
            if custo is None:
                conf = ""
            elif fonte.startswith(("informado", "composição × informado", "arquivo")) and not any("líquido" in x or "atacado" in x for x in fontes):
                conf = "alta"
            elif "marca" in fonte or "líquido" in fonte:
                conf = "baixa"
            else:
                conf = "média"
            # o que vai sobre o preço
            tipo = (cad_p.get(ean) or {}).get("tipo") or vi.get("tipo") or tipo_padrao
            mvm, mfonte = VML.taxa_do_produto(VM, ean, preco)
            tar, _ = _tarifa(P, tipo if tipo in ("Clássico", "Premium") else tipo_padrao)
            if mvm and mvm.get("tarifa") is not None:
                tar = float(mvm["tarifa"])
            emb_c = m_a.get("embalagem_venda")
            if emb_c is None and len(comp) == 1:
                emb_c = (cad_p.get(comp[0][0]) or {}).get("embalagem_venda")
            emb, emb_fonte = _por_venda(emb_c, P, "custo_fixo_unit", "tp_outros_unit")
            if mvm and mvm.get("frete") is not None:
                frete, frete_fonte = float(mvm["frete"]), mfonte
            else:
                frete, frete_fonte = _por_venda((cad_p.get(ean) or {}).get("frete_venda"), P, "frete_unit", "tp_custo_ml_unit")
            outros_m = float(mvm.get("outros") or 0.0) if mvm else 0.0
            margem = m = roas_eq = None
            if custo is not None and preco and tar is not None and frete is not None and emb is not None:
                margem = preco - custo - emb - frete - preco * (tar + imposto + outros + outros_m)
                m = margem / preco
                roas_eq = (1 / m) if m > 0 else None
            ad = ADS.get(i) or {}
            rows.append(dict(idn=i, titulo=str(r.titulo or ""), marca=marca, status=str(r.status or ""), tipo=tipo, entrega=vi.get("entrega", ""),
                             preco=preco, vendas=float(r.vendas), uni=float(r.uni), rec=float(r.rec), rec_ano=float(r.rec_ano),
                             inv=ad.get("inv", 0.0), campanha=ad.get("campanha", ""), ean=ean, ean_origem=r.ean_origem, ean_situacao=r.ean_situacao,
                             comp=comp, comp_txt=CD.composicao_txt(comp), comp_fonte=comp_fonte, kit_titulo=kit_t, sinal_kit=sinal_kit,
                             custo=custo, fonte=fonte, conf=conf, faltam=faltam, tarifa=tar, frete=frete, frete_fonte=frete_fonte, emb=emb, emb_fonte=emb_fonte,
                             margem=margem, m=m, roas_eq=roas_eq, informado=bool(m_a)))
        L = pd.DataFrame(rows)
        return L.sort_values(["rec", "rec_ano"], ascending=False).reset_index(drop=True)
    return _memo(ctx, "linhas", f)


def custo_por_anuncio(ctx) -> dict[str, dict]:
    """Número do anúncio → {custo, fonte, conf}: o custo do produto por unidade vendida, para quem calcula lucro (tab_sku)."""
    L = linhas(ctx)
    if L.empty:
        return {}
    c = L[L.custo.notna()]
    return {i: dict(custo=float(x), fonte=f, conf=k) for i, x, f, k in zip(c.idn, c.custo, c.fonte, c.conf)}


# ------------------------------------------------------------------ produtos (EAN) que destravam mais faturamento
def produtos(ctx) -> pd.DataFrame:
    """EANs usados pelos anúncios, com o faturamento do período que depende de cada um e o custo que o app tem."""
    def f():
        L = linhas(ctx)
        CE = custo_ean(ctx)
        dep: dict[str, dict] = {}
        for r in L.itertuples(index=False):
            for e, q in r.comp:
                x = dep.setdefault(e, dict(rec=0.0, rec_ano=0.0, anuncios=0, kits=0, rec_sem=0.0))
                x["rec"] += r.rec
                x["rec_ano"] += r.rec_ano
                x["anuncios"] += 1
                x["kits"] += int(len(r.comp) > 1 or q != 1)
                if pd.isna(r.custo) or str(r.fonte).startswith("custo médio da marca"):
                    x["rec_sem"] += r.rec
        info: dict[str, dict] = {}
        from .tab_oportunidades import _grupos_pedidos

        gp = _grupos_pedidos(ctx)
        if gp is not None:
            G = gp[0]
            info = {e: dict(descricao=d, fornecedor=s, codigo=c, estoque=es, qtde=q, preco=p) for e, d, s, c, es, q, p in
                    zip(G.ean, G.descricao, G.marca_erp, G.codigos, G.estoque, G.qtde, G.preco)}
        tab = _tabela_por_ean(ctx)
        cad = CD.mapa(getattr(ctx, "cadastro", None) or {})
        from . import ads_base as AB

        M = AB.marcas(ctx)
        tit = {}
        for r in L.itertuples(index=False):
            for e, _ in r.comp:
                tit.setdefault(e, r.titulo)
        rows = []
        for e in set(dep) | set(cad):
            x, inf, t, c, ce = dep.get(e, {}), info.get(e, {}), tab.get(e, {}), cad.get(e, {}), CE.get(e) or {}
            rows.append(dict(ean=e, descricao=inf.get("descricao") or t.get("desc") or tit.get(e, ""), marca=(M.get(e) or {}).get("marca", "Pendente"),
                             fornecedor=inf.get("fornecedor", ""), codigo=inf.get("codigo", "") or c.get("codigo_erp", ""), estoque=inf.get("estoque"),
                             qtde90=inf.get("qtde"), preco_erp=inf.get("preco"), anuncios=x.get("anuncios", 0), kits=x.get("kits", 0),
                             rec=x.get("rec", 0.0), rec_ano=x.get("rec_ano", 0.0), rec_sem=x.get("rec_sem", 0.0),
                             tab_S=t.get("S"), tab_liq=t.get("liquido"), tab_atac=t.get("atacado"),
                             custo=ce.get("custo"), fonte=ce.get("fonte", ""), sugestao=ce.get("sugestao"), sugestao_fonte=ce.get("sugestao_fonte", ""),
                             custo_inf=c.get("custo_unitario"), emb_inf=c.get("embalagem_venda"), marca_inf=c.get("marca", ""), obs=c.get("obs", "")))
        P = pd.DataFrame(rows)
        if P.empty:
            return P
        return P.sort_values(["rec_sem", "rec", "rec_ano"], ascending=False).reset_index(drop=True)
    return _memo(ctx, "produtos", f)


def resumo(ctx) -> dict:
    L = linhas(ctx)
    if L.empty:
        return dict(anuncios=0)
    rec = float(L.rec.sum())
    com = L.custo.notna()
    marca = L.fonte.str.startswith("custo médio da marca")
    forte = com & ~marca & (L.conf != "baixa")
    P = produtos(ctx)
    falta = P[(P.custo.isna()) & (P.rec > 0)].sort_values("rec_sem", ascending=False) if len(P) else P
    alvo = 0.8 * float(L.loc[~com | marca, "rec"].sum())
    n80 = int((falta.rec_sem.cumsum() < alvo).sum() + 1) if len(falta) and alvo > 0 else 0
    return dict(anuncios=int(len(L)), com_venda=int((L.rec > 0).sum()), rec=rec, rec_com=float(L.loc[com, "rec"].sum()), rec_forte=float(L.loc[forte, "rec"].sum()),
                rec_marca=float(L.loc[marca, "rec"].sum()), cob=(float(L.loc[com, "rec"].sum()) / rec) if rec else None,
                cob_forte=(float(L.loc[forte, "rec"].sum()) / rec) if rec else None,
                kits=int(sum(1 for c, f in zip(L.comp, L.comp_fonte) if f.startswith("pedidos do ERP") and (len(c) > 1 or c[0][1] != 1))),
                comp_erp=int(L.comp_fonte.str.startswith("pedidos do ERP").sum()), sem_comp=int(((L.comp_txt == "") & (L.rec > 0)).sum()),
                rec_sem_comp=float(L.loc[L.comp_txt == "", "rec"].sum()), eans_falta=int(len(falta)), n80=min(n80, int(len(falta))),
                sinal_kit=int((L.sinal_kit & (L.rec > 0)).sum()), informados=int(L.informado.sum()))


# ------------------------------------------------------------------ planilha para baixar e preencher
def planilha(ctx) -> bytes:
    from openpyxl import Workbook
    from openpyxl.comments import Comment
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    L, P = linhas(ctx), produtos(ctx)
    cad = getattr(ctx, "cadastro", None) or {}
    man_a = CD.por_anuncio(cad)
    wb = Workbook()
    F = Font(name="Arial", size=10)
    FB = Font(name="Arial", size=10, bold=True)
    AMARELO = PatternFill("solid", fgColor="FFF2CC")
    CINZA = PatternFill("solid", fgColor="EDEDED")

    ws = wb.active
    ws.title = LER_PRIMEIRO
    textos = [
        ("Base de custos — preencha as colunas amarelas e envie de volta em Dados › Enviar planilhas (ou na tela Base de custos).", True),
        ("", False),
        ("Como o app calcula o custo de uma venda", True),
        ("1. Você informa o custo de 1 unidade de cada produto (EAN) na aba “Produtos (EAN)”. Um custo serve para todos os anúncios e kits que usam o produto.", False),
        ("2. Cada anúncio é feito de um ou mais produtos (composição). O app já encontra a composição: pelos pedidos do ERP casados com as vendas do ML "
         "(é assim que os kits aparecem), pela ligação com a tabela do fornecedor ou pelo EAN do anúncio (1 unidade).", False),
        ("3. Custo do anúncio por unidade vendida = soma de (custo do EAN × quantidade). Sem isso, o app usa o custo médio da marca (% do preço) do Orçamento.", False),
        ("", False),
        ("O que preencher", True),
        ("Aba Produtos (EAN): Custo unitário (R$) é o que você paga por 1 unidade (nota fiscal, sem frete de venda). Comece pelas primeiras linhas: "
         "elas estão ordenadas pelo faturamento que fica sem custo.", False),
        ("Aba Anúncios: só preencha quando a composição encontrada estiver errada ou vazia. Formato: 7891234567895 x2 + 7899999999999 (EAN x quantidade). "
         "“Seu custo por unidade vendida” substitui o cálculo (use para revenda fora do ERP).", False),
        ("Embalagem por venda: o que você gasta de embalagem e etiqueta por venda. Vazio usa a premissa geral.", False),
        ("", False),
        ("Regras da volta", True),
        ("As colunas cinzas são uma foto do app no momento em que a planilha foi gerada: o app não as lê.", False),
        ("Nas linhas que voltarem, o que estiver nas colunas amarelas substitui o que está salvo, inclusive célula vazia (apaga). Linha apagada da planilha não muda nada.", False),
        ("Use sempre a planilha baixada por último: uma planilha antiga desfaz o que você mudou no app depois.", False),
    ]
    for t, b in textos:
        ws.append([t])
        ws.cell(ws.max_row, 1).font = FB if b else F
        ws.cell(ws.max_row, 1).alignment = Alignment(wrap_text=True, vertical="top")
    ws.column_dimensions["A"].width = 140

    def aba(nome, cab, entradas, dados, larg, fmts, notas):
        w = wb.create_sheet(nome)
        w.append(cab)
        for j, c in enumerate(w[1], 1):
            c.font = FB
            c.alignment = Alignment(wrap_text=True, vertical="top")
            c.fill = AMARELO if cab[j - 1] in entradas else CINZA
            if cab[j - 1] in notas:
                c.comment = Comment(notas[cab[j - 1]], "app")
        for row in dados:
            w.append(row)
        for j, (lg, fm) in enumerate(zip(larg, fmts), 1):
            w.column_dimensions[get_column_letter(j)].width = lg
            if fm:
                for (c,) in w.iter_rows(min_row=2, min_col=j, max_col=j):
                    c.number_format = fm
        for row in w.iter_rows(min_row=2):
            for c in row:
                c.font = F
                if w.cell(1, c.column).value in entradas:
                    c.fill = AMARELO
        w.freeze_panes = "B2"
        w.auto_filter.ref = w.dimensions
        w.row_dimensions[1].height = 42
        return w

    BRL, PCT, X = '#,##0.00;-#,##0.00;"-"', '0.0%;-0.0%;"-"', '0.0"x";-0.0"x";"-"'
    cab_p = ["EAN", "Descrição", "Marca no app", "Fornecedor no ERP", "Código no ERP", "Estoque (ERP)", "Preço médio no ERP (R$)", "Unidades vendidas 90 dias (todos os canais)",
             "Anúncios do ML que usam", "Em kits", "Faturamento do mês que depende do custo (R$)", "Faturamento no ano (R$)", "Tabela: varejo pretendido (R$)",
             "Tabela: líquido (R$)", "Tabela: atacado (R$)", "Custo que o app usa hoje (R$)", "Fonte do custo", *IN_P]
    dp = []
    for r in P.itertuples(index=False):
        dp.append([r.ean, r.descricao, r.marca, r.fornecedor, r.codigo, r.estoque, r.preco_erp, r.qtde90, r.anuncios, r.kits, round(r.rec_sem, 2), round(r.rec_ano, 2),
                   r.tab_S, r.tab_liq, r.tab_atac, r.custo, r.fonte, r.custo_inf, r.emb_inf, r.marca_inf, r.obs])
    aba(ABA_PRODUTOS, cab_p, set(IN_P), dp, [15, 48, 14, 18, 14, 10, 12, 14, 10, 8, 16, 14, 12, 12, 12, 12, 30, 14, 14, 14, 30],
        [None, None, None, None, None, "#,##0", BRL, "#,##0", "#,##0", "#,##0", BRL, BRL, BRL, BRL, BRL, BRL, None, BRL, BRL, None, None],
        {"Custo unitário (R$)": "Custo de compra de 1 unidade (nota fiscal). Vale para todos os anúncios e kits que usam este EAN.",
         "Faturamento do mês que depende do custo (R$)": "Faturamento do período das publicações dos anúncios que ficam sem custo próprio enquanto este EAN não tiver custo.",
         "Tabela: líquido (R$)": "Varejo pretendido × (1 − percentuais da tabela): o máximo que a tabela deixa para pagar o produto. O app usa quando não há atacado nem custo informado."})
    cab_a = ["Número do anúncio", "Título", "Marca", "Tipo", "Situação", "Preço médio (R$)", "Vendas no período", "Unidades no período", "Faturamento do período (R$)",
             "Faturamento no ano (R$)", "Gasto em Ads no período (R$)", "Campanha principal", "EAN do anúncio", "Composição encontrada", "De onde veio a composição",
             "Título sugere kit de", "Custo calculado pelo app (R$)", "Fonte do custo", "Falta custo dos EANs", "Margem antes do Ads", "ROAS de empate", *IN_A]
    da = []
    for r in L.itertuples(index=False):
        m_a = man_a.get(r.idn) or {}
        da.append([r.idn, r.titulo, r.marca, r.tipo, r.status, r.preco, r.vendas, r.uni, round(r.rec, 2), round(r.rec_ano, 2), round(r.inv, 2), r.campanha, r.ean,
                   r.comp_txt, r.comp_fonte, r.kit_titulo, r.custo, r.fonte, ", ".join(r.faltam), r.m, r.roas_eq,
                   CD.composicao_txt(m_a.get("comp")), m_a.get("custo_unit"), m_a.get("embalagem_venda"), m_a.get("obs", "")])
    aba(ABA_ANUNCIOS, cab_a, set(IN_A), da, [14, 52, 12, 10, 10, 11, 9, 9, 14, 14, 12, 24, 15, 32, 26, 9, 12, 30, 26, 10, 9, 32, 14, 14, 28],
        [None, None, None, None, None, BRL, "#,##0", "#,##0", BRL, BRL, BRL, None, None, None, None, "0", BRL, None, None, PCT, X, None, BRL, BRL, None],
        {"Composição (EAN x quantidade)": "Só se a encontrada estiver errada ou vazia. Ex.: 7891234567895 x2 + 7899999999999",
         "Seu custo por unidade vendida (R$)": "Substitui o cálculo pela composição. Use para anúncio sem produto no ERP (revenda).",
         "Margem antes do Ads": "(preço − custo − embalagem − frete − tarifa − imposto − outros) ÷ preço, por unidade vendida."})
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


# ------------------------------------------------------------------ planilha preenchida de volta
def e_base(sheets) -> bool:
    """A planilha é a base de custos do app: aba Anúncios com a coluna de composição, ou aba Produtos (EAN) com a de custo unitário."""
    for n, rows in sheets:
        if n == ABA_ANUNCIOS and _achar_cab(rows, "numero do anuncio", key(IN_A[0])) >= 0:
            return True
        if n == ABA_PRODUTOS and _achar_cab(rows, "ean", key(IN_P[0])) >= 0:
            return True
    return False


def _achar_cab(rows, *ks) -> int:
    for j, r in enumerate(rows[:10]):
        kk = [key(x) for x in r]
        if all(k in kk for k in ks):
            return j
    return -1


def _vazio(v) -> bool:
    return v is None or (isinstance(v, float) and math.isnan(v)) or (isinstance(v, str) and not v.strip())


def aplicar(sheets, atual: dict | None) -> tuple[dict, dict]:
    """Lê a planilha preenchida e devolve (cadastro novo, resumo). Linha com erro é pulada e aparece no resumo."""
    atual = atual or {}
    prods = {p["ean"]: dict(p) for p in atual.get("produtos", [])}
    anus = {k: dict(v) for k, v in (atual.get("anuncios") or {}).items()}
    res = dict(produtos=0, anuncios=0, custos=0, composicoes=0, apagados=0, erros=[])
    for nome, rows in sheets:
        if nome == ABA_PRODUTOS:
            h = _achar_cab(rows, "ean", key(IN_P[0]))
            if h < 0:
                continue
            kk = [key(x) for x in rows[h]]
            ix = {c: kk.index(key(c)) for c in ("EAN", *IN_P) if key(c) in kk}
            for n, r in enumerate(rows[h + 1:], h + 2):
                cel = lambda c: r[ix[c]] if c in ix and ix[c] < len(r) else None
                e = re.sub(r"\D", "", str(cel("EAN") or "").replace(".0", "")) if not _vazio(cel("EAN")) else ""
                if not e:
                    continue
                antes = prods.get(e, dict(ean=e))
                novo = dict(antes, custo_unitario=cel(IN_P[0]), embalagem_venda=cel(IN_P[1]), marca=cel(IN_P[2]) or "", obs=cel(IN_P[3]) or "")
                try:
                    p = CD.normaliza_produto(novo)
                except ValueError as ex:
                    res["erros"].append(f"Produtos, linha {n}: {ex}")
                    continue
                mudou = any((p.get(k) or None) != (antes.get(k) or None) for k in ("custo_unitario", "embalagem_venda", "marca", "obs"))
                if mudou:
                    res["produtos"] += 1
                    res["custos"] += int(p.get("custo_unitario") is not None and p.get("custo_unitario") != antes.get("custo_unitario"))
                    res["apagados"] += sum(1 for k in ("custo_unitario", "embalagem_venda") if antes.get(k) is not None and p.get(k) is None)
                prods[e] = p
        elif nome == ABA_ANUNCIOS:
            h = _achar_cab(rows, "numero do anuncio", key(IN_A[0]))
            if h < 0:
                continue
            kk = [key(x) for x in rows[h]]
            ix = {c: kk.index(key(c)) for c in ("Número do anúncio", *IN_A) if key(c) in kk}
            for n, r in enumerate(rows[h + 1:], h + 2):
                cel = lambda c: r[ix[c]] if c in ix and ix[c] < len(r) else None
                i = idn(cel("Número do anúncio"))
                if not i:
                    continue
                antes = anus.get(i) or dict(comp=[], custo_unit=None, embalagem_venda=None, obs="")
                try:
                    _, a = CD.normaliza_anuncio(i, dict(comp=cel(IN_A[0]), custo_unit=cel(IN_A[1]), embalagem_venda=cel(IN_A[2]), obs=cel(IN_A[3]) or ""))
                except ValueError as ex:
                    res["erros"].append(f"Anúncios, linha {n}: {ex}")
                    continue
                if a != antes:
                    res["anuncios"] += 1
                    res["composicoes"] += int(bool(a["comp"]) and a["comp"] != antes.get("comp"))
                    res["apagados"] += int(bool(antes.get("comp")) and not a["comp"]) + int(antes.get("custo_unit") is not None and a["custo_unit"] is None)
                anus[i] = a
    novo = dict(produtos=list(prods.values()), anuncios_ean=atual.get("anuncios_ean", {}), anuncios=anus)
    return CD.normaliza(novo), res
