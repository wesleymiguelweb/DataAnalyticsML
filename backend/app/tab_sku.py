"""Decisão por produto (EAN): quanto cada produto fatura, quanto sobra depois de Ads e custos, e o que fazer com a verba.

Chave do produto: EAN. A coluna SKU do relatório de publicações traz o EAN (validado pelo dígito verificador); anúncio sem EAN válido
recebe o EAN que você informa no cadastro de produtos (cadastro.py).

Medidas (os nomes são os da tela):
  Faturamento bruto       vendas brutas do relatório de publicações (sem descontar tarifas, cancelamentos ou devoluções)
  Faturamento via Ads     receita que o Ads atribui aos anúncios patrocinados do produto
  Faturamento orgânico    faturamento bruto − faturamento assistido pelo Ads (nunca negativo)
  Investimento em Ads     gasto dos anúncios patrocinados do produto
  Faturamento pós-Ads     faturamento bruto − investimento em Ads
  Faturamento unitário    faturamento bruto ÷ unidades vendidas
  Custo total             custo unitário × unidades + (frete + embalagem) × vendas + (tarifa + imposto + outros) × faturamento bruto
  Lucro antes do Ads      faturamento bruto − custo total
  Lucro depois do Ads     lucro antes do Ads − investimento em Ads
  Margem antes do Ads     lucro antes do Ads ÷ faturamento bruto; o equilíbrio de ROAS é 1 ÷ essa margem
  Previsibilidade         média mensal do período comparada com a média mensal do ano (relatório de publicações do ano)
  Situação do estoque     ativo ou inativo, cruzado com o estoque do ERP pelo código informado no cadastro

Ordem da decisão (vale a primeira regra que bate):
 1. Anúncio inativo sem venda → encerrar ou reativar.
 2. Sem venda, com visitas acima do limite de zero venda → revisar página e preço.
 3. Sem venda, com poucas visitas → dar tráfego ou tirar do catálogo.
 4. Vende, com cobertura de estoque abaixo de COBERTURA_MIN_DIAS → repor antes de mexer em verba.
 5. Inativo com venda → reativar antes de Ads (verba em anúncio parado não rende).
 6. Vende, sem custo unitário no cadastro → não decidir Ads.
 7. Margem antes do Ads ≤ 0 → corrigir preço ou custo.
 8. Com Ads, ROAS abaixo do equilíbrio otimista (incrementalidade no alto da faixa) e gasto ≥ verba mínima → reduzir Ads.
    Verba mínima = preço por venda ÷ ROAS de equilíbrio: abaixo disso, ficar sem venda ainda não prova nada → observar Ads.
 9. Com Ads e ROAS ≥ equilíbrio pessimista (incrementalidade no baixo da faixa) e ≥ ESCALA × equilíbrio → escalar Ads, com quanto e em qual campanha.
10. Com Ads entre os dois → manter Ads (se abaixo do equilíbrio central, a decisão depende da incrementalidade).
11. Sem Ads, vende com margem positiva e orgânico ≥ 50% → testar Ads.
12. Demais casos → manter.

O retorno marginal do Ads é estimado por regressão entre produtos (receita assistida sobre investimento). É sinal de associação, não experimento.
"""
from __future__ import annotations

import calendar
import math
import re
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

from . import alinhamento as AL
from . import blocks as B
from . import cadastro as CD
from . import core
from . import lancamentos as LC
from . import vendas_ml as VML
from . import origem as O
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import idn
from .tab_catalogo import visitas_para_zero

ESCALA = 1.30  # ROAS a partir do qual vale escalar: 30% acima do equilíbrio
COBERTURA_MIN_DIAS = 14
CONF_VENDAS = 10
CONF_VIS = 100
MIN_VIS_REF = 30
PASSO_VERBA = 0.20  # passo sugerido para escalar ou reduzir: 20% por vez, reavaliado depois
N_MIN_REGRESSAO = 30
MIN_VENDAS_HIST = 3  # abaixo disso o histórico do ano é curto demais para julgar a previsibilidade
FAIXA_ALTA = (0.7, 1.3)  # média mensal do período ÷ média mensal do ano dentro desta faixa = previsível
FAIXA_MEDIA = (0.5, 1.5)

ORDEM = [
    ("Encerrar ou reativar", "baixo"),
    ("Revisar página e preço", "alto"),
    ("Dar tráfego ou tirar do catálogo", "warn"),
    ("Repor estoque", "alto"),
    ("Reativar antes de Ads", "warn"),
    ("Falta custo: não decidir Ads", "warn"),
    ("Corrigir preço ou custo", "alto"),
    ("Reduzir Ads", "alto"),
    ("Observar Ads", "info"),
    ("Escalar Ads", "ok"),
    ("Manter Ads", "info"),
    ("Testar Ads", "info"),
    ("Manter", "info"),
]
TOM = dict(ORDEM)

# Medidas que a tela explica: nome, como é calculada, de onde vem. Mesmo texto da tela e da documentação.
DICIONARIO = [
    ("Faturamento bruto", "Vendas brutas do relatório de publicações, somadas por produto (EAN). Sem descontar tarifas, cancelamentos ou devoluções.", "Publicações"),
    ("Faturamento via Ads", "Receita que o Ads atribui aos anúncios patrocinados do produto.", "Anúncios patrocinados"),
    ("Faturamento orgânico", "Faturamento bruto menos o que o Ads assistiu. Nunca negativo.", "Publicações × vendas por publicidade"),
    ("Investimento em Ads", "Gasto dos anúncios patrocinados do produto no período.", "Anúncios patrocinados"),
    ("Faturamento pós-Ads", "Faturamento bruto menos investimento em Ads.", "Publicações × anúncios patrocinados"),
    ("Faturamento unitário", "Faturamento bruto dividido pelas unidades vendidas.", "Publicações"),
    ("Custo unitário", "Custo de compra de 1 unidade, informado no cadastro (ou no arquivo de custos).", "Cadastro de produtos"),
    ("Tarifa e imposto", "Tarifa do Mercado Livre pelo tipo do anúncio (Clássico ou Premium) mais impostos e outros custos variáveis, sobre o faturamento bruto.", "Premissas e cadastro"),
    ("Custo total", "Custo unitário × unidades + (frete + embalagem) × vendas + (tarifa + imposto + outros) × faturamento bruto.", "Cálculo"),
    ("Lucro antes do Ads", "Faturamento bruto menos custo total.", "Cálculo"),
    ("Lucro depois do Ads", "Lucro antes do Ads menos investimento em Ads.", "Cálculo"),
    ("Margem antes do Ads", "Lucro antes do Ads dividido pelo faturamento bruto.", "Cálculo"),
    ("ROAS de equilíbrio", "1 ÷ (margem antes do Ads × incrementalidade): o ROAS abaixo disso dá prejuízo. Com a faixa de incrementalidade das Premissas, "
                           "sai também o equilíbrio otimista (para reduzir) e o pessimista (para escalar).", "Cálculo e Premissas"),
    ("Verba mínima", "Preço por venda ÷ ROAS de equilíbrio: o gasto a partir do qual se espera uma venda que pague o Ads. Abaixo dele, ficar sem venda não basta para reduzir.", "Cálculo"),
    ("Previsibilidade", "Média mensal do período dividida pela média mensal do ano. Entre 0,7 e 1,3 é alta; entre 0,5 e 0,7 ou 1,3 e 1,5 é média; fora disso, baixa.", "Publicações do ano"),
    ("Situação do estoque", "Ativo ou inativo do anúncio, cruzado com o estoque do ERP pelo código informado no cadastro.", "Cadastro × estoque do ERP"),
    ("Cobertura (dias)", "Estoque ÷ venda diária do período.", "Estoque × publicações"),
]


def _f(v: Any) -> float | None:
    if v is None:
        return None
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(x) or math.isinf(x) else x


def _pc(x: float | None) -> str:
    return "—" if x is None else B.pc(x)


def _dt(s: str | None) -> str:
    """2026-12-03 → 03/12/2026."""
    if not s:
        return "—"
    a, m, d = str(s)[:10].split("-")
    return f"{d}/{m}/{a}"


def _brl(x: float | None) -> str:
    return "—" if x is None else B.brl(x)


def _fracao(de: str | None, ate: str | None) -> float | None:
    """Parte do mês que o período cobre: dias do período ÷ dias do mês (se o período cabe num mês) ou ÷ 30,44."""
    if not de or not ate:
        return None
    d0, d1 = date.fromisoformat(de), date.fromisoformat(ate)
    dias = (d1 - d0).days + 1
    if d0.year == d1.year and d0.month == d1.month:
        return dias / calendar.monthrange(d0.year, d0.month)[1]
    return dias / 30.44


