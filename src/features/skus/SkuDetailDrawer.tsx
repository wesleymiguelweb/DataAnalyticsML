import { useEffect, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight,
  Boxes,
  RefreshCw,
  X,
} from 'lucide-react'
import { api } from '../../lib/api'
import {
  decimalSign,
  formatDate,
  formatDateTime,
  formatInteger,
  formatMoney,
} from '../../lib/format'
import {
  Callout,
  DataStateBadge,
  EmptyState,
  Money,
  Percent,
  Skeleton,
  SourceNote,
  StatusPill,
} from '../../design-system/primitives'
import { Chart } from '../../design-system/Chart'
import { buildAdsFunnelOption } from '../../design-system/chartPresets'
import { C, alpha, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
import {
  SEVERITY_TONE,
  SIGNAL_META,
  actionLabel,
  originLabel,
} from './signals'
import {
  skuDetailSchema,
  type SkuDetailResponse,
} from './schema'
import { readImpressionLoss } from '../ads/impressionLoss'
import { usePeriod } from '../period/usePeriod'
import type { GrowthActionDraft } from '../growth/types'
import './SkuPortfolio.css'

type DetailTab = 'summary' | 'costs' | 'listings' | 'media' | 'quality' | 'simulator'

const TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'summary', label: 'Resumo' },
  { id: 'costs', label: 'Ponte de custos' },
  { id: 'simulator', label: 'Simulador' },
  { id: 'listings', label: 'Publicações & Conversão' },
  { id: 'media', label: 'Mídia' },
  { id: 'quality', label: 'Qualidade' },
]


