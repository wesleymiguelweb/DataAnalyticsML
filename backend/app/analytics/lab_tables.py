"""Tabelas de análise do Laboratório: cópias de leitura, com nomes e tipos documentados, dos dados publicados.

O SQL do usuário roda num DuckDB em memória que só tem estas tabelas (ADR 0013). Nada aqui lê nome, documento,
endereço ou rastreio de comprador: o app não os importa. Cada tabela declara grão, fonte e uma descrição por coluna;
o catálogo da tela sai daqui.

Tipos: dinheiro em ``DECIMAL(18,2)`` (vem como texto decimal, sem passar por ``float``), contagens em ``BIGINT``,
razões e percentuais em ``DOUBLE`` (pontos percentuais: ``7.2`` = 7,2%). Valor ausente fica ``NULL``, nunca zero.
Tabelas com data ganham ``semana`` (segunda-feira da semana) e ``mes`` (primeiro dia do mês).

Modelo dimensional: as tabelas de **fato** ficam no grão do relatório; as de **dimensão** (``dim_data``,
``dim_anuncio``, ``dim_campanha``) são derivadas delas a cada versão dos dados (``lab_dimensions``). Cada coluna declara
como se comporta numa agregação (``aggregation``): chave, data, atributo, soma ou não somar.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any

import duckdb
import pandas as pd

from backend.app.analytics import lab_dimensions
from backend.app.core.local_db import LocalStore

KIND_SQL = {"date": "DATE", "text": "VARCHAR", "listing": "VARCHAR", "int": "BIGINT", "money": "DECIMAL(18,2)", "ratio": "DOUBLE", "bool": "BOOLEAN"}
WIDE_FROM, WIDE_TO = "0001-01-01", "9999-12-31"  # o recorte global de período das telas não vale aqui


@dataclass(frozen=True)
class Col:
    name: str
    kind: str
    key: str          # chave no dado publicado; "a|b" = primeiro valor presente entre a e b
    desc: str
    agg: str = ""     # papel na agregação quando a regra geral (``aggregation``) não serve


@dataclass(frozen=True)
class TableSpec:
    name: str
    label: str
    grain: str
    source: str
    description: str
    columns: tuple[Col, ...]
    date_col: str | None = None
    calendar: bool = False   # acrescenta semana e mes a partir de date_col
    role: str = "fato"       # "fato" (grão do relatório) ou "dimensao" (contexto derivado dos fatos)


def _c(name: str, kind: str, key: str, desc: str, agg: str = "") -> Col:
    return Col(name, kind, key, desc, agg)


FACT_SPECS: tuple[TableSpec, ...] = (
    TableSpec(
        "vendas_itens", "Vendas por item de pedido", "um item de um pedido",
        "Relatório de Vendas (Vendas › Exportar)",
        "Todos os status, inclusive cancelado e devolvido: filtre por status para ter o líquido. Itens de pacote vêm "
        "rateados (rateio_pacote).",
        (
            _c("data", "date", "order_date", "Data da venda."),
            _c("pedido", "text", "order_id", "Número do pedido. Um pedido pode ter vários itens: use COUNT(DISTINCT pedido)."),
            _c("sku", "text", "sku", "SKU do vendedor; pode faltar ou se repetir entre anúncios."),
            _c("anuncio", "text", "listing_id", "Código do anúncio como o relatório de vendas escreve (MLB…)."),
            _c("anuncio_num", "listing", "listing_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("produto", "text", "product_name", "Título no momento da venda (rótulo, nunca chave de junção)."),
            _c("tipo_anuncio", "text", "listing_type", "classic ou premium."),
            _c("status", "text", "status_group", "entregue, em_andamento, cancelada, devolvida, nao_entregue, em_reclamacao."),
            _c("status_original", "text", "order_status_original|order_status", "Status como o Mercado Livre escreve."),
            _c("venda_por_ads", "bool", "ad_sale", "Venda marcada como feita por publicidade."),
            _c("forma_entrega", "text", "delivery", "Forma de entrega."),
            _c("rateio_pacote", "bool", "allocated_from_pack", "Valor repartido entre os produtos de um pacote."),
            _c("quantidade", "int", "quantity", "Unidades do item."),
            _c("valor_linha", "money", "line_amount", "Receita por produtos do item (faturamento bruto)."),
            _c("tarifa_venda", "money", "sale_fee", "Tarifa de venda cobrada."),
            _c("frete", "money", "shipping_cost", "Frete líquido (tarifa de envio menos o que o comprador pagou)."),
            _c("reembolso", "money", "refund_amount", "Reembolso ao comprador."),
            _c("bonus", "money", "bonus_amount", "Bônus do Mercado Livre."),
            _c("repasse_ml", "money", "ml_total", "Coluna Total do relatório de Vendas."),
        ),
        date_col="data", calendar=True,
    ),
    TableSpec(
        "ads_campanha_semana", "Ads por campanha e semana", "uma campanha numa semana",
        "Relatório de campanha (Mercado Ads › Campanhas)",
        "Semana vem da exportação (segunda a domingo; semana curta tem parcial = true). Percentuais de impressão não "
        "se somam nem se tiram em média entre campanhas.",
        (
            _c("semana_inicio", "date", "week_from", "Primeiro dia do período."),
            _c("semana_fim", "date", "week_to", "Último dia do período."),
            _c("dias", "int", "period_days", "Dias do período."),
            _c("parcial", "bool", "partial_week", "Período com menos de 7 dias."),
            _c("campanha", "text", "campaign_name", "Nome da campanha."),
            _c("status", "text", "campaign_status", "Status na exportação."),
            _c("orcamento_diario", "money", "daily_budget", "Orçamento diário configurado."),
            _c("roas_objetivo", "ratio", "roas_target", "ROAS objetivo configurado."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "orders", "Pedidos atribuídos (diretos + indiretos)."),
            _c("unidades", "int", "units", "Unidades atribuídas."),
            _c("gasto", "money", "spend", "Investimento em Ads."),
            _c("receita", "money", "revenue", "Receita atribuída a Ads (bruta; não é lucro nem prova de causa)."),
            _c("receita_direta", "money", "direct_revenue", "Receita de vendas diretas."),
            _c("receita_indireta", "money", "indirect_revenue", "Receita de vendas indiretas."),
            _c("pedidos_diretos", "int", "direct_orders", "Pedidos diretos."),
            _c("pedidos_indiretos", "int", "indirect_orders", "Pedidos indiretos."),
            _c("cpc", "ratio", "cpc", "Custo por clique (R$), como o relatório entrega."),
            _c("ctr_pct", "ratio", "ctr_percent", "CTR em pontos percentuais."),
            _c("cvr_pct", "ratio", "cvr_percent", "Conversão em pontos percentuais."),
            _c("acos_pct", "ratio", "acos_percent", "ACOS em pontos percentuais."),
            _c("roas", "ratio", "roas", "Receita atribuída ÷ gasto."),
            _c("perc_impr_ganhas", "ratio", "share_won", "% de impressões ganhas (não aditivo)."),
            _c("perc_perdidas_orcamento", "ratio", "share_lost_budget", "% de impressões perdidas por orçamento (não aditivo)."),
            _c("perc_perdidas_classificacao", "ratio", "share_lost_rank", "% de impressões perdidas por classificação (não aditivo)."),
            _c("perc_topo_busca", "ratio", "share_top_search", "% de impressões ganhas no topo da busca (não aditivo)."),
        ),
        date_col="semana_inicio",
    ),
    TableSpec(
        "ads_campanha_espaco_semana", "Ads por campanha, espaço e semana", "uma campanha num espaço numa semana",
        "Campanhas por espaço (Mercado Ads › Relatórios › Campanhas)",
        "Mesmo grão semanal, aberto por espaço (busca, vitrine…).",
        (
            _c("semana_inicio", "date", "week_from", "Primeiro dia da semana."),
            _c("semana_fim", "date", "week_to", "Último dia da semana."),
            _c("dias", "int", "week_days", "Dias da semana no relatório."),
            _c("parcial", "bool", "partial_week", "Semana incompleta."),
            _c("campanha", "text", "campaign_name", "Nome da campanha."),
            _c("status", "text", "campaign_status", "Status na exportação."),
            _c("espaco", "text", "placement", "Espaço onde o anúncio apareceu."),
            _c("pagina", "text", "page", "Página do espaço."),
            _c("orcamento_diario", "money", "daily_budget", "Orçamento diário."),
            _c("roas_objetivo", "ratio", "roas_target", "ROAS objetivo."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "orders", "Pedidos atribuídos."),
            _c("gasto", "money", "spend", "Investimento."),
            _c("receita", "money", "revenue", "Receita atribuída (bruta)."),
        ),
        date_col="semana_inicio",
    ),
    TableSpec(
        "ads_anuncio_periodo", "Ads por anúncio e período", "um anúncio patrocinado num período",
        "Anúncios patrocinados por anúncio (Mercado Ads › Relatórios)",
        "O período inteiro do relatório, sem repartição por dia. Períodos publicados não se sobrepõem.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("campanha", "text", "campaign_name", "Campanha do anúncio."),
            _c("anuncio", "text", "ad_id", "Código do anúncio como o relatório de Ads escreve (MLB…)."),
            _c("anuncio_num", "listing", "ad_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("titulo", "text", "listing_title", "Título do anúncio (rótulo)."),
            _c("impressoes", "int", "impressions", "Impressões."),
            _c("cliques", "int", "clicks", "Cliques."),
            _c("pedidos", "int", "attributed_orders", "Pedidos atribuídos."),
            _c("gasto", "money", "spend", "Investimento."),
            _c("receita", "money", "total_attributed_revenue", "Receita atribuída (direta + indireta)."),
            _c("receita_direta", "money", "direct_attributed_revenue", "Receita de vendas diretas."),
            _c("receita_indireta", "money", "indirect_attributed_revenue", "Receita de vendas indiretas."),
            _c("pedidos_diretos", "int", "direct_attributed_orders", "Pedidos diretos."),
            _c("pedidos_indiretos", "int", "indirect_attributed_orders", "Pedidos indiretos."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "ads_vendas_publicidade", "Vendas por publicidade", "uma campanha × anúncio patrocinado × anúncio vendido num período",
        "Vendas por publicidade (Mercado Ads › Relatórios)",
        "Para onde vai a receita atribuída: mesmo_anuncio = true é venda do próprio anúncio patrocinado; false é outro "
        "anúncio da loja. O período inteiro do relatório, sem repartição por dia. A soma bate com a receita do relatório "
        "de campanha do mesmo período. Períodos diferentes não se somam: filtre por periodo_fim.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("campanha", "text", "campaign_name", "Nome da campanha."),
            _c("anuncio_patrocinado", "text", "sponsored_id", "Código do anúncio patrocinado (MLB…)."),
            _c("anuncio_patrocinado_num", "listing", "sponsored_id", "Número do anúncio patrocinado sem o prefixo MLB: a chave para cruzar com vendas, Ads e desempenho."),
            _c("titulo_patrocinado", "text", "sponsored_title", "Título do anúncio patrocinado (rótulo)."),
            _c("status_patrocinado", "text", "sponsored_status", "Status do anúncio patrocinado na exportação."),
            _c("anuncio_vendido", "text", "sold_id", "Código do anúncio que vendeu (MLB…)."),
            _c("anuncio_vendido_num", "listing", "sold_id", "Número do anúncio vendido sem o prefixo MLB: a chave para cruzar com vendas, Ads e desempenho."),
            _c("titulo_vendido", "text", "sold_title", "Título do anúncio vendido (rótulo)."),
            _c("pedidos", "int", "orders", "Vendas por publicidade (diretas + indiretas) deste par."),
            _c("receita", "money", "revenue", "Receita de Ads deste par, como o Mercado Ads atribui (bruta; não é lucro)."),
            _c("mesmo_anuncio", "bool", "same_listing", "O anúncio vendido é o mesmo do patrocinado."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "anuncios_desempenho", "Desempenho por anúncio e período", "um anúncio (e variação) num período",
        "Desempenho das publicações (Métricas › Desempenho das publicações)",
        "Um retrato por período exportado; períodos diferentes ficam lado a lado e não se somam. Vendas brutas vêm "
        "arredondadas ao real pelo Mercado Livre.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("anuncio", "text", "listing_id", "Código do anúncio como o relatório de desempenho escreve (só os números)."),
            _c("anuncio_num", "listing", "listing_id", "Número do anúncio sem o prefixo MLB (só dígitos): a chave para cruzar vendas, Ads e desempenho, porque cada relatório escreve o código de um jeito. Vazio se o código não tiver o formato de anúncio."),
            _c("titulo", "text", "title", "Título (rótulo)."),
            _c("variacao", "text", "variation", "Variação do anúncio."),
            _c("sku", "text", "sku", "SKU."),
            _c("status", "text", "status", "Status do anúncio."),
            _c("ativo", "bool", "active", "Anúncio ativo."),
            _c("qualidade", "text", "quality", "Qualidade do anúncio."),
            _c("experiencia", "text", "experience", "Experiência de compra."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas (arredondadas ao real)."),
            _c("conversao_vendas_pct", "ratio", "conversion_sales_pct", "Visitas em vendas, em pontos percentuais."),
            _c("conversao_compradores_pct", "ratio", "conversion_buyers_pct", "Visitas em compradores, em pontos percentuais."),
            _c("participacao_pct", "ratio", "share_pct", "Participação nas vendas, em pontos percentuais."),
            _c("opinioes_total", "int", "reviews_total", "Total de opiniões."),
            _c("opinioes_boas", "int", "reviews_good", "Opiniões boas."),
            _c("opinioes_ruins", "int", "reviews_bad", "Opiniões ruins."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "conta_dia", "Visitas e vendas da conta por dia", "um dia",
        "Desempenho dos produtos, por dia (Métricas › Exportar)",
        "O dia da exportação vem incompleto (parcial = true).",
        (
            _c("data", "date", "period_date", "Dia."),
            _c("parcial", "bool", "partial", "Dia da exportação, ainda incompleto."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("visitas_total", "int", "visits_total", "Total de visitas."),
            _c("curtidas", "int", "likes", "Curtidas."),
            _c("visitantes_intencao", "int", "intent_visitors", "Visitantes com intenção de compra."),
            _c("unidades_intencao", "int", "intent_units", "Unidades com intenção de compra."),
            _c("qtd_intencao", "int", "intent_count", "Quantidade de intenções de compra."),
            _c("valor_intencao", "money", "intent_value", "Valor bruto das intenções de compra."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas do dia."),
        ),
        date_col="data", calendar=True,
    ),
    TableSpec(
        "conta_mes", "Visitas e vendas da conta por mês", "um mês",
        "Desempenho dos produtos, por mês (Métricas › Exportar)",
        "Sem unidades nem vendas brutas: o relatório mensal não as traz (ficam NULL).",
        (
            _c("mes", "date", "period_date", "Primeiro dia do mês."),
            _c("parcial", "bool", "partial", "Mês que contém o dia da exportação."),
            _c("visitas_unicas", "int", "visits_unique", "Visitas únicas."),
            _c("visitas_total", "int", "visits_total", "Total de visitas."),
            _c("curtidas", "int", "likes", "Curtidas."),
            _c("visitantes_intencao", "int", "intent_visitors", "Visitantes com intenção de compra."),
            _c("qtd_intencao", "int", "intent_count", "Quantidade de intenções de compra."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas (contagem do Mercado Livre)."),
            _c("compradores", "int", "buyers", "Compradores únicos."),
        ),
        date_col="mes",
    ),
    TableSpec(
        "negocio_mes", "Evolução do negócio por mês", "um mês",
        "Evolução do negócio (Métricas › Evolução do negócio)",
        "Compradores novos × recorrentes, recompra, visitas, vendas e conversão do mês. Valor por comprador = "
        "vendas_brutas ÷ compradores_unicos.",
        (
            _c("mes", "date", "period_date", "Primeiro dia do mês."),
            _c("parcial", "bool", "partial", "Mês incompleto no período do relatório."),
            _c("visitas", "int", "visits", "Visitas únicas."),
            _c("compradores_unicos", "int", "unique_buyers", "Compradores únicos no mês."),
            _c("compradores_novos", "int", "new_buyers", "Compradores sem compra nos 12 meses anteriores."),
            _c("compradores_recorrentes", "int", "existing_buyers", "Compradores que já tinham comprado e voltaram."),
            _c("recompra_pct", "ratio", "repurchase_pct", "Recorrentes ÷ únicos, recalculado (o arquivo arredonda a 2 casas)."),
            _c("vendas", "int", "sales_count", "Quantidade de vendas."),
            _c("unidades", "int", "units", "Unidades vendidas."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas."),
            _c("conversao_pct", "ratio", "conversion_pct", "Vendas ÷ visitas, em pontos percentuais."),
            _c("ticket_medio", "money", "avg_ticket", "Valor médio por venda."),
            _c("preco_medio_unidade", "money", "avg_unit_price", "Preço médio por unidade."),
            _c("cancelamentos_qtd", "int", "canceled_count", "Vendas canceladas."),
            _c("cancelamentos_valor", "money", "canceled_value", "Valor cancelado."),
            _c("devolucoes_qtd", "int", "returned_count", "Vendas devolvidas."),
            _c("devolucoes_valor", "money", "returned_value", "Valor devolvido."),
        ),
        date_col="mes",
    ),
    TableSpec(
        "negocio_faixa_preco", "Vendas por faixa de preço", "uma faixa de preço no período do relatório",
        "Evolução do negócio › Vendas por faixa de preço",
        "Compradores por faixa somam mais que os compradores únicos (o mesmo comprador compra em várias faixas): "
        "não use a soma como total.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("faixa", "text", "band", "Faixa de preço, como o Mercado Livre escreve."),
            _c("compradores", "int", "buyers", "Compradores únicos na faixa."),
            _c("compradores_pct", "ratio", "buyers_pct", "% de compradores, em pontos percentuais."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas da faixa."),
            _c("conversao_pct", "ratio", "conversion_pct", "Conversão da faixa, em pontos percentuais."),
        ),
        date_col="periodo_fim",
    ),
    TableSpec(
        "negocio_tipo_comprador", "Vendas por tipo de comprador", "um tipo de comprador no período do relatório",
        "Evolução do negócio › Vendas por tipo de comprador",
        "Novos × frequentes no período todo.",
        (
            _c("periodo_inicio", "date", "period_start", "Primeiro dia do período."),
            _c("periodo_fim", "date", "period_end", "Último dia do período."),
            _c("tipo", "text", "buyer_type", "Novos ou Frequentes."),
            _c("compradores", "int", "buyers", "Compradores."),
            _c("compradores_pct", "ratio", "buyers_pct", "% de compradores, em pontos percentuais."),
            _c("vendas_brutas", "money", "gross", "Vendas brutas."),
            _c("participacao_vendas_pct", "ratio", "sales_share_pct", "Participação nas vendas, em pontos percentuais."),
            _c("conversao_pct", "ratio", "conversion_pct", "Conversão do tipo, em pontos percentuais."),
        ),
        date_col="periodo_fim",
    ),
)

DIM_SPECS: tuple[TableSpec, ...] = (
    TableSpec(
        "dim_data", "Calendário (dimensão de data)", "um dia",
        "Montada a partir das datas das tabelas de fatos",
        "Um dia por linha, do primeiro ao último dia que algum relatório cobre (no máximo 3.660 dias, terminando no mais "
        "recente). Junte por data, semana ou mes. As colunas com_… e coberto_… dizem se há dado importado naquele dia; "
        "falso não prova dia sem venda: pode ser dia fora do período exportado.",
        (
            _c("data", "date", "data", "Dia (chave).", agg="chave"),
            _c("ano", "int", "ano", "Ano civil."),
            _c("trimestre", "int", "trimestre", "Trimestre (1 a 4)."),
            _c("mes_num", "int", "mes_num", "Mês (1 a 12)."),
            _c("nome_mes", "text", "nome_mes", "Nome do mês."),
            _c("mes", "date", "mes", "Primeiro dia do mês (igual à coluna mes dos fatos)."),
            _c("semana", "date", "semana", "Segunda-feira da semana (igual à coluna semana dos fatos)."),
            _c("ano_iso", "int", "ano_iso", "Ano da semana ISO (difere do ano civil na virada do ano)."),
            _c("semana_iso", "int", "semana_iso", "Número da semana ISO (1 a 53)."),
            _c("dia", "int", "dia", "Dia do mês."),
            _c("dia_semana", "int", "dia_semana", "Dia da semana ISO: 1 = segunda-feira … 7 = domingo."),
            _c("nome_dia", "text", "nome_dia", "Nome do dia da semana."),
            _c("fim_de_semana", "bool", "fim_de_semana", "Sábado ou domingo."),
            _c("com_venda_importada", "bool", "com_venda_importada", "Há item de venda importado nesta data."),
            _c("com_conta_dia", "bool", "com_conta_dia", "Há linha de visitas e vendas da conta (conta_dia) nesta data."),
            _c("coberto_ads_campanha", "bool", "coberto_ads_campanha",
               "O dia está dentro de uma semana publicada do relatório de campanha (resumo ou por espaço)."),
            _c("coberto_ads_anuncio", "bool", "coberto_ads_anuncio", "O dia está dentro de um período publicado de Ads por anúncio."),
            _c("coberto_desempenho", "bool", "coberto_desempenho",
               "O dia está dentro de um período publicado de desempenho das publicações."),
        ),
        date_col="data", role="dimensao",
    ),
    TableSpec(
        "dim_anuncio", "Anúncios (dimensão)", "um anúncio (anuncio_num)",
        "Montada a partir de vendas_itens, ads_anuncio_periodo e anuncios_desempenho",
        "Um anúncio por linha, com a chave comum anuncio_num. Título, SKU, tipo e campanha são o último valor visto (sem "
        "histórico): para a evolução use a coluna do próprio fato. em_vendas, em_ads e em_desempenho mostram em quais "
        "relatórios o anúncio aparece; ausência não prova que ele não vendeu ou não teve Ads (pode ser período fora da "
        "exportação). Linha de fato sem código de anúncio reconhecido não entra.",
        (
            _c("anuncio_num", "listing", "anuncio_num", "Número do anúncio (chave), o mesmo dos fatos."),
            _c("titulo", "text", "titulo", "Título mais recente entre os relatórios (rótulo; nunca chave de junção)."),
            _c("sku", "text", "sku", "SKU quando o anúncio tem um só nos relatórios; vazio se não tem ou se tem vários (veja skus)."),
            _c("skus", "int", "skus", "Quantos SKUs diferentes aparecem para o anúncio (variações)."),
            _c("tipo_anuncio", "text", "tipo_anuncio", "classic ou premium, na venda mais recente."),
            _c("campanha", "text", "campanha",
               "Campanha no período de Ads mais recente (rótulo do momento; o anúncio pode ter passado por outras).",
               agg="atributo"),
            _c("campanhas", "int", "campanhas", "Quantas campanhas diferentes o anúncio teve no relatório de Ads por anúncio."),
            _c("em_vendas", "bool", "em_vendas", "Aparece no relatório de vendas importado."),
            _c("em_ads", "bool", "em_ads", "Aparece no relatório de Ads por anúncio."),
            _c("em_desempenho", "bool", "em_desempenho", "Aparece no relatório de desempenho das publicações."),
            _c("fontes", "int", "fontes", "Em quantos dos três relatórios aparece (1 a 3)."),
            _c("primeira_venda", "date", "primeira_venda", "Data da primeira venda importada."),
            _c("ultima_venda", "date", "ultima_venda", "Data da última venda importada."),
            _c("ultimo_periodo_ads", "date", "ultimo_periodo_ads", "Fim do período de Ads mais recente em que aparece."),
            _c("ultimo_periodo_desempenho", "date", "ultimo_periodo_desempenho",
               "Fim do período de desempenho mais recente em que aparece."),
            _c("ativo", "bool", "ativo", "Ativo no período de desempenho mais recente (alguma variação ativa); vazio se não aparece lá."),
        ),
        role="dimensao",
    ),
    TableSpec(
        "dim_campanha", "Campanhas (dimensão)", "uma campanha (nome)",
        "Montada a partir de ads_campanha_semana, ads_campanha_espaco_semana e ads_anuncio_periodo",
        "Uma campanha por linha; a chave é o nome como as exportações escrevem (junte por campanha). Status, orçamento e "
        "ROAS objetivo vêm da linha mais recente (semana mais nova; no empate, o relatório semanal de campanha antes do "
        "relatório por espaço); campo vazio nessa linha fica vazio.",
        (
            _c("campanha", "text", "campanha", "Nome da campanha (chave)."),
            _c("status", "text", "status", "Status na exportação mais recente."),
            _c("orcamento_diario", "money", "orcamento_diario", "Orçamento diário na exportação mais recente (configuração: não some)."),
            _c("roas_objetivo", "ratio", "roas_objetivo", "ROAS objetivo na exportação mais recente."),
            _c("primeira_data", "date", "primeira_data", "Primeiro dia em que a campanha aparece em algum relatório de Ads."),
            _c("ultima_data", "date", "ultima_data", "Último dia em que a campanha aparece em algum relatório de Ads."),
            _c("semanas", "int", "semanas", "Semanas no relatório semanal de campanha."),
            _c("anuncios", "int", "anuncios", "Anúncios diferentes no relatório de Ads por anúncio."),
            _c("em_relatorio_semanal", "bool", "em_relatorio_semanal", "Aparece no relatório semanal de campanha."),
            _c("em_relatorio_espaco", "bool", "em_relatorio_espaco", "Aparece no relatório de campanha por espaço."),
            _c("em_relatorio_anuncio", "bool", "em_relatorio_anuncio", "Aparece no relatório de Ads por anúncio."),
        ),
        role="dimensao",
    ),
)

SPECS: tuple[TableSpec, ...] = FACT_SPECS + DIM_SPECS
SPEC_BY_NAME = {s.name: s for s in SPECS}
TABLE_NAMES = tuple(s.name for s in SPECS)

# Papel de cada coluna numa agregação (tipos de dado da Aula 03 + medidas aditivas e não aditivas de Kimball).
AGGREGATIONS = ("chave", "data", "atributo", "soma", "nao_somar")
KEY_COLUMNS = frozenset({"pedido", "anuncio", "anuncio_num", "campanha", "anuncio_patrocinado", "anuncio_vendido"})
NON_ADDITIVE = frozenset({
    "orcamento_diario",                                     # configuração, não fluxo
    "ticket_medio", "preco_medio_unidade",                  # médias
    "visitas_unicas", "visitas", "visitantes_intencao",     # contagens distintas: o mesmo visitante em vários dias
    "compradores", "compradores_unicos", "compradores_novos", "compradores_recorrentes",
})
PERIOD_ATTRIBUTES = frozenset({"dias"})


def aggregation(spec: TableSpec, col: Col) -> str:
    """Como a coluna entra numa agregação: ``chave``, ``data``, ``atributo``, ``soma`` ou ``nao_somar``.

    ``nao_somar`` cobre razão, média, configuração e contagem distinta: recalcule a partir das somas (razão das somas)
    em vez de somar ou tirar média da coluna. Número numa dimensão (ano, quantidade de SKUs…) descreve, não mede.
    """
    if col.agg:
        return col.agg
    if col.kind == "listing" or col.name in KEY_COLUMNS:
        return "chave"
    if col.kind == "date":
        return "data"
    if col.kind in ("text", "bool") or col.name in PERIOD_ATTRIBUTES:
        return "atributo"
    if col.kind == "ratio" or col.name in NON_ADDITIVE:
        return "nao_somar"
    if spec.role == "dimensao":
        return "atributo"
    return "soma"


def _pick(row: Mapping[str, Any], key: str) -> Any:
    for name in key.split("|"):
        value = row.get(name)
        if value not in (None, ""):
            return value
    return None


def _decimal(value: Any) -> Decimal | None:
    if value is None or value == "" or isinstance(value, bool):
        return None
    try:
        parsed = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    return parsed if parsed.is_finite() else None


# Código de anúncio como cada relatório escreve (MLB5892761182, MLBU3852485795 ou só 5892761182). Só o que tem esse
# formato vira número: texto qualquer fica sem chave em vez de casar por acaso (nada de "SKU-12" virar 12).
LISTING_ID = re.compile(r"^\s*(?:MLB[A-Z]?)?[-\s]*(\d{6,})\s*$", re.IGNORECASE)


def _convert(kind: str, value: Any) -> Any:
    if value is None or value == "":
        return None
    if kind == "text":
        return str(value)
    if kind == "listing":
        match = LISTING_ID.match(str(value))
        return match.group(1) if match else None
    if kind == "date":
        text = str(value)[:10]
        try:
            return date.fromisoformat(text).isoformat()
        except ValueError:
            return None
    if kind == "bool":
        if isinstance(value, bool):
            return value
        text = str(value).strip().lower()
        return True if text in ("true", "1", "sim", "yes") else False if text in ("false", "0", "nao", "não", "no") else None
    number = _decimal(value)
    if number is None:
        return None
    if kind == "money":
        return str(number)
    if kind == "int":
        return int(number)
    return float(number)


def converted_columns(spec: TableSpec, rows: Iterable[Mapping[str, Any]]) -> dict[str, list[Any]]:
    """Colunas com os nomes e tipos do Laboratório. A mesma conversão alimenta o fato e as dimensões que nascem dele."""
    rows = list(rows)
    return {col.name: [_convert(col.kind, _pick(row, col.key)) for row in rows] for col in spec.columns}


def _frame(data: Mapping[str, list[Any]]) -> pd.DataFrame:
    return pd.DataFrame({name: pd.Series(values, dtype="object") for name, values in data.items()})


def _create(connection: duckdb.DuckDBPyConnection, spec: TableSpec, data: Mapping[str, list[Any]]) -> None:
    casts = ", ".join(f'CAST("{c.name}" AS {KIND_SQL[c.kind]}) AS "{c.name}"' for c in spec.columns)
    extra = ""
    if spec.calendar and spec.date_col:
        extra = (f', CAST(date_trunc(\'week\', "{spec.date_col}") AS DATE) AS "semana", '
                 f'CAST(date_trunc(\'month\', "{spec.date_col}") AS DATE) AS "mes"')
    connection.register("_origem", _frame(data))
    try:
        connection.execute(f'CREATE TABLE "{spec.name}" AS SELECT *{extra} FROM (SELECT {casts} FROM _origem)')
    finally:
        connection.unregister("_origem")


def create_table(connection: duckdb.DuckDBPyConnection, spec: TableSpec, rows: list[dict[str, Any]]) -> None:
    _create(connection, spec, converted_columns(spec, rows))


def table_columns(spec: TableSpec) -> list[Col]:
    columns = list(spec.columns)
    if spec.calendar:
        columns += [
            Col("semana", "date", "", f"Segunda-feira da semana de {spec.date_col}."),
            Col("mes", "date", "", f"Primeiro dia do mês de {spec.date_col}."),
        ]
    return columns


def build_connection(tables: Mapping[str, list[dict[str, Any]]]) -> duckdb.DuckDBPyConnection:
    """Banco em memória só com as tabelas de análise, sem acesso a arquivo e com a configuração travada."""
    connection = duckdb.connect(":memory:")
    connection.execute("SET memory_limit='1GB'")
    connection.execute("SET temp_directory=''")  # sem transbordo em disco: estourar a memória vira erro, nunca arquivo na pasta do app
    connection.execute("SET threads=2")
    facts = {spec.name: converted_columns(spec, tables.get(spec.name, ())) for spec in FACT_SPECS}
    for spec in FACT_SPECS:
        _create(connection, spec, facts[spec.name])
    dimensions = lab_dimensions.build(facts)
    for spec in DIM_SPECS:
        create_table(connection, spec, dimensions.get(spec.name, []))
    for setting in ("enable_external_access=false", "autoinstall_known_extensions=false",
                    "autoload_known_extensions=false", "python_enable_replacements=false", "lock_configuration=true"):
        connection.execute(f"SET {setting}")
    return connection


def load_rows(store: LocalStore, workspace_id: str, profile_id: str) -> dict[str, list[dict[str, Any]]]:
    """Lê do banco publicado, no escopo de workspace e perfil, a versão mais recente de cada fato."""
    tables: dict[str, list[dict[str, Any]]] = {}
    tables["vendas_itens"] = store.list_order_lines(workspace_id, profile_id=profile_id, date_from=WIDE_FROM, date_to=WIDE_TO)
    tables["ads_campanha_semana"] = store.list_campaign_summary_weeks(workspace_id, profile_id)
    tables["ads_campanha_espaco_semana"] = store.list_campaign_weeks(workspace_id, profile_id, None, WIDE_TO)
    tables["ads_anuncio_periodo"] = store.list_ads_metrics(workspace_id=workspace_id, profile_id=profile_id, grain="ad")
    tables["ads_vendas_publicidade"] = store.list_ads_sales(workspace_id, profile_id)
    listing: list[dict[str, Any]] = []
    for period in store.list_listing_performance_periods(workspace_id, profile_id):
        listing += store.list_listing_performance(workspace_id, profile_id, period["period_start"], period["period_end"])
    tables["anuncios_desempenho"] = listing
    tables["conta_dia"] = store.list_traffic(workspace_id, profile_id, "day", WIDE_FROM, WIDE_TO)
    tables["conta_mes"] = store.list_traffic(workspace_id, profile_id, "month", WIDE_FROM, WIDE_TO)
    tables["negocio_mes"] = store.list_business(workspace_id, profile_id, "month")
    tables["negocio_faixa_preco"] = store.list_business(workspace_id, profile_id, "price_band")
    tables["negocio_tipo_comprador"] = store.list_business(workspace_id, profile_id, "buyer_type")
    return tables
