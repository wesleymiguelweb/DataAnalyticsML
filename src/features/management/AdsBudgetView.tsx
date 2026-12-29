import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { decimalRatioPercent, formatDate, formatMoney, formatPercent } from '../../lib/format'
import { BUDGET_STATUS, parseMoneyInput } from './budgetStatus'

type Row = {
  campaign: string
  budget: string | null
  spend: string | null
  pct_used: string | null
  projection: string | null
  projection_pct: string | null
  attributed_revenue: string | null
  acos: string | null
  previous_month_spend: string | null
  display_name?: string | null
  /** Orçamento diário configurado no Mercado Ads × dias do mês: referência, não o limite planejado. */
  platform_budget?: string | null
  status: string
  budget_updated_at: string | null
  budget_author: string | null
}
type Budget = {
  month: string
  days_in_month: number
  ads_coverage: { days: number; to: string | null; complete: boolean }
  previous_month: string
  rows: Row[]
  totals: {
    budget: string | null
    limit_scope?: 'conta' | 'campanhas_com_limite' | null
    campaign_budget_sum: string | null
    account_budget: string | null
    spend: string | null
    projection: string | null
    pct_used: string | null
    projection_pct: string | null
    attributed_revenue: string | null
    acos: string | null
    sales_in_ads_days: string | null
    tacos: string | null
    previous_month_spend: string | null
    platform_budget?: string | null
    status: string
  }
  rules: Record<string, string>
  warnings: string[]
}

const ACCOUNT_KEY = '__conta__'

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

function toInput(value: string | null): string {
  return value == null ? '' : value.replace('.', ',')
}

function status(key: string) {
  return BUDGET_STATUS[key] ?? { label: key, tone: 'neutral' as Tone }
}

/**
 * Verba × gasto de Ads: planejar a verba do mês por campanha e acompanhar o gasto real.
 * Verba é plano (não é despesa); gasto vem só dos relatórios de Ads publicados dentro do mês.
 */
