import { useMemo, useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import { CircleAlert } from 'lucide-react'
import { fieldList } from '../../lib/labels'
import { api } from '../../lib/api'
import { periodDreSchema } from '../../../frontend/contracts/analytics.schema'
import type { PeriodDrePayload } from '../../../frontend/contracts/analytics'
import { decimalSign, formatDate, formatMoney, formatPercent, type DecimalString } from '../../lib/format'
import { Callout, DataStateBadge, EmptyState, Skeleton, StatusPill } from '../../design-system/primitives'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'

import { moneyAxis } from '../../design-system/chartLayout'
import { PALETTES, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
type Props = { onNavigate: (view: string) => void }
type Row = PeriodDrePayload['series'][number]

const GRANULARITY_LABEL = { month: 'Mensal', quarter: 'Trimestral', year: 'Anual' } as const
const CARD = 'rounded-xl border border-line bg-surface'

function Delta({ value, points = false }: { value: DecimalString | null | undefined; points?: boolean }) {
  if (value == null) return <span className="text-sm text-faint">—</span>
  const sign = decimalSign(value)
  return (
    <span className={cx('text-sm font-bold tabular-nums', sign === 1 ? 'text-positive' : sign === -1 ? 'text-negative' : 'text-muted')}>
      {sign === 1 ? '+' : ''}{formatPercent(value)}{points ? ' p.p.' : ''}
    </span>
  )
}

function Kpi({ label, value, hint, tone = 'neutral' }: { label: string; value: string; hint: string; tone?: 'neutral' | 'positive' | 'negative' }) {
  return (
    <article className={cx(CARD, 'flex flex-col gap-1 px-4 py-3')}>
      <span className="text-xs font-semibold tracking-wide text-muted uppercase">{label}</span>
      <strong className={cx('text-xl font-bold tabular-nums', tone === 'negative' ? 'text-negative' : tone === 'positive' ? 'text-positive' : 'text-ink')}>{value}</strong>
      <small className="text-xs leading-normal text-faint">{hint}</small>
    </article>
  )
}

/** Do faturamento ao lucro de um período, degrau por degrau. Degrau sem dado aparece como tal, nunca como zero. */
function PeriodBreakdown({ row, money }: { row: Row; money: (v: DecimalString | null | undefined) => string }) {
  const steps: Array<{ label: string; value: DecimalString | null; sign: 1 | -1 | 0 }> = [
    { label: 'Receita reconhecida', value: row.faturamento, sign: 0 },
    { label: 'Custo do produto (CMV)', value: row.cogs, sign: -1 },
    { label: 'Tarifas do Mercado Livre', value: row.tarifas, sign: -1 },
    { label: 'Frete', value: row.frete, sign: -1 },
    ...(row.ajustes_ml != null ? [{ label: 'Outros ajustes do Mercado Livre (bônus e descontos)', value: row.ajustes_ml, sign: 1 as const }] : []),
    { label: 'Imposto da empresa', value: row.imposto_empresa, sign: -1 },
    ...(row.outros_custos != null ? [{ label: 'Outros custos por venda', value: row.outros_custos, sign: -1 as const }] : []),
    { label: 'Contribuição antes de Ads', value: row.contribuicao_antes_ads, sign: 0 },
    { label: 'Gasto em Ads', value: row.gasto_ads, sign: -1 },
    { label: 'Custo fixo', value: row.custo_fixo, sign: -1 },
    { label: 'Lucro líquido', value: row.lucro_liquido, sign: 0 },
  ]
  const base = Math.abs(Number(row.faturamento ?? 0)) || 1
  return (
    <ol className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label={`Composição de ${row.label}`}>
      {steps.map((step) => {
        const total = step.sign === 0
        const width = step.value == null ? 0 : Math.min(100, (Math.abs(Number(step.value)) / base) * 100)
        return (
          <li key={step.label} className={cx('grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-3 text-sm', total && 'font-semibold')}>
            <span className={total ? 'text-ink' : 'text-text'}>{step.sign === -1 ? '− ' : ''}{step.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-surface-subtle" aria-hidden>
              {step.value != null && (
                <span className={cx('block h-full rounded-full', decimalSign(step.value) === -1 ? 'bg-negative' : total ? 'bg-ink' : 'bg-line-strong')} style={{ width: `${width}%` }} />
              )}
            </span>
            <span className={cx('text-right tabular-nums', step.value == null ? 'text-faint' : 'text-ink')}>
              {step.value == null ? (row.incomplete && step.label === 'Lucro líquido' ? 'vendas incompletas' : 'sem dado') : money(step.value)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * DRE por mês, trimestre ou ano. Período que as vendas não cobrem inteiro fica marcado, sem lucro e sem
 * variação: faturamento de parte dos dias contra Ads e custo fixo do período inteiro não é resultado.
 * Clique num período (gráfico ou tabela) para ver a composição dele.
 */
export function PeriodDreView({ onNavigate }: Props) {
  const themeMode = useThemeMode()
  const [granularity, setGranularity] = useState<'month' | 'quarter' | 'year'>('month')
  const [selected, setSelected] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['period-dre', granularity],
    queryFn: () =>
      api<unknown>(`/api/v1/analytics/period-dre?granularity=${granularity}`).then((payload) =>
        periodDreSchema.parse(payload),
      ),
  })

  const data = query.data as PeriodDrePayload | undefined
  const currency = data?.currency_code ?? 'BRL'
  const money = (value: DecimalString | null | undefined) => formatMoney(value ?? null, currency)
  const pct = (value: DecimalString | null | undefined) => formatPercent(value ?? null, { decimals: 1 })

  const chart = useMemo(() => {
    if (!data?.series.length) return null
    const pal = dvpPalette(themeMode)
    const p = PALETTES[themeMode]
    const MUTED = p.n500
    const GRID = p.n100
    const BAR_PARTIAL = p.n300
    const brl = (value: DecimalString | null | undefined) => formatMoney(value ?? null, currency)
    return {
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' as const }, backgroundColor: p.tooltipBg, borderWidth: 0,
        textStyle: { color: p.tooltipInk, fontSize: 12 },
        formatter: (items: Array<{ dataIndex: number }>) => {
          const row = data.series[items[0].dataIndex]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: row.incomplete ? 'Vendas incompletas neste período' : 'Período completo',
            rows: [
              { label: 'Receita reconhecida', value: brl(row.faturamento), dotColor: pal.revenue },
              { label: 'Lucro líquido', value: row.lucro_liquido == null ? 'Indisponível' : brl(row.lucro_liquido), dotColor: pal.organic, tone: 'info' },
              { label: 'MC %', value: formatPercent(row.margem_contribuicao_percent ?? null, { decimals: 1 }), dotColor: pal.efficiency, tone: 'warning' },
            ],
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: MUTED, fontSize: 12 } },
      grid: { left: 12, right: 16, top: 24, bottom: 36, containLabel: true },
      xAxis: { type: 'category', data: data.series.map((row) => (row.incomplete ? `${row.label}*` : row.label)), axisLabel: { color: MUTED, fontSize: 12, interval: 0 } },
      yAxis: [
        { type: 'value', axisLabel: { color: MUTED, fontSize: 12, formatter: moneyAxis }, splitLine: { lineStyle: { color: GRID } } },
        { type: 'value', axisLabel: { color: MUTED, fontSize: 12, formatter: (value: number) => `${value}%` }, splitLine: { show: false } },
      ],
      series: [
        {
          name: 'Receita reconhecida', type: 'bar', barMaxWidth: 42, itemStyle: { color: pal.revenue },
          data: data.series.map((row) => ({ value: row.faturamento, itemStyle: { color: row.incomplete ? BAR_PARTIAL : pal.revenue, borderRadius: [4, 4, 0, 0] } })),
        },
        // Sem nenhum lucro calculado, a legenda não promete a barra: o motivo está nos cartões.
        ...(data.series.some((row) => row.lucro_liquido != null) ? [{ name: 'Lucro líquido', type: 'bar', barMaxWidth: 42, data: data.series.map((row) => row.lucro_liquido), itemStyle: { color: pal.organic, borderRadius: [4, 4, 0, 0] } }] : []),
        { name: 'Margem de contribuição %', type: 'line', smooth: 0.25, yAxisIndex: 1, symbolSize: 7, data: data.series.map((row) => row.margem_contribuicao_percent), itemStyle: { color: pal.efficiency }, lineStyle: { width: 2 } },
      ],
    }
  }, [data, currency, themeMode])

  const heading = (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl">
        <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Financeiro</span>
        <h2 className="m-0 mt-1 text-xl font-bold text-ink">DRE {GRANULARITY_LABEL[granularity].toLowerCase()}</h2>
        <p className="m-0 mt-1 text-sm text-muted">Quanto entrou, quanto saiu e quanto sobrou em cada período. Nenhum componente ausente virou zero.</p>
      </div>
      <div role="group" aria-label="Granularidade" className="flex gap-1 rounded-full border border-line bg-surface p-1">
        {(['month', 'quarter', 'year'] as const).map((key) => (
          <button key={key} type="button" aria-pressed={granularity === key}
            onClick={() => { setGranularity(key); setSelected(null) }}
            className={cx('h-8 cursor-pointer rounded-full border-0 px-3 font-sans text-xs font-semibold transition-colors',
              granularity === key ? 'bg-ink text-on-strong' : 'bg-transparent text-muted hover:text-ink')}>
            {GRANULARITY_LABEL[key]}
          </button>
        ))}
      </div>
    </header>
  )

  if (query.isLoading) return <div className="flex flex-col gap-4 font-sans">{heading}<Skeleton lines={5} /></div>
  if (query.isError) {
    return <div className="flex flex-col gap-4 font-sans">{heading}<Callout tone="negative" title="Não foi possível calcular a DRE">{(query.error as Error).message}</Callout></div>
  }
  if (!data || data.status === 'unavailable' || data.series.length === 0) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        {heading}
        <EmptyState
          title="Ainda não há vendas publicadas"
          description="Importe o Relatório de Vendas para apurar faturamento, custos e resultado por período."
          action={<Button variant="primary" onClick={() => onNavigate('import')}>Importar dados</Button>}
        />
      </div>
    )
  }

  const kpis = data.kpis
  const comparison = kpis.comparacao
  const incompleteRows = data.series.filter((row) => row.incomplete)
  const comparable = kpis.comparacao_disponivel !== false && kpis.periodo_comparado != null
  const current = data.series.find((row) => row.key === selected) ?? data.series[data.series.length - 1]

  return (
    <div className="flex flex-col gap-4 font-sans">
      {heading}

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <DataStateBadge state={data.coverage_status} />
        <span>
          Vendas de {formatDate(data.data_coverage?.from ?? data.period.from, '—')} a {formatDate(data.data_coverage?.to ?? data.period.to, '—')} ·
          moeda {currency} · regime {data.tax_regime === 'not_declared' ? 'não declarado' : data.tax_regime.replaceAll('_', ' ')} · alíquota {pct(data.effective_tax_rate_percent)} · custo fixo mensal {money(data.fixed_cost_monthly)}
        </span>
      </div>

      {incompleteRows.length > 0 && (
        <div role="note" className="flex flex-wrap items-start gap-3 rounded-md border border-warning bg-warning-soft px-4 py-3 text-sm text-ink">
          <CircleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <strong>{incompleteRows.length === data.series.length ? 'Nenhum período tem vendas completas' : `${incompleteRows.length} período(s) com vendas incompletas`}</strong>
            <span>
              {incompleteRows.map((row) => row.label).join(', ')}: faturamento de parte do período; lucro e variação ficam indisponíveis.
              Importe o relatório de vendas do Mercado Livre filtrado pela data da venda, cobrindo os períodos inteiros.
            </span>
          </div>
          <Button size="sm" variant="primary" onClick={() => onNavigate('import')}>Importar vendas</Button>
        </div>
      )}

      {data.unavailable_components.length > 0 && (
        <Callout tone="warning" title="Resultado incompleto">
          Ainda sem dados para: {fieldList(data.unavailable_components)}. Declare regime tributário, alíquota e custo fixo em Empresa e impostos para liberar o lucro líquido.
        </Callout>
      )}

      <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4" aria-label="Acumulado">
        <Kpi label="Receita reconhecida" value={money(kpis.faturamento_acumulado)} hint="Vendas sem as canceladas e devolvidas. O faturamento bruto do Resumo inclui todas as vendas." />
        <Kpi label="Margem de contribuição" value={`${money(kpis.margem_contribuicao)} · ${pct(kpis.margem_contribuicao_percent)}`} hint="Antes de Ads, sobre a receita reconhecida." tone="positive" />
        <Kpi label="Custos gerais acumulados" value={money(kpis.custo_fixo_acumulado)} hint="Custos gerais que valem em cada mês; sem eles, o custo fixo mensal do perfil." />
        <Kpi label="Lucro líquido" value={kpis.lucro_liquido == null ? 'Indisponível' : `${money(kpis.lucro_liquido)} · ${pct(kpis.lucro_liquido_percent)}`}
          hint={kpis.lucro_liquido == null ? 'Falta imposto, custo do produto ou vendas completas no período.' : 'Depois de imposto da empresa, Ads e custo fixo.'}
          tone={kpis.lucro_liquido == null ? 'neutral' : decimalSign(kpis.lucro_liquido) === -1 ? 'negative' : 'positive'} />
      </section>

      <section className={cx(CARD, 'flex flex-wrap items-center gap-x-8 gap-y-2 px-5 py-3')} aria-label="Comparação com o período anterior">
        <div className="flex flex-col">
          <strong className="text-sm text-ink">{kpis.periodo_comparado ?? 'Sem período anterior'}</strong>
          <span className="text-xs text-muted">{comparable ? 'Último período contra o anterior' : 'Comparação indisponível: um dos períodos não tem vendas completas'}</span>
        </div>
        <div className="flex items-center gap-2"><span className="text-xs text-muted">Receita</span><Delta value={comparable ? comparison.faturamento_percent : null} /></div>
        <div className="flex items-center gap-2"><span className="text-xs text-muted">Lucro</span><Delta value={comparable ? comparison.lucro_percent : null} /></div>
        <div className="flex items-center gap-2"><span className="text-xs text-muted">MC</span><Delta value={comparable ? comparison.margem_contribuicao_points : null} points /></div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className={cx(CARD, 'flex flex-col gap-2 p-5')}>
          <div>
            <h3 className="m-0 text-base font-bold text-ink">Receita, lucro e MC %</h3>
            <p className="m-0 text-xs text-muted">Barras em {currency} · linha da margem em pontos percentuais · * e barra clara = vendas incompletas · clique para detalhar</p>
          </div>
          {chart && (
            <Chart label="Receita, lucro e margem de contribuição por período: barras em reais e linha em pontos percentuais" option={chart} style={{ height: 340 }} notMerge
              onEvents={{ click: (event: { dataIndex: number }) => setSelected(data.series[event.dataIndex]?.key ?? null) }} />
          )}
        </section>
        <section className={cx(CARD, 'flex flex-col gap-3 p-5')} aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="m-0 text-base font-bold text-ink">Composição de {current.label}</h3>
            {current.incomplete
              ? <StatusPill tone="warning">{current.data_from ? `Vendas de ${formatDate(current.data_from)} a ${formatDate(current.data_to ?? null)}` : 'Vendas incompletas'}</StatusPill>
              : <StatusPill tone={current.coverage_status === 'complete_actual' ? 'positive' : 'warning'}>{current.coverage_status === 'complete_actual' ? 'Completo' : 'Custos parciais'}</StatusPill>}
          </div>
          <PeriodBreakdown row={current} money={money} />
        </section>
      </div>

      <section className={cx(CARD, 'flex flex-col gap-2 p-5')}>
        <div>
          <h3 className="m-0 text-base font-bold text-ink">Composição por período</h3>
          <p className="m-0 text-xs text-muted">Tarifa, frete, imposto da empresa, Ads e custo fixo separados. Selecione um período para detalhar.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-sm">
            <thead>
              <tr className="text-xs text-muted">
                {['Período', 'Receita', 'CMV', 'Tarifas', 'Frete', 'Outros ajustes', 'Imposto', ...(data.series.some((row) => row.outros_custos != null) ? ['Outros custos'] : []), 'Contribuição', 'Ads', 'Custo fixo', 'Lucro', 'MC %', 'Vendas'].map((head, index) => (
                  <th key={head} scope="col" className={cx('border-b border-line px-2 py-2 font-semibold', index ? 'text-right' : 'text-left')}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.series.map((row) => (
                <tr key={row.key} className={cx('border-b border-line-subtle', row.key === current.key && 'bg-brand-soft', row.incomplete && 'text-muted')}>
                  <td className="px-2 py-2">
                    <button type="button" onClick={() => setSelected(row.key)} aria-pressed={row.key === current.key}
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink hover:underline">
                      {row.label}
                    </button>
                    <small className="block text-xs text-faint">{formatDate(row.period_start)} a {formatDate(row.period_end)}</small>
                  </td>
                  {[row.faturamento, row.cogs, row.tarifas, row.frete, row.ajustes_ml ?? null, row.imposto_empresa, ...(data.series.some((r) => r.outros_custos != null) ? [row.outros_custos ?? null] : []), row.margem_contribuicao, row.gasto_ads, row.custo_fixo].map((value, index) => (
                    <td key={index} className="px-2 py-2 text-right tabular-nums">{money(value)}</td>
                  ))}
                  <td className={cx('px-2 py-2 text-right font-semibold tabular-nums', row.lucro_liquido == null ? 'text-faint' : decimalSign(row.lucro_liquido) === -1 ? 'text-negative' : 'text-positive')}>
                    {row.lucro_liquido == null && row.incomplete ? 'indisponível' : money(row.lucro_liquido)}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{pct(row.margem_contribuicao_percent)}</td>
                  <td className="px-2 py-2 text-right">
                    {row.incomplete
                      ? <StatusPill tone="warning" title={row.data_from ? `Vendas de ${formatDate(row.data_from)} a ${formatDate(row.data_to ?? null)}` : undefined}>Incompletas</StatusPill>
                      : <StatusPill tone="positive">Período inteiro</StatusPill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className={cx(CARD, 'flex flex-col gap-3 p-5')}>
        <h3 className="m-0 text-base font-bold text-ink">Premissas desta apuração</h3>
        <ul className="m-0 flex flex-col gap-1.5 pl-4 text-sm leading-normal text-text">{data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => onNavigate('company')}>Declarar imposto e custo fixo</Button>
          <Button onClick={() => onNavigate('import')}>Atualizar vendas</Button>
          <Button variant="ghost" onClick={() => onNavigate('tools')}>Ver todas as ferramentas</Button>
        </div>
      </section>
    </div>
  )
}
