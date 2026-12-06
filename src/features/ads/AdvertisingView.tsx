import { useMemo, useState } from 'react'
import ReactECharts from 'echarts-for-react'
import { Calculator, Info, Megaphone, RefreshCw, Search, Upload } from 'lucide-react'
import type { ConversionFunnelPayload } from '../../../frontend/contracts/analytics'
import type { CompanyContext } from '../../design-system/DataContextBar'
import { DataContextBar } from '../../design-system/DataContextBar'
import { FrostedEmpty, LollipopChart, StatusPill } from '../../design-system/primitives'
import { compareDecimals, decimalSign, formatInteger, formatMoney, formatMultiple, formatPercent, type DecimalString } from '../../lib/format'
import { readImpressionLoss } from './impressionLoss'
import './AdvertisingView.css'

export type AdsAnalysisItem = {
  id: string
  title: string
  campaign_name: string | null
  ad_title: string | null
  sku: string | null
  listing_type: string
  sale_price: DecimalString
  cogs: DecimalString
  packaging_cost: DecimalString
  platform_fee_percent: DecimalString
  tax_rate_percent: DecimalString
  organic_revenue: DecimalString
  organic_units: number
  organic_clicks: number
  current_spend: DecimalString
  current_revenue: DecimalString
  ads_units: number
  ads_clicks: number
  current_acos_percent: DecimalString
  break_even_acos_percent: DecimalString
  current_roas_multiple: DecimalString
  tacos_percent: DecimalString
  contribution_after_ads: DecimalString
  total_gross_revenue: DecimalString
  contribution_margin_percent: DecimalString
  ads_revenue_share_percent: DecimalString
  lost_impression_share_budget: DecimalString
  lost_impression_share_rank: DecimalString
  health_cluster: 'champion' | 'drain' | 'opportunity_budget' | 'opportunity_rank'
  recommended_action: string
  analyst_notes: string
  updated_at?: string | null
}

type Props = {
  analyses: AdsAnalysisItem[]
  company?: CompanyContext | null
  marginChart: object
  openEdit: (item: AdsAnalysisItem) => void
  funnel?: ConversionFunnelPayload
  funnelLoading: boolean
  funnelError: boolean
  funnelRange: { from: string; to: string }
  setFunnelRange: (range: { from: string; to: string }) => void
  openImports: () => void
  onOpenCalculator: () => void
  onRefresh: () => void
}

const CLUSTER_META: Record<AdsAnalysisItem['health_cluster'], { label: string; typeLabel: string; tone: 'positive' | 'negative' | 'info' | 'warning' }> = {
  champion: { label: 'Campeão', typeLabel: 'Rentabilidade', tone: 'positive' },
  opportunity_budget: { label: 'Escalar verba', typeLabel: 'Crescimento', tone: 'info' },
  opportunity_rank: { label: 'Otimizar rank', typeLabel: 'Visibilidade', tone: 'warning' },
  drain: { label: 'Dreno', typeLabel: 'Revisar', tone: 'negative' },
}

