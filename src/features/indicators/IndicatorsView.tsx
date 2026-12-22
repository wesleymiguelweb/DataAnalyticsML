import { useState } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { indicatorReviewSchema } from '../../../frontend/contracts/analytics.schema'
import type {
  DecimalString,
  IndicatorAdDetail,
  IndicatorEntityGoal,
  IndicatorReviewPayload,
  IndicatorWeekValue,
} from '../../../frontend/contracts/analytics'
import { decimalSign, formatDecimal, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { Callout, DataStateBadge, SectionHeading, Skeleton, SourceNote } from '../../design-system/primitives'
import { ForecastPanel } from './ForecastPanel'
import './Indicators.css'

import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
type Tab = 'weeks' | 'campaigns' | 'goals' | 'store' | 'ads' | 'forecast'

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'weeks', label: 'Semanas' },
  { id: 'campaigns', label: 'Campanhas' },
  { id: 'goals', label: 'Metas e referências' },
  { id: 'store', label: 'Loja inteira' },
  { id: 'ads', label: 'Anúncios' },
  { id: 'forecast', label: 'Previsão' },
]

function showValue(value: string | number | null, unit: IndicatorWeekValue['unit'], currency: string): string {
  if (value == null) return 'Indisponível'
  if (unit === 'currency') return formatMoney(String(value), currency)
  if (unit === 'percent') return formatPercent(String(value), { decimals: 2 })
  if (unit === 'count') return formatInteger(Number(value))
  return `${value}x`
}

function showChange(value: DecimalString | null, unit: 'percent' | 'points'): string {
  if (value == null) return '—'
  const sign = decimalSign(value) === 1 ? '+' : ''
  if (unit === 'points') return `${sign}${formatDecimal(value, 2)} p.p.`
  return formatPercent(value, { decimals: 1, signed: true })
}

const VERDICTS: Record<string, { label: string; tone: string }> = {
  dentro_do_limite: { label: 'Dentro do limite', tone: 'positive' },
  acima_do_limite: { label: 'Acima do limite', tone: 'negative' },
  na_meta: { label: 'Na meta', tone: 'positive' },
  abaixo_da_meta: { label: 'Abaixo da meta', tone: 'negative' },
  unavailable: { label: 'Indisponível', tone: 'neutral' },
}

function showGoalValue(value: DecimalString | null, unit: IndicatorEntityGoal['unit']): string {
  if (value == null) return 'Indisponível'
  return unit === 'multiple' ? `${value}x` : formatPercent(value, { decimals: 2 })
}

