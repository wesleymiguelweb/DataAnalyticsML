import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { ActiveFilters } from '../../design-system/ActiveFilters'
import { Headline } from '../../design-system/Headline'
import { Callout, EmptyState, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { Reveal } from '../../design-system/Reveal'
import { Sparkline } from '../../design-system/Sparkline'
import { Variation } from '../../design-system/Variation'
import { api } from '../../lib/api'
import { ChevronRight } from 'lucide-react'
import { MlBreakdownCards, type MlBreakdownData } from '../../design-system/MlBreakdownCards'
import { formatDate, formatDateTime, formatDecimal, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { C, alpha, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
type Kpis = { spend: string | null; revenue: string | null; roas: string | null; acos_pct: string | null; tacos_pct?: string | null; clicks: string | null; orders: string | null }
type PrevKpis = {
  month: string | null
  spend: string | null
  revenue: string | null
  roas: string | null
  acos_pct: string | null
  tacos_pct: string | null
}
type TacosBlock = {
  tacos_pct: string | null
  basis: 'sales_report_recognized' | 'gross_traffic' | null
  basis_label: string | null
  spend: string | null
  denominator: string | null
  denominator_source: string | null
  partial: boolean
  note: string
}
type DashboardLevel = {
  level: 'account' | 'brand' | 'campaign' | 'ad'
  label: string
  name: string
  detail?: string | null
  spend: string | null
  revenue: string | null
  share_pct: string | null
  share_label?: string | null
  source: string
  period?: { from: string | null; to: string | null } | null
}
type SalesStatusRow = {
  status_group: string; label: string; recognized: boolean
  orders: string | null; items: number | null; gross_revenue: string | null; avg_ticket: string | null; share_pct: string | null
}
type Bar = {
  campaign: string; brand: string | null; kind: string
  spend: string | null; revenue: string | null; roas: string | null
  clicks: string | null; orders: string | null; lost_budget_pct: string | null; lost_rank_pct: string | null
}
type SellerDashboardData = {
  status: string
  month: string | null
  months_available: string[]
  brand: string | null
  brands_available: string[]
  campaign: string | null
  campaigns_available: string[]
  period: { from: string | null; to: string | null } | null
  data_as_of: string | null
  calculated_at?: string
  kpis: Kpis
  tacos?: TacosBlock | null
  prev_kpis?: PrevKpis | null
  levels?: DashboardLevel[]
  bars: Bar[]
  trend: Array<{ from: string; to: string; spend: string | null; revenue: string | null; roas: string | null }>
  brands: Array<{ brand: string; spend: string | null; revenue: string | null; roas: string | null; acos_pct: string | null; cap_amount: string | null; status: string | null }>
  brands_note?: string | null
  sales_by_status?: SalesStatusRow[]
  ml_breakdown?: MlBreakdownData | null
  notes: string[]
  source: string
}

const BRAND_STATUS: Record<string, { label: string; tone: Tone }> = {
  dentro_da_regra: { label: 'Dentro da regra', tone: 'positive' },
  abaixo_do_piso: { label: 'Abaixo do piso', tone: 'warning' },
  vai_passar_do_teto: { label: 'Vai passar do limite', tone: 'warning' },
  passou_do_teto: { label: 'Passou do limite', tone: 'negative' },
  sem_regra: { label: 'Sem regra', tone: 'neutral' },
  sem_gasto_publicado: { label: 'Sem gasto publicado', tone: 'neutral' },
  sem_marca: { label: 'Informe a marca', tone: 'neutral' },
}

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

const moneyAxis = (value: number) =>
  `R$ ${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}`

function CampaignBars({ bars }: { bars: Bar[] }) {
  const mode = useThemeMode()
  if (!bars.length) return null
  const pal = dvpPalette(mode)
  const height = Math.max(200, bars.length * 46 + 74)
  return (
    <Chart
        label="Gráfico de gasto e receita atribuída por campanha no mês"
        style={{ height }}
        option={{
          legend: { data: ['Gasto em Ads', 'Receita de Ads'], textStyle: { color: C.n600, fontSize: 12 }, top: 0, left: 0 },
          grid: { left: 150, right: 18, top: 34, bottom: 26 },
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            formatter: (params: Array<{ dataIndex: number }>) => {
              const bar = bars[params[0].dataIndex]
              if (!bar) return ''
              return formatRichTooltip({
                title: bar.campaign,
                subtitle: bar.brand ? `Marca: ${bar.brand}` : null,
                rows: [
                  { label: 'Gasto em Ads', value: formatMoney(bar.spend, 'BRL', '—'), dotColor: pal.media },
                  { label: 'Receita de Ads', value: formatMoney(bar.revenue, 'BRL', '—'), dotColor: pal.revenue, tone: 'info' },
                  { label: 'ROAS bruto', value: formatMultiple(bar.roas), dotColor: pal.efficiency, tone: 'info' },
                  ...(bar.clicks ? [{ label: 'Cliques', value: formatDecimal(bar.clicks, 0) ?? '—' }] : []),
                ],
                footer:
                  bar.lost_rank_pct && Number(bar.lost_rank_pct) > 50
                    ? `Perda por posição: ${formatPercent(bar.lost_rank_pct)}`
                    : null,
              })
            },
          },
          xAxis: {
            type: 'value',
            axisLabel: { color: C.n500, fontSize: 12, formatter: moneyAxis },
            splitLine: { lineStyle: { color: C.n100 } },
          },
          yAxis: {
            type: 'category',
            inverse: true,
            data: bars.map((bar) => bar.campaign),
            axisLabel: { color: C.n600, fontSize: 12, width: 138, overflow: 'truncate' },
            axisLine: { lineStyle: { color: C.n300 } },
          },
          series: [
            {
              name: 'Gasto em Ads',
              type: 'bar',
              barMaxWidth: 14,
              // A cor fica na série (não em cada barra): é dela que a legenda tira o quadradinho.
              itemStyle: { color: pal.media, borderRadius: [0, 4, 4, 0] },
              // Valores só para desenhar; os números exibidos vêm do texto decimal da API.
              data: bars.map((bar) => (bar.spend == null ? null : Number(bar.spend))),
            },
            {
              name: 'Receita de Ads',
              type: 'bar',
              barMaxWidth: 14,
              itemStyle: { color: pal.revenue, borderRadius: [0, 4, 4, 0] },
              data: bars.map((bar) => (bar.revenue == null ? null : Number(bar.revenue))),
            },
          ],
        }}
      />
  )
}

function RoasTrend({ points }: { points: SellerDashboardData['trend'] }) {
  const mode = useThemeMode()
  if (!points.length) return null
  const pal = dvpPalette(mode)
  return (
    <Chart
        label="Gráfico de tendência do ROAS por bloco do relatório"
        style={{ height: 220 }}
        option={{
          grid: { left: 52, right: 16, top: 18, bottom: 30 },
          tooltip: {
            trigger: 'axis',
            formatter: (params: Array<{ dataIndex: number }>) => {
              const point = points[params[0].dataIndex]
              if (!point) return ''
              return formatRichTooltip({
                title: `${formatDate(point.from)} a ${formatDate(point.to)}`,
                subtitle: 'Bloco publicado de campanha',
                rows: [
                  { label: 'ROAS bruto', value: formatMultiple(point.roas), dotColor: pal.efficiency, tone: 'info' },
                  { label: 'Gasto em Ads', value: formatMoney(point.spend, 'BRL', '—'), dotColor: pal.media },
                  { label: 'Receita de Ads', value: formatMoney(point.revenue, 'BRL', '—'), dotColor: pal.revenue, tone: 'info' },
                ],
              })
            },
          },
          xAxis: {
            type: 'category',
            data: points.map((point) => `${formatDate(point.from).slice(0, 5)}–${formatDate(point.to).slice(0, 5)}`),
            axisLabel: { color: C.n500, fontSize: 12 },
            axisLine: { lineStyle: { color: C.n300 } },
          },
          yAxis: {
            type: 'value',
            axisLabel: { color: C.n500, fontSize: 12, formatter: (value: number) => `${value}x` },
            splitLine: { lineStyle: { color: C.n100 } },
          },
          series: [{
            name: 'ROAS',
            type: 'line',
            smooth: 0.25,
            symbolSize: 8,
            lineStyle: { color: pal.efficiency, width: 2.5 },
            itemStyle: { color: pal.efficiency },
            areaStyle: { color: alpha(pal.efficiency, 0.1) },
            data: points.map((point) => (point.roas == null ? null : Number(point.roas))),
          }],
        }}
      />
  )
}

/**
 * Escada macro→micro do mês: conta, marca líder, campanha líder e anúncio líder, cada um com a fonte de onde
 * saiu. A participação é calculada dentro da mesma fonte do nível (o gasto da marca vem do relatório por
 * anúncio; o da campanha, do relatório de campanha), então nenhum percentual mistura duas exportações.
 */
function LevelLadder({ levels, tacosPct }: { levels: DashboardLevel[]; tacosPct?: string | null }) {
  if (!levels.length) return null
  return (
    <Reveal delay={60}>
    <section aria-label="Do macro ao micro" className="mt-4">
      <h4 className="bp-heading">Do macro ao micro</h4>
      <p className="mv-muted" style={{ margin: '0 0 8px' }}>
        Onde o mês se concentra, do total da conta até o anúncio que mais gastou. Cada cartão diz de qual relatório veio.
      </p>
      <ol className="m-0 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2 xl:grid-cols-4">
        {levels.map((level, index) => (
          <li
            key={level.level}
            className="relative rounded-lg border border-line bg-surface-subtle p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold tracking-wide text-muted uppercase">{index + 1}. {level.label}</span>
              {index < levels.length - 1 && (
                <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-faint max-xl:hidden" />
              )}
            </div>
            <strong className="mt-1 block truncate text-sm text-ink" title={level.name}>{level.name}</strong>
            <div className="tabular mt-1 text-xl font-bold tracking-tight text-ink">
              {formatMoney(level.spend, 'BRL', '—')}
              <span className="text-xs font-medium text-muted"> gasto</span>
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {level.share_pct ? <>{formatPercent(level.share_pct, { decimals: 1 })} do gasto {level.share_label ?? 'do nível'} · </> : null}
              receita {formatMoney(level.revenue, 'BRL', '—')}
              {level.level === 'account' && tacosPct ? <> · TACOS {formatPercent(tacosPct)}</> : null}
            </div>
            <p className="mt-1.5 text-xs text-faint">Fonte: {level.source}</p>
          </li>
        ))}
      </ol>
    </section>
    </Reveal>
  )
}

/**
 * Painel do vendedor: KPIs do mês, gasto×receita por campanha, tendência do ROAS e tabela por marca.
 * Tudo agregado no servidor (`GET /api/v1/management/dashboard`); esta seção só desenha e filtra.
 */
export function SellerDashboard() {
  const [month, setMonth] = useState('')
  const [brand, setBrand] = useState('')
  const [campaign, setCampaign] = useState('')

  const params = new URLSearchParams()
  if (month) params.set('month', month)
  if (brand) params.set('brand', brand)
  if (campaign) params.set('campaign', campaign)
  const queryString = params.toString()

  const query = useQuery({
    queryKey: ['seller-dashboard', month, brand, campaign],
    queryFn: () => api<SellerDashboardData>(`/api/v1/management/dashboard${queryString ? `?${queryString}` : ''}`),
  })
  const data = query.data
  const activeMonth = month || data?.month || ''
  const prev = data?.prev_kpis ?? null
  const prevLabel = prev?.month
    ? `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(prev.month.slice(5, 7)) - 1]}/${prev.month.slice(0, 4)}`
    : undefined
  const trendNumbers = (field: 'spend' | 'revenue' | 'roas') =>
    (data?.trend ?? []).map((point) => (point[field] == null ? null : Number(point[field])))

  return (
    <div className="content" style={{ paddingBottom: 0 }}>
      <section className="mv-card" aria-label="Painel do vendedor">
        <div className="ab-toolbar" style={{ marginBottom: 0 }}>
          <div>
            {data?.status === 'ok' ? (
              <Headline
                eyebrow="Painel do vendedor"
                lead={<>Gasto de {formatMoney(data.kpis.spend, 'BRL', '—')} em Ads</>}
                rest={
                  <>
                    {' '}com retorno {formatMultiple(data.kpis.roas)}
                    {data.tacos?.tacos_pct
                      ? <> · TACOS {formatPercent(data.tacos.tacos_pct)} sobre {data.tacos.basis_label}</>
                      : null}
                  </>
                }
                description="Onde focar esta semana: gasto, retorno e marcas do mês, a partir do relatório de campanha importado."
              />
            ) : (
              <>
                <h3 className="bp-heading">Painel do vendedor</h3>
                <p className="mv-muted" style={{ margin: 0 }}>
                  Onde focar esta semana: gasto, retorno e marcas do mês, a partir do relatório de campanha importado.
                </p>
              </>
            )}
          </div>
          <div className="bp-row-actions">
            <label className="bp-field">
              Mês
              <select aria-label="Mês do painel" value={activeMonth} onChange={(event) => setMonth(event.target.value)}>
                {(data?.months_available ?? []).map((item) => (
                  <option key={item} value={item}>{monthLabel(item)}</option>
                ))}
              </select>
            </label>
            <label className="bp-field">
              Marca
              <select aria-label="Marca do painel" value={brand} onChange={(event) => { setBrand(event.target.value); setCampaign('') }}>
                <option value="">Todas as marcas</option>
                {(data?.brands_available ?? []).map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>
            <label className="bp-field">
              Campanha
              <select aria-label="Campanha do painel" value={campaign} onChange={(event) => setCampaign(event.target.value)}>
                <option value="">Todas as campanhas</option>
                {(data?.campaigns_available ?? []).map((item) => (
                  <option key={item} value={item}>{item}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div style={{ marginTop: 10 }}>
          <ActiveFilters
            items={[
              ...(brand ? [{ id: 'brand', label: `Marca: ${brand}`, onClear: () => { setBrand(''); setCampaign('') } }] : []),
              ...(campaign ? [{ id: 'campaign', label: `Campanha: ${campaign}`, onClear: () => setCampaign('') }] : []),
            ]}
            onClearAll={() => { setBrand(''); setCampaign('') }}
          />
        </div>

        {query.isLoading && <Skeleton lines={6} />}
        {query.isError && (
          <Callout tone="negative" alert title="Não foi possível montar o painel">
            {(query.error as Error | null)?.message ?? 'Erro.'}{' '}
            <button type="button" className="link-button" onClick={() => void query.refetch()}>Tentar de novo</button>
          </Callout>
        )}

        {data && data.status === 'unavailable' && (
          <EmptyState
            title="Sem relatório de campanha publicado"
            description="Importe o Relatório de campanha (Mercado Ads › Campanhas) para montar o painel. Nenhum número é estimado sem a fonte."
          />
        )}

        {data && data.status === 'ok' && (
          <>
            <div className="mv-tiles" aria-label="KPIs do mês" style={{ marginTop: 12 }}>
              <Reveal delay={0} className="h-full">
              <article className="mv-tile h-full">
                <span className="mv-tile__label">Gasto em Ads</span>
                <strong className="mv-tile__value">{formatMoney(data.kpis.spend, 'BRL', '—')}</strong>
                <Variation current={data.kpis.spend} previous={prev?.spend} inverse suffix={prevLabel} />
                <span className="mv-tile__foot">{formatDecimal(data.kpis.clicks, 0) ?? '—'} cliques</span>
                <Sparkline points={trendNumbers('spend')} />
              </article>
              </Reveal>
              <Reveal delay={60} className="h-full">
              <article className="mv-tile h-full">
                <span className="mv-tile__label">Receita de Ads</span>
                <strong className="mv-tile__value">{formatMoney(data.kpis.revenue, 'BRL', '—')}</strong>
                <Variation current={data.kpis.revenue} previous={prev?.revenue} suffix={prevLabel} />
                <span className="mv-tile__foot">{formatDecimal(data.kpis.orders, 0) ?? '—'} pedidos atribuídos</span>
                <Sparkline points={trendNumbers('revenue')} />
              </article>
              </Reveal>
              <Reveal delay={120} className="h-full">
              <article className="mv-tile h-full" title={data.tacos?.note}>
                <span className="mv-tile__label">TACOS da conta</span>
                <strong className="mv-tile__value">{formatPercent(data.tacos?.tacos_pct ?? data.kpis.tacos_pct ?? null)}</strong>
                <Variation
                  current={data.tacos?.tacos_pct ?? data.kpis.tacos_pct ?? null}
                  previous={prev?.tacos_pct}
                  kind="points"
                  inverse
                  suffix={prevLabel}
                />
                <span className="mv-tile__foot">
                  {data.tacos?.denominator
                    ? <>gasto da conta ÷ {formatMoney(data.tacos.denominator, 'BRL', '—')} ({data.tacos.basis_label})</>
                    : data.tacos?.partial
                      ? 'mês parcial no relatório de visitas'
                      : data.kpis.spend == null ? 'sem relatório de Ads neste mês' : 'sem receita total neste mês'}
                </span>
              </article>
              </Reveal>
              <Reveal delay={180} className="h-full">
              <article className="mv-tile h-full">
                <span className="mv-tile__label">ROAS</span>
                <strong className="mv-tile__value">{formatMultiple(data.kpis.roas)}</strong>
                <Variation current={data.kpis.roas} previous={prev?.roas} suffix={prevLabel} />
                <span className="mv-tile__foot">receita ÷ gasto, no mês</span>
                <Sparkline points={trendNumbers('roas')} />
              </article>
              </Reveal>
              <Reveal delay={240} className="h-full">
              <article className="mv-tile h-full">
                <span className="mv-tile__label">ACOS</span>
                <strong className="mv-tile__value">{formatPercent(data.kpis.acos_pct)}</strong>
                <Variation current={data.kpis.acos_pct} previous={prev?.acos_pct} kind="points" inverse suffix={prevLabel} />
                <span className="mv-tile__foot">gasto ÷ receita atribuída</span>
                <Sparkline
                  points={(data.trend ?? []).map((point) =>
                    point.spend == null || point.revenue == null || Number(point.revenue) === 0
                      ? null
                      : (Number(point.spend) / Number(point.revenue)) * 100,
                  )}
                />
              </article>
              </Reveal>
            </div>

            {data.ml_breakdown && (
              <div className="mt-4">
                <MlBreakdownCards breakdown={data.ml_breakdown} title={`Conciliação Mercado Livre — ${monthLabel(activeMonth)}`} />
              </div>
            )}

            <LevelLadder levels={data.levels ?? []} tacosPct={data.tacos?.tacos_pct ?? data.kpis.tacos_pct ?? null} />

            <h4 className="bp-heading" style={{ marginTop: 16 }}>Gasto × receita por campanha</h4>
            <p className="mv-muted" style={{ margin: '0 0 6px' }}>
              Fonte: relatório de campanha (Mercado Ads › Campanhas)
              {data.period?.from ? <> · {formatDate(data.period.from)} a {formatDate(data.period.to)}</> : null}
            </p>
            <Reveal delay={120}>
              <CampaignBars bars={data.bars} />
            </Reveal>

            <h4 className="bp-heading" style={{ marginTop: 16 }}>Tendência do ROAS por bloco do relatório</h4>
            <p className="mv-muted" style={{ margin: '0 0 6px' }}>
              Fonte: relatório de campanha, conta inteira, um ponto por bloco publicado
            </p>
            <RoasTrend points={data.trend} />

            <h4 className="bp-heading" style={{ marginTop: 16 }}>Marcas no mês</h4>
            <p className="mv-muted" style={{ margin: '0 0 6px' }}>
              Fonte: relatório por anúncio (Mercado Ads › Relatórios › Anúncios patrocinados), via verba por marca
            </p>
            <div className="table-wrap">
              <table className="mv-table ab-table">
                <thead>
                  <tr>
                    <th>Marca</th>
                    <th className="num">Gasto</th>
                    <th className="num">Receita de Ads</th>
                    <th className="num">ROAS</th>
                    <th className="num">Verba</th>
                    <th>Situação</th>
                  </tr>
                </thead>
                <tbody>
                  {data.brands.map((row) => {
                    const status = BRAND_STATUS[row.status ?? ''] ?? { label: row.status ?? '—', tone: 'neutral' as Tone }
                    return (
                      <tr key={row.brand}>
                        <td><strong>{row.brand}</strong></td>
                        <td className="num">{formatMoney(row.spend, 'BRL', '—')}</td>
                        <td className="num">{formatMoney(row.revenue, 'BRL', '—')}</td>
                        <td className="num">{formatMultiple(row.roas)}</td>
                        <td className="num">{row.cap_amount ? formatMoney(row.cap_amount, 'BRL', '—') : 'Sem verba'}</td>
                        <td><StatusPill tone={status.tone}>{status.label}</StatusPill></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {data.brands_note && <p className="mv-muted" role="note" style={{ margin: '6px 0 0' }}>{data.brands_note}</p>}

            <h4 className="bp-heading" style={{ marginTop: 16 }}>Vendas por status</h4>
            {data.sales_by_status && data.sales_by_status.length > 0 ? (
              <div className="table-wrap">
                <table className="mv-table ab-table">
                  <caption className="text-left text-xs text-muted">Pedidos do Relatório de Vendas importado, no mês do painel</caption>
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th className="num">Pedidos</th>
                      <th className="num">Unidades</th>
                      <th className="num">Receita bruta</th>
                      <th className="num">Ticket por pedido</th>
                      <th className="num">% dos pedidos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sales_by_status.map((row) => (
                      <tr key={row.status_group}>
                        <td>
                          <strong>{row.label}</strong>{' '}
                          <span className="text-xs text-muted">
                            {row.recognized ? '· receita reconhecida' : '· fora da receita reconhecida'}
                          </span>
                        </td>
                        <td className="num">{formatDecimal(row.orders, 0) ?? '—'}</td>
                        <td className="num">{row.items === null ? '—' : formatDecimal(String(row.items), 0) ?? '—'}</td>
                        <td className="num">{formatMoney(row.gross_revenue, 'BRL', '—')}</td>
                        <td className="num">{formatMoney(row.avg_ticket, 'BRL', '—')}</td>
                        <td className="num">{formatPercent(row.share_pct, { decimals: 1 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mv-muted" style={{ margin: 0 }}>Vendas por status: sem Relatório de Vendas publicado neste mês.</p>
            )}

            {data.notes.map((note) => <p key={note} className="mv-muted" style={{ margin: '6px 0 0' }}>{note}</p>)}
            <p className="mv-muted" style={{ margin: '8px 0 0' }}>
              Fonte: {data.source} · dados até {formatDate(data.data_as_of, 'não declarado')}
              {data.calculated_at ? <> · calculado em {formatDateTime(data.calculated_at)}</> : null}
            </p>
          </>
        )}
      </section>
    </div>
  )
}
