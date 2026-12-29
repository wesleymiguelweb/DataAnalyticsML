import { useMemo } from 'react'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { adminOverviewSchema } from '../../../frontend/contracts/analytics.schema'
import type { AdminOverviewPayload } from '../../../frontend/contracts/analytics'
import { formatDate, formatMoney, formatPercent } from '../../lib/format'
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
import './CashFlowView.css'

import { moneyAxis } from '../../design-system/chartLayout'
import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
type Props = { onNavigate: (view: string) => void }

export function CashFlowView({ onNavigate }: Props) {
  const themeMode = useThemeMode()
  const query = useQuery({
    queryKey: ['admin-overview', 'ws_principal', 'loja_oficial'],
    queryFn: () => api<unknown>('/api/v1/analytics/admin-overview')
      .then((payload) => adminOverviewSchema.parse(payload)),
  })

  const data = query.data as AdminOverviewPayload | undefined
  const currency = data?.currency_code ?? 'BRL'
  const money = (value: string | null | undefined) => formatMoney(value ?? null, currency)
  const pct = (value: string | null | undefined) => formatPercent(value ?? null, { decimals: 1 })

  const chart = useMemo(() => {
    const rows = data?.operational_flow.periods ?? []
    if (!rows.length) return null
    const pal = dvpPalette(themeMode)
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' as const },
        backgroundColor: C.tooltipBg,
        borderWidth: 0,
        textStyle: { color: C.tooltipInk, fontSize: 12 },
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const row = rows[(params[0] as { dataIndex?: number })?.dataIndex ?? 0]
          if (!row) return ''
          return formatRichTooltip({
            title: row.label,
            subtitle: `${row.orders_count} pedido(s) reconhecido(s)`,
            rows: [
              { label: 'Entradas', value: formatMoney(row.inflow, currency), dotColor: pal.profit, tone: 'positive' },
              { label: 'Saídas conhecidas', value: formatMoney(row.outflow, currency), dotColor: pal.loss, tone: 'negative' },
              { label: 'Ads', value: formatMoney(row.ads_spend, currency), dotColor: pal.media, tone: 'warning' },
              { label: 'Resultado pós-Ads', value: formatMoney(row.result_after_ads, currency), dotColor: pal.revenue, tone: 'info' },
            ],
            footer: row.missing.length ? `Lacunas nesta semana: ${row.missing.join(', ')}` : 'Cobertura completa dos custos operacionais',
          })
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid: { left: 12, right: 16, top: 22, bottom: 36, containLabel: true },
      xAxis: {
        type: 'category',
        data: rows.map((row) => row.label),
        axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: rows.length > 6 ? 20 : 0 },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          color: C.n400,
          fontSize: 12,
          formatter: moneyAxis,
        },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      series: [
        { name: 'Entradas', type: 'bar', data: rows.map((row) => row.inflow), itemStyle: { color: pal.profit, borderRadius: [4, 4, 0, 0] } },
        { name: 'Saídas conhecidas', type: 'bar', data: rows.map((row) => row.outflow), itemStyle: { color: pal.loss, borderRadius: [4, 4, 0, 0] } },
        { name: 'Ads', type: 'bar', data: rows.map((row) => row.ads_spend), itemStyle: { color: pal.media, borderRadius: [4, 4, 0, 0] } },
        { name: 'Resultado depois da mídia', type: 'line', smooth: 0.25, data: rows.map((row) => row.result_after_ads), itemStyle: { color: pal.revenue }, lineStyle: { width: 2.5 }, symbolSize: 7 },
      ],
    }
  }, [data, currency, themeMode])

  if (query.isLoading && !data) {
    return (
      <div className="cashflow-view">
        <SectionHeading eyebrow="Fluxo de Caixa" title="Do faturamento ao caixa" />
        <Skeleton lines={6} />
      </div>
    )
  }

  if (query.isError || !data) {
    return (
      <div className="cashflow-view">
        <SectionHeading eyebrow="Fluxo de Caixa" title="Do faturamento ao caixa" />
        <EmptyState
          title="Leitura indisponível"
          description="O servidor não devolveu a mesa de decisão. Nenhum valor foi estimado."
          action={<button className="secondary-button" onClick={() => onNavigate('import')}>Importar dados</button>}
        />
      </div>
    )
  }

  const flow = data.operational_flow
  const coverage = data.cost_coverage

  return (
    <div className="cashflow-view">
      <SectionHeading
        eyebrow="Fluxo de Caixa"
        title="Do faturamento ao caixa"
        description={`${formatDate(data.period.from)} a ${formatDate(data.period.to)} · ${currency} · vendas publicadas e gasto de Ads. Nenhum valor ausente vira zero.`}
        actions={<StatusPill tone="warning">Caixa realizado indisponível</StatusPill>}
      />

      <Callout tone="warning" title="O que este painel é — e o que ainda não é">
        <p>
          O fluxo abaixo é <strong>operacional, por competência</strong>: entradas e saídas são
          reconhecidas na data do pedido. Ele não mostra dinheiro liberado na conta.
        </p>
        <p>{data.cash.reason}</p>
      </Callout>

      <div className="cashflow-metrics">
        <MetricCard
          label="Entradas reconhecidas"
          value={<span className={data.bottom_line.net_revenue == null ? 'is-unavailable' : ''}>{money(data.bottom_line.net_revenue)}</span>}
          hint="Receita líquida dos pedidos reconhecidos; não é crédito bancário."
          badge={<DataStateBadge state={data.bottom_line.status} />}
        />
        <MetricCard
          label="Saídas conhecidas"
          value={<span className={data.bottom_line.known_costs == null ? 'is-unavailable' : ''}>{money(data.bottom_line.known_costs)}</span>}
          hint="Custo do produto, tarifa, frete, imposto e outros custos por venda."
          badge={<DataStateBadge state={flow.status} />}
        />
        <MetricCard
          label="Resultado antes da mídia"
          value={<span className={data.bottom_line.contribution_before_ads == null ? 'is-unavailable' : ''}>{money(data.bottom_line.contribution_before_ads)}</span>}
          hint="Receita líquida menos os custos conhecidos do canal."
          badge={<DataStateBadge state={data.bottom_line.status} />}
        />
        <MetricCard
          label="Mídia"
          value={<span className={data.bottom_line.ads_spend == null ? 'is-unavailable' : ''}>{money(data.bottom_line.ads_spend)}</span>}
          hint="Gasto efetivo de Ads no mesmo período e moeda."
          badge={<DataStateBadge state={data.ads_source ? 'partial_actual' : 'unavailable'} />}
        />
        <MetricCard
          label="Resultado depois da mídia"
          value={<span className={data.bottom_line.result_after_ads == null ? 'is-unavailable' : ''}>{money(data.bottom_line.result_after_ads)}</span>}
          hint="Antes dos custos gerais. Não é o lucro da operação."
          badge={<DataStateBadge state={data.bottom_line.status} />}
        />
      </div>

      <section className="cashflow-panel">
        <div className="cashflow-panel__head">
          <div>
            <h2>Fluxo operacional por semana</h2>
            <p>Entradas e saídas na data do pedido. Semanas sem fato não são preenchidas com zero.</p>
          </div>
          <SourceNote>{flow.note}</SourceNote>
        </div>
        {chart ? (
          <Chart label="Fluxo operacional por semana: entradas e saídas na data do pedido" option={chart} style={{ height: 300 }} />
        ) : (
          <EmptyState title="Sem semanas reconhecidas" description="Publique vendas com data para montar o fluxo operacional." />
        )}
        {flow.periods.length > 0 && (
          <div className="table-wrap cashflow-table">
            <table>
              <thead>
                <tr>
                  <th>Semana</th>
                  <th>Entradas</th>
                  <th>CMV</th>
                  <th>Tarifas</th>
                  <th>Frete</th>
                  <th>Imposto</th>
                  <th>Ajustes e outros custos</th>
                  <th>Resultado antes</th>
                  <th>Ads</th>
                  <th>Resultado depois</th>
                  <th>Cobertura</th>
                </tr>
              </thead>
              <tbody>
                {flow.periods.map((row) => (
                  <tr key={row.key} title={row.missing.length ? `Falta: ${row.missing.join(', ')}` : 'Semana completa'}>
                    <td>{row.label}<small>{row.orders_count} pedido(s)</small></td>
                    <td>{money(row.inflow)}</td>
                    <td>{money(row.cogs)}</td>
                    <td>{money(row.fees)}</td>
                    <td>{money(row.shipping)}</td>
                    <td>{money(row.tax)}</td>
                    <td>{money(row.other_net)}</td>
                    <td>{money(row.contribution_before_ads)}</td>
                    <td>{money(row.ads_spend)}</td>
                    <td>{money(row.result_after_ads)}</td>
                    <td><DataStateBadge state={row.coverage_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="cashflow-columns">
        <section className="cashflow-panel">
          <div className="cashflow-panel__head">
            <div>
              <h2>CMV: onde falta custo</h2>
              <p>{coverage.note}</p>
            </div>
            <DataStateBadge state={coverage.status} />
          </div>
          <div className="cashflow-coverage">
            <strong>{pct(coverage.coverage_percent)}</strong>
            <span>da receita com custo do produto cadastrado</span>
          </div>
          <div className="cashflow-progress"><span style={{ width: `${Math.max(0, Math.min(100, Number(coverage.coverage_percent ?? 0)))}%` }} /></div>
          <div className="cashflow-coverage__line">
            <span>{money(coverage.revenue_with_known_cost)} com custo</span>
            <span>{money(coverage.revenue_without_known_cost)} sem custo</span>
          </div>
          {coverage.gaps.length ? (
            <div className="table-wrap cashflow-table cashflow-table--compact">
              <table>
                <thead><tr><th>SKU</th><th>Receita</th><th>Motivo</th></tr></thead>
                <tbody>
                  {coverage.gaps.map((gap) => (
                    <tr key={gap.sku ?? gap.label}>
                      <td>{gap.label}</td>
                      <td>{money(gap.net_revenue)}</td>
                      <td>{gap.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="cashflow-note">Nenhum SKU reconhecido sem custo completo.</p>
          )}
          <button className="secondary-button" onClick={() => onNavigate(coverage.action.view)}>
            {coverage.action.label}
          </button>
        </section>

        <section className="cashflow-panel">
          <div className="cashflow-panel__head">
            <div>
              <h2>O que falta para o caixa</h2>
              <p>Sem estes campos, o caixa realizado permanece indisponível.</p>
            </div>
            <StatusPill tone="neutral">Não inventado</StatusPill>
          </div>
          <ul className="cashflow-unlock">
            {data.cash.what_unlocks.map((item) => (
              <li key={item.field}>
                <strong>{item.label}</strong>
                <span>{item.why}</span>
              </li>
            ))}
          </ul>
          <p className="cashflow-note">{data.cash.note}</p>
        </section>
      </div>

      <section className="cashflow-panel">
        <div className="cashflow-panel__head">
          <div>
            <h2>Confiança do número</h2>
            <p>Cada componente declara cobertura, origem e o que falta. O painel não compensa lacunas com zero.</p>
          </div>
          <span className="cashflow-count">{data.data_readiness.filter((item) => item.status !== 'complete_actual').length} lacuna(s)</span>
        </div>
        <div className="cashflow-readiness">
          {data.data_readiness.map((item) => (
            <article key={item.id} className={`cashflow-readiness__item cashflow-readiness__item--${item.status}`}>
              <div className="cashflow-readiness__top">
                <strong>{item.label}</strong>
                <DataStateBadge state={item.status} />
              </div>
              <p>{item.detail}</p>
              <div className="cashflow-readiness__foot">
                <span>{item.coverage_percent == null ? 'Cobertura não calculável' : `${pct(item.coverage_percent)} de cobertura`}</span>
                {item.action && (
                  <button className="cashflow-link" onClick={() => onNavigate(item.action!.view)}>
                    {item.action.label} →
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      <details className="cashflow-panel cashflow-method">
        <summary>Como o resultado é formado</summary>
        <p>{data.bottom_line.formula}</p>
        <p>{data.bottom_line.note}</p>
        <ul>
          {data.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      </details>
    </div>
  )
}
