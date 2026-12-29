/**
 * Para que serve cada tela e de quais planilhas ela depende. Fonte única do guia no topo da tela e da tela Qualidade dos dados.
 * `needs`: sem ela a tela não responde a pergunta. `adds`: sem ela a tela continua valendo, só perde o detalhe descrito.
 */
export type Base = 'ml_sales' | 'ml_ads' | 'ml_ads_sales' | 'ml_campaigns' | 'ml_campaign_summary' | 'ml_traffic' | 'ml_listing_performance' | 'ml_business_evolution' | 'ml_sale_problems'
export const BASE_LABEL: Record<Base, string> = {
  ml_sales: 'Vendas', ml_ads: 'Anúncios patrocinados', ml_ads_sales: 'Vendas por publicidade', ml_campaigns: 'Campanhas por espaço', ml_campaign_summary: 'Campanhas',
  ml_traffic: 'Desempenho da conta', ml_listing_performance: 'Desempenho das publicações', ml_business_evolution: 'Evolução do negócio', ml_sale_problems: 'Vendas com problemas',
}
export type ScreenGuide = { question: string; decision: string; needs: Base[]; adds: Partial<Record<Base, string>> }

const ADS_ACCOUNT = 'gasto e retorno dos Ads'
const ENDED = 'gasto das campanhas já encerradas'

