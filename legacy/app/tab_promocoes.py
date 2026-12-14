"""Central de promoções: quanto desconto cada anúncio suporta sem quebrar a margem mínima.

Fórmula, por unidade, com preço P, custos variáveis v0 (comissão, imposto, outros, em fração do preço),
reserva de Ads a, custo fixo K (produto, frete, embalagem, em R$) e margem mínima mmin:
    margem depois do desconto d = P(1−d)(1 − v0 − a) − K  ≥  mmin · P(1−d)
    ⇒ d_max = 1 − K / (P · (1 − v0 − a − mmin))
O valor que vai para a planilha do Mercado Livre é P · d_max, em R$ por unidade, arredondado para baixo.
"""
from __future__ import annotations

import io
import math

import numpy as np
import pandas as pd

from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .stats import div

MAX_LINHAS_TELA = 400


def _precos(ctx: Ctx) -> pd.DataFrame:
    """Uma linha por ID: título, SKU, status, marca, preço usado e sua fonte, receita e unidades no histórico."""
    frames = []
    for t, rot in (("publicacoes", "preço médio do período recente"), ("publicacoes_hist", "preço médio do período longo")):
        d = ctx.ds(t)
        if d is None:
            continue
        g = d.df.groupby("id").agg(titulo=("titulo", "first"), sku=("sku", lambda x: next((v for v in x if v), "")), status=("status", "first"),
                                    rec=("rec", "sum"), uni=("uni", "sum"), vendas=("vendas", "sum"), vis=("vis", "sum")).reset_index()
        g["fonte_preco"] = rot
        g["t"] = t
        frames.append(g)
    if not frames:
        return pd.DataFrame(columns=["id"])
    allp = pd.concat(frames, ignore_index=True)
    rec = allp[allp.t == "publicacoes"].set_index("id")
    hist = allp[allp.t == "publicacoes_hist"].set_index("id")
    ids = list(dict.fromkeys(list(hist.index) + list(rec.index)))
    rows = []
    for i in ids:
        r = rec.loc[i] if i in rec.index else None
        h = hist.loc[i] if i in hist.index else None
        info = r if r is not None else h
        preco, fonte = None, "sem venda: preço desconhecido"
        if r is not None and r.uni > 0:
            preco, fonte = r.rec / r.uni, r.fonte_preco
        elif h is not None and h.uni > 0:
            preco, fonte = h.rec / h.uni, h.fonte_preco
        rows.append(dict(id=i, titulo=info.titulo, sku=info.sku, status=info.status, preco=preco, fonte_preco=fonte,
                         rec_hist=float(h.rec) if h is not None else float(r.rec), uni_hist=float(h.uni) if h is not None else float(r.uni),
                         rec_recente=float(r.rec) if r is not None else None))
    return pd.DataFrame(rows)


def tabela(ctx: Ctx) -> dict:
    P = ctx.P
    base = _precos(ctx)
    modelo = ctx.ds("promo_modelo")
    universo = list(modelo.df.id) if modelo is not None else list(base.id)
    base = base.set_index("id") if len(base) else base
    custos = ctx.custos
    mmin = P.pct("promo_margem_min_pct", 0.10)
    a = P.pct("promo_ads_pct", 0.0)
    cap = P.pct("promo_desc_max_pct", 1.0) if P.values.get("promo_desc_max_pct") is not None else 1.0
    rows = []
    for i in universo:
        b = base.loc[i] if len(base) and i in base.index else None
        titulo = b.titulo if b is not None else ""
        marca = core.brand_of(titulo) if titulo else "Sem marca"
        crow = custos["id"].get(i) or (custos["sku"].get(b.sku) if b is not None and b.sku else None)
        preco, fpreco = (b.preco, b.fonte_preco) if b is not None else (None, "fora dos relatórios de publicações")
        if crow and crow.get("preco"):
            preco, fpreco = float(crow["preco"]), "preço atual (arquivo de custos)"
        it = P.item(preco, marca, crow)
        d_max, valor, motivo = None, None, ""
        if preco is None or (isinstance(preco, float) and math.isnan(preco)):
            motivo = "sem preço"
        elif it["m"] is None:
            motivo = "sem margem"
        else:
            den = 1 - it["v0"] - a - mmin
            d_max = 1 - it["K"] / (preco * den) if den > 0 else 0.0
            d_max = float(min(max(d_max, 0.0), cap))
            valor = math.floor(preco * d_max * 100) / 100
            motivo = "ok" if valor > 0 else "margem abaixo do piso"
        rows.append(dict(id=i, titulo=titulo, marca=marca, status=b.status if b is not None else "", preco=preco, fonte_preco=fpreco,
                         margem=it["m"], fonte_margem=it["fonte"], margem_liq=(it["m"] - a) if it["m"] is not None else None, d_max=d_max, valor=valor, motivo=motivo,
                         rec_hist=b.rec_hist if b is not None else 0.0, uni_hist=b.uni_hist if b is not None else 0.0))
    T = pd.DataFrame(rows)
    return dict(T=T, mmin=mmin, a=a, cap=cap, modelo=modelo is not None, duplicados=modelo.meta.get("duplicados", 0) if modelo is not None else 0)


