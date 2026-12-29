import { campaignWeeks } from './adsPeriods'
import { DatabaseSync } from 'node:sqlite'
import crypto from 'node:crypto'
import { mlStore } from './mlStore.js'

export type ColumnKind = 'number' | 'date' | 'text' | 'bool'
export type AggregationRole = 'chave' | 'data' | 'atributo' | 'soma' | 'nao_somar'

export type CatalogColumn = {
  name: string
  type: string
  kind: ColumnKind
  description: string
  aggregation?: AggregationRole
}

export type CatalogTable = {
  name: string
  label: string
  grain: string
  source: string
  description: string
  rows: number
  role: 'fato' | 'dimensao'
  date_column: string | null
  date_from: string | null
  date_to: string | null
  columns: CatalogColumn[]
}

export type QueryTemplate = {
  id: string
  group: string
  grain: string
  title: string
  question: string
  note: string
  sql: string
}

export type QueryResult = {
  columns: Array<{ name: string; type: string; kind: ColumnKind }>
  rows: Array<Array<string | number | boolean | null>>
  row_count: number
  total_rows: number | null
  truncated: boolean
  cells_truncated: number
  limit: number
  fingerprint: string
  data_version: string
  calculated_at: string
  run_id: string
}

function cleanDigits(id: string | null | undefined): string | null {
  if (!id) return null
  const m = id.replace(/\D/g, '')
  return m.length >= 6 ? m : null
}

function startOfWeek(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return isoDate
  const day = d.getUTCDay()
  const diff = (day === 0 ? -6 : 1) - day
  d.setUTCDate(d.getUTCDate() + diff)
  return d.toISOString().slice(0, 10)
}

function startOfMonth(isoDate: string): string {
  return `${isoDate.slice(0, 7)}-01`
}

