import { useMemo, useState } from 'react'
import { fieldList } from '../../lib/labels'
import ReactECharts from 'echarts-for-react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { periodDreSchema } from '../../../frontend/contracts/analytics.schema'
import type { PeriodDrePayload } from '../../../frontend/contracts/analytics'
import { decimalSign, formatMoney, formatPercent, type DecimalString } from '../../lib/format'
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
import './Tools.css'

type Props = { onNavigate: (view: string) => void }

const GRANULARITY_LABEL = { month: 'Mensal', quarter: 'Trimestral', year: 'Anual' } as const

function Delta({ value, points = false }: { value: DecimalString | null | undefined; points?: boolean }) {
  if (value == null) return <span className="tools-delta tools-delta--none">—</span>
  const sign = decimalSign(value)
  return (
    <span className={`tools-delta tools-delta--${sign === 1 ? 'positive' : sign === -1 ? 'negative' : 'none'}`}>
      {formatPercent(value)}{points ? ' p.p.' : ''}
    </span>
  )
}

export function PeriodDreView({ onNavigate }: Props) {
  const [granularity, setGranularity] = useState<'month' | 'quarter' | 'year'>('month')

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
    const labels = data.series.map((row) => row.label)
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' as const },
        backgroundColor: '#172033',
        borderWidth: 0,
        textStyle: { color: '#ffffff', fontSize: 11 },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: '#64748b', fontSize: 10 } },
      grid: { left: 12, right: 16, top: 24, bottom: 34, containLabel: true },
      xAxis: { type: 'category', data: labels, axisLabel: { color: '#64748b', fontSize: 10, interval: 0 } },
      yAxis: [
        {
          type: 'value',
          axisLabel: {
            color: '#94a3b8',
            fontSize: 10,
            formatter: (value: number) => formatMoney(String(value), currency),
          },
          splitLine: { lineStyle: { color: '#edf1f7' } },
        },
        {
          type: 'value',
          axisLabel: { color: '#94a3b8', fontSize: 10, formatter: (value: number) => `${value}%` },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Faturamento',
          type: 'bar',
          data: data.series.map((row) => row.faturamento),
          itemStyle: { color: '#475569', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 42,
        },
        {
          name: 'Lucro líquido',
          type: 'bar',
          data: data.series.map((row) => row.lucro_liquido),
          itemStyle: { color: '#facc15', borderRadius: [4, 4, 0, 0] },
          barMaxWidth: 42,
        },
        {
          name: 'Margem de contribuição %',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 7,
          data: data.series.map((row) => row.margem_contribuicao_percent),
          itemStyle: { color: '#111827' },
        },
      ],
    }
  }, [data, currency])

  if (query.isLoading) {
    return (
      <div className="tools-view">
        <SectionHeading eyebrow="Ferramentas" title="DRE Mensal" description="Carregando o resultado dos períodos..." />
        <Skeleton lines={5} />
      </div>
    )
  }
  if (query.isError) {
    return (
      <div className="tools-view">
        <Callout tone="negative" title="Não foi possível calcular a DRE">{(query.error as Error).message}</Callout>
      </div>
    )
  }
  if (!data || data.status === 'unavailable') {
    return (
      <div className="tools-view">
        <SectionHeading eyebrow="Ferramentas" title="DRE Mensal" description="O mês fechado em uma tela: quanto entrou, quanto saiu e quanto sobrou de verdade." />
        <EmptyState
          title="Ainda não há vendas publicadas"
          description="Importe o Relatório de Vendas para apurar faturamento, custos e resultado por período."
          action={<button className="ds-button ds-button--primary" onClick={() => onNavigate('import')}>Importar dados</button>}
        />
      </div>
    )
  }

  const kpis = data.kpis
  const comparison = kpis.comparacao
  const hasComparison = kpis.periodo_comparado != null

  return (
    <div className="tools-view">
      <SectionHeading
        eyebrow="Ferramentas · Dinheiro"
        title="DRE Mensal"
        description="O mês fechado em uma tela: quanto entrou, quanto saiu e quanto sobrou de verdade. Nenhum componente ausente virou zero."
        actions={
          <div className="tools-granularity" role="group" aria-label="Granularidade">
            {(['month', 'quarter', 'year'] as const).map((key) => (
              <button key={key} className={granularity === key ? 'active' : ''} onClick={() => setGranularity(key)}>
                {GRANULARITY_LABEL[key]}
              </button>
            ))}
          </div>
        }
      />

      <div className="tools-context">
        <DataStateBadge state={data.coverage_status} />
        <SourceNote title={`Regime: ${data.tax_regime} · alíquota: ${pct(data.effective_tax_rate_percent)} · custo fixo mensal: ${money(data.fixed_cost_monthly)}`}>
          Período {data.period.from ?? '—'} a {data.period.to ?? '—'} · moeda {currency} · origem: vendas publicadas + perfil da empresa
        </SourceNote>
      </div>

      {data.unavailable_components.length > 0 && (
        <Callout tone="warning" title="Resultado incompleto">
          Ainda sem dados para: {fieldList(data.unavailable_components)}. Declare regime tributário, alíquota e custo fixo em Empresa e impostos para liberar o lucro líquido.
        </Callout>
      )}

      <section className="tools-kpis">
        <MetricCard label="Receita reconhecida" value={money(kpis.faturamento_acumulado)} hint="Vendas sem as canceladas e devolvidas. O faturamento bruto do Resumo inclui todas as vendas." tone="neutral" />
        <MetricCard
          label="Margem de contribuição"
          value={`${money(kpis.margem_contribuicao)} · ${pct(kpis.margem_contribuicao_percent)}`}
          hint="Contribuição antes de Ads sobre a receita líquida"
          tone="positive"
        />
        <MetricCard label="Custos gerais acumulados" value={money(kpis.custo_fixo_acumulado)} hint="Soma dos custos gerais que valem em cada mês (Custos e despesas); sem eles, o custo fixo mensal do perfil" />
        <MetricCard
          label="Lucro líquido"
          value={`${money(kpis.lucro_liquido)} · ${pct(kpis.lucro_liquido_percent)}`}
          hint="Depois de imposto da empresa, Ads e custo fixo"
          tone={decimalSign(kpis.lucro_liquido) === -1 ? 'negative' : 'positive'}
        />
      </section>

      <section className="tools-comparison">
        <div>
          <strong>{hasComparison ? kpis.periodo_comparado : 'Sem período anterior'}</strong>
          <span>Comparação com o período imediatamente anterior</span>
        </div>
        <div><span>Faturamento</span><Delta value={comparison.faturamento_percent} /></div>
        <div><span>Lucro</span><Delta value={comparison.lucro_percent} /></div>
        <div><span>MC</span><Delta value={comparison.margem_contribuicao_points} points /></div>
      </section>

      <section className="tools-panel">
        <div className="tools-panel__head">
          <div><h3>Faturamento, lucro e MC %</h3><p>Barras em {currency} · linha da margem em pontos percentuais</p></div>
        </div>
        {chart && <ReactECharts option={chart} style={{ height: 320 }} />}
      </section>

      <section className="tools-panel">
        <div className="tools-panel__head">
          <div><h3>Composição por período</h3><p>Tarifa, frete, imposto da empresa, Ads e custo fixo aparecem separados</p></div>
        </div>
        <div className="tools-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Período</th><th>Faturamento</th><th>CMV</th><th>Tarifas</th><th>Frete</th>
                <th>Imposto empresa</th><th>Contribuição</th><th>Gasto Ads</th><th>Custo fixo</th>
                <th>Lucro líquido</th><th>MC %</th><th>Cobertura</th>
              </tr>
            </thead>
            <tbody>
              {data.series.map((row) => (
                <tr key={row.key}>
                  <td><strong>{row.label}</strong><small>{row.period_start} a {row.period_end}</small></td>
                  <td>{money(row.faturamento)}</td>
                  <td>{money(row.cogs)}</td>
                  <td>{money(row.tarifas)}</td>
                  <td>{money(row.frete)}</td>
                  <td>{money(row.imposto_empresa)}</td>
                  <td>{money(row.margem_contribuicao)}</td>
                  <td>{money(row.gasto_ads)}</td>
                  <td>{money(row.custo_fixo)}</td>
                  <td className={decimalSign(row.lucro_liquido) === -1 ? 'tools-negative' : 'tools-positive'}>{money(row.lucro_liquido)}</td>
                  <td>{pct(row.margem_contribuicao_percent)}</td>
                  <td><StatusPill tone={row.coverage_status === 'complete_actual' ? 'positive' : 'warning'}>{row.coverage_status === 'complete_actual' ? 'Completo' : 'Parcial'}</StatusPill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="tools-panel tools-warnings">
        <h3>Premissas desta apuração</h3>
        <ul>{data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        <div className="tools-actions">
          <button className="ds-button" onClick={() => onNavigate('company')}>Declarar imposto e custo fixo</button>
          <button className="ds-button" onClick={() => onNavigate('import')}>Atualizar vendas</button>
          <button className="ds-button" onClick={() => onNavigate('tools')}>Voltar às Ferramentas</button>
        </div>
      </section>
    </div>
  )
}
