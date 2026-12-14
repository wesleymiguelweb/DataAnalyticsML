"""Calculadora de precificação para o Mercado Livre (mesma lógica da calculadora da Cargoos, ampliada).

Entradas por unidade: preço, custo, tipo de anúncio e comissão, imposto, envio, embalagem/operação, outros custos
variáveis, reserva de Ads e desconto bancado pelo vendedor. Tudo que é percentual incide sobre o preço efetivo
(preço − desconto), como a comissão e o imposto incidem na prática.

    lucro = P·(1 − c − t − o − a) − envio − embalagem − custo
    preço mínimo (lucro zero)      = (custo + envio + embalagem) / (1 − c − t − o − a)
    preço para a margem alvo m     = (custo + envio + embalagem) / (1 − c − t − o − a − m)
"""
from __future__ import annotations

import math
import re
from typing import Any

from . import core
from .ctx import Ctx
from .parsers import key
from .stats import div

COMISSAO_PADRAO = {"classico": 12.0, "premium": 17.0}  # faixas oficiais: 10–14% e 15–19%, conforme a categoria
LIMITE_FRETE = 79.0


def _n(p: dict, k: str, default: float = 0.0) -> float:
    v = p.get(k)
    try:
        x = float(str(v).replace(",", ".")) if v not in (None, "") else default
    except ValueError:
        x = default
    return x if math.isfinite(x) else default


def defaults(ctx: Ctx) -> dict:
    """Valores iniciais a partir das Premissas e do que foi medido nos relatórios."""
    P = ctx.P
    v = P.values
    reg = "simples" if v.get("imposto_pct") is None else ("mei" if v["imposto_pct"] == 0 else "personalizado")
    return dict(
        tipo="classico",
        comissao_classico=v.get("comissao_pct") if v.get("comissao_pct") is not None else COMISSAO_PADRAO["classico"],
        comissao_premium=(v.get("comissao_pct") + 5) if v.get("comissao_pct") is not None else COMISSAO_PADRAO["premium"],
        regime=reg, imposto_pct=v.get("imposto_pct") if v.get("imposto_pct") is not None else 4.0,
        envio=v.get("frete_unit") or 0.0, embalagem=v.get("custo_fixo_unit") or 0.0,
        outros_pct=v.get("outros_var_pct") or 0.0, ads_pct=v.get("promo_ads_pct") or 0.0,
        margem_alvo_pct=20.0, margem_min_pct=v.get("promo_margem_min_pct") or 10.0,
        fontes=dict(comissao=P.fonte.get("comissao_pct"), imposto=P.fonte.get("imposto_pct"), envio=P.fonte.get("frete_unit"),
                    embalagem=P.fonte.get("custo_fixo_unit"), ads=P.fonte.get("promo_ads_pct")),
        aviso_ads=_aviso_ads(ctx),
        **_ads_defaults(ctx),
    )


def _ads_defaults(ctx: Ctx) -> dict:
    """Aporte (parte das vendas que veio de Ads) e ROAS de referência, cada um com a fonte."""
    P = ctx.P
    out: dict = dict(ads_modo="aporte", incr_pct=round(ctx.incr * 100, 1), roas_marca={})
    ap = P.values.get("ads_aporte_pct")
    if ap is not None:
        out.update(aporte_pct=float(ap), fonte_aporte="Premissas (painel do Mercado Ads)")
    else:
        from .tab_campanhas import _aporte_mensal

        d = ctx.ds("campanhas")
        m = _aporte_mensal(ctx, d.df) if d is not None else []
        if m:
            out.update(aporte_pct=round(m[-1]["share"] * 100, 1), fonte_aporte=f"medido na conta toda em {m[-1]['mes']} (inclui anúncios sem Ads)")
        else:
            out.update(aporte_pct=None, fonte_aporte="ausente")
    pv = P.values
    if pv.get("painel_inv") and pv.get("painel_rec"):
        out.update(roas=round(pv["painel_rec"] / pv["painel_inv"], 2), fonte_roas="painel do Mercado Ads (Premissas › Conferência)")
    elif ctx.ca4 is not None:
        out.update(roas=round(ctx.ca4["tot"]["roas_limpo"] or 0, 2) or None, fonte_roas="relatório de campanhas, 4 semanas, sem pedidos atípicos")
    else:
        out.update(roas=None, fonte_roas="ausente")
    d = ctx.ds("campanhas")
    if d is not None:
        sem = core.semanas(d.df)
        g = d.df[d.df.de.isin(sem[-8:])].assign(marca=lambda x: x.camp.map(core.brand_of))
        for marca, gg in g.groupby("marca"):
            if marca != "Sem marca" and gg.inv.sum() >= 50:
                out["roas_marca"][marca] = round(float(gg.rec.sum() / gg.inv.sum()), 2)
    return out


