"""Catálogo: os anúncios e SKUs do período, cada anúncio em uma única classe de desempenho, com a oportunidade de cada grupo.

Fato: anúncio × período (relatório de publicações; ID repetido é somado). Dimensões: SKU, status, marca, faixa de preço.
Medidas: visitas, vendas, receita, conversão, ticket e margem de contribuição (vem de Premissas).

Classes (cada anúncio cai em uma só, então os grupos fecham com o total):
A e B: inativos, sem venda ou que venderam no período.
C, D e E: ativos sem venda, separados pelo número de visitas.
F, G e H: ativos que vendem, comparados com a conversão de referência da faixa de preço.

Zero venda só vira “visitas suficientes” (E) quando, se a conversão real fosse a referência, zero venda sairia em menos de 5% dos casos.
O potencial conservador (F) usa o limite superior do intervalo de Wilson de 95%. O cenário (E e F) supõe converter na referência:
é hipótese, não medição. Só E e F têm potencial em R$, porque são as únicas classes com conversão para comparar.
Sem margem em Premissas, o potencial fica só em receita e a margem aparece em branco."""
from __future__ import annotations

import math
from typing import Any

import pandas as pd

from . import blocks as B
from . import core
from . import origem as O
from .blocks import col, kpi
from .ctx import Ctx
from .stats import wilson
from .tab_produtos import FAIXA_NOMES, FAIXAS, MIN_VIS

P_ZERO = 0.05  # zero venda é “improvável” quando sairia em menos de 5% das vezes se a conversão fosse a referência
AMOSTRA_MIN = 5  # anúncios na faixa de preço para usar a referência da faixa; senão, a da conta
ESTIMAVEIS = ("E", "F")

CLASSES = [
    ("A", "Inativo sem venda", "Decidir: reativar com estoque ou encerrar", "baixo"),
    ("B", "Inativo que vendeu no período", "Reativar: conferir estoque, preço e motivo da pausa", "alto"),
    ("C", "Ativo sem visita", "Sem tráfego: revisar título, categoria e ficha; testar Ads", "alto"),
    ("D", "Ativo com pouca visita, sem venda", "Dar tráfego antes de julgar a conversão", "warn"),
    ("E", "Visitas suficientes, zero venda", "Página ou preço: revisar preço, frete, fotos e avaliações", "alto"),
    ("F", "Vende abaixo da referência", "Corrigir a página: mesma rotina da classe E", "alto"),
    ("G", "Vende e converte na referência", "Manter; crescer tráfego se a margem comportar", "ok"),
    ("H", "Vende, poucas visitas para medir", "Acompanhar até ter amostra", "info"),
]
NOME = {k: nome for k, nome, _, _ in CLASSES}

SKU_ORDEM = [
    "Vende",
    "Sem venda, com anúncio ativo que recebe visita",
    "Sem venda, anúncio ativo sem visita",
    "Sem venda, só anúncios inativos",
]


def visitas_para_zero(ref: float | None) -> int | None:
    """Visitas a partir das quais zero venda já é improvável (menos de 5%) se a conversão real fosse a referência."""
    if ref is None or not 0 < ref < 1:
        return None
    return math.ceil(math.log(P_ZERO) / math.log(1 - ref))


def _f(v: Any) -> float | None:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else x


def _referencias(base: pd.DataFrame) -> tuple[float | None, dict[str, float]]:
    """Conversão da conta e a de cada faixa de preço com amostra suficiente (anúncios com MIN_VIS visitas ou mais)."""
    vis = float(base.vis.sum())
    conta = float(base.vendas.sum()) / vis if vis else None
    por_faixa: dict[str, float] = {}
    for k, _ in FAIXA_NOMES:
        b = base[base.faixa == k]
        if len(b) >= AMOSTRA_MIN and b.vis.sum():
            por_faixa[k] = float(b.vendas.sum()) / float(b.vis.sum())
    return conta, por_faixa