def _decidir(r: dict, nz: int | None) -> tuple[str, str]:
    """Decisão e motivo de um produto. A ordem importa: cada regra só vale se as anteriores não bateram."""
    est = r.get("estoque")
    if not r["ativo"] and r["vendas"] == 0:
        if est is not None and est <= 0:
            return "Encerrar ou reativar", "anúncio inativo, sem venda e sem estoque: reative quando repor"
        if est is not None and est > 0:
            return "Encerrar ou reativar", "anúncio inativo com estoque e sem venda no período: verificar o motivo da pausa"
        return "Encerrar ou reativar", "anúncio inativo e sem venda no período"
    if r["vendas"] == 0:
        if nz is not None and r["vis"] >= nz:
            return "Revisar página e preço", f"{r['vis']:.0f} visitas sem venda, acima do limite de {nz} para julgar a conversão"
        return "Dar tráfego ou tirar do catálogo", f"{r['vis']:.0f} visitas: poucas para julgar a conversão"
    if r["cob"] is not None and r["cob"] < COBERTURA_MIN_DIAS:
        return "Repor estoque", f"cobertura de {r['cob']:.0f} dias (mínimo {COBERTURA_MIN_DIAS})"
    if not r["ativo"]:
        return "Reativar antes de Ads", "vende, mas o anúncio está inativo: verba nele não rende"
    if r["m"] is None:
        return "Falta custo: não decidir Ads", r.get("motivo_sem_margem") or "custo unitário não informado no cadastro"
    if r["m"] <= 0:
        return "Corrigir preço ou custo", f"margem antes do Ads de {_pc(r['m'])}"
    eq = r["roas_eq"]
    eq_ot, eq_pe = r.get("roas_eq_ot") or eq, r.get("roas_eq_pe") or eq
    if r["inv"] > 0:
        roas = r["roas"] or 0.0
        vmin = r.get("verba_min")
        onde = f" na campanha “{r['campanha']}”" if r.get("campanha") else ""
        if roas < eq_ot:
            if vmin is not None and r["inv"] < vmin:
                return "Observar Ads", (f"ROAS {B.n(roas, 2)} com só {_brl(r['inv'])} gastos: uma venda de {_brl(r.get('ticket'))} paga o Ads a partir de {_brl(vmin)} "
                                        f"(preço ÷ equilíbrio de {B.n(eq, 2)}). Ainda é cedo para cortar")
            corte = r["inv"] * PASSO_VERBA
            return "Reduzir Ads", (f"ROAS {B.n(roas, 2)} abaixo do equilíbrio mesmo se {B.pc(r.get('incr_hi') or 0, 0)} da venda atribuída for nova ({B.n(eq_ot, 2)}). "
                                   f"Cortar {_brl(corte)} por mês (−{PASSO_VERBA:.0%}){onde} ou subir o ROAS objetivo; reavaliar em 14 dias")
        if roas >= eq_pe and roas >= ESCALA * eq:
            mais = r["inv"] * PASSO_VERBA
            return "Escalar Ads", (f"ROAS {B.n(roas, 2)} dá lucro mesmo se só {B.pc(r.get('incr_lo') or 0, 0)} da venda atribuída for nova (equilíbrio {B.n(eq_pe, 2)}). "
                                   f"Pôr mais {_brl(mais)} por mês (cerca de {B.brl(mais / 30, 2 if mais < 300 else 0)} por dia, +{PASSO_VERBA:.0%}){onde}; reavaliar em 14 dias")
        if roas < eq:
            return "Manter Ads", f"ROAS {B.n(roas, 2)} entre {B.n(eq_ot, 2)} e {B.n(eq, 2)}: dá lucro ou prejuízo conforme a parte da venda que é nova. Não mexer sem teste"
        return "Manter Ads", f"ROAS {B.n(roas, 2)} acima do equilíbrio ({B.n(eq, 2)}), mas abaixo de {B.n(max(eq_pe, ESCALA * eq), 2)} para escalar com segurança"
    if r["org_pct"] is not None and r["org_pct"] >= 0.5 and r["vendas"] >= CONF_VENDAS:
        return "Testar Ads", f"vende sem Ads com margem antes do Ads de {_pc(r['m'])}"
    return "Manter", "sem Ads e sem sinal para mudar"


def _regressao(pts: pd.DataFrame, roas_eq_geral: float | None) -> dict:
    """Receita assistida em função do investimento, entre produtos com Ads. Retorno marginal = inclinação."""
    n = len(pts)
    out = dict(n=n, b=None, a=None, r2=None, lo=None, hi=None, roas_eq=roas_eq_geral, veredito="", tom="warn")
    if n < N_MIN_REGRESSAO:
        out["veredito"] = f"Só {n} produto(s) com Ads e receita assistida; o mínimo para a regressão é {N_MIN_REGRESSAO}. Não estimo o retorno marginal."
        return out
    x, y = pts.inv.to_numpy(float), pts.rec_ads.to_numpy(float)
    X = np.column_stack([np.ones(n), x])
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    a, b = float(beta[0]), float(beta[1])
    res = y - X @ beta
    sse = float(res @ res)
    sst = float(((y - y.mean()) ** 2).sum())
    r2 = 1 - sse / sst if sst > 0 else None
    sxx = float(((x - x.mean()) ** 2).sum())
    se_b = math.sqrt((sse / (n - 2)) / sxx) if sxx > 0 else None
    lo, hi = (b - 1.96 * se_b, b + 1.96 * se_b) if se_b is not None else (None, None)
    out.update(a=a, b=b, r2=r2, lo=lo, hi=hi)
    if roas_eq_geral is None:
        out["veredito"] = "Sem margem informada: não dá para comparar o retorno marginal com o equilíbrio."
    elif lo is not None and lo > roas_eq_geral:
        out.update(tom="ok", veredito=f"Retorno marginal acima do equilíbrio ({roas_eq_geral:.2f}) com 95% de confiança: verba adicional tende a render. É associação entre produtos, não teste.")
    elif hi is not None and hi < roas_eq_geral:
        out.update(tom="alto", veredito=f"Retorno marginal abaixo do equilíbrio ({roas_eq_geral:.2f}) com 95% de confiança: verba adicional tende a dar prejuízo.")
    else:
        out.update(tom="info", veredito=f"Inconclusivo: o intervalo de confiança cruza o equilíbrio ({roas_eq_geral:.2f}). Não escale só por este número.")
    return out


# ------------------------------------------------------------------ preparo: EAN de cada anúncio

def _prepara(df: pd.DataFrame, manual: dict[str, str]) -> pd.DataFrame:
    """Uma linha por anúncio (ou variação) com o EAN de origem: relatório ou cadastro. Sem EAN válido, ean fica vazio."""
    p = df.copy()
    p["idn"] = p.id.map(idn)
    res = p.sku.map(CD.ean_do_relatorio)
    rel = pd.Series([r[0] for r in res], index=p.index)
    sit = pd.Series([r[1] for r in res], index=p.index)
    man = p.idn.map(lambda i: manual.get(i, ""))
    p["ean"] = np.where(rel != "", rel, man)
    p["ean_origem"] = np.where(rel != "", "relatório", np.where(man != "", "cadastro (anúncio)", ""))
    p["ean_situacao"] = np.where(man != "", "EAN informado no cadastro", sit)
    return p


def universo(ctx: Ctx) -> pd.DataFrame | None:
    """Produtos (EAN) do período recente com venda ou anúncio, com faturamento. Base da tela de cadastro."""
    pub = ctx.ds("publicacoes")
    if pub is None or pub.df is None or pub.df.empty:
        return None
    P0 = _prepara(pub.df, CD.ean_dos_anuncios(ctx.cadastro))
    com = P0[P0.ean != ""]
    if com.empty:
        return pd.DataFrame(columns=["ean", "titulo", "anuncios", "vendas", "uni", "rec"])
    g = com.groupby("ean").agg(anuncios=("id", "nunique"), vendas=("vendas", "sum"), uni=("uni", "sum"), rec=("rec", "sum")).reset_index()
    g["titulo"] = g.ean.map(com.sort_values("rec").groupby("ean").titulo.last())
    return g.sort_values("rec", ascending=False).reset_index(drop=True)


def anuncios_sem_ean(ctx: Ctx) -> pd.DataFrame | None:
    pub = ctx.ds("publicacoes")
    if pub is None or pub.df is None or pub.df.empty:
        return None
    P0 = _prepara(pub.df, CD.ean_dos_anuncios(ctx.cadastro))
    s = P0[P0.ean == ""][["idn", "titulo", "vendas", "rec", "ean_situacao"]]
    return s.sort_values("rec", ascending=False).reset_index(drop=True)


