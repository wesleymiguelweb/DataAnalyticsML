"""Tela Base de custos: quanto do faturamento já tem custo, quais produtos destravam mais e o custo de cada anúncio (custo_base.py)."""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import blocks as B
from . import cadastro as CD
from . import custo_base as CB
from . import origem as O
from .blocks import col, kpi
from .ctx import Ctx

N_EDITOR = 400


def _v(x):
    if x is None:
        return None
    if isinstance(x, (float, np.floating)) and not np.isfinite(x):
        return None
    return x.item() if hasattr(x, "item") else x


def _curva(L: pd.DataFrame) -> pd.Series:
    tot = float(L.rec.sum())
    if not tot:
        return pd.Series("", index=L.index)
    s = L.rec / tot
    antes = s.cumsum() - s
    return pd.Series(np.where(L.rec <= 0, "sem venda", np.where(antes < 0.8, "A", np.where(antes < 0.95, "B", "C"))), index=L.index)


def build(ctx: Ctx) -> dict:
    L, P, R = CB.linhas(ctx), CB.produtos(ctx), CB.resumo(ctx)
    S = []
    pub = ctx.ds("publicacoes")
    per = (pub.meta.get("de"), pub.meta.get("ate")) if pub is not None else (None, None)
    est = O.ref(ctx, ["publicacoes", "pedidos", "vendas_ml", "tabela_preco"], "calculado",
                "custo por unidade vendida = soma de (custo do EAN × quantidade da composição); sem isso, % da marca", periodo=per)
    if L.empty:
        S.append(B.section("resumo", "Base de custos", None, [B.text("Envie o desempenho das publicações para listar os anúncios.", "warn")]))
        return dict(sections=S, extra=dict(download="base_custos"))
    L = L.copy()
    L["curva"] = _curva(L)
    rec, cob, cobf = R["rec"], R["cob"] or 0.0, R["cob_forte"] or 0.0
    falta = P[P.custo.isna() & (P.rec > 0)].copy() if len(P) else P
    if len(falta):
        falta["acum"] = falta.rec_sem.cumsum() / max(float(falta.rec_sem.sum()), 1e-9)
    top = falta.head(R["n80"]) if len(falta) else falta

    # ---- resumo
    k = [
        kpi("Faturamento com custo", cob, "pct", f"{B.brl(R['rec_com'])} de {B.brl(rec)} no período", tone="ok" if cob >= 0.8 else "alto", origem=est),
        kpi("Com custo do próprio produto", cobf, "pct", "sem contar o % da marca nem o líquido da tabela", tone="ok" if cobf >= 0.8 else "warn"),
        kpi("Produtos sem custo, com venda", R["eans_falta"], "int", f"{R['n80']} deles cobrem 80% do que falta", tone="alto" if R["eans_falta"] else "ok"),
        kpi("Kits achados pelo ERP", R["kits"], "int", f"composição lida em {R['comp_erp']} anúncios"),
        kpi("Anúncios na base", R["anuncios"], "int", f"{R['com_venda']} com venda no período"),
    ]
    if cob >= 0.8:
        aconteceu = (f"{B.pc(cob, 0)} do faturamento do período já tem custo de produto ({B.brl(R['rec_com'])} de {B.brl(rec)}). "
                     f"Do próprio produto, sem estimativa: {B.pc(cobf, 0)}.")
    else:
        aconteceu = (f"Só {B.pc(cob, 0)} do faturamento do período tem custo de produto ({B.brl(R['rec_com'])} de {B.brl(rec)}). "
                     f"Faltam custos de {R['eans_falta']} produtos (EAN) com venda. Não é preciso preencher todos: os {R['n80']} primeiros da lista abaixo "
                     f"cobrem 80% do faturamento que está sem custo.")
    importa = ("Sem o custo do produto o app não calcula margem, ROAS de empate, teto de Ads nem desconto que a promoção suporta: "
               "o Lucro por produto fica em “Falta custo” e o Resultado do mês usa o % médio. O custo é informado uma vez por produto e vale "
               f"para todos os anúncios e kits que usam o produto; a composição de {R['comp_erp']} anúncios já veio dos pedidos do ERP.")
    fazer = [f"Baixe a base de custos (botão abaixo) e preencha o “Custo unitário” dos {min(R['n80'], 60) or 'primeiros'} primeiros produtos da aba “Produtos (EAN)”.",
             "Envie a planilha de volta aqui ou em Dados › Enviar planilhas. O app grava no cadastro e recalcula as telas.",
             "Confira os kits: a lista “Kits e composições” mostra o que o ERP lançou para cada anúncio."]
    if R["sinal_kit"]:
        fazer.append(f"{R['sinal_kit']} anúncios com venda têm “kit” ou “unidades” no título e composição de 1 unidade: confirme a quantidade na aba Anúncios.")
    S.append(B.section("resumo", "Base de custos", "O custo de uma venda de cada anúncio, montado a partir do custo de cada produto (EAN)", [
        B.kpis(k), B.explica("O que a base mostra", aconteceu, importa, fazer, tone="ok" if cob >= 0.8 else "warn")]))

    # ---- baixar e enviar
    S.append(B.section("baixar", "Baixar, preencher e enviar", None, [B.text(
        "A planilha traz uma linha por produto (EAN) e uma por anúncio, com tudo o que o app já sabe: descrição e fornecedor do ERP, estoque, "
        "preço médio, anúncios e kits que usam o produto, valores da tabela do fornecedor e o custo que o app usa hoje. As colunas amarelas são "
        "as que você preenche. Na volta, o que estiver nas colunas amarelas substitui o que está salvo nas linhas enviadas.", "info")]))

    # ---- produtos que destravam
    if len(top):
        rows = [dict(ean=r.ean, descricao=str(r.descricao)[:80], marca=r.marca, fornecedor=r.fornecedor, anuncios=int(r.anuncios), kits=int(r.kits),
                     rec_sem=_v(r.rec_sem), acum=_v(r.acum), estoque=_v(r.estoque), preco_erp=_v(r.preco_erp), sugestao=_v(r.sugestao),
                     sugestao_fonte=r.sugestao_fonte) for r in top.head(200).itertuples(index=False)]
        S.append(B.section("destravar", "Produtos que destravam mais faturamento",
                           f"Sem custo e com venda, na ordem do faturamento que depende deles: os {len(top)} primeiros cobrem 80% do que falta", [
            B.table(None, [col("ean", "EAN"), col("descricao", "Descrição"), col("marca", "Marca", "tag"), col("fornecedor", "Fornecedor no ERP"),
                           col("anuncios", "Anúncios", "int"), col("kits", "Em kits", "int"), col("rec_sem", "Faturamento sem custo", "brl"),
                           col("acum", "Acumulado", "pct"), col("estoque", "Estoque", "int"), col("preco_erp", "Preço médio no ERP", "brl")],
                    rows, page_size=15, note="Faturamento sem custo = faturamento do período dos anúncios que ficam sem custo próprio enquanto este EAN não tiver custo."),
        ]))

    # ---- custo por anúncio
    V = L[(L.rec > 0) | L.informado].head(1500)
    rows = [dict(idn=r.idn, titulo=str(r.titulo)[:80], marca=r.marca, tipo=r.tipo, entrega=r.entrega, curva=r.curva, preco=_v(r.preco), rec=_v(r.rec),
                 comp=r.comp_txt, comp_fonte=r.comp_fonte, custo=_v(r.custo), fonte=r.fonte or ("falta: " + ", ".join(r.faltam[:2]) if r.faltam else "sem composição"),
                 conf=r.conf or "sem custo", m=_v(r.m), roas_eq=_v(r.roas_eq)) for r in V.itertuples(index=False)]
    S.append(B.section("anuncios", "Custo por anúncio", "Custo do produto por unidade vendida e a margem antes do Ads", [
        B.table(None, [col("idn", "Anúncio"), col("titulo", "Título"), col("marca", "Marca", "tag", prio=3), col("tipo", "Tipo", prio=3), col("entrega", "Entrega", prio=3),
                       col("curva", "Curva", "tag", prio=3), col("preco", "Preço médio", "brl"), col("rec", "Faturamento", "brl", prio=1), col("comp", "Composição"),
                       col("comp_fonte", "De onde veio"), col("custo", "Custo por unidade", "brl", prio=1), col("fonte", "Fonte do custo", prio=1), col("conf", "Confiança", "tag"),
                       col("m", "Margem antes do Ads", "pct", prio=1), col("roas_eq", "ROAS de empate", "x")],
                rows, page_size=20, note="Margem antes do Ads = (preço − custo − embalagem − frete − tarifa − imposto − outros) ÷ preço. "
                                         "Tarifa e frete das vendas do ML quando há; senão, das Premissas. ROAS de empate = 1 ÷ margem."),
    ]))

    # ---- kits e composições
    K = L[(L.comp_fonte.str.startswith("pedidos do ERP") & L.comp.map(lambda c: len(c) > 1 or (len(c) == 1 and c[0][1] != 1))) | (L.sinal_kit & (L.rec > 0))]
    if len(K):
        rows = [dict(idn=r.idn, titulo=str(r.titulo)[:80], comp=r.comp_txt, comp_fonte=r.comp_fonte,
                     leitura=(f"título sugere {r.kit_titulo} unidades: confirme" if r.sinal_kit else "kit lido nos pedidos do ERP"), rec=_v(r.rec))
                for r in K.head(400).itertuples(index=False)]
        S.append(B.section("kits", "Kits e composições", "O que o ERP lançou para cada venda do anúncio, e títulos que sugerem kit", [
            B.table(None, [col("idn", "Anúncio"), col("titulo", "Título"), col("comp", "Composição"), col("comp_fonte", "De onde veio"), col("leitura", "Leitura", "tag"),
                           col("rec", "Faturamento", "brl")], rows, page_size=12,
                    note="Composição pelo ERP: pedido do ERP casado com a venda do ML no mesmo dia e mesmo valor, um para um. Vale a composição que aparece "
                         f"em pelo menos {B.pc(CB.COMP_MIN_PARTE, 0)} das vendas casadas do anúncio. Se estiver errada, corrija na aba Anúncios da planilha."),
        ]))

    S.append(B.section("regra", "Como o custo é calculado", None, [B.explica(
        "A ordem que o app segue",
        "Para cada anúncio, o app procura nesta ordem: o custo que você informou para o anúncio; a composição (informada, lida nos pedidos do ERP, "
        "ligada à tabela do fornecedor ou o EAN do anúncio com 1 unidade) vezes o custo de cada produto; e, por último, o custo médio da marca (% do preço) do Orçamento.",
        "O custo de 1 unidade de cada produto vem do cadastro (o que você preenche), do arquivo de custos antigo ou da tabela do fornecedor: preço de atacado; "
        "sem ele, o líquido da operação, que é o máximo que a tabela deixa para o produto e por isso sai com confiança baixa.",
        ["Confiança alta: custo informado por você. Média: atacado da tabela. Baixa: líquido da tabela ou % da marca.",
         "O mesmo custo alimenta o Lucro por produto, o Resultado do mês e o ROAS de empate usado nas regras de Ads."])]))

    cad = getattr(ctx, "cadastro", None) or {}
    ed = L[(L.rec > 0) | L.informado].head(N_EDITOR)
    man = CD.por_anuncio(cad)
    editor = [dict(idn=r.idn, titulo=str(r.titulo)[:90], rec=_v(r.rec), comp=r.comp_txt, comp_fonte=r.comp_fonte, custo=_v(r.custo), fonte=r.fonte,
                   comp_inf=CD.composicao_txt((man.get(r.idn) or {}).get("comp")), custo_inf=_v((man.get(r.idn) or {}).get("custo_unit")),
                   emb_inf=_v((man.get(r.idn) or {}).get("embalagem_venda")), obs=(man.get(r.idn) or {}).get("obs", "")) for r in ed.itertuples(index=False)]
    prod_ed = [dict(ean=r.ean, descricao=str(r.descricao)[:90], marca=r.marca, rec_sem=_v(r.rec_sem), rec=_v(r.rec), custo=_v(r.custo), fonte=r.fonte,
                    sugestao=_v(r.sugestao), custo_inf=_v(r.custo_inf)) for r in (P[(P.rec > 0) | P.custo_inf.notna()].head(N_EDITOR).itertuples(index=False) if len(P) else [])]
    return dict(sections=S, extra=dict(download="base_custos", base=dict(anuncios=editor, produtos=prod_ed)))
