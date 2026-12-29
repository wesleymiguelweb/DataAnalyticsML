// Gerado por scripts/build_glossary.py a partir de metrics/glossary.yml. Não edite à mão:
// mude o YAML e rode `python -m scripts.build_glossary`.

export type GlossaryTerm = {
  nome: string
  descricao: string
  unidade?: 'money' | 'count' | 'percent' | 'multiple'
  metric_id?: string
  kind?: string
  onde_exportar?: string
}

export const GLOSSARY_VERSION = "1.0.0"

export const FONTES = {
  "vendas": {
    "nome": "Planilha de vendas",
    "descricao": "Uma linha por venda (ou produto de um pacote), com status, tarifa, frete e total. É a fonte do faturamento exato.",
    "kind": "ml_sales",
    "onde_exportar": "Vendas › Exportar"
  },
  "ads_anuncio": {
    "nome": "Ads por anúncio",
    "descricao": "Gasto e receita de Ads de cada anúncio, somados no período inteiro do arquivo (não vem dia a dia).",
    "kind": "ml_ads",
    "onde_exportar": "Mercado Ads › Relatórios › Anúncios patrocinados"
  },
  "ads_semana": {
    "nome": "Ads por semana",
    "descricao": "Gasto, cliques e receita de cada campanha por semana (segunda a domingo) e por espaço onde o anúncio apareceu.",
    "kind": "ml_campaigns",
    "onde_exportar": "Mercado Ads › Relatórios › Campanhas, por espaço"
  },
  "ads_campanha": {
    "nome": "Ads por campanha",
    "descricao": "Uma linha por campanha no período, com a participação nas impressões: quanto se perdeu por orçamento e quanto por classificação.",
    "kind": "ml_campaign_summary",
    "onde_exportar": "Mercado Ads › Campanhas › Exportar"
  },
  "vendas_publicidade": {
    "nome": "Vendas por publicidade",
    "descricao": "Para cada campanha, o anúncio patrocinado e o anúncio que vendeu: mostra se a receita de Ads veio do próprio anúncio ou de outro produto da loja. Vale para o período inteiro do arquivo.",
    "kind": "ml_ads_sales",
    "onde_exportar": "Mercado Ads › Relatórios › Vendas por publicidade"
  },
  "desempenho_produtos": {
    "nome": "Desempenho dos produtos",
    "descricao": "Visitas, vendas e vendas brutas da conta inteira, por dia ou por mês.",
    "kind": "ml_traffic",
    "onde_exportar": "Métricas › Desempenho dos produtos › Exportar"
  },
  "desempenho_publicacoes": {
    "nome": "Desempenho das publicações",
    "descricao": "Visitas e vendas de cada anúncio num período. A soma das visitas dos anúncios passa das visitas da conta (a mesma pessoa em dois anúncios conta duas vezes).",
    "kind": "ml_listing_performance",
    "onde_exportar": "Métricas › Desempenho das publicações"
  },
  "vendas_problemas": {
    "nome": "Vendas com problemas",
    "descricao": "Cancelamentos e reclamações por venda, com o motivo e se afetou a reputação.",
    "kind": "ml_sale_problems",
    "onde_exportar": "Métricas › Reputação › Exportar vendas com problemas"
  },
  "top_vendas": {
    "nome": "Top vendas e estoque por SKU",
    "descricao": "Ranking de SKUs por faturamento bruto, unidades vendidas e estoque atual, capturado na data informada.",
    "kind": "ml_top_sales",
    "onde_exportar": "Relatórios externos / Planilha Top Vendas"
  },
  "promocoes_sugeridas": {
    "nome": "Recomendações de promoções",
    "descricao": "Lista de anúncios (ID e valor sugerido ao vendedor) elegíveis para campanhas promocionais, cruzada com CMV e estoque.",
    "kind": "ml_promo_recommendations",
    "onde_exportar": "Central de Promoções / Modelo de rentabilidade"
  },
  "evolucao_negocio": {
    "nome": "Evolução do negócio",
    "descricao": "Compradores novos e recorrentes, visitas e vendas por mês, com faixas de preço e tipos de comprador.",
    "kind": "ml_business_evolution",
    "onde_exportar": "Métricas › Evolução do negócio"
  },
  "precos": {
    "nome": "Planilha de preços",
    "descricao": "Preço, promoção, atacado e preço em outros canais de cada anúncio, no dia em que a planilha foi baixada. Só leitura: o app não muda preço.",
    "kind": "ml_listing_prices",
    "onde_exportar": "Anúncios › Modificar em massa › Preços"
  }
} as const satisfies Record<string, GlossaryTerm>