export function IndicatorsView() {
  const [tab, setTab] = useState<Tab>('weeks')
  const [selectedAdId, setSelectedAdId] = useState<string | null>(null)
  useEscapeKey(selectedAdId !== null, () => setSelectedAdId(null))
  const [expandedCampaign, setExpandedCampaign] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ['indicator-review', 4],
    queryFn: () => api<unknown>('/api/v1/analytics/indicator-review?weeks=4')
      .then((payload) => indicatorReviewSchema.parse(payload)),
  })

  if (query.isLoading) {
    return <div className="ind-view"><Skeleton lines={6} /></div>
  }
  if (query.isError || !query.data) {
    return (
      <div className="ind-view">
        <Callout tone="negative" title="Não foi possível apurar os indicadores">
          O servidor não devolveu a leitura. Nenhum valor foi estimado.
        </Callout>
      </div>
    )
  }

  const data = query.data as IndicatorReviewPayload
  const currency = data.currency_code ?? 'BRL'
  const metricIds = data.weekly_history[0] ? Object.keys(data.weekly_history[0].values) : []
  const selectedAd: IndicatorAdDetail | undefined = selectedAdId
    ? data.ad_details.find((item) => item.ad_id === selectedAdId)
    : undefined

  return (
    <div className="ind-view">
      <SectionHeading
        eyebrow="Gestão"
        title="Indicadores"
        description="Semanas, metas, referências, loja inteira e anúncios em uma leitura. Variações apuradas no backend; nenhuma média de mercado é afirmada sem fonte."
        actions={<DataStateBadge state={data.status} />}
      />

      <div className="ind-context">
        <SourceNote title={`Período ${data.period.from ?? 'início'} a ${data.period.to ?? 'fim'} · moeda ${currency}`}>
          Atualizado em {data.data_as_of ?? 'não declarado'} · {data.weeks} semanas solicitadas · {data.weekly_history.length} apuradas
        </SourceNote>
      </div>

      <div className="ind-tabs" role="tablist" aria-label="Seções de indicadores">
        {TABS.map((item) => (
          <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'weeks' && (
        <section className="ind-panel" role="tabpanel">
          <h3>Histórico semanal</h3>
          <p>Valor de cada semana e variação contra a anterior. Razões em pontos percentuais, valores em porcentagem.</p>
          {metricIds.length === 0 ? (
            <p className="ind-empty">São necessárias pelo menos duas semanas publicadas para comparar.</p>
          ) : (
            <div className="ind-table-wrap">
              <table className="ind-table">
                <thead>
                  <tr>
                    <th>Indicador</th>
                    {data.weekly_history.map((week) => <th key={week.key}>{week.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {metricIds.map((metricId) => {
                    const first = data.weekly_history[0]?.values[metricId]
                    return (
                      <tr key={metricId}>
                        <th scope="row">{first?.label ?? metricId}</th>
                        {data.weekly_history.map((week) => {
                          const cell = week.values[metricId]
                          const tone = cell?.change == null ? 'neutral' : decimalSign(cell.change) === 0 ? 'neutral' : cell.direction === 'cost' ? 'negative' : 'positive'
                          return (
                            <td key={week.key}>
                              <strong>{showValue(cell?.value ?? null, cell?.unit ?? 'count', currency)}</strong>
                              <span className={`ind-change ind-change--${tone}`}>{showChange(cell?.change ?? null, cell?.change_unit ?? 'percent')}</span>
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'campaigns' && (
        <div className="ind-campaigns">
          <section className="ind-panel" role="tabpanel">
            <h3>Campanhas com múltiplos anúncios</h3>
            <p>Total da campanha, participação de cada anúncio e evolução semanal. A contribuição da campanha só aparece quando todos os anúncios a declaram.</p>
            {data.campaign_analysis.campaigns.length === 0 ? (
              <p className="ind-empty">Nenhuma campanha publicada com anúncios.</p>
            ) : data.campaign_analysis.campaigns.map((campaign) => {
              const key = campaign.campaign_id ?? 'sem-campanha'
              const expanded = expandedCampaign === key
              const pal = dvpPalette()
              const chart = {
                grid: { left: 8, right: 8, top: 16, bottom: 24, containLabel: true },
                tooltip: {
                  trigger: 'axis' as const,
                  formatter: (input: unknown) => {
                    const params = Array.isArray(input) ? input : [input]
                    const idx = (params[0] as { dataIndex?: number })?.dataIndex ?? 0
                    const week = campaign.weekly[idx]
                    if (!week) return ''
                    return formatRichTooltip({
                      title: week.key,
                      subtitle: campaign.campaign_name ?? campaign.campaign_id ?? 'Campanha',
                      rows: [
                        { label: 'Receita Ads', value: showValue(week.attributed_revenue, 'currency', currency), dotColor: pal.revenue, tone: 'info' },
                        { label: 'Investimento', value: showValue(week.spend, 'currency', currency), dotColor: pal.media, tone: 'warning' },
                      ],
                    })
                  },
                },
                legend: { bottom: 0, itemWidth: 9, itemHeight: 9, textStyle: { color: C.n500, fontSize: 12 } },
                xAxis: { type: 'category' as const, data: campaign.weekly.map((week) => week.key), axisLabel: { color: C.n400, fontSize: 12 } },
                yAxis: { type: 'value' as const, axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => `${Math.round(value)}` }, splitLine: { lineStyle: { color: C.n100 } } },
                series: [
                  { name: 'Receita Ads', type: 'bar' as const, data: campaign.weekly.map((week) => Number(week.attributed_revenue ?? 0)), itemStyle: { color: pal.revenue, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 28 },
                  { name: 'Investimento', type: 'line' as const, smooth: 0.25, data: campaign.weekly.map((week) => Number(week.spend ?? 0)), itemStyle: { color: pal.media }, lineStyle: { width: 2 } },
                ],
              }
              return (
                <article className="ind-campaign-card" key={key}>
                  <header className="ind-campaign-card__head">
                    <div>
                      <strong>{campaign.campaign_name ?? campaign.campaign_id ?? 'Sem campanha'}</strong>
                      <span>{campaign.ad_count} anúncio(s) · concentração {formatPercent(campaign.concentration.top_ad_revenue_share_percent, { decimals: 1 })}</span>
                    </div>
                    <button className="ind-campaign-card__toggle" onClick={() => setExpandedCampaign(expanded ? null : key)}>
                      {expanded ? 'Recolher' : 'Expandir'} <span aria-hidden="true">{expanded ? '−' : '+'}</span>
                    </button>
                  </header>
                  <div className="ind-campaign-kpis">
                    <div><span>Investimento</span><b>{showValue(campaign.totals.spend, 'currency', currency)}</b></div>
                    <div><span>Receita Ads</span><b>{showValue(campaign.totals.attributed_revenue, 'currency', currency)}</b></div>
                    <div><span>ACOS</span><b>{formatPercent(campaign.totals.acos_percent, { decimals: 2 })}</b></div>
                    <div><span>ROAS</span><b>{campaign.totals.roas == null ? 'Indisponível' : `${campaign.totals.roas}x`}</b></div>
                    <div><span>Contribuição pós-Ads</span><b>{showValue(campaign.totals.contribution_after_ads, 'currency', currency)}</b></div>
                  </div>
                  <div className="ind-campaign-body">
                    <div className="ind-campaign-chart">
                      {campaign.weekly.length > 0 ? <Chart label={`Evolução semanal da campanha ${campaign.campaign_name ?? campaign.campaign_id ?? 'sem campanha'}`} option={chart} style={{ height: 150 }} /> : <p>Sem semanas publicadas.</p>}
                    </div>
                    <div className="ind-distribution">
                      <span className="ind-distribution__title">Participação na receita da campanha</span>
                      {campaign.ads.map((ad, index) => {
                        const share = Number(ad.revenue_share_percent ?? 0)
                        return (
                          <div className="ind-bar" key={`${ad.ad_id}-${index}`}>
                            <div className="ind-bar__label"><span>{ad.listing_title ?? ad.ad_id}</span><b>{formatPercent(ad.revenue_share_percent, { decimals: 1 })}</b></div>
                            <div className="ind-bar__track"><div className="ind-bar__fill" style={{ width: `${Math.max(0, Math.min(100, share))}%` }} /></div>
                            <small>ACOS {formatPercent(ad.acos_percent, { decimals: 2 })} · gasto {formatPercent(ad.spend_share_percent, { decimals: 1 })}</small>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  {expanded && (
                    <div className="ind-table-wrap">
                      <table className="ind-table ind-table--compact">
                        <thead><tr><th>Anúncio</th><th>Gasto</th><th>Receita</th><th>% receita</th><th>ACOS</th><th>CVR</th><th>Contribuição</th></tr></thead>
                        <tbody>
                          {campaign.ads.map((ad, index) => (
                            <tr key={`${ad.ad_id}-${index}`}>
                              <th scope="row"><button className="ind-link" onClick={() => { setSelectedAdId(ad.ad_id); setTab('ads') }}>{ad.listing_title ?? ad.ad_id}</button></th>
                              <td>{showValue(ad.spend, 'currency', currency)}</td>
                              <td>{showValue(ad.attributed_revenue, 'currency', currency)}</td>
                              <td>{formatPercent(ad.revenue_share_percent, { decimals: 1 })}</td>
                              <td>{formatPercent(ad.acos_percent, { decimals: 2 })}</td>
                              <td>{formatPercent(ad.cvr_percent, { decimals: 2 })}</td>
                              <td>{showValue(ad.contribution_after_ads, 'currency', currency)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              )
            })}
          </section>

          <section className="ind-panel" role="tabpanel">
            <h3>Distribuição financeira</h3>
            <p>Base: receita líquida {showValue(data.financial_distribution.revenue_base, 'currency', currency)} · custo total {showValue(data.financial_distribution.cost_total, 'currency', currency)}.</p>
            <div className="ind-components">
              {data.financial_distribution.components.map((component) => (
                <div className="ind-bar" key={component.id}>
                  <div className="ind-bar__label"><span>{component.label}</span><b>{showValue(component.value, 'currency', currency)}</b></div>
                  <div className="ind-bar__track"><div className="ind-bar__fill ind-bar__fill--cost" style={{ width: `${Math.max(0, Math.min(100, Number(component.share_of_revenue_percent ?? 0)))}%` }} /></div>
                  <small>{formatPercent(component.share_of_revenue_percent, { decimals: 1 })} da receita</small>
                </div>
              ))}
            </div>
            <div className="ind-table-wrap">
              <table className="ind-table ind-table--compact">
                <thead><tr><th>Campanha</th><th>Participação no gasto Ads</th><th>Participação na receita Ads</th></tr></thead>
                <tbody>
                  {data.financial_distribution.by_campaign.map((campaign, index) => (
                    <tr key={`${campaign.campaign_id}-${index}`}>
                      <th scope="row">{campaign.label ?? campaign.campaign_id}</th>
                      <td>{formatPercent(campaign.share_of_ads_spend_percent, { decimals: 1 })}</td>
                      <td>{formatPercent(campaign.share_of_ads_revenue_percent, { decimals: 1 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.financial_distribution.unavailable_components.length > 0 && (
              <p className="ind-note">Sem valor: {data.financial_distribution.unavailable_components.join(', ')}. Nada foi preenchido com zero.</p>
            )}
          </section>

          <section className="ind-panel" role="tabpanel">
            <h3>Padrões, tendências e oportunidades</h3>
            <p>{data.campaign_analysis.note}</p>
            {data.campaign_analysis.insights.length === 0 ? (
              <p className="ind-empty">Ainda não há padrão apurado com os dados publicados.</p>
            ) : (
              <ul className="ind-insights">
                {data.campaign_analysis.insights.map((insight) => (
                  <li key={insight.id} className={`ind-insight ind-insight--${insight.type}`}>
                    <div><strong>{insight.title}</strong><span>{insight.scope === 'campaign' ? 'Campanha' : 'Anúncio'}: {insight.entity_id}</span></div>
                    <p>{insight.evidence}</p>
                    <p><b>Oportunidade:</b> {insight.suggestion}</p>
                    <small>Confiança {insight.confidence} · heurística, sem causalidade afirmada</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === 'goals' && (
        <div className="ind-columns">
          <section className="ind-panel" role="tabpanel">
            <h3>Metas declaradas</h3>
            <p>Metas vêm de Planejamento. Sem meta, o campo fica indisponível — nunca zero.</p>
            <table className="ind-table ind-table--compact">
              <thead><tr><th>Indicador</th><th>Apurado</th><th>Meta</th><th>Leitura</th></tr></thead>
              <tbody>
                {data.goals.map((goal) => {
                  const verdict = VERDICTS[goal.verdict] ?? VERDICTS.unavailable
                  return (
                    <tr key={goal.metric_id}>
                      <th scope="row">{goal.label}</th>
                      <td>{goal.actual ? formatPercent(goal.actual, { decimals: 2 }) : 'Indisponível'}</td>
                      <td>{goal.target ? formatPercent(goal.target, { decimals: 2 }) : 'Indisponível'}</td>
                      <td><span className={`ind-verdict ind-verdict--${verdict.tone}`}>{verdict.label}</span></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
          <section className="ind-panel ind-panel--wide" role="tabpanel">
            <h3>Metas por campanha e anúncio</h3>
            <p>Metas gravadas no grão campanha ou anúncio em Planejamento. Clique em um anúncio para abrir o painel individual na aba Anúncios.</p>
            {data.campaign_goals.length === 0 && data.ad_details.every((ad) => ad.goals.every((goal) => goal.target == null)) ? (
              <p className="ind-empty">Nenhuma meta por campanha ou anúncio declarada. As metas da conta continuam valendo.</p>
            ) : (
              <div className="ind-table-wrap">
                <table className="ind-table ind-table--compact">
                  <thead><tr><th>Entidade</th><th>Indicador</th><th>Apurado</th><th>Meta</th><th>Leitura</th></tr></thead>
                  <tbody>
                    {data.campaign_goals.flatMap((campaign) =>
                      campaign.goals
                        .filter((goal) => goal.target != null || goal.actual != null)
                        .map((goal) => {
                          const verdict = VERDICTS[goal.verdict] ?? VERDICTS.unavailable
                          return (
                            <tr key={`c-${campaign.entity_id}-${goal.metric_id}`}>
                              <th scope="row">Campanha: {campaign.label ?? campaign.entity_id}</th>
                              <td>{goal.label}</td>
                              <td>{showGoalValue(goal.actual, goal.unit)}</td>
                              <td>{showGoalValue(goal.target, goal.unit)}</td>
                              <td><span className={`ind-verdict ind-verdict--${verdict.tone}`}>{verdict.label}</span></td>
                            </tr>
                          )
                        }),
                    )}
                    {data.ad_details.flatMap((ad) =>
                      ad.goals
                        .filter((goal) => goal.target != null)
                        .map((goal) => {
                          const verdict = VERDICTS[goal.verdict] ?? VERDICTS.unavailable
                          return (
                            <tr key={`a-${ad.ad_id}-${goal.metric_id}`}>
                              <th scope="row">
                                <button className="ind-link" onClick={() => { setSelectedAdId(ad.ad_id); setTab('ads') }}>
                                  Anúncio: {ad.listing_title ?? ad.ad_id}
                                </button>
                              </th>
                              <td>{goal.label}</td>
                              <td>{showGoalValue(goal.actual, goal.unit)}</td>
                              <td>{showGoalValue(goal.target, goal.unit)}</td>
                              <td><span className={`ind-verdict ind-verdict--${verdict.tone}`}>{verdict.label}</span></td>
                            </tr>
                          )
                        }),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="ind-panel" role="tabpanel">
            <h3>Referências de mercado</h3>
            <p>Uma referência só aparece com fonte declarada. Médias gerais não são apresentadas como verdade.</p>
            {data.references.map((reference, index) => (
              <div className="ind-reference" key={`${reference.metric_id}-${index}`}>
                <div><strong>{reference.label}</strong><span>{reference.value ? formatPercent(reference.value, { decimals: 2 }) : 'Indisponível'}</span></div>
                <p>{reference.note}</p>
                {reference.source && <small>Fonte: {reference.source}</small>}
              </div>
            ))}
          </section>
        </div>
      )}

      {tab === 'store' && (
        <section className="ind-panel" role="tabpanel">
          <h3>Ads × loja inteira</h3>
          <p>Contribuição bruta de mídia versus resultado das vendas publicadas, com custo fixo declarado.</p>
          <div className="ind-store-grid">
            <article className="ind-store-card">
              <span className="ind-store-card__label">Somente Ads</span>
              <strong>{showValue(data.store_view.ads.attributed_revenue, 'currency', currency)}</strong>
              <div><span>Receita atribuída</span><b>{data.store_view.ads.contribution ? formatMoney(data.store_view.ads.contribution, currency) : 'Indisponível'}</b></div>
              <div><span>Margem bruta de mídia</span><b>{formatPercent(data.store_view.ads.contribution_margin_percent, { decimals: 2 })}</b></div>
              <div><span>Investimento</span><b>{showValue(data.store_view.ads.spend, 'currency', currency)}</b></div>
              <p>{data.store_view.ads.note}</p>
            </article>
            <article className="ind-store-card ind-store-card--store">
              <span className="ind-store-card__label">Loja inteira</span>
              <strong>{showValue(data.store_view.store.revenue, 'currency', currency)}</strong>
              <div><span>Margem de contribuição</span><b>{formatPercent(data.store_view.store.contribution_margin_before_ads_percent, { decimals: 2 })}</b></div>
              <div><span>Custo fixo</span><b>{showValue(data.store_view.store.fixed_cost, 'currency', currency)}</b></div>
              <div><span>Resultado operacional</span><b>{showValue(data.store_view.store.operational_result, 'currency', currency)}</b></div>
              <p>{data.store_view.store.note}</p>
            </article>
          </div>
          <p className="ind-note">Orgânica: {showValue(data.store_view.organic_revenue, 'currency', currency)} · participação {formatPercent(data.store_view.organic_share_percent, { decimals: 2 })} · base da conta: {data.store_view.account_revenue_source ?? 'não declarada'}</p>
        </section>
      )}

      {tab === 'ads' && (
        <>
          <section className="ind-panel ind-panel--wide" role="tabpanel">
            <h3>Todos os anúncios</h3>
            <p>Clique em um anúncio para abrir o painel individual com métricas, metas e decisão. Nenhuma ação é aplicada na conta.</p>
            <div className="ind-table-wrap">
              <table className="ind-table ind-table--compact">
                <thead>
                  <tr><th>Anúncio</th><th>Campanha</th><th>Investimento</th><th>Receita Ads</th><th>ACOS</th><th>Meta ACOS</th><th>Leitura</th></tr>
                </thead>
                <tbody>
                  {data.ad_details.map((ad, index) => {
                    const acosGoal = ad.goals.find((goal) => goal.metric_id === 'acos')
                    const verdict = VERDICTS[acosGoal?.verdict ?? 'unavailable'] ?? VERDICTS.unavailable
                    return (
                      <tr key={`${ad.ad_id}-${index}`}>
                        <th scope="row"><button className="ind-link" onClick={() => setSelectedAdId(ad.ad_id)}>{ad.listing_title ?? ad.ad_id}</button></th>
                        <td>{ad.campaign_name ?? ad.campaign_id ?? '—'}</td>
                        <td>{showValue(ad.metrics.spend, 'currency', currency)}</td>
                        <td>{showValue(ad.metrics.attributed_revenue, 'currency', currency)}</td>
                        <td>{formatPercent(ad.metrics.acos_percent as DecimalString | null, { decimals: 2 })}</td>
                        <td>{showGoalValue(acosGoal?.target ?? null, 'percent')}</td>
                        <td><span className={`ind-verdict ind-verdict--${verdict.tone}`}>{verdict.label}</span></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
          <div className="ind-columns">
          <section className="ind-panel" role="tabpanel">
            <h3>Anúncios para intensificar</h3>
            <p>Ordenados pela contribuição pós-Ads apurada. Nenhuma ação é aplicada na conta.</p>
            {data.ad_highlights.best.length === 0 ? <p className="ind-empty">Sem contribuição pós-Ads apurada com listing_id.</p> : (
              <ul className="ind-list">
                {data.ad_highlights.best.map((ad, index) => (
                  <li key={`${ad.ad_id}-${index}`}>
                    <strong>{ad.listing_title ?? ad.ad_id}</strong>
                    <span>Contribuição {showValue(ad.contribution_after_ads, 'currency', currency)} · ACOS {formatPercent(ad.acos_percent, { decimals: 2 })} · CVR {formatPercent(ad.cvr_percent, { decimals: 2 })}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="ind-panel" role="tabpanel">
            <h3>Sem retorno direto</h3>
            <p>Anúncios sem receita atribuída declarada na origem.</p>
            {data.ad_highlights.no_direct_return.length === 0 ? <p className="ind-empty">Nenhum anúncio nessa condição.</p> : (
              <ul className="ind-list">
                {data.ad_highlights.no_direct_return.map((ad, index) => (
                  <li key={`${ad.ad_id}-${index}`}>
                    <strong>{ad.listing_title ?? ad.ad_id}</strong>
                    <span>{ad.status} · campanha {ad.campaign_id ?? 'não informada'}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="ind-note">{data.ad_highlights.note}</p>
          </section>
          </div>
        </>
      )}

      {tab === 'forecast' && (
        <section className="ind-panel" role="tabpanel">
          <h3>Previsão</h3>
          <p>
            Série diária observada e projeção com validação walk-forward. O histórico
            manda: sem dias suficientes, a tela mostra o motivo em vez de inventar números.
          </p>
          <ForecastPanel />
        </section>
      )}

      {selectedAd && (() => {
        const ad = selectedAd
        return (
          <div className="ind-overlay" role="presentation" onClick={() => setSelectedAdId(null)}>
            <aside className="ind-drawer" role="dialog" aria-modal="true" aria-label={`Anúncio ${ad.listing_title ?? ad.ad_id}`} onClick={(event) => event.stopPropagation()}>
              <div className="ind-drawer__head">
                <div>
                  <span>Anúncio</span>
                  <h2>{ad.listing_title ?? ad.ad_id}</h2>
                  <p>{ad.campaign_name ?? ad.campaign_id ?? 'Sem campanha'} · {ad.ad_group_name ?? ad.ad_group_id ?? 'Sem grupo'}</p>
                </div>
                <button className="ind-drawer__close" autoFocus onClick={() => setSelectedAdId(null)} aria-label="Fechar painel">×</button>
              </div>

              <div className="ind-drawer__metrics">
                {[
                  ['Impressões', formatInteger(ad.metrics.impressions as number | null)],
                  ['Cliques', formatInteger(ad.metrics.clicks as number | null)],
                  ['CTR', formatPercent(ad.metrics.ctr_percent as DecimalString | null, { decimals: 2 })],
                  ['CVR', formatPercent(ad.metrics.cvr_percent as DecimalString | null, { decimals: 2 })],
                  ['Investimento', showValue(ad.metrics.spend, 'currency', currency)],
                  ['Receita Ads', showValue(ad.metrics.attributed_revenue, 'currency', currency)],
                  ['ACOS', formatPercent(ad.metrics.acos_percent as DecimalString | null, { decimals: 2 })],
                  ['ROAS', ad.metrics.roas == null ? 'Indisponível' : `${ad.metrics.roas}x`],
                  ['Break-even ACOS', formatPercent(ad.metrics.break_even_acos_percent as DecimalString | null, { decimals: 2 })],
                  ['Contribuição pós-Ads', showValue(ad.metrics.contribution_after_ads, 'currency', currency)],
                  ['Receita reconhecida', showValue(ad.metrics.recognized_revenue, 'currency', currency)],
                  ['Dependência de Ads', formatPercent(ad.metrics.ads_dependency_percent as DecimalString | null, { decimals: 2 })],
                ].map(([label, value]) => (
                  <div key={label}><span>{label}</span><strong>{value}</strong></div>
                ))}
              </div>

              <div className="ind-drawer__block">
                <h3>Metas do anúncio</h3>
                {ad.goals.filter((goal) => goal.target != null).length === 0 ? (
                  <p>Meta por anúncio não declarada. A meta da conta continua valendo.</p>
                ) : ad.goals.filter((goal) => goal.target != null).map((goal) => {
                  const verdict = VERDICTS[goal.verdict] ?? VERDICTS.unavailable
                  return (
                    <div key={goal.metric_id} className="ind-drawer__goal">
                      <span>{goal.label}</span>
                      <b>{showGoalValue(goal.actual, goal.unit)} / meta {showGoalValue(goal.target, goal.unit)}</b>
                      <span className={`ind-verdict ind-verdict--${verdict.tone}`}>{verdict.label}</span>
                      {goal.source && <small>Fonte: {goal.source}</small>}
                    </div>
                  )
                })}
              </div>

              <div className="ind-drawer__block">
                <h3>Leitura</h3>
                <p><strong>{ad.decision.label}</strong> — {ad.decision.reason}</p>
                <p>Status: {ad.status} · vínculo com listing: {ad.has_listing_match ? 'presente' : 'ausente'}</p>
                <small>{data.ad_highlights.note}</small>
              </div>
            </aside>
          </div>
        )
      })()}
    </div>
  )
}
