import { useMemo, useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { BarChart3, Download, Info, Printer, Search } from 'lucide-react'
import { CockpitView } from '../cockpit/CockpitView'
import { SimpleFinancialOverview } from '../home/SimpleFinancialOverview'
import { DecisionPanel } from '../home/DecisionPanel'
import { WeeklyJournal } from '../home/WeeklyJournal'
import { FrostedEmpty } from '../../design-system/primitives'
import { DataContextBar, type CompanyContext } from '../../design-system/DataContextBar'
import type { AdminDecision, AdminDecisionStatus, AdminOverviewPayload, FinancialOverviewPayload } from '../../../frontend/contracts/analytics'
import { decimalSign, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import { type DeviationReport, type ImportedSummary } from '../import/types'
import { displayCount, exportAnalysesCsv, money, multiple, percentPoints, recommendedActionLabel } from './helpers'
import { type Analysis, type MarketplaceFunnel, type Summary } from './types'
// Estilos de outras telas que este arquivo reaproveita (declarados aqui: cada tela baixa só o CSS que usa).
import '../ads/AdvertisingView.css'
import '../planning/PlanningView.css'

import { C } from '../../lib/chartTheme'
function MarginDiagnosticsCentral({
  summary,
  admin,
  onNavigate,
}: {
  summary?: Summary
  admin?: AdminOverviewPayload
  onNavigate: (view: string) => void
}) {
  const tacos = Number(summary?.global_tacos_percent ?? 0)
  const missingCogsCount = admin?.data_readiness?.filter((r) => r.status === 'missing_cogs').length ?? 0
  const hasHighTacos = tacos > 15
  const hasAlerts = hasHighTacos || missingCogsCount > 0

  return (
    <section className="cg-panel" style={{ marginBottom: 16, background: 'var(--card-bg, #ffffff)', border: '1px solid var(--line-color, #e2e8f0)', padding: 18, borderRadius: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>Central Inteligente de Diagnósticos &amp; Alertas de Margem</h3>
          <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>Monitoramento automático de TACOS, CMV pendente e saúde financeira da conta.</p>
        </div>
        <span className={`cg-badge cg-badge--${hasAlerts ? 'warning' : 'positive'}`}>
          {hasAlerts ? 'Atenção necessária' : 'Operação saudável'}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginTop: 12 }}>
        <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 8, border: '1px solid var(--line-color, #e2e8f0)' }}>
          <strong style={{ fontSize: 13, display: 'block', color: 'var(--ink)' }}>TACOS Global ({formatPercent(summary?.global_tacos_percent ?? null)})</strong>
          <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--ink-muted)' }}>
            {hasHighTacos ? 'O gasto total em publicidade está acima de 15% da receita líquida.' : 'Investimento em publicidade proporcionalmente equilibrado com a receita.'}
          </p>
          <button type="button" className="secondary-button" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => onNavigate('advertising')}>
            Ver Campanhas de Ads →
          </button>
        </div>
        <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 8, border: '1px solid var(--line-color, #e2e8f0)' }}>
          <strong style={{ fontSize: 13, display: 'block', color: 'var(--ink)' }}>Custos de CMV por SKU</strong>
          <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--ink-muted)' }}>
            {missingCogsCount > 0 ? `${missingCogsCount} itens sem custo unitário (COGS) cadastrado.` : 'Todos os SKUs principais possuem CMV cadastrado.'}
          </p>
          <button type="button" className="secondary-button" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => onNavigate('skus')}>
            Abrir Portfólio de SKUs →
          </button>
        </div>
        <div style={{ background: 'var(--bg-subtle, #f8fafc)', padding: 12, borderRadius: 8, border: '1px solid var(--line-color, #e2e8f0)' }}>
          <strong style={{ fontSize: 13, display: 'block', color: 'var(--ink)' }}>Simulador de Preço &amp; Margem</strong>
          <p style={{ margin: '4px 0 8px', fontSize: 12, color: 'var(--ink-muted)' }}>
            Simule o impacto de alterações de preço, comissão ou taxas na margem líquida unitária.
          </p>
          <button type="button" className="primary-button" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => onNavigate('calculator')}>
            Abrir Calculadora de Produto →
          </button>
        </div>
      </div>
    </section>
  )
}