def cadastro_tela(ctx: Ctx, dados: dict | None) -> dict:
    """O que a tela de cadastro mostra: um produto por linha com o que já foi informado, e os anúncios vendidos sem EAN."""
    cad = CD.mapa(dados)
    manual = CD.ean_dos_anuncios(dados)
    u = universo(ctx)
    cod_base = _codigos_erp(ctx)
    from . import ads_base as AB
    M = AB.marcas(ctx)

    def mk(ean: str) -> dict:
        x = M.get(ean) or {}
        if x.get("origem") == "informada no cadastro":
            return dict(marca_app="", marca_origem="")
        return dict(marca_app=x.get("marca", "Pendente") if x else "Pendente", marca_origem=x.get("origem") or x.get("motivo", "") if x else "sem ligação")
    produtos: list[dict] = []
    vistos: set[str] = set()
    if u is not None:
        for r in u.itertuples(index=False):
            c = cad.get(r.ean, {})
            vistos.add(r.ean)
            produtos.append(dict(ean=r.ean, titulo=_tit(r.titulo, 90), anuncios=int(r.anuncios), vendas=float(r.vendas), uni=float(r.uni), rec=float(r.rec),
                                 tipo=c.get("tipo", ""), codigo_erp=c.get("codigo_erp", ""), custo_unitario=c.get("custo_unitario"),
                                 frete_venda=c.get("frete_venda"), embalagem_venda=c.get("embalagem_venda"), codigo_erp_base=cod_base.get(r.ean, ""),
                                 marca=c.get("marca", ""), **mk(r.ean)))
    for ean, c in cad.items():  # cadastrado, mas sem venda no período: continua editável
        if ean not in vistos:
            produtos.append(dict(ean=ean, titulo="(sem venda no período)", anuncios=0, vendas=0.0, uni=0.0, rec=0.0, tipo=c.get("tipo", ""),
                                 codigo_erp=c.get("codigo_erp", ""), custo_unitario=c.get("custo_unitario"), frete_venda=c.get("frete_venda"),
                                 embalagem_venda=c.get("embalagem_venda"), codigo_erp_base=cod_base.get(ean, ""), marca=c.get("marca", ""), **mk(ean)))
    sa = anuncios_sem_ean(ctx)
    sem = []
    if sa is not None:
        for r in sa.itertuples(index=False):
            if float(r.vendas) > 0 or manual.get(r.idn):
                sem.append(dict(idn=r.idn, titulo=_tit(r.titulo, 90), vendas=float(r.vendas), rec=float(r.rec), situacao=r.ean_situacao,
                                ean_informado=manual.get(r.idn, "")))
    return dict(produtos=produtos, sem_ean=sem, campos=[dict(key=k, label=r, ajuda=a) for k, r, a in CD.CAMPOS],
                tipo_padrao="Clássico" if ctx.P.values.get("tp_tipo_padrao") == "classico" else "Premium",
                total=len(produtos), com_custo=sum(1 for p in produtos if p["custo_unitario"] is not None),
                com_venda=sum(1 for p in produtos if p["rec"] > 0),
                com_custo_venda=sum(1 for p in produtos if p["rec"] > 0 and p["custo_unitario"] is not None),
                rec_custo_pct=(sum(p["rec"] for p in produtos if p["custo_unitario"] is not None) / sum(p["rec"] for p in produtos)
                               if sum(p["rec"] for p in produtos) else None),
                com_tipo=sum(1 for p in produtos if p["tipo"]), sem_ean_n=len(sem),
                sem_marca=sum(1 for p in produtos if not p["marca"] and p["marca_app"] == "Pendente" and p["rec"] > 0),
                marcas_orcamento=[m["nome"] for m in AB.config(ctx).get("marcas", [])])


# ------------------------------------------------------------------ cálculo por produto

def _tacos_unico(ctx: Ctx, de, ate, inv: float, rec: float) -> float | None:
    """TACOS do período das publicações pela regra única (ads_base): gasto e faturamento da conta nos mesmos dias.
    Sem as bases da conta para esse período, a conta local: gasto dos anúncios ÷ faturamento das publicações."""
    from . import ads_base as AB

    t = AB.tacos_ml(ctx, de, ate) if de and ate else None
    return t if t is not None else ((inv / rec) if rec else None)


def _tarifa(P, tipo: str) -> tuple[float | None, str]:
    """Tarifa do Mercado Livre pelo tipo do anúncio. Usa o valor informado; sem ele, o padrão provisório do app, marcado como tal."""
    key = "tp_comissao_classico_pct" if tipo == "Clássico" else "tp_comissao_premium_pct"
    if P.values.get(key) is not None:
        return P.pct(key), ("informada" if P.fonte.get(key) == "informado" else "padrão provisório")
    if P.values.get("comissao_pct") is not None:
        return P.pct("comissao_pct"), "premissa"
    return None, "ausente"


def _por_venda(valor_cadastro, P, chave_premissa: str, chave_padrao: str, medio: float | None = None) -> tuple[float | None, str]:
    if valor_cadastro is not None:
        return float(valor_cadastro), "cadastro"
    if medio is not None:
        return float(medio), "lançamentos (média do período)"
    if P.values.get(chave_premissa) is not None:
        return P.num(chave_premissa), "premissa"
    if P.values.get(chave_padrao) is not None:
        return P.num(chave_padrao), "padrão provisório"
    return None, "ausente"


def _situacao_estoque(ativo: bool, est: float | None) -> str:
    if est is None:
        return "Ativo, estoque não informado" if ativo else "Inativo, estoque não informado"
    if ativo:
        return "Ativo com estoque" if est > 0 else "Ativo sem estoque: vai parar"
    return "Inativo por falta de estoque" if est <= 0 else "Inativo com estoque: verificar"


def _previsao(rec_r: float, dias_r: int | None, vendas_r: float, hist: dict | None, dias_h: int | None) -> tuple[str, float | None]:
    if hist is None:
        return "Não medida", None
    if hist["vendas_h"] <= 0 or hist["rec_h"] <= 0:
        return ("Novo ou retomado" if rec_r > 0 else "Sem venda no período e no ano"), None
    if rec_r <= 0 or not dias_r or not dias_h:
        return "Parou de vender", None
    ratio = (rec_r / dias_r) / (hist["rec_h"] / dias_h)
    if hist["vendas_h"] < MIN_VENDAS_HIST:
        return "Baixa", ratio
    if FAIXA_ALTA[0] <= ratio <= FAIXA_ALTA[1]:
        return "Alta", ratio
    if FAIXA_MEDIA[0] <= ratio <= FAIXA_MEDIA[1]:
        return "Média", ratio
    return "Baixa", ratio


EH_ML = re.compile(r"MERCADO\s*LIVRE|MELI|^ML\b")


def _pedidos(ctx: Ctx, de: str | None, ate: str | None) -> dict | None:
    """Base de pedidos do ERP: estoque por EAN (foto da exportação), código do ERP, demanda de 30 dias em todos os canais
    (o estoque é um só para todos) e vendas fora do Mercado Livre. None sem a base."""
    pe = ctx.ds("pedidos")
    if pe is None or pe.df is None or pe.df.empty:
        return None
    d = pe.df[pe.df.ean != ""]
    snap = d.drop_duplicates("ean", keep="last").set_index("ean")
    dd = d[d.data.notna()]
    ref = pe.meta.get("estoque_em") or pe.meta.get("ate")
    ini30 = (pd.Timestamp(ref) - pd.Timedelta(days=29)).strftime("%Y-%m-%d")
    ini90 = (pd.Timestamp(ref) - pd.Timedelta(days=89)).strftime("%Y-%m-%d")
    ml = dd.canal.str.contains(EH_ML, regex=True)
    j30 = dd[(dd.data >= ini30) & (dd.data <= ref)]
    per = dd[(dd.data >= de) & (dd.data <= ate)] if de and ate else dd.iloc[0:0]
    j90 = dd[(dd.data >= ini90) & (dd.data <= ref)]
    fora = j90[~ml.loc[j90.index]].groupby("ean").agg(rec_fora=("total", "sum"), uni_fora=("qtde", "sum"),
                                                      canais=("canal", lambda s: ", ".join(sorted(set(s)))))
    return dict(est=snap.est_total.to_dict(), full=snap.est_full.to_dict(), codigo=snap.codigo.to_dict(), seller=snap.seller.to_dict(),
                descricao=snap.descricao.to_dict(), dem30=j30.groupby("ean").qtde.sum().to_dict(),
                fora_per=per[~ml.loc[per.index]].groupby("ean").total.sum().to_dict(), ml_per=float(per[ml.loc[per.index]].total.sum()),
                ml_canais={k: float(v) for k, v in per[ml.loc[per.index]].groupby("canal").total.sum().sort_values(ascending=False).items()},
                fora90=fora, ml90=j90[ml.loc[j90.index]].groupby("ean").total.sum().to_dict(), estoque_em=ref, ini90=ini90,
                fornecedores=[k for k in d.groupby("seller").total.sum().sort_values(ascending=False).index if k])


def _codigos_erp(ctx: Ctx) -> dict[str, str]:
    """EAN → código do ERP, tirado da base de pedidos (cada EAN tem um código só)."""
    pe = ctx.ds("pedidos")
    if pe is None or pe.df is None or pe.df.empty:
        return {}
    d = pe.df[(pe.df.ean != "") & (pe.df.codigo != "")]
    return d.drop_duplicates("ean").set_index("ean").codigo.to_dict()