def uplift_table(ctx: Ctx, m: float, a: float, s: float) -> list[dict]:
    """Quanto a venda precisa crescer para a margem total empatar, por nível de desconto, com estrutura de custo média."""
    v0 = ctx.P.var_pct
    k = 1 - m - v0  # custo fixo como fração do preço cheio
    out = []
    for d in (0.05, 0.10, 0.15, 0.20, 0.25, 0.30):
        mu = (1 - d) * (1 - v0 - a) - k  # margem por venda após desconto, em fração do preço cheio
        base = m - a
        up = base / mu - 1 if mu > 0 else None
        out.append(dict(d=d, cliente=d / (1 - s) if s < 1 else d, margem_pct=div(mu, 1 - d), margem_rs=mu, queda=div(mu - base, base) if base else None,
                        uplift=up, leitura="dá prejuízo por venda" if mu <= 0 else ("abaixo do piso" if div(mu, 1 - d) < ctx.P.pct("promo_margem_min_pct", .1) else "")))
    return out


def build(ctx: Ctx) -> dict:
    tb = tabela(ctx)
    T = tb["T"]
    P = ctx.P
    S = []
    prem = [f"Margem: {P.margem_nota}" + (f" Margem média de {B.pc(P.margem, 1)} ({P.margem_fonte})." if P.margem is not None else ""),
            f"Margem mínima depois do desconto: {B.pc(tb['mmin'], 1)} ({P.fonte['promo_margem_min_pct']}).",
            f"Reserva para Ads: {B.pc(tb['a'], 2)} do preço ({P.fonte['promo_ads_pct']}"
            + (f", TACOS de {P.medidas.get('tacos_meses')}" if P.fonte['promo_ads_pct'] == 'medido' else "") + ").",
            f"Teto de desconto: {B.pc(tb['cap'], 0) if tb['cap'] < 1 else 'nenhum'}.",
            f"Custos variáveis conhecidos (tarifa, imposto, outros): {B.pc(P.var_pct, 1)} do preço"
            + ("" if P.var_pct else ". Sem eles, o app trata todo custo como fixo, o que dá o desconto mais conservador") + "."]
    nivel = "ok" if P.margem is not None or P.marcas or ctx.ds("custos") is not None else "alto"
    S.append(B.section("premissas", "Premissas usadas", "Altere na aba Premissas", [B.text(" ".join(prem), "info" if nivel == "ok" else "alto")] +
                       ([] if nivel == "ok" else [B.text("Sem margem (média, por marca ou por arquivo de custos), o desconto suportado não pode ser calculado. A tabela abaixo fica vazia de valores.", "alto")])))
    if T.empty:
        S.append(B.section("vazio", "Sem anúncios", None, [B.text("Envie o desempenho das publicações (de preferência do ano) para conhecer os preços.", "warn")]))
        return dict(sections=S, extra=dict(exportavel=0))
    okr = T[T.motivo == "ok"]
    com_preco = T[T.preco.notna()]
    peso = okr.rec_hist.where(okr.rec_hist > 0, 0)
    k = [kpi("Anúncios no modelo" if tb["modelo"] else "Anúncios", len(T), "int", f"{tb['duplicados']} IDs repetidos no modelo foram unificados" if tb["duplicados"] else None),
         kpi("Com preço conhecido", len(com_preco), "int", f"{B.pc(div(len(com_preco), len(T)), 0)}; os demais nunca venderam"),
         kpi("Com espaço para desconto", len(okr), "int", "vão para a planilha", tone="ok" if len(okr) else None),
         kpi("Sem espaço (margem abaixo do piso)", int((T.motivo == "margem abaixo do piso").sum()), "int"),
         kpi("Desconto máximo médio", float(np.average(okr.d_max, weights=peso)) if peso.sum() else (float(okr.d_max.mean()) if len(okr) else None), "pct",
             "ponderado pela receita do histórico"),
         kpi("Receita histórica com espaço", float(okr.rec_hist.sum()), "brl", f"{B.pc(div(okr.rec_hist.sum(), T.rec_hist.sum()), 0)} da receita dos anúncios")]
    S.append(B.section("resumo", "Desconto suportado pela margem", None, [B.kpis(k)]))
    if len(okr):
        bins = [0, .05, .10, .15, .20, .30, 1.01]
        labs = ["até 5%", "5 a 10%", "10 a 15%", "15 a 20%", "20 a 30%", "acima de 30%"]
        c = pd.cut(okr.d_max, bins, labels=labs, right=False)
        dist = okr.groupby(c, observed=False).agg(n=("id", "size"), rec=("rec_hist", "sum")).reset_index()
        S[-1]["blocks"].append(B.chart("Anúncios por faixa de desconto suportado", "bar", [dict(x=str(r.d_max), n=int(r.n), rec=float(r.rec)) for r in dist.itertuples()], "x",
                                       [dict(key="n", label="Anúncios", fmt="int")], note="Faixa de desconto máximo que mantém a margem mínima."))
        marca = T[T.preco.notna()].groupby("marca").agg(n=("id", "size"), com=("motivo", lambda x: int((x == "ok").sum())), rec=("rec_hist", "sum"),
                                                        d_med=("d_max", "median"), margem=("margem", "median")).reset_index().sort_values("rec", ascending=False)
        S[-1]["blocks"].append(B.table("Por marca", [col("marca", "Marca"), col("n", "Anúncios com preço", "int"), col("com", "Com espaço", "int"), col("rec", "Receita no histórico", "brl"),
                                                     col("margem", "Margem usada (mediana)", "pct"), col("d_med", "Desconto máx. (mediana)", "pct")], marca.to_dict("records"), page_size=10))
    show = T.sort_values(["rec_hist"], ascending=False).head(MAX_LINHAS_TELA)
    S.append(B.section("tabela", "Desconto por anúncio", f"Os {len(show)} de maior receita; a lista completa está na planilha de conferência", [
        B.table(None, [col("id", "ID"), col("titulo", "Anúncio"), col("marca", "Marca"), col("status", "Status"), col("preco", "Preço usado", "brl"), col("fonte_preco", "Fonte do preço"),
                       col("margem", "Margem", "pct"), col("fonte_margem", "Fonte da margem"), col("d_max", "Desconto máx.", "pct"), col("valor", "R$ por unidade", "brl"),
                       col("rec_hist", "Receita no histórico", "brl"), col("motivo", "Situação", "tag")], show.to_dict("records"), page_size=20, sort="rec_hist",
                note="O preço usado é o preço médio realizado (vendas brutas ÷ unidades), que já inclui promoções passadas. Se o preço de hoje for menor, o espaço real é menor: informe o preço atual no arquivo de custos.")]))
    m_ref = P.margem if P.margem is not None else (float(np.median(list(P.marcas.values()))) if P.marcas else None)
    if m_ref is not None:
        s = P.pct("promo_part_ml_pct", 0.0)
        S.append(B.section("uplift", "Quanto a venda precisa crescer para a promoção empatar", f"Com margem de {B.pc(m_ref, 1)} e reserva de Ads de {B.pc(tb['a'], 2)}", [
            B.table(None, [col("d", "Seu desconto", "pct0"), col("cliente", "Desconto visto pelo cliente", "pct"), col("margem_pct", "Margem por venda depois", "pct"),
                           col("queda", "Queda da margem por venda", "pcts"), col("uplift", "Vendas precisam crescer", "pcts"), col("leitura", "", "tag")],
                    uplift_table(ctx, m_ref, tb["a"], s), page_size=8,
                    note="Empatar = mesma margem total em R$. Uma promoção que não traz esse aumento de vendas reduz o lucro, mesmo que a receita suba. "
                         "Desconto visto pelo cliente considera a participação do Mercado Livre informada nas Premissas."),
            B.text("Use a promoção para ganhar posição e volume em datas de pico, não como preço permanente: a margem que o desconto consome não volta sozinha quando ele acaba.", "info")]))
    S.append(B.section("como", "Como usar a planilha", None, [B.text(
        "1) Baixe “Planilha para a Central de Promoções”: é o mesmo modelo do Mercado Livre (Promoções com base na sua rentabilidade), com o valor máximo de desconto em R$ por unidade em cada anúncio. "
        "2) Envie na Central de Promoções. O Mercado Livre só oferece promoções cuja sua contribuição não passe desse valor, e você escolhe de quais participar. "
        "3) Anúncios sem preço, sem margem ou sem espaço ficam fora do arquivo; a planilha de conferência mostra cada um e o motivo. "
        "4) Refaça depois de mudar preço, custo ou premissas.", "info")]))
    return dict(sections=S, extra=dict(exportavel=int(len(okr)), total=int(len(T))))