export const DIMENSOES = {
  "dia": {
    "nome": "Dia",
    "descricao": "Data da venda ou da visita, no fuso de Brasília."
  },
  "semana": {
    "nome": "Semana",
    "descricao": "Segunda a domingo. Ads só é comparado em semanas fechadas."
  },
  "mes": {
    "nome": "Mês",
    "descricao": "Mês do calendário. O mês corrente fica marcado como incompleto."
  },
  "periodo": {
    "nome": "Período",
    "descricao": "Do primeiro ao último dia que o arquivo cobre. Arquivos de períodos diferentes ficam lado a lado e nunca são somados."
  },
  "anuncio": {
    "nome": "Anúncio",
    "descricao": "Publicação no Mercado Livre, identificada pelo código MLB. Nunca é ligada a outra só pelo título."
  },
  "variacao": {
    "nome": "Variação",
    "descricao": "Cor, tamanho ou modelo dentro do mesmo anúncio."
  },
  "sku": {
    "nome": "SKU",
    "descricao": "Código do produto no seu estoque. Pode faltar ou se repetir entre anúncios: é chave secundária."
  },
  "campanha": {
    "nome": "Campanha",
    "descricao": "Campanha do Mercado Ads, com seu orçamento e objetivo de retorno."
  },
  "espaco": {
    "nome": "Espaço",
    "descricao": "Onde o anúncio de Ads apareceu (busca, página de produto e outros)."
  },
  "status_venda": {
    "nome": "Status da venda",
    "descricao": "Como o Mercado Livre mostra a venda: entregue, cancelada, devolvida e outros. Cancelada e devolvida não são receita líquida."
  },
  "tipo_anuncio": {
    "nome": "Tipo de anúncio",
    "descricao": "Clássico ou Premium: muda a tarifa de venda."
  },
  "entrega": {
    "nome": "Entrega",
    "descricao": "Forma de envio da venda (Full, Flex, Coleta e outras)."
  },
  "faixa_preco": {
    "nome": "Faixa de preço",
    "descricao": "Faixa de preço usada pelo Mercado Livre no relatório Evolução do negócio."
  },
  "tipo_comprador": {
    "nome": "Tipo de comprador",
    "descricao": "Novo (primeira compra na sua loja) ou recorrente."
  },
  "fonte": {
    "nome": "Fonte",
    "descricao": "Arquivo de onde o número saiu, com a data em que foi publicado."
  }
} as const satisfies Record<string, GlossaryTerm>