def dados(ctx: Ctx) -> dict | None:
    pub = ctx.ds("publicacoes")
    if pub is None or pub.df is None or pub.df.empty:
        return None
    manual = CD.ean_dos_anuncios(ctx.cadastro)
    cad = CD.mapa(ctx.cadastro)
    P = ctx.P
    P0 = _prepara(pub.df, manual)
    sem_ean_linhas = P0[P0.ean == ""]
    com = P0[P0.ean != ""]
    if com.empty:
        return None
    sem_ean_n = int(sem_ean_linhas.id.nunique())
    sem_ean_com_venda = int(sem_ean_linhas.loc[sem_ean_linhas.vendas > 0, "id"].nunique())
    sem_ean_rec = float(sem_ean_linhas.rec.sum())
    invalidos = int(sem_ean_linhas.ean_situacao.isin(["não é EAN", "dois códigos no mesmo anúncio (kit?)"]).sum())

    g = com.groupby("ean").agg(anuncios=("id", "nunique"), vis=("vis", "sum"), vendas=("vendas", "sum"), uni=("uni", "sum"), rec=("rec", "sum")).reset_index()
    g["ativo"] = g.ean.map(com.groupby("ean").status.apply(lambda s: bool((s == "Ativa").any())))
    g["titulo"] = g.ean.map(com.sort_values("rec").groupby("ean").titulo.last())
    idn2ean = com.sort_values("rec").groupby("idn").ean.last().to_dict()

    # Ads: investimento e receita por anúncio patrocinado, atribuídos ao EAN do anúncio
    ads = ctx.ds("ads_anuncio")
    camp_e: dict[str, str] = {}
    inv_total = 0.0
    ads_e = pd.DataFrame(columns=["inv", "rec_ads"]).astype(float)
    sem_ads_ean = 0.0
    if ads is not None and ads.df is not None and not ads.df.empty:
        ag = ads.df.groupby("idn").agg(inv=("inv", "sum"), rec_ads=("rec", "sum")).reset_index()
        inv_total = float(ag.inv.sum())
        ag["ean"] = ag.idn.map(idn2ean)
        sem_ads_ean = float(ag.loc[ag.ean.isna(), "inv"].sum())
        ads_e = ag.dropna(subset=["ean"]).groupby("ean")[["inv", "rec_ads"]].sum()
        if "camp" in ads.df:  # campanha que mais gasta com os anúncios do produto: onde escalar ou cortar
            ce = ads.df.assign(ean=ads.df.idn.map(idn2ean)).dropna(subset=["ean"]).groupby(["ean", "camp"]).inv.sum().reset_index().sort_values("inv")
            camp_e = ce.drop_duplicates("ean", keep="last").set_index("ean").camp.astype(str).to_dict()

    # Vendas assistidas: a venda foi do anúncio vendido, puxada por um anúncio patrocinado
    vp = ctx.ds("vendas_pub")
    vs = pd.DataFrame(columns=["vendas_ass", "rec_ass"]).astype(float)
    sem_vp_ean = 0.0
    if vp is not None and vp.df is not None and not vp.df.empty:
        v = vp.df.groupby("idn_ven").agg(vendas_ass=("vendas", "sum"), rec_ass=("rec", "sum")).reset_index()
        v["ean"] = v.idn_ven.map(idn2ean)
        sem_vp_ean = float(v.loc[v.ean.isna(), "rec_ass"].sum())
        vs = v.dropna(subset=["ean"]).groupby("ean")[["vendas_ass", "rec_ass"]].sum()

    # Arquivo interno de custos: só preenche o que o cadastro não informou
    cu = ctx.ds("custos")
    custo_arq: dict[str, dict] = {}
    if cu is not None and cu.df is not None and not cu.df.empty:
        for r in cu.df.itertuples(index=False):
            ean = CD.ean_do_relatorio(r.sku)[0] or idn2ean.get(idn(r.id), "")
            if not ean:
                continue
            row = dict(custo=_f(r.custo), margem=_f(r.margem), codigo=str(r.codigo or "").strip())
            custo_arq[ean] = {k: v for k, v in row.items() if v not in (None, "")}

    # Estoque do ERP: uma linha por código e canal; soma os canais de cada código
    ca = ctx.ds("canais")
    est_cod: dict[str, float] = {}
    if ca is not None and ca.df is not None and not ca.df.empty:
        c = ca.df.copy()
        c["codigo"] = c.codigo.astype(str).str.strip()
        c["canal"] = c.canal.fillna("")
        est_cod = c.groupby(["codigo", "canal"]).estoque.first().groupby(level=0).sum().to_dict()

    # Histórico do ano para a previsibilidade
    hist = ctx.ds("publicacoes_hist")
    hist_por_ean: dict[str, dict] = {}
    dias_h = None
    if hist is not None and hist.df is not None and not hist.df.empty:
        H = _prepara(hist.df, manual)
        H = H[H.ean != ""]
        for e, r in H.groupby("ean").agg(rec_h=("rec", "sum"), vendas_h=("vendas", "sum")).iterrows():
            hist_por_ean[e] = dict(rec_h=float(r.rec_h), vendas_h=float(r.vendas_h))
        dias_h = AL.dias_entre(hist.meta.get("de"), hist.meta.get("ate"))

    de, ate = pub.meta.get("de"), pub.meta.get("ate")
    dias = AL.dias_entre(de, ate)
    rec_total = float(P0.rec.sum())  # tudo que o relatório traz, inclusive o que não tem EAN
    base = g[g.vis >= MIN_VIS_REF]
    ref_conv = float(base.vendas.sum()) / float(base.vis.sum()) if float(base.vis.sum()) else None
    nz = visitas_para_zero(ref_conv)
    PD = _pedidos(ctx, de, ate)

    tipo_padrao = "Clássico" if P.values.get("tp_tipo_padrao") == "classico" else "Premium"
    imposto, outros = P.pct("imposto_pct"), P.pct("outros_var_pct")
    incr, (incr_lo, incr_hi) = P.incr, P.incr_faixa
    provisorios: list[str] = []
    if P.fonte.get("imposto_pct") != "informado":
        provisorios.append("imposto (13%)")

    # Frete médio por venda medido: fretes que você lançou para o período ÷ vendas do período. Só vale com lançamento do período exato.
    lanc = LC.achar(ctx.store.lancamentos.data, de, ate)
    vendas_per = float(pub.df["vendas"].sum())
    frete_medio = float(lanc["fretes"]) / vendas_per if lanc and lanc.get("fretes") is not None and vendas_per > 0 else None

    VM = VML.medidas(ctx)  # tarifa, frete e deduções medidos nas vendas do Mercado Livre (vendas_ml.py)
    from . import ads_base as AB  # marca do produto: a mesma regra de todas as telas (cadastro › ERP › campanha › pedido casado)
    MB = AB.marcas(ctx)
    custo_marca = {k: float(v) for k, v in (AB.config(ctx).get("custo_pct") or {}).items() if v is not None}
    # custo do produto pela base de custos (custo_base.py): por anúncio, com a composição dos kits; vale para o EAN quando todos os
    # anúncios dele com venda no período têm custo próprio (não o da marca)
    from . import custo_base as CB

    CPA, CE = CB.custo_por_anuncio(ctx), CB.custo_ean(ctx)
    uni_idn = com[com.uni > 0].groupby(["ean", "idn"]).uni.sum()

    def custo_base(ean: str, uni_tot: float) -> tuple[float | None, str]:
        if ean in uni_idn.index.get_level_values(0) and uni_tot > 0:
            pares = uni_idn.loc[ean]
            cs = [CPA.get(i) for i in pares.index]
            if all(c is not None and not c["fonte"].startswith("custo médio da marca") for c in cs):
                fontes = sorted({c["fonte"] for c in cs})
                return sum(c["custo"] * float(u) for c, u in zip(cs, pares.values)) / uni_tot, (fontes[0] if len(fontes) == 1 else "base de custos: " + "; ".join(fontes))
        ce = CE.get(ean)
        return (ce["custo"], ce["fonte"]) if ce else (None, "ausente")
    rows = []
    for r in g.itertuples(index=False):
        c = cad.get(r.ean, {})
        arq = custo_arq.get(r.ean, {})
        mvm, mfonte = VML.taxa_do_produto(VM, r.ean, float(r.rec) / float(r.uni) if float(r.uni or 0) > 0 else None)
        tipo_c = c.get("tipo") or ""
        tipo_vml = "" if tipo_c else ((mvm or {}).get("tipo") if (mvm or {}).get("tipo") in ("Clássico", "Premium") and mfonte.endswith("entregues)") else "")
        tipo = tipo_c or tipo_vml or tipo_padrao
        tar, tar_fonte = _tarifa(P, tipo)
        if mvm and mvm.get("tarifa") is not None:
            tar, tar_fonte = float(mvm["tarifa"]), mfonte
        if c.get("frete_venda") is None and mvm and mvm.get("frete") is not None:
            frete, frete_fonte = float(mvm["frete"]), mfonte
        else:
            frete, frete_fonte = _por_venda(c.get("frete_venda"), P, "frete_unit", "tp_custo_ml_unit", medio=frete_medio)
        outros_med = float(mvm.get("outros") or 0.0) if mvm else 0.0
        canc = (VM["ean"].get(r.ean) or {}).get("canc") if VM else None
        emb, emb_fonte = _por_venda(c.get("embalagem_venda"), P, "custo_fixo_unit", "tp_outros_unit")
        custo, custo_fonte = custo_base(r.ean, float(r.uni))
        marca_p = (MB.get(r.ean) or {}).get("marca", "Pendente")
        margem_arq = arq.get("margem") if custo is None else None
        if custo is None and margem_arq is None and marca_p in custo_marca and float(r.uni) > 0 and float(r.rec) > 0:
            # regra única de custo: por EAN (cadastro, arquivo); sem ele, o custo médio da marca (% do preço) da grade do Orçamento
            custo = custo_marca[marca_p] / 100 * float(r.rec) / float(r.uni)
            custo_fonte = f"custo médio da marca ({B.n(custo_marca[marca_p], 0)}% do preço)"
        codigo = c.get("codigo_erp") or arq.get("codigo") or (PD["codigo"].get(r.ean, "") if PD else "")
        if PD and r.ean in PD["est"]:
            est, est_fonte = float(PD["est"][r.ean]), "pedidos do ERP"
            if est < 0:  # estoque negativo é erro de cadastro no ERP: conta como zero, como em Estoque e canais
                est, est_fonte = 0.0, "pedidos do ERP (negativo no ERP, contado como 0)"
        elif codigo and codigo in est_cod:
            est, est_fonte = float(est_cod[codigo]), "estoque do ERP pelo código"
        else:
            est, est_fonte = None, "ausente"

        uni, rec, vendas = float(r.uni), float(r.rec), float(r.vendas)
        taxa = (tar + imposto + outros + outros_med) if tar is not None else None
        custo_total = lucro_pre = m = None
        motivo_sem = None
        if rec > 0 and custo is not None and frete is not None and emb is not None and taxa is not None:
            custo_total = custo * uni + (frete + emb) * vendas + taxa * rec
            lucro_pre = rec - custo_total
            m = lucro_pre / rec
        elif margem_arq is not None and rec > 0:
            m = margem_arq / 100 if margem_arq > 1 else margem_arq
            custo_fonte = "arquivo de custos (margem)"
            lucro_pre = m * rec
        else:
            faltam = [n for n, v in (("custo unitário", custo), ("frete", frete), ("embalagem", emb), ("tarifa", taxa)) if v is None]
            motivo_sem = ("falta no cadastro: " + ", ".join(faltam)) if faltam else None

        inv = float(ads_e.inv.get(r.ean, 0.0)) if r.ean in ads_e.index else 0.0
        rec_ads = float(ads_e.rec_ads.get(r.ean, 0.0)) if r.ean in ads_e.index else 0.0
        rec_ass = float(vs.rec_ass.get(r.ean, 0.0)) if r.ean in vs.index else 0.0
        vend_ass = float(vs.vendas_ass.get(r.ean, 0.0)) if r.ean in vs.index else 0.0
        roas = rec_ads / inv if inv > 0 else None
        # equilíbrio de Ads: 1 ÷ (margem × incrementalidade), com a faixa de incrementalidade (premissas.INCR_FAIXA)
        roas_eq = 1 / (m * incr) if (m is not None and m > 0) else None
        roas_eq_ot = 1 / (m * incr_hi) if roas_eq else None
        roas_eq_pe = 1 / (m * incr_lo) if roas_eq else None
        ticket = rec / vendas if vendas > 0 else None
        verba_min = ticket / roas_eq if (ticket and roas_eq) else None
        org_rec = max(0.0, rec - rec_ass)
        org_pct = org_rec / rec if rec > 0 else None
        dem30 = PD["dem30"].get(r.ean) if PD else None
        if est is not None and dem30:
            cob, cob_base = est / (dem30 / 30), "todos os canais, 30 dias"
        elif est is not None and uni > 0 and dias:
            cob, cob_base = est / (uni / dias), "Mercado Livre no período"
        else:
            cob, cob_base = None, None
        ativo = bool(r.ativo)
        if hist is None:
            prev, prev_ratio = "Não medida", None
        else:  # produto que não aparece no histórico do ano conta como sem venda no ano, não como “não medido”
            prev, prev_ratio = _previsao(rec, dias, vendas, hist_por_ean.get(r.ean, dict(rec_h=0.0, vendas_h=0.0)), dias_h)
        custo_da_marca = custo_fonte.startswith("custo médio da marca")
        por_custo = custo is not None or custo_fonte.startswith("arquivo de custos (margem)")
        custo_fraco = custo_da_marca or "líquido" in custo_fonte
        row = dict(ean=r.ean, titulo=str(r.titulo or ""), marca=marca_p, tipo=tipo, tipo_fonte=("cadastro" if tipo_c else "vendas do ML" if tipo_vml else "padrão"),
                   ativo=ativo, anuncios=int(r.anuncios), vis=float(r.vis), vendas=vendas, uni=uni, rec=rec, preco_unit=(rec / uni if uni > 0 else None),
                   inv=inv, rec_ads=rec_ads, pos_ads=rec - inv, rec_ass=rec_ass, vendas_ass=vend_ass, org_rec=org_rec, org_pct=org_pct,
                   roas=roas, roas_eq=roas_eq, roas_eq_ot=roas_eq_ot, roas_eq_pe=roas_eq_pe, ticket=ticket, verba_min=verba_min,
                   incr_lo=incr_lo, incr_hi=incr_hi, campanha=camp_e.get(r.ean, ""), custo_unit=custo, custo_fonte=custo_fonte, tarifa=tar, tarifa_fonte=tar_fonte,
                   frete=frete, frete_fonte=frete_fonte, emb=emb, emb_fonte=emb_fonte, custo_total=custo_total, lucro_pre=lucro_pre,
                   lucro=(lucro_pre - inv) if lucro_pre is not None else None, m=m, fonte_margem=custo_fonte,
                   estoque=est, codigo_erp=codigo, cob=cob, situacao_estoque=_situacao_estoque(ativo, est),
                   est_fonte=est_fonte, est_full=(float(PD["full"][r.ean]) if PD and r.ean in PD["full"] else None), cob_base=cob_base,
                   rec_fora=float(PD["fora_per"].get(r.ean, 0.0)) if PD else None,
                   rec_h=hist_por_ean.get(r.ean, {}).get("rec_h"), vendas_h=hist_por_ean.get(r.ean, {}).get("vendas_h"),
                   prev=prev, prev_ratio=prev_ratio, por_custo=por_custo, motivo_sem_margem=motivo_sem,
                   atrib_excede=vend_ass > vendas + 0.5, outros_med=outros_med, canc=canc,
                   medido=bool(mvm), medido_ean=mfonte.endswith("entregues)"))
        acao, motivo = _decidir(row, nz)
        row.update(acao=acao, motivo=motivo, tom=TOM[acao],
                   confianca="alta" if (por_custo and not custo_fraco and vendas >= CONF_VENDAS and float(r.vis) >= CONF_VIS) else "baixa")
        rows.append(row)

    A = pd.DataFrame(rows).sort_values("rec", ascending=False).reset_index(drop=True)
    tot_rec = float(A.rec.sum())
    A["share"] = A.rec / tot_rec if tot_rec else 0.0
    cum_antes = A.share.cumsum() - A.share
    A["curva"] = np.where(cum_antes < 0.8, "A", np.where(cum_antes < 0.95, "B", "C"))

    com_m = A[A.m.notna()]
    rec_com_m = float(com_m.rec.sum())
    contrib_tot = float(com_m.lucro_pre.sum()) if len(com_m) else None
    cobertura_margem = rec_com_m / tot_rec if tot_rec else None
    cobertura_custo = float(A.loc[A.por_custo, "rec"].sum()) / tot_rec if tot_rec else None
    cobertura_estoque = float(A.loc[A.estoque.notna(), "rec"].sum()) / tot_rec if tot_rec else None
    rec_ads_tot = float(A.rec_ads.sum())
    org_tot = float(A.org_rec.sum())
    margem_geral = (contrib_tot / rec_com_m) if (contrib_tot is not None and rec_com_m > 0) else None
    roas_eq_geral = (1 / margem_geral) if (margem_geral is not None and margem_geral > 0) else None
    custo_total_tot = float(com_m.custo_total.sum()) if len(com_m) else None
    lucro_parcial = float(com_m.lucro.sum()) if len(com_m) else None
    lucro = (contrib_tot - inv_total) if (contrib_tot is not None and cobertura_margem == 1.0) else None

    fr = _fracao(de, ate)
    orc_mes = P.values.get("orcamento_ads_mes")
    meta_mes = P.values.get("meta_receita_mes")
    orcamento = float(orc_mes) * fr if (orc_mes is not None and fr) else None
    meta = float(meta_mes) * fr if (meta_mes is not None and fr) else None

    pts = A[(A.inv > 0) & (A.rec_ads > 0)]
    reg = _regressao(pts, roas_eq_geral)

    alin = AL.alinhamento(ctx)
    premissas_vazias = [k for k in ("frete_unit", "custo_fixo_unit") if ctx.P.values.get(k) is None and not (k == "frete_unit" and frete_medio is not None)]
    medido_rec = float(A.loc[A.medido, "rec"].sum()) / float(A.rec.sum()) if float(A.rec.sum()) else 0.0
    if VM is not None and medido_rec < 0.95:
        provisorios.append(f"tarifa e frete medidos nas vendas do ML em {medido_rec:.0%} do faturamento; o resto usa o padrão")
    if VM is None and P.fonte.get("tp_comissao_premium_pct") != "informado" and P.fonte.get("tp_comissao_classico_pct") != "informado":
        cl = f"{P.num('tp_comissao_classico_pct'):g}".replace(".", ",")
        pr = f"{P.num('tp_comissao_premium_pct'):g}".replace(".", ",")
        provisorios.append(f"tarifa por tipo ({cl}% clássico, {pr}% premium)")
    if VM is None and frete_medio is None and P.values.get("frete_unit") is None:
        provisorios.append("frete por venda")

    ped = None
    if PD:
        com_est = A[A.est_fonte == "pedidos do ERP"]
        op = PD["fora90"].copy()
        op["rec_ml90"] = [float(PD["ml90"].get(e, 0.0)) for e in op.index]
        op["estoque"] = [float(PD["est"].get(e, 0.0)) for e in op.index]
        op = op[(op.rec_ml90 <= 0) & (op.estoque > 0)]
        st_ml = A.set_index("ean")
        op["anuncio"] = ["Sem anúncio neste relatório" if e not in st_ml.index else ("Ativo, sem venda no ML" if bool(st_ml.at[e, "ativo"]) else "Inativo")
                         for e in op.index]
        op["fornecedor"] = [PD["seller"].get(e, "") for e in op.index]
        op["produto"] = [PD["descricao"].get(e, "") for e in op.index]
        ped = dict(estoque_em=PD["estoque_em"], ini90=PD["ini90"], produtos_com_estoque=int(len(com_est)),
                   cobertura_rec=float(com_est.rec.sum()) / float(A.rec.sum()) if float(A.rec.sum()) else None,
                   ml_base=PD["ml_per"], ml_canais=PD["ml_canais"], ml_relatorio=rec_total, fornecedores=PD["fornecedores"],
                   oportunidades=op.sort_values("rec_fora", ascending=False).reset_index())

    return dict(de=de, ate=ate, dias=dias, A=A, hist_ok=hist is not None, ped=ped, tot=dict(
        frete_medio=frete_medio, medido_rec=medido_rec, vendas_ml=(VM is not None), produtos=len(A), anuncios=int(A.anuncios.sum()), sem_ean=sem_ean_n, sem_ean_com_venda=sem_ean_com_venda, sem_ean_rec=sem_ean_rec,
        invalidos=invalidos, rec=tot_rec, rec_total=rec_total, vendas=float(A.vendas.sum()), uni=float(A.uni.sum()),
        org_pct=org_tot / tot_rec if tot_rec else None, org_rec=org_tot, rec_ads=rec_ads_tot, inv=inv_total,
        sem_ads_ean=sem_ads_ean, sem_vp_ean=sem_vp_ean, tacos=_tacos_unico(ctx, de, ate, inv_total, tot_rec),
        roas=(rec_ads_tot / inv_total) if inv_total > 0 else None, custo_total=custo_total_tot, contrib=contrib_tot,
        cobertura_margem=cobertura_margem, cobertura_custo=cobertura_custo, cobertura_estoque=cobertura_estoque,
        lucro=lucro, lucro_parcial=lucro_parcial, pos_ads=tot_rec - inv_total, margem_geral=margem_geral, nz=nz, ref_conv=ref_conv,
        atrib_excede=int(A.atrib_excede.sum()), roas_eq_geral=roas_eq_geral,
        escalar=int((A.acao == "Escalar Ads").sum()), reduzir=int((A.acao == "Reduzir Ads").sum()),
        reativar=int((A.acao == "Reativar antes de Ads").sum()),
        confianca_alta=int((A.confianca == "alta").sum()), premissas_vazias=premissas_vazias, provisorios=provisorios,
        alinhamento=alin, com_ads=int((A.inv > 0).sum()), orcamento=orcamento, meta=meta, fracao=fr,
        cadastrados=len([p for p in cad if p in set(A.ean)])), regressao=reg)


