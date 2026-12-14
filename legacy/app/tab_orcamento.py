"""Orçamento de Ads por marca × canal: quanto cada marca recebe em cada canal no mês, contra o que gastou e o que fatura.

Fontes
- Grade mensal (informada por você): orçamento e gasto real de cada marca em cada canal. Shopee e Amazon só entram por aqui.
- Média 3m: média do gasto real lançado nos 3 meses anteriores; sem gasto lançado, a média que você informou.
- Faturamento por marca × canal: base de pedidos do ERP, meses fechados. O fornecedor (Seller) é ligado à marca pela lista de
  fornecedores de cada marca. Fornecedor sem marca aparece em "Vende e não tem verba".
- Gasto de Ads do Mercado Livre por marca: relatório de anúncios patrocinados → EAN do anúncio → fornecedor na base de pedidos → marca.
  O que não liga fica como Pendente, com o motivo. Nada é atribuído por adivinhação.

Contas
    TACOS 3m       = média do gasto 3m ÷ faturamento médio mensal 3m (orgânico incluso)
    TACOS previsto = orçamento do mês ÷ faturamento médio mensal 3m (supõe que o mês fature a média)
    Faturamento para manter o TACOS = orçamento do mês ÷ TACOS 3m
"""
from __future__ import annotations

import re
from typing import Any

import pandas as pd

from . import blocks as B
from . import cadastro as CD
from . import lancamentos as LC
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import idn
from . import vendas_ml as VML

CANAIS = ("Mercado Livre", "Shopee", "Amazon")
SUBIDA_ALERTA = 1.5  # TACOS previsto acima de 1,5 × o TACOS 3m (e +1 ponto) vira alerta
ALTO_GRADE = 2.0  # TACOS previsto acima de 2 × o da grade inteira vira alerta, mesmo sem subir

# Exemplo inicial: a distribuição de dezembro/2026 que você mandou em 03/12. Só entra quando não há orçamento salvo.
EXEMPLO = dict(
    canais=list(CANAIS),
    marcas=[dict(nome="Silver", fornecedores=["Silver Plastic"]), dict(nome="Opeco", fornecedores=[]),
            dict(nome="Rofer", fornecedores=["Rofer"]), dict(nome="Toyng", fornecedores=["Toyng"]),
            dict(nome="Plastilânia", fornecedores=[])],
    meses={"2026-12": dict(orcamento={
        "Silver": {"Shopee": 4500, "Mercado Livre": 2000, "Amazon": 1500},
        "Opeco": {"Mercado Livre": 1200, "Shopee": 1200, "Amazon": 600},
        "Rofer": {"Mercado Livre": 2100, "Amazon": 2100, "Shopee": 800},
        "Toyng": {"Shopee": 3000, "Mercado Livre": 1600, "Amazon": 400},
        "Plastilânia": {"Amazon": 500, "Mercado Livre": 500, "Shopee": 500}}, gasto={})},
    media_informada={
        "Silver": {"Shopee": 6339, "Mercado Livre": 1049, "Amazon": 974},
        "Opeco": {"Mercado Livre": 2280, "Shopee": 1745, "Amazon": 335},
        "Rofer": {"Mercado Livre": 865, "Amazon": 842, "Shopee": 813},
        "Toyng": {"Shopee": 1919, "Mercado Livre": 1147, "Amazon": 56}},
    exemplo=True,
)


# ------------------------------------------------------------------ dados salvos
def _num(v: Any, onde: str) -> float | None:
    if v is None or (isinstance(v, str) and v.strip() == ""):
        return None
    try:
        x = LC._num(v, onde)
    except ValueError:
        raise
    if x is not None and x < 0:
        raise ValueError(f"{onde}: valor negativo")
    return x


