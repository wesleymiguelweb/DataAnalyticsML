"""Aba Premissas: o que o analista informou, o que foi medido e o que cada lacuna limita."""
from __future__ import annotations

from . import blocks as B
from .blocks import col, kpi
from .ctx import Ctx
from .premissas import FIELDS

FONTE_TOM = {"informado": "informado", "medido": "medido", "calculado": "calculado", "padrão": "padrão", "ausente": "ausente"}


def build(ctx: Ctx) -> dict:
    P = ctx.P
    criticos = ["margem", "incrementalidade_pct", "promo_margem_min_pct", "comissao_pct", "imposto_pct"]
    inf = sum(P.fonte.get(k) == "informado" for k in criticos[1:]) + (1 if P.margem_fonte in ("informado", "calculado") else 0)
    custos = ctx.ds("custos")
    k = [kpi("Margem de contribuição", P.margem, "pct" if P.margem is not None else "text", P.margem_fonte if P.margem is not None else "ausente: só análise de receita",
             tone=None if P.margem is not None else "alto"),
         kpi("Margens por marca informadas", len(P.marcas), "int"),
         kpi("Arquivo de custos por anúncio", len(custos.df) if custos is not None else 0, "int", "linhas com custo, margem ou preço" if custos is not None else "não enviado"),
         kpi("Premissas críticas informadas", inf, "int", f"de {len(criticos)}"),
         kpi("Incrementalidade usada", P.incr, "pct", f"{P.fonte.get('incrementalidade_pct')}; faixa de {B.pc(P.incr_faixa[0], 0)} a {B.pc(P.incr_faixa[1], 0)}"),
         kpi("ROAS de equilíbrio da conta", 1 / (P.margem * P.incr) if P.margem else None, "x" if P.margem else "text",
             (f"1 ÷ (margem × incrementalidade); faixa de {B.xx(1 / (P.margem * P.incr_faixa[1]))} a {B.xx(1 / (P.margem * P.incr_faixa[0]))}") if P.margem else "precisa da margem")]
    imp = []
    if P.margem is None and not P.marcas and custos is None:
        imp += [dict(analise="Ads semanal", efeito="Regras usam o ROAS objetivo de cada campanha como referência, não o ponto de equilíbrio."),
                dict(analise="Promoções", efeito="Desconto suportado não é calculado; a planilha sai vazia."),
                dict(analise="Prescritiva", efeito="Sem prejuízo por campanha nem distribuição de verba; o simulador mostra só receita."),
                dict(analise="Diagnóstica e Descritiva", efeito="Sem linha de ROAS de equilíbrio.")]
    if P.fonte.get("incrementalidade_pct") == "padrão":
        imp.append(dict(analise="Ads", efeito=f"Incrementalidade no padrão de {B.pc(P.incr, 0)}, sem teste de pausa. O app só manda reduzir ou pausar quando o Ads "
                                             f"dá prejuízo mesmo com {B.pc(P.incr_faixa[1], 0)} de venda nova, e só manda escalar quando dá lucro mesmo com "
                                             f"{B.pc(P.incr_faixa[0], 0)}. Um teste de pausa estreita a faixa."))
    if P.margem is not None and P.var_pct == 0:
        imp.append(dict(analise="Promoções", efeito="Sem tarifa e imposto informados, o app trata todo custo como fixo. O desconto suportado sai conservador (menor que o real)."))
    if custos is None:
        imp.append(dict(analise="Promoções", efeito="Sem arquivo de custos, todos os anúncios usam a margem média (ou a da marca). Produtos de margem baixa recebem desconto alto demais e os de margem alta, de menos."))
    if P.fonte.get("promo_margem_min_pct") == "padrão":
        imp.append(dict(analise="Promoções", efeito="Margem mínima no padrão de 10%. Confirme sua política."))
    if P.values.get("meta_receita_mes") is None:
        imp.append(dict(analise="Prescritiva", efeito="Sem meta mensal: o simulador não mostra o caminho até a meta."))
    rows = []
    for f in FIELDS:
        if f["kind"] == "select":
            continue
        v = P.values.get(f["key"])
        rows.append(dict(campo=f["label"], valor=v, fmt={"pct": "num2", "brl": "brl", "int": "int"}.get(f["kind"], "num2"), fonte=P.fonte.get(f["key"]),
                         afeta=", ".join(f["affects"])))
    S = [B.section("status", "Situação das premissas", "O que os relatórios do Mercado Livre não trazem e você precisa definir", [
        B.kpis(k), B.text(P.margem_nota, "info" if P.margem is not None else "warn")] + [B.text(a, "warn") for a in P.avisos]),
         B.section("impacto", "O que fica limitado com as lacunas atuais", None, [
             B.table(None, [col("analise", "Análise", "tag"), col("efeito", "Efeito")], imp, page_size=12) if imp else B.text("Nenhuma lacuna crítica.", "ok")]),
         B.section("valores", "Valores em uso", "Informado: você preencheu. Medido: calculado dos relatórios. Padrão: valor de partida declarado. Ausente: não usado.", [
             B.table(None, [col("campo", "Premissa"), col("valor", "Valor em uso", "dyn"), col("fonte", "Fonte", "tag"), col("afeta", "Usada em")], rows, page_size=30,
                     note="Percentuais em %, valores em R$.")]),
         B.section("medidas", "Medido nos relatórios", None, [B.kpis([
             kpi("Ticket médio (últimos 3 meses)", P.medidas.get("ticket"), "brl"), kpi("Preço médio por unidade", P.medidas.get("preco_unit"), "brl"),
             kpi("TACOS medido", P.medidas.get("tacos"), "pct2", P.medidas.get("tacos_meses") and f"meses completos: {P.medidas.get('tacos_meses')}")])])]
    return dict(sections=S)