def _tit(t: str, n: int = 60) -> str:
    t = (t or "").strip()
    return t if len(t) <= n else t[: n - 1] + "…"


def _lacunas(x: dict) -> list[dict]:
    t, A = x["tot"], x["A"]
    alin = t["alinhamento"]
    sem_custo = float(A.loc[~A.por_custo, "rec"].sum())
    sem_tipo = float(A.loc[A.tipo_fonte == "padrão", "rec"].sum())
    sem_estoque = float(A.loc[A.estoque.isna(), "rec"].sum())
    def pct_rec(v: float) -> str:
        return _pc(v / t["rec"]) if t["rec"] else "—"
    out = [
        dict(item="Custo unitário por produto", cobertura=_pc(t["cobertura_custo"]), tom="alto" if (t["cobertura_custo"] or 0) < 0.8 else "ok",
             trava="Lucro, margem e a decisão de verba. Sem custo, o produto não recebe decisão de Ads.",
             resolver=f"Cadastro de produtos, abaixo: custo unitário por EAN. Faltam {pct_rec(sem_custo)} do faturamento."),
        dict(item="Tipo Clássico ou Premium", cobertura=pct_rec(float(A.loc[A.tipo_fonte == "cadastro", "rec"].sum())),
             tom="warn" if sem_tipo > 0 else "ok",
             trava="A tarifa do Mercado Livre muda entre os dois. Produto sem tipo usa o tipo padrão das Premissas.",
             resolver="Cadastro de produtos: escolha Clássico ou Premium por EAN."),
        dict(item="Estoque por produto", cobertura=pct_rec(t["rec"] - sem_estoque), tom="warn" if sem_estoque > 0 else "ok",
             trava="Situação do estoque e cobertura em dias. Sem ela, um produto inativo por falta de estoque aparece só como inativo.",
             resolver="Base de pedidos do ERP (estoque por EAN, só dos fornecedores que estão nela); para os outros, código do ERP no cadastro."),
        dict(item="Frete e embalagem por venda", cobertura="informados" if not t["premissas_vazias"] else f"{len(t['premissas_vazias'])} premissa(s) faltando",
             tom="warn" if t["premissas_vazias"] else "ok",
             trava="Margem. Sem valor no cadastro, usa a premissa geral; sem a premissa, usa o padrão provisório do app.",
             resolver="Premissas (frete por venda e custo fixo por venda) ou cadastro por produto."),
        dict(item="Tarifa e imposto", cobertura="informados" if not [p for p in t["provisorios"] if "tarifa" in p or "imposto" in p] else "padrão provisório",
             tom="warn" if [p for p in t["provisorios"] if "tarifa" in p or "imposto" in p] else "ok",
             trava="Margem de todos os produtos. Os valores provisórios são o padrão do app, não a sua realidade.",
             resolver="Premissas: comissão do Clássico e do Premium na sua categoria, e a alíquota de imposto."),
        dict(item="Anúncios vendidos sem EAN", cobertura=f"{t['sem_ean_com_venda']} anúncio(s), R$ {t['sem_ean_rec']:,.0f}".replace(",", "."),
             tom="alto" if t["sem_ean_com_venda"] else "ok",
             trava="Esse faturamento não entra em nenhum produto: fica fora de lucro, estoque e decisão.",
             resolver="Cadastro de produtos, seção de anúncios sem EAN: informe o EAN de cada anúncio."),
        dict(item="Códigos que não são EAN", cobertura=str(t["invalidos"]), tom="warn" if t["invalidos"] else "ok",
             trava="Produto identificado por um código que não é de barras: não cruza com o ERP de forma confiável.",
             resolver="Corrigir o SKU no Mercado Livre para o EAN, ou informar o EAN no cadastro do anúncio."),
        dict(item="Investimento Ads sem produto", cobertura=f"R$ {t['sem_ads_ean']:,.0f}".replace(",", "."), tom="warn" if t["sem_ads_ean"] > 0 else "ok",
             trava="Gasto que não entra no ROAS de nenhum produto.", resolver="Anúncio patrocinado que não está no relatório de publicações do mesmo período."),
        dict(item="Vendas assistidas sem produto", cobertura=f"R$ {t['sem_vp_ean']:,.0f}".replace(",", "."), tom="warn" if t["sem_vp_ean"] > 0 else "ok",
             trava="Separação entre orgânico e Ads.", resolver="Vendas por publicidade do mesmo mês das publicações."),
        dict(item="Atribuição maior que as vendas", cobertura=str(t["atrib_excede"]), tom="warn" if t["atrib_excede"] else "ok",
             trava="Orgânico cortado em zero. Pode haver venda contada em mais de um anúncio patrocinado.",
             resolver="Conferir as linhas de vendas por publicidade do produto antes de decidir por ele."),
        dict(item="Histórico do ano (previsibilidade)", cobertura="carregado" if x["hist_ok"] else "não carregado",
             tom="ok" if x["hist_ok"] else "warn",
             trava="Previsibilidade do faturamento fica como “não medida”.", resolver="Enviar o desempenho das publicações do ano (início do ano até o fim do período)."),
        dict(item="Devoluções e cancelamentos por produto", cobertura="não vêm na base", tom="warn",
             trava="O faturamento bruto pode passar do que ficou. Devoluções do período entram só no total, em Lançamentos.",
             resolver="Relatório de vendas canceladas e devolvidas por produto, se você quiser o líquido por produto."),
        dict(item="Janelas alinhadas", cobertura="sim" if alin["alinhado"] else f"{alin['pendentes']} pendente(s)",
             tom="ok" if alin["alinhado"] else "alto",
             trava="Conversão, ROAS e TACOS mistos entre períodos diferentes.", resolver="Ver o quadro de período: todas as bases no mesmo mês fechado."),
    ]
    return out