def _classe(status: str, vis: float, vendas: float, ref: float | None) -> tuple[str, float | None]:
    """Classe do anúncio e o limite superior de Wilson (95%) da conversão, quando ela foi comparada com a referência."""
    if status != "Ativa":
        return ("A" if vendas == 0 else "B"), None
    if vis == 0:
        return "C", None
    if vendas == 0:
        nz = visitas_para_zero(ref)
        return ("E" if nz is not None and vis >= nz else "D"), None
    if vis < MIN_VIS or ref is None:
        return "H", None
    _, hi = wilson(min(vendas, vis), vis)
    return ("F" if hi < ref else "G"), hi


def _soma(s: pd.DataFrame, valor: str, mask: pd.Series) -> float | None:
    """Soma o valor nas linhas de mask. None se alguma delas não tem o valor (sem preço ou sem margem): não soma parcial."""
    x = pd.to_numeric(s.loc[mask, valor], errors="coerce")
    if x.isna().any():
        return None
    return float(x.sum())


def dados(ctx: Ctx) -> dict | None:
    d = ctx.ds("publicacoes")
    if d is None or d.df is None or d.df.empty:
        return None
    df = d.df
    g = df.groupby("id").agg(titulo=("titulo", "first"), status=("status", "first"),
                             sku=("sku", lambda s: next((v for v in s if v), "")),
                             vis=("vis", "sum"), vendas=("vendas", "sum"), uni=("uni", "sum"), rec=("rec", "sum")).reset_index()
    g["sem_sku"] = g.sku.eq("")
    g["sku"] = g.sku.where(~g.sem_sku, "(sem SKU)")
    from . import ads_base as AB  # marca pela regra única (EAN do anúncio), não pelo título
    g["marca"] = [AB.marca_do_anuncio(ctx, "".join(ch for ch in str(i) if ch.isdigit()))[0] for i in g.id]

    # preço unitário do período; sem unidade vendida no período, o do histórico do ano (como em Produtos)
    preco = g.rec / g.uni.where(g.uni > 0)
    h = ctx.ds("publicacoes_hist")
    if h is not None and h.df is not None and not h.df.empty:
        hh = h.df.groupby("id").agg(rec=("rec", "sum"), uni=("uni", "sum"))
        preco = preco.fillna(g.id.map(hh.rec / hh.uni.where(hh.uni > 0)))
    g["preco"] = preco
    g["faixa"] = pd.cut(g.preco, FAIXAS, labels=[k for k, _ in FAIXA_NOMES], right=False).astype(object).where(g.preco.notna(), None)

    vendas_tot = float(g.vendas.sum())
    upv = float(g.uni.sum()) / vendas_tot if vendas_tot else None  # unidades por venda (pedido) da conta
    base = g[g.vis >= MIN_VIS]
    ref_conta, ref_faixa = _referencias(base)
    refs = [ref_faixa.get(f, ref_conta) if f else ref_conta for f in g.faixa]

    linhas = []
    for r, ref in zip(g.itertuples(index=False), refs):
        vis, vendas = float(r.vis), float(r.vendas)
        classe, hi = _classe(r.status, vis, vendas, ref)
        conv = vendas / vis if vis > 0 else None
        preco_r = _f(r.preco)
        ticket = preco_r * upv if (preco_r and upv) else None
        pot_v = cen_v = 0.0
        if classe == "F":
            pot_v = vis * (ref - hi)
            cen_v = vis * max(0.0, ref - conv)
        elif classe == "E":
            cen_v = vis * ref
        m = _f(ctx.P.item(preco_r, r.marca)["m"]) if preco_r else None
        pot_rs = pot_v * ticket if ticket is not None else None
        cen_rs = cen_v * ticket if ticket is not None else None
        linhas.append(dict(
            id=str(r.id), titulo=str(r.titulo or "").strip(), sku=str(r.sku), sem_sku=bool(r.sem_sku), marca=r.marca, status=str(r.status or ""),
            vis=vis, vendas=vendas, uni=float(r.uni), rec=float(r.rec), preco=preco_r, faixa=r.faixa, ref=ref, conv=conv, classe=classe,
            pot_v=pot_v, cen_v=cen_v, pot_rs=pot_rs, cen_rs=cen_rs, m=m,
            mg_pot=pot_rs * m if (pot_rs is not None and m is not None) else None,
            mg_cen=cen_rs * m if (cen_rs is not None and m is not None) else None))

    A = pd.DataFrame(linhas)
    for c in ["preco", "ref", "conv", "m", "pot_rs", "cen_rs", "mg_pot", "mg_cen"]:
        A[c] = pd.to_numeric(A[c], errors="coerce")
    n_tot = len(A)

    classes = []
    for k, nome, acao, tom in CLASSES:
        s = A[A.classe == k]
        est = k in ESTIMAVEIS
        classes.append(dict(
            classe=k, nome=nome, acao=acao, tom=tom, n=int(len(s)), share=len(s) / n_tot,
            vis=float(s.vis.sum()), vendas=float(s.vendas.sum()), rec=float(s.rec.sum()),
            pot=_soma(s, "pot_rs", s.pot_v > 0) if est else None,
            cen=_soma(s, "cen_rs", s.cen_v > 0) if est else None,
            mg=_soma(s, "mg_cen", s.cen_v > 0) if est else None,
            sem_preco=int(((s.pot_v > 0) | (s.cen_v > 0))[s.pot_rs.isna()].sum()) if est else 0,
            estimavel=est))

    # SKUs: a unidade de decisão de estoque. Anúncios sem SKU ficam de fora desta parte.
    gs = g[~g.sem_sku].copy()
    gs["ativo"] = gs.status.eq("Ativa")
    gs["ativo_vis"] = gs.ativo & (gs.vis > 0)
    sk = gs.groupby("sku").agg(anuncios=("id", "count"), ativos=("ativo", "sum"), ativos_vis=("ativo_vis", "sum"),
                               vis=("vis", "sum"), vendas=("vendas", "sum"), rec=("rec", "sum")).reset_index()

    def _classe_sku(r) -> str:
        if r.vendas > 0:
            return SKU_ORDEM[0]
        if r.ativos_vis > 0:
            return SKU_ORDEM[1]
        if r.ativos > 0:
            return SKU_ORDEM[2]
        return SKU_ORDEM[3]

    sk["classe"] = [_classe_sku(r) for r in sk.itertuples(index=False)]
    sku_classes = []
    for k in SKU_ORDEM:
        s = sk[sk.classe == k]
        sku_classes.append(dict(nome=k, n=int(len(s)), share=len(s) / len(sk) if len(sk) else None, anuncios=int(s.anuncios.sum()),
                                vis=float(s.vis.sum()), rec=float(s.rec.sum())))

    def _n_para_80(valores: pd.Series) -> int | None:
        tot = float(valores.sum())
        if tot <= 0:
            return None
        cum = valores.sort_values(ascending=False).cumsum() / tot
        return int((cum < 0.8).sum() + 1)

    com_venda = int((A.vendas > 0).sum())
    skus_venda = int((sk.vendas > 0).sum())
    sem_sem_venda = sk[sk.vendas == 0].sort_values("vis", ascending=False).head(25)

    # referências e limiar de zero venda por faixa, para a tela explicar a regra com números
    limiares = []
    for k, nome in FAIXA_NOMES:
        rf = ref_faixa.get(k)
        usada = rf if rf is not None else ref_conta
        limiares.append(dict(faixa=nome, n=int((base.faixa == k).sum()), ref=usada,
                             vis=visitas_para_zero(usada), fonte="faixa" if rf is not None else "conta (faixa sem amostra)"))
    limiares.append(dict(faixa="Conta", n=int(len(base)), ref=ref_conta, vis=visitas_para_zero(ref_conta), fonte="conta"))

    cols_f = ["titulo", "sku", "vis", "vendas", "conv", "ref", "rec", "pot_rs", "mg_pot"]
    oport_f = A[A.classe == "F"].sort_values("pot_rs", ascending=False).head(20)
    oport_e = A[A.classe == "E"].sort_values("vis", ascending=False).head(20)

    mask_pot = A.pot_v > 0
    mask_cen = A.cen_v > 0
    tot = dict(
        linhas=int(len(df)), ids=int(len(g)), dup=int(len(df) - len(g)), skus=int(len(sk)), sem_sku=int(g.sem_sku.sum()),
        com_venda=com_venda, skus_venda=skus_venda,
        vis=float(g.vis.sum()), vendas=vendas_tot, rec=float(g.rec.sum()),
        conv=vendas_tot / float(g.vis.sum()) if float(g.vis.sum()) else None,
        ticket=float(g.rec.sum()) / vendas_tot if vendas_tot else None,
        n80=_n_para_80(A.rec) if A.rec.sum() else None, n80_sku=_n_para_80(sk.rec),
        pot=_soma(A, "pot_rs", mask_pot), cen=_soma(A, "cen_rs", mask_cen), mg=_soma(A, "mg_cen", mask_cen),
        sem_preco=int(((A.pot_v > 0) | (A.cen_v > 0))[A.pot_rs.isna()].sum()),
        margem_cadastrada=bool(A.m.notna().any()),
        pot_v=float(A.pot_v.sum()), cen_v=float(A.cen_v.sum()),
    )
    return dict(de=d.meta.get("de"), ate=d.meta.get("ate"), tot=tot, classes=classes, sku_classes=sku_classes,
                oport_f=[r for r in oport_f[cols_f].to_dict("records")] if len(oport_f) else [],
                oport_e=[r for r in oport_e[["titulo", "sku", "vis", "vendas", "ref", "cen_rs", "mg_cen"]].to_dict("records")] if len(oport_e) else [],
                sku_sem_venda=[r for r in sem_sem_venda[["sku", "anuncios", "ativos", "vis"]].to_dict("records")],
                limiares=limiares, ref_conta=ref_conta, n_base=int(len(base)))