def _mes_ok(m: str) -> bool:
    return bool(re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", str(m or "")))


def normaliza(d: dict | None) -> dict:
    """Valida e limpa o que vem da tela. Erros juntos numa mensagem só."""
    d = d or {}
    erros: list[str] = []
    canais = [str(c).strip() for c in (d.get("canais") or CANAIS) if str(c).strip()]
    if len(set(canais)) != len(canais):
        erros.append("canal repetido")
    marcas, nomes = [], set()
    for i, m in enumerate(d.get("marcas") or [], 1):
        nome = str((m or {}).get("nome") or "").strip()
        if not nome:
            erros.append(f"marca {i}: sem nome")
            continue
        if nome.lower() in nomes:
            erros.append(f"marca “{nome}” repetida")
            continue
        nomes.add(nome.lower())
        forn = m.get("fornecedores") or []
        if isinstance(forn, str):
            forn = forn.split(",")
        marcas.append(dict(nome=nome, fornecedores=[f.strip() for f in forn if str(f).strip()]))
    validas = {m["nome"] for m in marcas}

    def grade(g: dict | None, onde: str) -> dict:
        out: dict = {}
        for marca, por_canal in (g or {}).items():
            if marca not in validas:
                continue
            for canal, v in (por_canal or {}).items():
                if canal not in canais:
                    continue
                try:
                    x = _num(v, f"{onde}, {marca} · {canal}")
                except ValueError as e:
                    erros.append(str(e))
                    continue
                if x is not None:
                    out.setdefault(marca, {})[canal] = x
        return out

    meses = {}
    for m, v in (d.get("meses") or {}).items():
        if not _mes_ok(m):
            erros.append(f"mês “{m}” inválido (use AAAA-MM)")
            continue
        o, g = grade((v or {}).get("orcamento"), f"orçamento {m}"), grade((v or {}).get("gasto"), f"gasto {m}")
        ra = grade((v or {}).get("receita_ads"), f"receita de Ads {m}")
        if o or g or ra:
            meses[m] = dict(orcamento=o, gasto=g, receita_ads=ra)
    media = grade(d.get("media_informada"), "média informada")
    custo = {}
    for marca, v in (d.get("custo_pct") or {}).items():
        if marca not in validas:
            continue
        try:
            x = _num(v, f"custo da {marca}")
        except ValueError as e:
            erros.append(str(e)); continue
        if x is not None:
            if x >= 100:
                erros.append(f"custo da {marca}: {x:g}% do preço não deixa nada para tarifa e frete")
            custo[marca] = x
    try:
        mmin = _num(d.get("margem_min_pct"), "margem mínima")
    except ValueError as e:
        erros.append(str(e)); mmin = None
    if erros:
        raise ValueError("; ".join(erros[:6]) + (f" (e mais {len(erros) - 6})" if len(erros) > 6 else ""))
    return dict(canais=canais, marcas=marcas, meses=meses, media_informada=media, custo_pct=custo, margem_min_pct=mmin)


def salvo(ctx: Ctx) -> dict:
    d = getattr(ctx, "orcamento", None) or {}
    return d if d.get("marcas") else dict(EXEMPLO)


# ------------------------------------------------------------------ cálculo
def _mes_add(m: str, n: int) -> str:
    p = pd.Period(m, "M") + n
    return f"{p.year}-{p.month:02d}"


def canal_grupo(c: str) -> str:
    c = str(c or "").upper()
    if re.search(r"MERCADO\s*LIVRE|MELI|^ML\b", c):
        return "Mercado Livre"
    if "SHOPEE" in c:
        return "Shopee"
    if "AMAZON" in c:
        return "Amazon"
    return "Outros"


def _marca_de(d: dict) -> dict[str, str]:
    """Fornecedor (como vem no ERP) → marca do orçamento."""
    return {f.strip().lower(): m["nome"] for m in d["marcas"] for f in m["fornecedores"]}


def faturamento(ctx: Ctx, d: dict, mes: str) -> dict:
    """Faturamento por marca × canal nos 3 meses fechados antes de `mes`, e no próprio mês (até onde a base vai)."""
    pe = ctx.ds("pedidos")
    if pe is None or pe.df is None or pe.df.empty:
        return dict(ok=False)
    df = pe.df[pe.df.data.notna()].copy()
    ate = pe.meta.get("ate") or df.data.max()
    meses3 = [_mes_add(mes, -k) for k in (3, 2, 1)]
    fim_ultimo = (pd.Period(meses3[-1], "M").end_time).strftime("%Y-%m-%d")
    completos = [m for m in meses3 if (pd.Period(m, "M").end_time).strftime("%Y-%m-%d") <= ate]
    df["mes"] = df.data.str[:7]
    df["canal_g"] = df.canal.map(canal_grupo)
    mapa = _marca_de(d)
    df["marca"] = df.seller.str.strip().str.lower().map(mapa)
    j = df[df.mes.isin(completos)]
    n = len(completos)
    fat3 = (j.dropna(subset=["marca"]).groupby(["marca", "canal_g"]).total.sum() / n) if n else pd.Series(dtype=float)
    atual = df[df.mes == mes].dropna(subset=["marca"]).groupby(["marca", "canal_g"]).total.sum()
    sem = j[j.marca.isna()].groupby(["seller", "canal_g"]).total.sum() / n if n else pd.Series(dtype=float)
    # Mercado Livre: o ERP só tem os produtos que passam por ele e lança kit pelos componentes. Onde as vendas do ML cobrem o mês,
    # o faturamento da marca no ML vem delas (mesma base da tela Ads × faturamento); nos outros meses, fica o ERP, dito na nota.
    from . import ads_base as AB
    ml_meses = [m for m in completos if AB.ml_marcas(ctx, m)["status_fat"] == "ok"]
    fonte_ml = "pedidos do ERP"
    if ml_meses:
        soma: dict = {}
        for m in ml_meses:
            for r in AB.ml_marcas(ctx, m)["R"].itertuples(index=False):
                if r.marca != "Pendente" and pd.notna(r.fat):
                    soma[r.marca] = soma.get(r.marca, 0.0) + float(r.fat)
        fat3 = fat3[[k[1] != "Mercado Livre" for k in fat3.index]] if len(fat3) else fat3
        extra = pd.Series({(mk, "Mercado Livre"): v / len(ml_meses) for mk, v in soma.items()}, dtype=float)
        fat3 = pd.concat([fat3, extra]) if len(fat3) else extra
        fonte_ml = "vendas do ML de " + ", ".join(_mes_txt(m) for m in ml_meses)
    am = AB.ml_marcas(ctx, mes)
    if am["status_fat"] in ("ok", "parcial"):
        atual = atual[[k[1] != "Mercado Livre" for k in atual.index]] if len(atual) else atual
        ext = pd.Series({(r.marca, "Mercado Livre"): float(r.fat) for r in am["R"].itertuples(index=False) if r.marca != "Pendente" and pd.notna(r.fat)}, dtype=float)
        atual = pd.concat([atual, ext]) if len(atual) else ext
    return dict(ok=True, meses=completos, faltam=[m for m in meses3 if m not in completos], fat3=fat3, atual=atual, sem_marca=sem,
                ate=ate, mes_completo=(pd.Period(mes, "M").end_time.strftime("%Y-%m-%d") <= ate), fim=fim_ultimo, fonte_ml=fonte_ml)


def media3(d: dict, mes: str) -> tuple[dict, dict]:
    """Média do gasto real dos 3 meses anteriores, célula a célula; sem gasto lançado, a média informada."""
    ant = [_mes_add(mes, -k) for k in (1, 2, 3)]
    out, fonte = {}, {}
    for m in d["marcas"]:
        for c in d["canais"]:
            vals = [d["meses"].get(a, {}).get("gasto", {}).get(m["nome"], {}).get(c) for a in ant]
            vals = [v for v in vals if v is not None]
            if vals:
                out[(m["nome"], c)], fonte[(m["nome"], c)] = sum(vals) / len(vals), f"gasto lançado ({len(vals)} mês(es))"
            elif d["media_informada"].get(m["nome"], {}).get(c) is not None:
                out[(m["nome"], c)], fonte[(m["nome"], c)] = float(d["media_informada"][m["nome"]][c]), "média informada"
    return out, fonte


def ads_ml_por_marca(ctx: Ctx, d: dict) -> dict | None:
    """Gasto do relatório de anúncios patrocinados por marca, pela mesma ligação de todas as telas (ads_base.marcas). Sem ligação: Pendente."""
    from . import ads_base as AB

    ads = ctx.ds("ads_anuncio")
    if ads is None or ads.df is None or ads.df.empty:
        return None
    ag = ads.df.groupby("idn").agg(inv=("inv", "sum"), titulo=("titulo", "first")).reset_index()
    a2e, M = AB.anuncio_ean(ctx), AB.marcas(ctx)
    linhas = []
    for r in ag.itertuples(index=False):
        ean = a2e.get(r.idn, "")
        marca, origem, motivo = AB.marca_do_anuncio(ctx, r.idn)
        linhas.append(dict(idn=r.idn, titulo=str(r.titulo or ""), inv=float(r.inv), ean=ean, seller=(M.get(ean) or {}).get("seller", ""),
                           marca=marca, origem=origem, motivo=motivo if marca == "Pendente" else ""))
    L = pd.DataFrame(linhas)
    return dict(de=ads.meta.get("de"), ate=ads.meta.get("ate"), L=L, por_marca=L.groupby("marca").inv.sum().to_dict(),
                pend=L[L.marca == "Pendente"].groupby("motivo").agg(inv=("inv", "sum"), n=("idn", "count")).reset_index())


def economia_ml(ctx: Ctx, d: dict, ml: dict | None) -> dict | None:
    """Por marca, nas vendas do Mercado Livre: quanto sobra de cada R$ antes do custo do produto e do Ads, e o Ads atual.

    Tudo em % da venda bruta, a mesma base do TACOS em todas as telas (ads_base):
    receita efetiva = receita por produtos + cancelamentos (devolvido não é receita); k = efetiva ÷ bruta
    sobra           = (Total líquido − imposto × receita efetiva) ÷ venda bruta; no Flex, sem o seu custo de entrega, o bônus não conta
    TACOS atual     = gasto do relatório de Ads da marca ÷ venda bruta da marca no mesmo período
    custo máximo    = sobra − TACOS atual: acima disso o Ads de hoje já dá prejuízo
    teto de Ads     = sobra − (custo do produto + margem mínima) × k, com o custo da marca informado (custo e margem valem sobre o que foi vendido)"""
    from . import ads_base as AB

    L = VML.linhas(ctx)
    if L is None:
        return None
    M = AB.marcas(ctx)
    L["marca"] = [(M.get(e) or {}).get("marca", "Pendente") if e else AB.marca_do_anuncio(ctx, i)[0] for e, i in zip(L.ean, L.idn)]
    flex = L.entrega.str.lower().str.contains("flex", na=False)
    cf = ctx.P.values.get("custo_flex_unit") if getattr(ctx, "P", None) is not None else None
    L["total_adj"] = L.total - (L.descontos.where(flex, 0.0) if cf is None else flex.astype(float) * float(cf))
    imp = ctx.P.pct("imposto_pct") if getattr(ctx, "P", None) is not None else 0.13
    de_a, ate_a = (ml or {}).get("de"), (ml or {}).get("ate")
    linhas = []
    for marca, g in L.groupby("marca"):
        ef = float(g.rec.sum() + g.cancel.sum())
        if ef <= 0:
            continue
        bruta = float(g.rec.sum())
        k = ef / bruta if bruta else 1.0
        sobra = (float(g.total_adj.sum()) - imp * ef) / bruta
        ga = g[(g.data >= de_a) & (g.data <= ate_a)] if de_a and ate_a else g.iloc[0:0]
        br_a = float(ga.rec.sum())
        inv = float((ml or {}).get("por_marca", {}).get(marca, 0.0))
        pub = float(ga[ga.publicidade].rec.sum())
        custo = d.get("custo_pct", {}).get(marca)
        mmin = d.get("margem_min_pct") or 0.0
        teto = (sobra - (custo / 100 + mmin / 100) * k) if custo is not None else None
        linhas.append(dict(marca=marca, receita=bruta, efetiva=ef, ticket=bruta / max(g.venda.nunique(), 1),
                           tarifa=-float(g.tarifa.sum()) / bruta, frete=float(g.frete_liq.sum()) / bruta, canc=-float(g.cancel.sum()) / bruta,
                           sobra=sobra, pub=float(g[g.publicidade].rec.sum()) / bruta, inv=inv, ef_ads=br_a,
                           tacos=(inv / br_a) if br_a else None, roas_pub=(pub / inv) if inv else None,
                           custo_max=(sobra - inv / br_a) if br_a else None, custo=custo, teto=teto,
                           retorno=((pub / inv) * (sobra - custo / 100 * k) - 1) if (inv and custo is not None) else None))
    E = pd.DataFrame(linhas).sort_values("receita", ascending=False) if linhas else pd.DataFrame()
    v = ctx.ds("vendas_ml")
    meses = max(1.0, (pd.Timestamp(v.meta["ate"]) - pd.Timestamp(v.meta["de"])).days / 30.4) if v.meta.get("de") and v.meta.get("ate") else 1.0
    return dict(E=E, de=v.meta.get("de"), ate=v.meta.get("ate"), meses=meses, imposto=imp, flex_sem_custo=cf is None and bool(flex.any()), mmin=d.get("margem_min_pct"))


def calcular(ctx: Ctx, mes: str | None = None) -> dict:
    d = salvo(ctx)
    meses_salvos = sorted(d["meses"])
    mes = mes if _mes_ok(mes or "") else (meses_salvos[-1] if meses_salvos else pd.Timestamp.today().strftime("%Y-%m"))
    orc = d["meses"].get(mes, {}).get("orcamento", {})
    gasto_mes = d["meses"].get(mes, {}).get("gasto", {})
    med, med_fonte = media3(d, mes)
    F = faturamento(ctx, d, mes)
    rows = []
    fat_ok = [(orc.get(m["nome"], {}).get(c), float(F["fat3"].get((m["nome"], c), 0.0))) for m in d["marcas"] for c in d["canais"]] if F.get("ok") else []
    den = sum(f for o, f in fat_ok if o is not None and f > 0)
    tacos_grade = sum(o for o, f in fat_ok if o is not None and f > 0) / den if den else None
    for m in d["marcas"]:
        for c in d["canais"]:
            k = (m["nome"], c)
            o = orc.get(m["nome"], {}).get(c)
            g3 = med.get(k)
            f3 = float(F["fat3"].get(k, 0.0)) if F.get("ok") else None
            fa = float(F["atual"].get(k, 0.0)) if F.get("ok") else None
            gr = gasto_mes.get(m["nome"], {}).get(c)
            t3 = g3 / f3 if (g3 is not None and f3) else None
            tp = o / f3 if (o is not None and f3) else None
            precisa = o / t3 if (o and t3) else None
            if o is None and g3 is None:
                continue
            if not F.get("ok"):
                sit = "Sem base de pedidos: faturamento pendente"
            elif not f3 and (o or g3):
                sit = "Pendente: sem faturamento identificado nas bases"
            elif not g3 and o:
                sit = "Teste: sem gasto anterior"
            elif tp is not None and t3 is not None and tp > SUBIDA_ALERTA * t3 and tp - t3 > 0.01:
                sit = f"TACOS sobe: precisa faturar {B.brl(precisa)} no mês"
            elif tp is not None and tacos_grade and tp > ALTO_GRADE * tacos_grade:
                sit = f"TACOS alto: {B.pc(tp)} contra {B.pc(tacos_grade)} da grade"
            else:
                sit = "Dentro do histórico"
            rows.append(dict(marca=m["nome"], canal=c, media3=g3, media_fonte=med_fonte.get(k, ""), orcamento=o,
                             var=(o / g3 - 1) if (o is not None and g3) else None, fat3=f3, tacos3=t3, tacos_prev=tp, precisa=precisa,
                             gasto=gr, uso=(gr / o) if (gr is not None and o) else None, fat_mes=fa,
                             tacos_real=(gr / fa) if (gr is not None and fa and F.get("mes_completo")) else None, situacao=sit))
    R = pd.DataFrame(rows)
    ml = ads_ml_por_marca(ctx, d)
    sem_marca = F["sem_marca"] if F.get("ok") else pd.Series(dtype=float)
    eco = economia_ml(ctx, d, ml)
    if eco is not None and not eco["E"].empty and not R.empty:
        E = eco["E"].set_index("marca")
        orc_ml = R[R.canal == "Mercado Livre"].set_index("marca")
        for marca in E.index:
            fat = orc_ml.fat3.get(marca) if marca in orc_ml.index and pd.notna(orc_ml.fat3.get(marca)) and orc_ml.fat3.get(marca) else E.at[marca, "receita"] / eco["meses"]
            E.at[marca, "fat_mes"] = fat
            E.at[marca, "teto_rs"] = (E.at[marca, "teto"] * fat) if pd.notna(E.at[marca, "teto"]) else None
            E.at[marca, "orc_ml"] = orc_ml.orcamento.get(marca) if marca in orc_ml.index else None
        for c in ("fat_mes", "teto_rs", "orc_ml"):
            if c in E:
                E[c] = pd.to_numeric(E[c], errors="coerce")
        eco["E"] = E.reset_index()
    return dict(mes=mes, d=d, R=R, F=F, ml=ml, sem_marca=sem_marca, meses_salvos=meses_salvos, eco=eco)


# ------------------------------------------------------------------ tela
def _mes_txt(m: str) -> str:
    nomes = "jan fev mar abr mai jun jul ago set out nov dez".split()
    a, n = m.split("-")
    return f"{nomes[int(n) - 1]}/{a}"


def tela(ctx: Ctx, mes: str | None = None) -> dict:
    """O que a grade de edição mostra."""
    x = calcular(ctx, mes)
    d = x["d"]
    return dict(mes=x["mes"], canais=d["canais"], marcas=d["marcas"], meses=d["meses"], media_informada=d["media_informada"],
                custo_pct=d.get("custo_pct") or {}, margem_min_pct=d.get("margem_min_pct"),
                exemplo=bool(d.get("exemplo")), meses_salvos=x["meses_salvos"])


def build(ctx: Ctx) -> dict:
    mes = getattr(ctx, "semana", None)
    x = calcular(ctx, mes)
    R, F, ml, d = x["R"], x["F"], x["ml"], x["d"]
    mt = _mes_txt(x["mes"])
    S = []
    if d.get("exemplo"):
        S.append(B.section("exemplo", "Valores de exemplo", None, [B.text(
            "A grade começou com a distribuição de dezembro/2026 da imagem de 03/12 (orçamento e média 3m). Confira, edite e salve: "
            "a partir daí ela é sua.", "warn")]))
    if R.empty:
        S.append(B.section("vazio", "Sem orçamento", None, [B.text(f"Nenhum orçamento lançado para {mt}. Preencha a grade acima.", "warn")]))
        return dict(sections=S, extra={})

    por_marca = R.groupby("marca", sort=False).agg(media3=("media3", lambda s: s.sum(min_count=1)), orcamento=("orcamento", lambda s: s.sum(min_count=1)),
                                                  fat3=("fat3", lambda s: s.sum(min_count=1)), gasto=("gasto", lambda s: s.sum(min_count=1))).reset_index()
    por_marca["var"] = por_marca.orcamento / por_marca.media3 - 1
    por_marca["tacos3"] = por_marca.media3 / por_marca.fat3.where(por_marca.fat3 > 0)
    por_marca["tacos_prev"] = por_marca.orcamento / por_marca.fat3.where(por_marca.fat3 > 0)
    tot_o, tot_m = float(R.orcamento.sum()), float(R.media3.sum())
    medivel = R[(R.fat3.fillna(0) > 0)]
    pend = R[(R.fat3.fillna(0) <= 0)]
    tp_geral = float(medivel.orcamento.sum()) / float(medivel.fat3.sum()) if len(medivel) and float(medivel.fat3.sum()) else None
    t3_geral = float(medivel.media3.sum()) / float(medivel.fat3.sum()) if len(medivel) and float(medivel.fat3.sum()) else None
    base_txt = (f"faturamento médio de {', '.join(_mes_txt(m) for m in F['meses'])} na base de pedidos; no Mercado Livre, {F.get('fonte_ml', 'pedidos do ERP')}"
                if F.get("ok") and F["meses"] else "sem base de pedidos: faturamento pendente")
    S.append(B.section("distribuicao", f"Distribuição da verba de anúncios — {mt}", f"Valores em R$/mês · {base_txt}", [
        B.kpis([
            kpi("Total distribuído", tot_o, "brl", f"média 3m: {B.brl(tot_m)}", delta=(tot_o / tot_m - 1) if tot_m else None),
            kpi("TACOS previsto", tp_geral, "pct", f"3m: {B.pc(t3_geral)} · só marcas com faturamento nas bases" if t3_geral is not None else "sem faturamento nas bases"),
            kpi("Verba sem medição", float(pend.orcamento.fillna(0).sum()), "brl", f"{pend.marca.nunique()} marca(s) sem faturamento identificado: pendente",
                tone="warn" if len(pend) else None),
            kpi("Gasto lançado no mês", float(R.gasto.sum()) if R.gasto.notna().any() else None, "brl",
                f"{B.pc(float(R.gasto.sum()) / tot_o)} do orçamento" if R.gasto.notna().any() and tot_o else "lance o gasto real na grade"),
        ]),
        B.chart("Distribuído por marca", "hbar", [dict(marca=r.marca, orc=float(r.orcamento or 0), med=float(r.media3 or 0)) for r in por_marca.itertuples()],
                "marca", [dict(key="orc", label=f"Distribuído {mt}", fmt="brl"), dict(key="med", label="Média 3m", fmt="brl")], height=60 + 44 * len(por_marca)),
        B.table("Por marca", [col("marca", "Marca"), col("media3", "Média 3m", "brl"), col("orcamento", "Distribuído", "brl"), col("var", "Variação", "pcts"),
                              col("fat3", "Faturamento/mês (3m)", "brl"), col("tacos3", "TACOS 3m", "pct"), col("tacos_prev", "TACOS previsto", "pct")],
                [dict(marca=r.marca, media3=_n(r.media3), orcamento=_n(r.orcamento), var=_n(r["var"]), fat3=_n(r.fat3), tacos3=_n(r.tacos3), tacos_prev=_n(r.tacos_prev))
                 for _, r in por_marca.iterrows()], page_size=20, sort="orcamento"),
        B.table("Marca · canal", [col("marca", "Marca"), col("canal", "Canal"), col("media3", "Média 3m", "brl"), col("orcamento", "Distribuído", "brl"),
                                  col("var", "Variação", "pcts"), col("fat3", "Faturamento/mês (3m)", "brl"), col("tacos3", "TACOS 3m", "pct"),
                                  col("tacos_prev", "TACOS previsto", "pct"), col("situacao", "Situação", "tag")],
                [dict(marca=r.marca, canal=r.canal, media3=_n(r.media3), orcamento=_n(r.orcamento), var=_n(r["var"]), fat3=_n(r.fat3), tacos3=_n(r.tacos3),
                      tacos_prev=_n(r.tacos_prev), situacao=r.situacao) for _, r in R.iterrows()], page_size=30, sort="orcamento",
                note="TACOS = gasto ÷ faturamento total da marca no canal, orgânico incluso. O previsto supõe que o mês fature a média dos 3 meses."),
    ]))

    eco = x.get("eco")
    if eco is not None and not eco["E"].empty:
        E = eco["E"]
        sem_custo = E[E.custo.isna() & (E.marca != "Pendente")]
        blocos = [
            B.text(f"De cada R$ 100 vendidos no Mercado Livre, depois de tarifa, envio, cancelamentos e {B.pc(eco['imposto'])} de imposto, sobra o valor "
                   "da coluna “Sobra” para pagar o produto, o Ads e o lucro. O teto de Ads é essa sobra menos o custo do produto e a margem mínima: "
                   "acima dele, cada R$ a mais de Ads tira lucro. Informe o custo de cada marca (% do preço) na grade."
                   + (" No Flex, o arquivo não traz o custo da sua entrega: o bônus do Flex foi tratado como igual a ele (informe em Premissas)."
                      if eco["flex_sem_custo"] else ""), "info", title="Quanto cada marca pode investir"),
        ]
        if len(sem_custo):
            blocos.append(B.text("Sem o custo do produto, o teto não sai. Por enquanto, a coluna “Custo máximo” diz o custo acima do qual o Ads "
                                 f"atual já dá prejuízo: {', '.join(f'{r.marca} {B.pc(r.custo_max)}' for r in sem_custo.itertuples() if r.custo_max is not None)}.",
                                 "warn", title="Falta o custo"))
        blocos.append(B.table(f"Mercado Livre por marca · vendas de {_dt(eco['de'])} a {_dt(eco['ate'])}",
                              [col("marca", "Marca"), col("receita", "Receita", "brl"), col("ticket", "Ticket", "brl"), col("tarifa", "Tarifa", "pct"),
                               col("frete", "Envio líquido", "pct"), col("canc", "Cancel. e devol.", "pct"), col("sobra", "Sobra antes do custo e do Ads", "pct"),
                               col("pub", "Venda por publicidade", "pct"), col("tacos", "TACOS atual", "pct"), col("roas_pub", "Venda pub. por R$ 1 de Ads", "dec"),
                               col("custo_max", "Custo máximo", "pct"), col("custo", "Custo informado", "pct"), col("teto", "Teto de Ads", "pct"),
                               col("teto_rs", "Teto de Ads no mês", "brl"), col("orc_ml", "Distribuído no ML", "brl"), col("retorno", "Lucro por R$ 1 de Ads", "brl")],
                              [dict(marca=r.marca, receita=_n(r.receita), ticket=_n(r.ticket), tarifa=_n(r.tarifa), frete=_n(r.frete), canc=_n(r.canc),
                                    sobra=_n(r.sobra), pub=_n(r.pub), tacos=_n(r.tacos), roas_pub=_n(r.roas_pub), custo_max=_n(r.custo_max),
                                    custo=(_n(r.custo) / 100 if _n(r.custo) is not None else None), teto=_n(r.teto), teto_rs=(max(0.0, _n(r.teto_rs)) if _n(getattr(r, "teto_rs", None)) is not None else None),
                                    orc_ml=_n(getattr(r, "orc_ml", None)), retorno=_n(r.retorno)) for r in E.itertuples()], page_size=15, sort="receita",
                              note="Venda por publicidade ÷ Ads usa a marcação do próprio Mercado Livre: conta também venda que viria sem o anúncio, "
                                   "então o retorno real é menor. “Pendente”: produto fora da base de pedidos ou fornecedor sem marca."))
        acima = E[E.teto_rs.notna() & E.orc_ml.notna() & (E.orc_ml > E.teto_rs)] if "teto_rs" in E else E.iloc[0:0]
        if len(acima):
            mmin = (d.get("margem_min_pct") or 0) / 100

            def frase(r) -> str:
                if r.teto <= 0:
                    return (f"{r.marca}: sem espaço para Ads. A sobra de {B.pc(r.sobra)} não cobre custo de {B.pc(r.custo / 100)} + margem mínima de "
                            f"{B.pc(mmin)}; {B.brl(r.orc_ml)} distribuídos no ML viram prejuízo ou margem abaixo da mínima")
                return f"{r.marca}: {B.brl(r.orc_ml)} distribuídos no ML contra teto de {B.brl(r.teto_rs)} ({B.pc(r.teto)} do faturamento)"
            blocos.append(B.text("; ".join(frase(r) for r in acima.itertuples()), "alto", title="Verba acima do teto"))
        S.append(B.section("economia", "Quanto cada marca pode investir", "Pelas vendas do Mercado Livre", blocos))

    alertas = R[R.situacao.str.startswith(("TACOS sobe", "TACOS alto", "Pendente", "Teste"))]
    if len(alertas):
        S.append(B.section("alertas", "O que conferir antes de gastar", f"{len(alertas)} célula(s)", [
            B.table(None, [col("marca", "Marca"), col("canal", "Canal"), col("orcamento", "Distribuído", "brl"), col("tacos3", "TACOS 3m", "pct"),
                           col("tacos_prev", "TACOS previsto", "pct"), col("situacao", "O que acontece", "text")],
                    [dict(marca=r.marca, canal=r.canal, orcamento=_n(r.orcamento), tacos3=_n(r.tacos3), tacos_prev=_n(r.tacos_prev), situacao=r.situacao)
                     for _, r in alertas.iterrows()], page_size=20)]))

    if R.gasto.notna().any():
        g = R[R.gasto.notna() | R.orcamento.notna()]
        S.append(B.section("realizado", f"Realizado em {mt}", "Gasto real lançado contra o orçamento", [
            B.table(None, [col("marca", "Marca"), col("canal", "Canal"), col("orcamento", "Orçamento", "brl"), col("gasto", "Gasto real", "brl"),
                           col("uso", "Uso da verba", "pct"), col("fat_mes", "Faturamento no mês", "brl"), col("tacos_real", "TACOS real", "pct")],
                    [dict(marca=r.marca, canal=r.canal, orcamento=_n(r.orcamento), gasto=_n(r.gasto), uso=_n(r.uso), fat_mes=_n(r.fat_mes), tacos_real=_n(r.tacos_real))
                     for _, r in g.iterrows()], page_size=30,
                    note=None if F.get("mes_completo") else "Mês ainda aberto na base de pedidos: TACOS real só com o mês fechado.")]))

    if ml is not None:
        pm = ml["por_marca"]
        tot_ml = sum(pm.values())
        p = ml["pend"]
        grade_ml = {r.marca: r.gasto for r in R[R.canal == "Mercado Livre"].itertuples()} if R.gasto.notna().any() else {}
        linhas = [dict(marca=k, inv=float(v), part=float(v) / tot_ml if tot_ml else None, grade=_n(grade_ml.get(k))) for k, v in sorted(pm.items(), key=lambda kv: -kv[1])]
        S.append(B.section("ads_ml", "Gasto de Ads do Mercado Livre por marca", f"Relatório de anúncios patrocinados, {_dt(ml['de'])} a {_dt(ml['ate'])}", [
            B.text(f"{B.brl(float(pm.get('Pendente', 0.0)))} de {B.brl(tot_ml)} ficaram como Pendente: o anúncio não liga a uma marca sem adivinhar. "
                   "Resolva informando a marca do produto ou o EAN do anúncio no Cadastro de produtos (Lucro real), ou incluindo o fornecedor na marca certa. A lista por valor está em Ads × faturamento.",
                   "warn" if pm.get("Pendente") else "ok", title="Pendente"),
            B.table(None, [col("marca", "Marca"), col("inv", "Gasto no relatório", "brl"), col("part", "Participação", "pct"), col("grade", "Gasto lançado na grade", "brl")],
                    linhas, page_size=20),
            B.table("Por que ficou pendente", [col("motivo", "Motivo"), col("n", "Anúncios", "int"), col("inv", "Gasto", "brl")],
                    [dict(motivo=r.motivo, n=int(r.n), inv=float(r.inv)) for r in p.sort_values("inv", ascending=False).itertuples()], page_size=10),
        ]))

    sm = x["sem_marca"]
    if len(sm):
        tab = sm.groupby(level=0).sum().sort_values(ascending=False)
        S.append(B.section("sem_verba", "Vende e não tem verba", "Fornecedores da base de pedidos que não estão em nenhuma marca do orçamento", [
            B.text("Se a ausência é intencional, nada a fazer. Se não, inclua o fornecedor numa marca da grade.", "info"),
            B.table(None, [col("seller", "Fornecedor"), col("fat", "Faturamento/mês (3m)", "brl")] + [col(c, c, "brl") for c in CANAIS],
                    [dict(seller=s, fat=float(v), **{c: _n(sm.get((s, c))) for c in CANAIS}) for s, v in tab.items()], page_size=15)]))

    S.append(B.section("como_ler", "Como ler", None, [B.text(
        "Média 3m: média do gasto real lançado nos 3 meses anteriores; sem lançamento, a média que você informou. "
        "Faturamento por marca vem da base de pedidos do ERP, em meses fechados; marca sem faturamento identificado fica pendente, não vira zero. "
        "Shopee e Amazon só têm gasto real se você lançar na grade.", "info")]))
    return dict(sections=S, extra=dict(orcamento=tela(ctx, x["mes"])))


def _n(v) -> float | None:
    try:
        return None if v is None or pd.isna(v) else float(v)
    except (TypeError, ValueError):
        return None


def _dt(s: str | None) -> str:
    if not s:
        return "—"
    a, m, d = str(s)[:10].split("-")
    return f"{d}/{m}/{a}"