const TEMPLATES: QueryTemplate[] = [
  {
    id: 'vendas_semana',
    group: 'Vendas',
    grain: 'semana',
    title: 'Faturamento por semana',
    question: 'Como o faturamento bruto, os pedidos e o ticket evoluem semana a semana?',
    note: 'Todos os status, como o faturamento bruto das telas. Para o líquido, filtre status = \'entregue\'.',
    sql: `SELECT semana,
       count(DISTINCT pedido)                                   AS pedidos,
       sum(quantidade)                                          AS unidades,
       sum(valor_linha)                                         AS faturamento_bruto,
       round(sum(valor_linha) / nullif(count(DISTINCT pedido), 0), 2) AS ticket
FROM vendas_itens
GROUP BY semana
ORDER BY semana`,
  },
  {
    id: 'vendas_mes',
    group: 'Vendas',
    grain: 'mês',
    title: 'Faturamento por mês',
    question: 'Qual o faturamento, a tarifa e o frete como parte da venda, mês a mês?',
    note: 'Mês incompleto (o atual) aparece com menos dias: compare por dia, não pelo total.',
    sql: `SELECT mes,
       count(DISTINCT data)                                 AS dias_com_venda,
       count(DISTINCT pedido)                               AS pedidos,
       sum(valor_linha)                                     AS faturamento_bruto,
       round(100.0 * sum(tarifa_venda) / nullif(sum(valor_linha), 0), 2) AS tarifa_pct,
       round(100.0 * sum(frete) / nullif(sum(valor_linha), 0), 2)        AS frete_pct
FROM vendas_itens
GROUP BY mes
ORDER BY mes`,
  },
  {
    id: 'vendas_status',
    group: 'Vendas',
    grain: 'período',
    title: 'Pedidos por status',
    question: 'Quanto do faturamento bruto foi cancelado, devolvido ou ainda não entregue?',
    note: 'Cancelado e devolvido não são receita líquida. Usa janela analítica para participação percentual.',
    sql: `SELECT status,
       count(DISTINCT pedido)  AS pedidos,
       sum(valor_linha)        AS faturamento_bruto,
       round(100.0 * sum(valor_linha) / sum(sum(valor_linha)) OVER (), 2) AS pct_do_bruto
FROM vendas_itens
GROUP BY status
ORDER BY faturamento_bruto DESC`,
  },
  {
    id: 'vendas_top_skus',
    group: 'Vendas',
    grain: 'período',
    title: 'Top SKUs com classificação e Curva ABC',
    question: 'Quais SKUs concentram o faturamento e qual sua posição no ranking acumulado?',
    note: 'Demonstra funções de janela (RANK, ROW_NUMBER) e cálculo cumulativo para Curva ABC.',
    sql: `WITH sku_totais AS (
  SELECT 
    coalesce(sku, anuncio_num, 'Sem identificador') AS sku,
    max(produto) AS produto,
    sum(quantidade) AS unidades,
    sum(valor_linha) AS faturamento_bruto
  FROM vendas_itens
  GROUP BY coalesce(sku, anuncio_num, 'Sem identificador')
)
SELECT 
  sku,
  produto,
  unidades,
  faturamento_bruto,
  RANK() OVER (ORDER BY faturamento_bruto DESC) AS ranking,
  round(100.0 * faturamento_bruto / sum(faturamento_bruto) OVER (), 2) AS pct_total,
  round(100.0 * sum(faturamento_bruto) OVER (ORDER BY faturamento_bruto DESC) / sum(faturamento_bruto) OVER (), 2) AS acumulado_pct
FROM sku_totais
ORDER BY faturamento_bruto DESC
LIMIT 20`,
  },
  {
    id: 'ads_semana',
    group: 'Ads',
    grain: 'semana',
    title: 'Ads por semana: gasto, receita, ROAS e ACOS',
    question: 'O retorno dos anúncios está melhorando ou piorando semana a semana?',
    note: 'ROAS e ACOS calculados estritamente pela razão das somas (não média de taxas diárias).',
    sql: `SELECT semana_inicio,
       sum(gasto)   AS gasto,
       sum(receita) AS receita_atribuida,
       round(sum(receita) / nullif(sum(gasto), 0), 2)       AS roas,
       round(100.0 * sum(gasto) / nullif(sum(receita), 0), 2) AS acos_pct,
       round(100.0 * sum(cliques) / nullif(sum(impressoes), 0), 3) AS ctr_pct,
       round(sum(gasto) / nullif(sum(cliques), 0), 2)       AS cpc
FROM ads_campanha_semana
WHERE coalesce(parcial, 0) = 0
GROUP BY semana_inicio
ORDER BY semana_inicio`,
  },
  {
    id: 'ads_campanhas_roas',
    group: 'Ads',
    grain: 'período',
    title: 'Campanhas contra o ROAS objetivo (HAVING)',
    question: 'Quais campanhas ativas com investimento superam ou ficam abaixo do ROAS objetivo?',
    note: 'Usa GROUP BY e filtro de corte pós-agregação via HAVING.',
    sql: `SELECT campanha,
       sum(gasto)   AS gasto,
       sum(receita) AS receita_atribuida,
       round(sum(receita) / nullif(sum(gasto), 0), 2) AS roas,
       min(roas_objetivo) AS roas_objetivo_min,
       max(roas_objetivo) AS roas_objetivo_max
FROM ads_campanha_semana
WHERE coalesce(parcial, 0) = 0
GROUP BY campanha
HAVING sum(gasto) > 0
ORDER BY gasto DESC`,
  },
  {
    id: 'ads_x_vendas_anuncio',
    group: 'Ads',
    grain: 'período',
    title: 'Gasto de Ads e vendas cruzados por anúncio (CTEs + Joins)',
    question: 'Quanto foi investido em Ads para cada anúncio comparado ao seu faturamento bruto real?',
    note: 'CTEs pré-agregam cada fato antes do JOIN para evitar duplicação de linhas (fan-out).',
    sql: `WITH resumo_ads AS (
  SELECT 
    anuncio_num,
    max(anuncio) AS anuncio,
    sum(gasto) AS gasto,
    sum(receita) AS receita_ads
  FROM ads_anuncio_periodo
  WHERE anuncio_num IS NOT NULL
  GROUP BY anuncio_num
),
resumo_vendas AS (
  SELECT 
    anuncio_num,
    sum(valor_linha) AS faturamento_bruto,
    sum(quantidade) AS unidades_vendidas
  FROM vendas_itens
  WHERE anuncio_num IS NOT NULL
  GROUP BY anuncio_num
)
SELECT 
  a.anuncio,
  a.gasto,
  a.receita_ads,
  coalesce(v.faturamento_bruto, 0) AS faturamento_bruto,
  coalesce(v.unidades_vendidas, 0) AS unidades_vendidas,
  round(100.0 * a.gasto / nullif(v.faturamento_bruto, 0), 2) AS gasto_sobre_vendas_pct
FROM resumo_ads a
LEFT JOIN resumo_vendas v USING (anuncio_num)
WHERE a.gasto > 0
ORDER BY a.gasto DESC
LIMIT 50`,
  },
  {
    id: 'ads_gasto_sem_venda',
    group: 'Ads',
    grain: 'período',
    title: 'Anúncios com gasto em Ads e sem vendas (Subconsulta/Anti-Join)',
    question: 'Quais anúncios geraram custos publicitários mas nenhuma conversão em vendas?',
    note: 'Filtra via LEFT JOIN ... IS NULL para encontrar dispersão de orçamento.',
    sql: `WITH ads_totais AS (
  SELECT 
    anuncio_num,
    max(anuncio) AS anuncio,
    max(titulo) AS titulo,
    sum(gasto) AS gasto,
    sum(cliques) AS cliques,
    sum(impressoes) AS impressoes
  FROM ads_anuncio_periodo
  WHERE anuncio_num IS NOT NULL
  GROUP BY anuncio_num
),
vendas_anuncios AS (
  SELECT DISTINCT anuncio_num
  FROM vendas_itens
  WHERE anuncio_num IS NOT NULL
)
SELECT 
  a.anuncio,
  a.titulo,
  a.gasto,
  a.cliques,
  a.impressoes
FROM ads_totais a
LEFT JOIN vendas_anuncios v USING (anuncio_num)
WHERE v.anuncio_num IS NULL AND a.gasto > 0
ORDER BY a.gasto DESC
LIMIT 50`,
  },
  {
    id: 'vendas_wow_self_join',
    group: 'Vendas',
    grain: 'semana',
    title: 'Comparativo semana a semana WoW (Self Join)',
    question: 'Como as vendas desta semana se comparam diretamente com a semana imediatamente anterior?',
    note: 'Demonstra Self Join entre semanas consecutivas da mesma base.',
    sql: `WITH semanas AS (
  SELECT 
    semana,
    count(DISTINCT pedido) AS pedidos,
    sum(valor_linha) AS faturamento
  FROM vendas_itens
  GROUP BY semana
)
SELECT 
  atual.semana AS semana_atual,
  atual.faturamento AS faturamento_atual,
  anterior.faturamento AS faturamento_anterior,
  round(atual.faturamento - anterior.faturamento, 2) AS diferenca_absoluta,
  round(100.0 * (atual.faturamento - anterior.faturamento) / nullif(anterior.faturamento, 0), 2) AS crescimento_wow_pct
FROM semanas atual
LEFT JOIN semanas anterior 
  ON anterior.semana = date(atual.semana, '-7 days')
ORDER BY atual.semana DESC`,
  },
  {
    id: 'deduplicacao_auditoria',
    group: 'Qualidade de Dados',
    grain: 'registro',
    title: 'Auditoria de duplicatas e higienização (ROW_NUMBER)',
    question: 'Existem itens com mesmo pedido e SKU duplicados na importação?',
    note: 'Usa funções de classificação para auditar duplicidades operacionais.',
    sql: `WITH checagem_duplicatas AS (
  SELECT 
    pedido,
    sku,
    data,
    valor_linha,
    ROW_NUMBER() OVER (PARTITION BY pedido, sku ORDER BY valor_linha DESC) AS linha_num,
    COUNT(*) OVER (PARTITION BY pedido, sku) AS total_ocorrencias
  FROM vendas_itens
  WHERE pedido IS NOT NULL AND sku IS NOT NULL
)
SELECT 
  pedido,
  sku,
  data,
  valor_linha,
  total_ocorrencias
FROM checagem_duplicatas
WHERE total_ocorrencias > 1 AND linha_num = 1
ORDER BY total_ocorrencias DESC, pedido
LIMIT 50`,
  },
  {
    id: 'tacos_semana',
    group: 'Ads',
    grain: 'semana',
    title: 'TACOS semanal (Custo Total de Publicidade sobre Faturamento Total)',
    question: 'Qual a proporção do investimento em Ads em relação ao faturamento bruto total da conta por semana?',
    note: 'TACOS = Gasto Total de Ads ÷ Faturamento Total da Conta. Avalia o impacto real da mídia na receita geral.',
    sql: `WITH ads_semana AS (
  SELECT semana_inicio AS semana, sum(gasto) AS gasto_ads
  FROM ads_campanha_semana
  WHERE coalesce(parcial, 0) = 0
  GROUP BY semana_inicio
),
vendas_semana AS (
  SELECT semana, sum(valor_linha) AS faturamento_bruto
  FROM vendas_itens
  GROUP BY semana
)
SELECT 
  v.semana,
  coalesce(a.gasto_ads, 0) AS gasto_ads,
  v.faturamento_bruto,
  round(100.0 * coalesce(a.gasto_ads, 0) / nullif(v.faturamento_bruto, 0), 2) AS tacos_pct
FROM vendas_semana v
LEFT JOIN ads_semana a USING (semana)
ORDER BY v.semana`,
  },
  {
    id: 'tacos_por_sku',
    group: 'Ads',
    grain: 'período',
    title: 'TACOS e ACOS por SKU (Atribuição Avançada)',
    question: 'Como o gasto de publicidade se compara ao faturamento de cada SKU específico?',
    note: 'Cruza o gasto de anúncios com o faturamento individual de cada SKU no mesmo período.',
    sql: `WITH ads_sku AS (
  SELECT anuncio_num, sum(gasto) AS gasto, sum(receita) AS receita_ads
  FROM ads_anuncio_periodo
  WHERE anuncio_num IS NOT NULL
  GROUP BY anuncio_num
),
vendas_sku AS (
  SELECT anuncio_num, max(sku) AS sku, max(produto) AS produto, sum(valor_linha) AS faturamento
  FROM vendas_itens
  WHERE anuncio_num IS NOT NULL
  GROUP BY anuncio_num
)
SELECT 
  v.sku,
  v.produto,
  v.faturamento,
  coalesce(a.gasto, 0) AS gasto_ads,
  coalesce(a.receita_ads, 0) AS receita_atribuida,
  round(100.0 * coalesce(a.gasto, 0) / nullif(v.faturamento, 0), 2) AS tacos_pct,
  round(100.0 * coalesce(a.gasto, 0) / nullif(a.receita_ads, 0), 2) AS acos_pct
FROM vendas_sku v
LEFT JOIN ads_sku a USING (anuncio_num)
WHERE coalesce(a.gasto, 0) > 0 OR v.faturamento > 0
ORDER BY gasto_ads DESC
LIMIT 50`,
  },
  {
    id: 'modelo_anuncios_por_fonte',
    group: 'Modelo de dados',
    grain: 'anúncio',
    title: 'Em quais relatórios cada anúncio aparece',
    question: 'Quantos anúncios aparecem em vendas, em Ads e no desempenho?',
    note: 'Cruzamento das fontes integradas no modelo dimensional.',
    sql: `SELECT em_vendas, em_ads, em_desempenho,
       count(*)                                              AS anuncios,
       round(100.0 * count(*) / sum(count(*)) OVER (), 2)    AS pct_dos_anuncios
FROM dim_anuncio
GROUP BY em_vendas, em_ads, em_desempenho
ORDER BY anuncios DESC`,
  },
]

const spanDays = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

export class LabSqlEngine {
  private db: DatabaseSync
  private syncVersion = -1

  private source: typeof mlStore