export const MEDIDAS = {
  "visitas": {
    "nome": "Visitas",
    "descricao": "Visitas únicas do Mercado Livre: a mesma pessoa conta uma vez por dia em cada anúncio.",
    "unidade": "count"
  },
  "vendas_ml": {
    "nome": "Quantidade de vendas",
    "descricao": "Contagem do Mercado Livre: cada produto de um pacote conta como uma venda, por isso passa do número de pedidos.",
    "unidade": "count"
  },
  "pedidos": {
    "nome": "Pedidos",
    "descricao": "Pedidos distintos da planilha de vendas. Um pedido com vários produtos conta uma vez.",
    "unidade": "count",
    "metric_id": "order_count"
  },
  "unidades": {
    "nome": "Unidades",
    "descricao": "Unidades vendidas.",
    "unidade": "count",
    "metric_id": "units_sold"
  },
  "vendas_brutas": {
    "nome": "Vendas brutas",
    "descricao": "Vendas brutas da conta segundo o Mercado Livre: preço × unidades, antes de tarifas, frete, impostos e cancelamentos.",
    "unidade": "money",
    "metric_id": "account_gross_sales_ml"
  },
  "faturamento_bruto": {
    "nome": "Vendas brutas da planilha",
    "descricao": "Soma das linhas da planilha de vendas, antes de tarifas, frete e cancelamentos. É o mesmo conceito das vendas brutas, calculado venda a venda; quando a planilha cobre o período inteiro, os dois valores devem bater.",
    "unidade": "money",
    "metric_id": "gross_item_sales"
  },
  "vendas_brutas_anuncios": {
    "nome": "Vendas brutas dos anúncios",
    "descricao": "Soma das vendas brutas de cada anúncio do relatório Desempenho das publicações. O Mercado Livre arredonda cada anúncio para reais inteiros e anúncio fora do relatório não entra; por isso pode diferir das vendas brutas.",
    "unidade": "money"
  },
  "conversao": {
    "nome": "Conversão",
    "descricao": "Quantidade de vendas ÷ visitas, sobre as somas do período (nunca média de taxas diárias).",
    "unidade": "percent",
    "metric_id": "account_conversion_ml"
  },
  "ticket_venda": {
    "nome": "Ticket por venda",
    "descricao": "Vendas brutas ÷ quantidade de vendas do período, pela contagem do Mercado Livre (cada produto de um pacote é uma venda).",
    "unidade": "money"
  },
  "ticket_pedido": {
    "nome": "Ticket por pedido",
    "descricao": "Vendas brutas da planilha ÷ pedidos. Um pedido com vários produtos conta uma vez, por isso costuma ficar acima do ticket por venda.",
    "unidade": "money"
  },
  "gasto_ads": {
    "nome": "Gasto em Ads",
    "descricao": "Quanto o Mercado Ads cobrou no período; no Mercado Ads a coluna se chama Investimento. Orçamento reservado não é gasto.",
    "unidade": "money",
    "metric_id": "ads_spend"
  },
  "receita_ads": {
    "nome": "Receita de Ads",
    "descricao": "Vendas que o Mercado Ads atribui a um clique no anúncio, na janela de atribuição dele. É atribuição, não prova de que a venda veio do anúncio.",
    "unidade": "money",
    "metric_id": "attributed_ads_revenue"
  },
  "receita_direta_ads": {
    "nome": "Receita direta de Ads",
    "descricao": "A parte da receita de Ads que o relatório do Mercado Ads marca como direta. Direta mais indireta fecham o total atribuído; o relatório não publica o critério que separa as duas.",
    "unidade": "money"
  },
  "receita_indireta_ads": {
    "nome": "Receita indireta de Ads",
    "descricao": "A parte da receita de Ads que o relatório do Mercado Ads marca como indireta. Continua sendo atribuição da plataforma, não venda comprovada do anúncio clicado.",
    "unidade": "money"
  },
  "acos": {
    "nome": "ACOS",
    "descricao": "Gasto em Ads ÷ receita de Ads. Quanto menor, menos o anúncio custa para cada real vendido por ele.",
    "unidade": "percent",
    "metric_id": "acos"
  },
  "roas": {
    "nome": "ROAS",
    "descricao": "Receita de Ads ÷ gasto em Ads: quantos reais de venda atribuída para cada real gasto.",
    "unidade": "multiple",
    "metric_id": "roas"
  },
  "cpc": {
    "nome": "CPC",
    "descricao": "Gasto em Ads ÷ cliques: custo médio de cada clique.",
    "unidade": "money",
    "metric_id": "cpc"
  },
  "ctr": {
    "nome": "CTR",
    "descricao": "Cliques ÷ impressões: de cada 100 vezes que o anúncio apareceu, quantas viraram clique.",
    "unidade": "percent",
    "metric_id": "ctr"
  },
  "impressoes": {
    "nome": "Impressões",
    "descricao": "Vezes que o anúncio de Ads apareceu.",
    "unidade": "count"
  },
  "cliques": {
    "nome": "Cliques",
    "descricao": "Cliques no anúncio de Ads.",
    "unidade": "count"
  },
  "conversao_clique": {
    "nome": "Conversão do clique",
    "descricao": "Pedidos atribuídos ao Ads ÷ cliques nos anúncios. Diferente da conversão da conta, que divide as vendas pelas visitas.",
    "unidade": "percent"
  },
  "ticket_ads": {
    "nome": "Ticket de Ads",
    "descricao": "Receita de Ads ÷ pedidos atribuídos ao Ads. Só existe quando o relatório traz os pedidos.",
    "unidade": "money"
  },
  "tacos": {
    "nome": "TACOS",
    "descricao": "Gasto em Ads ÷ receita líquida do perfil no mesmo período e moeda. Depende da planilha de vendas cobrindo o período inteiro.",
    "unidade": "percent",
    "metric_id": "tacos"
  },
  "tacos_bruto": {
    "nome": "TACOS bruto",
    "descricao": "Gasto em Ads ÷ vendas brutas da conta no mesmo período. Usa vendas brutas porque é o que o relatório da conta traz; o TACOS do perfil usa receita líquida.",
    "unidade": "percent",
    "metric_id": "tacos_gross_account"
  },
  "peso_ads": {
    "nome": "Peso dos Ads nas vendas",
    "descricao": "Receita de Ads ÷ vendas brutas da conta: quanto das vendas o Mercado Ads atribui a anúncios.",
    "unidade": "percent"
  },
  "custo_por_pedido_ads": {
    "nome": "Custo por pedido de Ads",
    "descricao": "Gasto em Ads ÷ pedidos que o Mercado Ads atribui aos anúncios. Inclui comprador que já era cliente.",
    "unidade": "money",
    "metric_id": "cost_per_attributed_order"
  },
  "midia_por_comprador_novo": {
    "nome": "Mídia por comprador novo",
    "descricao": "Gasto em Ads ÷ todos os compradores novos da loja no mês. É o mínimo que um comprador novo custou: conta também quem compraria sem Ads. O Mercado Livre não informa quantos vieram dos anúncios.",
    "unidade": "money",
    "metric_id": "media_cost_per_new_buyer"
  },
  "custo_de_esperar": {
    "nome": "Custo de esperar 14 dias",
    "descricao": "Quanto a conta deixa de ganhar, ou perde, se a ação ficar para daqui a 14 dias. É o que ordena a fila de ações. Cada valor é uma estimativa separada: não some.",
    "unidade": "money",
    "metric_id": "waiting_cost_14d"
  },
  "preco": {
    "nome": "Preço",
    "descricao": "Preço que o comprador paga: o de promoção, quando há promoção.",
    "unidade": "money"
  },
  "preco_outros_canais": {
    "nome": "Preço em outros canais",
    "descricao": "Preço que o Mercado Livre achou em outros canais onde você vende (não é preço de concorrente). Acima dele, o anúncio pode perder exposição.",
    "unidade": "money"
  },
  "diferenca_outros_canais": {
    "nome": "Diferença para outros canais",
    "descricao": "(Preço − preço em outros canais) ÷ preço em outros canais. Positivo: seu anúncio está mais caro aqui.",
    "unidade": "percent"
  },
  "limite_mensal": {
    "nome": "Limite mensal",
    "descricao": "Valor máximo que você planeja gastar no mês, digitado por você — por campanha ou por marca. É plano, não gasto: o gasto vem dos relatórios de Ads publicados.",
    "unidade": "money"
  },
  "acos_equilibrio": {
    "nome": "ACOS de equilíbrio",
    "descricao": "Contribuição antes da mídia ÷ receita de Ads: o ACOS máximo em que a venda atribuída ainda se paga, calculado da sua margem. Acima dele, cada venda consome margem. Sem custo conhecido, fica indisponível.",
    "unidade": "percent",
    "metric_id": "break_even_acos"
  },
  "cenario_otimista": {
    "nome": "Melhor cenário estimado",
    "descricao": "Limite superior otimista de quanto mais verba poderia render, supondo a mesma eficiência observada. Não é previsão nem intervalo de confiança.",
    "unidade": "money"
  }
} as const satisfies Record<string, GlossaryTerm>

/** Relatório importado (``detected`` da prévia) → fonte do glossário. */
export const FONTE_POR_KIND = {
  "ml_sales": "vendas",
  "ml_ads": "ads_anuncio",
  "ml_campaigns": "ads_semana",
  "ml_campaign_summary": "ads_campanha",
  "ml_ads_sales": "vendas_publicidade",
  "ml_traffic": "desempenho_produtos",
  "ml_listing_performance": "desempenho_publicacoes",
  "ml_sale_problems": "vendas_problemas",
  "ml_top_sales": "top_vendas",
  "ml_promo_recommendations": "promocoes_sugeridas",
  "ml_business_evolution": "evolucao_negocio",
  "ml_listing_prices": "precos"
} as const

export type MedidaId = keyof typeof MEDIDAS
export type FonteId = keyof typeof FONTES
export type DimensaoId = keyof typeof DIMENSOES