function fmtPtBr(value: string | number | null | undefined, digits = 2): string {
  if (value == null || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return n.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function fmtDeltaPp(value: string | number | null | undefined): string {
  if (value == null || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${fmtPtBr(n, 2)} p.p.`
}

function MiniMetric({
  label,
  children,
  hint,
}: {
  label: string
  children: ReactNode
  hint?: string
}) {
  return (
    <div className="sku-mini">
      <span>{label}</span>
      <strong>{children}</strong>
      {hint && <small>{hint}</small>}
    </div>
  )
}

function DetailBody({
  detail,
  tab,
  onOpenAnalysis,
  onNavigate,
  onCreateGrowthAction,
}: {
  detail: SkuDetailResponse
  tab: DetailTab
  onOpenAnalysis: (analysisId: string) => void
  onNavigate?: (view: string) => void
  onCreateGrowthAction?: (draft: GrowthActionDraft) => void
}) {
  const themeMode = useThemeMode()
  void themeMode
  const currency = detail.context.currency_code ?? 'BRL'
  const metrics = detail.metrics

  if (tab === 'simulator') {
    return <SkuPriceSimulator detail={detail} />
  }

  if (tab === 'summary') {

    const id = detail.identity
    return (
      <div className="sku-drawer__stack">
        <div className="sku-mini-grid">
          <MiniMetric label="Receita líquida" hint="Vendas no período">
            <Money value={metrics.net_revenue} currency={currency} />
          </MiniMetric>
          <MiniMetric label="Contribuição antes de Ads" hint="Receita menos custos variáveis">
            <Money value={metrics.contribution_before_ads} currency={currency} tone="auto" />
          </MiniMetric>
          <MiniMetric label="Gasto efetivo em Ads" hint="Somente gasto realizado">
            <Money value={metrics.ads_spend} currency={currency} />
          </MiniMetric>
          <MiniMetric
            label="Contribuição pós-Ads"
            hint={
              metrics.contribution_after_ads != null
                ? metrics.contribution_margin_percent != null
                  ? `Margem ${fmtPtBr(metrics.contribution_margin_percent, 1)}%`
                  : 'Resultado gerencial'
                : metrics.balance_before_cogs != null
                  ? 'Saldo pré-CMV (parcial)'
                  : 'Sem receita ou CMV'
            }
          >
            {metrics.contribution_after_ads != null ? (
              <Money value={metrics.contribution_after_ads} currency={currency} tone="auto" />
            ) : metrics.balance_before_cogs != null ? (
              <Money value={metrics.balance_before_cogs} currency={currency} tone="auto" />
            ) : (
              '—'
            )}
          </MiniMetric>
          <MiniMetric
            label="Estoque / cobertura"
            hint={
              detail.top_sales_snapshot
                ? `Top Vendas${detail.top_sales_snapshot.rank != null ? ` · #${detail.top_sales_snapshot.rank}` : ''}${detail.top_sales_snapshot.captured_on ? ` · ${formatDate(detail.top_sales_snapshot.captured_on)}` : ''}`
                : 'Top Vendas'
            }
          >
            {id.stock != null ? `${formatInteger(id.stock)} un.${id.stock_days != null ? ` · ~${Math.round(Number(id.stock_days))} d` : ''}` : '—'}
          </MiniMetric>
          <MiniMetric
            label="Visitas / conversão"
            hint={metrics.listing_period_label ? `Publicações · ${metrics.listing_period_label}` : 'Desempenho das publicações'}
          >
            {id.visits != null ? (
              <>
                {`${formatInteger(id.visits)} · ${id.conversion_percent != null ? `${fmtPtBr(id.conversion_percent, 2)}%` : '—'}`}
                {id.conversion_delta_pp != null && (
                  <span
                    className={`sku-conv-delta ${Number(id.conversion_delta_pp) > 0 ? 'is-up' : Number(id.conversion_delta_pp) < 0 ? 'is-down' : ''}`}
                  >
                    {fmtDeltaPp(id.conversion_delta_pp)}
                  </span>
                )}
              </>
            ) : (
              '—'
            )}
          </MiniMetric>
          <MiniMetric label="CMV unitário" hint={id.unit_cogs != null ? 'Custo cadastrado' : 'Pendente em Custos'}>
            {id.unit_cogs != null ? <Money value={id.unit_cogs} currency={currency} /> : 'Não cadastrado'}
          </MiniMetric>
          <MiniMetric
            label="Estoque ERP / Meli Full"
            hint={
              id.catalog_origin === 'erp_import'
                ? 'Cadastro ERP confirmado (foco ML)'
                : 'Importe o ERP em Catálogo ERP'
            }
          >
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              <span style={{ color: id.erp_stock != null && id.erp_stock <= 0 ? 'var(--negative)' : undefined }}>
                {id.erp_stock != null ? `ERP ${formatInteger(id.erp_stock)}${id.erp_stock <= 0 ? ' (rupt.)' : ''}` : 'ERP indisp.'}
              </span>
              {' · '}
              <span style={{ color: id.meli_full_stock != null && id.meli_full_stock <= 0 ? 'var(--negative)' : undefined }}>
                {id.meli_full_stock != null ? `Full ${formatInteger(id.meli_full_stock)}${id.meli_full_stock <= 0 ? ' (zero)' : ''}` : 'Full indisp.'}
              </span>
            </span>
          </MiniMetric>
          <MiniMetric label="Preço Varejo ERP" hint={id.match_label ?? 'Sem vínculo ERP'}>
            {id.erp_retail_price != null ? <Money value={id.erp_retail_price} currency={currency} /> : 'Indisponível'}
          </MiniMetric>
          <MiniMetric label="Promoção ML" hint="Recomendações de Promoções">
            {id.promo_eligible ? (id.promo_seller_amount ? <Money value={id.promo_seller_amount} currency={currency} /> : 'Elegível') : 'Não listado'}
          </MiniMetric>
        </div>

        {(onNavigate || onCreateGrowthAction) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {onCreateGrowthAction && (
              <button
                type="button"
                className="primary-button"
                onClick={() =>
                  onCreateGrowthAction({
                    title: `Ação de Growth para ${id.sku}`,
                    hypothesis: id.recommended_next_step ?? 'Melhorar margem ou conversão deste SKU.',
                    lever: id.scenario === 'stock_risk' ? 'estoque' : id.scenario === 'fix_conversion' ? 'cadastro' : id.promo_eligible ? 'promocao' : 'ads',
                    priority: id.scenario === 'stock_risk' || id.scenario === 'cut_ads' ? 'alta' : 'media',
                    target_type: 'sku',
                    target_id: id.sku,
                    target_label: id.display_name,
                    metric_key: id.scenario === 'fix_conversion' ? 'conversion_rate' : id.scenario === 'stock_risk' ? 'stock_days' : 'net_revenue',
                    metric_label: id.scenario === 'fix_conversion' ? 'Taxa de conversão (%)' : id.scenario === 'stock_risk' ? 'Cobertura de estoque (dias)' : 'Receita líquida (R$)',
                    metric_unit: id.scenario === 'fix_conversion' ? 'percent' : id.scenario === 'stock_risk' ? 'days' : 'currency',
                    direction: 'higher',
                  })
                }
              >
                Criar ação de Growth
              </button>
            )}
            {onNavigate && id.unit_cogs == null && (
              <button type="button" className="secondary-button" onClick={() => onNavigate('planning')}>
                Cadastrar CMV
              </button>
            )}
            {onNavigate && (
              <button type="button" className="secondary-button" onClick={() => onNavigate('promotions')}>
                Simular promoção
              </button>
            )}
          </div>
        )}

        <div className="sku-capacity">
          <div>
            <span>Capacidade de mídia (contribuição pré-Ads)</span>
            <strong><Money value={metrics.break_even_spend} currency={currency} /></strong>
          </div>
          <div>
            <span>Gasto acima da capacidade</span>
            <strong>
              <Money
                value={metrics.spend_above_break_even}
                currency={currency}
                tone={(decimalSign(metrics.spend_above_break_even) ?? 0) > 0 ? 'negative' : 'positive'}
              />
            </strong>
          </div>
          <div>
            <span>Dependência de Ads</span>
            <strong><Percent value={metrics.ads_revenue_share_percent} /></strong>
          </div>
        </div>

        <section>
          <h3 className="sku-drawer__section-title">O que os números pedem</h3>
          <div className="sku-drawer__stack">
            {detail.decision.highlights.length === 0 && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                {id.recommended_next_step ?? 'Sem alertas críticos para este SKU no recorte selecionado.'}
              </p>
            )}
            {detail.decision.highlights.map((highlight) => (
              <Callout
                key={highlight.code}
                tone={SEVERITY_TONE[highlight.severity] ?? 'neutral'}
                title={highlight.title}
              >
                <p>{highlight.observation}</p>
                <p className="sku-decision__support">{highlight.decision_support}</p>
              </Callout>
            ))}
          </div>
        </section>

        <section>
          <h3 className="sku-drawer__section-title">Identidade e vínculos (De-Para ERP × ML)</h3>
          <dl className="sku-facts">
            <div><dt>Código interno</dt><dd>{detail.identity.internal_sku ?? 'Sem vínculo interno'}</dd></div>
            <div><dt>EAN / GTIN</dt><dd>{detail.identity.ean ?? 'Indisponível'}</dd></div>
            <div><dt>NCM</dt><dd>{detail.identity.ncm ?? 'Indisponível'}</dd></div>
            <div><dt>Marca</dt><dd>{detail.identity.brand ?? 'Indisponível'}</dd></div>
            <div><dt>Vínculo</dt><dd>{detail.identity.match_label ?? '—'}</dd></div>
            <div><dt>Nome de exibição</dt><dd>{detail.identity.display_name}</dd></div>
            <div><dt>Campanhas</dt><dd>{detail.identity.campaigns.join(' · ') || 'Sem campanha declarada'}</dd></div>
            <div><dt>Anúncios</dt><dd>{detail.identity.ad_ids.join(' · ') || 'Sem ad_id declarado'}</dd></div>
            <div><dt>Registros</dt><dd>{formatInteger(detail.identity.record_count)} linha(s)</dd></div>
            <div><dt>Atualizado</dt><dd>{formatDateTime(detail.identity.last_updated_at)}</dd></div>
          </dl>
        </section>

        {((detail.modality_summary?.length ?? 0) > 0 || (detail.mlb_matrix?.length ?? 0) > 0) && (
          <section>
            <h3 className="sku-drawer__section-title">Modalidades Mercado Livre (Clássico / Premium × Full)</h3>
            {(detail.modality_summary?.length ?? 0) > 0 && (
              <div className="sku-table-wrap" style={{ marginBottom: 12 }}>
                <table className="sku-table sku-table--media sku-table--drawer-fit">
                  <thead>
                    <tr>
                      <th>Tipo</th>
                      <th>Logística</th>
                      <th className="sku-table__num">Pedidos</th>
                      <th className="sku-table__num">Unid.</th>
                      <th className="sku-table__num">Receita</th>
                      <th className="sku-table__num">Tarifa ML</th>
                      <th className="sku-table__num">Frete</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.modality_summary!.map((m, i) => (
                      <tr key={`${m.listing_tier}-${m.logistic_type}-${i}`}>
                        <td>{m.listing_tier === 'premium' ? 'Premium' : m.listing_tier === 'classic' ? 'Clássico' : 'Indisp.'}</td>
                        <td>{m.logistic_type === 'full' ? 'Full' : m.logistic_type === 'non_full' ? 'Não-Full' : 'Indisp.'}</td>
                        <td className="sku-table__num">{formatInteger(m.orders)}</td>
                        <td className="sku-table__num">{formatInteger(m.units)}</td>
                        <td className="sku-table__num"><Money value={m.revenue} currency={currency} /></td>
                        <td className="sku-table__num"><Money value={m.fees} currency={currency} /></td>
                        <td className="sku-table__num"><Money value={m.shipping} currency={currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(detail.mlb_matrix?.length ?? 0) > 0 && (
              <div className="sku-table-wrap">
                <table className="sku-table sku-table--media sku-table--drawer-fit">
                  <thead>
                    <tr>
                      <th>MLB</th>
                      <th>Modalidade</th>
                      <th className="sku-table__num">Receita</th>
                      <th className="sku-table__num">Tarifa / Frete</th>
                      <th className="sku-table__num">Visitas / Conv.</th>
                      <th className="sku-table__num">Gasto Ads</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.mlb_matrix!.map((m) => (
                      <tr key={m.listing_id}>
                        <td>
                          <strong style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>{m.listing_id}</strong>
                          {m.status && <small style={{ display: 'block', color: 'var(--ink-muted)' }}>{m.status}</small>}
                        </td>
                        <td>
                          {m.listing_tier === 'premium' ? 'Premium' : m.listing_tier === 'classic' ? 'Clássico' : '—'}
                          {' · '}
                          {m.logistic_type === 'full' ? 'Full' : m.logistic_type === 'non_full' ? 'Não-Full' : '—'}
                        </td>
                        <td className="sku-table__num"><Money value={m.revenue} currency={currency} /></td>
                        <td className="sku-table__num">
                          <Money value={m.fees} currency={currency} />
                          <small style={{ display: 'block', color: 'var(--ink-muted)' }}>
                            Frete <Money value={m.shipping} currency={currency} />
                          </small>
                        </td>
                        <td className="sku-table__num">
                          {m.visits != null ? `${formatInteger(m.visits)} · ${m.conversion_percent != null ? `${fmtPtBr(m.conversion_percent, 2)}%` : '—'}` : '—'}
                        </td>
                        <td className="sku-table__num"><Money value={m.ads_spend} currency={currency} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {detail.provenance && (
          <section>
            <h3 className="sku-drawer__section-title">Procedência e lacunas explícitas</h3>
            <p style={{ margin: '0 0 6px', fontSize: 12, color: 'var(--ink-muted)' }}>
              <strong>Fontes:</strong>{' '}
              {(detail.provenance.sources ?? []).map(originLabel).join(' · ') || 'Nenhuma fonte declarada'}
              {detail.provenance.data_as_of ? ` · Base até ${formatDate(detail.provenance.data_as_of)}` : ''}
            </p>
            {(detail.provenance.gaps?.length ?? 0) > 0 ? (
              <ul className="sku-quality-list">
                {detail.provenance.gaps!.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            ) : (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--positive)' }}>
                Sem lacunas críticas detectadas neste recorte.
              </p>
            )}
          </section>
        )}
      </div>
    )
  }

  if (tab === 'costs') {
    const bridge = detail.cost_bridge
    return (
      <div className="sku-drawer__stack">
        <div className="sku-bridge-head">
          <div>
            <h3 className="sku-drawer__section-title">Da receita à contribuição</h3>
            <p>
              Cada linha é uma dedução declarada. A barra mostra o peso sobre a receita líquida;
              o valor à direita é o impacto no resultado.
            </p>
          </div>
          <StatusPill tone={bridge.reconciles ? 'positive' : 'warning'}>
            {bridge.reconciles ? 'Reconcilia' : `Diferença ${bridge.difference ?? '—'}`}
          </StatusPill>
        </div>

        {bridge.rows.length === 0 ? (
          <EmptyState
            title="Ponte indisponível"
            description={bridge.definition}
            icon={<Boxes size={22} />}
          />
        ) : (
          <div className="sku-bridge">
            {bridge.rows.map((row) => {
              const share = row.share_of_net_revenue_percent
              const width = share == null
                ? 0
                : Math.min(Math.abs(Number(share)), 100)
              return (
                <div className={`sku-bridge__row sku-bridge__row--${row.kind}`} key={row.key}>
                  <div className="sku-bridge__label">
                    <strong>{row.label}</strong>
                    <small>{row.formula}</small>
                  </div>
                  <div className="sku-bridge__track" aria-hidden="true">
                    <span style={{ width: `${width}%` }} />
                  </div>
                  <div className="sku-bridge__amount">
                    <Money value={row.amount} currency={currency} tone="auto" />
                    <span>{share == null ? '—' : <Percent value={share} />}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <SourceNote>{bridge.definition} {bridge.rounding_note}</SourceNote>

        <section>
          <h3 className="sku-drawer__section-title">Como cada número é calculado</h3>
          <div className="sku-formulas">
            {detail.formulas.map((formula) => (
              <details key={formula.metric}>
                <summary>{formula.label}</summary>
                <code>{formula.formula}</code>
                <p>{formula.source_fields}</p>
              </details>
            ))}
          </div>
        </section>
      </div>
    )
  }

  if (tab === 'listings') {
    const history = detail.conversion_history ?? []
    const listings = detail.listings ?? []
    const topSales = detail.top_sales_snapshot ?? null

    if (history.length === 0 && listings.length === 0 && !topSales) {
      return (
        <EmptyState
          title="Sem publicações ou Top Vendas vinculados"
          description="Importe Desempenho das Publicações e/ou Top Vendas com o mesmo SKU ou MLB ID para acompanhar histórico de conversão, qualidade dos anúncios e estoque."
          icon={<Boxes size={22} />}
        />
      )
    }

    const chartOption = {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: Array<{ seriesName: string; value: number | null; axisValue: string; color?: string }>) => {
          if (!Array.isArray(params) || params.length === 0) return ''
          return formatRichTooltip({
            title: params[0].axisValue,
            rows: params.map((p) => ({
              label: p.seriesName,
              value:
                p.value == null
                  ? '—'
                  : p.seriesName.includes('Conversão')
                    ? `${fmtPtBr(p.value, 2)}%`
                    : formatInteger(p.value),
              tone: p.seriesName.includes('Conversão') ? ('positive' as const) : ('info' as const),
              dotColor: p.color,
            })),
          })
        },
      },
      legend: { top: 0, left: 'center', itemGap: 18, textStyle: { fontSize: 12, color: C.n600 } },
      grid: { top: 48, right: 56, bottom: 28, left: 56 },
      xAxis: {
        type: 'category',
        data: history.map((h) => h.period_label),
        axisLabel: { fontSize: 12, color: C.n500 },
      },
      yAxis: [
        {
          type: 'value',
          name: 'Visitas',
          nameGap: 12,
          nameTextStyle: { fontSize: 12, color: C.n500, align: 'left', padding: [0, 0, 0, -24] },
          axisLabel: { fontSize: 12, color: C.n500 },
        },
        {
          type: 'value',
          name: 'Conv. %',
          nameGap: 12,
          nameTextStyle: { fontSize: 12, color: C.n500, align: 'right', padding: [0, -24, 0, 0] },
          axisLabel: {
            fontSize: 12,
            color: C.n500,
            formatter: (v: number) => `${fmtPtBr(v, 1)}%`,
          },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'Visitas',
          type: 'bar',
          yAxisIndex: 0,
          barMaxWidth: 38,
          itemStyle: { color: alpha(C.blue, 0.78), borderRadius: [4, 4, 0, 0] },
          data: history.map((h) => h.visits),
        },
        {
          name: 'Conversão vendas (%)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 8,
          lineStyle: { color: C.greenStrong, width: 2.5 },
          itemStyle: { color: C.greenStrong },
          data: history.map((h) => (h.conversion_sales_percent != null ? Number(h.conversion_sales_percent) : null)),
        },
      ],
    }

    return (
      <div className="sku-drawer__stack">
        <section>
          <h3 className="sku-drawer__section-title">Histórico de conversão por período</h3>
          {history.length === 0 ? (
            <Callout tone="info" title="Sem histórico de publicações para este SKU">
              Importe relatórios de Desempenho das Publicações para acompanhar visitas e taxa de conversão ponderada (vendas / visitas).
            </Callout>
          ) : (
            <>
              <div className="sku-panel" style={{ padding: '12px 12px 4px', marginBottom: 10 }}>
                <Chart
                  label={`Histórico de visitas e conversão de vendas por período do SKU ${detail.sku}`}
                  option={chartOption}
                  style={{ height: 220, width: '100%' }}
                />
              </div>
              <div className="sku-table-wrap">
                <table className="sku-table sku-table--media sku-table--drawer-fit">
                  <thead>
                    <tr>
                      <th>Período</th>
                      <th className="sku-table__num">Dias</th>
                      <th className="sku-table__num">Visitas</th>
                      <th className="sku-table__num">Vendas</th>
                      <th className="sku-table__num">Compr.</th>
                      <th className="sku-table__num">Conv. vendas</th>
                      <th className="sku-table__num">Δ p.p.</th>
                      <th className="sku-table__num">Conv. compr.</th>
                      <th className="sku-table__num">Vendas brutas</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((point) => (
                      <tr key={point.period_key}>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong>{point.period_label}</strong>
                            {point.is_selected && <StatusPill tone="info">Recorte</StatusPill>}
                          </div>
                        </td>
                        <td className="sku-table__num">{formatInteger(point.days)}</td>
                        <td className="sku-table__num">{point.visits != null ? formatInteger(point.visits) : '—'}</td>
                        <td className="sku-table__num">{formatInteger(point.sales_count)}</td>
                        <td className="sku-table__num">{point.buyers != null ? formatInteger(point.buyers) : '—'}</td>
                        <td className="sku-table__num">
                          {point.conversion_sales_percent != null ? `${fmtPtBr(point.conversion_sales_percent, 2)}%` : '—'}
                        </td>
                        <td className="sku-table__num">
                          {point.delta_pp != null ? (
                            <span
                              className={`sku-conv-delta ${Number(point.delta_pp) > 0 ? 'is-up' : Number(point.delta_pp) < 0 ? 'is-down' : ''}`}
                              style={{ marginLeft: 0 }}
                            >
                              {fmtDeltaPp(point.delta_pp)}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="sku-table__num">
                          {point.conversion_buyers_percent != null ? `${fmtPtBr(point.conversion_buyers_percent, 2)}%` : '—'}
                        </td>
                        <td className="sku-table__num">
                          <Money value={point.gross} currency={currency} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <SourceNote>
                {history.length === 1
                  ? 'Apenas 1 período de Desempenho das Publicações está carregado para este SKU. Importe outro mês ou o relatório anual para comparar evolução (Δ p.p.).'
                  : 'A conversão de cada período é ponderada (SOMA(vendas) / SOMA(visitas)). O recorte marcado usa o período mais curto para evitar dupla contagem entre relatório mensal e anual.'}
              </SourceNote>
            </>
          )}
        </section>

        {topSales && (
          <section>
            <h3 className="sku-drawer__section-title">Snapshot de Top Vendas</h3>
            <div className="sku-mini-grid">
              <MiniMetric label="Ranking" hint="Por vendas brutas">
                {topSales.rank != null ? `#${topSales.rank}` : '—'}
              </MiniMetric>
              <MiniMetric label="Estoque" hint="No momento da captura">
                {topSales.stock != null ? `${formatInteger(topSales.stock)} un.` : '—'}
              </MiniMetric>
              <MiniMetric label="Cobertura" hint="Estimativa pela venda média">
                {topSales.stock_days != null ? `~${Math.round(Number(topSales.stock_days))} d` : '—'}
              </MiniMetric>
              <MiniMetric label="Unidades / Bruto" hint={topSales.seller ?? 'Top Vendas'}>
                {`${formatInteger(topSales.units)} un.`}
              </MiniMetric>
            </div>
            <div className="sku-mini-grid" style={{ marginTop: 8 }}>
              <MiniMetric label="Vendas brutas" hint={topSales.captured_on ? `Captura em ${formatDate(topSales.captured_on)}` : 'Data não informada'}>
                <Money value={topSales.gross} currency={currency} />
              </MiniMetric>
              <div className="sku-mini" style={{ gridColumn: 'span 3' }}>
                <span>Descrição no Top Vendas</span>
                <strong style={{ fontSize: 13 }}>{topSales.description ?? '—'}</strong>
              </div>
            </div>
          </section>
        )}

        <section>
          <h3 className="sku-drawer__section-title">Anúncios / Publicações no recorte ({listings.length})</h3>
          {listings.length === 0 ? (
            <p className="sku-drawer__note">Nenhum anúncio listado para este SKU no período de publicações selecionado.</p>
          ) : (
            <div className="sku-table-wrap">
              <table className="sku-table sku-table--media sku-table--drawer-fit">
                <thead>
                  <tr>
                    <th>ID / Título / Variação</th>
                    <th>Status / Qualidade / Experiência</th>
                    <th className="sku-table__num">Visitas</th>
                    <th className="sku-table__num">Vendas</th>
                    <th className="sku-table__num">Conv. vendas</th>
                    <th className="sku-table__num">Receita bruta</th>
                  </tr>
                </thead>
                <tbody>
                  {listings.map((item) => (
                    <tr key={`${item.listing_id}-${item.variation ?? ''}-${item.period_start}`}>
                      <td>
                        <div className="sku-ad-cell">
                          <strong>{item.title}</strong>
                          <small>
                            {item.listing_id}
                            {item.variation ? ` · ${item.variation}` : ''}
                            {` · ${item.period_label}`}
                          </small>
                        </div>
                      </td>
                      <td>
                        <div className="sku-ad-status">
                          {item.status && <StatusPill tone="neutral">{item.status}</StatusPill>}
                          <small>
                            {item.quality ? `Qualidade: ${item.quality}` : 'Qualidade: —'}
                            {item.experience ? ` · Exp.: ${item.experience}` : ''}
                          </small>
                        </div>
                      </td>
                      <td className="sku-table__num">{item.visits != null ? formatInteger(item.visits) : '—'}</td>
                      <td className="sku-table__num">{item.sales_count != null ? formatInteger(item.sales_count) : '—'}</td>
                      <td className="sku-table__num">
                        {item.conversion_sales_pct != null ? `${fmtPtBr(item.conversion_sales_pct, 2)}%` : '—'}
                      </td>
                      <td className="sku-table__num">
                        <Money value={item.gross} currency={currency} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    )
  }

  if (tab === 'media') {
    if (detail.ads.length === 0) {
      return (
        <EmptyState
          title="Sem mídia declarada"
          description="Este SKU não possui anúncio com gasto ou receita de Ads nas análises atuais."
          icon={<Boxes size={22} />}
        />
      )
    }
    const totalImpressions = detail.ads.reduce((acc, ad) => acc + (ad.impressions ?? 0), 0)
    const totalClicks = detail.ads.reduce((acc, ad) => acc + (ad.clicks ?? 0), 0)
    const totalUnits = detail.ads.reduce((acc, ad) => acc + (ad.units ?? 0), 0)
    const ctrPct = totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : null
    const cvrPct = totalClicks > 0 ? ((totalUnits / totalClicks) * 100).toFixed(2) : null
    const mediaFunnel =
      totalImpressions > 0 && totalClicks > 0
        ? buildAdsFunnelOption({
            stages: [
              { label: 'Impressões', value: totalImpressions, hint: 'Exibições em Product Ads' },
              {
                label: 'Cliques',
                value: totalClicks,
                rateLabel: 'CTR',
                rateValue: ctrPct ? `${ctrPct.replace('.', ',')}%` : null,
                hint: 'Cliques registrados nos anúncios deste SKU',
              },
              {
                label: 'Unidades Ads',
                value: totalUnits,
                rateLabel: 'Conv. clique → venda',
                rateValue: cvrPct ? `${cvrPct.replace('.', ',')}%` : null,
                hint: 'Unidades atribuídas pela origem',
              },
            ],
            footer: 'Soma direta apenas dos anúncios vinculados a este SKU',
          })
        : null

    return (
      <div className="sku-drawer__stack">
        <Callout tone="info" title="Fatos do próprio anúncio, sem rateio">
          Cada linha usa o gasto e a receita declarados para aquele ad_id. O total de uma campanha
          ou a contribuição do SKU não é copiado para os anúncios individuais.
        </Callout>
        {mediaFunnel && (
          <div className="sku-panel" style={{ padding: '12px 14px' }}>
            <h3 className="sku-drawer__section-title" style={{ marginBottom: 6 }}>
              Funil de mídia do SKU (Impressões → Cliques → Unidades)
            </h3>
            <Chart
              label={`Funil de publicidade do SKU ${detail.sku}: impressões, cliques e unidades`}
              option={mediaFunnel}
              style={{ height: 190, width: '100%' }}
            />
          </div>
        )}
        <div className="sku-table-wrap">
          <table className="sku-table sku-table--media sku-table--drawer-fit">
            <thead>
              <tr>
                <th style={{ width: '28%' }}>Anúncio / campanha</th>
                <th className="sku-table__num">Impr. / Cliques</th>
                <th className="sku-table__num">Gasto / CPC</th>
                <th className="sku-table__num">Receita Ads</th>
                <th className="sku-table__num">ACOS / ROAS</th>
                <th className="sku-table__num">Contrib.</th>
                <th>Diagnóstico</th>
              </tr>
            </thead>
            <tbody>
              {detail.ads.map((ad) => {
                const loss = readImpressionLoss(
                  ad.lost_impression_share_budget,
                  ad.lost_impression_share_rank,
                  ad.acos_percent,
                  ad.break_even_acos_percent,
                )
                return (
                <tr key={ad.analysis_id}>
                  <td>
                    <div className="sku-ad-cell">
                      <strong>{ad.ad_title}</strong>
                      <small>{ad.ad_id ?? 'Sem ad_id'} · {ad.campaign_name ?? 'Sem campanha'}</small>
                      <small>{ad.listing_type === 'premium' ? 'Premium' : 'Clássico'}</small>
                    </div>
                  </td>
                  <td className="sku-table__num">
                    <div className="sku-media-stack">
                      <span>{ad.impressions != null ? formatInteger(ad.impressions) : '—'}</span>
                      <small>
                        {ad.clicks != null ? `${formatInteger(ad.clicks)} cl.` : '—'}
                        {ad.ctr_percent != null ? ` · ${fmtPtBr(ad.ctr_percent, 2)}%` : ''}
                      </small>
                    </div>
                  </td>
                  <td className="sku-table__num">
                    <div className="sku-media-stack">
                      <Money value={ad.ads_spend} currency={currency} />
                      <small>CPC {ad.cpc != null ? <Money value={ad.cpc} currency={currency} /> : '—'}</small>
                    </div>
                  </td>
                  <td className="sku-table__num"><Money value={ad.ads_revenue} currency={currency} /></td>
                  <td className="sku-table__num">
                    <div className="sku-media-stack">
                      <Percent value={ad.acos_percent} />
                      <small>{ad.roas != null ? `${fmtPtBr(ad.roas, 2)}x` : '—'}</small>
                    </div>
                  </td>
                  <td className="sku-table__num">
                    {ad.contribution_after_ads != null ? (
                      <Money value={ad.contribution_after_ads} currency={currency} tone="auto" />
                    ) : (
                      <span className="sku-muted" title="Contribuição é calculada no grão do SKU, não copiada para cada anúncio.">
                        — grão SKU
                      </span>
                    )}
                  </td>
                  <td>
                    <div className="sku-ad-status">
                      <StatusPill
                        tone={
                          ad.acos_above_break_even == null
                            ? 'neutral'
                            : ad.acos_above_break_even
                              ? 'negative'
                              : 'positive'
                        }
                      >
                        {ad.acos_above_break_even == null
                          ? 'Sem leitura'
                          : ad.acos_above_break_even
                            ? 'ACOS acima'
                            : 'No limite'}
                      </StatusPill>
                      {loss.label !== 'Sem leitura' && (
                        <StatusPill tone={loss.tone} title={loss.detail}>{loss.label}</StatusPill>
                      )}
                      <small>{actionLabel(ad.recommended_action)}</small>
                    </div>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="sku-drawer__note">
          CTR = SOMA(cliques) / SOMA(impressões). CPC = SOMA(gasto) / SOMA(cliques). ACOS =
          gasto / receita atribuída de Ads. A contribuição pós-Ads permanece no grão do SKU para
          evitar dupla contagem ou cópia do total pai para anúncios individuais.
        </p>
      </div>
    )
  }

  const quality = detail.quality
  return (
    <div className="sku-drawer__stack">
      <section>
        <h3 className="sku-drawer__section-title">Contexto e proveniência</h3>
        <dl className="sku-facts">
          <div><dt>Período</dt><dd>{detail.context.period.label}</dd></div>
          <div><dt>Moeda</dt><dd>{detail.context.currency_code ?? 'Não declarada'}</dd></div>
          <div><dt>Origem</dt><dd>{originLabel(detail.context.data_origin)}</dd></div>
          <div><dt>Cobertura</dt><dd><DataStateBadge state={detail.context.coverage_status} /></dd></div>
          <div><dt>Dados até</dt><dd>{formatDateTime(detail.context.data_as_of)}</dd></div>
          <div><dt>Calculado em</dt><dd>{formatDateTime(detail.context.calculated_at)}</dd></div>
          <div><dt>Catálogo semântico</dt><dd>v{detail.context.metric_catalog_version}</dd></div>
          <div><dt>Grão</dt><dd>{detail.context.grain}</dd></div>
        </dl>
      </section>

      <section>
        <h3 className="sku-drawer__section-title">Limitações declaradas</h3>
        <ul className="sku-quality-list">
          {quality.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="sku-drawer__section-title">Contadores de qualidade</h3>
        <div className="sku-quality__counters">
          <span>Sem SKU<strong>{formatInteger(quality.records_without_sku)}</strong></span>
          <span>Sem ad_id<strong>{formatInteger(quality.records_without_ad_id)}</strong></span>
          <span>ad_id duplicado<strong>{formatInteger(quality.duplicate_ad_ids.length)}</strong></span>
          <span>Moeda mista<strong>{quality.mixed_currency ? 'Sim' : 'Não'}</strong></span>
        </div>
      </section>

      <section>
        <h3 className="sku-drawer__section-title">Registros que compõem este SKU</h3>
        <div className="sku-record-list">
          {detail.records.map((record) => (
            <div className="sku-record" key={record.analysis_id}>
              <div>
                <strong>{record.title}</strong>
                <small>
                  {record.analysis_id} · {record.ad_id ?? 'sem ad_id'} ·{' '}
                  {originLabel(record.data_origin)} · {formatDate(record.updated_at)}
                </small>
              </div>
              <button
                type="button"
                className="sku-open"
                onClick={() => onOpenAnalysis(record.analysis_id)}
              >
                Abrir análise <ArrowUpRight size={12} />
              </button>
            </div>
          ))}
        </div>
      </section>

      <p className="sku-drawer__note">
        Esta visão não concilia pedidos, tarifas, frete ou fatos de Ads com uma fonte externa. Os
        valores são os declarados nas análises e vivem na memória do processo até existir
        persistência de lotes.
      </p>
    </div>
  )
}

function SkuPriceSimulator({ detail }: { detail: SkuDetailResponse }) {
  const currency = detail.context.currency_code ?? 'BRL'
  const metrics = detail.metrics
  const baseUnits = Math.max(1, metrics.units_sold || 1)
  const baseRevenue = Number(metrics.net_revenue ?? 0)
  const baseUnitPrice = baseRevenue > 0 ? baseRevenue / baseUnits : 100
  const baseCogs = Number(metrics.total_cogs ?? 0) > 0 ? Number(metrics.total_cogs) / baseUnits : baseUnitPrice * 0.3
  const baseCosts = Number(metrics.total_variable_costs ?? 0) > 0 ? Number(metrics.total_variable_costs) / baseUnits : baseUnitPrice * 0.4
  const baseAds = Number(metrics.ads_spend ?? 0) > 0 ? Number(metrics.ads_spend) / baseUnits : 0

  const [priceDeltaPct, setPriceDeltaPct] = useState<number>(0)
  const [feeDeltaPct, setFeeDeltaPct] = useState<number>(0)
  const [cogsDeltaPct, setCogsDeltaPct] = useState<number>(0)

  const simulatedUnitPrice = baseUnitPrice * (1 + priceDeltaPct / 100)
  const simulatedCogs = baseCogs * (1 + cogsDeltaPct / 100)
  const simulatedOtherCosts = baseCosts * (1 + feeDeltaPct / 100)
  const simulatedGrossMargin = simulatedUnitPrice - simulatedCogs - simulatedOtherCosts - baseAds
  const simulatedMarginPct = simulatedUnitPrice > 0 ? (simulatedGrossMargin / simulatedUnitPrice) * 100 : 0

  return (
    <div className="sku-drawer__stack">
      <Callout tone="info" title="Simulador de Impacto por SKU">
        Ajuste o preço, o CMV e as taxas para prever o impacto na margem de contribuição líquida unitária deste SKU em tempo real.
      </Callout>

      <div className="sku-mini-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div className="sku-mini">
          <span>Preço base unitário</span>
          <strong>{formatMoney(String(baseUnitPrice), currency)}</strong>
        </div>
        <div className="sku-mini">
          <span>Preço simulado</span>
          <strong style={{ color: priceDeltaPct > 0 ? 'var(--positive)' : priceDeltaPct < 0 ? 'var(--negative)' : undefined }}>
            {formatMoney(String(simulatedUnitPrice), currency)}
          </strong>
        </div>
        <div className="sku-mini">
          <span>Nova Margem Estimada</span>
          <strong style={{ color: simulatedMarginPct >= 15 ? 'var(--positive)' : simulatedMarginPct > 0 ? 'var(--warning)' : 'var(--negative)' }}>
            {fmtPtBr(simulatedMarginPct, 2)}%
          </strong>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, background: 'var(--ds-surface-subtle)', padding: 14, borderRadius: 8, border: '1px solid var(--ds-line)' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <span style={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between' }}>
            <span>Variação do Preço de Venda</span>
            <span style={{ fontWeight: 700, color: priceDeltaPct >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{priceDeltaPct > 0 ? `+${priceDeltaPct}%` : `${priceDeltaPct}%`}</span>
          </span>
          <input
            type="range"
            min="-30"
            max="50"
            step="1"
            value={priceDeltaPct}
            onChange={(e) => setPriceDeltaPct(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--ds-brand)' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <span style={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between' }}>
            <span>Variação de Taxas e Tarifas (Comissão/Frete)</span>
            <span style={{ fontWeight: 700 }}>{feeDeltaPct > 0 ? `+${feeDeltaPct}%` : `${feeDeltaPct}%`}</span>
          </span>
          <input
            type="range"
            min="-20"
            max="30"
            step="1"
            value={feeDeltaPct}
            onChange={(e) => setFeeDeltaPct(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--ds-brand)' }}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13 }}>
          <span style={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between' }}>
            <span>Variação do CMV (Custo do Produto)</span>
            <span style={{ fontWeight: 700 }}>{cogsDeltaPct > 0 ? `+${cogsDeltaPct}%` : `${cogsDeltaPct}%`}</span>
          </span>
          <input
            type="range"
            min="-30"
            max="50"
            step="1"
            value={cogsDeltaPct}
            onChange={(e) => setCogsDeltaPct(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--ds-brand)' }}
          />
        </label>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div style={{ padding: 12, borderRadius: 8, border: '1px solid var(--ds-line)', background: 'var(--ds-surface)' }}>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Contribuição unitária base</span>
          <strong style={{ display: 'block', fontSize: 15, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
            {formatMoney(String(baseUnitPrice - baseCogs - baseCosts - baseAds), currency)}
          </strong>
        </div>
        <div style={{ padding: 12, borderRadius: 8, border: '1px solid var(--ds-line)', background: 'var(--ds-surface)' }}>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Contribuição unitária simulada</span>
          <strong style={{ display: 'block', fontSize: 15, marginTop: 4, fontVariantNumeric: 'tabular-nums', color: simulatedGrossMargin >= 0 ? 'var(--positive)' : 'var(--negative)' }}>
            {formatMoney(String(simulatedGrossMargin), currency)}
          </strong>
        </div>
      </div>
    </div>
  )
}

export function SkuDetailDrawer({
  sku,
  initialTab = 'summary',
  onClose,
  onOpenAnalysis,
  onNavigate,
  onCreateGrowthAction,
}: {
  sku: string
  initialTab?: DetailTab
  onClose: () => void
  onOpenAnalysis: (analysisId: string) => void
  onNavigate?: (view: string) => void
  onCreateGrowthAction?: (draft: GrowthActionDraft) => void
}) {
  const period = usePeriod()
  const [tab, setTab] = useState<DetailTab>(initialTab)

  useEffect(() => {
    setTab(initialTab)
  }, [sku, initialTab])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', handleKey)
      document.body.style.overflow = previousOverflow
    }
  }, [onClose])

  const qs = new URLSearchParams()
  if (period.from) qs.set('period_from', period.from)
  if (period.to) qs.set('period_to', period.to)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''

  const query = useQuery({
    queryKey: ['skus', 'detail', sku, period.from, period.to],
    queryFn: async () => {
      const response = await api<unknown>(`/api/v1/skus/${encodeURIComponent(sku)}${suffix}`)
      return skuDetailSchema.parse(response)
    },
  })

  const detail = query.data
  const signalMeta = detail ? SIGNAL_META[detail.decision.signal] : null

  return (
    <div
      className="sku-drawer-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <aside
        className="sku-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sku-drawer-title"
      >
        <header className="sku-drawer__header">
          <div className="sku-drawer__title">
            <span className="sku-avatar sku-avatar--large" aria-hidden="true">
              {sku.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <span className="ds-eyebrow">Detalhe do SKU</span>
              <h2 id="sku-drawer-title">{sku}</h2>
              <p>{detail?.identity.display_name ?? 'Carregando análise...'}</p>
            </div>
          </div>
          <div className="sku-drawer__header-side">
            {signalMeta && <StatusPill tone={signalMeta.tone}>{signalMeta.label}</StatusPill>}
            <button type="button" className="sku-drawer__close" onClick={onClose} aria-label="Fechar detalhe">
              <X size={18} />
            </button>
          </div>
        </header>

        {detail && (
          <div className="sku-drawer__tabs" role="tablist" aria-label="Seções do detalhe">
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                className={tab === entry.id ? 'is-active' : ''}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
        )}

        <div className="sku-drawer__body">
          {query.isLoading && <Skeleton lines={8} />}
          {query.isError && (
            <Callout tone="negative" title="Não foi possível carregar o SKU">
              <p>{query.error instanceof Error ? query.error.message : 'Falha desconhecida.'}</p>
              <button type="button" className="secondary-button" onClick={() => query.refetch()}>
                <RefreshCw size={14} /> Tentar novamente
              </button>
            </Callout>
          )}
          {detail && (
            <DetailBody
              detail={detail}
              tab={tab}
              onOpenAnalysis={onOpenAnalysis}
              onNavigate={onNavigate}
              onCreateGrowthAction={onCreateGrowthAction}
            />
          )}
        </div>
      </aside>
    </div>
  )
}