def export_ml(ctx: Ctx) -> tuple[bytes, int]:
    """Planilha no formato do Mercado Livre, com SELLER_AMOUNT preenchido só onde há espaço."""
    from openpyxl import Workbook, load_workbook

    tb = tabela(ctx)
    T = tb["T"]
    ok = T[(T.motivo == "ok") & (T.valor > 0)]
    modelo = ctx.ds("promo_modelo")
    sheet = "Promoções com base na sua renta"
    if modelo is not None and modelo.meta.get("template_bytes"):
        wb = load_workbook(io.BytesIO(modelo.meta["template_bytes"]))
        ws = next((w for w in wb.worksheets if any(str(c.value).strip().upper() == "ITEM_ID" for c in w[1] if c.value)), wb.worksheets[-1])
        start = 5
        if ws.max_row >= start:
            ws.delete_rows(start, ws.max_row - start + 1)
    else:
        wb = Workbook()
        ws = wb.active
        ws.title = sheet
        ws.append(["ITEM_ID", "SELLER_AMOUNT"])
        ws.append(["Número do anúncio", "Defina os valores do seu desconto"])
        ws.append([None, None])
        ws.append(["Informe o número de cada anúncio", "Informe quanto dinheiro você pode destinar ao desconto de cada anúncio."])
        start = 5
    for j, r in enumerate(ok.itertuples()):
        a = ws.cell(start + j, 1, str(r.id))
        a.number_format = "@"
        b = ws.cell(start + j, 2, float(r.valor))
        b.number_format = "0.00"
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue(), len(ok)