def _blocos_pedidos(x: dict) -> list:
    """Origem do estoque, quanto do Mercado Livre a base de pedidos cobre, e o que vende fora do ML e não no ML."""
    p = x.get("ped")
    if not p:
        return [B.text("Sem a base de pedidos do ERP, o estoque só aparece para produtos com código do ERP no cadastro. Envie a "
                       "administração de pedidos (todos os canais, com EAN e estoque) na aba Dados.", "warn", title="Estoque por EAN")]
    canais = "; ".join(f"{k} {_brl(v)}" for k, v in p["ml_canais"].items()) or "nenhuma venda"
    forn = ", ".join(p["fornecedores"][:6]) + (f" e mais {len(p['fornecedores']) - 6}" if len(p["fornecedores"]) > 6 else "")
    op = p["oportunidades"]
    sem = op[op.anuncio == "Sem anúncio neste relatório"]
    out = [
        B.text(f"Estoque de {p['produtos_com_estoque']} produto(s) vem da base de pedidos do ERP, foto de {_dt(p['estoque_em'])}, ligado pelo EAN. "
               f"Esses produtos são {_pc(p['cobertura_rec'])} do faturamento do período: a base traz só os fornecedores do ERP ({forn}). "
               f"Produto fora dela aparece como estoque não informado. Vendas no Mercado Livre na base, no mesmo período: {canais}; "
               f"o relatório de publicações desta conta soma {_brl(p['ml_relatorio'])}.", "warn" if (p["cobertura_rec"] or 0) < 0.95 else "info",
               title="De onde vem o estoque"),
    ]
    if len(op):
        out.append(B.text(f"{len(op)} produto(s) com estoque venderam {_brl(float(op.rec_fora.sum()))} em outros canais de {_dt(p['ini90'])} a "
                          f"{_dt(p['estoque_em'])} e nada no Mercado Livre. {len(sem)} deles ({_brl(float(sem.rec_fora.sum()))}) não aparecem no relatório de "
                          "anúncios desta conta: confira se estão anunciados com outro EAN ou na outra conta antes de criar anúncio.", "alto",
                          title="Vende em outros canais, não no Mercado Livre"))
        out.append(B.table("Vende em outros canais, não no Mercado Livre (90 dias), os 50 de maior faturamento",
                           [col("ean", "EAN"), col("produto", "Produto"), col("fornecedor", "Fornecedor"), col("estoque", "Estoque", "int"),
                            col("rec_fora", "Faturamento fora do ML", "brl"), col("uni_fora", "Unidades", "int"), col("canais", "Canais"),
                            col("anuncio", "Anúncio no ML", "tag")],
                           [dict(ean=r.ean, produto=_tit(r.produto), fornecedor=r.fornecedor, estoque=float(r.estoque), rec_fora=float(r.rec_fora),
                                 uni_fora=float(r.uni_fora), canais=r.canais, anuncio=r.anuncio) for r in op.head(50).itertuples()]))
    return out


