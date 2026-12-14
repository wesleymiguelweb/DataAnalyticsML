"""Dados: o que está carregado, até quando, o que cada relatório habilita e com que frequência atualizar."""
from __future__ import annotations

from .clock import hoje as _hoje

import pandas as pd

from . import alinhamento as AL
from . import blocks as B
from . import core
from .blocks import col, kpi
from .ctx import Ctx
from .parsers import TYPES

INFO = {
    "campanhas": ("Semanal", 9, "Ads semanal, diagnóstico e plano de campanhas, TACOS", "Mercado Ads: relatório de campanhas por espaço de publicidade, por semana."),
    "conta_dia": ("Semanal", 9, "Ritmo diário, TACOS da semana", "Métricas: desempenho dos produtos, por dia."),
    "conta_mes": ("Mensal", 35, "Visão mês a mês, decomposição da receita, previsão", "Métricas: desempenho dos produtos, por mês."),
    "publicacoes": ("Mensal", 35, "Anúncios: ABC, gargalos, anúncios em queda", "Métricas: desempenho das publicações, últimos 30 dias."),
    "publicacoes_hist": ("Mensal", 35, "Anúncios em queda, preços para promoções, casamento com o ERP", "Métricas: desempenho das publicações, do início do ano até hoje."),
    "negocio": ("Mensal", 35, "Compradores novos e recorrentes, faixas de preço", "Métricas: evolução do negócio."),
    "canais": ("Semanal", 9, "Oportunidades: estoque, cobertura, parcela do ML", "ERP: relatório de mais vendidos com Código, Descrição, Estoque, Qtde e Total."),
    "vendas_ml": ("Mensal", 35, "Lucro real: tarifa, envio, bônus e líquido medidos por produto; teto de Ads por marca",
                  "Mercado Livre › Vendas › baixar as vendas do período (Excel). Nome, documento e endereço do comprador não são lidos."),
    "pedidos": ("Semanal", 9, "Estoque por EAN, inativo por falta de estoque, cobertura em dias, vendas em outros canais",
                "ERP › Administração de pedidos: todos os canais, com EAN, Canal, Qtde, Total e Estoque Local/Full/Total. Exporte no dia: o estoque é a foto da hora."),
    "ads_anuncio": ("Mensal", 35, "Retorno esperado por anúncio, dinheiro sem retorno, realocação e projeção do investimento", "Mercado Ads › Relatórios › Anúncios patrocinados, por mês."),
    "vendas_pub": ("Mensal", 35, "Vendas assistidas: qual anúncio patrocinado puxa a venda de qual", "Mercado Ads › Relatórios › Vendas por publicidade."),
    "promo_modelo": ("Quando mudar o catálogo", 120, "Planilha pronta para a Central de Promoções", "Central de Promoções: modelo de promoções com base na rentabilidade."),
    "tabela_preco": ("Quando a tabela mudar", 120, "Custo por código, equilíbrio de Ads, controle do investimento por item", "Fornecedor: tabela de cálculo de preço por canal, com EAN, SKU e varejo pretendido."),
    "custos": ("Quando mudar custo ou preço", 120, "Margem por anúncio, desconto suportado preciso, casamento exato com o ERP", "Baixe o modelo de custos nesta página."),
}


def status(ctx: Ctx) -> list[dict]:
    hoje = _hoje()
    rows = []
    for t, label in TYPES.items():
        d = ctx.ds(t)
        freq, max_d, habilita, origem = INFO.get(t, ("", 999, "", ""))
        org = (ctx.store.origin.get(t) or {}).get("origem") if d is not None else None
        ate = d.meta.get("ate") if d is not None else None
        idade = (hoje - pd.Timestamp(ate).date()).days if ate else None
        if d is None:
            st = "falta"
        elif org == "amostra":
            st = "exemplo"
        elif idade is not None and idade > max_d:
            st = "desatualizado"
        else:
            st = "em dia"
        rows.append(dict(tipo=t, relatorio=label, status=st, periodo=(f"{core.fmt_date(d.meta.get('de'))} a {core.fmt_date(ate)}" if d is not None and d.meta.get("de") else (core.fmt_date(ate) if ate else "—")),
                         idade=idade, linhas=len(d.df) if d is not None else 0, freq=freq, habilita=habilita, origem=origem))
    return rows


def build(ctx: Ctx) -> dict:
    rows = status(ctx)
    n = {s: sum(r["status"] == s for r in rows) for s in ("em dia", "exemplo", "desatualizado", "falta")}
    al = AL.alinhamento(ctx)
    envio = B.section("envio", "Como enviar as bases", "Mesmo mês fechado em todas as bases de janela", [
        B.table(None, [col("relatorio", "Base"), col("de", "Desde"), col("ate", "Até"), col("dias", "Dias", "int"), col("situacao", "Situação", "tag"),
                       col("nota", "Nota")], al["linhas"], page_size=6,
                note=("Todas as janelas estão alinhadas." if al["alinhado"] else f"{al['pendentes']} base(s) fora do mês de referência ({al['de']} a {al['ate']}).")),
        B.text("\n".join(f"• {g}" for g in AL.GUIA), "info", title="Regras de envio"),
    ])
    return dict(sections=[envio, B.section("fontes", "Relatórios", "Envie pelo botão acima; o tipo é reconhecido pelo conteúdo", [
        B.kpis([kpi("Em dia", n["em dia"], "int", tone="ok" if n["em dia"] else None), kpi("Com dados de exemplo", n["exemplo"], "int", tone="warn" if n["exemplo"] else None),
                kpi("Desatualizados", n["desatualizado"], "int", tone="alto" if n["desatualizado"] else None), kpi("Faltando", n["falta"], "int")]),
        B.table(None, [col("relatorio", "Relatório"), col("status", "Situação", "tag"), col("periodo", "Período"), col("idade", "Dias desde o fim", "int"), col("linhas", "Linhas", "int"),
                       col("freq", "Atualizar"), col("habilita", "Habilita"), col("origem", "Onde exportar")], rows, page_size=12,
                note="“Exemplo” são os arquivos que vieram com o app: troque pelos seus. Para acumular semanas de campanha, envie com “Somar ao histórico”.")])], extra=dict(fontes=rows))