def export_conferencia(ctx: Ctx) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    tb = tabela(ctx)
    T = tb["T"].sort_values("rec_hist", ascending=False)
    wb = Workbook()
    ws = wb.active
    ws.title = "Conferência"
    head = ["ID do anúncio", "Anúncio", "Marca", "Status", "Preço usado (R$)", "Fonte do preço", "Margem de contribuição", "Fonte da margem",
            "Margem após reserva de Ads", "Desconto máximo", "Valor máximo de desconto (R$/un.)", "Receita no histórico (R$)", "Unidades no histórico", "Situação"]
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True)
    for r in T.itertuples():
        ws.append([str(r.id), r.titulo, r.marca, r.status, None if r.preco is None or r.preco != r.preco else round(r.preco, 2), r.fonte_preco,
                   r.margem, r.fonte_margem, r.margem_liq, r.d_max, r.valor, round(r.rec_hist, 2), r.uni_hist, r.motivo])
    for colx in ("G", "I", "J"):
        for c in ws[colx][1:]:
            c.number_format = "0.0%"
    for colx, w in zip("ABCDEFGHIJKLMN", [14, 60, 12, 10, 14, 30, 12, 28, 12, 12, 16, 16, 12, 22]):
        ws.column_dimensions[colx].width = w
    P = ctx.P
    ws2 = wb.create_sheet("Premissas")
    for k_, v in [("Margem mínima depois do desconto", tb["mmin"]), ("Reserva para Ads (% do preço)", tb["a"]), ("Teto de desconto", tb["cap"] if tb["cap"] < 1 else "nenhum"),
                  ("Custos variáveis conhecidos (% do preço)", P.var_pct), ("Margem média", P.margem if P.margem is not None else "não informada"),
                  ("Fonte da margem média", P.margem_fonte)]:
        ws2.append([k_, v])
    ws2.column_dimensions["A"].width = 44
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def modelo_custos(ctx: Ctx) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    base = _precos(ctx)
    wb = Workbook()
    ws = wb.active
    ws.title = "Custos"
    head = ["ID do anúncio", "SKU", "Anúncio", "Marca", "Status", "Preço médio realizado (R$)", "Preço atual (R$)", "Custo unitário do produto (R$)", "Margem de contribuição (%)"]
    ws.append(head)
    fill = PatternFill("solid", fgColor="FFF3DC")
    for c in ws[1]:
        c.font = Font(bold=True)
    for c in ws[1][6:]:
        c.fill = fill
    if len(base):
        for r in base.sort_values("rec_hist", ascending=False).itertuples():
            ws.append([str(r.id), r.sku, r.titulo, core.brand_of(r.titulo), r.status, None if r.preco is None or r.preco != r.preco else round(r.preco, 2), None, None, None])
    for colx, w in zip("ABCDEFGHI", [14, 16, 60, 12, 10, 16, 14, 18, 18]):
        ws.column_dimensions[colx].width = w
    ws2 = wb.create_sheet("Como preencher")
    for t in ["Preencha as colunas em amarelo. Deixe em branco o que não souber.",
              "Preço atual: o preço de venda hoje. Se vazio, o app usa o preço médio realizado.",
              "Custo unitário do produto: CMV em R$. O app soma frete e custo fixo por venda das Premissas e desconta tarifa, imposto e outros variáveis.",
              "Margem de contribuição (%): se preencher, substitui o cálculo pelo custo para este anúncio.",
              "Pode apagar linhas. O ID do anúncio ou o SKU identificam o produto.",
              "Envie o arquivo pelo botão “Enviar relatório” em qualquer aba."]:
        ws2.append([t])
    ws2.column_dimensions["A"].width = 120
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()
