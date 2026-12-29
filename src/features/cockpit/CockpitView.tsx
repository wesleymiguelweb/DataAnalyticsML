import { useMemo, useState } from 'react'
import { fieldList } from '../../lib/labels'
import { Chart } from '../../design-system/Chart'
import { buildAdsFunnelOption } from '../../design-system/chartPresets'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { cockpitSchema } from '../../../frontend/contracts/analytics.schema'
import type { CockpitPayload, CockpitSeriesRow } from '../../../frontend/contracts/analytics'
import {
  decimalSign,
  formatInteger,
  formatMoney,
  formatPercent,
  type DecimalString,
} from '../../lib/format'
import { PeriodComparison } from './PeriodComparison'
import {
  Callout,
  DataStateBadge,
  EmptyState,
  MetricCard,
  SectionHeading,
  Skeleton,
  SourceNote,
  StatusPill,
} from '../../design-system/primitives'
import './CockpitView.css'
import { Button } from '../../design-system/Button'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { Reveal } from '../../design-system/Reveal'

import { moneyAxis } from '../../design-system/chartLayout'
import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
type Props = { onNavigate: (view: string) => void }

const SEVERITY_TONE: Record<string, 'info' | 'warning' | 'negative' | 'neutral'> = {
  info: 'info',
  attention: 'warning',
  limitation: 'neutral',
  negative: 'negative',
}

/** Anúncios por grupo renderizados de cada vez no Funil (o restante revela sob demanda). */
const GROUP_ADS_PAGE = 25

const ADOPTION_TONE: Record<string, 'positive' | 'negative' | 'warning' | 'neutral'> = {
  profitable: 'positive',
  loss: 'negative',
  indeterminate: 'warning',
}

const ADOPTION_LABEL: Record<string, string> = {
  profitable: 'Rentável',
  loss: 'Prejuízo',
  indeterminate: 'Indeterminado',
}

function Sparkline({ values, color }: { values: Array<number | null>; color?: string }) {
  const themeMode = useThemeMode()
  const resolvedColor = color ?? dvpPalette(themeMode).revenue
  // Uma linha precisa de ao menos dois pontos com valor; com menos, o canvas sairia em branco.
  const drawable = values.filter((value) => value != null).length >= 2
  const option = useMemo(
    () => ({
      grid: { left: 1, right: 1, top: 4, bottom: 1 },
      xAxis: { type: 'category', show: false, data: values.map((_, index) => index) },
      yAxis: { type: 'value', show: false, scale: true },
      series: [
        {
          type: 'line',
          data: values,
          showSymbol: false,
          smooth: true,
          lineStyle: { width: 2, color: resolvedColor },
          areaStyle: { color: resolvedColor, opacity: 0.12 },
        },
      ],
    }),
    [values, resolvedColor],
  )
  if (!drawable) return <span className="block text-xs leading-[34px] text-faint">sem série para desenhar</span>
  return <Chart label="Tendência dos últimos períodos" option={option} disableAnimation style={{ height: 34, width: '100%' }} />
}

/** Duas partes que somam o todo: os números bastam, e a barra só mostra a proporção. */
function RevenueSplit({ paid, organic, note }: { paid: string; organic: string; note: string }) {
  const parts = [{ label: 'Publicidade', share: paid, color: C.s1 }, { label: 'Orgânica', share: organic, color: C.s2 }]
  return (
    <div className="flex flex-col gap-3">
      <dl className="m-0 flex flex-wrap gap-8">
        {parts.map((p) => (
          <div key={p.label}>
            <dt className="flex items-center gap-1.5 text-sm text-muted"><span className="size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />{p.label}</dt>
            <dd className="m-0 text-3xl font-bold text-ink tabular-nums">{formatPercent(p.share, { decimals: 1 })}</dd>
          </div>
        ))}
      </dl>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-sm" aria-hidden>{parts.map((p) => <span key={p.label} style={{ width: `${p.share}%`, background: p.color }} />)}</div>
      <p className="cockpit-footnote">{note}</p>
    </div>
  )
}

/** Valores só para desenhar: ausente continua `null` (o gráfico abre um vazio) e nunca vira zero. */
function asChartValues(values: Array<string | number | null | undefined>): Array<number | null> {
  return values.map((value) => (value == null ? null : Number(value)))
}

function Delta({ value, points = false }: { value: DecimalString | null | undefined; points?: boolean }) {
  if (value == null) return <span className="cockpit-delta cockpit-delta--none">—</span>
  const sign = decimalSign(value)
  const tone = sign === 1 ? 'positive' : sign === -1 ? 'negative' : 'none'
  return <span className={`cockpit-delta cockpit-delta--${tone}`}>{formatPercent(value)}{points ? ' p.p.' : ''}</span>
}