def _aviso_ads(ctx: Ctx) -> str | None:
    if ctx.P.fonte.get("promo_ads_pct") != "medido":
        return None
    from .tab_cruzamento import conferencia_painel

    try:
        cp = conferencia_painel(ctx)
    except Exception:
        return None
    if cp and cp.get("gap_inv") is not None and cp["gap_inv"] < -0.05:
        return (f"A reserva de Ads vem do relatório de campanhas, que tem {abs(cp['gap_inv']) * 100:.0f}% menos investimento que o painel "
                "do Mercado Ads. O custo real de Ads tende a ser maior: ajuste o campo ou exporte o relatório com todas as campanhas.")
    return None


def _lucro(P: float, custo: float, fixos: float, v: float) -> float:
    return P * (1 - v) - fixos - custo


def calcular(p: dict) -> dict:
    preco = _n(p, "preco")
    custo = _n(p, "custo")
    tipo = p.get("tipo") if p.get("tipo") in ("classico", "premium") else "classico"
    cc = _n(p, "comissao_classico", COMISSAO_PADRAO["classico"]) / 100
    cp = _n(p, "comissao_premium", COMISSAO_PADRAO["premium"]) / 100
    c = cc if tipo == "classico" else cp
    regime = p.get("regime") or "simples"
    t = 0.0 if regime == "mei" else _n(p, "imposto_pct", 4.0) / 100
    o = _n(p, "outros_pct") / 100
    modo = "aporte" if p.get("ads_modo") == "aporte" else "percentual"
    aporte = min(max(_n(p, "aporte_pct") / 100, 0.0), 1.0)
    roas = _n(p, "roas")
    incr = min(max(_n(p, "incr_pct", 100.0) / 100, 0.0), 1.0)
    if modo == "aporte":
        # custo de Ads por unidade, na média: só a parte das vendas que veio de Ads paga clique, e cada uma custa preço ÷ ROAS
        a = aporte / roas if roas > 0 else 0.0
    else:
        a = _n(p, "ads_pct") / 100
    d = min(max(_n(p, "desconto_pct") / 100, 0.0), 0.95)
    envio, emb = _n(p, "envio"), _n(p, "embalagem")
    malvo = _n(p, "margem_alvo_pct", 20.0) / 100
    mmin = _n(p, "margem_min_pct", 10.0) / 100
    fixos = envio + emb
    v = c + t + o + a
    P = preco * (1 - d)
    avisos = []
    if preco <= 0:
        return dict(ok=False, avisos=["Informe o preço de venda."])
    parts = dict(comissao=P * c, imposto=P * t, outros=P * o, ads=P * a, envio=envio, embalagem=emb, custo=custo)
    lucro = P - sum(parts.values())
    margem = lucro / P
    lucro_antes_ads = lucro + parts["ads"]
    den_min = 1 - v
    preco_min = (custo + fixos) / den_min if den_min > 0 else None
    den_mmin = 1 - v - mmin
    preco_mmin = (custo + fixos) / den_mmin if den_mmin > 0 else None
    den_alvo = 1 - v - malvo
    preco_alvo = (custo + fixos) / den_alvo if den_alvo > 0 else None
    # desconto máximo sobre o preço de tabela que ainda deixa a margem mínima
    den_desc = preco * (1 - v - mmin)
    desc_max = max(0.0, min(1.0, 1 - (custo + fixos) / den_desc)) if den_desc > 0 else 0.0
    # Clássico × Premium no mesmo preço
    lc, lp = _lucro(P, custo, fixos, cc + t + o + a), _lucro(P, custo, fixos, cp + t + o + a)
    den_p = 1 - (cp + t + o + a)
    preco_premium_igual = (custo + fixos + lc) / den_p / (1 - d) if den_p > 0 else None
    escada = []
    for f in (0.85, 0.90, 0.95, 1.0, 1.05, 1.10, 1.15):
        pp = preco * f * (1 - d)
        lu = _lucro(pp, custo, fixos, v)
        escada.append(dict(fator=f - 1, preco=preco * f, lucro=lu, margem=lu / pp if pp else None, cruza=(preco * f < LIMITE_FRETE) != (preco < LIMITE_FRETE)))
    descontos = []
    for dd in (0.05, 0.10, 0.15, 0.20, 0.25, 0.30):
        pp = preco * (1 - dd)
        lu = _lucro(pp, custo, fixos, v)
        base = _lucro(preco, custo, fixos, v)
        descontos.append(dict(desconto=dd, preco=pp, lucro=lu, margem=lu / pp, vendas_para_empatar=(base / lu - 1) if lu > 0 and base > 0 else None))
    if P < LIMITE_FRETE and envio == 0:
        avisos.append("Abaixo de R$ 79, desde março de 2026 o Mercado Livre cobra um custo de envio por peso e medidas (Full, Coleta, Agência) ou um custo fixo por unidade (Flex). "
                      "Copie o valor do simulador de custos do Mercado Livre ou da tela do anúncio no campo de envio.")
    if P >= LIMITE_FRETE and envio == 0:
        avisos.append("A partir de R$ 79 o frete grátis é oferecido ao comprador e o custo fica com você, conforme peso e reputação. Informe esse valor no campo de envio.")
    if (preco < LIMITE_FRETE) != (P < LIMITE_FRETE):
        avisos.append("O desconto leva o preço para o outro lado de R$ 79: a regra de custo de envio muda. Revise o campo de envio para o preço com desconto.")
    if custo <= 0:
        avisos.append("Sem custo do produto, lucro, margem e ROI ficam superestimados.")
    if modo == "aporte" and roas <= 0:
        avisos.append("Informe o ROAS para calcular o custo de Ads.")
    lucro_org = lucro_antes_ads  # venda que não passou por anúncio
    via = lucro_org - P / roas if roas > 0 else None  # venda atribuída a Ads paga, sozinha, preço ÷ ROAS
    den_r = lucro_org - mmin * P
    den_pa = 1 - c - t - o - (1 / roas if roas > 0 else 0)
    ads = dict(
        modo=modo, aporte=aporte if modo == "aporte" else None, roas=roas if roas > 0 else None, pct_efetivo=a, custo_unit=P * a,
        lucro_organico=lucro_org, lucro_via_ads=via, margem_via_ads=via / P if via is not None else None,
        roas_margem_min=P / den_r if den_r > 0 else None, incr=incr,
        valor_incremental=(incr * lucro_org - P / roas) if roas > 0 else None,
        preco_minimo_via_ads=((custo + fixos) / den_pa / (1 - d)) if roas > 0 and den_pa > 0 else None,
        tacos_anuncio=a,
    )
    if via is not None and via < 0 <= lucro:
        valor = f"{abs(via):.2f}".replace(".", ",")
        avisos.append(f"Na média o anúncio dá lucro, mas cada venda que vem de Ads dá prejuízo de R$ {valor}: "
                      "o lucro das vendas orgânicas está pagando a publicidade.")
    status = "prejuizo" if lucro < 0 else ("abaixo" if margem < mmin else ("ok" if margem < malvo else "otimo"))
    return dict(
        ok=True, preco=preco, preco_efetivo=P, tipo=tipo, partes=parts, lucro=lucro, margem=margem, roi=lucro / custo if custo > 0 else None,
        markup=P / custo if custo > 0 else None, repasse=P - parts["comissao"] - envio, lucro_antes_ads=lucro_antes_ads,
        roas_equilibrio=P / lucro_antes_ads if lucro_antes_ads > 0 else None, preco_minimo=preco_min / (1 - d) if preco_min is not None else None,
        preco_alvo=preco_alvo / (1 - d) if preco_alvo is not None else None, preco_margem_min=preco_mmin / (1 - d) if preco_mmin is not None else None, margem_alvo=malvo, margem_min=mmin, desconto_max=desc_max,
        classico=dict(comissao=cc, lucro=lc, margem=lc / P), premium=dict(comissao=cp, lucro=lp, margem=lp / P), preco_premium_mesmo_lucro=preco_premium_igual,
        escada=escada, descontos=descontos, status=status, avisos=avisos, ads=ads,
    )