export function AdvertisingView({
  analyses,
  company,
  marginChart,
  openEdit,
  funnel,
  funnelLoading,
  funnelRange,
  setFunnelRange,
  openImports,
  onOpenCalculator,
  onRefresh,
}: Props) {
  const [search, setSearch] = useState('')
  const [clusterFilter, setClusterFilter] = useState<string>('all')

  const paid = funnel?.paid
  const currency = paid?.currency_code ?? 'BRL'
  const series = useMemo(() => funnel?.ads_time_series?.weekly ?? [], [funnel?.ads_time_series?.weekly])
  const hasPaidData = Boolean(paid && (paid.spend != null || paid.attributed_revenue != null))

  const spendPoints = useMemo(() => {
    if (series.length) {
      return series.slice(-7).map((row) => ({
        label: row.label.slice(0, 6),
        value: row.spend == null ? null : Number(row.spend),
      }))
    }
    return Array.from({ length: 7 }, () => ({ value: null }))
  }, [series])

  const revenuePoints = useMemo(() => {
    if (series.length) {
      return series.slice(-7).map((row) => ({
        label: row.label.slice(0, 6),
        value: row.attributed_revenue == null ? null : Number(row.attributed_revenue),
      }))
    }
    return Array.from({ length: 7 }, () => ({ value: null }))
  }, [series])

  const roasPoints = useMemo(() => {
    if (series.length) {
      return series.slice(-7).map((row) => ({
        label: row.label.slice(0, 6),
        value: row.roas_multiple == null ? null : Number(row.roas_multiple),
      }))
    }
    return Array.from({ length: 7 }, () => ({ value: null }))
  }, [series])

  // Aggregate active campaigns breakdown by cluster type from operational analyses when available
  const campaignGroups = useMemo(() => {
    const groups = [
      { key: 'champion', label: 'Rentabilidade', color: '#84cc16', count: 0, orders: 0, rev: 0 },
      { key: 'opportunity_budget', label: 'Crescimento', color: '#3b82f6', count: 0, orders: 0, rev: 0 },
      { key: 'opportunity_rank', label: 'Visibilidade', color: '#a855f7', count: 0, orders: 0, rev: 0 },
    ]
    let totalRev = 0
    for (const item of analyses) {
      const r = Number(item.current_revenue || 0)
      totalRev += r
      const target = groups.find((g) => g.key === item.health_cluster)
      if (target) {
        target.count += 1
        target.orders += item.ads_units
        target.rev += r
      }
    }
    return {
      totalCount: analyses.length,
      totalRev,
      rows: groups.map((g) => ({
        ...g,
        sharePct: totalRev > 0 ? (g.rev / totalRev) * 100 : null,
      })),
    }
  }, [analyses])

  const filteredAnalyses = useMemo(() => {
    const term = search.trim().toLowerCase()
    return analyses.filter((item) => {
      const matchesCluster = clusterFilter === 'all' || item.health_cluster === clusterFilter
      const matchesTerm =
        !term ||
        `${item.campaign_name ?? ''} ${item.ad_title ?? ''} ${item.title} ${item.sku ?? ''}`
          .toLowerCase()
          .includes(term)
      return matchesCluster && matchesTerm
    })
  }, [analyses, search, clusterFilter])

  const lossRanked = useMemo(
    () =>
      analyses
        .slice()
        .sort((left, right) => {
          const rightMax =
            compareDecimals(right.lost_impression_share_rank, right.lost_impression_share_budget) >= 0
              ? right.lost_impression_share_rank
              : right.lost_impression_share_budget
          const leftMax =
            compareDecimals(left.lost_impression_share_rank, left.lost_impression_share_budget) >= 0
              ? left.lost_impression_share_rank
              : left.lost_impression_share_budget
          return compareDecimals(rightMax, leftMax)
        })
        .slice(0, 6),
    [analyses],
  )

  return (
    <div className="content ads-view">
      <header className="ads-hero">
        <div>
          <div className="ads-hero__title">
            <h2>Publicidade</h2>
            <span className="ads-ml-pill" title="Mercado Livre Product Ads">ML</span>
          </div>
          <p>Quanto o anúncio come do seu lucro, campanha por campanha.</p>
        </div>

        <div className="ads-hero__controls">
          <div className="ads-date-range" aria-label="Período de publicidade">
            <input
              type="date"
              value={funnelRange.from}
              min={funnel?.available_period.from ?? undefined}
              max={funnelRange.to || funnel?.available_period.to || undefined}
              onChange={(e) => setFunnelRange({ ...funnelRange, from: e.target.value })}
              aria-label="Data inicial"
            />
            <span>→</span>
            <input
              type="date"
              value={funnelRange.to}
              min={funnelRange.from || funnel?.available_period.from || undefined}
              max={funnel?.available_period.to ?? undefined}
              onChange={(e) => setFunnelRange({ ...funnelRange, to: e.target.value })}
              aria-label="Data final"
            />
            {(funnelRange.from || funnelRange.to) && (
              <button
                type="button"
                className="secondary-button"
                style={{ height: 28, padding: '0 8px', fontSize: 10 }}
                onClick={() => setFunnelRange({ from: '', to: '' })}
              >
                Limpar
              </button>
            )}
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onOpenCalculator}
            title="Abrir Calculadora de Lucro & Ads"
            aria-label="Abrir Calculadora de Lucro & Ads"
          >
            <Calculator size={16} />
          </button>
          <button type="button" className="primary-button" onClick={openImports}>
            <Upload size={14} /> Importar Ads
          </button>
        </div>
      </header>

      <DataContextBar analyses={analyses} company={company} />

      {/* 4-Column Cargoos Publicidade Bento Grid */}
      <section className="ads-bento" aria-label="Resumo de publicidade">
        {/* Col 1: Stacked Investido em Ads + Vendas por Ads */}
        <div className="ads-bento__stack">
          <article className="ads-card">
            <div className="ads-card__head">
              <h3>Investido em Ads</h3>
              <span title="Gasto efetivo confirmado pela origem"><Info size={14} /></span>
            </div>
            {hasPaidData && paid?.spend != null ? (
              <>
                <div className="ads-metric-row">
                  <strong>{formatMoney(paid.spend, currency)}</strong>
                  <small>CPC {paid.cpc ? formatMoney(paid.cpc, currency) : 'Indisponível'}</small>
                </div>
                <LollipopChart points={spendPoints} color="#84cc16" />
              </>
            ) : (
              <>
                <FrostedEmpty label={funnelLoading ? 'Carregando…' : 'Sem dados neste período'} />
                <LollipopChart points={spendPoints} color="#d1d5db" />
              </>
            )}
          </article>

          <article className="ads-card">
            <div className="ads-card__head">
              <h3>Vendas por Ads</h3>
              <span title="Receita atribuída pela fonte (não equivale a lucro)"><Info size={14} /></span>
            </div>
            {hasPaidData && paid?.attributed_revenue != null ? (
              <>
                <div className="ads-metric-row">
                  <strong>{formatMoney(paid.attributed_revenue, currency)}</strong>
                  <small>{formatInteger(paid.attributed_orders)} pedidos atribuídos</small>
                </div>
                <LollipopChart points={revenuePoints} color="#22c55e" />
              </>
            ) : (
              <>
                <FrostedEmpty label={funnelLoading ? 'Carregando…' : 'Sem dados neste período'} />
                <LollipopChart points={revenuePoints} color="#d1d5db" />
              </>
            )}
          </article>
        </div>

        {/* Col 2: Campanhas ativas */}
        <article className="ads-card">
          <div className="ads-card__head">
            <h3>Campanhas ativas</h3>
            <span title="Distribuição por estratégia / saúde operacional"><Info size={14} /></span>
          </div>
          <div className="ads-metric-row">
            <strong>{campaignGroups.totalCount > 0 ? campaignGroups.totalCount : '—'}</strong>
            <small>{campaignGroups.totalCount > 0 ? 'análises / campanhas cadastradas' : 'Sem campanhas ativas'}</small>
          </div>

          <div className="ads-seg-bar" aria-hidden="true">
            {campaignGroups.totalCount > 0 ? (
              campaignGroups.rows.map((g) => (
                <span
                  key={g.key}
                  style={{
                    width: `${Math.max(6, (g.count / Math.max(campaignGroups.totalCount, 1)) * 100)}%`,
                    background: g.color,
                  }}
                />
              ))
            ) : (
              <span style={{ width: '100%', background: '#e5e7eb' }} />
            )}
          </div>

          <div className="ads-seg-legend">
            {campaignGroups.rows.map((g) => (
              <span key={g.key}>
                <i style={{ background: g.color }} />
                {g.label}
              </span>
            ))}
          </div>

          {campaignGroups.totalCount === 0 ? (
            <FrostedEmpty label="Sem campanhas neste período" />
          ) : (
            <table className="ads-mini-table">
              <thead>
                <tr>
                  <th>Tipo de campanha</th>
                  <th>Ativas</th>
                  <th>Vendas</th>
                  <th>% fat.</th>
                </tr>
              </thead>
              <tbody>
                {campaignGroups.rows.map((g) => (
                  <tr key={g.key}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <i className="cg-cat-dot" style={{ background: g.color, marginRight: 0 }} />
                        {g.label}
                      </span>
                    </td>
                    <td>{g.count}</td>
                    <td>{g.orders}</td>
                    <td>{g.sharePct == null ? '—' : `${g.sharePct.toFixed(1)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </article>

        {/* Col 3: Retorno sobre Ads (ROAS) + ACOS / TACOS */}
        <article className="ads-card">
          <div className="ads-card__head">
            <h3>Retorno sobre Ads (ROAS)</h3>
            <span title="Receita atribuída ÷ Gasto em Ads"><Info size={14} /></span>
          </div>
          {hasPaidData && paid?.roas_multiple != null ? (
            <div className="ads-metric-row">
              <strong>{formatMultiple(paid.roas_multiple)}</strong>
              <small>retorno bruto de mídia</small>
            </div>
          ) : (
            <FrostedEmpty label="ROAS indisponível" />
          )}

          <table className="ads-mini-table">
            <thead>
              <tr>
                <th>Métrica</th>
                <th>Atual</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>ACOS</td>
                <td><strong>{formatPercent(paid?.acos_percent ?? null, { decimals: 2 })}</strong></td>
                <td>
                  <span className={`cg-badge ${paid?.acos_percent ? 'cg-badge--lime' : 'cg-badge--neutral'}`}>
                    {paid?.acos_percent ? 'Medido' : 'Indisponível'}
                  </span>
                </td>
              </tr>
              <tr>
                <td>TACOS</td>
                <td><strong>Indisponível</strong></td>
                <td>
                  <span className="cg-badge cg-badge--neutral" title="Exige receita total do perfil declarada em Custos e Metas">
                    Requer total conta
                  </span>
                </td>
              </tr>
            </tbody>
          </table>

          <LollipopChart points={roasPoints} color="#84cc16" />
        </article>

        {/* Col 4: Funil de conversão */}
        <article className="ads-card">
          <div className="ads-card__head">
            <h3>Funil de conversão</h3>
            <span title="Impressões → Cliques → Pedidos atribuídos"><Info size={14} /></span>
          </div>
          <div className="ads-metric-row">
            <strong>{paid?.conversion_percent ? formatPercent(paid.conversion_percent, { decimals: 2 }) : '—'}</strong>
            <small>conversão clique → pedido</small>
          </div>

          <svg viewBox="0 0 260 110" className="ads-funnel-svg" aria-hidden="true">
            <defs>
              <linearGradient id="cgFunnelGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#e5e7eb" />
                <stop offset="50%" stopColor="#d9f99d" />
                <stop offset="100%" stopColor="#a3e635" />
              </linearGradient>
            </defs>
            <path
              d="M 8,14 C 70,14 90,34 130,38 C 170,42 200,48 252,50 L 252,60 C 200,62 170,68 130,72 C 90,76 70,96 8,96 Z"
              fill={hasPaidData ? 'url(#cgFunnelGrad)' : '#f3f4f6'}
            />
            <line x1="90" y1="8" x2="90" y2="104" stroke="#e5e7eb" strokeDasharray="3 3" />
            <line x1="175" y1="8" x2="175" y2="104" stroke="#e5e7eb" strokeDasharray="3 3" />
          </svg>

          <div className="ads-funnel-stages">
            <div>
              <span>Impressões</span>
              <strong>{paid?.impressions != null ? formatInteger(paid.impressions) : '—'}</strong>
            </div>
            <div>
              <span>Cliques</span>
              <strong>{paid?.clicks != null ? formatInteger(paid.clicks) : '—'}</strong>
            </div>
            <div>
              <span>Vendas</span>
              <strong>{paid?.attributed_orders != null ? formatInteger(paid.attributed_orders) : '—'}</strong>
            </div>
          </div>

          <div className="ads-funnel-rates">
            <div>
              <span>Cliques por impressão (CTR)</span>
              <strong>{formatPercent(paid?.ctr_percent ?? null, { decimals: 2 })}</strong>
            </div>
            <div>
              <span>Vendas por impressão</span>
              <strong>{formatPercent(paid?.orders_per_impression_percent ?? null, { decimals: 2 })}</strong>
            </div>
          </div>
        </article>
      </section>

      {/* Bottom Campanhas Table Card */}
      <section className="ads-campaigns-card">
        <div className="ads-campaigns-head">
          <div className="ads-campaigns-title">
            <Megaphone size={16} />
            <h3>Campanhas e anúncios</h3>
            <span className="ads-campaigns-count">{filteredAnalyses.length}</span>
          </div>
          <div className="ads-campaigns-tools">
            <label className="ads-search-input">
              <Search size={14} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar campanha ou SKU"
                aria-label="Buscar campanha"
              />
            </label>
            <select
              value={clusterFilter}
              onChange={(e) => setClusterFilter(e.target.value)}
              style={{ height: 36, borderRadius: 9, border: '1px solid var(--ds-line)', padding: '0 10px', fontSize: 12 }}
              aria-label="Filtrar por tipo"
            >
              <option value="all">Todos os tipos</option>
              <option value="champion">Rentabilidade</option>
              <option value="opportunity_budget">Crescimento</option>
              <option value="opportunity_rank">Visibilidade</option>
              <option value="drain">Drenos</option>
            </select>
            <button type="button" className="icon-button" onClick={onRefresh} title="Atualizar">
              <RefreshCw size={15} />
            </button>
          </div>
        </div>

        {filteredAnalyses.length === 0 ? (
          <FrostedEmpty
            label="Nenhuma campanha ou análise encontrada neste filtro"
            action={openImports}
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome da campanha / Anúncio</th>
                  <th>Status</th>
                  <th>Tipo</th>
                  <th>Pedidos Ads</th>
                  <th>Investido</th>
                  <th>Faturado Ads</th>
                  <th>Lucro pós-Ads</th>
                  <th>ROAS</th>
                  <th>ACOS / Teto</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filteredAnalyses.map((item) => {
                  const meta = CLUSTER_META[item.health_cluster]
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="product-cell">
                          <div className="product-avatar">{(item.sku ?? item.title).slice(0, 2).toUpperCase()}</div>
                          <div>
                            <strong>{item.campaign_name ?? item.ad_title ?? item.title}</strong>
                            <span>{item.ad_title ?? item.title} · {item.sku ?? 'Sem SKU'}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
                      </td>
                      <td>
                        <span className={`listing-badge ${item.listing_type}`}>
                          {meta.typeLabel} · {item.listing_type === 'premium' ? 'Premium' : 'Clássico'}
                        </span>
                      </td>
                      <td>{formatInteger(item.ads_units)}</td>
                      <td>{formatMoney(item.current_spend, 'BRL')}</td>
                      <td>{formatMoney(item.current_revenue, 'BRL')}</td>
                      <td className={decimalSign(item.contribution_after_ads) !== -1 ? 'positive-value' : 'negative-value'}>
                        {formatMoney(item.contribution_after_ads, 'BRL')}
                      </td>
                      <td>{formatMultiple(item.current_roas_multiple)}</td>
                      <td>
                        <strong>{formatPercent(item.current_acos_percent)}</strong>{' '}
                        <span style={{ color: '#9ca3af' }}>/ {formatPercent(item.break_even_acos_percent)}</span>
                      </td>
                      <td>
                        <div className="row-actions">
                          <button type="button" onClick={() => openEdit(item)}>Editar</button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Collapsible deep analytics (preserves existing ACOS x Break-Even & LISB x LISAR) */}
      <details className="ads-details-toggle">
        <summary>Diagnóstico técnico: Rentabilidade por anúncio (ACOS × Break-Even) e Perdas LISB × LISAR</summary>
        <div style={{ marginTop: 14, display: 'grid', gap: 14 }}>
          <div className="panel chart-panel">
            <div className="panel-header">
              <div>
                <h2>Rentabilidade por anúncio</h2>
                <p>ACOS real versus ponto de equilíbrio sem prejuízo</p>
              </div>
              <span className="panel-action">{analyses.length} registros</span>
            </div>
            <ReactECharts option={marginChart} style={{ height: 300 }} />
          </div>

          <div className="panel loss-panel">
            <div className="panel-header">
              <div>
                <h2>Perdas de impressão — LISB × LISAR</h2>
                <p>Perda por orçamento (LISB) e por posição/lance (LISAR) · quanto menor, melhor</p>
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Anúncio / SKU</th>
                    <th>ACOS</th>
                    <th>Break-even</th>
                    <th>TACOS</th>
                    <th>LISB %</th>
                    <th>LISAR %</th>
                    <th>Leitura</th>
                  </tr>
                </thead>
                <tbody>
                  {lossRanked.map((item) => {
                    const reading = readImpressionLoss(
                      item.lost_impression_share_budget,
                      item.lost_impression_share_rank,
                      item.current_acos_percent,
                      item.break_even_acos_percent,
                    )
                    return (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.ad_title ?? item.title}</strong>
                          <div style={{ fontSize: 10, color: '#9ca3af' }}>{item.sku ?? 'SKU não informado'}</div>
                        </td>
                        <td>{formatPercent(item.current_acos_percent)}</td>
                        <td>{formatPercent(item.break_even_acos_percent)}</td>
                        <td>{formatPercent(item.tacos_percent)}</td>
                        <td>{formatPercent(item.lost_impression_share_budget)}</td>
                        <td>{formatPercent(item.lost_impression_share_rank)}</td>
                        <td><StatusPill tone={reading.tone} title={reading.detail}>{reading.label}</StatusPill></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </details>
    </div>
  )
}