def _perguntas(x: dict) -> list[dict]:
    t, r, A = x["tot"], x["regressao"], x["A"]
    cust = t["cobertura_custo"] or 0
    parados = A[A.situacao_estoque == "Inativo por falta de estoque"]
    prev_alta = float(A.loc[A.prev == "Alta", "rec"].sum()) / t["rec"] if t["rec"] else None
    clas = A.groupby("tipo").rec.sum() if len(A) else pd.Series(dtype=float)
    return [
        dict(pergunta="Quais produtos escalar?", resposta=f"{t['escalar']} {'produto' if t['escalar'] == 1 else 'produtos'} com lucro mesmo na incrementalidade mais baixa da faixa",
             status="ok" if cust >= 0.8 else "warn", nota="depende de custo unitário" if cust < 0.8 else "com custo"),
        dict(pergunta="Quais produtos reduzir?", resposta=f"{t['reduzir']} {'produto' if t['reduzir'] == 1 else 'produtos'} com prejuízo mesmo na incrementalidade mais alta e gasto acima da verba mínima",
             status="ok" if cust >= 0.8 else "warn", nota="depende de custo unitário" if cust < 0.8 else "com custo"),
        dict(pergunta="Quanto do faturamento é orgânico?", resposta=_pc(t["org_pct"]), status="ok" if t["org_pct"] is not None else "falta",
             nota="faturamento sem assistência do Ads"),
        dict(pergunta="Qual o retorno do Ads no período?", resposta=f"ROAS {t['roas']:.2f}" if t["roas"] else "—",
             status="ok" if t["roas"] else "falta", nota=f"TACOS {_pc(t['tacos'])}"),
        dict(pergunta="Quanto sobra depois do Ads?", resposta=_brl(t["lucro"]) if t["lucro"] is not None else f"{_brl(t['lucro_parcial'])} só nos produtos com custo",
             status="ok" if t["lucro"] is not None else "warn", nota="total exige custo em 100% do faturamento" if t["lucro"] is None else "total completo"),
        dict(pergunta="Quanto estoque parado por falta de reposição?", resposta=f"{len(parados)} produto(s); {_brl(float(parados.rec.sum()))} de faturamento no período",
             status="warn" if len(parados) else "ok", nota="inativo e sem estoque no ERP"),
        dict(pergunta="Qual a previsibilidade do faturamento?", resposta=f"{_pc(prev_alta)} do faturamento vem de produtos com previsibilidade alta" if prev_alta is not None else "não medida",
             status="ok" if prev_alta is not None and prev_alta >= 0.6 else "warn", nota="compara o mês com a média do ano"),
        dict(pergunta="Clássico ou Premium: qual concentra o faturamento?", resposta=(", ".join(f"{k}: {_brl(v)}" for k, v in clas.items()) if len(clas) else "—"),
             status="ok", nota="tarifa diferente por tipo"),
        dict(pergunta="Qual o retorno marginal do Ads?", resposta=(f"{r['b']:.2f} de receita por R$ 1 investido" if r["b"] is not None else "não estimado"),
             status=r["tom"], nota=f"{r['n']} produto(s) com Ads; sinal, não prova"),
    ]