export function Overview(props: {

  summary?: Summary
  analyses: Analysis[]
  company?: CompanyContext | null
  companyProfit?: string | null
  deviations?: DeviationReport
  importedOrders?: ImportedSummary
  importedAds?: ImportedSummary
  funnel?: MarketplaceFunnel
  funnelLoading: boolean
  funnelError: boolean
  funnelRange: { from: string; to: string }
  setFunnelRange: (range: { from: string; to: string }) => void
  openImports: () => void
  financial?: FinancialOverviewPayload
  financialLoading: boolean
  admin?: AdminOverviewPayload
  adminLoading: boolean
  onDecisionStatus: (decision: AdminDecision, status: AdminDecisionStatus) => void
  decisionPendingId: string | null
  onNavigate: (view: string) => void
  revenueChart: object
  marginChart: object
  clusterFilter: string | null
  setClusterFilter: (value: string | null) => void
  openEdit: (item: Analysis) => void
  deleteItem: (id: string) => void
}) {
  const { summary, analyses, company, companyProfit, deviations, importedOrders, importedAds, funnel, funnelLoading, funnelError, funnelRange, setFunnelRange, openImports, financial, financialLoading, admin, adminLoading, onDecisionStatus, decisionPendingId, onNavigate, revenueChart, marginChart, clusterFilter, setClusterFilter, openEdit, deleteItem } = props
  const [dashTab, setDashTab] = useState<'overview' | 'live' | 'decisions'>('overview')
  const [tableSearch, setTableSearch] = useState('')
  const breakEven = summary?.break_even_acos_percent ?? null
  const campaignNames = useMemo(
    () =>
      Array.from(
        new Set(
          analyses
            .map((item) => item.campaign_name)
            .filter((name): name is string => Boolean(name && name.trim())),
        ),
      ).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [analyses],
  )
  const secondaryKpis = [
    { label: 'TACOS global', value: formatPercent(summary?.global_tacos_percent ?? null), hint: 'Gasto Ads ÷ receita líquida total do perfil.' },
    { label: 'ACOS de equilíbrio', value: formatPercent(breakEven), hint: 'Contribuição pré-Ads ÷ receita Ads · ACOS máximo sem perder margem.' },
  ]
  const simple = financial?.simple
  const currency = financial?.currency_code ?? 'BRL'
  const grossCard = financial?.cards.find((card) => card.id === 'gross_revenue')
  const netCard = financial?.cards.find((card) => card.id === 'net_revenue')
  const grossRevenue = simple?.gross_revenue ?? grossCard?.value ?? null
  const netRevenue = netCard?.value ?? null
  const marginBeforeAds = simple?.margin_before_ads ?? null
  const marginAfterAds = simple?.margin_after_ads ?? null
  const openDecisionCount = admin?.decision_count.open_total ?? 0

  const filteredTableAnalyses = useMemo(() => {
    const term = tableSearch.trim().toLowerCase()
    if (!term) return analyses
    return analyses.filter((item) =>
      `${item.ad_title ?? ''} ${item.title} ${item.sku ?? ''} ${item.campaign_name ?? ''}`.toLowerCase().includes(term),
    )
  }, [analyses, tableSearch])

  const healthReadinessPct = useMemo(() => {
    const items = admin?.data_readiness ?? []
    if (!items.length) return null
    const complete = items.filter((item) => item.status === 'complete_actual').length
    return Math.round((complete / items.length) * 100)
  }, [admin?.data_readiness])

  return (
    <div className="content">
      <header className="cg-dash-head">
        <div>
          <h2>Dashboard</h2>
          <p>Faturamento, pedidos e operacional do Mercado Livre em uma tela.</p>
        </div>
      </header>

      <div className="plan-tabs" role="tablist" aria-label="Abas do Dashboard" style={{ marginBottom: 14 }}>
        <button type="button" className={dashTab === 'overview' ? 'is-active' : ''} onClick={() => setDashTab('overview')}>
          Visão geral
        </button>
        <button type="button" className={dashTab === 'live' ? 'is-active' : ''} onClick={() => setDashTab('live')}>
          Monitoramento <span className="cg-live-dot" aria-hidden="true" />
        </button>
        <button type="button" className={dashTab === 'decisions' ? 'is-active' : ''} onClick={() => setDashTab('decisions')}>
          Decisões &amp; Diário{' '}
          {openDecisionCount > 0 && <span className="cg-badge cg-badge--lime" style={{ marginLeft: 4 }}>{openDecisionCount}</span>}
        </button>
      </div>

      {dashTab === 'live' && <CockpitView onNavigate={onNavigate} />}

      {dashTab === 'decisions' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DecisionPanel
            data={admin}
            loading={adminLoading}
            companyProfit={companyProfit}
            onDecisionStatus={onDecisionStatus}
            decisionPendingId={decisionPendingId}
            onNavigate={onNavigate}
          />
          <WeeklyJournal campaignNames={campaignNames} />
        </div>
      )}

      {dashTab === 'overview' && (
        <>
          <DataContextBar analyses={analyses} company={company} />

          <MarginDiagnosticsCentral summary={summary} admin={admin} onNavigate={onNavigate} />

          {/* Cargoos 4-KPI Row */}

          <section className="cg-kpi-4" aria-label="Indicadores principais">
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Vendas Brutas ML</span><Info size={13} /></div>
              {grossRevenue == null ? (
                <FrostedEmpty label="Sem faturamento neste período" action={() => onNavigate('import')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(grossRevenue, currency)}</strong>
                  <span className="cg-kpi-card__sub">
                    {netRevenue != null ? `Líquido ${formatMoney(netRevenue, currency)} · ` : ''}
                    {netCard?.note ?? 'Bruto ML inclui canceladas e devolvidas'}
                  </span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Margem Pré-Ads</span><Info size={13} /></div>
              {marginBeforeAds == null ? (
                <FrostedEmpty label="Complete custos em Custos gerais" action={() => onNavigate('planning')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(marginBeforeAds, currency)}</strong>
                  <span className="cg-kpi-card__sub">Receita − CMV − imposto − tarifa − frete</span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Margem Pós Ads</span><Info size={13} /></div>
              {marginAfterAds == null ? (
                <FrostedEmpty label="Sem lucro calculado neste período" action={() => onNavigate('planning')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(marginAfterAds, currency)}</strong>
                  <span className="cg-kpi-card__sub">Contribuição após mídia</span>
                </>
              )}
            </article>
            <article className="cg-kpi-card">
              <div className="cg-kpi-card__head"><span>Lucro da Empresa</span><Info size={13} /></div>
              {companyProfit == null ? (
                <FrostedEmpty label="Configure imposto/fixo em Empresa" action={() => onNavigate('company')} />
              ) : (
                <>
                  <strong className="cg-kpi-card__val">{formatMoney(companyProfit, currency)}</strong>
                  <span className="cg-kpi-card__sub">Após imposto efetivo e fixo</span>
                </>
              )}
            </article>
          </section>

          {/* Cargoos 2-Column Middle Grid: Resultado dos pedidos + Saúde do negócio */}
          <section className="cg-dash-bento">
            <article className="cg-panel">
              <div className="cg-panel__head">
                <div>
                  <h3>Resultado por SKU / Anúncio</h3>
                  <p>Receita orgânica × atribuída a Ads nas análises declaradas</p>
                </div>
                <span className="panel-action">{analyses.length} SKUs</span>
              </div>
              {analyses.length > 0 ? (
                <Chart label="Receita orgânica e receita atribuída a Ads por SKU ou anúncio" option={revenueChart} style={{ height: 265 }} />
              ) : (
                <FrostedEmpty label="Sem dados neste período" action={openImports} />
              )}
            </article>

            <article className="cg-panel">
              <div className="cg-panel__head">
                <div>
                  <h3>Saúde do negócio</h3>
                  <p>Prontidão de dados e pendências abertas da operação</p>
                </div>
                {openDecisionCount > 0 && (
                  <button type="button" className="secondary-button" style={{ height: 28, padding: '0 9px', fontSize: 12 }} onClick={() => setDashTab('decisions')}>
                    {openDecisionCount} pendências →
                  </button>
                )}
              </div>
              {healthReadinessPct == null ? (
                <FrostedEmpty label="Sem dados de prontidão" action={() => onNavigate('import')} />
              ) : (
                <>
                  <div className="cg-health-score">
                    <strong>{healthReadinessPct}</strong>
                    <span>/ 100 prontidão</span>
                  </div>
                  <div className="cg-health-bar" aria-hidden="true">
                    <span className="cg-health-bar__pin" style={{ left: `${healthReadinessPct}%` }} />
                  </div>
                  <div className="cg-health-list">
                    {(admin?.data_readiness ?? []).slice(0, 4).map((item) => (
                      <div key={item.id}>
                        <span>{item.label}</span>
                        <strong>{item.status === 'complete_actual' ? 'Completo' : item.status === 'partial_actual' ? 'Parcial' : 'Indisponível'}</strong>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </article>
          </section>

          {/* Cargoos Bottom Table Card: Anúncios no período */}
          <section className="ads-campaigns-card">
            <div className="ads-campaigns-head">
              <div className="ads-campaigns-title">
                <h3>Anúncios e análises no período</h3>
                <span className="ads-campaigns-count">{filteredTableAnalyses.length}</span>
              </div>
              <div className="ads-campaigns-tools">
                <label className="ads-search-input">
                  <Search size={14} />
                  <input
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Buscar anúncio ou SKU"
                    aria-label="Buscar anúncio ou SKU"
                  />
                </label>
                <button type="button" className="secondary-button" onClick={() => exportAnalysesCsv(filteredTableAnalyses, 'dash-analytics-visao-geral')} disabled={!filteredTableAnalyses.length}>
                  <Download size={14} /> CSV
                </button>
                <button type="button" className="icon-button" onClick={() => window.print()} title="Imprimir / Salvar PDF">
                  <Printer size={15} />
                </button>
              </div>
            </div>
            {filteredTableAnalyses.length === 0 ? (
              <FrostedEmpty label="Nenhum registro neste período" />
            ) : (
              <AnalysisTable analyses={filteredTableAnalyses} openEdit={openEdit} deleteItem={deleteItem} />
            )}
          </section>

          <details className="today-details">
            <summary>Ver leitura financeira detalhada, desvios, funil e bases publicadas</summary>
            <div className="today-details__body">
              <SimpleFinancialOverview data={financial} loading={financialLoading} onNavigate={onNavigate} />
              <AnalysisExportActions analyses={analyses} filePrefix="dash-analytics-visao-geral" reportTitle="Visão geral da operação" />
              <MarketplaceFunnelPanel data={funnel} loading={funnelLoading} error={funnelError} range={funnelRange} onRangeChange={setFunnelRange} onImport={openImports} compact />
              <section className="kpi-grid kpi-grid--secondary">
                {secondaryKpis.map((kpi) => (
                  <article className="kpi-card" key={kpi.label}>
                    <div className="kpi-label">{kpi.label}<span>•</span></div>
                    <div className="kpi-value">{kpi.value}</div>
                    <div className="kpi-change neutral" title={kpi.hint}><Info size={12} /> {kpi.hint}</div>
                  </article>
                ))}
              </section>
              <section className="cluster-grid">
                <ClusterCard title="Campeões" count={summary?.counts_by_cluster.champions ?? 0} tone="green" filter="champion" active={clusterFilter === 'champion'} onClick={setClusterFilter} />
                <ClusterCard title="Escalar verba" count={summary?.counts_by_cluster.opportunity_budget ?? 0} tone="blue" filter="opportunity_budget" active={clusterFilter === 'opportunity_budget'} onClick={setClusterFilter} />
                <ClusterCard title="Otimizar rank" count={summary?.counts_by_cluster.opportunity_rank ?? 0} tone="amber" filter="opportunity_rank" active={clusterFilter === 'opportunity_rank'} onClick={setClusterFilter} />
                <ClusterCard title="Drenos de caixa" count={summary?.counts_by_cluster.drains ?? 0} tone="red" filter="drain" active={clusterFilter === 'drain'} onClick={setClusterFilter} />
              </section>

              {(importedOrders || importedAds) && (
                <section className="panel imported-panel">
                  <div className="imported-head">
                    <div><h2>Bases publicadas</h2><p>Origem: planilhas publicadas · não somadas às análises manuais</p></div>
                    <span>Visualização separada por origem</span>
                  </div>
                  <div className="imported-grid">
                    <div>
                      <strong>Itens de pedidos</strong>
                      {importedOrders?.status === 'partial_actual' ? (
                        <>
                          <span>Receita das linhas: <b>{formatMoney(String(importedOrders.metrics.line_amount ?? null), 'BRL')}</b></span>
                          <span>Unidades: <b>{displayCount(importedOrders.metrics.units)}</b></span>
                          <span>Pedidos: <b>{displayCount(importedOrders.metrics.order_count)}</b></span>
                          <span>Preço médio: <b>{formatMoney(String(importedOrders.metrics.average_item_price ?? null), 'BRL')}</b></span>
                        </>
                      ) : <span>Sem lote ativo publicado.</span>}
                    </div>
                    <div>
                      <strong>Product Ads</strong>
                      {importedAds?.status === 'partial_actual' ? (
                        <>
                          <span>Impressões: <b>{displayCount(importedAds.metrics.impressions)}</b></span>
                          <span>Cliques: <b>{displayCount(importedAds.metrics.clicks)}</b></span>
                          <span>Gasto: <b>{formatMoney(String(importedAds.metrics.spend ?? null), 'BRL')}</b></span>
                          <span>ACOS: <b>{formatPercent(String(importedAds.metrics.acos_percent ?? null))}</b></span>
                        </>
                      ) : <span>Sem lote ativo publicado.</span>}
                    </div>
                  </div>
                  <p className="imported-note">CMV, imposto, frete e margem ficam `unavailable` quando a base não os contém — nenhum valor é preenchido com zero.</p>
                </section>
              )}

              {deviations && (
                <section className="panel deviation-panel">
                  <div className="deviation-head">
                    <div><h2>Desvios que impactam a decisão</h2><p>Frete, devoluções, mídia e concentração de margem · razões entre somas · sem causalidade automática</p></div>
                    <span className="deviation-status">{deviations.coverage.groups} grupos · {deviations.coverage.records} registros</span>
                  </div>
                  <div className="deviation-metrics">
                    <div><span>Frete / receita líquida</span><strong>{formatPercent(deviations.metrics.freight_share_percent?.value ?? null)}</strong><small>{deviations.metrics.freight_share_percent?.formula}</small></div>
                    <div><span>Devoluções / receita bruta</span><strong>{formatPercent(deviations.metrics.returns_share_percent?.value ?? null)}</strong><small>{deviations.metrics.returns_share_percent?.formula}</small></div>
                    <div><span>TACOS do perfil</span><strong>{formatPercent(deviations.metrics.tacos_percent?.value ?? null)}</strong><small>{deviations.metrics.tacos_percent?.formula}</small></div>
                    <div><span>Contribuição pós-Ads</span><strong>{formatMoney(deviations.metrics.contribution_after_ads?.value ?? null, 'BRL')}</strong><small>Soma declarada, não lucro contábil</small></div>
                  </div>
                  <div className="deviation-columns">
                    <div>
                      <h3>Pareto do frete por SKU</h3>
                      <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Frete</th><th>% da receita</th><th>Acumulado</th></tr></thead><tbody>
                        {deviations.freight_pareto.slice(0, 6).map((row) => (
                          <tr key={row.entity_id}><td>{row.entity_id}</td><td>{formatMoney(row.shipping_amount, 'BRL')}</td><td>{formatPercent(row.shipping_share_percent)}</td><td>{formatPercent(row.cumulative_shipping_percent)}</td></tr>
                        ))}
                      </tbody></table></div>
                    </div>
                    <div>
                      <h3>Falsos campeões</h3>
                      <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Receita %</th><th>Lucro %</th></tr></thead><tbody>
                        {deviations.false_champions.map((row) => (
                          <tr key={row.entity_id}><td>{row.entity_id}</td><td>{formatPercent(row.revenue_share_percent)}</td><td>{formatPercent(row.profit_share_percent)}</td></tr>
                        ))}
                      </tbody></table></div>
                    </div>
                  </div>
                  {deviations.deviations.length > 0 && (
                    <ul className="deviation-list">
                      {deviations.deviations.map((item) => (
                        <li key={item.code} className={`deviation-${item.severity}`}>
                          <strong>{item.title}</strong><span>{item.observation}</span><em>{item.decision_support}</em>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="deviation-note">{deviations.interpretation}</p>
                </section>
              )}

              <section className="dashboard-grid">
                <article className="panel chart-panel">
                  <PanelHeader title="ACOS real x break-even" subtitle="ACOS = gasto Ads / receita Ads · break-even = margem pré-Ads / preço · pontos percentuais · por anúncio" action="Ver análise" />
                  <Chart label="ACOS real e ACOS de equilíbrio por anúncio, em pontos percentuais" option={marginChart} style={{ height: 270 }} />
                </article>
              </section>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

export function PanelHeader({ title, subtitle, action }: { title: string; subtitle: string; action: string }) {
  return (
    <div className="panel-header">
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      {action && <span className="panel-action">{action}</span>}
    </div>
  )
}

/** Tile da receita sem rateio: só existe quando o relatório não separou parte da receita.

Retorna `null` quando a divisão está completa ou indisponível — nesse caso não há parcela solta
para avisar, e um tile com R$ 0,00 faria o vendedor procurar um problema que não existe.
*/
export function unallocatedRevenueTile(
  paid: { revenue_split_status?: string; unallocated_attributed_revenue?: string | null; currency_code?: string | null } | undefined,
): { label: string; value: string; hint: string } | null {
  if (paid?.revenue_split_status !== 'partial' || !paid.currency_code) return null
  if (decimalSign(paid.unallocated_attributed_revenue) !== 1) return null
  return {
    label: 'Receita Ads sem rateio',
    value: formatMoney(paid.unallocated_attributed_revenue as string, paid.currency_code),
    hint: 'O relatório não separou esta parte entre venda direta e indireta; ela está incluída na Receita Ads',
  }
}

export function MarketplaceFunnelPanel({
  data,
  loading,
  error,
  range,
  onRangeChange: _onRangeChange,
  onImport,
  compact = false,
}: {
  data?: MarketplaceFunnel
  loading: boolean
  error: boolean
  range: { from: string; to: string }
  onRangeChange: (range: { from: string; to: string }) => void
  onImport: () => void
  compact?: boolean
}) {
  const [trendGranularity, setTrendGranularity] = useState<'weekly' | 'monthly'>('weekly')
  const paid = data?.paid
  const scopedMoney = (value: string | null | undefined, currency = data?.paid.currency_code) => {
    return value == null || !currency ? '—' : formatMoney(value, currency)
  }
  const values = [
    { label: 'Impressões', value: paid?.impressions == null ? null : formatInteger(paid.impressions), hint: 'Exibições pagas do anúncio' },
    { label: 'Cliques', value: paid?.clicks == null ? null : formatInteger(paid.clicks), hint: 'Cliques registrados pela fonte' },
    { label: 'Vendas atribuídas (fonte)', value: paid?.attributed_orders == null ? null : formatInteger(paid.attributed_orders), hint: 'Contagem atribuída informada pela origem; não equivale necessariamente a pedidos distintos' },
    ...(paid?.attributed_units == null ? [] : [
      { label: 'Unidades via Ads', value: formatInteger(paid.attributed_units), hint: 'Unidades atribuídas segundo o fato de Ads' },
    ]),
    { label: 'Receita Ads', value: scopedMoney(paid?.attributed_revenue), hint: 'Receita atribuída; não é lucro' },
    // Quando o relatório não separa parte da receita, o total continua valendo e a parcela sem
    // rateio aparece: esconder a diferença faria "direta" e "indireta" parecerem o total.
    ...(unallocatedRevenueTile(paid) ? [unallocatedRevenueTile(paid)!] : []),
    ...(!compact ? [
      { label: 'Receita Ads direta', value: scopedMoney(paid?.direct_attributed_revenue), hint: 'Mesmo produto atribuído pela fonte; só aparece com a divisão completa em todas as linhas' },
      { label: 'Receita Ads indireta', value: scopedMoney(paid?.indirect_attributed_revenue), hint: 'Outros produtos atribuídos pela fonte; só aparece com a divisão completa em todas as linhas' },
      ...(paid?.direct_attributed_units == null ? [] : [
        { label: 'Unidades Ads diretas', value: formatInteger(paid.direct_attributed_units), hint: 'Unidades diretas informadas em todas as linhas da origem' },
      ]),
      ...(paid?.indirect_attributed_units == null ? [] : [
        { label: 'Unidades Ads indiretas', value: formatInteger(paid.indirect_attributed_units), hint: 'Unidades indiretas informadas em todas as linhas da origem' },
      ]),
      { label: 'CTR', value: formatPercent(paid?.ctr_percent ?? null, { decimals: 2 }), hint: 'Cliques ÷ impressões' },
      { label: 'Contagem Ads / clique', value: formatPercent(paid?.conversion_percent ?? null, { decimals: 2 }), hint: 'Contagem atribuída informada pela fonte ÷ cliques' },
      { label: 'Contagem Ads / impressão', value: formatPercent(paid?.orders_per_impression_percent ?? null, { decimals: 2 }), hint: 'Contagem atribuída informada pela fonte ÷ impressões' },
      { label: 'Gasto em Ads', value: scopedMoney(paid?.spend), hint: 'Gasto registrado pela fonte' },
      { label: 'ROAS', value: paid?.roas_multiple == null ? '—' : multiple(paid.roas_multiple), hint: 'Receita atribuída ÷ gasto' },
      { label: 'ACOS', value: formatPercent(paid?.acos_percent ?? null), hint: 'Gasto ÷ receita atribuída' },
      { label: 'CPC', value: scopedMoney(paid?.cpc), hint: 'Gasto ÷ cliques' },
    ] : []),
  ]
  const sourceLabel = data?.ads_source === 'imported_product_ads'
    ? 'Relatório Product Ads importado'
    : data?.ads_source === 'ads_daily'
      ? 'Fatos de Ads publicados no perfil'
      : 'Sem dados de Ads publicados'
  // O período vem do seletor do topo; range só guarda o que outras telas ainda passam.
  void range
  const periodLabel = (period: { from: string | null; to: string | null } | undefined) =>
    period?.from && period.to ? `${period.from} a ${period.to}` : 'Sem período disponível'
  const adsDateBasis = data?.ads_source === 'imported_product_ads'
    ? 'Data presente no relatório Product Ads'
    : data?.ads_source === 'ads_daily'
      ? `Data do fato diário de Ads${data.ads_metric_grain ? ` · grão: ${data.ads_metric_grain}` : ''}`
      : 'Nenhuma base de Ads publicada'
  const trendRows = data?.ads_time_series[trendGranularity] ?? []
  const trendOption = {
    animation: false,
    tooltip: { trigger: 'axis' },
    legend: { top: 4, textStyle: { color: C.n500, fontSize: 12 } },
    grid: { left: 58, right: 20, top: 38, bottom: 46 },
    xAxis: {
      type: 'category',
      data: trendRows.map((row) => row.label),
      axisLabel: { color: C.n400, fontSize: 12, rotate: trendRows.length > 8 ? 25 : 0 },
      axisLine: { lineStyle: { color: C.n150 } },
    },
    yAxis: {
      type: 'value',
      name: data?.paid.currency_code ?? '',
      nameTextStyle: { color: C.n400, fontSize: 12 },
      axisLabel: { color: C.n400, fontSize: 12 },
      splitLine: { lineStyle: { color: C.n100 } },
    },
    series: [
      { name: 'Receita atribuída a Ads', type: 'bar', data: trendRows.map((row) => row.attributed_revenue ?? '-') },
      { name: 'Investimento em Ads', type: 'bar', data: trendRows.map((row) => row.spend ?? '-') },
    ],
  }

  return (
    <section className={`panel marketplace-funnel ${compact ? 'is-compact' : ''}`} aria-label="Métricas do marketplace">
      <div className="marketplace-funnel-header">
        <div>
          <span className="section-kicker">DADOS DO MARKETPLACE</span>
          <h2>{compact ? 'Publicidade em um olhar' : 'Do anúncio ao pedido'}</h2>
          <p>{sourceLabel} · período escolhido no topo · etapas ausentes não são estimadas</p>
        </div>
      </div>

      {loading ? <p className="funnel-state">Carregando métricas do período…</p> : error ? (
        <p className="funnel-state is-error">Não foi possível consultar as métricas agora. Tente novamente mais tarde.</p>
      ) : (
        <>
          <div className="marketplace-source-periods" aria-label="Períodos por base de dados">
            <div><span>Publicidade</span><strong>{periodLabel(data?.ads_source_period)}</strong><small>{adsDateBasis}</small></div>
            <div><span>Vendas</span><strong>{periodLabel(data?.sales_source_period)}</strong><small>Data do pedido na origem importada; não é data de liquidação</small></div>
            <div className="is-unavailable"><span>Liberação de dinheiro</span><strong>Sem dados importados</strong><small>A data de liberação/liquidação não consta nas origens ativas</small></div>
          </div>
          <div className="marketplace-metric-grid">
            {values.map((item) => (
              <article className="marketplace-metric" key={item.label} title={item.hint}>
                <span>{item.label}<Info size={13} aria-label={item.hint} /></span>
                <strong className={item.value === 'Indisponível' ? 'is-unavailable' : ''}>{item.value ?? '—'}</strong>
                {!compact && <small>{item.hint}</small>}
              </article>
            ))}
          </div>

          {!compact && (
            <section className="marketplace-trend" aria-label="Evolução de publicidade por período">
              <div className="marketplace-trend-heading">
                <div><h3>Evolução de Ads por período</h3><p>Valores agrupados no servidor; semanas começam na segunda-feira.</p></div>
                <div className="marketplace-trend-controls" role="group" aria-label="Agrupar tendência por">
                  <button type="button" className={trendGranularity === 'weekly' ? 'active' : ''} onClick={() => setTrendGranularity('weekly')}>Semana</button>
                  <button type="button" className={trendGranularity === 'monthly' ? 'active' : ''} onClick={() => setTrendGranularity('monthly')}>Mês</button>
                </div>
              </div>
              {!trendRows.length ? <p className="marketplace-trend-empty">Sem fatos de Ads datados neste período.</p> : (
                <>
                  {data?.paid.currency_coverage_complete
                    ? <Chart label="Receita e investimento de Ads por período" option={trendOption} style={{ height: 250 }} />
                    : <p className="marketplace-trend-empty">Moeda ausente ou incompatível; valores monetários ficam indisponíveis até reimportar declarando a moeda. Contagens e taxas continuam visíveis.</p>}
                  <div className="table-wrap marketplace-trend-table">
                    <table>
                      <thead><tr><th>Período</th><th>Receita Ads</th><th>Investido</th><th>Unidades Ads</th><th>Unid. diretas</th><th>Unid. indiretas</th><th>Receita direta</th><th>Receita indireta</th><th>ACOS</th><th>ROAS</th><th>CTR</th><th>Contagem / clique</th></tr></thead>
                      <tbody>{trendRows.map((row) => (
                        <tr key={`${row.period_start}-${row.period_end}`} title={`Dados observados de ${row.data_from} a ${row.data_to}; ${row.days_with_data} dias com dados`}>
                          <td>{row.label}<small>{row.data_from} a {row.data_to} · {row.days_with_data} dias</small></td>
                          <td>{scopedMoney(row.attributed_revenue)}</td><td>{scopedMoney(row.spend)}</td>
                          <td>{row.attributed_units == null ? '—' : formatInteger(row.attributed_units)}</td>
                          <td>{row.direct_attributed_units == null ? '—' : formatInteger(row.direct_attributed_units)}</td>
                          <td>{row.indirect_attributed_units == null ? '—' : formatInteger(row.indirect_attributed_units)}</td>
                          <td>{scopedMoney(row.direct_attributed_revenue)}</td><td>{scopedMoney(row.indirect_attributed_revenue)}</td>
                          <td>{formatPercent(row.acos_percent)}</td><td>{row.roas_multiple == null ? '—' : multiple(row.roas_multiple)}</td>
                          <td>{formatPercent(row.ctr_percent, { decimals: 2 })}</td><td>{formatPercent(row.conversion_percent, { decimals: 2 })}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <p className="marketplace-trend-footnote">Períodos sem fatos não são preenchidos com zero. Receita total da conta, receita não atribuída a Ads e TACOS exigem vendas completas na mesma moeda e período; não são inferidos deste relatório.</p>
                </>
              )}
            </section>
          )}

          {!compact && data?.stages.length ? (
            <div className="marketplace-stages" aria-label="Etapas do funil de publicidade">
              {data.stages.slice(0, 3).map((stage, index) => {
                const width = index === 0 ? 100 : stage.conversion_from_previous_percent
                  ? Math.min(100, Math.max(4, Number(stage.conversion_from_previous_percent)))
                  : 0
                const formatted = stage.unit === 'money'
                  ? scopedMoney(stage.value == null ? null : String(stage.value))
                  : stage.value == null ? '—' : formatInteger(Number(stage.value))
                return (
                  <div className="marketplace-stage" key={stage.key}>
                    <div className="marketplace-stage-label"><span>{stage.label}</span><strong>{stage.available ? formatted : 'Indisponível'}</strong></div>
                    <div className="marketplace-stage-track"><span style={{ width: `${width}%` }} /></div>
                    {index > 0 && <small>{stage.conversion_from_previous_percent == null ? 'Taxa indisponível' : `${formatPercent(stage.conversion_from_previous_percent)} desde a etapa anterior`}</small>}
                  </div>
                )
              })}
              <p>Os valores diretos e indiretos seguem a classificação da origem e podem não somar toda a receita atribuída. Atribuição de Ads não prova venda incremental; receita de vendas e dinheiro liberado são períodos distintos.</p>
            </div>
          ) : null}

          {!data || data.status === 'unavailable' ? (
            <div className="marketplace-empty"><div><strong>Importe seus dados para liberar este painel</strong><span>Sem arquivo de Ads ativo, métricas e conversões permanecem indisponíveis.</span></div><button type="button" className="secondary-button" onClick={onImport}>Importar dados</button></div>
          ) : (
            <div className="marketplace-data-note">
              <span>{data.mixed_currency ? 'Moedas distintas' : data.status === 'partial_actual' ? 'Cobertura parcial' : 'Dados disponíveis'}</span>
              {data.paid.mixed_currency || data.published.mixed_currency
                ? 'Uma das origens mistura moedas; seus totais monetários ficam indisponíveis.'
                : data.mixed_currency
                ? 'Ads e vendas usam moedas diferentes; não compare os valores nem calcule TACOS neste escopo.'
                : data.paid.rows > 0 && (!data.paid.currency_code || !data.paid.currency_coverage_complete)
                ? 'A moeda de Ads está ausente em parte ou em todo o lote. Reimporte o arquivo declarando a moeda para exibir valores monetários.'
                : data.published.orders !== null && !data.published.currency_coverage_complete
                ? 'A moeda está ausente em parte ou em todo o relatório de vendas; receita consolidada e TACOS ficam indisponíveis.'
                : data.published.net_revenue == null
                ? 'Vendas publicadas não disponíveis; TACOS e dependência de Ads ficam indisponíveis neste recorte.'
                : 'TACOS permanece indisponível sem confirmação de cobertura completa das vendas do perfil. Ads e vendas aparecem separados; a atribuição pode ter janelas diferentes.'}
              {data.warnings.filter((warning) => warning.includes('mais de um grão')).map((warning) => <p key={warning}>{warning}</p>)}
            </div>
          )}
          {!compact && data?.decision_highlights.length ? (
            <div className="marketplace-decisions"><strong>O que merece atenção</strong>{data.decision_highlights.slice(0, 3).map((item) => <p key={item.title}><b>{item.title}:</b> {item.decision_support}</p>)}</div>
          ) : null}
        </>
      )}
    </section>
  )
}

export function AnalysisExportActions({
  analyses,
  filePrefix,
  reportTitle,
}: {
  analyses: Analysis[]
  filePrefix: string
  reportTitle: string
}) {
  return (
    <section className="analysis-export-toolbar" aria-label="Exportar análise">
      <div>
        <strong>Leve este painel para a decisão</strong>
        <span>O PDF inclui a visualização atual; o CSV traz os dados detalhados e as ações sugeridas.</span>
      </div>
      <h2 className="print-report-title">{reportTitle}</h2>
      <div className="analysis-export-buttons">
        <button className="secondary-button" disabled={!analyses.length} onClick={() => exportAnalysesCsv(analyses, filePrefix)}>
          <Download size={14} /> Baixar dados CSV
        </button>
        <button className="primary-button" onClick={() => window.print()}>
          <Printer size={14} /> Salvar painel em PDF
        </button>
      </div>
    </section>
  )
}

export function ClusterCard({
  title,
  count,
  tone,
  filter,
  active,
  onClick,
}: {
  title: string
  count: number
  tone: string
  filter: string
  active: boolean
  onClick: (value: string | null) => void
}) {
  return (
    <button className={`cluster-card ${tone} ${active ? 'selected' : ''}`} onClick={() => onClick(active ? null : filter)}>
      <span className="cluster-dot" />
      <div><strong>{title}</strong><span>{count} {count === 1 ? 'análise' : 'análises'}</span></div>
      <BarChart3 size={18} />
    </button>
  )
}

export function AnalysisTable({
  analyses,
  openEdit,
  deleteItem,
}: {
  analyses: Analysis[]
  openEdit: (item: Analysis) => void
  deleteItem?: (id: string) => void
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Anúncio / SKU</th><th>Modalidade</th><th>Receita Ads</th><th>Gasto Ads</th><th>ACOS</th><th>Break-even</th><th>Lucro pós-Ads</th><th>Status</th><th>Próximo passo</th><th></th>
          </tr>
        </thead>
        <tbody>
          {analyses.map((item) => (
            <tr key={item.id}>
              <td>
                <div className="product-cell"><div className="product-avatar">{(item.sku ?? item.title).slice(0, 2).toUpperCase()}</div><div><strong>{item.ad_title ?? item.title}</strong><span>{item.sku ?? 'SKU não informado'}</span></div></div>
              </td>
              <td><span className={`listing-badge ${item.listing_type}`}>{item.listing_type === 'premium' ? 'Premium' : 'Clássico'}</span></td>
              <td>{money(item.current_revenue)}</td>
              <td>{money(item.current_spend)}</td>
              <td><strong>{percentPoints(item.current_acos_percent)}</strong></td>
              <td>{percentPoints(item.break_even_acos_percent)}</td>
              <td className={decimalSign(item.contribution_after_ads) !== -1 ? 'positive-value' : 'negative-value'}>{money(item.contribution_after_ads)}</td>
              <td><StatusBadge cluster={item.health_cluster} /></td>
              <td className="analysis-action-cell">{recommendedActionLabel(item.recommended_action)}</td>
              <td>
                <div className="row-actions">
                  <button title="Editar" onClick={() => openEdit(item)}>Editar</button>
                  {deleteItem && (
                    <button title="Excluir" className="delete-button" onClick={() => { if (confirm('Excluir esta análise?')) deleteItem(item.id) }}>Excluir</button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function StatusBadge({ cluster }: { cluster: Analysis['health_cluster'] }) {
  const labels = { champion: 'Campeão', drain: 'Dreno', opportunity_budget: 'Escalar verba', opportunity_rank: 'Otimizar rank' }
  return <span className={`status-badge ${cluster}`}>{labels[cluster]}</span>
}