export const screenGuide: Record<string, ScreenGuide> = {
  story: { question: 'O que mudou neste mês e por quê?', decision: 'Escolher as ações da semana.', needs: ['ml_sales'], adds: { ml_campaign_summary: ADS_ACCOUNT, ml_campaigns: ENDED, ml_ads: 'anúncios que gastam sem vender', ml_traffic: 'visitas e conversão' } },
  month: { question: 'Como está o mês contra o mesmo trecho do anterior?', decision: 'Saber se o mês pede correção.', needs: ['ml_sales'], adds: { ml_campaign_summary: ADS_ACCOUNT, ml_campaigns: ENDED, ml_ads: 'produtos com Ads' } },
  projection: { question: 'Onde o mês fecha se continuar assim?', decision: 'Ajustar o ritmo para bater a meta.', needs: ['ml_sales'], adds: { ml_campaign_summary: 'gasto de Ads projetado' } },
  'account-trend': { question: 'A conta cresce por visita, conversão ou preço?', decision: 'Decidir entre trazer tráfego e converter melhor.', needs: ['ml_sales'], adds: { ml_traffic: 'visitas e conversão' } },
  routine: { question: 'O que revisar nesta semana?', decision: 'Cumprir a rotina de Ads.', needs: ['ml_campaign_summary'], adds: { ml_ads: 'anúncios a revisar', ml_sales: 'peso dos Ads no faturamento' } },
  overview: { question: 'Os números principais da loja estão saudáveis?', decision: 'Achar a área que precisa de atenção.', needs: ['ml_sales'], adds: { ml_campaign_summary: ADS_ACCOUNT, ml_ads: 'desempenho por anúncio' } },
  indicators: { question: 'Como os Ads evoluem semana a semana?', decision: 'Ver se uma mudança funcionou.', needs: ['ml_campaign_summary'], adds: { ml_sales: 'TACOS', ml_campaigns: ENDED } },
  'sales-products': { question: 'Quais produtos dão resultado?', decision: 'Repor, revisar preço ou cortar.', needs: ['ml_sales'], adds: { ml_ads: 'gasto por produto', ml_listing_performance: 'visitas e conversão' } },
  growth: { question: 'O que fazer primeiro?', decision: 'Executar a ação que mais custa adiar e medir o efeito.', needs: ['ml_sales'], adds: { ml_campaign_summary: 'ajustes de campanha e as suas regras', ml_ads: 'anúncios que perdem dinheiro em Ads e verba por marca', ml_sale_problems: 'produtos com problema acima do normal' } },
  stock: { question: 'O que vai faltar e o que parou de vender?', decision: 'Repor antes de acabar e investigar o anúncio que zerou.', needs: ['ml_sales'], adds: { ml_ads: 'se o anúncio parado estava em Ads' } },
  'sales-origin': { question: 'A venda vem sozinha ou depende de publicidade?', decision: 'Onde reduzir, manter ou testar Ads.', needs: ['ml_sales'], adds: { ml_ads_sales: 'venda direta e indireta', ml_ads: 'gasto por anúncio', ml_campaign_summary: 'ACOS e ROAS da conta' } },
  'sales-listings': { question: 'Onde o anúncio perde o comprador?', decision: 'Arrumar foto, preço ou título.', needs: ['ml_listing_performance'], adds: { ml_sales: 'resultado por anúncio' } },
  'sales-period': { question: 'Como cada mês vendeu?', decision: 'Achar o mês fora do padrão.', needs: ['ml_sales'], adds: {} },
  'sales-cancel': { question: 'Quanto se perde em cancelamentos e devoluções?', decision: 'Atacar a causa mais cara.', needs: ['ml_sales'], adds: { ml_sale_problems: 'motivo de cada problema' } },
  query: { question: 'Um corte que nenhuma tela mostra?', decision: 'Responder a sua própria pergunta.', needs: ['ml_sales'], adds: { ml_ads: 'consultas de Ads' } },
  'ads-diagnosis': { question: 'O que mudar em cada campanha, quanto e quando reavaliar?', decision: 'Ajustar meta ou orçamento, uma mudança por vez.', needs: ['ml_campaign_summary'], adds: { ml_sales: 'ponto de equilíbrio', ml_ads: 'margem por campanha', ml_listing_performance: 'anúncios a arrumar antes' } },
  'ads-budget': { question: 'Quanto cada campanha pode gastar?', decision: 'Distribuir a verba do mês.', needs: ['ml_campaign_summary'], adds: { ml_campaigns: ENDED } },
  'ads-brand': { question: 'Onde colocar a verba de cada marca?', decision: 'Repartir a verba entre os anúncios e definir o limite da marca.', needs: ['ml_ads'], adds: { ml_campaign_summary: 'limite e gasto por campanha', ml_ads_sales: 'marca da venda indireta', ml_sales: 'venda orgânica, recorrência e faturamento por marca' } },
  'ads-cpc': { question: 'Qual ACOS e ROAS objetivo ainda deixam lucro?', decision: 'Configurar o objetivo da campanha.', needs: ['ml_ads'], adds: { ml_sales: 'margem e TACOS', ml_campaign_summary: 'orçamento e objetivo atual' } },
  'ads-campaigns': { question: 'Quais anúncios sustentam cada campanha?', decision: 'Reorganizar anúncios entre campanhas.', needs: ['ml_ads'], adds: { ml_campaign_summary: 'orçamento e impressões perdidas' } },
  'ads-listings': { question: 'Quais anúncios patrocinados devo parar ou reforçar?', decision: 'Pausar, esperar ou aumentar.', needs: ['ml_ads'], adds: { ml_sales: 'vendas do anúncio fora dos Ads' } },
  'ads-ready': { question: 'Quais anúncios estão prontos para receber Ads?', decision: 'Escolher o próximo teste.', needs: ['ml_listing_performance'], adds: { ml_ads: 'quem já tem Ads', ml_sales: 'margem' } },
  cockpit: { question: 'Da impressão à venda, onde os Ads perdem?', decision: 'Melhorar clique ou conversão.', needs: ['ml_campaign_summary'], adds: { ml_sales: 'orgânica e TACOS', ml_ads: 'árvore de anúncios' } },
  costs: { question: 'Quanto cada custo tira do resultado?', decision: 'Negociar o custo que pesa mais.', needs: ['ml_sales'], adds: { ml_ads: 'ACOS de equilíbrio', ml_campaign_summary: 'lucro depois dos Ads' } },
  'net-result': { question: 'Quanto sobra, e em qual corte sobra mais?', decision: 'Priorizar entrega, região, origem ou produto.', needs: ['ml_sales'], adds: { ml_campaign_summary: 'lucro depois dos Ads', ml_ads: 'gasto por produto' } },
  'dre-monthly': { question: 'O mês deu lucro?', decision: 'Fechar o mês.', needs: ['ml_sales'], adds: { ml_campaign_summary: ADS_ACCOUNT } },
  dre: { question: 'Qual pedido ou SKU deu prejuízo?', decision: 'Corrigir preço ou custo.', needs: ['ml_sales'], adds: {} },
  cashflow: { question: 'Quanto entra e quanto sai do caixa?', decision: 'Planejar compras e pagamentos.', needs: ['ml_sales'], adds: { ml_campaign_summary: 'saída com Ads' } },
  intelligence: { question: 'O que os cruzamentos de base mostram?', decision: 'Escolher a próxima investigação.', needs: ['ml_sales'], adds: { ml_campaign_summary: ADS_ACCOUNT, ml_business_evolution: 'compradores novos e recompra', ml_sale_problems: 'motivos de problema' } },
  'source-check': { question: 'Por que o app e o Mercado Livre mostram valores diferentes?', decision: 'Confiar no número certo.', needs: [], adds: { ml_traffic: 'faturamento da conta', ml_business_evolution: 'segunda fonte de faturamento', ml_campaigns: 'gasto por espaço' } },
}
export const screensUsing = (base: Base): string[] => Object.entries(screenGuide).filter(([, g]) => g.needs.includes(base) || base in g.adds).map(([view]) => view)
