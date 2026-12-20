import { useDeferredValue, useMemo, useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react'
import { api } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import {
  decimalSign,
  escapeHtml,
  formatDateTime,
  formatInteger,
  formatMoney,
  formatPercent,
} from '../../lib/format'
import {
  Callout,
  DataStateBadge,
  EmptyState,
  MetricCard,
  Money,
  Percent,
  SectionHeading,
  Skeleton,
  SourceNote,
  StatusPill,
} from '../../design-system/primitives'
import { SkuDetailDrawer } from './SkuDetailDrawer'
import { usePeriod } from '../period/usePeriod'
import { CreateGrowthActionModal } from '../growth/CreateGrowthActionModal'
import type { GrowthActionDraft } from '../growth/types'
import {
  SIGNAL_META,
  SIGNAL_ORDER,
  originLabel,
  originShortLabel,
} from './signals'
import {
  skuPortfolioSchema,
  type SkuPortfolioItem,
  type SkuPortfolioResponse,
  type SkuSignal,
  type SkuTotals,
} from './schema'
import './SkuPortfolio.css'
// Estilos de outras telas que este arquivo reaproveita (declarados aqui: cada tela baixa só o CSS que usa).
import '../ads/AdvertisingView.css'
import '../planning/PlanningView.css'

import { C } from '../../lib/chartTheme'
const PAGE_SIZE = 25

type FilterOption = 'all' | SkuSignal | 'missing_cogs' | 'stock_risk' | 'promo_ready' | 'fix_conversion' | 'scale'
type SourceFilterOption = 'all' | 'crossed' | 'top_sales' | 'listings' | 'ads' | 'sales' | 'promo'
type SortOption = 'attention' | 'contribution' | 'revenue' | 'margin' | 'ads_dependence' | 'ads_spend' | 'stock' | 'visits' | 'conversion' | 'sku'
type OrderOption = 'asc' | 'desc'

const SOURCE_FILTERS: Array<{ id: SourceFilterOption; label: string; countKey?: keyof SkuTotals }> = [
  { id: 'all', label: 'Todas fontes', countKey: 'sku_count' },
  { id: 'crossed', label: 'Cruzados (2+)', countKey: 'crossed_count' },
  { id: 'top_sales', label: 'Top Vendas', countKey: 'with_stock_count' },
  { id: 'listings', label: 'Publicações', countKey: 'with_visits_count' },
  { id: 'ads', label: 'Product Ads', countKey: 'with_ads_count' },
  { id: 'sales', label: 'Vendas BR', countKey: 'with_sales_count' },
  { id: 'promo', label: 'Promoções ML', countKey: 'promo_eligible_count' },
]

function sourceTagClass(origin: string): string {
  if (origin === 'ml_ads') return 'sku-source-tag sku-source-tag--ads'
  if (origin === 'ml_top_sales') return 'sku-source-tag sku-source-tag--top'
  if (origin === 'ml_listing_performance') return 'sku-source-tag sku-source-tag--pub'
  return 'sku-source-tag'
}

const SCENARIO_FILTERS: Array<{ id: FilterOption; label: string; countKey: keyof SkuTotals; tone: string }> = [
  { id: 'missing_cogs', label: 'Sem CMV', countKey: 'missing_cogs_count', tone: 'warning' },
  { id: 'stock_risk', label: 'Risco estoque', countKey: 'stockout_risk_count', tone: 'negative' },
  { id: 'fix_conversion', label: 'Baixa conversão', countKey: 'fix_conversion_count', tone: 'warning' },
  { id: 'promo_ready', label: 'Promoção sugerida', countKey: 'promo_eligible_count', tone: 'info' },
  { id: 'scale', label: 'Escalar', countKey: 'scale_count', tone: 'positive' },
]

function buildSkuActionDraft(item: SkuPortfolioItem): GrowthActionDraft {
  if (item.scenario === 'stock_risk') {
    return {
      title: `Repor estoque de ${item.sku}`,
      hypothesis: `Repor estoque antes da ruptura mantém relevância e protege o faturamento de ${item.sku}.`,
      lever: 'estoque',
      priority: 'alta',
      target_type: 'sku',
      target_id: item.sku,
      target_label: item.display_name,
      metric_key: 'stock_days',
      metric_label: 'Cobertura de estoque (dias)',
      metric_unit: 'days',
      direction: 'higher',
    }
  }
  if (item.scenario === 'cut_ads' || item.signal === 'post_ads_deficit') {
    return {
      title: `Conter ACOS de Ads em ${item.sku}`,
      hypothesis: `Baixar o gasto de mídia de ${item.sku} para dentro da margem pré-Ads devolve contribuição positiva.`,
      lever: 'ads',
      priority: 'alta',
      target_type: 'sku',
      target_id: item.sku,
      target_label: item.display_name,
      metric_key: 'acos',
      metric_label: 'ACOS (%)',
      metric_unit: 'percent',
      direction: 'lower',
    }
  }
  if (item.scenario === 'fix_conversion') {
    return {
      title: `Melhorar conversão de ${item.sku}`,
      hypothesis: `Ajustar capa, título e ficha técnica eleva a conversão sobre as visitas já captadas.`,
      lever: 'cadastro',
      priority: 'media',
      target_type: 'sku',
      target_id: item.sku,
      target_label: item.display_name,
      metric_key: 'conversion_rate',
      metric_label: 'Taxa de conversão (%)',
      metric_unit: 'percent',
      direction: 'higher',
    }
  }
  if (item.promo_eligible) {
    return {
      title: `Testar promoção em ${item.sku}`,
      hypothesis: `Participar da promoção sugerida aumenta o giro preservando margem líquida.`,
      lever: 'promocao',
      priority: 'baixa',
      target_type: 'sku',
      target_id: item.sku,
      target_label: item.display_name,
      metric_key: 'units_sold',
      metric_label: 'Unidades vendidas',
      metric_unit: 'count',
      direction: 'higher',
    }
  }
  return {
    title: `Otimizar resultado de ${item.sku}`,
    hypothesis: `Ajustar preço, mídia ou oferta em ${item.sku} para expandir receita líquida com margem.`,
    lever: 'orcamento',
    priority: 'media',
    target_type: 'sku',
    target_id: item.sku,
    target_label: item.display_name,
    metric_key: 'net_revenue',
    metric_label: 'Receita líquida (R$)',
    metric_unit: 'currency',
    direction: 'higher',
  }
}

function riskPoint(item: SkuPortfolioItem) {
  if (item.ads_revenue_share_percent == null || item.contribution_margin_percent == null) {
    return null
  }
  return {
    sku: item.sku,
    displayName: item.display_name,
    signal: item.signal,
    adsShare: item.ads_revenue_share_percent,
    margin: item.contribution_margin_percent,
    revenue: item.net_revenue,
    contribution: item.contribution_after_ads,
    spend: item.ads_spend,
  }
}

type RiskPoint = NonNullable<ReturnType<typeof riskPoint>>

function riskMapOption(items: SkuPortfolioItem[], currency: string) {
  const points = items.map(riskPoint).filter((point): point is RiskPoint => point !== null)
  const colors: Record<SkuSignal, string> = {
    pre_ads_deficit: C.redStrong,
    post_ads_deficit: C.red,
    break_even: C.amberStrong,
    no_media: C.n500,
    profitable: C.greenStrong,
  }
  const series = SIGNAL_ORDER.map((signal) => ({
    name: SIGNAL_META[signal].shortLabel,
    type: 'scatter',
    data: points
      .filter((point) => point.signal === signal)
      .map((point) => ({
        value: [Number(point.adsShare), Number(point.margin)],
        raw: point,
      })),
    symbolSize: 15,
    itemStyle: { color: colors[signal], borderColor: C.white, borderWidth: 1.5 },
    emphasis: { scale: 1.45 },
  }))

  return {
    tooltip: {
      trigger: 'item',
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input[0] : input
        const raw = (params as { data?: { raw?: RiskPoint } })?.data?.raw
        if (!raw) return ''
        return [
          `<strong>${escapeHtml(raw.sku)}</strong>`,
          escapeHtml(raw.displayName),
          `Receita líquida: ${formatMoney(raw.revenue, currency)}`,
          `Contribuição pós-Ads: ${formatMoney(raw.contribution, currency)}`,
          `Dependência de Ads: ${formatPercent(raw.adsShare)}`,
          `Margem pós-Ads: ${formatPercent(raw.margin)}`,
        ].join('<br/>')
      },
    },
    legend: {
      bottom: 0,
      itemWidth: 9,
      itemHeight: 9,
      textStyle: { color: C.n500, fontSize: 12 },
    },
    grid: { left: 12, right: 20, top: 18, bottom: 48, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'Dependência de Ads',
      nameLocation: 'middle',
      nameGap: 26,
      nameTextStyle: { color: C.n400, fontSize: 12 },
      min: 0,
      axisLabel: { color: C.n400, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    yAxis: {
      type: 'value',
      name: 'Margem pós-Ads',
      nameTextStyle: { color: C.n400, fontSize: 12 },
      axisLabel: { color: C.n400, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    series: [
      ...series,
      {
        name: 'Referência',
        type: 'scatter',
        data: [],
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: C.n400, type: 'dashed' },
          label: {
            formatter: 'margem zero',
            position: 'insideEndTop',
            color: C.n500,
            fontSize: 12,
          },
          data: [{ yAxis: 0 }],
        },
      },
    ],
  }
}

function tacosVsMarginPoint(item: SkuPortfolioItem) {
  if (item.tacos_percent == null || item.contribution_margin_percent == null) {
    return null
  }
  return {
    sku: item.sku,
    displayName: item.display_name,
    signal: item.signal,
    tacos: item.tacos_percent,
    margin: item.contribution_margin_percent,
    revenue: item.net_revenue,
    contribution: item.contribution_after_ads,
    spend: item.ads_spend,
  }
}

type TacosPoint = NonNullable<ReturnType<typeof tacosVsMarginPoint>>

function tacosVsMarginMapOption(items: SkuPortfolioItem[], currency: string) {
  const points = items.map(tacosVsMarginPoint).filter((point): point is TacosPoint => point !== null)
  const colors: Record<SkuSignal, string> = {
    pre_ads_deficit: C.redStrong,
    post_ads_deficit: C.red,
    break_even: C.amberStrong,
    no_media: C.n500,
    profitable: C.greenStrong,
  }
  const series = SIGNAL_ORDER.map((signal) => ({
    name: SIGNAL_META[signal].shortLabel,
    type: 'scatter',
    data: points
      .filter((point) => point.signal === signal)
      .map((point) => ({
        value: [Number(point.tacos), Number(point.margin)],
        raw: point,
      })),
    symbolSize: 15,
    itemStyle: { color: colors[signal], borderColor: C.white, borderWidth: 1.5 },
    emphasis: { scale: 1.45 },
  }))

  return {
    tooltip: {
      trigger: 'item',
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
      formatter: (input: unknown) => {
        const params = Array.isArray(input) ? input[0] : input
        const raw = (params as { data?: { raw?: TacosPoint } })?.data?.raw
        if (!raw) return ''
        return [
          `<strong>${escapeHtml(raw.sku)}</strong>`,
          escapeHtml(raw.displayName),
          `Receita líquida: ${formatMoney(raw.revenue, currency)}`,
          `Gasto em Ads: ${formatMoney(raw.spend, currency)}`,
          `TACOS: ${formatPercent(raw.tacos)}`,
          `Margem de Contribuição: ${formatPercent(raw.margin)}`,
        ].join('<br/>')
      },
    },
    legend: {
      bottom: 0,
      itemWidth: 9,
      itemHeight: 9,
      textStyle: { color: C.n500, fontSize: 12 },
    },
    grid: { left: 12, right: 20, top: 18, bottom: 48, containLabel: true },
    xAxis: {
      type: 'value',
      name: 'TACOS (%)',
      nameLocation: 'middle',
      nameGap: 26,
      nameTextStyle: { color: C.n400, fontSize: 12 },
      min: 0,
      axisLabel: { color: C.n400, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    yAxis: {
      type: 'value',
      name: 'Margem de Contribuição (%)',
      nameLocation: 'middle',
      nameGap: 40,
      nameTextStyle: { color: C.n400, fontSize: 12 },
      axisLabel: { color: C.n400, fontSize: 12, formatter: '{value}%' },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    series: [
      ...series,
      {
        name: 'Margem Zero',
        type: 'scatter',
        data: [],
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: C.n400, type: 'dashed' },
          label: {
            formatter: 'margem zero',
            position: 'insideEndTop',
            color: C.n500,
            fontSize: 12,
          },
          data: [{ yAxis: 0 }],
        },
      },
    ],
  }
}


function signalCount(totals: SkuTotals, signal: SkuSignal): number {
  return totals.signals[signal] ?? 0
}

function SortHeader({
  label,
  field,
  sort,
  order,
  onSort,
  align = 'left',
}: {
  label: string
  field: SortOption
  sort: SortOption
  order: OrderOption
  onSort: (field: SortOption) => void
  align?: 'left' | 'right'
}) {
  const active = sort === field
  const Icon = active ? (order === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown
  return (
    <th aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className={`sku-sort ${active ? 'is-active' : ''} sku-sort--${align}`}
        onClick={(event) => {
          event.stopPropagation()
          onSort(field)
        }}
      >
        {align === 'right' && <Icon size={12} aria-hidden="true" />}
        <span>{label}</span>
        {align === 'left' && <Icon size={12} aria-hidden="true" />}
      </button>
    </th>
  )
}

function QualityPanel({ data }: { data: SkuPortfolioResponse }) {
  const { quality } = data
  return (
    <details className="sku-quality">
      <summary>
        <AlertTriangle size={14} aria-hidden="true" />
        <span>Qualidade e limitações</span>
        <span className="sku-quality__count">{quality.notes.length} observações</span>
      </summary>
      <div className="sku-quality__body">
        <ul>
          {quality.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <div className="sku-quality__counters">
          <span>Sem SKU<strong>{formatInteger(quality.records_without_sku)}</strong></span>
          <span>Sem ad_id<strong>{formatInteger(quality.records_without_ad_id)}</strong></span>
          <span>ad_id duplicado<strong>{formatInteger(quality.duplicate_ad_ids.length)}</strong></span>
          <span>Moeda mista<strong>{quality.mixed_currency ? 'Sim' : 'Não'}</strong></span>
          <span>Catálogo<strong>v{data.context.metric_catalog_version}</strong></span>
        </div>
      </div>
    </details>
  )
}

export function SkuPortfolioView({
  openCreate,
  onOpenAnalysis,
  onNavigate,
}: {
  openCreate: () => void
  onOpenAnalysis: (analysisId: string) => void
  onNavigate?: (view: string) => void
}) {
  const period = usePeriod()
  const [skuTab, setSkuTab] = useState<'overview' | 'supplier'>('overview')
  const [searchInput, setSearchInput] = useState('')
  const deferredSearch = useDeferredValue(searchInput)
  const [signal, setSignal] = useState<FilterOption>('all')
  const [sourceFilter, setSourceFilter] = useState<SourceFilterOption>('all')
  const [sort, setSort] = useState<SortOption>('attention')
  const [order, setOrder] = useState<OrderOption>('desc')
  const [page, setPage] = useState(1)
  const [selectedSku, setSelectedSku] = useState<string | null>(null)
  const [actionDraft, setActionDraft] = useState<GrowthActionDraft | null>(null)

  const params = useMemo(() => {
    const query = new URLSearchParams({
      sort,
      order,
      page: String(page),
      page_size: String(PAGE_SIZE),
    })
    const term = deferredSearch.trim()
    if (term) query.set('search', term)
    if (signal !== 'all') query.set('signal', signal)
    if (sourceFilter !== 'all') query.set('source', sourceFilter)
    if (period.from) query.set('period_from', period.from)
    if (period.to) query.set('period_to', period.to)
    return query
  }, [deferredSearch, order, page, period.from, period.to, signal, sort, sourceFilter])

  const portfolio = useQuery({
    queryKey: ['skus', 'portfolio', params.toString()],
    queryFn: async () => {
      const response = await api<unknown>(`/api/v1/skus/portfolio?${params.toString()}`)
      return skuPortfolioSchema.parse(response)
    },
  })

  const data = portfolio.data
  const currency = data?.context.currency_code ?? 'BRL'

  const handleSort = (field: SortOption) => {
    if (field === sort) {
      setOrder((current) => (current === 'desc' ? 'asc' : 'desc'))
    } else {
      setSort(field)
      setOrder(field === 'sku' ? 'asc' : 'desc')
    }
    setPage(1)
  }

  const handleSignal = (value: FilterOption) => {
    setSignal(value)
    setPage(1)
  }

  const exportPage = () => {
    if (!data) return
    const rows: unknown[][] = [
      ['Central de SKUs'],
      ['Gerado em', new Date().toISOString()],
      ['Período', data.context.period.label],
      ['Moeda', data.context.currency_code ?? 'não declarada'],
      ['Origem', originLabel(data.context.data_origin)],
      ['Cobertura', data.context.coverage_status],
      ['Dados até', data.context.data_as_of ?? 'não declarado'],
      ['Nota', 'Valores declarados nas análises operacionais; não são receita mensal conciliada.'],
      [],
      [
        'SKU',
        'Produto',
        'Sinal',
        'Classe ABC (receita)',
        '% da receita na curva',
        'Classe ABC (unidades)',
        'Unidades',
        'Receita líquida',
        'Vendas brutas publicações',
        'Contribuição pós-Ads',
        'Margem pós-Ads (%)',
        'Saldo antes CMV',
        'Gasto em Ads',
        'ACOS (%)',
        'TACOS (%)',
        'Dependência de Ads (%)',
        'Receita atribuída a Ads',
        'Estoque (Top Vendas)',
        'Cobertura (dias)',
        'Visitas',
        'Conversão (%)',
        'Variação Conv. (p.p.)',
        'Capacidade de mídia',
        'Gasto acima da capacidade',
        'Campanhas',
        'Anúncios',
        'Fontes vinculadas',
        'Atualizado em',
      ],
      ...data.items.map((item) => [
        item.sku,
        item.display_name,
        SIGNAL_META[item.signal].label,
        item.abc_revenue_class ?? 'fora da curva',
        item.abc_revenue_share_percent,
        item.abc_units_class ?? 'fora da curva',
        item.units_sold,
        item.net_revenue,
        item.listing_gross ?? null,
        item.contribution_after_ads,
        item.contribution_margin_percent,
        item.balance_before_cogs ?? null,
        item.ads_spend,
        item.acos_percent,
        item.tacos_percent,
        item.ads_revenue_share_percent,
        item.ads_revenue,
        item.stock ?? null,
        item.stock_days ?? null,
        item.visits ?? null,
        item.conversion_percent ?? null,
        item.conversion_delta_pp ?? null,
        item.break_even_spend,
        item.spend_above_break_even,
        item.campaigns.join(' | '),
        item.ad_ids.join(' | '),
        item.data_origins.map(originShortLabel).join(' | '),
        item.last_updated_at,
      ]),
    ]
    downloadCsv(rows, `central-skus-${new Date().toISOString().slice(0, 10)}.csv`)
  }

  return (
    <div className="content sku-view">
      <section className="sku-hero">
        <div className="sku-hero__copy">
          <div className="sku-hero__title">
            <h2>Produtos e SKUs</h2>
            <span className="ads-ml-pill" title="Mercado Livre">ML</span>
          </div>
          <p>
            Vendas BR, Top Vendas (estoque), Desempenho das Publicações (visitas e conversão), Product Ads e Promoções cruzados por SKU.
          </p>
        </div>
        <div className="sku-hero__actions">
          {onNavigate && (
            <button type="button" className="secondary-button" onClick={() => onNavigate('growth')}>
              Ações de Growth
            </button>
          )}
          {onNavigate && (
            <button type="button" className="secondary-button" onClick={() => onNavigate('planning')}>
              Custos / CMV
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={exportPage}
            disabled={!data?.items.length}
          >
            <Download size={14} /> Exportar
          </button>
          <button type="button" className="primary-button" onClick={() => setActionDraft({})}>
            <Plus size={15} /> Nova ação
          </button>
        </div>
      </section>

      <div className="plan-tabs" role="tablist" aria-label="Abas de produtos">
        <button
          type="button"
          className={skuTab === 'overview' ? 'is-active' : ''}
          onClick={() => setSkuTab('overview')}
        >
          Visão geral
        </button>
        <button
          type="button"
          className={skuTab === 'supplier' ? 'is-active' : ''}
          onClick={() => setSkuTab('supplier')}
        >
          Custo por fornecedor
        </button>
      </div>

      {skuTab === 'supplier' && (
        <section className="sku-panel">
          <SectionHeading
            eyebrow="Custos e fornecedores"
            title="Cobertura de CMV por SKU"
            description="Complete o custo unitário (COGS) em Custos gerais ou importe uma planilha de custos por SKU para liberar margem real completa."
            actions={
              onNavigate && (
                <button type="button" className="primary-button" onClick={() => onNavigate('planning')}>
                  Ir para Custos gerais →
                </button>
              )
            }
          />
        </section>
      )}

      {portfolio.isLoading && (
        <section className="sku-panel" aria-busy="true">
          <Skeleton lines={2} />
          <Skeleton lines={4} />
        </section>
      )}

      {portfolio.isError && (
        <Callout tone="negative" title="Não foi possível carregar o portfólio">
          <p>{portfolio.error instanceof Error ? portfolio.error.message : 'Falha desconhecida.'}</p>
          <button type="button" className="secondary-button" onClick={() => portfolio.refetch()}>
            <RefreshCw size={14} /> Tentar novamente
          </button>
        </Callout>
      )}

      {data && data.totals.sku_count === 0 && (
        <section className="sku-panel">
          <EmptyState
            title="Nenhum SKU encontrado nos relatórios importados"
            description="Importe Vendas BR, Top Vendas, Desempenho das Publicações ou Product Ads para cruzar receita, estoque, visitas, conversão e margem por SKU no período selecionado."
            action={
              <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {onNavigate && (
                  <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilhas</button>
                )}
                <button type="button" className="secondary-button" onClick={openCreate}><Plus size={15} /> Nova análise manual</button>
              </span>
            }
            icon={<Boxes size={22} />}
          />
        </section>
      )}

      {data && data.totals.sku_count > 0 && (
        <>
          <section className="sku-context" aria-label="Contexto dos dados">
            <div className="sku-context__item">
              <span className="sku-context__label">Período</span>
              <strong className={`sku-context__value ${data.context.period.status === 'declared' ? '' : 'is-warning'}`}>
                {data.context.period.label}
              </strong>
            </div>
            <div className="sku-context__item">
              <span className="sku-context__label">Moeda</span>
              <strong className="sku-context__value">{data.context.currency_code ?? 'Não declarada'}</strong>
            </div>
            <div className="sku-context__item">
              <span className="sku-context__label">Origem</span>
              <strong className="sku-context__value">{originLabel(data.context.data_origin)}</strong>
            </div>
            <div className="sku-context__item">
              <span className="sku-context__label">Cobertura</span>
              <span className="sku-context__value">
                <DataStateBadge state={data.context.coverage_status} />
              </span>
            </div>
            <div className="sku-context__item">
              <span className="sku-context__label">Dados até</span>
              <strong className="sku-context__value">{formatDateTime(data.context.data_as_of)}</strong>
            </div>
            <div className="sku-context__item sku-context__item--note">
              <SourceNote title={data.context.formula_note}>
                {originLabel(data.context.source)} · {data.context.persistence === 'in_memory' ? 'memória do processo' : data.context.persistence} · v
                {data.context.metric_catalog_version}
              </SourceNote>
            </div>
          </section>

          <QualityPanel data={data} />

          {/* Cargoos 6-Card Bento Summary */}
          <section className="sku-bento" aria-label="Resumo visual do portfólio">
            <div className="sku-bento__quad">
              <article className="sku-bento-card">
                <span>SKUs cadastrados</span>
                <strong>{formatInteger(data.totals.sku_count)}</strong>
                <small>{formatInteger(data.filtered_totals.sku_count)} no filtro atual</small>
              </article>
              <article className="sku-bento-card">
                <span>Anúncios e unidades</span>
                <strong>{formatInteger(data.abc.units.A.units + data.abc.units.B.units + data.abc.units.C.units + data.abc.units.outside.units)}</strong>
                <small>{formatInteger(data.filtered_totals.ad_count)} anúncios no recorte</small>
              </article>
              <article className="sku-bento-card">
                <span>Sinais do portfólio</span>
                <div className="sku-bento-pills">
                  <span className="cg-badge cg-badge--positive">Rentáveis {signalCount(data.totals, 'profitable')}</span>
                  <span className="cg-badge cg-badge--warning">Atenção {signalCount(data.totals, 'break_even')}</span>
                  <span className="cg-badge cg-badge--negative">Déficit {signalCount(data.totals, 'pre_ads_deficit') + signalCount(data.totals, 'post_ads_deficit')}</span>
                </div>
              </article>
              <article className="sku-bento-card">
                <span>Curva ABC</span>
                <div className="ads-seg-bar" style={{ marginTop: 8 }}>
                  <span style={{ width: `${Math.max(4, Number(data.abc.revenue.A.share_percent ?? 0))}%`, background: C.lime }} />
                  <span style={{ width: `${Math.max(4, Number(data.abc.revenue.B.share_percent ?? 0))}%`, background: C.blue }} />
                  <span style={{ width: `${Math.max(4, Number(data.abc.revenue.C.share_percent ?? 0))}%`, background: C.violet }} />
                </div>
                <small>
                  A ({data.abc.revenue.A.sku_count}) · B ({data.abc.revenue.B.sku_count}) · C ({data.abc.revenue.C.sku_count})
                </small>
              </article>
            </div>

            <article className="sku-bento-card sku-bento-card--tall">
              <span>Receita líquida declarada</span>
              <strong><Money value={data.filtered_totals.net_revenue} currency={currency} /></strong>
              <small>Contribuição pós-Ads: <Money value={data.filtered_totals.contribution_after_ads} currency={currency} tone="auto" /></small>
              <small style={{ marginTop: 'auto' }}>Gasto em Ads: <Money value={data.filtered_totals.ads_spend} currency={currency} /></small>
            </article>

            <article className="sku-bento-card sku-bento-card--tall">
              <span>Cobertura de dados e CMV</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatInteger(data.totals.with_cogs_count ?? 0)} / {formatInteger(data.totals.sku_count)}
              </strong>
              <small>SKUs com CMV unitário cadastrado</small>
              <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 12px', margin: 'auto 0 0', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
                <div>
                  <dt style={{ color: 'var(--ink-muted)' }}>Com estoque</dt>
                  <dd style={{ margin: 0, fontWeight: 700 }}>{formatInteger(data.totals.with_stock_count ?? 0)}</dd>
                </div>
                <div>
                  <dt style={{ color: 'var(--ink-muted)' }}>Risco ruptura</dt>
                  <dd style={{ margin: 0, fontWeight: 700, color: (data.totals.stockout_risk_count ?? 0) > 0 ? 'var(--negative)' : undefined }}>
                    {formatInteger(data.totals.stockout_risk_count ?? 0)}
                  </dd>
                </div>
                <div>
                  <dt style={{ color: 'var(--ink-muted)' }}>Com visitas</dt>
                  <dd style={{ margin: 0, fontWeight: 700 }}>{formatInteger(data.totals.with_visits_count ?? 0)}</dd>
                </div>
                <div>
                  <dt style={{ color: 'var(--ink-muted)' }}>Promoção ML</dt>
                  <dd style={{ margin: 0, fontWeight: 700 }}>{formatInteger(data.totals.promo_eligible_count ?? 0)}</dd>
                </div>
              </dl>
            </article>
          </section>

          <section className="sku-kpi-grid" aria-label="Indicadores do portfólio">
            <MetricCard
              label="Receita atribuída a Ads"
              value={<Money value={data.filtered_totals.ads_revenue} currency={currency} />}
              hint={
                data.filtered_totals.acos_percent
                  ? `ACOS de ${formatPercent(data.filtered_totals.acos_percent)} sobre receita atribuída.`
                  : 'Receita atribuída a Product Ads no recorte; não é incremental.'
              }
            />
            <MetricCard
              label="Contribuição pós-Ads"
              value={
                <Money
                  value={data.filtered_totals.contribution_after_ads}
                  currency={currency}
                  tone="auto"
                />
              }
              hint={
                data.filtered_totals.contribution_margin_percent
                  ? `Margem de ${formatPercent(data.filtered_totals.contribution_margin_percent)} sobre a receita líquida.`
                  : (data.totals.with_cogs_count ?? 0) === 0 && (Number(data.filtered_totals.net_revenue ?? 0) > 0)
                    ? 'Falta cadastrar CMV dos SKUs para calcular margem real.'
                    : 'Margem indisponível sem receita líquida declarada.'
              }
              tone={(decimalSign(data.filtered_totals.contribution_after_ads) ?? 0) < 0 ? 'negative' : 'positive'}
            />
            <MetricCard
              label="Gasto efetivo em Ads"
              value={<Money value={data.filtered_totals.ads_spend} currency={currency} />}
              hint={
                data.filtered_totals.tacos_percent
                  ? `TACOS de ${formatPercent(data.filtered_totals.tacos_percent)} da receita líquida.`
                  : 'TACOS indisponível sem receita líquida.'
              }
            />
            <MetricCard
              label="Dependência de Ads"
              value={<Percent value={data.filtered_totals.ads_revenue_share_percent} />}
              hint="Parcela da receita bruta atribuída a Ads. Não é receita incremental."
            />
            <MetricCard
              label="Mídia acima da capacidade"
              value={<Money value={data.filtered_totals.spend_above_break_even} currency={currency} />}
              hint={`${formatInteger(data.filtered_totals.skus_above_capacity)} de ${formatInteger(data.filtered_totals.sku_count)} SKUs no recorte com gasto acima da capacidade pré-Ads.`}
              tone={(decimalSign(data.filtered_totals.spend_above_break_even) ?? 0) > 0 ? 'negative' : 'positive'}
            />
          </section>

          <section className="sku-panel sku-abc">
            <SectionHeading
              eyebrow="Concentração"
              title="Curva ABC do portfólio"
              description="A classe A chega a 80% da receita líquida acumulada, B até 95% e C é a cauda. A curva é descritiva e não classifica lucro: custo incompleto ou ausente continua visível nas lacunas."
              actions={<SourceNote title={data.abc.note}>{data.abc.method}</SourceNote>}
            />
            <div className="sku-abc__table-wrap">
              <table className="sku-abc__table">
                <thead>
                  <tr>
                    <th scope="col">Classe</th>
                    <th scope="col">SKUs</th>
                    <th scope="col">Receita líquida</th>
                    <th scope="col">% da receita</th>
                    <th scope="col">Unidades</th>
                    <th scope="col">% das unidades</th>
                  </tr>
                </thead>
                <tbody>
                  {(['A', 'B', 'C'] as const).map((abcClass) => {
                    const revenue = data.abc.revenue[abcClass]
                    const units = data.abc.units[abcClass]
                    return (
                      <tr key={abcClass}>
                        <th scope="row">
                          <span className={`sku-abc__badge sku-abc__badge--${abcClass.toLowerCase()}`}>
                            {abcClass}
                          </span>
                        </th>
                        <td>{formatInteger(revenue.sku_count)}</td>
                        <td>
                          <Money value={revenue.revenue} currency={currency} />
                        </td>
                        <td>
                          <Percent value={revenue.share_percent} />
                        </td>
                        <td>{formatInteger(units.units)}</td>
                        <td>
                          <Percent value={units.share_percent} />
                        </td>
                      </tr>
                    )
                  })}
                  {data.abc.revenue.outside.sku_count > 0 && (
                    <tr className="sku-abc__outside">
                      <th scope="row">
                        <span className="sku-abc__badge" title="Sem receita ou unidades positivas; continua nos totais.">
                          fora
                        </span>
                      </th>
                      <td>{formatInteger(data.abc.revenue.outside.sku_count)}</td>
                      <td>
                        <Money value={data.abc.revenue.outside.revenue} currency={currency} />
                      </td>
                      <td>
                        <Percent value={data.abc.revenue.outside.share_percent} />
                      </td>
                      <td>{formatInteger(data.abc.units.outside.units)}</td>
                      <td>
                        <Percent value={data.abc.units.outside.share_percent} />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {data.unassigned.record_count > 0 && (
            <Callout tone="warning" title={`${formatInteger(data.unassigned.record_count)} análise(s) sem SKU`}>
              {data.unassigned.note} Receita líquida fora do portfólio:{' '}
              <Money value={data.unassigned.net_revenue} currency={currency} /> · Gasto em Ads:{' '}
              <Money value={data.unassigned.ads_spend} currency={currency} />.
            </Callout>
          )}

          <section className="sku-panel sku-map">
            <SectionHeading
              eyebrow="Seleção"
              title="Mapa de risco do portfólio"
              description="Cada ponto é um SKU. O eixo horizontal mostra a parcela da receita que passa por Ads; o vertical, a margem depois da mídia. Abaixo de zero, a contribuição é negativa nas premissas declaradas."
              actions={
                <SourceNote title="A posição é descritiva; não há limite universal de dependência de Ads.">
                  Página atual · {data.items.length} SKUs
                </SourceNote>
              }
            />
            {data.items.some((item) => riskPoint(item) !== null) ? (
              <Chart label="Mapa de risco: margem pós-Ads e dependência de Ads por SKU da página" option={riskMapOption(data.items, currency)} style={{ height: 320 }} />
            ) : (
              <EmptyState
                title="Sem dados plotáveis"
                description="Nenhum SKU desta página declara ao mesmo tempo margem pós-Ads e dependência de Ads."
                icon={<Boxes size={22} />}
              />
            )}
          </section>

          <section className="sku-panel sku-map">
            <SectionHeading
              eyebrow="Atribuição Avançada"
              title="TACOS vs. Margem de Contribuição por SKU"
              description="Compara o TACOS (Gasto Total em Ads ÷ Receita Líquida) com a Margem de Contribuição Líquida de cada SKU. SKUs com TACOS acima da margem operam com prejuízo gerencial."
              actions={
                <SourceNote title="Métricas calculadas por SKU com base nas premissas e CMV declarados.">
                  Página atual · {data.items.length} SKUs
                </SourceNote>
              }
            />
            {data.items.some((item) => tacosVsMarginPoint(item) !== null) ? (
              <Chart label="Gráfico dinâmico TACOS vs Margem de Contribuição por SKU" option={tacosVsMarginMapOption(data.items, currency)} style={{ height: 320 }} />
            ) : (
              <EmptyState
                title="Sem dados plotáveis"
                description="Nenhum SKU desta página possui TACOS e margem de contribuição calculados simultaneamente."
                icon={<Boxes size={22} />}
              />
            )}
          </section>


          <section className="sku-panel sku-list">
            <SectionHeading
              eyebrow="Carteira"
              title="SKUs e capacidade de mídia"
              description="Clique em um SKU para abrir a ponte de custos, os fatos por anúncio e as limitações. A ordenação e os filtros são aplicados no servidor."
            />

            <div className="sku-toolbar">
              <label className="sku-search">
                <Search size={15} aria-hidden="true" />
                <span className="sr-only">Buscar SKU, anúncio ou campanha</span>
                <input
                  value={searchInput}
                  onChange={(event) => {
                    setSearchInput(event.target.value)
                    setPage(1)
                  }}
                  placeholder="Buscar SKU, anúncio ou campanha"
                />
              </label>
              <div className="sku-chips" role="group" aria-label="Filtrar por sinal">
                <button
                  type="button"
                  className={`sku-chip ${signal === 'all' ? 'is-active' : ''}`}
                  onClick={() => handleSignal('all')}
                >
                  Todos <span>{data.totals.sku_count}</span>
                </button>
                {SIGNAL_ORDER.map((value) => {
                  const count = signalCount(data.totals, value)
                  if (!count) return null
                  return (
                    <button
                      key={value}
                      type="button"
                      className={`sku-chip sku-chip--${SIGNAL_META[value].tone} ${signal === value ? 'is-active' : ''}`}
                      onClick={() => handleSignal(value)}
                      title={SIGNAL_META[value].description}
                    >
                      {SIGNAL_META[value].shortLabel} <span>{count}</span>
                    </button>
                  )
                })}
                {SCENARIO_FILTERS.map((sf) => {
                  const raw = data.totals[sf.countKey]
                  const count = typeof raw === 'number' ? raw : 0
                  if (!count) return null
                  return (
                    <button
                      key={sf.id}
                      type="button"
                      className={`sku-chip sku-chip--${sf.tone} ${signal === sf.id ? 'is-active' : ''}`}
                      onClick={() => handleSignal(sf.id)}
                    >
                      {sf.label} <span>{count}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="sku-toolbar-sources" role="group" aria-label="Filtrar por relatório vinculado">
              <span className="sku-toolbar-sources__label">Fontes:</span>
              {SOURCE_FILTERS.map((sf) => {
                const raw = sf.countKey ? data.totals[sf.countKey] : null
                const count = typeof raw === 'number' ? raw : null
                if (sf.id !== 'all' && count === 0) return null
                return (
                  <button
                    key={sf.id}
                    type="button"
                    className={`sku-chip ${sourceFilter === sf.id ? 'is-active' : ''}`}
                    onClick={() => {
                      setSourceFilter(sf.id)
                      setPage(1)
                    }}
                  >
                    {sf.label} {count !== null && <span>{formatInteger(count)}</span>}
                  </button>
                )
              })}
            </div>

            {(data.totals.unmatched_top_sales_count ?? 0) > 0 && (
              <div style={{ marginBottom: 10 }}>
                <Callout tone="info" title={`${formatInteger(data.totals.unmatched_top_sales_count ?? 0)} SKU(s) do Top Vendas sem vínculo com Publicações/Ads`}>
                  Estes itens usam código interno diferente do EAN/MLB dos demais relatórios. O cruzamento é feito somente por chave exata (SKU ou MLB), nunca por título — importe Vendas BR ou mapeie o código para unificar.
                </Callout>
              </div>
            )}

            {data.items.length === 0 ? (
              <EmptyState
                title="Nenhum SKU encontrado"
                description={
                  deferredSearch.trim() || signal !== 'all' || sourceFilter !== 'all'
                    ? 'Ajuste a busca, o filtro de sinal ou a fonte vinculada para ver outros SKUs.'
                    : 'Cadastre uma análise com SKU para começar o portfólio.'
                }
                action={
                  <button type="button" className="primary-button" onClick={openCreate}>
                    <Plus size={15} /> Nova análise
                  </button>
                }
                icon={<Boxes size={22} />}
              />
            ) : (
              <>
                <div className="sku-table-wrap">
                  <table className="sku-table">
                    <thead>
                      <tr>
                        <SortHeader label="SKU / fontes" field="sku" sort={sort} order={order} onSort={handleSort} />
                        <th>Cenário</th>
                        <SortHeader label="Receita / Unid." field="revenue" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Margem contrib." field="margin" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Gasto Ads" field="ads_spend" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Estoque" field="stock" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Visitas / Conv." field="conversion" sort={sort} order={order} onSort={handleSort} align="right" />
                        <th aria-label="Ações" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((item) => {
                        const meta = SIGNAL_META[item.signal]
                        const stockDaysNum = item.stock_days != null ? Number(item.stock_days) : null
                        const hasNetRev = Number(item.net_revenue ?? 0) > 0
                        const displayRev = hasNetRev ? item.net_revenue : item.listing_gross ?? item.net_revenue
                        const displayUnits = hasNetRev ? item.units_sold : item.listing_units ?? item.units_sold
                        const convDelta = item.conversion_delta_pp != null ? Number(item.conversion_delta_pp) : null
                        return (
                          <tr
                            key={item.sku}
                            onClick={() => setSelectedSku(item.sku)}
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                setSelectedSku(item.sku)
                              }
                            }}
                          >
                            <td>
                              <div className="sku-identity">
                                <span className="sku-avatar" aria-hidden="true">
                                  {item.sku.slice(0, 2).toUpperCase()}
                                </span>
                                <span className="sku-identity__text">
                                  <strong>
                                    {item.sku}
                                    {item.abc_revenue_class && (
                                      <span
                                        className={`sku-abc__badge sku-abc__badge--${item.abc_revenue_class.toLowerCase()}`}
                                        title={`Classe ABC por receita líquida (${formatPercent(item.abc_revenue_share_percent)} da curva)`}
                                      >
                                        {item.abc_revenue_class}
                                      </span>
                                    )}
                                  </strong>
                                  <small title={item.display_name}>{item.display_name}</small>
                                  <span className="sku-source-row">
                                    {item.data_origins.map((src) => (
                                      <span key={src} className={sourceTagClass(src)} title={originLabel(src)}>
                                        {originShortLabel(src)}
                                      </span>
                                    ))}
                                  </span>
                                </span>
                              </div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'flex-start' }}>
                                <StatusPill tone={meta.tone} title={item.recommended_next_step ?? meta.description}>
                                  {item.scenario_label ?? meta.label}
                                </StatusPill>
                                {item.recommended_next_step && (
                                  <small style={{ fontSize: 10, color: 'var(--ink-muted)', maxWidth: 155, lineHeight: 1.25 }}>
                                    {item.recommended_next_step}
                                  </small>
                                )}
                              </div>
                            </td>
                            <td className="sku-table__num">
                              <Money value={displayRev} currency={currency} />
                              <small style={{ display: 'block', fontSize: 10, color: 'var(--ink-muted)' }}>
                                {formatInteger(displayUnits)} un.{!hasNetRev && item.listing_gross ? ' · Publ.' : ''}
                              </small>
                            </td>
                            <td className="sku-table__num">
                              {item.contribution_after_ads != null ? (
                                <>
                                  <Money value={item.contribution_after_ads} currency={currency} tone="auto" />
                                  <small style={{ display: 'block', fontSize: 10 }}>
                                    <Percent value={item.contribution_margin_percent} tone="auto" />
                                  </small>
                                </>
                              ) : item.balance_before_cogs != null ? (
                                <>
                                  <span style={{ color: 'var(--ink-muted)', fontSize: 10.5 }} title="Saldo após tarifas, frete, impostos e Ads (sem CMV)">
                                    <Money value={item.balance_before_cogs} currency={currency} />
                                  </span>
                                  <small style={{ display: 'block', fontSize: 9.5, color: 'var(--ds-warning)' }}>
                                    pré-CMV
                                  </small>
                                </>
                              ) : (
                                <>
                                  <span style={{ color: 'var(--ink-faint)' }}>—</span>
                                  <small style={{ display: 'block', fontSize: 9.5, color: 'var(--ink-faint)' }}>
                                    {item.unit_cogs == null ? 'Sem CMV' : '—'}
                                  </small>
                                </>
                              )}
                            </td>
                            <td className="sku-table__num">
                              <Money value={item.ads_spend} currency={currency} />
                              <small style={{ display: 'block', fontSize: 10, color: 'var(--ink-muted)' }}>
                                {Number(item.ads_spend ?? 0) > 0 && item.acos_percent != null
                                  ? `ACOS ${formatPercent(item.acos_percent)}`
                                  : item.tacos_percent != null && hasNetRev
                                    ? `TACOS ${formatPercent(item.tacos_percent)}`
                                    : 'sem gasto'}
                              </small>
                            </td>
                            <td className="sku-table__num">
                              {item.stock != null ? (
                                <>
                                  <strong>{formatInteger(item.stock)}</strong>
                                  <small style={{ display: 'block', fontSize: 10, color: stockDaysNum !== null && stockDaysNum <= 15 ? 'var(--negative)' : 'var(--ink-muted)' }}>
                                    {stockDaysNum !== null ? `~${Math.round(stockDaysNum)} d` : 'sem giro'}
                                    {item.top_sales_rank ? ` · #${item.top_sales_rank}` : ''}
                                  </small>
                                </>
                              ) : (
                                <span style={{ color: 'var(--ink-faint)' }}>—</span>
                              )}
                            </td>
                            <td className="sku-table__num">
                              {item.visits != null ? (
                                <>
                                  <strong>{formatInteger(item.visits)}</strong>
                                  <small style={{ display: 'block', fontSize: 10, color: 'var(--ink-muted)' }}>
                                    {item.conversion_percent != null ? formatPercent(item.conversion_percent) : '—'}
                                    {convDelta !== null && (
                                      <span
                                        className={`sku-conv-delta ${convDelta > 0 ? 'is-up' : convDelta < 0 ? 'is-down' : ''}`}
                                        title={`Variação frente ao período anterior (${item.conversion_history_count} períodos carregados)`}
                                      >
                                        {convDelta > 0 ? '+' : ''}{convDelta.toFixed(1).replace('.', ',')} p.p.
                                      </span>
                                    )}
                                  </small>
                                </>
                              ) : (
                                <span style={{ color: 'var(--ink-faint)' }}>—</span>
                              )}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className="sku-open"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setActionDraft(buildSkuActionDraft(item))
                                  }}
                                  title="Criar ação de Growth para este SKU"
                                >
                                  + Ação
                                </button>
                                <button
                                  type="button"
                                  className="sku-open"
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setSelectedSku(item.sku)
                                  }}
                                >
                                  Abrir
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <footer className="sku-pagination">
                  <span>
                    {formatInteger((data.page - 1) * data.page_size + 1)}–
                    {formatInteger(Math.min(data.page * data.page_size, data.count))} de{' '}
                    {formatInteger(data.count)} SKU(s)
                  </span>
                  <div>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={data.page <= 1}
                      onClick={() => setPage((current) => Math.max(1, current - 1))}
                    >
                      <ChevronLeft size={14} /> Anterior
                    </button>
                    <span className="sku-pagination__page">
                      Página {data.page} de {data.total_pages}
                    </span>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={data.page >= data.total_pages}
                      onClick={() => setPage((current) => current + 1)}
                    >
                      Próxima <ChevronRight size={14} />
                    </button>
                  </div>
                </footer>
              </>
            )}
          </section>

          <p className="sku-footnote">
            A Central de SKUs lê as análises operacionais declaradas. Ela não concilia pedidos,
            tarifas, frete ou fatos de Ads com uma fonte externa e não transforma ausência de
            período em um mês. Gasto acima da capacidade é aritmética de equilíbrio, não previsão
            de elasticidade.
          </p>
        </>
      )}

      {selectedSku && (
        <SkuDetailDrawer
          sku={selectedSku}
          onClose={() => setSelectedSku(null)}
          onOpenAnalysis={(analysisId) => {
            setSelectedSku(null)
            onOpenAnalysis(analysisId)
          }}
          onNavigate={onNavigate}
          onCreateGrowthAction={(nextDraft) => {
            setSelectedSku(null)
            setActionDraft(nextDraft)
          }}
        />
      )}

      <CreateGrowthActionModal
        open={actionDraft !== null}
        onClose={() => setActionDraft(null)}
        draft={actionDraft}
      />
    </div>
  )
}
