"""Consultas prontas do Laboratório: cada uma responde uma pergunta e serve de ponto de partida para editar.

Todas rodam nas tabelas de análise (``lab_tables``) e são testadas contra o banco vazio e contra dados de exemplo.
Regras que valem para todas: razão = razão das somas (nunca média de percentuais); fatos de grãos diferentes são
agregados antes de juntar; valor ausente fica fora da conta em vez de virar zero.
"""

from __future__ import annotations

from typing import Any

TEMPLATES: tuple[dict[str, Any], ...] = (
    {
        "id": "vendas_semana", "group": "Vendas", "grain": "semana",
        "title": "Faturamento por semana",
        "question": "Como o faturamento bruto, os pedidos e o ticket evoluem semana a semana?",
        "note": "Todos os status, como o faturamento bruto das telas. Para o líquido, filtre status = 'entregue'.",
        "sql": """SELECT semana,
       count(DISTINCT pedido)                                   AS pedidos,
       sum(quantidade)                                          AS unidades,
       sum(valor_linha)                                         AS faturamento_bruto,
       round(sum(valor_linha) / nullif(count(DISTINCT pedido), 0), 2) AS ticket
FROM vendas_itens
GROUP BY semana
ORDER BY semana""",
    },
    {
        "id": "vendas_mes", "group": "Vendas", "grain": "mês",
        "title": "Faturamento por mês",
        "question": "Qual o faturamento, a tarifa e o frete como parte da venda, mês a mês?",
        "note": "Mês incompleto (o atual) aparece com menos dias: compare por dia, não pelo total.",
        "sql": """SELECT mes,
       count(DISTINCT data)                                 AS dias_com_venda,
       count(DISTINCT pedido)                               AS pedidos,
       sum(valor_linha)                                     AS faturamento_bruto,
       round(100 * sum(tarifa_venda) / nullif(sum(valor_linha), 0), 2) AS tarifa_pct,
       round(100 * sum(frete) / nullif(sum(valor_linha), 0), 2)        AS frete_pct
FROM vendas_itens
GROUP BY mes
ORDER BY mes""",
    },
    {
        "id": "vendas_dia_da_semana", "group": "Vendas", "grain": "dia",
        "title": "Faturamento médio por dia da semana",
        "question": "Em quais dias da semana a loja vende mais?",
        "note": "Média por dia com venda; dias sem nenhuma venda não entram. Veja se há dias faltando antes de concluir.",
        "sql": """SELECT dayname(data)                      AS dia_da_semana,
       isodow(data)                       AS ordem,
       count(DISTINCT data)               AS dias,
       round(sum(valor_linha) / count(DISTINCT data), 2) AS faturamento_medio_por_dia
FROM vendas_itens
GROUP BY 1, 2
ORDER BY ordem""",
    },
    {
        "id": "vendas_status", "group": "Vendas", "grain": "período",
        "title": "Pedidos por status",
        "question": "Quanto do faturamento bruto foi cancelado, devolvido ou ainda não entregue?",
        "note": "Cancelado e devolvido não são receita líquida.",
        "sql": """SELECT status,
       count(DISTINCT pedido)  AS pedidos,
       sum(valor_linha)        AS faturamento_bruto,
       round(100 * sum(valor_linha) / sum(sum(valor_linha)) OVER (), 2) AS pct_do_bruto
FROM vendas_itens
GROUP BY status
ORDER BY faturamento_bruto DESC""",
    },
    {
        "id": "vendas_top_skus", "group": "Vendas", "grain": "período",
        "title": "20 produtos que mais faturam",
        "question": "Quais SKUs concentram o faturamento e quanto vai em tarifa e frete?",
        "note": "SKU pode faltar ou se repetir; o código do anúncio é a chave segura.",
        "sql": """SELECT anuncio, any_value(produto) AS produto, sum(quantidade) AS unidades,
       sum(valor_linha) AS faturamento_bruto,
       round(100 * sum(valor_linha) / sum(sum(valor_linha)) OVER (), 2) AS pct_do_total,
       round(100 * sum(tarifa_venda) / nullif(sum(valor_linha), 0), 2) AS tarifa_pct,
       round(100 * sum(frete) / nullif(sum(valor_linha), 0), 2)        AS frete_pct
FROM vendas_itens
GROUP BY anuncio
ORDER BY faturamento_bruto DESC
LIMIT 20""",
    },
    {
        "id": "ads_semana", "group": "Ads", "grain": "semana",
        "title": "Ads por semana: gasto, receita atribuída, ROAS e ACOS",
        "question": "O retorno dos anúncios está melhorando ou piorando semana a semana?",
        "note": "Só semanas completas. ROAS e ACOS saem da razão das somas das campanhas.",
        "sql": """SELECT semana_inicio,
       sum(gasto)   AS gasto,
       sum(receita) AS receita_atribuida,
       round(sum(receita) / nullif(sum(gasto), 0), 2)       AS roas,
       round(100 * sum(gasto) / nullif(sum(receita), 0), 2) AS acos_pct,
       round(100 * sum(cliques) / nullif(sum(impressoes), 0), 3) AS ctr_pct,
       round(sum(gasto) / nullif(sum(cliques), 0), 2)       AS cpc
FROM ads_campanha_semana
WHERE NOT coalesce(parcial, false)
GROUP BY semana_inicio
ORDER BY semana_inicio""",
    },
    {
        "id": "ads_campanhas_roas", "group": "Ads", "grain": "período",
        "title": "Campanhas contra o ROAS objetivo",
        "question": "Quais campanhas ficam abaixo do ROAS que você definiu como objetivo?",
        "note": "ROAS objetivo é o configurado na exportação mais recente de cada semana; aqui, o menor e o maior do período.",
        "sql": """SELECT campanha,
       sum(gasto)   AS gasto,
       sum(receita) AS receita_atribuida,
       round(sum(receita) / nullif(sum(gasto), 0), 2) AS roas,
       min(roas_objetivo) AS roas_objetivo_min,
       max(roas_objetivo) AS roas_objetivo_max,
       round(100 * (sum(receita) / nullif(sum(gasto), 0)) / nullif(max(roas_objetivo), 0), 0) AS pct_do_objetivo
FROM ads_campanha_semana
WHERE NOT coalesce(parcial, false)
GROUP BY campanha
HAVING sum(gasto) > 0
ORDER BY gasto DESC""",
    },
    {
        "id": "ads_gargalo", "group": "Ads", "grain": "período",
        "title": "Onde o gasto perde impressão: orçamento ou classificação",
        "question": "O gargalo é verba ou posição do anúncio?",
        "note": "Linhas sem participação de impressão ficam de fora. Limites 15 (orçamento) e 50 (classificação) são os do diagnóstico.",
        "sql": """SELECT CASE WHEN perc_perdidas_orcamento >= 15 THEN 'limitada por orçamento'
            WHEN perc_perdidas_classificacao >= 50 THEN 'limitada por classificação'
            ELSE 'sem gargalo claro' END AS gargalo,
       count(*)    AS linhas_campanha_semana,
       sum(gasto)  AS gasto,
       round(100 * sum(gasto) / sum(sum(gasto)) OVER (), 1) AS pct_do_gasto
FROM ads_campanha_semana
WHERE perc_perdidas_orcamento IS NOT NULL AND perc_perdidas_classificacao IS NOT NULL
GROUP BY 1
ORDER BY gasto DESC""",
    },
    {
        "id": "anuncios_visita_sem_venda", "group": "Anúncios", "grain": "período",
        "title": "Anúncios com visita e sem venda",
        "question": "Quais anúncios recebem tráfego e não vendem?",
        "note": "Usa o período mais recente do relatório de desempenho. Visita sem venda sugere olhar preço, foto e título; não prova a causa.",
        "sql": """SELECT anuncio, titulo, status, visitas_unicas, vendas, qualidade, experiencia
FROM anuncios_desempenho
WHERE periodo_fim = (SELECT max(periodo_fim) FROM anuncios_desempenho)
  AND visitas_unicas >= 30 AND coalesce(vendas, 0) = 0
ORDER BY visitas_unicas DESC
LIMIT 100""",
    },
    {
        "id": "anuncios_conversao", "group": "Anúncios", "grain": "período",
        "title": "Conversão por qualidade do anúncio",
        "question": "Anúncios de qualidade diferente convertem diferente?",
        "note": "Conversão = vendas ÷ visitas das somas. Relação, não causa: anúncios de melhor qualidade também podem ser os de melhor preço.",
        "sql": """SELECT qualidade,
       count(*)              AS anuncios,
       sum(visitas_unicas)   AS visitas,
       sum(vendas)           AS vendas,
       round(100 * sum(vendas) / nullif(sum(visitas_unicas), 0), 2) AS conversao_pct
FROM anuncios_desempenho
WHERE periodo_fim = (SELECT max(periodo_fim) FROM anuncios_desempenho)
GROUP BY qualidade
ORDER BY visitas DESC""",
    },
    {
        "id": "ads_x_vendas_anuncio", "group": "Ads", "grain": "período",
        "title": "Gasto de Ads e vendas por anúncio, no mesmo período",
        "question": "Os anúncios em que mais se gasta são os que mais vendem?",
        "note": "Cada lado é somado por anúncio antes de juntar (sem fan-out). Receita atribuída é bruta e não prova de causa.",
        "sql": """WITH p AS (SELECT min(periodo_inicio) AS ini, max(periodo_fim) AS fim FROM ads_anuncio_periodo),
a AS (SELECT anuncio_num, any_value(anuncio) AS anuncio, sum(gasto) AS gasto, sum(receita) AS receita_atribuida
      FROM ads_anuncio_periodo WHERE anuncio_num IS NOT NULL GROUP BY anuncio_num),
v AS (SELECT anuncio_num, sum(valor_linha) AS faturamento_bruto, sum(quantidade) AS unidades
      FROM vendas_itens, p WHERE data BETWEEN p.ini AND p.fim GROUP BY anuncio_num)
SELECT a.anuncio, a.gasto, a.receita_atribuida, v.faturamento_bruto, v.unidades,
       round(100 * a.gasto / nullif(v.faturamento_bruto, 0), 2) AS gasto_sobre_faturamento_pct
FROM a LEFT JOIN v USING (anuncio_num)
WHERE a.gasto > 0
ORDER BY a.gasto DESC
LIMIT 50""",
    },
    {
        "id": "ads_gasto_sem_venda", "group": "Ads", "grain": "período",
        "title": "Anúncios com gasto de Ads e nenhuma venda no período",
        "question": "Onde o dinheiro de Ads saiu sem vender nada?",
        "note": "Cruza pelo número do anúncio (anuncio_num). Venda de qualquer status conta como venda; sem venda nenhuma no período, o gasto é perda de mídia.",
        "sql": """WITH p AS (SELECT min(periodo_inicio) AS ini, max(periodo_fim) AS fim FROM ads_anuncio_periodo),
a AS (SELECT anuncio_num, any_value(anuncio) AS anuncio, any_value(titulo) AS titulo, sum(gasto) AS gasto,
             sum(cliques) AS cliques, sum(impressoes) AS impressoes
      FROM ads_anuncio_periodo WHERE anuncio_num IS NOT NULL GROUP BY anuncio_num),
v AS (SELECT DISTINCT anuncio_num FROM vendas_itens, p WHERE data BETWEEN p.ini AND p.fim AND anuncio_num IS NOT NULL)
SELECT a.anuncio, a.titulo, a.gasto, a.cliques, a.impressoes
FROM a ANTI JOIN v USING (anuncio_num)
WHERE a.gasto > 0
ORDER BY a.gasto DESC
LIMIT 50""",
    },
    {
        "id": "ads_receita_propria_vs_outros", "group": "Ads", "grain": "campanha",
        "title": "De onde vem a receita de Ads: do próprio anúncio ou de outros da loja",
        "question": "Quanto da receita atribuída de cada campanha vem do anúncio patrocinado e quanto de outros produtos da loja?",
        "note": "Soma o período inteiro do relatório; com mais de um período importado, filtre por periodo_fim. A soma "
                "bate com a receita do relatório de campanha. Receita atribuída é bruta, não é lucro.",
        "sql": """SELECT campanha,
       sum(receita)                                                AS receita_atribuida,
       sum(receita) FILTER (WHERE mesmo_anuncio)                   AS receita_do_proprio_anuncio,
       sum(receita) FILTER (WHERE NOT mesmo_anuncio)               AS receita_de_outros_anuncios,
       round(100 * sum(receita) FILTER (WHERE NOT mesmo_anuncio) / nullif(sum(receita), 0), 1) AS pct_de_outros_anuncios
FROM ads_vendas_publicidade
GROUP BY campanha
ORDER BY receita_atribuida DESC""",
    },
    {
        "id": "ads_anuncios_que_vendem_outros", "group": "Ads", "grain": "anúncio",
        "title": "Anúncios patrocinados que mais vendem outros produtos da loja",
        "question": "Quais anúncios patrocinados trazem comprador para outro anúncio da loja?",
        "note": "Venda de outro anúncio depois do clique no patrocinado: pausar o patrocinado também corta essa receita. "
                "Confira o período antes de decidir.",
        "sql": """SELECT anuncio_patrocinado, any_value(titulo_patrocinado) AS titulo,
       count(DISTINCT anuncio_vendido_num) FILTER (WHERE NOT mesmo_anuncio) AS outros_anuncios_vendidos,
       sum(receita) FILTER (WHERE NOT mesmo_anuncio)                        AS receita_de_outros,
       sum(receita)                                                         AS receita_total
FROM ads_vendas_publicidade
GROUP BY anuncio_patrocinado
HAVING sum(receita) FILTER (WHERE NOT mesmo_anuncio) > 0
ORDER BY receita_de_outros DESC
LIMIT 20""",
    },
    {
        "id": "conta_semana", "group": "Negócio", "grain": "semana",
        "title": "Visitas, vendas e conversão da conta por semana",
        "question": "O tráfego e a conversão da conta estão estáveis?",
        "note": "Só dias completos. Conversão = vendas ÷ visitas das somas da semana.",
        "sql": """SELECT semana,
       count(*)                AS dias,
       sum(visitas_unicas)     AS visitas,
       sum(vendas)             AS vendas,
       round(100 * sum(vendas) / nullif(sum(visitas_unicas), 0), 2) AS conversao_pct
FROM conta_dia
WHERE NOT coalesce(parcial, false)
GROUP BY semana
HAVING count(*) = 7
ORDER BY semana""",
    },
    {
        "id": "negocio_funil_mes", "group": "Negócio", "grain": "mês",
        "title": "Funil mensal: visitas, compradores, vendas e conversão",
        "question": "O volume caiu porque entra menos gente ou porque converte menos?",
        "note": "Evolução do negócio. Valor por comprador = vendas brutas ÷ compradores únicos.",
        "sql": """SELECT mes, visitas, compradores_unicos, vendas, conversao_pct,
       round(vendas_brutas / nullif(compradores_unicos, 0), 2) AS valor_por_comprador,
       vendas_brutas
FROM negocio_mes
WHERE NOT coalesce(parcial, false)
ORDER BY mes""",
    },
    {
        "id": "negocio_recompra", "group": "Negócio", "grain": "mês",
        "title": "Compradores novos × recorrentes e recompra",
        "question": "Os clientes voltam a comprar?",
        "note": "Recorrente = já comprou nos 12 meses anteriores. Recompra recalculada de recorrentes ÷ únicos.",
        "sql": """SELECT mes, compradores_unicos, compradores_novos, compradores_recorrentes,
       round(recompra_pct, 2) AS recompra_pct
FROM negocio_mes
WHERE NOT coalesce(parcial, false)
ORDER BY mes""",
    },
    {
        "id": "negocio_faixa_preco", "group": "Negócio", "grain": "período",
        "title": "Vendas e conversão por faixa de preço",
        "question": "Em quais faixas de preço a loja converte e fatura mais?",
        "note": "Compradores por faixa não somam o total (o mesmo comprador compra em várias faixas).",
        "sql": """SELECT periodo_inicio, periodo_fim, faixa, compradores, compradores_pct, vendas_brutas, conversao_pct,
       round(100 * vendas_brutas / sum(vendas_brutas) OVER (PARTITION BY periodo_inicio, periodo_fim), 2) AS pct_das_vendas
FROM negocio_faixa_preco
ORDER BY periodo_fim, vendas_brutas DESC""",
    },
    {
        "id": "modelo_anuncios_por_fonte", "group": "Modelo de dados", "grain": "anúncio",
        "title": "Em quais relatórios cada anúncio aparece",
        "question": "Quantos anúncios aparecem em vendas, em Ads e no desempenho, e quantos só em um deles?",
        "note": "É o merge inner/left/right pela chave anuncio_num. Aparecer só em Ads ou só em vendas não é erro: mostra "
                "onde o cruzamento não tem par. Confira o período de cada relatório antes de concluir.",
        "sql": """SELECT em_vendas, em_ads, em_desempenho,
       count(*)                                              AS anuncios,
       round(100.0 * count(*) / sum(count(*)) OVER (), 2)    AS pct_dos_anuncios
FROM dim_anuncio
GROUP BY ALL
ORDER BY anuncios DESC, em_vendas DESC, em_ads DESC, em_desempenho DESC""",
    },
    {
        "id": "modelo_linhas_sem_anuncio", "group": "Modelo de dados", "grain": "tabela",
        "title": "Linhas sem código de anúncio reconhecido",
        "question": "Quantas linhas de cada relatório ficam fora do cruzamento por anúncio?",
        "note": "Sem código no formato de anúncio, a linha não entra em dim_anuncio nem cruza com os outros relatórios. "
                "Os valores dela continuam no próprio fato.",
        "sql": """WITH t AS (
  SELECT 'vendas_itens' AS tabela, count(*) AS linhas, count(*) FILTER (WHERE anuncio_num IS NULL) AS sem_anuncio
  FROM vendas_itens
  UNION ALL
  SELECT 'ads_anuncio_periodo', count(*), count(*) FILTER (WHERE anuncio_num IS NULL) FROM ads_anuncio_periodo
  UNION ALL
  SELECT 'anuncios_desempenho', count(*), count(*) FILTER (WHERE anuncio_num IS NULL) FROM anuncios_desempenho
)
SELECT tabela, linhas, sem_anuncio, round(100.0 * sem_anuncio / linhas, 2) AS pct_sem_anuncio
FROM t
WHERE linhas > 0
ORDER BY tabela""",
    },
    {
        "id": "modelo_calendario_cobertura", "group": "Modelo de dados", "grain": "mês",
        "title": "Dias com dado por fonte, mês a mês",
        "question": "Em quais dias de cada mês há vendas, visitas e Ads publicados?",
        "note": "O calendário começa no primeiro dia com dado: o primeiro e o último mês podem ter menos dias. Compare "
                "fontes só na janela em que as duas cobrem os mesmos dias.",
        "sql": """SELECT mes,
       count(*)                                         AS dias_no_calendario,
       count(*) FILTER (WHERE com_venda_importada)      AS dias_com_venda,
       count(*) FILTER (WHERE com_conta_dia)            AS dias_com_visitas,
       count(*) FILTER (WHERE coberto_ads_campanha)     AS dias_com_ads_campanha,
       count(*) FILTER (WHERE coberto_ads_anuncio)      AS dias_com_ads_anuncio,
       count(*) FILTER (WHERE coberto_desempenho)       AS dias_com_desempenho
FROM dim_data
GROUP BY mes
ORDER BY mes""",
    },
    {
        "id": "modelo_chaves_unicas", "group": "Modelo de dados", "grain": "tabela",
        "title": "Conferência: uma linha por chave em cada dimensão",
        "question": "Cada dimensão tem exatamente uma linha por chave?",
        "note": "Conferência do modelo estrela: linhas = chaves. Se não bater, juntar o fato com a dimensão multiplicaria "
                "linhas e inflaria somas.",
        "sql": """WITH t AS (
  SELECT 'dim_data' AS tabela, count(*) AS linhas, count(DISTINCT data) AS chaves FROM dim_data
  UNION ALL
  SELECT 'dim_anuncio', count(*), count(DISTINCT anuncio_num) FROM dim_anuncio
  UNION ALL
  SELECT 'dim_campanha', count(*), count(DISTINCT campanha) FROM dim_campanha
)
SELECT tabela, linhas, chaves, linhas = chaves AS uma_linha_por_chave
FROM t
WHERE linhas > 0
ORDER BY tabela""",
    },
)
BY_ID = {t["id"]: t for t in TEMPLATES}
