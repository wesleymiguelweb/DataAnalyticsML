import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { EmptyState, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { Reveal } from '../../design-system/Reveal'
import { api } from '../../lib/api'
import { gapText } from '../adjustments/roasGoalModel'
import { formatDate, formatDateTime, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type ShareClass = { code: 'orcamento' | 'classificacao' | 'sem_gargalo'; rows: number; spend_pct: string | null }
type CampaignRow = {
  campaign: string
  status: string | null
  daily_budget: string | null
  roas_target: string | null
  monthly_cap: string | null
  weeks: number
  days?: number
  spend: string
  attributed_revenue: string
  roas: string | null
  acos_percent: string | null
  roas_vs_target: 'acima' | 'perto' | 'abaixo' | 'sem_objetivo' | 'indisponivel'
  roas_pct_of_target: string | null
  roas_gap_pct?: string | null
  share: { limit: string; weeks_with_share: number; weeks_without_share: number; classes: ShareClass[] }
  verdict: string
  verdict_label: string
  action: string
  evidence: string[]
}
type Diagnosis = {
  status: 'ok' | 'sem_dados'
  period: { from: string; to: string } | null
  weeks_used: number
  /** Dias de dados de todos os períodos usados (exportação de período único, como 91 dias, não vale "1 semana"). */
  days_used?: number
  weeks_excluded_partial: Array<{ from: string; to: string; days: number }>
  data_as_of: string | null
  calculated_at: string
  source: string
  cap_month: string | null
  /** De onde veio o dinheiro: o relatório por anúncio (mesma fonte das outras telas) ou o de campanha. */
  money_source: 'ads_report' | 'campaign_report'
  reconciliation: {
    money_source: 'ads_report' | 'campaign_report'
    campaign_report: { spend: string; attributed_revenue: string }
    ads_report: { spend: string; attributed_revenue: string } | null
    difference: { spend: string; attributed_revenue: string } | null
    note: string
  } | null
  totals: { campaigns: number; spend: string; attributed_revenue: string; roas: string | null; acos_percent: string | null } | null
  verdicts: Array<{ code: string; label: string; campaigns: number; spend_pct: string | null }>
  share: { rows_with_share: number; rows_without_share: number; classes: ShareClass[] }
  campaigns: CampaignRow[]
  how_to_read: string[]
}

const WEEK_OPTIONS = [2, 4, 8, 12]

const VERDICT_TONE: Record<string, Tone> = {
  sem_venda: 'negative',
  prejuizo: 'negative',
  abaixo_do_objetivo: 'warning',
  candidata_a_verba: 'positive',
  limitada_por_classificacao: 'info',
  manter: 'neutral',
  poucos_dados: 'neutral',
  sem_gasto: 'neutral',
}

const SHARE_CLASS_LABEL = {
  classificacao: 'Limitadas por classificação',
  orcamento: 'Limitadas por orçamento',
  sem_gargalo: 'Sem causa dominante',
} as const

const LIMIT_LABEL: Record<string, string> = {
  orcamento: 'Orçamento',
  classificacao: 'Classificação',
  misto: 'Misto',
  sem_gargalo: 'Sem causa dominante',
  indisponivel: 'Indisponível',
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`

/** Semanas inteiras como sempre; exportação de período único diz os dias, em vez de "1 semana" para 91 dias. */
export function coverageText(data: Pick<Diagnosis, 'weeks_used' | 'days_used'>): string {
  const { weeks_used: periods, days_used: days } = data
  if (days == null || days === periods * 7) return `Últimas ${periods} semana(s) completa(s)`
  return `${days} dias de dados (${(days / 7).toFixed(1).replace('.', ',')} semanas), em ${periods} período(s)`
}

function names(campaigns: CampaignRow[], code: string): string {
  const list = campaigns.filter((c) => c.verdict === code).map((c) => c.campaign)
  return list.length > 4 ? `${list.slice(0, 4).join(', ')} e mais ${list.length - 4}` : list.join(', ')
}

/**
 * Para cada campanha de Ads: quanto gastou, quanto voltou contra o ROAS objetivo e por que perde impressões
 * (o orçamento do dia acabou ou a classificação), com a ação que a evidência sustenta. Tudo vem calculado do
 * servidor a partir do relatório de campanha; esta tela só apresenta. O retorno é bruto de mídia, não lucro, e as
 * ações são hipóteses a testar, não efeito medido.
 */
export function CampaignDiagnosisView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [weeks, setWeeks] = useState(4)
  const query = useQuery({
    queryKey: ['campaign-diagnosis', weeks],
    queryFn: () => api<Diagnosis>(`/api/v1/management/campaign-diagnosis?weeks=${weeks}`),
  })

  return (
    <div className="content ab">
      <header className="ab-head relative overflow-hidden">
        <GridBackdrop />
        <div className="relative z-10">
          <h2>Diagnóstico de campanhas</h2>
          <p>Para cada campanha: quanto gastou, quanto voltou e o que fazer, com a evidência ao lado.</p>
        </div>
        <label className="ab-month relative z-10">
          Semanas analisadas
          <select value={weeks} onChange={(event) => setWeeks(Number(event.target.value))}>
            {WEEK_OPTIONS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </header>

      <QueryBoundary query={query} lines={8}>
        {(data) => (data.status === 'sem_dados' || !data.totals ? (
          <EmptyState
            title="Ainda não há relatório de campanha"
            description="Exporte em Mercado Ads › Campanhas, escolha semanas fechadas (segunda a domingo) e envie em Importar planilhas."
            action={onNavigate && <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilha</button>}
          />
        ) : <Content data={data} totals={data.totals} onNavigate={onNavigate} />)}
      </QueryBoundary>
    </div>
  )
}

function Content({ data, totals, onNavigate }: {
  data: Diagnosis
  totals: NonNullable<Diagnosis['totals']>
  onNavigate?: (view: string) => void
}) {
  const period = data.period
  const hasCaps = data.campaigns.some((c) => c.monthly_cap != null)
  return (
    <>
      {period && (
        <p className="cd-period">
          {coverageText(data)}, de {formatDate(period.from)} a {formatDate(period.to)}.
          {data.weeks_excluded_partial.length > 0 && (
            <> Fora das contas por serem períodos curtos: {data.weeks_excluded_partial.map((p) => `${formatDate(p.from)}${p.from === p.to ? '' : ` a ${formatDate(p.to)}`} (${p.days} dia${p.days === 1 ? '' : 's'})`).join('; ')}.</>
          )}
        </p>
      )}

      <Reveal delay={0}>
      <section className="mv-tiles" aria-label="Resumo do período">
        <article className="mv-tile">
          <span className="mv-tile__label">Gasto em Ads</span>
          <strong className="mv-tile__value">{formatMoney(totals.spend)}</strong>
          <span className="mv-tile__foot">{totals.campaigns} campanha(s)</span>
        </article>
        <article className="mv-tile">
          <span className="mv-tile__label">Receita atribuída a Ads</span>
          <strong className="mv-tile__value">{formatMoney(totals.attributed_revenue)}</strong>
          <span className="mv-tile__foot">vendas que o Mercado Livre atribui aos anúncios</span>
        </article>
        <article className="mv-tile" title="Receita atribuída ÷ gasto, das somas. Não desconta custo do produto, tarifa, frete nem imposto.">
          <span className="mv-tile__label">Retorno bruto (ROAS)</span>
          <strong className="mv-tile__value">{formatMultiple(totals.roas)}</strong>
          <span className="mv-tile__foot">ACOS {formatPercent(totals.acos_percent, { decimals: 2 })} · retorno de mídia, não é lucro</span>
        </article>
      </section>
      </Reveal>

      <Reveal delay={60}>
      <section className="mv-card cd-panel" aria-label="O que fazer primeiro">
        <h3>O que fazer primeiro</h3>
        <ul className="cd-verdicts">
          {data.verdicts.map((v) => (
            <li key={v.code}>
              <StatusPill tone={VERDICT_TONE[v.code] ?? 'neutral'}>{v.label}</StatusPill>
              <span>{v.campaigns} campanha(s){v.spend_pct != null && <> · {formatPercent(v.spend_pct)} do gasto</>}</span>
              <small>{names(data.campaigns, v.code)}</small>
            </li>
          ))}
        </ul>
      </section>
      </Reveal>

      <ShareBlock share={data.share} />

      <section className="mv-card" aria-label="Campanhas por gasto">
        {!hasCaps && data.cap_month && (
          <p className="cd-muted cd-cap-note">
            Nenhum limite definido para {monthName(data.cap_month)}.{' '}
            {onNavigate && <button type="button" className="link-button" onClick={() => onNavigate('ads-budget')}>Definir limite</button>}
          </p>
        )}
        <div className="table-wrap">
          <table className="mv-table ab-table cd-table" aria-label="Campanhas">
            <thead>
              <tr>
                <th>Campanha</th>
                <th>Veredito</th>
                <th className="num">Gasto</th>
                <th className="num">Retorno (ROAS)</th>
                <th>Perde impressões por</th>
                {hasCaps && <th className="num">Limite de {data.cap_month ? monthName(data.cap_month) : 'mês'}</th>}
                <th>O que fazer</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((c) => (
                <tr key={c.campaign}>
                  <td>{c.campaign}<small>{c.status ?? 'status não informado'} · {c.days != null && c.days !== c.weeks * 7 ? `${c.days} dias` : `${c.weeks} semana(s)`}</small></td>
                  <td><StatusPill tone={VERDICT_TONE[c.verdict] ?? 'neutral'}>{c.verdict_label}</StatusPill></td>
                  <td className="num">{formatMoney(c.spend)}</td>
                  <td className="num">
                    <strong>{formatMultiple(c.roas)}</strong>
                    <small>{c.roas_target ? `objetivo ${formatMultiple(c.roas_target)}${c.roas_gap_pct ? ` · ${gapText(c.roas_gap_pct)}` : c.roas_pct_of_target ? ` · ${formatPercent(c.roas_pct_of_target)} atingido` : ''}` : 'sem objetivo informado'}</small>
                  </td>
                  <td>{LIMIT_LABEL[c.share.limit] ?? c.share.limit}</td>
                  {hasCaps && <td className="num">{formatMoney(c.monthly_cap, 'BRL', '—')}</td>}
                  <td className="cd-action">
                    {c.action}
                    <details className="cd-evidence">
                      <summary>Ver evidência</summary>
                      <ul>{c.evidence.map((line) => <li key={line}>{line}</li>)}</ul>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <details className="cd-read">
        <summary>Como ler este diagnóstico</summary>
        <ul>{data.how_to_read.map((line) => <li key={line}>{line}</li>)}</ul>
      </details>
      {data.reconciliation && data.money_source === 'ads_report' && data.reconciliation.difference && (
        <Reveal delay={180}>
        <section className="mv-card cd-panel" aria-label="Conferência entre os dois relatórios de Ads">
          <h3>Os dois relatórios de Ads não fecham</h3>
          <p className="cd-muted">{data.reconciliation.note}</p>
          <ul className="cd-verdicts">
            <li>
              <strong>Relatório por anúncio (esta tela)</strong>
              <span>gasto {formatMoney(data.reconciliation.ads_report?.spend ?? null)} · receita {formatMoney(data.reconciliation.ads_report?.attributed_revenue ?? null)}</span>
            </li>
            <li>
              <strong>Relatório de campanha</strong>
              <span>gasto {formatMoney(data.reconciliation.campaign_report.spend)} · receita {formatMoney(data.reconciliation.campaign_report.attributed_revenue)}</span>
            </li>
            <li>
              <strong>Diferença</strong>
              <span>gasto {formatMoney(data.reconciliation.difference.spend)} · receita {formatMoney(data.reconciliation.difference.attributed_revenue)}</span>
            </li>
          </ul>
        </section>
        </Reveal>
      )}
      <SourceNote>
        {data.source} · dados até {formatDate(data.data_as_of)} · calculado em {formatDateTime(data.calculated_at)}
      </SourceNote>
    </>
  )
}

/** Perda de impressões da conta em causas que pedem ações opostas. Contagem e fatia do gasto: percentual de participação não se soma. */
function ShareBlock({ share }: { share: Diagnosis['share'] }) {
  if (share.rows_with_share === 0) {
    return (
      <Reveal delay={120}>
      <section className="mv-card cd-panel" aria-label="Por que perdem impressões">
        <h3>Por que perdem impressões</h3>
        <p className="cd-muted">O Mercado Livre ainda não calculou a participação de impressões nessas semanas; ela fica indisponível, não zero.</p>
      </section>
      </Reveal>
    )
  }
  return (
    <Reveal delay={120}>
    <section className="mv-card cd-panel" aria-label="Por que perdem impressões">
      <h3>Por que perdem impressões</h3>
      <ul className="cd-verdicts">
        {share.classes.map((c) => (
          <li key={c.code}>
            <strong>{SHARE_CLASS_LABEL[c.code]}</strong>
            <span>{c.rows} de {share.rows_with_share} campanhas-período{c.spend_pct != null && <> · {formatPercent(c.spend_pct)} do gasto</>}</span>
          </li>
        ))}
      </ul>
      <small className="cd-muted">Cada campanha-período é classificada pelos próprios percentuais; não há média entre campanhas.</small>
    </section>
    </Reveal>
  )
}