export function CockpitView({ onNavigate }: Props) {
  const themeMode = useThemeMode()
  // O período vem do seletor do topo (vale para todas as telas); aqui só a granularidade.
  // Mês por padrão: o relatório de Product Ads sai por mês e não entra em semanas (sem rateio por dia).
  const [granularity, setGranularity] = useState<'week' | 'month'>('month')
  const [adSearch, setAdSearch] = useState('')
  const [groupLimits, setGroupLimits] = useState<Record<string, number>>({})

  const query = useQuery({
    queryKey: ['cockpit', granularity],
    queryFn: () => {
      const params = new URLSearchParams({ workspace_id: 'ws_principal', profile_id: 'loja_oficial', granularity })
      return api<unknown>(`/api/v1/analytics/cockpit?${params.toString()}`).then((payload) => cockpitSchema.parse(payload))
    },
  })

  const data = query.data as CockpitPayload | undefined
  const currency = data?.currency_code ?? 'BRL'
  const money = (value: DecimalString | null | undefined) => formatMoney(value ?? null, currency)
  const pct = (value: DecimalString | null | undefined) => formatPercent(value ?? null, { decimals: 2 })
  const allSeries = useMemo(() => data?.series ?? [], [data])

  const charts = useMemo(() => {
    // Os quatro gráficos mensais começam no primeiro mês com relatório de Ads: antes dele não há o que comparar.
    const first = allSeries.findIndex((row) => row.spend != null || row.attributed_revenue != null)
    if (!allSeries.length) return null
    const series = first < 0 ? [] : allSeries.slice(first)
    const pal = dvpPalette(themeMode)
    const labels = series.map((row) => row.label)
    const baseTooltip = {
      trigger: 'axis' as const,
      axisPointer: { type: 'shadow' as const },
      backgroundColor: C.tooltipBg,
      borderWidth: 0,
      textStyle: { color: C.tooltipInk, fontSize: 12 },
    }
    const grid = { left: 12, right: 16, top: 24, bottom: 34, containLabel: true }
    const axisLabel = { color: C.n500, fontSize: 12, interval: 0 }

    const revenue = {
      tooltip: {
        ...baseTooltip,
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = series[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: `${row.period_start} a ${row.period_end}`,
            rows: [
              { label: 'Receita via Ads', value: formatMoney(row.attributed_revenue, currency), dotColor: pal.revenue, tone: 'info' },
              { label: 'Receita orgânica', value: formatMoney(row.organic_revenue, currency), dotColor: pal.organic },
              { label: 'Investido em Ads', value: formatMoney(row.spend, currency), dotColor: pal.media, tone: 'warning' },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel, axisLine: { lineStyle: { color: C.n150 } } },
      yAxis: {
        type: 'value',
        axisLabel: { color: C.n400, fontSize: 12, formatter: moneyAxis },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      series: [
        {
          name: 'Receita via Ads',
          type: 'bar',
          stack: 'receita',
          data: series.map((row) => row.attributed_revenue),
          itemStyle: { color: pal.revenue },
          barMaxWidth: 36,
        },
        {
          name: 'Receita orgânica',
          type: 'bar',
          stack: 'receita',
          data: series.map((row) => row.organic_revenue),
          itemStyle: { color: pal.organic, borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 36,
        },
      ],
    }

    const ratios = {
      tooltip: {
        ...baseTooltip,
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const index = (params[0] as { dataIndex?: number })?.dataIndex ?? 0
          const row = series[index]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: 'Eficiência de mídia vs. operação total',
            rows: [
              { label: 'ACOS (mídia)', value: formatPercent(row.acos_percent, { decimals: 2 }), dotColor: pal.revenue, tone: 'info' },
              { label: 'TACOS (operação)', value: formatPercent(row.tacos_percent, { decimals: 2 }), dotColor: pal.brand, tone: 'warning' },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel },
      yAxis: {
        type: 'value',
        axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => `${value}%` },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      series: [
        {
          name: 'ACOS',
          type: 'line',
          smooth: 0.25,
          symbolSize: 7,
          data: series.map((row) => row.acos_percent),
          itemStyle: { color: pal.revenue },
          lineStyle: { width: 2.5 },
        },
        {
          name: 'TACOS',
          type: 'line',
          smooth: 0.25,
          symbolSize: 7,
          data: series.map((row) => row.tacos_percent),
          itemStyle: { color: pal.brand },
          lineStyle: { width: 2.5 },
        },
      ],
    }

    const units = {
      tooltip: {
        ...baseTooltip,
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = series[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: 'Atribuição de pedidos por Ads',
            rows: [
              { label: 'Vendas diretas', value: formatInteger(row.direct_orders), dotColor: pal.revenue, tone: 'info' },
              { label: 'Vendas indiretas', value: formatInteger(row.indirect_orders), dotColor: pal.indirect },
              { label: 'Cliques', value: formatInteger(row.clicks) },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel },
      yAxis: { type: 'value', axisLabel: { color: C.n400, fontSize: 12 }, splitLine: { lineStyle: { color: C.n100 } } },
      series: [
        {
          name: 'Vendas diretas',
          type: 'bar',
          stack: 'vendas',
          data: series.map((row) => row.direct_orders),
          itemStyle: { color: pal.revenue },
          barMaxWidth: 36,
        },
        {
          name: 'Vendas indiretas',
          type: 'bar',
          stack: 'vendas',
          data: series.map((row) => row.indirect_orders),
          itemStyle: { color: pal.indirect, borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 36,
        },
      ],
    }

    const investment = {
      tooltip: {
        ...baseTooltip,
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = series[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: 'Investimento pago vs. sustentação orgânica',
            rows: [
              { label: 'Investido', value: formatMoney(row.spend, currency), dotColor: pal.media, tone: 'warning' },
              { label: 'Participação orgânica', value: formatPercent(row.organic_share_percent, { decimals: 1 }), dotColor: pal.organic },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel },
      yAxis: [
        {
          type: 'value',
          axisLabel: { color: C.n400, fontSize: 12, formatter: moneyAxis },
          splitLine: { lineStyle: { color: C.n100 } },
        },
        {
          type: 'value',
          min: 0,
          max: 100,
          axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => `${value}%` },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Investido',
          type: 'bar',
          data: series.map((row) => row.spend),
          itemStyle: { color: pal.media, borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 36,
        },
        {
          name: 'Participação orgânica',
          type: 'line',
          yAxisIndex: 1,
          smooth: 0.25,
          symbolSize: 7,
          data: series.map((row) => row.organic_share_percent),
          itemStyle: { color: pal.organic },
          lineStyle: { width: 2 },
        },
      ],
    }

    // Pedidos da loja inteira não saem dos cliques em Ads: ficam na lista ao lado, fora das etapas.
    const funnelRows = (data?.funnel.stages ?? []).filter(
      (stage) => stage.unit === 'count' && stage.available && stage.key !== 'recognized_orders' && typeof stage.value === 'number',
    )
    const funnel = buildAdsFunnelOption({
      stages: funnelRows.map((stage) => ({
        label: stage.label,
        value: stage.value as number,
        rateLabel: 'da etapa anterior',
        rateValue: stage.conversion_from_previous_percent == null ? null : formatPercent(String(stage.conversion_from_previous_percent), { decimals: 2 }),
      })),
    })

    const gauge = {
      series: [
        {
          type: 'gauge',
          startAngle: 205,
          endAngle: -25,
          min: 0,
          max: 100,
          radius: '92%',
          progress: { show: true, width: 10, itemStyle: { color: C.s1 } },
          axisLine: {
            lineStyle: {
              width: 10,
              color: [[1, C.n150]],
            },
          },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          detail: { formatter: '{value}', fontSize: 26, offsetCenter: [0, '2%'], color: C.n800 },
          data: [{ value: Number(data?.health.score) }],
        },
      ],
    }

    return {
      revenue,
      ratios,
      units,
      investment,
      funnel,
      gauge,
      hasFunnel: funnelRows.length >= 2,
      hasScore: data?.health.score != null,
    }
  }, [allSeries, currency, data?.funnel.stages, data?.health.score, themeMode])

  if (query.isLoading) {
    return (
      <div className="cockpit-view">
        <SectionHeading eyebrow="Gestão" title="Cockpit de Product Ads" description="Preparando a leitura da operação..." />
        <Skeleton lines={5} />
      </div>
    )
  }

  if (query.isError) {
    return (
      <div className="cockpit-view">
        <Callout tone="negative" title="Não foi possível abrir o cockpit">
          {(query.error as Error).message} — verifique a conexão e tente novamente.
        </Callout>
      </div>
    )
  }

  if (!data || (data.status === 'unavailable' && !allSeries.length)) {
    return (
      <div className="cockpit-view">
        <SectionHeading
          eyebrow="Gestão"
          title="Cockpit de Product Ads"
          description="Uma tela só para receita, custo de mídia, eficiência e o que fazer em seguida."
        />
        <EmptyState
          title="Ainda não há dados publicados"
          description="Importe o relatório de Product Ads e o Relatório de Vendas. O cockpit não inventa valores e não conecta à sua conta."
          action={
            <Button variant="primary" onClick={() => onNavigate('import')}>
              Importar planilhas
            </Button>
          }
        />
      </div>
    )
  }

  const kpis = data.kpis
  const tree = data.campaign_tree
  const allAds = tree.campaigns.flatMap((campaign) =>
    campaign.ad_groups.flatMap((group) => group.ads.map((ad) => ({ ...ad, campaign_id: campaign.campaign_id }))),
  )
  const recommendations = tree.allocation_recommendations.length
    ? tree.allocation_recommendations
    : allAds
        .filter((ad) => ad.decision.action === 'decrease' || ad.decision.action === 'increase')
        .map((ad) => ({
          ad_id: ad.ad_id,
          campaign_id: ad.campaign_id,
          action: ad.decision.action,
          label: ad.decision.label,
          reason: ad.decision.reason,
          suggested_shift: null,
        }))

  const adTerm = adSearch.trim().toLowerCase()
  const matchesAd = (ad: { ad_id: string; listing_title: string | null }) =>
    !adTerm || `${ad.ad_id} ${ad.listing_title ?? ''}`.toLowerCase().includes(adTerm)
  const filteredCampaigns = tree.campaigns
    .map((campaign) => ({
      ...campaign,
      ad_groups: campaign.ad_groups
        .map((group) => ({ ...group, ads: group.ads.filter(matchesAd) }))
        .filter((group) => group.ads.length > 0),
    }))
    .filter((campaign) => campaign.ad_groups.length > 0)
  const filteredUngrouped = tree.ungrouped_ads.filter(matchesAd)

  return (
    <div className="cockpit-view">
      <div className="relative overflow-hidden rounded-xl border border-line bg-surface px-5 py-5">
        <GridBackdrop />
        <div className="relative z-10">
      <SectionHeading
        title="Funil de Product Ads"
        description="Impressões, cliques, vendas atribuídas e gasto, por semana ou mês, no período escolhido no topo."
        actions={
          <div className="cockpit-controls">
            <div className="cockpit-granularity" role="group" aria-label="Granularidade">
              <button className={granularity === 'week' ? 'active' : ''} onClick={() => setGranularity('week')}>Semana</button>
              <button className={granularity === 'month' ? 'active' : ''} onClick={() => setGranularity('month')}>Mês</button>
            </div>
          </div>
        }
      />
        </div>
      </div>

      <div className="cockpit-context">
        <DataStateBadge state={data.coverage_status} />
        <SourceNote title={`Origem Ads: ${data.ads_source} · Origem vendas: ${data.sales_source}`}>
          Período {data.period.from ?? 'início'} a {data.period.to ?? 'fim'} · moeda {currency} · atualizado em {data.data_as_of ?? 'não declarado'}
        </SourceNote>
      </div>

      {data.unavailable_components.length > 0 && (
        <Callout tone="warning" title="O que ainda não dá para afirmar">
          Ainda sem dados para: {fieldList(data.unavailable_components)}. Nada disso foi preenchido com zero.
        </Callout>
      )}

      <Reveal delay={0}>
      <section className="cockpit-highlights" aria-label="Leia isto primeiro">
        <div className="cockpit-highlights__head">
          <h3>Leia isto primeiro</h3>
          <span>{data.highlights.length} pontos de atenção</span>
        </div>
        <div className="cockpit-highlights__grid">
          {data.highlights.slice(0, 8).map((item, index) => (
            <article key={`${item.title}-${index}`} className={`cockpit-highlight cockpit-highlight--${item.severity}`}>
              <StatusPill tone={SEVERITY_TONE[item.severity] ?? 'neutral'}>{item.title}</StatusPill>
              <p>{item.observation}</p>
              <strong>{item.decision_support}</strong>
            </article>
          ))}
        </div>
      </section>
      </Reveal>

      <PeriodComparison comparison={data.period_comparison} currency={currency} />

      <Reveal delay={60}>
      <section className="cockpit-kpis">
        <MetricCard label="Receita via Ads" value={money(kpis.attributed_revenue as DecimalString | null)} hint="Receita atribuída; não é lucro" tone="violet" />
        <MetricCard label="Investido" value={money(kpis.spend as DecimalString | null)} hint="Gasto efetivo confirmado" />
        <MetricCard label="ACOS" value={pct(kpis.acos_percent as DecimalString | null)} hint="Gasto ÷ receita atribuída" tone={decimalSign(kpis.acos_percent as DecimalString | null) === 1 ? 'warning' : 'neutral'} />
        <MetricCard label="TACOS" value={pct(kpis.tacos_percent as DecimalString | null)} hint="Gasto ÷ receita total do perfil" />
        <MetricCard label="Vendas via Ads" value={formatInteger(kpis.attributed_orders as number | null)} hint="Contagem conforme a origem" />
        <MetricCard label="Vendas indiretas" value={formatInteger(kpis.indirect_orders as number | null)} hint="Atribuição indireta declarada" />
        <MetricCard label="Receita da conta" value={money(kpis.account_revenue as DecimalString | null)} hint={data.account_revenue_source === 'manual_approved'
          ? 'Declarada e aprovada'
          : data.account_revenue_source === 'ml_sales' ? 'Vendas válidas da planilha'
          : data.account_revenue_source === 'published_sales'
            ? 'Vendas brutas da planilha (todas as vendas)'
            : 'Vendas importadas não cobrem o período inteiro'} />
        <MetricCard label="Receita orgânica" value={money(kpis.organic_revenue as DecimalString | null)} hint="Vendas válidas sem marca de publicidade" tone="positive" />
        <MetricCard label="Participação orgânica" value={pct(kpis.organic_share_percent as DecimalString | null)} hint="Orgânica ÷ vendas válidas" />
        <MetricCard label="ROAS" value={kpis.roas == null ? '—' : `${kpis.roas}x`} hint="Receita atribuída ÷ gasto" />
        <MetricCard label="CTR" value={pct(kpis.ctr_percent as DecimalString | null)} hint="Cliques ÷ impressões" />
        <MetricCard label="CVR" value={pct(kpis.cvr_percent as DecimalString | null)} hint="Vendas atribuídas ÷ cliques" />
      </section>
      </Reveal>

      <Reveal delay={120}>
      <section className="cockpit-spark-grid" aria-label="Tendência dos principais números">
        <article className="cockpit-spark-card">
          <div><h3>Investido em Ads</h3><strong>{money(kpis.spend as DecimalString | null)}</strong></div>
          <Sparkline values={asChartValues(allSeries.map((row) => row.spend))} color={C.s3} />
        </article>
        <article className="cockpit-spark-card">
          <div><h3>Vendas por Ads</h3><strong>{money(kpis.attributed_revenue as DecimalString | null)}</strong></div>
          <Sparkline values={asChartValues(allSeries.map((row) => row.attributed_revenue))} color={C.s1} />
        </article>
        <article className="cockpit-spark-card">
          <div><h3>Unidades vendidas</h3><strong>{formatInteger(kpis.attributed_orders as number | null)}</strong></div>
          <Sparkline values={allSeries.map((row) => row.attributed_orders ?? null)} color={C.s1} />
        </article>
        <article className="cockpit-spark-card">
          <div><h3>Lucro depois da mídia</h3><strong>{money(data.profit.last)}</strong></div>
          <Sparkline values={asChartValues(data.profit.series.map((row) => row.lucro_liquido))} color={C.s2} />
        </article>
      </section>
      </Reveal>

      <Reveal delay={180}>
      <section className="cockpit-charts">
        <article className="cockpit-panel">
          <h3>Receita via Ads × orgânica</h3>
          <p>Soma por {granularity === 'week' ? 'semana' : 'mês'} · R$ · Ads é o declarado nos relatórios; orgânica vem da marca de cada venda</p>
          {charts && <Chart label="Receita via Ads e orgânica por mês, em reais" option={charts.revenue} style={{ height: 250 }} />}
        </article>
        <article className="cockpit-panel">
          <h3>ACOS × TACOS</h3>
          <p>Pontos percentuais · ACOS mede mídia; TACOS mede dependência da operação</p>
          {charts && <Chart label="ACOS e TACOS por mês, em pontos percentuais" option={charts.ratios} style={{ height: 250 }} />}
        </article>
        <article className="cockpit-panel">
          <h3>Vendas diretas × indiretas</h3>
          <p>Contagens declaradas pela fonte · não somar a pedidos distintos</p>
          {allSeries.some((row) => row.direct_orders != null || row.indirect_orders != null)
            ? charts && <Chart label="Vendas diretas e indiretas por mês, em contagem" option={charts.units} style={{ height: 250 }} />
            : <EmptyState title="O relatório importado não separa" description="Os relatórios de Ads deste período não trazem as colunas Vendas diretas e Vendas indiretas. A divisão em reais, pela planilha de vendas por publicidade, está em Vendas › Origem das vendas." />}
        </article>
        <article className="cockpit-panel">
          <h3>Investido e participação orgânica</h3>
          <p>Gasto em Ads e parcela da venda que não veio de Ads</p>
          {charts && <Chart label="Gasto em Ads, em reais, e participação orgânica, em %, por mês" option={charts.investment} style={{ height: 300 }} />}
        </article>
      </section>
      </Reveal>

      <Reveal delay={240}>
      <section className="cockpit-insights">
        <article className="cockpit-panel">
          <div className="cockpit-panel__head">
            <div><h3>Divisão de vendas</h3><p>Vendas válidas, pela marca da planilha</p></div>
          </div>
          {data.revenue_split.paid_share_percent != null && data.revenue_split.organic_share_percent != null ? (
            <RevenueSplit paid={String(data.revenue_split.paid_share_percent)} organic={String(data.revenue_split.organic_share_percent)} note={data.revenue_split.note} />
          ) : (
            <EmptyState
              title="Divisão indisponível"
              description="Importe a planilha de vendas com a coluna Venda por publicidade: é ela que separa as duas origens."
            />
          )}
        </article>

        <article className="cockpit-panel">
          <div className="cockpit-panel__head">
            <div><h3>Saúde da operação</h3><p>Score e dimensões com fonte declarada</p></div>
            <StatusPill tone={data.health.score == null ? 'neutral' : Number(data.health.score) >= 80 ? 'positive' : Number(data.health.score) >= 50 ? 'warning' : 'negative'}>
              {data.health.label}
            </StatusPill>
          </div>
          {charts?.hasScore ? (
            <div className="cockpit-health">
              <Chart label="Medidor de saúde da operação, de 0 a 100" option={charts.gauge} style={{ height: 170, width: '100%' }} />
              <ul>
                {data.health.dimensions.map((dimension) => (
                  <li key={dimension.key}>
                    <StatusPill tone={dimension.status === 'available' ? 'positive' : 'neutral'} title={dimension.reason ?? undefined}>
                      {dimension.status === 'available' ? 'Disponível' : 'Indisponível'}
                    </StatusPill>
                    <span>{dimension.label}</span>
                    <strong>{dimension.status === 'available' ? dimension.value ?? '—' : 'sem fonte'}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <EmptyState title="Score indisponível" description="Sem pedidos reconhecidos publicados não há base para apurar cancelamentos e devoluções." />
          )}
          <p className="cockpit-footnote">{data.health.note}</p>
        </article>
      </section>
      </Reveal>

      <section className="cockpit-panel cockpit-period-table">
        <div className="cockpit-panel__head">
          <div>
            <h3>Período a período ({granularity === 'week' ? 'WoW' : 'MoM'})</h3>
            <p>Comparação com o período imediatamente anterior; Δ em % ou pontos percentuais</p>
          </div>
        </div>
        <div className="cockpit-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Período</th><th>Impressões</th><th>Cliques</th><th>Investido</th><th>Receita Ads</th>
                <th>ACOS</th><th>Δ ACOS</th><th>TACOS</th><th>Δ TACOS</th><th>Orgânica</th><th>Δ Org.</th>
              </tr>
            </thead>
            <tbody>
              {allSeries.map((row: CockpitSeriesRow) => (
                <tr key={row.key}>
                  <td><strong>{row.label}</strong><small>{row.period_start} a {row.period_end}</small></td>
                  <td>{formatInteger(row.impressions)}</td>
                  <td>{formatInteger(row.clicks)}</td>
                  <td>{money(row.spend)}</td>
                  <td>{money(row.attributed_revenue)}</td>
                  <td>{pct(row.acos_percent)}</td>
                  <td><Delta value={row.deltas.acos_points} points /></td>
                  <td>{pct(row.tacos_percent)}</td>
                  <td><Delta value={row.deltas.tacos_points} points /></td>
                  <td>{money(row.organic_revenue)}</td>
                  <td><Delta value={row.deltas.organic_revenue_percent} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="cockpit-split">
        <article className="cockpit-panel">
          <div className="cockpit-panel__head">
            <div><h3>Funil de conversão</h3><p>Impressões → cliques → vendas atribuídas → receita</p></div>
          </div>
          {charts?.hasFunnel && <Chart label="Etapas da publicidade na mesma escala: impressões, cliques e vendas atribuídas" option={charts.funnel} style={{ height: 130 }} />}
          <div className="cockpit-stage-list">
            {(data.funnel.stages ?? []).map((stage) => (
              <div key={stage.key} className={`cockpit-stage ${stage.available ? '' : 'cockpit-stage--unavailable'}`}>
                <div className="cockpit-stage__head">
                  <strong>{stage.label}</strong>
                  <span>{stage.unit === 'money' ? money(stage.value as DecimalString | null) : stage.available ? formatInteger(stage.value as number | null) : '—'}</span>
                </div>
                <p>{stage.reading}</p>
                {stage.conversion_from_previous_percent != null && (
                  <small>
                    Conversão {pct(stage.conversion_from_previous_percent)} · perda {pct(stage.drop_off_percent)}
                  </small>
                )}
                <em>{stage.action}</em>
              </div>
            ))}
          </div>
          <p className="cockpit-footnote">
            Sem visitas/sessões na origem, a etapa de visita não existe e não é estimada.
          </p>
          {(data.funnel.rate_intervals.ctr || data.funnel.rate_intervals.conversion) && (
            <p className="cockpit-footnote">
              {data.funnel.rate_intervals.ctr && (
                <>
                  CTR {pct(data.funnel.paid.ctr_percent)} · IC 95%{' '}
                  {pct(data.funnel.rate_intervals.ctr.low_percent)} a {pct(data.funnel.rate_intervals.ctr.high_percent)}
                </>
              )}
              {data.funnel.rate_intervals.ctr && data.funnel.rate_intervals.conversion && ' · '}
              {data.funnel.rate_intervals.conversion && (
                <>
                  Conversão {pct(data.funnel.paid.conversion_percent)} · IC 95%{' '}
                  {pct(data.funnel.rate_intervals.conversion.low_percent)} a {pct(data.funnel.rate_intervals.conversion.high_percent)}
                </>
              )}
              . Intervalo descritivo; não prova causalidade.
            </p>
          )}
        </article>

        <article className="cockpit-panel">
          <div className="cockpit-panel__head">
            <div><h3>O que fazer com a verba</h3><p>Mover gastos de anúncios em prejuízo para os rentáveis</p></div>
            <span>{recommendations.length} sugestões</span>
          </div>
          {recommendations.length === 0 ? (
            <EmptyState
              title="Sem recomendação segura"
              description="Quando não há custo por anúncio, o sistema não sugere mover verba: não há base para afirmar rentabilidade."
            />
          ) : (
            <div className="cockpit-recommendations">
              {recommendations.slice(0, 8).map((item, index) => (
                <div key={`${item.ad_id}-${index}`} className={`cockpit-recommendation cockpit-recommendation--${item.action}`}>
                  <StatusPill tone={item.action === 'decrease' ? 'negative' : 'positive'}>{item.label}</StatusPill>
                  <strong>{item.ad_id}</strong>
                  <p>{item.reason}</p>
                  {item.suggested_shift && <small>Realocar até {money(item.suggested_shift)}</small>}
                </div>
              ))}
            </div>
          )}
          <p className="cockpit-footnote">
            Sugestões não alteram campanhas reais. Aplicação é manual e exige confirmação.
          </p>
        </article>
      </section>

      <section className="cockpit-panel cockpit-tree">
        <div className="cockpit-panel__head">
          <div>
            <h3>Campanhas, grupos e anúncios</h3>
            <p>{tree.campaign_count} campanhas · {tree.ad_count} anúncios · apenas gasto efetivo</p>
          </div>
          <label className="cockpit-search">
            <span>Buscar anúncio, SKU ou MLB</span>
            <input value={adSearch} onChange={(event) => setAdSearch(event.target.value)} placeholder="Ex.: MLB123 ou nome do anúncio" />
          </label>
        </div>
        {filteredCampaigns.length === 0 && filteredUngrouped.length === 0 ? (
          <EmptyState
            title={adTerm ? 'Nenhum anúncio encontrado' : 'Nenhuma campanha publicada'}
            description={adTerm ? 'Tente outro MLB, SKU ou parte do título do anúncio.' : 'Importe o relatório de Product Ads para desdobrar campanha, grupo e anúncio.'}
            action={!adTerm ? <Button onClick={() => onNavigate('import')}>Importar</Button> : undefined}
          />
        ) : (
          <div className="cockpit-tree__list">
            {filteredCampaigns.map((campaign) => (
              <details key={campaign.campaign_id} className="cockpit-campaign">
                <summary>
                  <span className="cockpit-campaign__name">{campaign.campaign_name ?? campaign.campaign_id}</span>
                  <span className="cockpit-campaign__id">{campaign.campaign_id}</span>
                  <span>Investido <b>{money(campaign.totals.spend)}</b></span>
                  <span>Receita <b>{money(campaign.totals.attributed_revenue)}</b></span>
                  <span>ACOS <b>{pct(campaign.totals.acos_percent)}</b></span>
                  <span>{campaign.ad_count} anúncios</span>
                </summary>
                {campaign.ad_groups.map((group) => (
                  <div key={group.ad_group_id ?? 'sem-grupo'} className="cockpit-group">
                    <div className="cockpit-group__head">
                      <strong>{group.ad_group_name ?? group.ad_group_id ?? 'Sem grupo declarado'}</strong>
                      <span>{group.ads.length} anúncios</span>
                      <span>Investido {money(group.totals.spend)}</span>
                      <span>ACOS {pct(group.totals.acos_percent)}</span>
                    </div>
                    <div className="cockpit-table-wrap">
                      <table className="ds-table">
                        <thead>
                          <tr>
                            <th>Anúncio</th><th>Impressões</th><th>Cliques</th><th>Investido</th>
                            <th>Receita Ads</th><th>ACOS</th><th>Conversão</th><th>Dependência Ads</th><th>Break-even</th><th>Pós-Ads</th><th>Estado</th><th>Próximo passo</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.ads.slice(0, groupLimits[`${adTerm}:${campaign.campaign_id}:${group.ad_group_id ?? 'sem-grupo'}`] ?? GROUP_ADS_PAGE).map((ad) => (
                            <tr key={ad.ad_id}>
                              <td><strong>{ad.listing_title ?? ad.ad_id}</strong><small>{ad.ad_id}</small></td>
                              <td>{formatInteger(ad.impressions)}</td>
                              <td>{formatInteger(ad.clicks)}</td>
                              <td>{money(ad.spend)}</td>
                              <td>{money(ad.attributed_revenue)}</td>
                              <td>{pct(ad.acos_percent)}</td>
                              <td>{pct(ad.conversion_percent)}</td>
                              <td title={`Receita reconhecida do listing: ${money(ad.recognized_revenue)}`}>{pct(ad.ads_dependency_percent)}</td>
                              <td>{pct(ad.break_even_acos_percent)}</td>
                              <td className={decimalSign(ad.contribution_after_ads) === -1 ? 'cockpit-negative' : 'cockpit-positive'}>
                                {money(ad.contribution_after_ads)}
                              </td>
                              <td>
                                <StatusPill tone={ADOPTION_TONE[ad.status] ?? 'neutral'} title={ad.decision.reason}>
                                  {ADOPTION_LABEL[ad.status] ?? ad.status}
                                </StatusPill>
                              </td>
                              <td><span title={ad.decision.reason}>{ad.decision.label}</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {(groupLimits[`${adTerm}:${campaign.campaign_id}:${group.ad_group_id ?? 'sem-grupo'}`] ?? GROUP_ADS_PAGE) < group.ads.length && (
                        <div className="cockpit-group__more">
                          <span>
                            Mostrando {groupLimits[`${adTerm}:${campaign.campaign_id}:${group.ad_group_id ?? 'sem-grupo'}`] ?? GROUP_ADS_PAGE} de {group.ads.length} anúncios do grupo
                          </span>
                          <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`Mostrar mais anúncios de ${group.ad_group_name ?? group.ad_group_id ?? 'sem grupo'}`}
                            onClick={() => setGroupLimits((prev) => {
                              const key = `${adTerm}:${campaign.campaign_id}:${group.ad_group_id ?? 'sem-grupo'}`
                              return { ...prev, [key]: (prev[key] ?? GROUP_ADS_PAGE) + GROUP_ADS_PAGE }
                            })}
                          >
                            Mostrar mais {Math.min(GROUP_ADS_PAGE, group.ads.length - (groupLimits[`${adTerm}:${campaign.campaign_id}:${group.ad_group_id ?? 'sem-grupo'}`] ?? GROUP_ADS_PAGE))} anúncios
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </details>
            ))}
          </div>
        )}
        <p className="cockpit-footnote">
          Contribuição pós-Ads exige listing_id no anúncio e no pedido. Sem isso, o estado é indeterminado e nenhum custo é copiado.
        </p>
      </section>

      <section className="cockpit-panel cockpit-warnings">
        <h3>Como esta leitura foi construída</h3>
        <ul>{data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        <div className="cockpit-warnings__actions">
          <Button onClick={() => onNavigate('costs')}>Completar receita da conta</Button>
          <Button onClick={() => onNavigate('import')}>Atualizar planilhas</Button>
        </div>
      </section>
    </div>
  )
}
