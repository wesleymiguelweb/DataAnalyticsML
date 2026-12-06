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
import {
  SEVERITY_TONE,
  SIGNAL_META,
  actionLabel,
  healthLabel,
  originLabel,
} from './signals'
import {
  skuDetailSchema,
  type SkuDetailResponse,
} from './schema'
import { readImpressionLoss } from '../ads/impressionLoss'
import './SkuPortfolio.css'

type DetailTab = 'summary' | 'costs' | 'media' | 'quality'

const TABS: Array<{ id: DetailTab; label: string }> = [
  { id: 'summary', label: 'Resumo' },
  { id: 'costs', label: 'Ponte de custos' },
  { id: 'media', label: 'Mídia' },
  { id: 'quality', label: 'Qualidade' },
]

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
}: {
  detail: SkuDetailResponse
  tab: DetailTab
  onOpenAnalysis: (analysisId: string) => void
}) {
  const currency = detail.context.currency_code ?? 'BRL'
  const metrics = detail.metrics

  if (tab === 'summary') {
    return (
      <div className="sku-drawer__stack">
        <div className="sku-mini-grid">
          <MiniMetric label="Receita líquida" hint="Declarada nas análises">
            <Money value={metrics.net_revenue} currency={currency} />
          </MiniMetric>
          <MiniMetric label="Contribuição antes de Ads" hint="Preço menos custos variáveis">
            <Money value={metrics.contribution_before_ads} currency={currency} tone="auto" />
          </MiniMetric>
          <MiniMetric label="Gasto efetivo em Ads" hint="Somente gasto, não verba alocada">
            <Money value={metrics.ads_spend} currency={currency} />
          </MiniMetric>
          <MiniMetric label="Contribuição pós-Ads" hint="Resultado gerencial, não lucro contábil">
            <Money value={metrics.contribution_after_ads} currency={currency} tone="auto" />
          </MiniMetric>
          <MiniMetric label="Margem pós-Ads" hint="Sobre a receita líquida">
            <Percent value={metrics.contribution_margin_percent} tone="auto" />
          </MiniMetric>
          <MiniMetric label="TACOS do SKU" hint="Gasto sobre receita líquida">
            <Percent value={metrics.tacos_percent} />
          </MiniMetric>
        </div>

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
          <h3 className="sku-drawer__section-title">Identidade e vínculos</h3>
          <dl className="sku-facts">
            <div><dt>SKU</dt><dd>{detail.identity.sku}</dd></div>
            <div><dt>Nome de exibição</dt><dd>{detail.identity.display_name}</dd></div>
            <div><dt>Campanhas</dt><dd>{detail.identity.campaigns.join(' · ') || 'Sem campanha declarada'}</dd></div>
            <div><dt>Anúncios</dt><dd>{detail.identity.ad_ids.join(' · ') || 'Sem ad_id declarado'}</dd></div>
            <div><dt>Registros</dt><dd>{formatInteger(detail.identity.record_count)} análise(s)</dd></div>
            <div><dt>Atualizado</dt><dd>{formatDateTime(detail.identity.last_updated_at)}</dd></div>
          </dl>
        </section>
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
    return (
      <div className="sku-drawer__stack">
        <Callout tone="info" title="Fatos do próprio anúncio, sem rateio">
          Cada linha usa o gasto e a receita declarados para aquele ad_id. O total de uma campanha
          não é copiado para os anúncios e não há rateio entre eles.
        </Callout>
        <div className="sku-table-wrap">
          <table className="sku-table sku-table--media">
            <thead>
              <tr>
                <th>Anúncio / campanha</th>
                <th className="sku-table__num">Unid.</th>
                <th className="sku-table__num">Gasto</th>
                <th className="sku-table__num">Receita Ads</th>
                <th className="sku-table__num">ACOS</th>
                <th className="sku-table__num">Break-even</th>
                <th className="sku-table__num">LISB %</th>
                <th className="sku-table__num">LISAR %</th>
                <th className="sku-table__num">Contribuição pós-Ads</th>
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
                      <small>{ad.listing_type === 'premium' ? 'Premium' : 'Clássico'} · {actionLabel(ad.recommended_action)}</small>
                    </div>
                  </td>
                  <td className="sku-table__num">{formatInteger(ad.units)}</td>
                  <td className="sku-table__num"><Money value={ad.ads_spend} currency={currency} /></td>
                  <td className="sku-table__num"><Money value={ad.ads_revenue} currency={currency} /></td>
                  <td className="sku-table__num"><Percent value={ad.acos_percent} /></td>
                  <td className="sku-table__num"><Percent value={ad.break_even_acos_percent} /></td>
                  <td className="sku-table__num" title="Impressões perdidas por falta de orçamento; quanto menor, melhor">
                    <Percent value={ad.lost_impression_share_budget} />
                  </td>
                  <td className="sku-table__num" title="Impressões perdidas por posição/lance; quanto menor, melhor">
                    <Percent value={ad.lost_impression_share_rank} />
                  </td>
                  <td className="sku-table__num">
                    <Money value={ad.contribution_after_ads} currency={currency} tone="auto" />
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
                            : 'Dentro do limite'}
                      </StatusPill>
                      <small>{healthLabel(ad.health_cluster)}</small>
                      <StatusPill tone={loss.tone} title={loss.detail}>{loss.label}</StatusPill>
                    </div>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="sku-drawer__note">
          ACOS de equilíbrio é uma leitura unitária do anúncio; ele não incorpora devoluções e não
          é uma média do SKU nem uma meta de gasto. A contribuição pós-Ads usa a receita líquida
          (após devoluções) e o gasto declarados. LISB e LISAR são perdas de impressão, não custos:
          quanto menores, melhor; o ideal é 0%. Antes de alterar verba ou lance, confirme ACOS,
          TACOS e ROAS.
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

export function SkuDetailDrawer({
  sku,
  onClose,
  onOpenAnalysis,
}: {
  sku: string
  onClose: () => void
  onOpenAnalysis: (analysisId: string) => void
}) {
  const [tab, setTab] = useState<DetailTab>('summary')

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

  const query = useQuery({
    queryKey: ['skus', 'detail', sku],
    queryFn: async () => {
      const response = await api<unknown>(`/api/v1/skus/${encodeURIComponent(sku)}`)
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
          {detail && <DetailBody detail={detail} tab={tab} onOpenAnalysis={onOpenAnalysis} />}
        </div>
      </aside>
    </div>
  )
}