export function AdsBudgetView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')

  const budgetQuery = useQuery({
    queryKey: ['ads-budget', month],
    queryFn: () => api<Budget>(`/api/v1/management/ads-budget${month ? `?month=${month}` : ''}`),
  })
  const data = budgetQuery.data
  const activeMonth = month ?? data?.month ?? ''

  const values = useMemo(() => {
    const base: Record<string, string> = {}
    data?.rows.forEach((row) => { base[row.campaign] = toInput(row.budget) })
    base[ACCOUNT_KEY] = toInput(data?.totals.account_budget ?? null)
    return { ...base, ...draft }
  }, [data, draft])

  const save = useMutation({
    mutationFn: (items: Array<{ campaign: string; amount: string | null }>) => api<Budget & { saved: number }>(
      '/api/v1/management/ads-budget',
      { method: 'PUT', body: JSON.stringify({ month: activeMonth, items }) },
    ),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['ads-budget'] }, { cancelRefetch: false })
      setDraft({})
      setSaved(`Limite de ${monthLabel(activeMonth)} salvo (${result.saved} campanha(s)). O histórico anterior fica guardado.`)
    },
    onError: (err: Error) => setError(err.message),
  })

  const changed = Object.keys(draft)
  const submit = () => {
    setError('')
    setSaved('')
    const items: Array<{ campaign: string; amount: string | null }> = []
    for (const campaign of changed) {
      const parsed = parseMoneyInput(draft[campaign])
      if (parsed === 'invalid') {
        setError(`Valor inválido em "${campaign === ACCOUNT_KEY ? 'Limite total da conta' : campaign}". Use, por exemplo, 1.200,00.`)
        return
      }
      items.push({ campaign, amount: parsed })
    }
    if (items.length) save.mutate(items)
  }
  const fillFromPrevious = () => {
    const next: Record<string, string> = { ...draft }
    data?.rows.forEach((row) => {
      if (!row.budget && row.previous_month_spend && row.previous_month_spend !== '0.00') next[row.campaign] = toInput(row.previous_month_spend)
    })
    setDraft(next)
  }

  if (budgetQuery.isLoading) return <div className="content"><Skeleton lines={8} /></div>
  if (budgetQuery.isError || !data) {
    return <div className="content"><Callout tone="negative" title="Não foi possível ler os limites">{(budgetQuery.error as Error | null)?.message ?? 'Erro.'}</Callout></div>
  }

  const t = data.totals
  const total = status(t.status)
  const spendPct = t.budget && t.spend ? decimalRatioPercent(t.spend, t.budget) : 0
  const projectionPct = t.budget && t.projection ? decimalRatioPercent(t.projection, t.budget) : 0
  const hasCap = data.rows.some((row) => row.budget != null) || t.account_budget != null
  const hasPrevious = data.rows.some((row) => !row.budget && row.previous_month_spend && row.previous_month_spend !== '0.00')

  return (
    <div className="content ab">
      <header className="ab-head">
        <div>
          <h2>Limite de gasto por campanha — {monthLabel(activeMonth)}</h2>
          <p>
            O limite é o máximo que você planeja gastar no mês em cada campanha: é plano, não despesa. O gasto vem dos relatórios de Product Ads publicados dentro do mês
            {data.ads_coverage.to ? <> (até {formatDate(data.ads_coverage.to)}, {data.ads_coverage.days} de {data.days_in_month} dias)</> : null}.
          </p>
        </div>
        <label className="ab-month">
          Mês
          <input type="month" value={activeMonth} onChange={(event) => { setMonth(event.target.value || null); setDraft({}) }} />
        </label>
      </header>

      <section className="mv-tiles" aria-label="Resumo do limite">
        <article className="mv-tile">
          <span className="mv-tile__label">Limite do mês</span>
          <strong className="mv-tile__value">{formatMoney(t.budget, 'BRL', 'Sem limite definido')}</strong>
          <span className="mv-tile__foot">{t.account_budget ? 'limite total da conta' : t.campaign_budget_sum ? 'soma das campanhas' : 'defina abaixo'}</span>
        </article>
        <article className="mv-tile">
          <span className="mv-tile__label">Gasto {data.ads_coverage.to ? `até ${formatDate(data.ads_coverage.to).slice(0, 5)}` : ''}</span>
          <strong className="mv-tile__value">{formatMoney(t.spend, 'BRL', '—')}</strong>
          <span className="mv-tile__foot">{t.pct_used ? `${formatPercent(t.pct_used, { decimals: 0 })} do limite${t.limit_scope === 'campanhas_com_limite' ? ', nas campanhas com limite' : ''}` : 'defina o limite para comparar'}</span>
        </article>
        <article className="mv-tile" title="Gasto ÷ dias cobertos × dias do mês. Estimativa, não gasto.">
          <span className="mv-tile__label">Projeção no fim do mês</span>
          <strong className="mv-tile__value">{formatMoney(data.ads_coverage.complete ? t.spend : t.projection, 'BRL', '—')}</strong>
          <span className="mv-tile__foot">{hasCap ? <StatusPill tone={total.tone}>{total.label}</StatusPill> : 'estimativa pelo ritmo do período'}</span>
        </article>
        <article className="mv-tile" title="Gasto ÷ faturamento bruto nos mesmos dias do relatório de Ads.">
          <span className="mv-tile__label">TACOS · ACOS</span>
          <strong className="mv-tile__value">{formatPercent(t.tacos, { unavailable: '—' })}</strong>
          <span className="mv-tile__foot">ACOS {formatPercent(t.acos, { unavailable: '—' })}</span>
        </article>
      </section>

      {hasCap && t.budget && t.spend && (
        <div className="ab-bar" aria-label={`Gasto ${spendPct}% do limite; projeção ${projectionPct}%`}>
          <div className="ab-bar__fill" style={{ width: `${Math.min(spendPct, 100)}%` }} />
          {!data.ads_coverage.complete && <div className="ab-bar__mark" style={{ left: `${Math.min(projectionPct, 100)}%` }} title="Projeção no fim do mês" />}
          <span className="ab-bar__legend">
            {t.limit_scope === 'campanhas_com_limite' ? 'Campanhas com limite: gasto' : 'Gasto'} {formatPercent(t.pct_used, { decimals: 0 })} do limite
            {!data.ads_coverage.complete && ` · projeção ${formatPercent(t.projection_pct, { decimals: 0 })}`}
          </span>
        </div>
      )}

      {data.warnings.map((warning) => <Callout key={warning} tone="info" title="Leia antes">{warning}</Callout>)}
      {!data.ads_coverage.days && onNavigate && (
        <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar relatório de Ads</button>
      )}
      {error && <Callout tone="negative" title="Limite não salvo">{error}</Callout>}
      {saved && <Callout tone="positive" title="Salvo">{saved}</Callout>}
      {!hasCap && data.ads_coverage.days > 0 && (
        <p className="mv-muted ab-guide">
          Nenhuma campanha tem limite em {monthLabel(activeMonth)}. As campanhas gastaram {formatMoney(t.spend, 'BRL', '—')} no período. Digite o limite de cada uma abaixo;
          {' '}antes de aumentar algum, veja quais campanhas retornam acima do ROAS objetivo.{' '}
          {onNavigate && <button type="button" className="link-button" onClick={() => onNavigate('ads-diagnosis')}>Ver o diagnóstico de campanhas</button>}
        </p>
      )}

      <section className="mv-card">
        <div className="ab-toolbar">
          <label className="ab-account">
            Limite total da conta (opcional)
            <input
              inputMode="decimal"
              value={values[ACCOUNT_KEY] ?? ''}
              placeholder="ex.: 6.000,00"
              onChange={(event) => setDraft((current) => ({ ...current, [ACCOUNT_KEY]: event.target.value }))}
            />
          </label>
          <div className="ab-toolbar__actions">
            {hasPrevious && <button type="button" className="secondary-button" onClick={fillFromPrevious}>Preencher vazios com o gasto do mês anterior</button>}
            <button type="button" className="primary-button" onClick={submit} disabled={!changed.length || save.isPending}>
              <Save size={14} /> {save.isPending ? 'Salvando…' : `Salvar limite${changed.length ? ` (${changed.length})` : ''}`}
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="mv-table ab-table">
            <thead>
              <tr>
                <th>Campanha</th>
                <th className="num">Limite do mês</th>
                <th className="num" title="Orçamento diário configurado no Mercado Ads × dias do mês. É o máximo que a plataforma pode gastar, não o que você planejou.">Teto no Mercado Ads</th>
                <th className="num">Gasto</th>
                {hasCap && <th className="num">% usado</th>}
                {hasCap && <th className="num">Projeção</th>}
                {hasCap && <th>Situação</th>}
                <th className="num">Receita atribuída</th>
                <th className="num">ACOS</th>
                <th className="num">Gasto mês anterior</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => {
                const s = status(row.status)
                return (
                  <tr key={row.campaign} className={draft[row.campaign] !== undefined ? 'is-edited' : ''}>
                    <td>{row.display_name ?? row.campaign}{row.display_name && <small>{row.campaign}</small>}</td>
                    <td className="num">
                      <input
                        className="ab-input"
                        inputMode="decimal"
                        aria-label={`Limite de ${row.campaign}`}
                        value={values[row.campaign] ?? ''}
                        placeholder="—"
                        onChange={(event) => setDraft((current) => ({ ...current, [row.campaign]: event.target.value }))}
                      />
                    </td>
                    <td className="num">{formatMoney(row.platform_budget, 'BRL', '—')}</td>
                    <td className="num">{formatMoney(row.spend, 'BRL', '—')}</td>
                    {hasCap && <td className="num">{formatPercent(row.pct_used, { decimals: 0, unavailable: '—' })}</td>}
                    {hasCap && <td className="num">{data.ads_coverage.complete ? '—' : formatMoney(row.projection, 'BRL', '—')}</td>}
                    {hasCap && <td><StatusPill tone={s.tone}>{s.label}</StatusPill></td>}
                    <td className="num">{formatMoney(row.attributed_revenue, 'BRL', '—')}</td>
                    <td className="num">{formatPercent(row.acos, { unavailable: '—' })}</td>
                    <td className="num">{formatMoney(row.previous_month_spend, 'BRL', '—')}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>Total</strong></td>
                <td className="num"><strong>{formatMoney(t.budget, 'BRL', '—')}</strong></td>
                <td className="num"><strong>{formatMoney(t.platform_budget, 'BRL', '—')}</strong></td>
                <td className="num"><strong>{formatMoney(t.spend, 'BRL', '—')}</strong></td>
                {hasCap && <td className="num"><strong>{formatPercent(t.pct_used, { decimals: 0, unavailable: '—' })}</strong></td>}
                {hasCap && <td className="num"><strong>{data.ads_coverage.complete ? '—' : formatMoney(t.projection, 'BRL', '—')}</strong></td>}
                {hasCap && <td><StatusPill tone={total.tone}>{total.label}</StatusPill></td>}
                <td className="num"><strong>{formatMoney(t.attributed_revenue, 'BRL', '—')}</strong></td>
                <td className="num"><strong>{formatPercent(t.acos, { unavailable: '—' })}</strong></td>
                <td className="num"><strong>{formatMoney(t.previous_month_spend, 'BRL', '—')}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mv-muted">
          {hasCap && <>Situação: {Object.entries(data.rules).map(([key, rule]) => `${status(key).label} = ${rule}`).join(' · ')}. </>}
          Para acompanhar o mês em andamento, exporte o Product Ads do dia 1º até ontem; o relatório novo do mesmo mês substitui o anterior.
        </p>
      </section>
    </div>
  )
}
