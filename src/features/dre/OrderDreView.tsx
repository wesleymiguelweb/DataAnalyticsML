import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatMoney, formatPercent, type DecimalString } from '../../lib/format'
import {
  MetricCard,
  SectionHeading,
  EmptyState,
  StatusPill,
  Callout,
} from '../../design-system/primitives'
import { orderDreSchema, accountHealthSchema, type OrderDre, type OrderDreGroup } from './schema'
import './OrderDreView.css'

type Props = { onNavigate: (view: string) => void }

// no default date range

export function OrderDreView({ onNavigate }: Props) {
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [applied, setApplied] = useState({ from: '', to: '' })

  const url = useMemo(() => {
    const params = new URLSearchParams()
    params.set('workspace_id', 'ws_principal')
    params.set('profile_id', 'loja_oficial')
    if (applied.from) params.set('date_from', applied.from)
    if (applied.to) params.set('date_to', applied.to)
    return `/api/v1/analytics/order-dre?${params.toString()}`
  }, [applied])

  const query = useQuery({
    queryKey: ['order-dre', applied.from, applied.to],
    queryFn: async () => orderDreSchema.parse(await api<unknown>(url)),
  })
  const healthQuery = useQuery({
    queryKey: ['account-health'],
    queryFn: async () =>
      accountHealthSchema.parse(
        await api<unknown>('/api/v1/analytics/account-health?workspace_id=ws_principal&profile_id=loja_oficial'),
      ),
  })

  const data = query.data as OrderDre | undefined

  const money = (value: DecimalString | null | undefined) =>
    formatMoney(value ?? null, data?.currency_code ?? 'BRL')
  const periodLabel = (period: { from: string | null; to: string | null }) =>
    period.from && period.to ? `${period.from} a ${period.to}` : 'Sem datas disponíveis'

  const applyRange = (from: string, to: string) => {
    setApplied({ from, to })
  }

  if (query.isLoading) {
    return <div className="dre-view"><SectionHeading title="DRE por pedidos" description="Carregando..." /></div>
  }
  if (query.isError) {
    return (
      <div className="dre-view">
        <Callout tone="negative" title="Não foi possível carregar a DRE">
          {(query.error as Error).message}
        </Callout>
      </div>
    )
  }
  if (!data || data.status === 'unavailable' && data.orders.length === 0) {
    return (
      <div className="dre-view">
        <SectionHeading eyebrow="Financeiro" title="DRE por pedidos" description="Receita, custos e contribuição por pedido e SKU a partir das planilhas publicadas." />
        <EmptyState
          title="Nenhum pedido publicado"
          description="Importe o Relatório de Vendas e publique um lote para gerar a DRE."
          action={
            <button className="ds-button ds-button--primary" onClick={() => onNavigate('import')}>
              Importar dados
            </button>
          }
        />
      </div>
    )
  }

  const m = data.metrics
  const waterfall = [
    { label: 'Receita líquida', value: m.net_revenue, tone: 'neutral' },
    { label: 'Tarifas do canal', value: m.sale_fee, tone: 'negative' },
    { label: 'Frete do vendedor', value: m.shipping_cost, tone: 'negative' },
    { label: 'Imposto do canal', value: m.tax_amount, tone: 'negative' },
    { label: 'CMV', value: m.cogs, tone: 'negative' },
    { label: 'Contribuição antes de Ads', value: m.contribution_before_ads, tone: 'positive' },
  ]

  return (
    <div className="dre-view">
      <SectionHeading
        eyebrow="Financeiro"
        title="DRE por pedidos"
        description="Visão gerencial pela data do pedido na planilha. Pedido não representa dinheiro recebido ou liquidado."
        actions={
          <div className="dre-period">
            <input type="date" aria-label="Data inicial" min={data.available_period.from ?? undefined} max={dateTo || data.available_period.to || undefined} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            <input type="date" aria-label="Data final" min={dateFrom || data.available_period.from || undefined} max={data.available_period.to ?? undefined} value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            <button className="ds-button" onClick={() => applyRange(dateFrom, dateTo)}>Aplicar</button>
            <button className="ds-button" onClick={() => { setDateFrom(''); setDateTo(''); applyRange('', '') }}>Limpar</button>
          </div>
        }
      />

      <section className="dre-source-context" aria-label="Período e origem dos dados">
        <div><span>Período disponível na planilha</span><strong>{periodLabel(data.available_period)}</strong></div>
        <div><span>Período financeiro reconhecido</span><strong>{periodLabel(data.period)}</strong></div>
        <p>Os valores seguem a data do pedido. A data de liberação do dinheiro e a conciliação mensal de tarifas exigem relatórios financeiros próprios; eles não são inferidos desta DRE.</p>
      </section>

      {data.unavailable_components.length > 0 && (
        <Callout tone="warning" title="Cobertura parcial">
          Componentes indisponíveis: {data.unavailable_components.join(', ')}. Mapeie os campos na importação ou cadastre custos para completar a DRE.
        </Callout>
      )}
      {data.mixed_currency && (
        <Callout tone="negative" title="Moedas misturadas">
          A DRE não pode ser calculada com moedas diferentes no mesmo escopo.
        </Callout>
      )}

      <div className="dre-cards">
        <MetricCard label="Receita líquida" value={money(m.net_revenue)} tone="neutral" />
        <MetricCard label="Contribuição pré-Ads" value={money(m.contribution_before_ads)} tone="positive" />
        <MetricCard label="Margem pré-Ads" value={formatPercent(m.contribution_margin_before_ads, { decimals: 2 })} tone="neutral" />
        <MetricCard label="COGS" value={money(m.cogs)} tone="neutral" />
        <MetricCard label="Tarifas" value={money(m.sale_fee)} tone="neutral" />
        <MetricCard label="Frete" value={money(m.shipping_cost)} tone="neutral" />
        <MetricCard label="Impostos" value={money(m.tax_amount)} tone="neutral" />
      </div>

      {healthQuery.data && (
        <section className="dre-health">
          <h3>Saúde da conta (inspirado no Metrify)</h3>
          <div className="dre-health__grid">
            <MetricCard label="Score" value={healthQuery.data.score ?? 'Indisponível'} tone={Number(healthQuery.data.score ?? 0) >= 80 ? 'positive' : Number(healthQuery.data.score ?? 0) >= 50 ? 'warning' : 'negative'} />
            <MetricCard label="Status" value={healthQuery.data.label} tone="neutral" />
            <MetricCard label="Pedidos" value={String(healthQuery.data.total_orders)} tone="neutral" />
            <MetricCard label="Cancelamentos" value={`${healthQuery.data.cancelled_orders} (${healthQuery.data.cancellation_rate_percent ?? '0'}%)`} tone="neutral" />
            <MetricCard label="Devoluções" value={`${healthQuery.data.returned_orders} (${healthQuery.data.return_rate_percent ?? '0'}%)`} tone="neutral" />
          </div>
          <p className="dre-health__note">
            Score baseado em cancelamentos e devoluções publicados. Mediação, atrasos e reclamações não estão disponíveis em planilhas.
          </p>
        </section>
      )}

      <section className="dre-waterfall">
        <h3>Cascata da DRE</h3>
        <table className="ds-table">
          <thead>
            <tr>
              <th>Componente</th>
              <th>Valor</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {waterfall.map((item) => (
              <tr key={item.label}>
                <td>{item.label}</td>
                <td><strong>{money(item.value as DecimalString | null)}</strong></td>
                <td><StatusPill tone={item.tone === 'negative' ? 'negative' : 'neutral'}>{item.tone === 'negative' ? 'Dedução' : 'Valor'}</StatusPill></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="dre-tables">
        <h3>Pedidos</h3>
        <div className="dre-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Pedido</th>
                <th>Receita líquida</th>
                <th>Tarifa</th>
                <th>Frete</th>
                <th>Imposto</th>
                <th>COGS</th>
                <th>Contribuição</th>
                <th>Margem</th>
                <th>Cobertura</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((row: OrderDreGroup) => (
                <tr key={row.key}>
                  <td>{row.key}</td>
                  <td>{money(row.net_revenue)}</td>
                  <td>{money(row.sale_fee)}</td>
                  <td>{money(row.shipping_cost)}</td>
                  <td>{money(row.tax_amount)}</td>
                  <td>{money(row.cogs)}</td>
                  <td>{money(row.contribution_before_ads)}</td>
                  <td>{formatPercent(row.contribution_margin_before_ads, { decimals: 2 })}</td>
                  <td><StatusPill tone={row.incomplete ? 'warning' : 'positive'}>{row.coverage_status}</StatusPill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3>SKUs</h3>
        <div className="dre-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Receita líquida</th>
                <th>Tarifa</th>
                <th>Frete</th>
                <th>Imposto</th>
                <th>COGS</th>
                <th>Contribuição</th>
                <th>Margem</th>
                <th>Cobertura</th>
              </tr>
            </thead>
            <tbody>
              {data.skus.map((row: OrderDreGroup) => (
                <tr key={row.key}>
                  <td>{row.key}</td>
                  <td>{money(row.net_revenue)}</td>
                  <td>{money(row.sale_fee)}</td>
                  <td>{money(row.shipping_cost)}</td>
                  <td>{money(row.tax_amount)}</td>
                  <td>{money(row.cogs)}</td>
                  <td>{money(row.contribution_before_ads)}</td>
                  <td>{formatPercent(row.contribution_margin_before_ads, { decimals: 2 })}</td>
                  <td><StatusPill tone={row.incomplete ? 'warning' : 'positive'}>{row.coverage_status}</StatusPill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
