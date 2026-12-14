"""Base única de Ads: gasto, receita de Ads e faturamento de todas as planilhas, com uma definição só para todas as telas.

Definições (as mesmas em qualquer tela)
    Faturamento     = vendas brutas do período, antes de cancelamentos e devoluções (como o Mercado Livre e o ERP mostram)
    Gasto           = investimento em Ads no período
    Receita de Ads  = vendas que o canal atribui aos anúncios (diretas + indiretas no Mercado Livre)
    ACOS  = gasto ÷ receita de Ads          ROAS      = receita de Ads ÷ gasto
    TACOS = gasto ÷ faturamento             % por Ads = receita de Ads ÷ faturamento
Gasto e faturamento sempre nos mesmos dias. Base que não cobre o período inteiro dá o número só dos dias cobertos e diz quais.

De onde vem cada número
    Mercado Livre, conta inteira
        gasto e receita de Ads: Anúncios patrocinados quando o relatório é do período inteiro; senão Campanhas (semana repartida por dia)
        faturamento: Desempenho dos produtos por mês (mês inteiro) ou por dia; sem eles, Vendas (exportação)
    Mercado Livre, por marca e por produto
        gasto e receita de Ads: Anúncios patrocinados, anúncio → EAN → marca; sem ele, Campanhas, pela marca escrita no nome da campanha
        faturamento: Vendas (exportação), EAN → marca; sem ela, Desempenho das publicações
    Shopee, Amazon e outros canais
        faturamento: pedidos do ERP; gasto e receita de Ads: informados na grade do Orçamento (o app não lê relatório desses canais)

Marca do produto (EAN), nesta ordem, e só por dado, nunca por semelhança de nome de produto:
    1. informada no Cadastro de produtos
    2. fornecedor do EAN no ERP, ligado à marca pela lista de fornecedores do Orçamento
    3. marca escrita no nome da campanha onde o anúncio está (ex.: "Opeco [A]")
    4. pedido do ERP casado com a venda do ML: mesmo dia, mesmo valor, um para um nas duas bases (acerta 99% onde dá para conferir)
    5. Pendente, com o motivo
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any, Callable

import pandas as pd

from . import cadastro as CD
from . import vendas_ml as VML
from .stats import div

ML = "Mercado Livre"
ML2 = "Mercado Livre 02"
FOLGA = pd.Timedelta(days=1)

# o que exportar quando uma base falta (tipo → planilha, onde, período); o texto completo está no guia de planilhas
EXPORTAR = {
    "ads_anuncio": ("Anúncios patrocinados", "Mercado Ads › Relatórios › Anúncios patrocinados"),
    "campanhas": ("Campanhas por espaço de publicidade", "Mercado Ads › relatório de campanhas, por semana"),
    "conta_mes": ("Desempenho dos produtos, por mês", "Métricas › Desempenho dos produtos, visão por mês"),
    "conta_dia": ("Desempenho dos produtos, por dia", "Métricas › Desempenho dos produtos, visão por dia"),
    "vendas_ml": ("Vendas (exportação do painel)", "Vendas › baixar as vendas do período (Excel)"),
    "publicacoes": ("Desempenho das publicações", "Métricas › Desempenho das publicações"),
    "pedidos": ("Administração de pedidos do ERP", "ERP › Administração de pedidos › exportar"),
}


# ------------------------------------------------------------------ utilidades
def _memo(ctx, key, fn: Callable[[], Any]):
    m = ctx.__dict__.setdefault("_ads_memo", {})
    if key not in m:
        m[key] = fn()
    return m[key]


def _txt(s: Any) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _ts(x: Any) -> pd.Timestamp | None:
    if x is None or (isinstance(x, float) and x != x) or str(x).strip() == "":
        return None
    return pd.Timestamp(str(x)[:10])


def _dt(x: Any) -> str:
    t = _ts(x)
    return t.strftime("%d/%m") if t is not None else "—"


def mes_limites(mes: str) -> tuple[pd.Timestamp, pd.Timestamp]:
    p = pd.Period(mes, "M")
    return p.start_time.normalize(), p.end_time.normalize()


def mes_txt(mes: str) -> str:
    nomes = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]
    p = pd.Period(mes, "M")
    return f"{nomes[p.month - 1]}/{p.year}"


def _cobre(de_b, ate_b, de, ate) -> bool:
    """A base [de_b, ate_b] cobre o período [de, ate], com 1 dia de folga em cada ponta."""
    return de_b is not None and ate_b is not None and de_b <= de + FOLGA and ate_b >= ate - FOLGA


def _igual(de_b, ate_b, de, ate) -> bool:
    return de_b is not None and ate_b is not None and abs(de_b - de) <= FOLGA and abs(ate_b - ate) <= FOLGA


def indicadores(gasto: float | None, rec_ads: float | None, fat: float | None) -> dict:
    return dict(acos=div(gasto, rec_ads) if gasto is not None and rec_ads else None,
                tacos=div(gasto, fat) if gasto is not None and fat else None,
                roas=div(rec_ads, gasto) if rec_ads is not None and gasto else None,
                share=div(rec_ads, fat) if rec_ads is not None and fat else None)


def falta(tipo: str, quando: str = "") -> dict:
    """Uma base do Mercado Livre que falta: o que exportar e de onde."""
    nome, onde = EXPORTAR.get(tipo, (tipo, ""))
    return dict(tipo="Exportar do canal", base=tipo, texto=f"Exporte “{nome}”{(' ' + quando) if quando else ''} ({onde})")


def manual(texto: str, onde: str) -> dict:
    return dict(tipo="Campo manual", base="", texto=f"{texto} ({onde})")


# ------------------------------------------------------------------ marcas
def config(ctx) -> dict:
    from . import tab_orcamento as O
    return _memo(ctx, "cfg", lambda: O.salvo(ctx))


def _regras(ctx) -> tuple[dict, dict]:
    def f():
        d = config(ctx)
        nomes = {_txt(m["nome"]): m["nome"] for m in d.get("marcas", [])}
        forn = {_txt(x): m["nome"] for m in d.get("marcas", []) for x in m.get("fornecedores", []) if _txt(x)}
        return nomes, forn
    return _memo(ctx, "regras", f)


def marca_no_texto(ctx, texto: Any) -> str:
    """Marca escrita num nome de campanha: o nome da marca ou de um fornecedor dela, como palavra inteira. Duas marcas: nenhuma."""
    nomes, forn = _regras(ctx)
    t = f" {_txt(texto)} "
    achou = {m for k, m in list(nomes.items()) + list(forn.items()) if k and f" {k} " in t}
    return next(iter(achou)) if len(achou) == 1 else ""


def marca_do_fornecedor(ctx, seller: Any) -> str:
    nomes, forn = _regras(ctx)
    k = _txt(seller)
    return forn.get(k) or nomes.get(k) or ""


def marca_digitada(ctx, s: Any) -> str:
    """Marca informada no cadastro: vira a marca do Orçamento se o texto for o nome dela ou de um fornecedor; senão fica como foi digitada."""
    return marca_do_fornecedor(ctx, s) or str(s).strip()


def anuncio_ean(ctx) -> dict[str, str]:
    """Número do anúncio → EAN, pelas publicações (do período e do ano) e pelas vendas; o EAN informado no cadastro vale sobre o relatório."""
    def f():
        from .tab_sku import _prepara
        out: dict[str, str] = {}
        man = CD.ean_dos_anuncios(getattr(ctx, "cadastro", None) or {})
        for t in ("publicacoes", "publicacoes_hist"):
            pub = ctx.ds(t)
            if pub is not None and pub.df is not None and not pub.df.empty and "sku" in pub.df:
                P0 = _prepara(pub.df, man)
                com = P0[P0.ean != ""]
                for i, e in com.sort_values("rec").groupby("idn").ean.last().items():
                    out.setdefault(i, e)
        VL = vendas(ctx)
        if VL is not None:
            for i, e in VL[VL.ean != ""].drop_duplicates("idn").set_index("idn").ean.items():
                out.setdefault(i, e)
        out.update({i: e for i, e in man.items()})
        return out
    return _memo(ctx, "a2e", f)


def vendas(ctx) -> pd.DataFrame | None:
    """Linhas da exportação de vendas do ML, com EAN e dia."""
    def f():
        L = VML.linhas(ctx)
        if L is None:
            return None
        L = L.copy()
        for c, v in (("publicidade", False), ("venda", ""), ("idn", ""), ("titulo", ""), ("unidades", 0.0)):
            if c not in L:
                L[c] = v
        L["publicidade"] = L.publicidade.fillna(False).astype(bool)
        L["dia"] = pd.to_datetime(L.data, errors="coerce").dt.normalize()
        return L
    return _memo(ctx, "vendas", f)


def _pedidos(ctx) -> pd.DataFrame | None:
    def f():
        pe = ctx.ds("pedidos")
        if pe is None or pe.df is None or pe.df.empty:
            return None
        from .tab_orcamento import canal_grupo
        d = pe.df[pe.df.data.notna()].copy()
        for c, v in (("pedido", ""), ("seller", ""), ("ean", ""), ("qtde", 0.0), ("total", 0.0), ("canal", "")):
            if c not in d:
                d[c] = v
        d["ean"] = d.ean.fillna("").astype(str)
        d["seller"] = d.seller.fillna("").astype(str)
        d["dia"] = pd.to_datetime(d.data, errors="coerce").dt.normalize()
        d["mes"] = d.data.str[:7]
        d["canal_g"] = [ML2 if canal_grupo(c) == ML and re.search(r"\b0?2\b", str(c)) else canal_grupo(c) for c in d.canal]
        return d
    return _memo(ctx, "pedidos", f)


def _ean_seller(ctx) -> dict[str, str]:
    def f():
        d = _pedidos(ctx)
        if d is None:
            return {}
        s = d[d.ean != ""].groupby(["ean", "seller"]).size().reset_index(name="n").sort_values("n")
        return s.drop_duplicates("ean", keep="last").set_index("ean").seller.to_dict()
    return _memo(ctx, "e2s", f)


def _campanha_do_anuncio(ctx) -> dict[str, set[str]]:
    """Anúncio → marcas escritas nos nomes das campanhas onde ele aparece (relatório de anúncios patrocinados)."""
    def f():
        aa = ctx.ds("ads_anuncio")
        if aa is None or aa.df is None or aa.df.empty:
            return {}
        out: dict[str, set[str]] = {}
        if "camp" not in aa.df:
            return {}
        for i, c in aa.df[["idn", "camp"]].drop_duplicates().itertuples(index=False):
            m = marca_no_texto(ctx, c)
            if m:
                out.setdefault(i, set()).add(m)
        return out
    return _memo(ctx, "a2camp", f)


def casados(ctx) -> dict:
    """Pedido do ERP (canal Mercado Livre) casado com a venda do ML: mesmo dia, mesmo valor bruto, um para um nas duas bases.
    Devolve EAN da venda → fornecedor (quando todos os casamentos daquele EAN concordam) e a precisão medida onde dá para conferir."""
    def f():
        d, V = _pedidos(ctx), vendas(ctx)
        if d is None or V is None or "pedido" not in d or "venda" not in V or not len(d) or not len(V):
            return dict(e2s={}, precisao=None, conferidos=0, casadas=0)
        E = d[d.canal_g == ML].groupby("pedido").agg(dia=("dia", "first"), tot=("total", "sum"), sellers=("seller", lambda x: tuple(sorted(set(x)))),
                                                     eans=("ean", lambda x: frozenset(x))).reset_index()
        Vg = V.groupby("venda").agg(dia=("dia", "first"), tot=("rec", "sum"), eans=("ean", lambda x: frozenset(x))).reset_index()
        E["k"], Vg["k"] = E.tot.round(2), Vg.tot.round(2)
        E = E[E.groupby(["dia", "k"]).pedido.transform("count") == 1]
        Vg = Vg[Vg.groupby(["dia", "k"]).venda.transform("count") == 1]
        m = Vg.merge(E, on=["dia", "k"], suffixes=("_v", "_e"))
        erp = set(d.ean)
        conf = m[m.eans_v.map(lambda s: bool(s) and all(e in erp for e in s if e))]
        ok = conf.apply(lambda r: set(e for e in r.eans_v if e) <= set(r.eans_e), axis=1) if len(conf) else pd.Series(dtype=bool)
        e2s: dict[str, set] = {}
        for r in m[m.sellers.map(len) == 1].itertuples(index=False):
            for e in r.eans_v:
                if e and e not in erp:
                    e2s.setdefault(e, set()).add(r.sellers[0])
        return dict(e2s={e: next(iter(s)) for e, s in e2s.items() if len(s) == 1}, precisao=float(ok.mean()) if len(ok) else None,
                    conferidos=int(len(ok)), casadas=int(len(m)))
    return _memo(ctx, "casados", f)


def marcas(ctx) -> dict[str, dict]:
    """EAN → marca, de onde ela veio, fornecedor e motivo quando Pendente. Ver a ordem no topo do arquivo."""
    def f():
        cad = {p["ean"]: p.get("marca") for p in (getattr(ctx, "cadastro", None) or {}).get("produtos", []) if p.get("marca")}
        e2s, cas, a2e, camp = _ean_seller(ctx), casados(ctx)["e2s"], anuncio_ean(ctx), _campanha_do_anuncio(ctx)
        e_camp: dict[str, set[str]] = {}
        for i, ms in camp.items():
            e = a2e.get(i)
            if e:
                e_camp.setdefault(e, set()).update(ms)
        V = vendas(ctx)
        eans = set(cad) | set(e2s) | set(cas) | set(e_camp) | set(a2e.values()) | (set(V.ean) if V is not None else set())
        out: dict[str, dict] = {}
        for e in eans:
            if not e:
                continue
            cm = e_camp.get(e, set())
            if e in cad:
                out[e] = dict(marca=marca_digitada(ctx, cad[e]), origem="informada no cadastro", seller=e2s.get(e, ""), motivo="")
                continue
            s = e2s.get(e, "")
            m = marca_do_fornecedor(ctx, s) if s else ""
            if m:
                out[e] = dict(marca=m, origem="fornecedor no ERP", seller=s, motivo="", conflito=next(iter(cm - {m}), "") if len(cm - {m}) == 1 else "")
                continue
            if len(cm) == 1:
                out[e] = dict(marca=next(iter(cm)), origem="nome da campanha", seller=s, motivo="")
                continue
            s2 = cas.get(e, "")
            m2 = marca_do_fornecedor(ctx, s2) if s2 else ""
            if m2:
                out[e] = dict(marca=m2, origem="pedido do ERP casado com a venda", seller=s2, motivo="")
                continue
            sx = s or s2
            if sx:
                motivo = f"fornecedor “{sx}” sem marca"
            elif len(cm) > 1:
                motivo = "em campanhas de marcas diferentes"
            else:
                motivo = "fora do ERP; campanha sem marca no nome"
            out[e] = dict(marca="Pendente", origem="", seller=sx, motivo=motivo)
        return out
    return _memo(ctx, "marcas", f)


def marca_do_anuncio(ctx, i: str) -> tuple[str, str, str]:
    """(marca, origem, motivo) de um anúncio: pela marca do EAN; sem EAN, pela campanha."""
    e = anuncio_ean(ctx).get(i, "")
    if e:
        x = marcas(ctx).get(e) or dict(marca="Pendente", origem="", motivo="EAN sem nenhuma ligação")
        return x["marca"], x["origem"], x.get("motivo", "")
    cm = _campanha_do_anuncio(ctx).get(i, set())
    if len(cm) == 1:
        return next(iter(cm)), "nome da campanha", ""
    return "Pendente", "", "anúncio sem EAN"


# ------------------------------------------------------------------ Mercado Livre: gasto e faturamento por dia
def _camp_dias(ctx) -> pd.DataFrame | None:
    """Campanhas repartidas por dia (o relatório é semanal): dia, campanha, gasto, receita de Ads, vendas."""
    def f():
        ca = ctx.ds("campanhas")
        if ca is None or ca.df is None or ca.df.empty:
            return None
        W = ca.df.groupby(["camp", "de", "ate"]).agg(inv=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum")).reset_index()
        rows = []
        for r in W.itertuples(index=False):
            dias = pd.date_range(r.de, r.ate)
            for d in dias:
                rows.append((d, r.camp, r.inv / len(dias), r.rec / len(dias), r.vendas / len(dias), dias.min(), dias.max()))
        return pd.DataFrame(rows, columns=["dia", "camp", "inv", "rec", "vendas", "w_de", "w_ate"])
    return _memo(ctx, "camp_dias", f)


def _anuncios(ctx) -> dict | None:
    """Relatório de anúncios patrocinados: período e totais por anúncio."""
    def f():
        aa = ctx.ds("ads_anuncio")
        if aa is None or aa.df is None or aa.df.empty:
            return None
        df = aa.df.copy()
        for c, v in (("camp", ""), ("titulo", ""), ("vendas", 0.0), ("rec", 0.0)):
            if c not in df:
                df[c] = v
        de = _ts(aa.meta.get("de") or (df.de.min() if "de" in df else None))
        ate = _ts(aa.meta.get("ate") or (df.ate.max() if "ate" in df else None))
        g = df.groupby("idn").agg(inv=("inv", "sum"), rec=("rec", "sum"), vendas=("vendas", "sum"), titulo=("titulo", "first"),
                                  camp=("camp", lambda x: ", ".join(sorted(set(map(str, x)))))).reset_index()
        return dict(de=de, ate=ate, g=g, inv=float(df.inv.sum()), rec=float(df.rec.sum()), vendas=float(df.vendas.sum()))
    return _memo(ctx, "anuncios", f)


def _fat_fontes(ctx) -> dict:
    """Faturamento da conta: por mês, por dia e pelas vendas exportadas (soma por dia), cada um com o período que cobre."""
    def f():
        out: dict = {}
        cm = ctx.ds("conta_mes")
        if cm is not None and cm.df is not None and not cm.df.empty:
            out["mes"] = cm.df.set_index("k").rec.astype(float).to_dict()
        cd = ctx.ds("conta_dia")
        if cd is not None and cd.df is not None and not cd.df.empty:
            s = cd.df.assign(dia=pd.to_datetime(cd.df.k)).set_index("dia").rec.astype(float)
            out["dia"] = (s, s.index.min(), s.index.max())
        V = vendas(ctx)
        if V is not None and len(V):
            v = ctx.ds("vendas_ml")
            s = V.groupby("dia").rec.sum().astype(float)
            out["vendas"] = (s, _ts(v.meta.get("de")) or s.index.min(), _ts(v.meta.get("ate")) or s.index.max())
        return out
    return _memo(ctx, "fat_fontes", f)


def _mes_inteiro(dias: pd.DatetimeIndex) -> list[str] | None:
    """Meses de calendário inteiros que formam exatamente esses dias, ou None."""
    if not len(dias):
        return None
    meses = sorted({d.strftime("%Y-%m") for d in dias})
    todos = pd.DatetimeIndex([d for m in meses for d in pd.date_range(*mes_limites(m))])
    return meses if len(todos) == len(dias) and (todos == dias).all() else None


def _faturamento_ml(ctx, dias: pd.DatetimeIndex) -> tuple[float | None, str, dict | None]:
    """Faturamento da conta nesses dias, de uma fonte só (misturar fontes no mesmo período daria soma inconsistente)."""
    F = _fat_fontes(ctx)
    meses = _mes_inteiro(dias)
    if meses and "mes" in F and all(m in F["mes"] for m in meses):
        return sum(F["mes"][m] for m in meses), "Desempenho dos produtos por mês", None
    for k, nome in (("dia", "Desempenho dos produtos por dia"), ("vendas", "Vendas (exportação)")):
        if k in F:
            s, de, ate = F[k]
            if _cobre(de, ate, dias.min(), dias.max()):
                return float(s.reindex(dias).fillna(0.0).sum()), nome, None
    q = f"de {_dt(dias.min())} a {_dt(dias.max())}"
    return None, "", falta("conta_dia" if not meses else "conta_mes", q)


def ml_periodo(ctx, de: Any, ate: Any) -> dict:
    """Gasto, receita de Ads e faturamento da conta do ML de `de` a `ate` (inclusive), nos mesmos dias, com a situação de cada número."""
    de, ate = _ts(de), _ts(ate)
    if de is not None and ate is not None:  # período a 1 dia de um mês de calendário (ex.: 31/10 a 30/11) vale como o mês
        meio = de + (ate - de) / 2
        m0, m1 = mes_limites(meio.strftime("%Y-%m"))
        if _igual(de, ate, m0, m1):
            de, ate = m0, m1
    key = ("ml", de, ate)

    def f():
        dias = pd.date_range(de, ate)
        out = dict(de=de, ate=ate, n=len(dias), gasto=None, rec_ads=None, vendas_ads=None, fat=None, fonte_gasto="", fonte_fat="",
                   cob_de=None, cob_ate=None, cob_n=0, repartido=False, status="pendente", nota="", faltas=[])
        A = _anuncios(ctx)
        C = _camp_dias(ctx)
        if A is not None and _igual(A["de"], A["ate"], de, ate):
            out.update(gasto=A["inv"], rec_ads=A["rec"], vendas_ads=A["vendas"], fonte_gasto="Anúncios patrocinados", cob_n=len(dias),
                       cob_de=de, cob_ate=ate)
            cob = dias
        elif C is not None:
            c = C[(C.dia >= de) & (C.dia <= ate)]
            cob = pd.DatetimeIndex(sorted(c.dia.unique()))
            if len(cob):
                semanas_cortadas = bool(((c.w_de < de) | (c.w_ate > ate)).any())
                out.update(gasto=float(c.inv.sum()), rec_ads=float(c.rec.sum()), vendas_ads=float(c.vendas.sum()), cob_n=len(cob),
                           cob_de=cob.min(), cob_ate=cob.max(), repartido=semanas_cortadas,
                           fonte_gasto="Campanhas" + (" (semana repartida por dia)" if semanas_cortadas else ""))
        else:
            cob = pd.DatetimeIndex([])
        if not out["cob_n"]:
            out["faltas"].append(falta("campanhas", f"com as semanas de {_dt(de)} a {_dt(ate)}"))
            out["nota"] = "sem relatório de Ads que cubra esses dias"
            out.update(indicadores(None, None, None))
            return out
        fat, fonte, fx = _faturamento_ml(ctx, pd.DatetimeIndex(cob))
        out.update(fat=fat, fonte_fat=fonte)
        if fx:
            out["faltas"].append(fx)
        if fat is None:
            out["status"], out["nota"] = "pendente", f"faturamento de {_dt(out['cob_de'])} a {_dt(out['cob_ate'])} não está em nenhuma base"
        elif out["cob_n"] < len(dias):
            out["status"] = "parcial"
            out["nota"] = f"Ads de {_dt(out['cob_de'])} a {_dt(out['cob_ate'])}: {out['cob_n']} de {len(dias)} dias; TACOS só desses dias"
            out["faltas"].append(falta("campanhas", f"com as semanas que faltam até {_dt(ate)}"))
        else:
            out["status"] = "ok"
            out["nota"] = "semanas cortadas pelo período: gasto repartido por dia" if out["repartido"] else ""
        out.update(indicadores(out["gasto"], out["rec_ads"], out["fat"]))
        return out
    return _memo(ctx, key, f)


def ml_mes(ctx, mes: str) -> dict:
    return ml_periodo(ctx, *mes_limites(mes))


def tacos_ml(ctx, de: Any, ate: Any) -> float | None:
    """TACOS da conta do ML no período, pela regra única. None quando gasto ou faturamento faltam."""
    r = ml_periodo(ctx, de, ate)
    return r["tacos"] if r["status"] in ("ok", "parcial") else None


def ml_meses_completos(ctx) -> dict:
    """Meses em que gasto e faturamento da conta cobrem o mês inteiro: TACOS agregado desses meses."""
    F = _fat_fontes(ctx)
    meses = sorted(set(F.get("mes", {})))
    ok = [m for m in meses if ml_mes(ctx, m)["status"] == "ok"]
    g = sum(ml_mes(ctx, m)["gasto"] for m in ok)
    fat = sum(ml_mes(ctx, m)["fat"] for m in ok)
    return dict(meses=ok, gasto=g, fat=fat, tacos=div(g, fat) if ok and fat else None,
                de=mes_limites(ok[0])[0].strftime("%Y-%m-%d") if ok else None, ate=mes_limites(ok[-1])[1].strftime("%Y-%m-%d") if ok else None)


# ------------------------------------------------------------------ Mercado Livre por marca e por produto
def ml_produtos(ctx, mes: str) -> dict:
    """Por EAN no mês: gasto e receita de Ads (anúncios patrocinados) e faturamento (vendas exportadas), com a marca de cada um.
    Sem o relatório do mês, gasto e receita de Ads ficam vazios; sem as vendas do mês, o faturamento vem das publicações."""
    de, ate = mes_limites(mes)

    def f():
        out = dict(P=None, fonte_gasto="", fonte_fat="", status_gasto="pendente", status_fat="pendente", nota_fat="", faltas=[])
        A = _anuncios(ctx)
        a2e = anuncio_ean(ctx)
        partes = []
        if A is not None and _igual(A["de"], A["ate"], de, ate):
            g = A["g"].copy()
            g["ean"] = g.idn.map(lambda i: a2e.get(i, ""))
            mk = [marca_do_anuncio(ctx, i) for i in g.idn]
            g["marca"], g["origem"], g["motivo"] = [x[0] for x in mk], [x[1] for x in mk], [x[2] for x in mk]
            g["chave"] = [e if e else f"anúncio {i}" for e, i in zip(g.ean, g.idn)]
            partes.append(g.rename(columns={"inv": "gasto", "rec": "rec_ads", "vendas": "vendas_ads"})[
                ["chave", "ean", "titulo", "marca", "origem", "motivo", "gasto", "rec_ads", "vendas_ads", "camp"]])
            out.update(fonte_gasto="Anúncios patrocinados, por anúncio", status_gasto="ok")
        else:
            out["faltas"].append(falta("ads_anuncio", f"de {mes_txt(mes)}, do dia 1º ao último dia"))
        V = vendas(ctx)
        vml = ctx.ds("vendas_ml")
        fat = None
        if V is not None and vml is not None:
            vd, va = _ts(vml.meta.get("de")) or V.dia.min(), _ts(vml.meta.get("ate")) or V.dia.max()
            if vd <= ate and va >= de:
                x = V[(V.dia >= de) & (V.dia <= ate)]
                fat = x.assign(chave=[e if e else f"anúncio {i}" for e, i in zip(x.ean, x.idn)]).groupby("chave").agg(
                    fat=("rec", "sum"), uni=("unidades", "sum"), pedidos=("venda", "nunique"), ean=("ean", "first"), titulo_v=("titulo", "first"),
                    idn=("idn", "first")).reset_index()
                out["fonte_fat"] = "Vendas (exportação)"
                if _cobre(vd, va, de, ate):
                    out["status_fat"] = "ok"
                else:
                    out["status_fat"] = "parcial"
                    out["nota_fat"] = f"as vendas exportadas cobrem de {_dt(max(vd, de))} a {_dt(min(va, ate))}"
                    out["faltas"].append(falta("vendas_ml", f"de {mes_txt(mes)} inteiro"))
        if fat is None:
            pub = ctx.ds("publicacoes")
            if pub is not None and pub.df is not None and _igual(_ts(pub.meta.get("de")), _ts(pub.meta.get("ate")), de, ate):
                from .tab_sku import _prepara
                P0 = _prepara(pub.df, CD.ean_dos_anuncios(getattr(ctx, "cadastro", None) or {}))
                fat = P0.assign(chave=[e if e else f"anúncio {i}" for e, i in zip(P0.ean, P0.idn)]).groupby("chave").agg(
                    fat=("rec", "sum"), uni=("uni", "sum"), pedidos=("vendas", "sum"), ean=("ean", "first"), titulo_v=("titulo", "first"),
                    idn=("idn", "first")).reset_index()
                out.update(fonte_fat="Desempenho das publicações", status_fat="ok")
            else:
                out["faltas"].append(falta("vendas_ml", f"de {mes_txt(mes)}, do dia 1º ao último dia"))
        if fat is not None:
            mk = [marca_do_anuncio(ctx, i) if not e else ((marcas(ctx).get(e) or {}).get("marca", "Pendente"),
                                                            (marcas(ctx).get(e) or {}).get("origem", ""), (marcas(ctx).get(e) or {}).get("motivo", ""))
                  for e, i in zip(fat.ean, fat.idn)]
            fat["marca"], fat["origem"], fat["motivo"] = [x[0] for x in mk], [x[1] for x in mk], [x[2] for x in mk]
            partes.append(fat.rename(columns={"titulo_v": "titulo"})[["chave", "ean", "titulo", "marca", "origem", "motivo", "fat", "uni", "pedidos"]])
        if partes:
            P = pd.concat(partes, ignore_index=True)
            num = [c for c in ("gasto", "rec_ads", "vendas_ads", "fat", "uni", "pedidos") if c in P]
            P = P.groupby("chave", as_index=False).agg({**{c: lambda s: s.sum(min_count=1) for c in num},
                                                         **{c: "first" for c in ("ean", "titulo", "marca", "origem", "motivo")},
                                                         **({"camp": "first"} if "camp" in P else {})})
            for c in ("gasto", "rec_ads", "vendas_ads", "fat", "uni", "pedidos", "camp"):
                if c not in P:
                    P[c] = None if c != "camp" else ""
            out["P"] = P
        return out
    return _memo(ctx, ("ml_prod", mes), f)


def ml_marcas(ctx, mes: str) -> dict:
    """Mercado Livre por marca no mês. Com o relatório de anúncios do mês, pela marca do produto; sem ele, pela marca no nome da
    campanha (campanha sem marca no nome fica Pendente). Faturamento pelas vendas exportadas ou pelas publicações."""
    de, ate = mes_limites(mes)

    def f():
        X = ml_produtos(ctx, mes)
        P = X["P"]
        R = pd.DataFrame(columns=["marca", "gasto", "rec_ads", "fat", "uni", "pedidos"])
        fonte_gasto, status_gasto = X["fonte_gasto"], X["status_gasto"]
        if P is not None and len(P):
            R = P.groupby("marca").agg(gasto=("gasto", lambda s: s.sum(min_count=1)), rec_ads=("rec_ads", lambda s: s.sum(min_count=1)),
                                       fat=("fat", lambda s: s.sum(min_count=1)), uni=("uni", lambda s: s.sum(min_count=1)),
                                       pedidos=("pedidos", lambda s: s.sum(min_count=1))).reset_index()
        if status_gasto != "ok":
            C = _camp_dias(ctx)
            if C is not None:
                c = C[(C.dia >= de) & (C.dia <= ate)]
                if len(c):
                    c = c.assign(marca=[marca_no_texto(ctx, x) or "Pendente" for x in c.camp])
                    g = c.groupby("marca").agg(gasto=("inv", "sum"), rec_ads=("rec", "sum")).reset_index()
                    R = R.drop(columns=["gasto", "rec_ads"], errors="ignore").merge(g, on="marca", how="outer")
                    n = c.dia.nunique()
                    fonte_gasto = "Campanhas, pela marca no nome da campanha"
                    status_gasto = "ok" if n >= len(pd.date_range(de, ate)) else "parcial"
        R = R.fillna({"marca": "Pendente"})
        for c in ("gasto", "rec_ads", "fat", "uni", "pedidos"):
            if c not in R:
                R[c] = None
        R["canal"] = ML
        motivos = {}
        if P is not None and len(P):
            pend = P[P.marca == "Pendente"].copy()
            pend["peso"] = pend.gasto.fillna(0) + pend.fat.fillna(0) / 30
            motivos = pend.groupby("motivo").peso.sum().sort_values(ascending=False).to_dict()
        return dict(R=R, fonte_gasto=fonte_gasto, status_gasto=status_gasto, fonte_fat=X["fonte_fat"], status_fat=X["status_fat"],
                    nota_fat=X["nota_fat"], faltas=X["faltas"], motivos_pendente=motivos)
    return _memo(ctx, ("ml_marcas", mes), f)


# ------------------------------------------------------------------ outros canais (ERP + grade manual)
def grade(ctx, mes: str, chave: str) -> dict:
    """Valor informado na grade do Orçamento: chave = orcamento | gasto | receita_ads → {marca: {canal: valor}}."""
    return (config(ctx).get("meses") or {}).get(mes, {}).get(chave, {}) or {}


def erp_canais(ctx, mes: str) -> dict:
    """Faturamento do ERP por marca × canal no mês (todos os canais), com o gasto e a receita de Ads informados na grade."""
    de, ate = mes_limites(mes)

    def f():
        d = _pedidos(ctx)
        if d is None:
            return dict(R=None, ate=None, completo=False, faltas=[falta("pedidos", "de 1º de janeiro até hoje")])
        fim = d.dia.max()
        x = d[d.mes == mes]
        M = marcas(ctx)

        def marca_linha(e, s):
            if e and e in M:
                return M[e]["marca"]
            return marca_do_fornecedor(ctx, s) or "Pendente"
        x = x.assign(marca=[marca_linha(e, s) for e, s in zip(x.ean, x.seller)])
        R = x.groupby(["marca", "canal_g"]).agg(fat=("total", "sum"), uni=("qtde", "sum"), pedidos=("pedido", "nunique")).reset_index().rename(
            columns={"canal_g": "canal"})
        sem = x[x.marca == "Pendente"].groupby("seller").total.sum().sort_values(ascending=False)
        return dict(R=R, ate=fim, completo=bool(fim >= ate), sem_marca=sem.to_dict(), faltas=[])
    return _memo(ctx, ("erp", mes), f)


# ------------------------------------------------------------------ quadro do mês: canais, marcas, pendências
ONDE_CADASTRO = "Lucro real › Lucro por produto › Cadastro de produtos"
ONDE_GRADE = "Ads e orçamento › Orçamento por marca › grade do mês"


def _num(v) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if x == x else None


def _soma(vals) -> float | None:
    v = [x for x in (_num(a) for a in vals) if x is not None]
    return float(sum(v)) if v else None


def quadro(ctx, mes: str) -> dict:
    """Tudo do mês numa base só: por canal, por marca × canal, por produto do ML e o que falta para fechar cada número."""
    def f():
        d = config(ctx)
        canais_grade = list(d.get("canais") or [])
        gasto_m, rec_m, orc_m = grade(ctx, mes, "gasto"), grade(ctx, mes, "receita_ads"), grade(ctx, mes, "orcamento")
        ml, mm, erp = ml_mes(ctx, mes), ml_marcas(ctx, mes), erp_canais(ctx, mes)
        pend: list[dict] = []
        vistos: set = set()

        def pendencia(tipo, texto, valor=None, canal="", marca="", ads=None):
            k = (tipo, texto)
            if k not in vistos:
                vistos.add(k)
                pend.append(dict(tipo=tipo, texto=texto, valor=valor, ads=ads, canal=canal, marca=marca))

        # ---- marca × canal
        linhas = []
        R = mm["R"]
        manual_ml = mm["status_gasto"] == "pendente"
        for r in R.itertuples(index=False):
            g = _num(r.gasto)
            ra = _num(r.rec_ads)
            fonte_g = mm["fonte_gasto"]
            if g is None and manual_ml and r.marca in gasto_m and ML in gasto_m[r.marca]:
                g, fonte_g = float(gasto_m[r.marca][ML]), "informado na grade"
                ra = _num(rec_m.get(r.marca, {}).get(ML))
            linhas.append(dict(marca=r.marca, canal=ML, fat=_num(r.fat), gasto=g, rec_ads=ra, uni=_num(r.uni), pedidos=_num(r.pedidos),
                               fonte_fat=mm["fonte_fat"], fonte_gasto=fonte_g if g is not None else ""))
        if manual_ml:
            for marca, por_c in gasto_m.items():
                if ML in por_c and not any(l["marca"] == marca and l["canal"] == ML for l in linhas):
                    linhas.append(dict(marca=marca, canal=ML, fat=None, gasto=float(por_c[ML]), rec_ads=_num(rec_m.get(marca, {}).get(ML)), uni=None,
                                       pedidos=None, fonte_fat="", fonte_gasto="informado na grade"))
        E = erp["R"]
        if E is not None:
            for r in E[E.canal != ML].itertuples(index=False):
                g = _num(gasto_m.get(r.marca, {}).get(r.canal))
                linhas.append(dict(marca=r.marca, canal=r.canal, fat=float(r.fat), gasto=g, rec_ads=_num(rec_m.get(r.marca, {}).get(r.canal)),
                                   uni=float(r.uni), pedidos=float(r.pedidos), fonte_fat="pedidos do ERP",
                                   fonte_gasto="informado na grade" if g is not None else ""))
        for marca, por_c in gasto_m.items():
            for c, v in por_c.items():
                if c != ML and not any(l["marca"] == marca and l["canal"] == c for l in linhas):
                    linhas.append(dict(marca=marca, canal=c, fat=None, gasto=float(v), rec_ads=_num(rec_m.get(marca, {}).get(c)), uni=None, pedidos=None,
                                       fonte_fat="", fonte_gasto="informado na grade"))
        for l in linhas:
            l["orc"] = _num(orc_m.get(l["marca"], {}).get(l["canal"]))
            l["uso"] = div(l["gasto"], l["orc"]) if l["gasto"] is not None and l["orc"] else None
            l.update(indicadores(l["gasto"], l["rec_ads"], l["fat"]))
            c, m = l["canal"], l["marca"]
            if m == "Pendente":
                l["situacao"] = "pendente: marca"
            elif c == ML:
                sg, sf = (mm["status_gasto"] if l["fonte_gasto"] != "informado na grade" else "manual"), mm["status_fat"]
                l["situacao"] = ("ok" if sg == "ok" and sf == "ok" else "manual" if sg == "manual" else
                                 "parcial" if "parcial" in (sg, sf) else "pendente: exportar")
            elif c not in canais_grade:
                l["situacao"] = "sem Ads informado"
            elif l["gasto"] is None and (l["fat"] or 0) > 0:
                l["situacao"] = "manual: gasto"
            elif l["gasto"] is not None and l["rec_ads"] is None:
                l["situacao"] = "manual: receita de Ads"
                pendencia("Campo manual", f"Informe a receita de Ads (vendas atribuídas aos anúncios) de {m} na {c} em {mes_txt(mes)} para ter ACOS e ROAS "
                                          f"({ONDE_GRADE})", l["fat"], c, m, ads=l["gasto"])
            elif not erp.get("completo", False) and c != ML:
                l["situacao"] = "parcial"
            else:
                l["situacao"] = "ok"
        M = pd.DataFrame(linhas)

        # ---- por canal
        canais = []
        ordem = [ML] + [c for c in canais_grade if c != ML] + [ML2, "Outros"]
        for c in dict.fromkeys(ordem + (list(M.canal.unique()) if len(M) else [])):
            if c == ML:
                row = dict(canal=c, fat=ml["fat"], gasto=ml["gasto"], rec_ads=ml["rec_ads"], fonte_fat=ml["fonte_fat"], fonte_gasto=ml["fonte_gasto"],
                           situacao=ml["status"], nota=ml["nota"])
            else:
                x = M[M.canal == c] if len(M) else M
                if not len(x):
                    if c not in canais_grade:
                        continue
                    row = dict(canal=c, fat=None, gasto=None, rec_ads=None, fonte_fat="", fonte_gasto="", situacao="pendente", nota="sem venda no ERP")
                else:
                    g, ra = _soma(x.gasto), _soma(x.rec_ads)
                    com_fat = x[x.fat.fillna(0) > 0]
                    sem_g = com_fat[com_fat.gasto.isna() & (com_fat.marca != "Pendente")]
                    if c not in canais_grade:
                        sit, nota = "sem Ads informado", "canal fora da grade do Orçamento"
                    elif g is None:
                        sit, nota = "manual", "gasto não informado na grade"
                    elif len(sem_g):
                        sit, nota = "parcial", f"gasto informado de {len(com_fat) - len(sem_g)} de {len(com_fat)} marcas que venderam"
                    else:
                        sit, nota = "ok", ""
                    if not erp.get("completo", True):
                        sit = "parcial" if sit == "ok" else sit
                        nota = (nota + "; " if nota else "") + f"ERP até {_dt(erp.get('ate'))}"
                    row = dict(canal=c, fat=_soma(x.fat), gasto=g, rec_ads=ra, fonte_fat="pedidos do ERP", fonte_gasto="informado na grade" if g is not None else "",
                               situacao=sit, nota=nota)
            row.update(indicadores(row["gasto"], row["rec_ads"], row["fat"]))
            canais.append(row)
        C = pd.DataFrame(canais)

        # ---- total: TACOS só dos canais com gasto conhecido, e quanto do faturamento eles cobrem
        fat_tot = _soma(C.fat) if len(C) else None
        com = C[C.gasto.notna() & C.fat.notna()] if len(C) else C
        g_tot = _soma(C.gasto) if len(C) else None
        tacos = div(_soma(com.gasto), _soma(com.fat)) if len(com) else None
        com_r = C[C.gasto.notna() & C.rec_ads.notna()] if len(C) else C
        total = dict(fat=fat_tot, gasto=g_tot, tacos=tacos, cobertura=div(_soma(com.fat), fat_tot) if fat_tot and len(com) else None,
                     acos=div(_soma(com_r.gasto), _soma(com_r.rec_ads)) if len(com_r) else None,
                     roas=div(_soma(com_r.rec_ads), _soma(com_r.gasto)) if len(com_r) else None,
                     canais_sem_gasto=[r["canal"] for r in canais if r["gasto"] is None and (r["fat"] or 0) > 0 and r["canal"] in canais_grade + [ML]])

        # ---- pendências: bases a exportar e campos manuais, com o dinheiro em jogo
        from .blocks import brl
        for x in ml["faltas"]:
            pendencia(x["tipo"], x["texto"], ml["fat"], ML, ads=ml["gasto"])
        fat_ml_marcas = _soma(M[M.canal == ML].fat) if len(M) else None
        for x in mm["faltas"]:
            pendencia(x["tipo"], x["texto"] + " — separa gasto e faturamento do ML por marca e produto", fat_ml_marcas, ML)
        for x in erp.get("faltas", []):
            pendencia(x["tipo"], x["texto"], None)
        P = ml_produtos(ctx, mes)["P"]
        forn: dict[str, dict] = {}
        for sx, v in (erp.get("sem_marca") or {}).items():
            forn.setdefault(sx, dict(venda=0.0, ads=0.0, n=0))["venda"] += float(v)
        if P is not None and len(P):
            pe = P[P.marca == "Pendente"]
            for motivo, g in pe.groupby("motivo"):
                val, fa = float(g.gasto.fillna(0).sum()), float(g.fat.fillna(0).sum())
                if val < 1 and fa < 1:
                    continue
                if motivo.startswith("fornecedor") and "“" in motivo:
                    x = forn.setdefault(motivo.split("“")[1].split("”")[0], dict(venda=0.0, ads=0.0, n=0))
                    x["ads"] += val
                    x["n"] += len(g)
                    if not erp.get("sem_marca"):
                        x["venda"] += fa
                elif motivo.startswith("anúncio sem EAN"):
                    n_ = len(g)
                    pendencia("Campo manual", f"Informe o EAN de {n_} {'anúncio que vende ou tem' if n_ == 1 else 'anúncios que vendem ou têm'} Ads sem EAN "
                                              f"({ONDE_CADASTRO}, anúncios sem EAN)", fa, ML, ads=val)
                else:
                    pendencia("Campo manual", f"Informe a marca de {len(g)} {'produto' if len(g) == 1 else 'produtos'} do ML: {motivo} ({ONDE_CADASTRO}, coluna Marca; "
                                              f"a lista por valor está nesta tela)", fa, ML, ads=val)
        for sx, x in forn.items():
            pendencia("Campo manual", f"Diga de que marca é o fornecedor “{sx}”: inclua-o na lista de fornecedores da marca ({ONDE_GRADE})"
                      + (f"; {x['n']} {'produto' if x['n'] == 1 else 'produtos'} dele no ML" if x["n"] else ""), x["venda"], "todos", ads=x["ads"] or None)
        for c in total["canais_sem_gasto"]:
            if c != ML:
                ms = M[(M.canal == c) & M.gasto.isna() & (M.marca != "Pendente") & (M.fat.fillna(0) > 0)].sort_values("fat", ascending=False)
                pendencia("Campo manual", f"Informe o gasto de Ads da {c} em {mes_txt(mes)}, por marca ({', '.join(ms.marca)}) ({ONDE_GRADE}): "
                                          f"sem ele não há TACOS da {c}", float(C[C.canal == c].fat.iloc[0] or 0), c)
        Pd = pd.DataFrame(pend)
        if len(Pd):
            Pd = Pd.sort_values("valor", ascending=False, na_position="last").reset_index(drop=True)
        return dict(mes=mes, canais=C, marcas=M, total=total, ml=ml, ml_marcas=mm, erp=erp, pendencias=Pd)
    return _memo(ctx, ("quadro", mes), f)


def meses(ctx) -> list[str]:
    """Meses com alguma base de faturamento ou de Ads."""
    s: set[str] = set(_fat_fontes(ctx).get("mes", {}))
    C = _camp_dias(ctx)
    if C is not None:
        s |= set(C.dia.dt.strftime("%Y-%m"))
    A = _anuncios(ctx)
    if A is not None and A["de"] is not None:
        s.add(A["de"].strftime("%Y-%m"))
    d = _pedidos(ctx)
    if d is not None:
        s |= set(d.mes.dropna())
    s |= set((config(ctx).get("meses") or {}))
    return sorted(m for m in s if re.fullmatch(r"\d{4}-\d{2}", str(m)))


def mes_padrao(ctx) -> str:
    """Último mês em que gasto e faturamento do ML fecham; sem nenhum, o último mês com dados."""
    ms = meses(ctx)
    ok = [m for m in ms if ml_mes(ctx, m)["status"] == "ok"]
    return ok[-1] if ok else (ms[-1] if ms else pd.Timestamp.today().strftime("%Y-%m"))


def serie(ctx) -> pd.DataFrame:
    """Mês × canal: gasto, receita de Ads, faturamento, ACOS, TACOS, ROAS e situação. Desde o primeiro mês com gasto conhecido."""
    def f():
        rows = []
        for m in meses(ctx):
            q = quadro(ctx, m)
            for r in q["canais"].to_dict("records"):
                rows.append(dict(mes=m, **{k: r.get(k) for k in ("canal", "gasto", "rec_ads", "fat", "acos", "tacos", "roas", "share", "situacao", "nota")}))
        return pd.DataFrame(rows)
    return _memo(ctx, "serie", f)


def conferencia(ctx, mes: str) -> list[dict]:
    """O mesmo número medido por bases diferentes no mês: onde elas concordam e onde não."""
    de, ate = mes_limites(mes)
    n_mes = len(pd.date_range(de, ate))
    rows: list[dict] = []

    def linha(oque, a_nome, a, b_nome, b, leitura=""):
        if a is None or b is None:
            return
        rows.append(dict(oque=oque, a_nome=a_nome, a=a, b_nome=b_nome, b=b, dif=div(b - a, a) if a else None, leitura=leitura))

    A, C = _anuncios(ctx), _camp_dias(ctx)
    a_ok = A is not None and _igual(A["de"], A["ate"], de, ate)
    c = C[(C.dia >= de) & (C.dia <= ate)] if C is not None else None
    if a_ok and c is not None and len(c):
        nd = c.dia.nunique()
        linha("Gasto de Ads por dia (ML)", "Anúncios patrocinados", A["inv"] / n_mes, f"Campanhas ({nd} dias)", float(c.inv.sum()) / nd,
              "os dois relatórios do Mercado Ads deveriam dar o mesmo gasto por dia; diferença grande: conferir se todas as campanhas estão no relatório de campanhas")
        linha("Receita de Ads por dia (ML)", "Anúncios patrocinados", A["rec"] / n_mes, f"Campanhas ({nd} dias)", float(c.rec.sum()) / nd)
    V = vendas(ctx)
    if V is not None:
        x = V[(V.dia >= de) & (V.dia <= ate)]
        if len(x) and a_ok:
            linha("Receita de Ads (ML)", "Anúncios patrocinados", A["rec"], "Vendas com “venda por publicidade”", float(x[x.publicidade].rec.sum()),
                  "o painel de vendas marca a venda que veio de anúncio; perto do relatório de Ads confirma a atribuição")
        F = _fat_fontes(ctx)
        if len(x) and mes in F.get("mes", {}):
            linha("Faturamento bruto (ML)", "Desempenho dos produtos por mês", F["mes"][mes], "Vendas (exportação)", float(x.rec.sum()),
                  "diferença pequena é data da venda × data do relatório; as vendas exportadas são a base por marca e produto")
    pub = ctx.ds("publicacoes")
    F = _fat_fontes(ctx)
    if pub is not None and pub.df is not None and _igual(_ts(pub.meta.get("de")), _ts(pub.meta.get("ate")), de, ate) and mes in F.get("mes", {}):
        linha("Faturamento bruto (ML)", "Desempenho dos produtos por mês", F["mes"][mes], "Desempenho das publicações", float(pub.df.rec.sum()))
    d = _pedidos(ctx)
    if d is not None and mes in F.get("mes", {}):
        e = d[(d.mes == mes) & (d.canal_g == ML)]
        if len(e):
            linha("Faturamento bruto (ML)", "Desempenho dos produtos por mês", F["mes"][mes], "Pedidos do ERP, canal Mercado Livre", float(e.total.sum()),
                  "o ERP só tem os produtos que passam por ele e lança o kit pelos componentes: não serve de total do ML")
    return rows


def origem_marcas(ctx, mes: str) -> pd.DataFrame:
    """Quanto do gasto e da venda do ML no mês teve a marca identificada, por origem da marca."""
    P = ml_produtos(ctx, mes)["P"]
    if P is None or not len(P):
        return pd.DataFrame()
    o = P.assign(origem=P.origem.where(P.marca != "Pendente", "Pendente")).groupby("origem").agg(
        produtos=("chave", "count"), gasto=("gasto", lambda s: s.sum(min_count=1)), fat=("fat", lambda s: s.sum(min_count=1))).reset_index()
    o["gasto_pct"] = o.gasto / o.gasto.sum() if o.gasto.notna().any() else None
    o["fat_pct"] = o.fat / o.fat.sum() if o.fat.notna().any() else None
    return o.sort_values("fat", ascending=False)


def conflitos(ctx) -> list[dict]:
    """Produtos cuja marca pelo fornecedor do ERP é diferente da marca escrita na campanha onde o anúncio está."""
    return [dict(ean=e, marca=x["marca"], campanha=x["conflito"]) for e, x in marcas(ctx).items() if x.get("conflito")]