def build(ctx: Ctx) -> dict:
    x = dados(ctx)
    if x is None:
        return dict(sections=[B.section("sem", "Sem relatório de anúncios", None, [B.text("Envie o desempenho das publicações (Métricas › Anúncios) para ver as decisões por produto.", "warn")])], extra={})
    t, A, reg, alin = x["tot"], x["A"], x["regressao"], x["tot"]["alinhamento"]
    per = (x["de"], x["ate"]) if x["de"] and x["ate"] else None
    med = O.ref(ctx, ["publicacoes", "ads_anuncio", "vendas_pub"], "medido", "soma por produto (EAN) dos relatórios do período; orgânico = bruto − receita assistida pelo Ads", periodo=per)
    est = O.ref(ctx, ["publicacoes", "ads_anuncio", "custos"], "calculado", "custo total = custo unitário × unidades + (frete + embalagem) × vendas + (tarifa + imposto) × bruto; lucro = bruto − custo total − Ads", periodo=per)
    S = []
    avisos = []
    if not alin["alinhado"]:
        avisos.append(B.text(f"As bases não estão no mesmo período ({alin['pendentes']} fora da referência). Orgânico, ROAS e TACOS são aproximados: "
                             "corrija o envio na aba Dados antes de decidir verba.", "alto", title="Período não alinhado"))
    if t["sem_ean_com_venda"]:
        avisos.append(B.text(f"{t['sem_ean_com_venda']} anúncio(s) vendido(s) sem EAN, R$ {t['sem_ean_rec']:,.0f} de faturamento fora dos produtos. "
                             "Informe o EAN no cadastro abaixo.".replace(",", "."), "alto", title="Faturamento sem produto"))
    if t["provisorios"]:
        avisos.append(B.text("Usando valor provisório do app para: " + "; ".join(t["provisorios"]) + ". Troque pelo valor da sua realidade nas Premissas.", "warn",
                             title="Premissas provisórias"))

    cobre = _pc(t["cobertura_custo"])
    S.append(B.section("resumo", "Resumo do período", f"{core.fmt_date(x['de'])} a {core.fmt_date(x['ate'])}" if per else None, avisos + [B.kpis([
        kpi("Faturamento bruto", t["rec_total"], "brl", origem=med,
            note=f"{t['produtos']} produto(s); R$ {t['sem_ean_rec']:,.0f} sem EAN".replace(",", ".")),
        kpi("Faturamento via Ads", t["rec_ads"], "brl", origem=med, note="atribuído pelo Ads"),
        kpi("Faturamento orgânico", t["org_pct"], "pct", note="sem assistência do Ads", origem=med),
        kpi("Investimento em Ads", t["inv"], "brl", note=f"{t['com_ads']} produto(s) com verba", origem=med),
        kpi("Faturamento pós-Ads", t["pos_ads"], "brl", note="bruto − investimento em Ads", origem=med),
        kpi("Custo total", t["custo_total"], "brl", origem=est, note=f"cobre {cobre} do faturamento"),
        kpi("Lucro antes do Ads", t["contrib"], "brl", origem=est, note=(f"cobre {_pc(t['cobertura_margem'])} do faturamento" if t["cobertura_margem"] is not None else "sem custo")),
        kpi("Lucro depois do Ads", t["lucro"], "brl", origem=est,
            note=("cobertura completa" if t["lucro"] is not None else f"parcial: {_brl(t['lucro_parcial'])} só nos produtos com custo")),
        kpi("Margem antes do Ads", t["margem_geral"], "pct", origem=est, note="sobre o faturamento com custo"),
        kpi("TACOS", t["tacos"], "pct", note="investimento ÷ faturamento", origem=med),
        kpi("ROAS do Ads", t["roas"], "x", note="faturamento via Ads ÷ investimento", origem=med),
        kpi("Orçamento de Ads do período", t["orcamento"], "brl",
            note=(f"usado {_pc(t['inv'] / t['orcamento'])}" if t["orcamento"] else "informe o orçamento mensal nas Premissas")),
        kpi("Meta de faturamento do período", t["meta"], "brl",
            note=(f"atingida {_pc(t['rec'] / t['meta'])}" if t["meta"] else "informe a meta mensal nas Premissas")),
        kpi("Escalar", t["escalar"], "int", tone="ok" if t["escalar"] else None, note=f"confiança alta em {t['confianca_alta']} produto(s)"),
        kpi("Reduzir", t["reduzir"], "int", tone="alto" if t["reduzir"] else None),
        kpi("Reativar antes de Ads", t["reativar"], "int", tone="warn" if t["reativar"] else None, note="vendem, mas estão inativos"),
    ])]))

    tipos = A.groupby("tipo").agg(n=("ean", "count"), rec=("rec", "sum"), rec_ads=("rec_ads", "sum"), inv=("inv", "sum"),
                                 pos=("pos_ads", "sum"), lucro_pre=("lucro_pre", "sum"), com_m=("m", "count")).reset_index()
    tipos["margem"] = tipos.apply(lambda r: (r.lucro_pre / A.loc[(A.tipo == r.tipo) & A.m.notna(), "rec"].sum()) if A.loc[(A.tipo == r.tipo) & A.m.notna(), "rec"].sum() > 0 else None, axis=1)
    S.append(B.section("tipos", "Clássico × Premium", "A tarifa do Mercado Livre muda por tipo; compare o que cada um gera", [
        B.table(None, [col("tipo", "Tipo"), col("n", "Produtos", "int"), col("rec", "Faturamento bruto", "brl"), col("rec_ads", "Via Ads", "brl"),
                       col("inv", "Investimento Ads", "brl"), col("pos", "Faturamento pós-Ads", "brl"), col("margem", "Margem antes do Ads", "pct")],
                [dict(tipo=r.tipo, n=int(r.n), rec=float(r.rec), rec_ads=float(r.rec_ads), inv=float(r.inv), pos=float(r.pos), margem=_f(r.margem))
                 for r in tipos.itertuples()])]))

    est_g = A.groupby("situacao_estoque").agg(n=("ean", "count"), rec=("rec", "sum"), inv=("inv", "sum"), rec_h=("rec_h", "sum")).reset_index()
    est_g["ordem"] = est_g.situacao_estoque.map({"Ativo com estoque": 0, "Ativo sem estoque: vai parar": 1, "Inativo por falta de estoque": 2,
                                                  "Inativo com estoque: verificar": 3}).fillna(4)
    parados = A[A.situacao_estoque == "Inativo por falta de estoque"]
    S.append(B.section("estoque", "Situação do estoque", "Ativo ou inativo, cruzado com o estoque do ERP", [
        B.text(f"{len(parados)} produto(s) estão inativos por falta de estoque. No ano, esses produtos faturaram "
               f"{_brl(float(parados.rec_h.fillna(0).sum()))}: é o que a reposição tende a recuperar, se a demanda continuar.", "alto" if len(parados) else "ok",
               title="Oportunidade de reposição"),
        B.table(None, [col("situacao", "Situação"), col("n", "Produtos", "int"), col("rec", "Faturamento bruto (período)", "brl"),
                       col("rec_h", "Faturamento no ano", "brl"), col("inv", "Investimento Ads", "brl")],
                [dict(situacao=r.situacao_estoque, n=int(r.n), rec=float(r.rec), rec_h=_f(r.rec_h), inv=float(r.inv)) for r in est_g.sort_values("ordem").itertuples()]),
        *_blocos_pedidos(x),
    ]))

    prev_g = A.groupby("prev").agg(n=("ean", "count"), rec=("rec", "sum")).reset_index()
    prev_g["share"] = prev_g.rec / t["rec"] if t["rec"] else None
    S.append(B.section("previsibilidade", "Previsibilidade do faturamento", "Média mensal do período comparada com a média mensal do ano", [
        B.table(None, [col("prev", "Classe"), col("n", "Produtos", "int"), col("rec", "Faturamento bruto", "brl"), col("share", "Participação", "pct")],
                [dict(prev=r.prev, n=int(r.n), rec=float(r.rec), share=_f(r.share)) for r in prev_g.itertuples()], note="Alta: entre 0,7 e 1,3 vezes a média do ano. Média: entre 0,5 e 1,5. Fora disso, baixa. Sazonalidade não é removida."),
    ]))

    grp = A.groupby("acao").agg(n=("ean", "count"), rec=("rec", "sum"), inv=("inv", "sum"), lucro=("lucro", "sum")).reset_index()
    grp["ordem"] = grp.acao.map({k: i for i, (k, _) in enumerate(ORDEM)})
    grp = grp.sort_values("ordem")
    S.append(B.section("decisoes", "Decisões por produto", "Cada produto cai na primeira regra que se aplica; o motivo mostra o número que a disparou", [
        B.chart("Faturamento bruto por decisão", "hbar", [dict(acao=r.acao, rec=float(r.rec)) for r in grp.itertuples()], x="acao",
                series=[dict(key="rec", label="Faturamento bruto", fmt="brl")], height=340),
        B.table(None, [col("acao", "Decisão"), col("n", "Produtos", "int"), col("rec", "Faturamento bruto", "brl"), col("inv", "Investimento Ads", "brl"),
                       col("lucro", "Lucro depois do Ads", "brl")],
                [dict(acao=r.acao, n=int(r.n), rec=float(r.rec), inv=float(r.inv), lucro=_f(r.lucro)) for r in grp.itertuples()]),
    ]))

    for nome, _tom in ORDEM:
        s = A[A.acao == nome].sort_values("rec", ascending=False).head(30)
        if s.empty:
            continue
        rows = [dict(ean=r.ean, produto=_tit(r.titulo), tipo=r.tipo, estoque=r.situacao_estoque, cob=_f(r.cob), curva=r.curva, rec=float(r.rec), org=_f(r.org_pct),
                     inv=float(r.inv), pos=float(r.pos_ads), custo=_f(r.custo_unit), lucro=_f(r.lucro), m=_f(r.m), roas=_f(r.roas), eq=_f(r.roas_eq),
                     prev=r.prev, motivo=r.motivo, conf=r.confianca, campanha=r.campanha or "—", marca=r.marca) for r in s.itertuples()]
        S.append(B.section(f"d_{nome[:12].lower().replace(' ', '_').replace(':', '').replace('?', '')}", nome,
                           f"{int((A.acao == nome).sum())} produto(s); os 30 de maior faturamento",
                           [B.table(None, [col("ean", "EAN"), col("produto", "Produto"), col("marca", "Marca", "tag"), col("tipo", "Tipo", "tag"), col("estoque", "Estoque"),
                                           col("cob", "Cobertura (dias)", "int"),
                                           col("curva", "Curva", "tag"), col("rec", "Faturamento bruto", "brl", prio=1), col("org", "Orgânico", "pct"),
                                           col("inv", "Investimento Ads", "brl", prio=1), col("pos", "Pós-Ads", "brl"), col("custo", "Custo unitário", "brl"),
                                           col("lucro", "Lucro depois do Ads", "brl"), col("m", "Margem antes do Ads", "pct"), col("roas", "ROAS", "x", prio=1),
                                           col("eq", "ROAS de equilíbrio", "x", prio=1), col("campanha", "Campanha principal"), col("prev", "Previsibilidade", "tag"), col("motivo", "Motivo"),
                                           col("conf", "Confiança", "tag")], rows, page_size=15)]))

    tom_reg = reg["tom"]
    S.append(B.section("regressao", "Retorno marginal do Ads", "Quanto a receita assistida sobe por R$ a mais de investimento, entre produtos", [
        B.kpis([kpi("Retorno marginal", reg["b"], "x", tone=tom_reg if reg["b"] is not None else None, note=(f"IC 95%: {reg['lo']:.2f} a {reg['hi']:.2f}" if reg["lo"] is not None else None)),
                kpi("Equilíbrio geral", reg["roas_eq"], "x", note="1 ÷ margem antes do Ads"),
                kpi("Ajuste (R²)", reg["r2"], "num2", note="quanto a verba explica da receita assistida"),
                kpi("Produtos na regressão", reg["n"], "int")]),
        B.text(reg["veredito"], tom_reg, title="Leitura"),
        B.text("Retorno marginal é a inclinação da receita assistida sobre o investimento. Entre produtos, quem recebe mais verba também pode vender mais por outros motivos (demanda, estoque, preço). Use como sinal para testar, não como prova. O teste de verdade é subir a verba de um produto em 20% e medir por duas semanas.", "info"),
    ]))

    S.append(B.section("perguntas", "Perguntas que a base responde", "Status: ok, parcial (warn), falta (alto)", [
        B.table(None, [col("pergunta", "Pergunta"), col("resposta", "Resposta"), col("status", "Status", "tag"), col("nota", "Como ler")],
                [dict(pergunta=p["pergunta"], resposta=p["resposta"], status=p["status"], nota=p["nota"]) for p in _perguntas(x)], page_size=12)
    ]))

    lac = _lacunas(x)
    S.append(B.section("lacunas", "O que falta para a decisão ficar completa", "Cada lacuna diz o que trava e onde informar", [
        B.table(None, [col("item", "Informação"), col("cobertura", "Cobertura", "tag"), col("trava", "O que trava"), col("resolver", "Como resolver")],
                [dict(item=l["item"], cobertura=l["cobertura"], trava=l["trava"], resolver=l["resolver"]) for l in lac], page_size=12)
    ]))

    S.append(B.section("dicionario", "Dicionário das medidas", "O que cada nome da tela significa e de onde vem", [
        B.table(None, [col("medida", "Medida"), col("como", "Como é calculada"), col("fonte", "Fonte")],
                [dict(medida=m, como=c, fonte=f) for m, c, f in DICIONARIO], page_size=20)
    ]))

    S.append(B.section("periodo", "Período das bases", "Todas as bases de janela no mesmo mês fechado", [
        B.table(None, [col("relatorio", "Base"), col("de", "Desde"), col("ate", "Até"), col("dias", "Dias", "int"), col("situacao", "Situação", "tag"), col("nota", "Nota")],
                alin["linhas"], page_size=10),
        *[B.text(a, "warn") for a in alin["alertas"][:4]],
    ]))

    S.append(B.section("notas", "Como ler", None, [B.text(
        f"Limiar de zero venda: {t['nz']} visitas (conversão de referência {_pc(t['ref_conv'])}). "
        f"Equilíbrio = 1 ÷ (margem antes do Ads × incrementalidade de {B.pc(ctx.P.incr, 0)}). Escalar: ROAS ≥ {ESCALA:.1f}× o equilíbrio e acima do equilíbrio com "
        f"{B.pc(ctx.P.incr_faixa[0], 0)} de incrementalidade. Reduzir: ROAS abaixo do equilíbrio com {B.pc(ctx.P.incr_faixa[1], 0)} de incrementalidade e gasto "
        "acima da verba mínima (preço por venda ÷ equilíbrio); abaixo da verba mínima, “Observar Ads”. "
        f"Passo sugerido para mexer na verba: {PASSO_VERBA:.0%} por vez, com nova leitura depois de duas semanas. "
        "Confiança alta exige custo do próprio produto, pelo menos 10 vendas e 100 visitas. Sem isso, a decisão vale como hipótese.", "info")]))

    return dict(sections=S, extra={})
