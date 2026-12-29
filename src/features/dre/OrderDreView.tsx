import { useQuery } from '@tanstack/react-query'
import { fieldList } from '../../lib/labels'
import { api } from '../../lib/api'
import { compareDecimals, formatDate, formatInteger, formatMoney, formatPercent, type DecimalString } from '../../lib/format'
import {
  MetricCard,
  SectionHeading,
  EmptyState,
  StatusPill,
  Callout,
  DataStateBadge,
} from '../../design-system/primitives'
import { orderDreSchema, accountHealthSchema, type OrderDre, type OrderDreGroup } from './schema'
import { Button } from '../../design-system/Button'

const SECTION = 'rounded-lg border border-line bg-surface p-3.5'
const SECTION_TITLE = 'm-0 mb-3 text-xs font-bold text-text'

type Props = { onNavigate: (view: string) => void }

// Contagem ou taxa ausente (sem pedido identificável) aparece como "—", nunca como 0 ou 0%.
const healthCount = (value: number | null) => formatInteger(value)
const healthShare = (count: number | null, rate: DecimalString | null) =>
  count == null ? '—' : `${formatInteger(count)} (${formatPercent(rate, { decimals: 2 })})`

// no default date range

export function OrderDreView({ onNavigate }: Props) {
  // Período = seletor do topo (vale para todas as telas).
  const url = '/api/v1/analytics/order-dre?workspace_id=ws_principal&profile_id=loja_oficial'

  const query = useQuery({
    queryKey: ['order-dre'],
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
    period.from && period.to ? `${formatDate(period.from)} a ${formatDate(period.to)}` : 'Sem datas disponíveis'

  if (query.isLoading) {
    return <div className="flex flex-col gap-4 font-sans"><SectionHeading title="DRE por pedidos" description="Carregando..." /></div>
  }
  if (query.isError) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        <Callout tone="negative" title="Não foi possível carregar a DRE">
          {(query.error as Error).message}
        </Callout>
      </div>
    )
  }
  if (!data || data.status === 'unavailable' && data.orders.length === 0) {
    return (
      <div className="flex flex-col gap-4 font-sans">
        <SectionHeading eyebrow="Financeiro" title="DRE por pedidos" description="Receita, custos e contribuição por pedido e SKU a partir das planilhas publicadas." />
        <EmptyState
          title="Nenhum pedido publicado"
          description="Importe o Relatório de Vendas e publique um lote para gerar a DRE."
          action={
            <Button variant="primary" onClick={() => onNavigate('import')}>
              Importar dados
            </Button>
          }
        />
      </div>
    )
  }

  const m = data.metrics
  const hasOther = m.other_costs != null
  const waterfall = [
    { label: 'Receita reconhecida', value: m.net_revenue, tone: 'neutral' },
    { label: 'Tarifas do canal', value: m.sale_fee, tone: 'negative' },
    { label: 'Frete do vendedor', value: m.shipping_cost, tone: 'negative' },
    ...(m.ml_adjustments != null && Number(m.ml_adjustments) !== 0 ? [{ label: 'Bônus, reembolsos parciais e descontos', value: m.ml_adjustments, tone: 'neutral' }] : []),
    { label: 'Imposto', value: m.tax_amount, tone: 'negative' },
    { label: 'Custo do produto e embalagem', value: m.cogs, tone: 'negative' },
    ...(m.other_costs != null ? [{ label: 'Outros custos por venda', value: m.other_costs, tone: 'negative' }] : []),
    { label: 'Contribuição antes de Ads', value: m.contribution_before_ads, tone: 'positive' },
  ]

  // Tabelas da tela mostram o topo; totais acima usam tudo. Lista completa, com filtro e CSV, em Vendas.
  const TABLE_ROWS = 50
  const skuRows = [...data.skus]
    .sort((a, b) => compareDecimals(b.net_revenue ?? '0', a.net_revenue ?? '0'))
    .slice(0, TABLE_ROWS)
  const orderRows = data.orders.slice(0, TABLE_ROWS)
  const ordersTotal = data.orders_total ?? data.orders.length
  const skusTotal = data.skus_total ?? data.skus.length

  return (
    <div className="flex flex-col gap-4 font-sans">
      <SectionHeading
        eyebrow="Financeiro"
        title="DRE por pedidos"
        description="Visão gerencial pela data do pedido na planilha. Pedido não representa dinheiro recebido ou liquidado."
      />

      <section className="grid grid-cols-1 gap-x-3 gap-y-2 rounded-md border border-line bg-surface-subtle p-3 px-3.5 min-[621px]:grid-cols-2" aria-label="Período e origem dos dados">
        <div className="grid min-w-0 gap-1"><span className="text-xs font-bold text-muted">Período disponível na planilha</span><strong className="text-xs font-bold tabular-nums text-text [overflow-wrap:anywhere]">{periodLabel(data.available_period)}</strong></div>
        <div className="grid min-w-0 gap-1"><span className="text-xs font-bold text-muted">Período financeiro reconhecido</span><strong className="text-xs font-bold tabular-nums text-text [overflow-wrap:anywhere]">{periodLabel(data.period)}</strong></div>
        <p className="col-span-full m-0 text-xs leading-normal text-muted">Os valores seguem a data do pedido. A data de liberação do dinheiro e a conciliação mensal de tarifas exigem relatórios financeiros próprios; eles não são inferidos desta DRE.</p>
      </section>

      {data.unavailable_components.length > 0 && (
        <Callout tone="warning" title="Cobertura parcial">
          Ainda sem dados para: {fieldList(data.unavailable_components)}. Informe o custo do produto em Financeiro › Custos e impacto para completar a DRE.
        </Callout>
      )}
      {data.mixed_currency && (
        <Callout tone="negative" title="Moedas misturadas">
          A DRE não pode ser calculada com moedas diferentes no mesmo escopo.
        </Callout>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        <MetricCard label="Receita reconhecida" value={money(m.net_revenue)} hint="Vendas sem as canceladas e devolvidas" tone="neutral" />
        <MetricCard label="Contribuição pré-Ads" value={money(m.contribution_before_ads)} tone="positive" />
        <MetricCard label="Margem pré-Ads" value={formatPercent(m.contribution_margin_before_ads, { decimals: 2 })} tone="neutral" />
        <MetricCard label="COGS" value={money(m.cogs)} tone="neutral" />
        <MetricCard label="Tarifas" value={money(m.sale_fee)} tone="neutral" />
        <MetricCard label="Frete" value={money(m.shipping_cost)} tone="neutral" />
        <MetricCard label="Impostos" value={money(m.tax_amount)} tone="neutral" />
      </div>

      {healthQuery.data && (
        <section className={SECTION}>
          <h3 className={SECTION_TITLE}>Saúde da conta (inspirado no Metrify)</h3>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
            <MetricCard label="Score" value={healthQuery.data.score ?? '—'} tone={Number(healthQuery.data.score ?? 0) >= 80 ? 'positive' : Number(healthQuery.data.score ?? 0) >= 50 ? 'warning' : 'negative'} />
            <MetricCard label="Status" value={healthQuery.data.label} tone="neutral" />
            <MetricCard label="Pedidos" value={healthCount(healthQuery.data.total_orders)} tone="neutral" />
            <MetricCard
              label="Cancelamentos"
              value={
                healthQuery.data.cancelled_orders == null && healthQuery.data.unavailable_components.includes('cancellations')
                  ? 'Não informado'
                  : healthShare(healthQuery.data.cancelled_orders, healthQuery.data.cancellation_rate_percent)
              }
              tone={healthQuery.data.cancelled_orders == null && healthQuery.data.unavailable_components.includes('cancellations') ? 'warning' : 'neutral'}
            />
            <MetricCard
              label="Devoluções"
              value={
                healthQuery.data.returned_orders == null && healthQuery.data.unavailable_components.includes('returns')
                  ? 'Não informado'
                  : healthShare(healthQuery.data.returned_orders, healthQuery.data.return_rate_percent)
              }
              tone={healthQuery.data.returned_orders == null && healthQuery.data.unavailable_components.includes('returns') ? 'warning' : 'neutral'}
            />
          </div>
          <p className="m-0 mt-3 text-xs leading-normal text-faint">
            {healthQuery.data.period?.from && healthQuery.data.period.to
              ? `Pedidos de ${formatDate(healthQuery.data.period.from)} a ${formatDate(healthQuery.data.period.to)}. `
              : ''}
            Score baseado em cancelamentos e devoluções publicados. Mediação, atrasos e reclamações não estão disponíveis em planilhas.
          </p>
        </section>
      )}

      <section className={SECTION}>
        <h3 className={SECTION_TITLE}>Cascata da DRE</h3>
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

      <section className={SECTION}>
        <h3 className={SECTION_TITLE}>Pedidos</h3>
        {ordersTotal > orderRows.length && (
          <p className="text-xs leading-normal text-muted">
            Mostrando os {orderRows.length} pedidos mais recentes de {ordersTotal}. Os totais acima usam todos.
            Para filtrar e exportar todos, use Vendas › Consulta livre (agrupar por Pedido).
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>Pedido</th>
                <th>Receita reconhecida</th>
                <th>Tarifa</th>
                <th>Frete</th>
                <th>Imposto</th>
                {hasOther && <th>Outros custos</th>}
                <th>COGS</th>
                <th>Contribuição</th>
                <th>Margem</th>
                <th>Cobertura</th>
              </tr>
            </thead>
            <tbody>
              {orderRows.map((row: OrderDreGroup) => (
                <tr key={row.key}>
                  <td>{row.key}</td>
                  <td>{money(row.net_revenue)}</td>
                  <td>{money(row.sale_fee)}</td>
                  <td>{money(row.shipping_cost)}</td>
                  <td>{money(row.tax_amount)}</td>
                  {hasOther && <td>{money(row.other_costs)}</td>}
                  <td>{money(row.cogs)}</td>
                  <td>{money(row.contribution_before_ads)}</td>
                  <td>{formatPercent(row.contribution_margin_before_ads, { decimals: 2 })}</td>
                  <td><DataStateBadge state={row.coverage_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className={SECTION_TITLE}>SKUs</h3>
        {skusTotal > skuRows.length && (
          <p className="text-xs leading-normal text-muted">
            Os {skuRows.length} SKUs de maior receita líquida, de {skusTotal}. Os demais estão em Vendas › Produtos e SKUs.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>SKU</th>
                <th>Receita reconhecida</th>
                <th>Tarifa</th>
                <th>Frete</th>
                <th>Imposto</th>
                {hasOther && <th>Outros custos</th>}
                <th>COGS</th>
                <th>Contribuição</th>
                <th>Margem</th>
                <th>Cobertura</th>
              </tr>
            </thead>
            <tbody>
              {skuRows.map((row: OrderDreGroup) => (
                <tr key={row.key}>
                  <td>{row.key}</td>
                  <td>{money(row.net_revenue)}</td>
                  <td>{money(row.sale_fee)}</td>
                  <td>{money(row.shipping_cost)}</td>
                  <td>{money(row.tax_amount)}</td>
                  {hasOther && <td>{money(row.other_costs)}</td>}
                  <td>{money(row.cogs)}</td>
                  <td>{money(row.contribution_before_ads)}</td>
                  <td>{formatPercent(row.contribution_margin_before_ads, { decimals: 2 })}</td>
                  <td><DataStateBadge state={row.coverage_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