def _tit(t: str, n: int = 70) -> str:
    t = (t or "").strip()
    return t if len(t) <= n else t[: n - 1] + "…"


def build(ctx: Ctx) -> Any:
    x = dados(ctx)
    if x is None:
        return dict(sections=[B.section("sem", "Sem relatório de anúncios", None, [B.text("Envie o desempenho das publicações (Métricas › Anúncios).", "warn")])], extra={})
    de, ate, t = x["de"], x["ate"], x["tot"]
    per = (de, ate) if (de and ate) else None
    med = O.ref(ctx, ["publicacoes"], "medido", "soma por anúncio das linhas do relatório de publicações (ID repetido é somado)", periodo=per)
    est = O.ref(ctx, ["publicacoes"], "estimado", "potencial = visitas × diferença de conversão × ticket (preço × unidades por venda da conta); conservador usa o limite superior de Wilson 95%", periodo=per)
    mar = O.ref(ctx, ["premissas"], "premissa", "margem de contribuição de Premissas aplicada ao potencial em R$")

    periodo = f"Período do relatório: {core.fmt_date(de)} a {core.fmt_date(ate)}" if per else "Período do relatório não identificado"
    S = []

    nota_pot = (f"{t['sem_preco']} anúncio(s) com potencial e sem preço: não entram no R$" if t["sem_preco"] else
                "classe F com limite de Wilson 95%; zero se não houver preço")
    nota_cen = "hipótese: converter na referência (classes E e F)"
    nota_mg = ("soma só quando todo anúncio com potencial tem margem" if t["margem_cadastrada"]
               else "margem não definida em Premissas: o potencial fica só em receita")
    S.append(B.section("resumo", "Catálogo do período", periodo, [B.kpis([
        kpi("Anúncios no relatório", t["ids"], "int", note=(f"{t['dup']} ID(s) repetido(s) somado(s)" if t["dup"] else None), origem=med),
        kpi("SKUs distintos", t["skus"], "int", note=f"{t['sem_sku']} anúncio(s) sem SKU ficam de fora", origem=med),
        kpi("Anúncios com venda", t["com_venda"], "int", note=f"{B.pc(t['com_venda'] / t['ids'])} dos anúncios" if t["ids"] else None, origem=med),
        kpi("SKUs com venda", t["skus_venda"], "int", note=f"{B.pc(t['skus_venda'] / t['skus'])} dos SKUs" if t["skus"] else None, origem=med),
        kpi("Receita do período", t["rec"], "brl", origem=med),
        kpi("Conversão da conta", t["conv"], "pct", note="vendas ÷ visitas, somando os anúncios", origem=med),
        kpi("Anúncios que fazem 80% da receita", t["n80"], "int",
            note=(f"{B.pc(t['n80'] / t['com_venda'])} dos que vendem" if t["n80"] and t["com_venda"] else None), origem=med),
        kpi("Potencial conservador", t["pot"], "brl", note=nota_pot, origem=est),
        kpi("Potencial no cenário", t["cen"], "brl", note=nota_cen, origem=est),
        kpi("Margem do cenário", t["mg"], "brl", note=nota_mg, origem=mar),
    ])]))

    S.append(B.section("classes", "Classes de desempenho", "Cada anúncio cai em uma só; os grupos somam o total", [
        B.table(None, [
            col("nome", "Classe"), col("n", "Anúncios", "int"), col("share", "% dos anúncios", "pct"), col("vis", "Visitas", "int"),
            col("vendas", "Vendas", "int"), col("rec", "Receita", "brl"), col("pot", "Potencial conservador", "brl"),
            col("cen", "Cenário", "brl"), col("mg", "Margem do cenário", "brl"), col("acao", "Ação"),
        ], [dict(nome=f"{c['classe']} · {c['nome']}", n=c["n"], share=c["share"], vis=c["vis"], vendas=c["vendas"], rec=c["rec"],
                 pot=c["pot"], cen=c["cen"], mg=c["mg"], acao=c["acao"]) for c in x["classes"]],
            note=("Potencial só nas classes E e F, que têm conversão para comparar. Em A, B, C, D, G e H o relatório não permite estimar: "
                  "a receita aparece como fato, o potencial em branco."))
    ]))

    S.append(B.section("limiar", "Quantas visitas para zero venda pesar", "Regra da classe E contra a classe D", [
        B.table(None, [col("faixa", "Faixa de preço"), col("n", "Anúncios na base", "int"), col("ref", "Referência", "pct"),
                       col("vis", "Visitas para zero ser improvável", "int"), col("fonte", "Origem da referência")],
                x["limiares"],
                note="Com a conversão de referência, zero venda em menos visitas que isso ainda pode ser azar. Abaixo do limite, o anúncio fica em D, sem julgamento.")
    ]))

    if x["oport_f"]:
        S.append(B.section("oport_f", "Vende abaixo da referência (classe F)", "Ordenado pelo potencial conservador", [
            B.table(None, [col("titulo", "Anúncio"), col("sku", "SKU"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"),
                           col("conv", "Conversão", "pct"), col("ref", "Referência", "pct"), col("rec", "Receita", "brl"),
                           col("pot_rs", "Potencial conservador", "brl"), col("mg_pot", "Margem do potencial", "brl")],
                    [dict(titulo=_tit(r["titulo"]), sku=r["sku"], vis=_f(r["vis"]), vendas=_f(r["vendas"]), conv=_f(r["conv"]),
                          ref=_f(r["ref"]), rec=_f(r["rec"]), pot_rs=_f(r["pot_rs"]), mg_pot=_f(r["mg_pot"])) for r in x["oport_f"]])
        ]))
    else:
        S.append(B.section("oport_f", "Vende abaixo da referência (classe F)", None, [B.text("Nenhum anúncio ativo com venda ficou significativamente abaixo da referência da sua faixa.", "ok")]))

    if x["oport_e"]:
        S.append(B.section("oport_e", "Visitas suficientes, zero venda (classe E)", "Ordenado por visitas: o maior desperdício de tráfego primeiro", [
            B.table(None, [col("titulo", "Anúncio"), col("sku", "SKU"), col("vis", "Visitas", "int"), col("vendas", "Vendas", "int"),
                           col("ref", "Referência", "pct"), col("cen_rs", "Cenário: receita se convertesse na referência", "brl"),
                           col("mg_cen", "Margem do cenário", "brl")],
                    [dict(titulo=_tit(r["titulo"]), sku=r["sku"], vis=_f(r["vis"]), vendas=_f(r["vendas"]), ref=_f(r["ref"]),
                          cen_rs=_f(r["cen_rs"]), mg_cen=_f(r["mg_cen"])) for r in x["oport_e"]],
                    note="Hipótese, não medição: mostra o tamanho do problema se a página passasse a converter como a referência da faixa.")
        ]))

    S.append(B.section("skus", "SKUs: quantos vendem e quantos não", "A unidade de decisão de estoque e de anúncio", [
        B.table(None, [col("nome", "Situação do SKU"), col("n", "SKUs", "int"), col("share", "% dos SKUs", "pct"),
                       col("anuncios", "Anúncios", "int"), col("vis", "Visitas", "int"), col("rec", "Receita", "brl")],
                x["sku_classes"]),
        B.text(f"Concentração: {t['n80'] or 0} anúncio(s) fazem 80% da receita e {t['n80_sku'] or 0} SKU(s) fazem 80%. "
               "Quem não vende pesa no catálogo, não na receita: é aí que cabe a revisão de cadastro e a decisão de encerrar ou reativar.", "info"),
    ]))

    S.append(B.section("skus_sem_venda", "SKUs sem venda com mais visita", "Top 25: visita existe, venda não", [
        B.table(None, [col("sku", "SKU"), col("anuncios", "Anúncios", "int"), col("ativos", "Ativos", "int"), col("vis", "Visitas", "int")],
                [dict(sku=r["sku"], anuncios=_f(r["anuncios"]), ativos=_f(r["ativos"]), vis=_f(r["vis"])) for r in x["sku_sem_venda"]])
    ]))

    S.append(B.section("conferencia", "Conferência da base", None, [B.text(
        f"Linhas no relatório: {t['linhas']}. Anúncios únicos: {t['ids']}"
        + (f" ({t['dup']} ID(s) repetido(s) somado(s))" if t["dup"] else "") + ". "
        f"SKUs distintos: {t['skus']}. Anúncios sem SKU: {t['sem_sku']}. "
        f"Com venda: {t['com_venda']} anúncios e {t['skus_venda']} SKUs. "
        f"Visitas somadas dos anúncios: {B.n(t['vis'])}; a mesma pessoa pode contar em mais de um anúncio.", "info")]))

    S.append(B.section("notas", "Como ler", None, [B.text(
        f"Anúncio é classificado com {MIN_VIS} visitas ou mais para comparar conversão. Referência: a conversão da faixa de preço "
        f"com pelo menos {AMOSTRA_MIN} anúncios; sem amostra, a da conta. Preço: receita ÷ unidades do período; sem venda no período, "
        "o preço do histórico. Ticket do potencial: preço × unidades por venda da conta. Margem: Premissas, aplicada ao potencial em R$. "
        "Potencial conservador não é previsão: é o mínimo que a diferença de conversão já medida permite afirmar.", "info")]))

    return dict(sections=S, extra={})
