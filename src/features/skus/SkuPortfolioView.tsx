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

type SortOption = 'attention' | 'contribution' | 'revenue' | 'margin' | 'ads_dependence' | 'sku'
type OrderOption = 'asc' | 'desc'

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
  const [skuTab, setSkuTab] = useState<'overview' | 'supplier'>('overview')
  const [searchInput, setSearchInput] = useState('')
  const deferredSearch = useDeferredValue(searchInput)
  const [signal, setSignal] = useState<'all' | SkuSignal>('all')
  const [sort, setSort] = useState<SortOption>('attention')
  const [order, setOrder] = useState<OrderOption>('desc')
  const [page, setPage] = useState(1)
  const [selectedSku, setSelectedSku] = useState<string | null>(null)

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
    return query
  }, [deferredSearch, order, page, signal, sort])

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

  const handleSignal = (value: 'all' | SkuSignal) => {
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
        'Contribuição pós-Ads',
        'Margem pós-Ads (%)',
        'Gasto em Ads',
        'TACOS (%)',
        'Dependência de Ads (%)',
        'Receita atribuída a Ads',
        'Capacidade de mídia',
        'Gasto acima da capacidade',
        'Campanhas',
        'Anúncios',
        'Origem dos dados',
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
        item.contribution_after_ads,
        item.contribution_margin_percent,
        item.ads_spend,
        item.tacos_percent,
        item.ads_revenue_share_percent,
        item.ads_revenue,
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
            <h2>Produtos</h2>
            <span className="ads-ml-pill" title="Mercado Livre">ML</span>
          </div>
          <p>
            Quanto cada produto deixa de lucro e como a mídia cabe na margem, SKU por SKU.
          </p>
        </div>
        <div className="sku-hero__actions">
          {onNavigate && (
            <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>
              Importar custo
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={exportPage}
            disabled={!data?.items.length}
          >
            <Download size={14} /> Exportar página
          </button>
          <button type="button" className="primary-button" onClick={openCreate}>
            <Plus size={15} /> Nova análise
          </button>
        </div>
      </section>
      {data && data.items.length === 0 && !deferredSearch.trim() && signal === 'all' && onNavigate && (
        <div className="sku-real-data-note" role="note">
          <strong>Esta tela lê análises de produto cadastradas, não as planilhas importadas.</strong>
          <span>
            Para ver faturamento, unidades, tarifa e frete por SKU com os dados do Mercado Livre no período escolhido, use Consultas.
            Margem por SKU depende do custo do produto (Custos gerais).
          </span>
          <button type="button" className="primary-button" onClick={() => onNavigate('query')}>Abrir ranking de SKUs</button>
        </div>
      )}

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
            title="Nenhuma análise de produto cadastrada"
            description="Esta tela soma as análises de produto que você cadastra (custo, preço, Ads por SKU). Sem nenhuma, não há receita, margem nem curva ABC a mostrar. Para o ranking de SKUs com os dados importados das vendas, use Consulta livre."
            action={
              <span style={{ display: 'inline-flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {onNavigate && (
                  <button type="button" className="secondary-button" onClick={() => onNavigate('query')}>Ver ranking de SKUs das vendas</button>
                )}
                <button type="button" className="primary-button" onClick={openCreate}><Plus size={15} /> Nova análise</button>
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
                {data.context.source} · {data.context.persistence === 'in_memory' ? 'memória do processo' : data.context.persistence} · v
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
              <span>Saúde do portfólio</span>
              <strong>
                {data.totals.sku_count > 0
                  ? `${Math.round((signalCount(data.totals, 'profitable') / data.totals.sku_count) * 100)} / 100`
                  : 'Indisponível'}
              </strong>
              <small>Proporção de SKUs com contribuição positiva</small>
              <div className="ads-seg-bar" style={{ marginTop: 'auto' }}>
                <span
                  style={{
                    width: `${data.totals.sku_count > 0 ? (signalCount(data.totals, 'profitable') / data.totals.sku_count) * 100 : 0}%`,
                    background: C.lime,
                  }}
                />
              </div>
            </article>
          </section>

          <section className="sku-kpi-grid" aria-label="Indicadores do portfólio">
            <MetricCard
              label="Receita líquida declarada"
              value={<Money value={data.filtered_totals.net_revenue} currency={currency} />}
              hint="Soma dos fatos declarados no recorte; não é receita mensal conciliada."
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
              hint={`${data.filtered_totals.skus_above_capacity} de ${data.filtered_totals.sku_count} SKUs no recorte com gasto acima da capacidade pré-Ads.`}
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
              </div>
            </div>

            {data.items.length === 0 ? (
              <EmptyState
                title="Nenhum SKU encontrado"
                description={
                  deferredSearch.trim() || signal !== 'all'
                    ? 'Ajuste a busca ou remova o filtro de sinal para ver outros SKUs.'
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
                        <SortHeader label="SKU / produto" field="sku" sort={sort} order={order} onSort={handleSort} />
                        <th>Diagnóstico</th>
                        <th className="sku-table__num">Unid.</th>
                        <SortHeader label="Receita líquida" field="revenue" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Contribuição pós-Ads" field="contribution" sort={sort} order={order} onSort={handleSort} align="right" />
                        <SortHeader label="Margem" field="margin" sort={sort} order={order} onSort={handleSort} align="right" />
                        <th className="sku-table__num">Gasto Ads</th>
                        <th className="sku-table__num">TACOS</th>
                        <SortHeader label="Dependência" field="ads_dependence" sort={sort} order={order} onSort={handleSort} align="right" />
                        <th className="sku-table__num">Acima da capacidade</th>
                        <th aria-label="Abrir detalhe" />
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((item) => {
                        const meta = SIGNAL_META[item.signal]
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
                                  <small>{item.display_name}</small>
                                  <small className="sku-identity__meta">
                                    {item.campaigns.length
                                      ? item.campaigns.join(' · ')
                                      : 'Sem campanha declarada'}
                                    {' · '}
                                    {item.ad_count} anúncio(s)
                                  </small>
                                </span>
                              </div>
                            </td>
                            <td>
                              <StatusPill tone={meta.tone} title={meta.description}>
                                {meta.label}
                              </StatusPill>
                            </td>
                            <td className="sku-table__num">{formatInteger(item.units_sold)}</td>
                            <td className="sku-table__num">
                              <Money value={item.net_revenue} currency={currency} />
                            </td>
                            <td className="sku-table__num">
                              <Money value={item.contribution_after_ads} currency={currency} tone="auto" />
                            </td>
                            <td className="sku-table__num">
                              <Percent value={item.contribution_margin_percent} tone="auto" />
                            </td>
                            <td className="sku-table__num">
                              <Money value={item.ads_spend} currency={currency} />
                            </td>
                            <td className="sku-table__num">
                              <Percent value={item.tacos_percent} />
                            </td>
                            <td className="sku-table__num">
                              <Percent value={item.ads_revenue_share_percent} />
                            </td>
                            <td className="sku-table__num" title={(decimalSign(item.spend_above_break_even) ?? 0) > 0 ? 'Gasto acima da capacidade pré-Ads' : 'Dentro da capacidade pré-Ads'}>
                              <Money value={item.spend_above_break_even} currency={currency} tone="auto" />
                            </td>
                            <td>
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
        />
      )}
    </div>
  )
}