def buscar(ctx: Ctx, q: str, limite: int = 12) -> list[dict]:
    """Anúncios cujo título contém todas as palavras buscadas, com preço médio realizado e custo do arquivo de custos."""
    termos = [w for w in re.findall(r"[a-z0-9]+", key(q or "")) if len(w) > 1]
    d = ctx.ds("publicacoes") or ctx.ds("publicacoes_hist")
    if d is None:
        return []
    g = d.df.groupby("id").agg(titulo=("titulo", "first"), sku=("sku", lambda x: next((v for v in x if v), "")), status=("status", "first"),
                               rec=("rec", "sum"), uni=("uni", "sum"), vendas=("vendas", "sum"), vis=("vis", "sum")).reset_index()
    if termos:
        kt = g.titulo.map(key)
        m = kt.map(lambda t: all(w in t for w in termos))
        g = g[m | (g.id == q.strip())]
    g = g.sort_values("rec", ascending=False).head(limite)
    cs = ctx.custos
    out = []
    com_ads = ctx.ds("ads_anuncio") is not None
    if com_ads:
        from . import tab_investimento
        from .parsers import idn as _idn
    for r in g.itertuples():
        crow = cs["id"].get(r.id) or (cs["sku"].get(r.sku) if r.sku else None) or {}
        out.append(dict(id=r.id, titulo=r.titulo, marca=core.brand_of(r.titulo), status=r.status, preco=(r.rec / r.uni) if r.uni else None,
                        preco_atual=crow.get("preco"), custo=crow.get("custo"), vendas=float(r.vendas), conv=(r.vendas / r.vis) if r.vis else None,
                        ads=tab_investimento.anuncio_ads(ctx, _idn(r.id)) if com_ads else None))
    return out


def build(ctx: Ctx) -> Any:
    from . import blocks as B

    dft = defaults(ctx)
    origem = [f"comissão {dft['fontes']['comissao']}", f"imposto {dft['fontes']['imposto']}", f"envio {dft['fontes']['envio']}",
              f"Ads {dft['fontes']['ads']}"]
    return dict(sections=[B.section("sobre", "Como a conta é feita", None, [B.text(
        "Mesma lógica da calculadora da Cargoos: preço menos comissão do Mercado Livre, imposto, envio, embalagem e custo do produto. "
        "Aqui também entram reserva para Ads, desconto e margem alvo. Comissão e imposto incidem sobre o preço já com desconto. "
        "Faixas de comissão do Mercado Livre: 10% a 14% no Clássico e 15% a 19% no Premium, conforme a categoria; confira a da sua categoria no anúncio. "
        f"Valores iniciais vêm das Premissas ({', '.join(origem)}).", "info")])], extra=dict(defaults=dft))