  constructor(source: typeof mlStore = mlStore) {
    this.source = source
    this.db = new DatabaseSync(':memory:')
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS vendas_itens (
        data TEXT,
        pedido TEXT,
        sku TEXT,
        anuncio TEXT,
        anuncio_num TEXT,
        produto TEXT,
        tipo_anuncio TEXT,
        status TEXT,
        status_original TEXT,
        venda_por_ads INTEGER,
        forma_entrega TEXT,
        rateio_pacote INTEGER,
        quantidade INTEGER,
        valor_linha REAL,
        tarifa_venda REAL,
        frete REAL,
        reembolso REAL,
        bonus REAL,
        repasse_ml REAL,
        semana TEXT,
        mes TEXT
      );

      CREATE TABLE IF NOT EXISTS ads_campanha_semana (
        semana_inicio TEXT,
        semana_fim TEXT,
        dias INTEGER,
        parcial INTEGER,
        campanha TEXT,
        status TEXT,
        orcamento_diario REAL,
        roas_objetivo REAL,
        impressoes INTEGER,
        cliques INTEGER,
        pedidos INTEGER,
        unidades INTEGER,
        gasto REAL,
        receita REAL,
        receita_direta REAL,
        receita_indireta REAL,
        pedidos_diretos INTEGER,
        pedidos_indiretos INTEGER,
        cpc REAL,
        ctr_pct REAL,
        cvr_pct REAL,
        acos_pct REAL,
        roas REAL,
        perc_impr_ganhas REAL,
        perc_perdidas_orcamento REAL,
        perc_perdidas_classificacao REAL,
        perc_topo_busca REAL
      );

      CREATE TABLE IF NOT EXISTS ads_campanha_espaco_semana (
        semana_inicio TEXT,
        semana_fim TEXT,
        dias INTEGER,
        parcial INTEGER,
        campanha TEXT,
        status TEXT,
        espaco TEXT,
        pagina TEXT,
        orcamento_diario REAL,
        roas_objetivo REAL,
        impressoes INTEGER,
        cliques INTEGER,
        pedidos INTEGER,
        gasto REAL,
        receita REAL
      );

      CREATE TABLE IF NOT EXISTS ads_anuncio_periodo (
        periodo_inicio TEXT,
        periodo_fim TEXT,
        campanha TEXT,
        anuncio TEXT,
        anuncio_num TEXT,
        titulo TEXT,
        impressoes INTEGER,
        cliques INTEGER,
        pedidos INTEGER,
        gasto REAL,
        receita REAL,
        receita_direta REAL,
        receita_indireta REAL,
        pedidos_diretos INTEGER,
        pedidos_indiretos INTEGER
      );

      CREATE TABLE IF NOT EXISTS anuncios_desempenho (
        periodo_inicio TEXT,
        periodo_fim TEXT,
        anuncio TEXT,
        anuncio_num TEXT,
        titulo TEXT,
        variacao TEXT,
        sku TEXT,
        status TEXT,
        ativo INTEGER,
        qualidade TEXT,
        experiencia TEXT,
        visitas_unicas INTEGER,
        vendas INTEGER,
        compradores INTEGER,
        unidades INTEGER,
        vendas_brutas REAL,
        conversao_vendas_pct REAL,
        conversao_compradores_pct REAL,
        participacao_pct REAL,
        opinioes_total INTEGER,
        opinioes_boas INTEGER,
        opinioes_ruins INTEGER
      );

      CREATE TABLE IF NOT EXISTS conta_dia (
        data TEXT,
        parcial INTEGER,
        visitas_unicas INTEGER,
        visitas_total INTEGER,
        curtidas INTEGER,
        visitantes_intencao INTEGER,
        unidades_intencao INTEGER,
        qtd_intencao INTEGER,
        valor_intencao REAL,
        vendas INTEGER,
        compradores INTEGER,
        unidades INTEGER,
        vendas_brutas REAL,
        semana TEXT,
        mes TEXT
      );

      CREATE TABLE IF NOT EXISTS conta_mes (
        mes TEXT,
        parcial INTEGER,
        visitas_unicas INTEGER,
        visitas_total INTEGER,
        curtidas INTEGER,
        visitantes_intencao INTEGER,
        qtd_intencao INTEGER,
        vendas INTEGER,
        compradores INTEGER
      );

      CREATE TABLE IF NOT EXISTS negocio_mes (
        mes TEXT,
        parcial INTEGER,
        visitas INTEGER,
        compradores_unicos INTEGER,
        compradores_novos INTEGER,
        compradores_recorrentes INTEGER,
        recompra_pct REAL,
        vendas INTEGER,
        unidades INTEGER,
        vendas_brutas REAL,
        conversao_pct REAL,
        ticket_medio REAL,
        preco_medio_unidade REAL,
        cancelamentos_qtd INTEGER,
        cancelamentos_valor REAL,
        devolucoes_qtd INTEGER,
        devolucoes_valor REAL
      );

      CREATE TABLE IF NOT EXISTS dim_anuncio (
        anuncio_num TEXT PRIMARY KEY,
        titulo TEXT,
        sku TEXT,
        skus INTEGER,
        tipo_anuncio TEXT,
        campanha TEXT,
        campanhas INTEGER,
        em_vendas INTEGER,
        em_ads INTEGER,
        em_desempenho INTEGER,
        fontes INTEGER,
        primeira_venda TEXT,
        ultima_venda TEXT,
        ultimo_periodo_ads TEXT,
        ultimo_periodo_desempenho TEXT,
        ativo INTEGER
      );

      CREATE TABLE IF NOT EXISTS dim_campanha (
        campanha TEXT PRIMARY KEY,
        status TEXT,
        orcamento_diario REAL,
        roas_objetivo REAL,
        primeira_data TEXT,
        ultima_data TEXT,
        semanas INTEGER,
        anuncios INTEGER,
        em_relatorio_semanal INTEGER,
        em_relatorio_espaco INTEGER,
        em_relatorio_anuncio INTEGER
      );

      CREATE TABLE IF NOT EXISTS dim_data (
        data TEXT PRIMARY KEY,
        ano INTEGER,
        trimestre INTEGER,
        mes_num INTEGER,
        nome_mes TEXT,
        mes TEXT,
        semana TEXT,
        ano_iso INTEGER,
        semana_iso INTEGER,
        dia INTEGER,
        dia_semana INTEGER,
        nome_dia TEXT,
        fim_de_semana INTEGER,
        com_venda_importada INTEGER,
        com_conta_dia INTEGER,
        coberto_ads_campanha INTEGER,
        coberto_ads_anuncio INTEGER,
        coberto_desempenho INTEGER
      );
    `)
  }

  ensureSynchronized(): void {
    const curVersion = this.source.getVersion()
    if (this.syncVersion === curVersion) return

    // Clear and rebuild tables
    this.db.exec(`
      DELETE FROM vendas_itens;
      DELETE FROM ads_campanha_semana;
      DELETE FROM ads_campanha_espaco_semana;
      DELETE FROM ads_anuncio_periodo;
      DELETE FROM anuncios_desempenho;
      DELETE FROM conta_dia;
      DELETE FROM conta_mes;
      DELETE FROM negocio_mes;
      DELETE FROM dim_anuncio;
      DELETE FROM dim_campanha;
      DELETE FROM dim_data;
    `)

    // Ingest vendas_itens
    const sales = this.source.getRawSalesLines()
    if (sales.length > 0) {
      const stmt = this.db.prepare(`
        INSERT INTO vendas_itens (
          data, pedido, sku, anuncio, anuncio_num, produto, tipo_anuncio,
          status, status_original, venda_por_ads, forma_entrega, rateio_pacote,
          quantidade, valor_linha, tarifa_venda, frete, reembolso, bonus,
          repasse_ml, semana, mes
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?
        )
      `)
      for (const line of sales) {
        const d = line.order_date
        const aNum = cleanDigits(line.listing_id)
        stmt.run(
          d,
          line.order_number,
          line.sku,
          line.listing_id,
          aNum,
          line.title,
          line.listing_type,
          line.status_norm,
          line.status_original,
          line.ad_sale ? 1 : 0,
          line.logistic_label ?? null,
          line.allocated_from_pack ? 1 : 0,
          line.units,
          line.line_amount,
          line.sale_fee,
          line.shipping_cost,
          line.refund_amount,
          line.bonus_amount,
          line.ml_total,
          startOfWeek(d),
          startOfMonth(d)
        )
      }
    }

    // Ingest ads_campanha_semana
    const camps = campaignWeeks(this.source.getRawCampaignSummaryRows())
    if (camps.length > 0) {
      const stmt = this.db.prepare(`
        INSERT INTO ads_campanha_semana (
          semana_inicio, semana_fim, dias, parcial, campanha, status,
          orcamento_diario, roas_objetivo, impressoes, cliques, pedidos,
          unidades, gasto, receita, receita_direta, receita_indireta,
          pedidos_diretos, pedidos_indiretos, cpc, ctr_pct, cvr_pct,
          acos_pct, roas, perc_impr_ganhas, perc_perdidas_orcamento,
          perc_perdidas_classificacao, perc_topo_busca
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?
        )
      `)
      for (const c of camps) {
        const roas = c.spend > 0 ? Number((c.revenue / c.spend).toFixed(2)) : null
        const acos = c.revenue > 0 ? Number(((c.spend / c.revenue) * 100).toFixed(2)) : null
        const ctr = c.impressions > 0 ? Number(((c.clicks / c.impressions) * 100).toFixed(3)) : null
        const cvr = c.clicks > 0 && c.orders !== null ? Number(((c.orders / c.clicks) * 100).toFixed(2)) : null
        const cpc = c.clicks > 0 ? Number((c.spend / c.clicks).toFixed(2)) : null
        stmt.run(
          c.week_from,
          c.week_to,
          spanDays(c.week_from, c.week_to),
          spanDays(c.week_from, c.week_to) < 7 ? 1 : 0,
          c.campaign,
          c.status,
          c.daily_budget,
          c.roas_target,
          c.impressions,
          c.clicks,
          c.orders,
          c.units,
          c.spend,
          c.revenue,
          c.direct_revenue,
          c.indirect_revenue,
          c.direct_orders,
          c.indirect_orders,
          cpc,
          ctr,
          cvr,
          acos,
          roas,
          c.share_won,
          c.share_lost_budget,
          c.share_lost_rank,
          c.share_top_search
        )
      }
    }

    // Ingest ads_campanha_espaco_semana
    const placements = this.source.getRawCampaignPlacementRows()
    if (placements.length > 0) {
      const stmt = this.db.prepare(`
        INSERT INTO ads_campanha_espaco_semana (
          semana_inicio, semana_fim, dias, parcial, campanha, status,
          espaco, pagina, orcamento_diario, roas_objetivo, impressoes,
          cliques, pedidos, gasto, receita
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `)
      for (const p of placements) {
        stmt.run(
          p.week_from,
          p.week_to,
          spanDays(p.week_from, p.week_to),
          spanDays(p.week_from, p.week_to) < 7 && spanDays(p.week_from, p.week_to) > 1 ? 1 : 0,
          p.campaign,
          p.status,
          p.placement,
          p.page,
          p.daily_budget,
          p.roas_target,
          p.impressions,
          p.clicks,
          p.orders,
          p.spend,
          p.revenue
        )
      }
    }

    // Ingest ads_anuncio_periodo
    const ads = this.source.getRawAdsRows()
    if (ads.length > 0) {
      const stmt = this.db.prepare(`
        INSERT INTO ads_anuncio_periodo (
          periodo_inicio, periodo_fim, campanha, anuncio, anuncio_num,
          titulo, impressoes, cliques, pedidos, gasto, receita,
          receita_direta, receita_indireta, pedidos_diretos, pedidos_indiretos
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `)
      for (const a of ads) {
        const aNum = cleanDigits(a.ad_id)
        stmt.run(
          a.period_start,
          a.period_end,
          a.campaign,
          a.ad_id,
          aNum,
          a.title,
          a.impressions,
          a.clicks,
          a.total_orders,
          a.spend,
          a.attributed_revenue,
          a.direct_revenue,
          a.indirect_revenue,
          a.direct_orders,
          a.indirect_orders
        )
      }
    }

    // Ingest anuncios_desempenho
    const perf = this.source.getRawListingPerfRows()
    if (perf.length > 0) {
      const stmt = this.db.prepare(`
        INSERT INTO anuncios_desempenho (
          periodo_inicio, periodo_fim, anuncio, anuncio_num, titulo,
          variacao, sku, status, ativo, qualidade, experiencia,
          visitas_unicas, vendas, compradores, unidades, vendas_brutas,
          conversao_vendas_pct, conversao_compradores_pct, participacao_pct,
          opinioes_total, opinioes_boas, opinioes_ruins
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?
        )
      `)
      for (const p of perf) {
        const aNum = cleanDigits(p.listing_id)
        const isActive = p.status ? /ativo|active/i.test(p.status) : 1
        stmt.run(
          p.period_start,
          p.period_end,
          p.listing_id,
          aNum,
          p.title,
          p.variation,
          p.sku,
          p.status,
          isActive ? 1 : 0,
          p.quality,
          p.experience,
          p.visits_unique,
          p.sales_count,
          p.buyers,
          p.units,
          p.gross,
          p.conversion_sales_pct,
          p.conversion_buyers_pct,
          p.share_pct,
          0,
          0,
          0
        )
      }
    }

    // Ingest conta_dia & conta_mes
    const traffic = this.source.getRawTrafficRows()
    if (traffic.length > 0) {
      const stmtDia = this.db.prepare(`
        INSERT INTO conta_dia (
          data, parcial, visitas_unicas, visitas_total, curtidas,
          visitantes_intencao, unidades_intencao, qtd_intencao, valor_intencao,
          vendas, compradores, unidades, vendas_brutas, semana, mes
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )
      `)
      const stmtMes = this.db.prepare(`
        INSERT INTO conta_mes (
          mes, parcial, visitas_unicas, visitas_total, curtidas,
          visitantes_intencao, qtd_intencao, vendas, compradores
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `)
      for (const t of traffic) {
        if (t.grain === 'day') {
          stmtDia.run(
            t.period_date,
            t.partial ? 1 : 0,
            t.visits_unique,
            t.visits_total,
            t.likes,
            t.intent_visitors,
            t.intent_units,
            t.intent_count,
            t.intent_value,
            t.sales_count,
            t.buyers,
            t.units,
            t.gross,
            startOfWeek(t.period_date),
            startOfMonth(t.period_date)
          )
        } else {
          stmtMes.run(
            t.period_date.slice(0, 7),
            t.partial ? 1 : 0,
            t.visits_unique,
            t.visits_total,
            t.likes,
            t.intent_visitors,
            t.intent_count,
            t.sales_count,
            t.buyers
          )
        }
      }
    }

    // Ingest negocio_mes
    const biz = this.source.getRawBusinessRows()
    if (biz.length > 0) {
      const stmtBiz = this.db.prepare(`
        INSERT INTO negocio_mes (
          mes, parcial, visitas, compradores_unicos, compradores_novos,
          compradores_recorrentes, recompra_pct, vendas, unidades,
          vendas_brutas, conversao_pct, ticket_medio, preco_medio_unidade,
          cancelamentos_qtd, cancelamentos_valor, devolucoes_qtd, devolucoes_valor
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?
        )
      `)
      for (const b of biz) {
        if (b.row_kind === 'month') {
          const pm = b.units && b.units > 0 && b.gross !== null ? Number((b.gross / b.units).toFixed(2)) : null
          stmtBiz.run(
            b.label,
            0,
            b.visits,
            b.unique_buyers,
            b.new_buyers,
            b.existing_buyers,
            b.repurchase_pct,
            b.sales_count,
            b.units,
            b.gross,
            b.conversion_pct,
            b.avg_ticket,
            pm,
            b.canceled_count,
            b.canceled_value,
            b.returned_count,
            b.returned_value
          )
        }
      }
    }

    // Build dim_anuncio from facts
    this.db.exec(`
      INSERT OR REPLACE INTO dim_anuncio (
        anuncio_num, titulo, sku, skus, tipo_anuncio, campanha, campanhas,
        em_vendas, em_ads, em_desempenho, fontes, primeira_venda,
        ultima_venda, ultimo_periodo_ads, ultimo_periodo_desempenho, ativo
      )
      WITH keys AS (
        SELECT DISTINCT anuncio_num FROM vendas_itens WHERE anuncio_num IS NOT NULL
        UNION
        SELECT DISTINCT anuncio_num FROM ads_anuncio_periodo WHERE anuncio_num IS NOT NULL
        UNION
        SELECT DISTINCT anuncio_num FROM anuncios_desempenho WHERE anuncio_num IS NOT NULL
      ),
      v AS (
        SELECT 
          anuncio_num,
          max(produto) AS titulo_vendas,
          max(sku) AS sku,
          count(DISTINCT sku) AS skus,
          max(tipo_anuncio) AS tipo_anuncio,
          min(data) AS primeira_venda,
          max(data) AS ultima_venda
        FROM vendas_itens
        WHERE anuncio_num IS NOT NULL
        GROUP BY anuncio_num
      ),
      a AS (
        SELECT 
          anuncio_num,
          max(titulo) AS titulo_ads,
          max(campanha) AS campanha,
          count(DISTINCT campanha) AS campanhas,
          max(periodo_fim) AS ultimo_periodo_ads
        FROM ads_anuncio_periodo
        WHERE anuncio_num IS NOT NULL
        GROUP BY anuncio_num
      ),
      p AS (
        SELECT 
          anuncio_num,
          max(titulo) AS titulo_desempenho,
          max(periodo_fim) AS ultimo_periodo_desempenho,
          max(ativo) AS ativo
        FROM anuncios_desempenho
        WHERE anuncio_num IS NOT NULL
        GROUP BY anuncio_num
      )
      SELECT 
        k.anuncio_num,
        coalesce(p.titulo_desempenho, a.titulo_ads, v.titulo_vendas, 'Anúncio ' || k.anuncio_num) AS titulo,
        v.sku,
        coalesce(v.skus, 0) AS skus,
        v.tipo_anuncio,
        a.campanha,
        coalesce(a.campanhas, 0) AS campanhas,
        CASE WHEN v.anuncio_num IS NOT NULL THEN 1 ELSE 0 END AS em_vendas,
        CASE WHEN a.anuncio_num IS NOT NULL THEN 1 ELSE 0 END AS em_ads,
        CASE WHEN p.anuncio_num IS NOT NULL THEN 1 ELSE 0 END AS em_desempenho,
        (CASE WHEN v.anuncio_num IS NOT NULL THEN 1 ELSE 0 END +
         CASE WHEN a.anuncio_num IS NOT NULL THEN 1 ELSE 0 END +
         CASE WHEN p.anuncio_num IS NOT NULL THEN 1 ELSE 0 END) AS fontes,
        v.primeira_venda,
        v.ultima_venda,
        a.ultimo_periodo_ads,
        p.ultimo_periodo_desempenho,
        coalesce(p.ativo, 1) AS ativo
      FROM keys k
      LEFT JOIN v USING (anuncio_num)
      LEFT JOIN a USING (anuncio_num)
      LEFT JOIN p USING (anuncio_num);
    `)

    // Build dim_campanha from facts
    this.db.exec(`
      INSERT OR REPLACE INTO dim_campanha (
        campanha, status, orcamento_diario, roas_objetivo,
        primeira_data, ultima_data, semanas, anuncios,
        em_relatorio_semanal, em_relatorio_espaco, em_relatorio_anuncio
      )
      WITH c_names AS (
        SELECT DISTINCT campanha FROM ads_campanha_semana WHERE campanha IS NOT NULL
        UNION
        SELECT DISTINCT campanha FROM ads_campanha_espaco_semana WHERE campanha IS NOT NULL
        UNION
        SELECT DISTINCT campanha FROM ads_anuncio_periodo WHERE campanha IS NOT NULL
      ),
      s AS (
        SELECT 
          campanha,
          max(status) AS status,
          max(orcamento_diario) AS orcamento_diario,
          max(roas_objetivo) AS roas_objetivo,
          min(semana_inicio) AS min_data,
          max(semana_fim) AS max_data,
          count(DISTINCT semana_inicio) AS semanas
        FROM ads_campanha_semana
        GROUP BY campanha
      ),
      e AS (
        SELECT 
          campanha,
          min(semana_inicio) AS min_data,
          max(semana_fim) AS max_data
        FROM ads_campanha_espaco_semana
        GROUP BY campanha
      ),
      an AS (
        SELECT 
          campanha,
          count(DISTINCT anuncio_num) AS anuncios,
          min(periodo_inicio) AS min_data,
          max(periodo_fim) AS max_data
        FROM ads_anuncio_periodo
        GROUP BY campanha
      )
      SELECT 
        k.campanha,
        s.status,
        s.orcamento_diario,
        s.roas_objetivo,
        coalesce(s.min_data, e.min_data, an.min_data) AS primeira_data,
        coalesce(s.max_data, e.max_data, an.max_data) AS ultima_data,
        coalesce(s.semanas, 0) AS semanas,
        coalesce(an.anuncios, 0) AS anuncios,
        CASE WHEN s.campanha IS NOT NULL THEN 1 ELSE 0 END AS em_relatorio_semanal,
        CASE WHEN e.campanha IS NOT NULL THEN 1 ELSE 0 END AS em_relatorio_espaco,
        CASE WHEN an.campanha IS NOT NULL THEN 1 ELSE 0 END AS em_relatorio_anuncio
      FROM c_names k
      LEFT JOIN s USING (campanha)
      LEFT JOIN e USING (campanha)
      LEFT JOIN an USING (campanha);
    `)

    // Build dim_data calendar from distinct dates
    this.db.exec(`
      INSERT OR REPLACE INTO dim_data (
        data, ano, trimestre, mes_num, nome_mes, mes, semana,
        ano_iso, semana_iso, dia, dia_semana, nome_dia, fim_de_semana,
        com_venda_importada, com_conta_dia, coberto_ads_campanha,
        coberto_ads_anuncio, coberto_desempenho
      )
      WITH all_dates AS (
        SELECT DISTINCT data AS d FROM vendas_itens WHERE data IS NOT NULL
        UNION
        SELECT DISTINCT data AS d FROM conta_dia WHERE data IS NOT NULL
      )
      SELECT 
        d AS data,
        cast(strftime('%Y', d) AS integer) AS ano,
        (cast(strftime('%m', d) AS integer) - 1) / 3 + 1 AS trimestre,
        cast(strftime('%m', d) AS integer) AS mes_num,
        CASE cast(strftime('%m', d) AS integer)
          WHEN 1 THEN 'janeiro' WHEN 2 THEN 'fevereiro' WHEN 3 THEN 'março'
          WHEN 4 THEN 'abril' WHEN 5 THEN 'maio' WHEN 6 THEN 'junho'
          WHEN 7 THEN 'julho' WHEN 8 THEN 'agosto' WHEN 9 THEN 'setembro'
          WHEN 10 THEN 'outubro' WHEN 11 THEN 'novembro' ELSE 'dezembro'
        END AS nome_mes,
        strftime('%Y-%m-01', d) AS mes,
        date(d, 'weekday 0', '-6 days') AS semana,
        cast(strftime('%Y', d) AS integer) AS ano_iso,
        cast(strftime('%W', d) AS integer) AS semana_iso,
        cast(strftime('%d', d) AS integer) AS dia,
        cast(strftime('%w', d) AS integer) AS dia_semana,
        CASE cast(strftime('%w', d) AS integer)
          WHEN 0 THEN 'domingo' WHEN 1 THEN 'segunda-feira' WHEN 2 THEN 'terça-feira'
          WHEN 3 THEN 'quarta-feira' WHEN 4 THEN 'quinta-feira' WHEN 5 THEN 'sexta-feira'
          ELSE 'sábado'
        END AS nome_dia,
        CASE WHEN cast(strftime('%w', d) AS integer) IN (0, 6) THEN 1 ELSE 0 END AS fim_de_semana,
        EXISTS(SELECT 1 FROM vendas_itens v WHERE v.data = d) AS com_venda_importada,
        EXISTS(SELECT 1 FROM conta_dia c WHERE c.data = d) AS com_conta_dia,
        0 AS coberto_ads_campanha,
        0 AS coberto_ads_anuncio,
        0 AS coberto_desempenho
      FROM all_dates;
    `)

    this.syncVersion = curVersion
  }

  getCatalog(): Record<string, unknown> {
    this.ensureSynchronized()

    const tables: CatalogTable[] = [
      {
        name: 'vendas_itens',
        label: 'Vendas por item de pedido',
        grain: 'um item de um pedido',
        source: 'Relatório de Vendas (Vendas › Exportar)',
        description: 'Todos os status, inclusive cancelado e devolvido. Fato transacional.',
        rows: this.getTableRowCount('vendas_itens'),
        role: 'fato',
        date_column: 'data',
        date_from: this.getMinDate('vendas_itens', 'data'),
        date_to: this.getMaxDate('vendas_itens', 'data'),
        columns: [
          { name: 'data', type: 'DATE', kind: 'date', description: 'Data da venda', aggregation: 'data' },
          { name: 'pedido', type: 'VARCHAR', kind: 'text', description: 'Número do pedido', aggregation: 'chave' },
          { name: 'sku', type: 'VARCHAR', kind: 'text', description: 'SKU informado', aggregation: 'atributo' },
          { name: 'anuncio', type: 'VARCHAR', kind: 'text', description: 'Código do anúncio', aggregation: 'atributo' },
          { name: 'anuncio_num', type: 'VARCHAR', kind: 'text', description: 'Número do anúncio (apenas dígitos)', aggregation: 'chave' },
          { name: 'produto', type: 'VARCHAR', kind: 'text', description: 'Título no momento da venda', aggregation: 'atributo' },
          { name: 'tipo_anuncio', type: 'VARCHAR', kind: 'text', description: 'classic ou premium', aggregation: 'atributo' },
          { name: 'status', type: 'VARCHAR', kind: 'text', description: 'Status normalizado', aggregation: 'atributo' },
          { name: 'quantidade', type: 'BIGINT', kind: 'number', description: 'Unidades vendidas', aggregation: 'soma' },
          { name: 'valor_linha', type: 'DECIMAL(18,2)', kind: 'number', description: 'Faturamento bruto da linha', aggregation: 'soma' },
          { name: 'tarifa_venda', type: 'DECIMAL(18,2)', kind: 'number', description: 'Tarifa cobrada pelo marketplace', aggregation: 'soma' },
          { name: 'frete', type: 'DECIMAL(18,2)', kind: 'number', description: 'Custo de frete suportado pelo vendedor', aggregation: 'soma' },
          { name: 'repasse_ml', type: 'DECIMAL(18,2)', kind: 'number', description: 'Total líquido repassado', aggregation: 'soma' },
          { name: 'semana', type: 'DATE', kind: 'date', description: 'Início da semana (segunda-feira)', aggregation: 'data' },
          { name: 'mes', type: 'DATE', kind: 'date', description: 'Primeiro dia do mês', aggregation: 'data' },
        ],
      },
      {
        name: 'ads_campanha_semana',
        label: 'Ads por campanha e semana',
        grain: 'uma campanha numa semana',
        source: 'Relatório de Campanhas',
        description: 'Métricas semanais consolidadas por campanha de publicidade.',
        rows: this.getTableRowCount('ads_campanha_semana'),
        role: 'fato',
        date_column: 'semana_inicio',
        date_from: this.getMinDate('ads_campanha_semana', 'semana_inicio'),
        date_to: this.getMaxDate('ads_campanha_semana', 'semana_fim'),
        columns: [
          { name: 'semana_inicio', type: 'DATE', kind: 'date', description: 'Primeiro dia da semana', aggregation: 'data' },
          { name: 'semana_fim', type: 'DATE', kind: 'date', description: 'Último dia da semana', aggregation: 'data' },
          { name: 'campanha', type: 'VARCHAR', kind: 'text', description: 'Nome da campanha', aggregation: 'chave' },
          { name: 'status', type: 'VARCHAR', kind: 'text', description: 'Status na exportação', aggregation: 'atributo' },
          { name: 'orcamento_diario', type: 'DECIMAL(18,2)', kind: 'number', description: 'Orçamento diário configurado', aggregation: 'nao_somar' },
          { name: 'roas_objetivo', type: 'DOUBLE', kind: 'number', description: 'ROAS alvo configurado', aggregation: 'nao_somar' },
          { name: 'impressoes', type: 'BIGINT', kind: 'number', description: 'Impressões totais', aggregation: 'soma' },
          { name: 'cliques', type: 'BIGINT', kind: 'number', description: 'Cliques totais', aggregation: 'soma' },
          { name: 'pedidos', type: 'BIGINT', kind: 'number', description: 'Pedidos atribuídos a Ads', aggregation: 'soma' },
          { name: 'gasto', type: 'DECIMAL(18,2)', kind: 'number', description: 'Gasto em Ads', aggregation: 'soma' },
          { name: 'receita', type: 'DECIMAL(18,2)', kind: 'number', description: 'Receita atribuída a Ads', aggregation: 'soma' },
          { name: 'roas', type: 'DOUBLE', kind: 'number', description: 'Receita ÷ Gasto da linha', aggregation: 'nao_somar' },
          { name: 'acos_pct', type: 'DOUBLE', kind: 'number', description: 'Gasto ÷ Receita em %', aggregation: 'nao_somar' },
        ],
      },
      {
        name: 'ads_anuncio_periodo',
        label: 'Ads por anúncio e período',
        grain: 'um anúncio patrocinado num período',
        source: 'Relatório de Anúncios Patrocinados',
        description: 'Investimento e receita publicitária atribuída em nível de anúncio individual.',
        rows: this.getTableRowCount('ads_anuncio_periodo'),
        role: 'fato',
        date_column: 'periodo_fim',
        date_from: this.getMinDate('ads_anuncio_periodo', 'periodo_inicio'),
        date_to: this.getMaxDate('ads_anuncio_periodo', 'periodo_fim'),
        columns: [
          { name: 'periodo_inicio', type: 'DATE', kind: 'date', description: 'Início do período analisado', aggregation: 'data' },
          { name: 'periodo_fim', type: 'DATE', kind: 'date', description: 'Fim do período analisado', aggregation: 'data' },
          { name: 'campanha', type: 'VARCHAR', kind: 'text', description: 'Campanha de Ads', aggregation: 'atributo' },
          { name: 'anuncio', type: 'VARCHAR', kind: 'text', description: 'Código do anúncio', aggregation: 'atributo' },
          { name: 'anuncio_num', type: 'VARCHAR', kind: 'text', description: 'Número do anúncio (apenas dígitos)', aggregation: 'chave' },
          { name: 'titulo', type: 'VARCHAR', kind: 'text', description: 'Título do anúncio', aggregation: 'atributo' },
          { name: 'impressoes', type: 'BIGINT', kind: 'number', description: 'Impressões', aggregation: 'soma' },
          { name: 'cliques', type: 'BIGINT', kind: 'number', description: 'Cliques', aggregation: 'soma' },
          { name: 'pedidos', type: 'BIGINT', kind: 'number', description: 'Pedidos atribuídos', aggregation: 'soma' },
          { name: 'gasto', type: 'DECIMAL(18,2)', kind: 'number', description: 'Investimento em Ads', aggregation: 'soma' },
          { name: 'receita', type: 'DECIMAL(18,2)', kind: 'number', description: 'Receita atribuída direta e indireta', aggregation: 'soma' },
        ],
      },
      {
        name: 'anuncios_desempenho',
        label: 'Desempenho das publicações',
        grain: 'um anúncio e variação num período',
        source: 'Métricas de Desempenho das Publicações',
        description: 'Tráfego orgânico/total, conversão, compradores e opiniões por publicação.',
        rows: this.getTableRowCount('anuncios_desempenho'),
        role: 'fato',
        date_column: 'periodo_fim',
        date_from: this.getMinDate('anuncios_desempenho', 'periodo_inicio'),
        date_to: this.getMaxDate('anuncios_desempenho', 'periodo_fim'),
        columns: [
          { name: 'periodo_inicio', type: 'DATE', kind: 'date', description: 'Início do período', aggregation: 'data' },
          { name: 'periodo_fim', type: 'DATE', kind: 'date', description: 'Fim do período', aggregation: 'data' },
          { name: 'anuncio', type: 'VARCHAR', kind: 'text', description: 'Código do anúncio', aggregation: 'atributo' },
          { name: 'anuncio_num', type: 'VARCHAR', kind: 'text', description: 'Número do anúncio (chave)', aggregation: 'chave' },
          { name: 'titulo', type: 'VARCHAR', kind: 'text', description: 'Título do anúncio', aggregation: 'atributo' },
          { name: 'sku', type: 'VARCHAR', kind: 'text', description: 'SKU vinculado', aggregation: 'atributo' },
          { name: 'status', type: 'VARCHAR', kind: 'text', description: 'Status da publicação', aggregation: 'atributo' },
          { name: 'ativo', type: 'BOOLEAN', kind: 'bool', description: 'Anúncio ativo', aggregation: 'atributo' },
          { name: 'visitas_unicas', type: 'BIGINT', kind: 'number', description: 'Visitas únicas recebidas', aggregation: 'soma' },
          { name: 'vendas', type: 'BIGINT', kind: 'number', description: 'Vendas registradas', aggregation: 'soma' },
          { name: 'compradores', type: 'BIGINT', kind: 'number', description: 'Compradores únicos', aggregation: 'nao_somar' },
          { name: 'vendas_brutas', type: 'DECIMAL(18,2)', kind: 'number', description: 'Faturamento bruto da publicação', aggregation: 'soma' },
          { name: 'conversao_vendas_pct', type: 'DOUBLE', kind: 'number', description: 'Conversão em vendas %', aggregation: 'nao_somar' },
        ],
      },
      {
        name: 'dim_anuncio',
        label: 'Dimensão Anúncio',
        grain: 'um anúncio (anuncio_num)',
        source: 'Modelo dimensional derivado',
        description: 'Contexto consolidado de cada anúncio presente em vendas, Ads e desempenho.',
        rows: this.getTableRowCount('dim_anuncio'),
        role: 'dimensao',
        date_column: null,
        date_from: null,
        date_to: null,
        columns: [
          { name: 'anuncio_num', type: 'VARCHAR', kind: 'text', description: 'Chave primária do anúncio', aggregation: 'chave' },
          { name: 'titulo', type: 'VARCHAR', kind: 'text', description: 'Título mais recente', aggregation: 'atributo' },
          { name: 'sku', type: 'VARCHAR', kind: 'text', description: 'SKU associado', aggregation: 'atributo' },
          { name: 'tipo_anuncio', type: 'VARCHAR', kind: 'text', description: 'Tipo clássico ou premium', aggregation: 'atributo' },
          { name: 'campanha', type: 'VARCHAR', kind: 'text', description: 'Campanha de Ads mais recente', aggregation: 'atributo' },
          { name: 'em_vendas', type: 'BOOLEAN', kind: 'bool', description: 'Presente no relatório de vendas', aggregation: 'atributo' },
          { name: 'em_ads', type: 'BOOLEAN', kind: 'bool', description: 'Presente no relatório de Ads', aggregation: 'atributo' },
          { name: 'em_desempenho', type: 'BOOLEAN', kind: 'bool', description: 'Presente no relatório de desempenho', aggregation: 'atributo' },
          { name: 'fontes', type: 'BIGINT', kind: 'number', description: 'Número de relatórios em que aparece (1 a 3)', aggregation: 'atributo' },
          { name: 'primeira_venda', type: 'DATE', kind: 'date', description: 'Data da primeira venda', aggregation: 'data' },
          { name: 'ultima_venda', type: 'DATE', kind: 'date', description: 'Data da venda mais recente', aggregation: 'data' },
        ],
      },
      {
        name: 'dim_campanha',
        label: 'Dimensão Campanha',
        grain: 'uma campanha (nome)',
        source: 'Modelo dimensional derivado',
        description: 'Contexto e atributos de cada campanha publicitária gerenciada.',
        rows: this.getTableRowCount('dim_campanha'),
        role: 'dimensao',
        date_column: null,
        date_from: null,
        date_to: null,
        columns: [
          { name: 'campanha', type: 'VARCHAR', kind: 'text', description: 'Nome da campanha (chave)', aggregation: 'chave' },
          { name: 'status', type: 'VARCHAR', kind: 'text', description: 'Status operacional mais recente', aggregation: 'atributo' },
          { name: 'orcamento_diario', type: 'DECIMAL(18,2)', kind: 'number', description: 'Orçamento diário', aggregation: 'nao_somar' },
          { name: 'roas_objetivo', type: 'DOUBLE', kind: 'number', description: 'ROAS objetivo configurado', aggregation: 'nao_somar' },
          { name: 'semanas', type: 'BIGINT', kind: 'number', description: 'Semanas registradas', aggregation: 'atributo' },
          { name: 'anuncios', type: 'BIGINT', kind: 'number', description: 'Anúncios vinculados', aggregation: 'atributo' },
        ],
      },
      {
        name: 'dim_data',
        label: 'Dimensão Calendário',
        grain: 'um dia (data)',
        source: 'Modelo dimensional derivado',
        description: 'Calendário de referência temporal com feriados e atributos de data conformados.',
        rows: this.getTableRowCount('dim_data'),
        role: 'dimensao',
        date_column: 'data',
        date_from: this.getMinDate('dim_data', 'data'),
        date_to: this.getMaxDate('dim_data', 'data'),
        columns: [
          { name: 'data', type: 'DATE', kind: 'date', description: 'Data (chave)', aggregation: 'chave' },
          { name: 'ano', type: 'BIGINT', kind: 'number', description: 'Ano civil', aggregation: 'atributo' },
          { name: 'trimestre', type: 'BIGINT', kind: 'number', description: 'Trimestre do ano (1 a 4)', aggregation: 'atributo' },
          { name: 'mes_num', type: 'BIGINT', kind: 'number', description: 'Mês numérico (1 a 12)', aggregation: 'atributo' },
          { name: 'nome_mes', type: 'VARCHAR', kind: 'text', description: 'Nome do mês em português', aggregation: 'atributo' },
          { name: 'dia_semana', type: 'BIGINT', kind: 'number', description: 'Dia da semana (0=Dom, 1=Seg...)', aggregation: 'atributo' },
          { name: 'nome_dia', type: 'VARCHAR', kind: 'text', description: 'Nome do dia da semana', aggregation: 'atributo' },
          { name: 'fim_de_semana', type: 'BOOLEAN', kind: 'bool', description: 'É sábado ou domingo', aggregation: 'atributo' },
          { name: 'com_venda_importada', type: 'BOOLEAN', kind: 'bool', description: 'Possui vendas registradas nesta data', aggregation: 'atributo' },
        ],
      },
    ]

    return {
      tables,
      templates: TEMPLATES,
      limits: {
        default_rows: 1000,
        max_rows: 50000,
        max_chars: 20000,
        timeout_seconds: 10,
        profile_rows: 50000,
      },
      data_as_of: this.getMaxDate('vendas_itens', 'data'),
      data_version: `sqlite-v${this.syncVersion}`,
    }
  }

  private getTableRowCount(table: string): number {
    try {
      const row = this.db.prepare(`SELECT count(*) as count FROM ${table}`).get() as { count: number } | undefined
      return Number(row?.count ?? 0)
    } catch {
      return 0
    }
  }

  private getMinDate(table: string, col: string): string | null {
    try {
      const row = this.db.prepare(`SELECT min(${col}) as val FROM ${table}`).get() as { val: string | null } | undefined
      return row?.val ?? null
    } catch {
      return null
    }
  }

  private getMaxDate(table: string, col: string): string | null {
    try {
      const row = this.db.prepare(`SELECT max(${col}) as val FROM ${table}`).get() as { val: string | null } | undefined
      return row?.val ?? null
    } catch {
      return null
    }
  }

  executeQuery(sqlText: string, limitArg?: number): QueryResult {
    this.ensureSynchronized()

    const rawSql = sqlText.trim()
    if (!rawSql) {
      throw new Error('A consulta SQL não pode ser vazia.')
    }

    // Safety checks: only read-only queries (SELECT or WITH)
    const normalized = rawSql.replace(/\/\*[\s\S]*?\*\/|--.*$/gm, '').trim()
    if (!/^(SELECT|WITH)\b/i.test(normalized)) {
      throw new Error('Apenas instruções de leitura (SELECT ou WITH ... SELECT) são permitidas no Laboratório.')
    }

    if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX)\b/i.test(normalized)) {
      throw new Error('Comandos de escrita, modificação ou configuração de esquema são estritamente bloqueados.')
    }

    const limit = Math.max(1, Math.min(limitArg ?? 1000, 50000))
    let finalSql = rawSql

    // If query doesn't end with a LIMIT, append it safely
    if (!/\bLIMIT\s+\d+/i.test(finalSql)) {
      finalSql = `${finalSql} LIMIT ${limit + 1}`
    }

    const stmt = this.db.prepare(finalSql)
    const rawRows = stmt.all() as Record<string, unknown>[]

    const truncated = rawRows.length > limit
    const displayRows = truncated ? rawRows.slice(0, limit) : rawRows

    let columns: Array<{ name: string; type: string; kind: ColumnKind }> = []
    let cellsTruncated = 0

    // Retrieve column definitions from prepared statement metadata (available even with 0 rows)
    const rawStmtCols =
      typeof (stmt as unknown as { columns?: () => Array<{ name: string; column?: string; type?: string }> }).columns === 'function'
        ? (stmt as unknown as { columns: () => Array<{ name: string; column?: string; type?: string }> }).columns()
        : []

    if (rawStmtCols.length > 0) {
      columns = rawStmtCols.map((colDef) => {
        const name = colDef.name || colDef.column || ''
        const typeStr = (colDef.type || 'VARCHAR').toUpperCase()
        let kind: ColumnKind = 'text'
        if (
          /INT|REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL/i.test(typeStr) ||
          /(count|sum|avg|ticket|pct|gasto|receita|roas|acos|cpc|ctr|cvr|unidades|pedidos|ranking|linha_num|total)/i.test(name)
        ) {
          kind = 'number'
        } else if (/DATE|TIME/i.test(typeStr) || /(data|dia|semana|mes|periodo)/i.test(name)) {
          kind = 'date'
        } else if (/BOOL/i.test(typeStr)) {
          kind = 'bool'
        }
        return { name, type: typeStr, kind }
      })
    } else if (displayRows.length > 0) {
      const first = displayRows[0]
      columns = Object.keys(first).map((key) => {
        const val = first[key]
        let kind: ColumnKind = 'text'
        let type = 'VARCHAR'
        if (typeof val === 'number') {
          kind = 'number'
          type = Number.isInteger(val) ? 'BIGINT' : 'DOUBLE'
        } else if (typeof val === 'boolean') {
          kind = 'bool'
          type = 'BOOLEAN'
        } else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
          kind = 'date'
          type = 'DATE'
        }
        return { name: key, type, kind }
      })
    }

    const formattedRows: Array<Array<string | number | boolean | null>> = displayRows.map((r) =>
      columns.map((c) => {
        let v = r[c.name]
        if (v === undefined) v = null
        if (typeof v === 'string' && v.length > 2000) {
          v = v.slice(0, 2000)
          cellsTruncated += 1
        }
        return v as string | number | boolean | null
      })
    )

    const fingerprint = crypto.createHash('sha256').update(`${rawSql}|v${this.syncVersion}`).digest('hex').slice(0, 16)

    return {
      columns,
      rows: formattedRows,
      row_count: formattedRows.length,
      total_rows: truncated ? null : formattedRows.length,
      truncated,
      cells_truncated: cellsTruncated,
      limit,
      fingerprint,
      data_version: `sqlite-v${this.syncVersion}`,
      calculated_at: new Date().toISOString(),
      run_id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    }
  }

  profileQuery(sqlText: string): Record<string, unknown> {
    const res = this.executeQuery(sqlText, 50000)
    const nRows = res.rows.length

    const columns = res.columns.map((col, idx) => {
      const vals = res.rows.map((r) => r[idx])
      const missing = vals.filter((v) => v === null || v === undefined).length
      const nonNulls = vals.filter((v) => v !== null && v !== undefined)
      const distinctSet = new Set(nonNulls.map(String))

      let min: number | string | null = null
      let max: number | string | null = null
      let mean: number | null = null
      let median: number | null = null
      let zeros = 0
      let negatives = 0

      if (col.kind === 'number') {
        const nums = nonNulls.map(Number).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b)
        if (nums.length > 0) {
          min = nums[0]
          max = nums[nums.length - 1]
          const sum = nums.reduce((s, x) => s + x, 0)
          mean = Number((sum / nums.length).toFixed(4))
          const mid = Math.floor(nums.length / 2)
          median = nums.length % 2 === 0 ? Number(((nums[mid - 1] + nums[mid]) / 2).toFixed(4)) : nums[mid]
          zeros = nums.filter((x) => x === 0).length
          negatives = nums.filter((x) => x < 0).length
        }
      } else if (col.kind === 'date') {
        const sortedDates = nonNulls.map(String).sort()
        if (sortedDates.length > 0) {
          min = sortedDates[0]
          max = sortedDates[sortedDates.length - 1]
        }
      }

      return {
        name: col.name,
        kind: col.kind,
        type: col.type,
        n: nRows,
        missing,
        missing_pct: nRows > 0 ? Number(((missing / nRows) * 100).toFixed(2)) : 0,
        distinct: distinctSet.size,
        min,
        max,
        mean,
        median,
        zeros,
        negatives,
      }
    })

    return {
      status: nRows > 0 ? 'ok' : 'insufficient_history',
      rows: nRows,
      fingerprint: res.fingerprint,
      calculated_at: res.calculated_at,
      columns,
      correlations: { pairs: [], min_reliable_rows: 30 },
      quality: {
        duplicate_rows: 0,
        constant_columns: columns.filter((c) => c.distinct <= 1).map((c) => c.name),
        empty_columns: columns.filter((c) => c.missing === nRows).map((c) => c.name),
        high_missing_columns: columns.filter((c) => c.missing_pct > 50).map((c) => c.name),
      },
      warnings: nRows === 0 ? ['A consulta não retornou linhas para análise de perfil.'] : [],
      notes: [`Perfil estatístico gerado a partir de ${nRows} registros.`],
    }
  }

  exportCsv(sqlText: string): string {
    const res = this.executeQuery(sqlText, 50000)
    const headerLines = [
      `# Consulta: ${sqlText.replace(/\r?\n/g, ' ')}`,
      `# Dados até: ${this.getMaxDate('vendas_itens', 'data') ?? 'N/A'}`,
      `# Impressão digital: ${res.fingerprint}`,
      `# Versão: ${res.data_version}`,
    ]

    const colNames = res.columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(';')
    const dataLines = res.rows.map((row) =>
      row
        .map((cell) => {
          if (cell === null || cell === undefined) return ''
          if (typeof cell === 'number') return String(cell).replace('.', ',')
          if (typeof cell === 'boolean') return cell ? 'sim' : 'não'
          const s = String(cell).replace(/"/g, '""')
          // Neutralize Excel/CSV formula injection
          if (/^[=+\-@]/.test(s)) return `"'${s}"`
          return `"${s}"`
        })
        .join(';')
    )

    // UTF-8 BOM + metadata + CSV
    return `\uFEFF${headerLines.join('\n')}\n${colNames}\n${dataLines.join('\n')}`
  }
}

export const labSqlEngine = new LabSqlEngine()
