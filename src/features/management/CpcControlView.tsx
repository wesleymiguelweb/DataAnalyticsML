import { Fragment, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Save } from 'lucide-react'
import { gapText, type RoasGoal } from '../adjustments/roasGoalModel'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { parseMoneyInput } from './budgetStatus'
import { ProfitSettings } from '../settings/ProfitSettings'

type Metrics = {
  spend: string | null
  attributed_revenue: string | null
  clicks: string | null
  impressions: string | null
  orders: string | null
  cpc: string | null
  revenue_per_click: string | null
  ctr: string | null
  cvr: string | null
  acos: string | null
  roas: string | null
  cpc_max: string | null
  sales_per_impression?: string | null
}
type Flagged = Metrics & { listing_id: string; title: string | null; flag: string; text: string }
type Recommendation = { action: string; text: string; suggested_roas_target?: string; final_roas_target?: string; suggested_daily_budget?: string; label?: string; later?: boolean }
export type Campaign = Metrics & {
  campaign: string
  campaign_type?: string | null
  campaign_type_source?: 'informado' | 'sugerido' | null
  suggested_type?: string | null
  status: string | null
  daily_budget: string | null
  roas_target: string | null
  acos_max: string | null
  roas_gap_pct?: string | null
  roas_gap_status?: RoasGoal['status']
  acos_max_declared?: string | null
  acos_max_source: 'campanha' | 'conta' | 'sugerido' | 'sugerido_campanha' | null
  acos_max_suggested?: string | null
  break_even_acos?: string | null
  cost_coverage_pct?: string | null
  surplus_after_ads_est?: string | null
  display_name?: string | null
  brand?: string | null
  previous_names?: string[]
  budget_use_pct: string | null
  spend_per_day: string | null
  objective_yield_pct: string | null
  recommendation: Recommendation
  flagged_listings: Flagged[]
  flagged_count: number
  wasted_spend: string | null
  weekly: Array<{ week_from: string; cpc: string | null; spend: string | null; clicks: string | null; roas: string | null; days_covered?: number; partial?: boolean }>
}
type TypeRow = Metrics & { type: string; label: string; campaigns: number; active: number; spend_share_pct: string | null; revenue_share_pct: string | null }
export type Suggestion = {
  basis: 'margem' | 'eficiencia' | null
  status: string
  acos_max: string | null
  tacos_max: string | null
  acos_break_even: string | null
  tacos_break_even: string | null
  acos_real: string | null
  tacos_real: string | null
  attributed_share_pct?: string | null
  gross_revenue?: string | null
  reserve_pct: string | null
  reserve_source: 'margem_minima' | 'custos_fixos' | 'nenhuma'
  cost_coverage_ads_pct: string | null
  cost_coverage_sales_pct: string | null
  contribution_margin_pct: string | null
  missing: string[]
  explanation: string
  reference: { acos: string | null; above_count: number; above_spend: string | null; above_spend_share_pct: string | null; above_revenue_share_pct: string | null } | null
  unlock_skus: Array<{ sku: string; revenue: string | null }>
  unlock_skus_count: number
  unlock_revenue: string | null
}
export type CpcData = {
  month: string
  config_as_of?: string | null
  campaigns_outside_month?: { campaign: string; first_day: string }[]
  simulated_acos_max?: string | null
  incrementality_pct?: string | null
  incrementality_source?: string
  simulated_incrementality?: string | null
  by_type?: TypeRow[]
  roas_goal?: RoasGoal
  advice?: { source: string; data_as_of: string | null; available: boolean }
  ads_coverage_days: number
  suggestion?: Suggestion
  acos_max_source?: 'simulado' | 'informado' | 'sugerido' | null
  account: Metrics & { acos_max: string | null; acos_max_declared?: string | null; acos_max_suggested?: string | null; objective_yield_pct: string | null; wasted_spend: string | null; no_sale_spend_all: string | null }
  campaigns: Campaign[]
  levers: string
  rules: Record<string, string>
  warnings: string[]
}

const ACCOUNT_KEY = '__conta__'
/** A recomendação vem do Plano de ajustes; aqui só muda a cor do grupo. */
const ACTION: Record<string, { label: string; tone: Tone }> = {
  ajustar: { label: 'Ajustar', tone: 'warning' }, observar: { label: 'Observar', tone: 'info' }, manter: { label: 'Manter', tone: 'positive' }, aguardar: { label: 'Aguardar', tone: 'neutral' },
}
const FLAG: Record<string, string> = {
  cliques_sem_venda: 'Cliques sem venda',
  acos_acima: 'ACOS acima do máximo',
  cpc_alto: 'CPC alto',
}

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

const num = (value: string | null | undefined, places = 0) => formatDecimal(value ?? null, places) ?? '—'
const SOURCE_LABEL: Record<string, string> = {
  campanha: 'informado na campanha',
  conta: 'informado na conta',
  sugerido: 'sugerido pelo processamento',
  sugerido_campanha: 'sugerido pela margem da campanha',
}
const toInput = (value: string | null) => (value == null ? '' : value.replace('.', ','))
const week = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

function cpcTone(cpc: string | null, max: string | null): string {
  if (!cpc || !max) return ''
  return Number(cpc) > Number(max) ? 'mv-neg' : 'mv-pos'
}

/**
 * Controle de CPC e ROAS objetivo. O vendedor não define lance no Product Ads: o Mercado Livre
 * ajusta o CPC para buscar o ROAS objetivo da campanha. A tela mostra o CPC que cabe na margem
 * (CPC máximo = receita por clique × ACOS máximo) e o ajuste de ROAS objetivo ou orçamento que
 * leva cada campanha até lá. Nada é alterado no Mercado Livre.
 */
export function CpcControlView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [targets, setTargets] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [simulated, setSimulated] = useState<string | null>(null)
  const [incText, setIncText] = useState<string | null>(null)
  const [simulatedInc, setSimulatedInc] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)

  const query = useQuery({
    queryKey: ['cpc-control', month, simulated, simulatedInc],
    queryFn: () => {
      const params = new URLSearchParams()
      if (month) params.set('month', month)
      if (simulated) params.set('acos_max', simulated)
      if (simulatedInc) params.set('incrementalidade', simulatedInc)
      const qs = params.toString()
      return api<CpcData>(`/api/v1/management/cpc${qs ? `?${qs}` : ''}`)
    },
  })
  const data = query.data
  const activeMonth = month ?? data?.month ?? ''

  const save = useMutation({
    mutationFn: (items: Array<{ scope: string; scope_key: string; acos_max_pct: string | null }>) =>
      api<{ saved: number }>('/api/v1/management/ads-targets', { method: 'PUT', body: JSON.stringify({ items }) }),
    onSuccess: async () => {
      setTargets({})
      setSimulated(null)
      setSaved('ACOS máximo salvo. As versões anteriores ficam no histórico.')
      await queryClient.invalidateQueries({ queryKey: ['cpc-control'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setError(err.message),
  })
  const submit = () => {
    setError('')
    setSaved('')
    const items = []
    for (const [key, value] of Object.entries(targets)) {
      const parsed = parseMoneyInput(value)
      if (parsed === 'invalid') {
        setError('ACOS máximo inválido. Use, por exemplo, 10 ou 8,5 (em %).')
        return
      }
      items.push({ scope: key === ACCOUNT_KEY ? 'conta' : 'campanha', scope_key: key, acos_max_pct: parsed })
    }
    if (items.length) save.mutate(items)
  }

  const simulate = () => {
    setError('')
    const acosText = targets[ACCOUNT_KEY]
    const inc = incText !== null ? parseMoneyInput(incText) : null
    if (inc === 'invalid') {
      setError('Venda vinda de Ads inválida: use um número de 1 a 100 (em %).')
      return
    }
    if (acosText !== undefined) {
      const parsed = parseMoneyInput(acosText)
      if (parsed === 'invalid' || parsed === null) {
        setError('Digite o ACOS máximo da conta para simular (ex.: 10 ou 8,5).')
        return
      }
      setSimulated(parsed)
    }
    if (inc) setSimulatedInc(inc)
  }
  const saveInc = useMutation({
    mutationFn: (value: string | null) => api<{ saved: number }>('/api/v1/management/ads-assumptions', {
      method: 'PUT', body: JSON.stringify({ incrementality_pct: value }),
    }),
    onSuccess: async () => {
      setIncText(null)
      setSimulatedInc(null)
      setSaved('Venda vinda de Ads salva. A versão anterior fica no histórico.')
      await queryClient.invalidateQueries({ queryKey: ['cpc-control'] }, { cancelRefetch: false })
      await queryClient.invalidateQueries({ queryKey: ['ads-assumptions'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setError(err.message),
  })
  const submitAll = () => {
    if (incText !== null) {
      const inc = parseMoneyInput(incText)
      if (inc === 'invalid') {
        setError('Venda vinda de Ads inválida: use um número de 1 a 100 (em %).')
        return
      }
      saveInc.mutate(inc)
    }
    if (Object.keys(targets).length) submit()
  }

  if (query.isLoading) return <div className="content"><Skeleton lines={8} /></div>
  if (query.isError || !data) {
    return <div className="content"><Callout tone="negative" title="Não foi possível ler o controle de CPC">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout></div>
  }

  const a = data.account
  const goal = data.roas_goal
  const sug = data.suggestion
  const accountValue = targets[ACCOUNT_KEY] ?? toInput(a.acos_max_declared ?? null)
  const usingSuggested = data.acos_max_source === 'sugerido'
  const clearAccount = () => save.mutate([{ scope: 'conta', scope_key: ACCOUNT_KEY, acos_max_pct: null }])
  const incValue = incText ?? toInput(data.incrementality_pct ?? '100')
  const incBelow = Number(data.incrementality_pct ?? '100') < 100
  const changed = Object.keys(targets).length + (incText !== null ? 1 : 0)

  return (
    <div className="content ab cpc">
      <header className="ab-head">
        <div>
          <h2>CPC e ROAS objetivo — {monthLabel(activeMonth)}</h2>
          <p>{data.levers} Relatório de Ads cobre {data.ads_coverage_days} dia(s) do mês.</p>
        </div>
        <div className="cpc-head-controls">
          <label className="ab-account">
            ACOS máximo da conta (%)
            <input inputMode="decimal" placeholder={sug?.acos_max ? `sugerido ${toInput(sug.acos_max)}` : 'ex.: 10'} value={accountValue}
              aria-label="ACOS máximo da conta em %"
              onChange={(event) => { setSaved(''); setTargets((current) => ({ ...current, [ACCOUNT_KEY]: event.target.value })) }} />
          </label>
          <label className="ab-account" title="Parte da receita atribuída que é venda nova (não aconteceria sem o anúncio). Padrão 100%.">
            Venda vinda de Ads (%)
            <input inputMode="decimal" value={incValue} aria-label="Venda vinda de Ads em %"
              onChange={(event) => { setSaved(''); setIncText(event.target.value) }} />
          </label>
          <button type="button" className="secondary-button" onClick={simulate} disabled={!changed}
            title="Recalcula com os valores digitados sem gravar">
            Simular
          </button>
          <button type="button" className="primary-button" onClick={submitAll} disabled={!changed || save.isPending || saveInc.isPending}>
            <Save size={14} /> {save.isPending ? 'Salvando…' : `Salvar${changed ? ` (${changed})` : ''}`}
          </button>
          <label className="ab-month">
            Mês
            <input type="month" value={activeMonth} onChange={(event) => { setMonth(event.target.value || null); setOpen(null) }} />
          </label>
        </div>
      </header>

      {data.warnings.map((warning) => <Callout key={warning} tone="info" title="Leia antes">{warning}</Callout>)}
      {error && <Callout tone="negative" title="Não salvo">{error}</Callout>}
      {(data.simulated_acos_max || data.simulated_incrementality) && (
        <div className="bb-simulation" role="status">
          <span>
            <b>Simulação:</b> recomendações com
            {data.simulated_acos_max ? ` ACOS máximo de ${data.simulated_acos_max.replace('.', ',')}%` : ''}
            {data.simulated_acos_max && data.simulated_incrementality ? ' e' : ''}
            {data.simulated_incrementality ? ` ${data.simulated_incrementality.replace('.', ',')}% de venda vinda de Ads` : ''}. Nada foi salvo.
          </span>
          <button type="button" className="link-button" onClick={() => { setSimulated(null); setSimulatedInc(null) }}>Voltar aos valores salvos</button>
        </div>
      )}
      {incBelow && a.acos_max && a.acos_max_declared && (
        <Callout tone="info" title="Venda vinda de Ads abaixo de 100%">
          ACOS máximo de {a.acos_max_declared.replace('.', ',')}% sobre a venda nova = {a.acos_max.replace('.', ',')}% sobre a receita atribuída
          ({toInput(data.incrementality_pct ?? '100')}% da atribuída é venda nova). CPC máximo e recomendações usam {a.acos_max.replace('.', ',')}%.
        </Callout>
      )}
      {saved && <Callout tone="positive" title="Salvo">{saved}</Callout>}

      {sug && (
        <section className={`cpc-sug cpc-sug--${sug.basis ?? 'none'}`} aria-label="Sugestão de ACOS e TACOS">
          <header>
            <div>
              <h3>ACOS e TACOS sugeridos pelos dados</h3>
              <StatusPill tone={sug.basis === 'margem' ? 'positive' : sug.basis === 'eficiencia' ? 'warning' : 'neutral'}>
                {sug.basis === 'margem' ? (sug.status === 'complete_actual' ? 'Pela margem' : 'Pela margem (estimada)') : sug.basis === 'eficiencia' ? 'Referência de eficiência (sem custo do produto)' : 'Sem dados'}
              </StatusPill>
            </div>
            {a.acos_max_declared && !data.simulated_acos_max ? (
              <button type="button" className="secondary-button" onClick={clearAccount} disabled={save.isPending}
                title="Apaga o ACOS digitado: o app passa a usar o sugerido, que acompanha os dados de cada mês">
                Usar o sugerido ({toInput(sug.acos_max)}%)
              </button>
            ) : usingSuggested ? <small className="cpc-sug__active">Em uso nas recomendações abaixo. Digite um valor acima só se quiser fixar outro.</small> : null}
          </header>
          <dl>
            <div><dt>ACOS real</dt><dd>{formatPercent(sug.acos_real, { decimals: 2 })}</dd><small>investimento ÷ receita atribuída</small></div>
            <div><dt>ACOS máximo sugerido</dt><dd>{sug.acos_max ? formatPercent(sug.acos_max, { decimals: 2 }) : '—'}</dd>
              <small>{sug.acos_break_even ? `equilíbrio ${formatPercent(sug.acos_break_even, { decimals: 2 })} − margem a preservar ${formatPercent(sug.reserve_pct, { decimals: 1 })}` : sug.reference ? '80% da receita atribuída fica abaixo' : '—'}</small></div>
            <div><dt>TACOS real</dt><dd>{formatPercent(sug.tacos_real, { decimals: 2 })}</dd><small>investimento ÷ faturamento líquido dos mesmos dias</small></div>
            <div><dt>TACOS máximo sugerido</dt><dd>{sug.tacos_max ? formatPercent(sug.tacos_max, { decimals: 2 }) : '—'}</dd>
              <small>{sug.basis === 'margem' ? 'margem de toda a venda − margem a preservar' : 'ACOS de referência × participação de Ads'}</small></div>
            <div><dt>Custo do produto</dt><dd>{formatPercent(sug.cost_coverage_ads_pct, { decimals: 0 })}</dd><small>da receita atribuída tem custo cadastrado</small></div>
          </dl>
          <p>{sug.explanation}</p>
          {(sug.missing.length > 0 || sug.reserve_source === 'nenhuma') && (
            <p className="cpc-sug__missing">
              {sug.missing.length > 0 ? `Falta para calcular pela margem: ${sug.missing.join(', ')}. ` : ''}
              {sug.reserve_source === 'nenhuma' ? 'Sem margem mínima, o máximo é o ponto de lucro zero. ' : ''}
              <button type="button" className="link-button" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings}>
                {showSettings ? 'Fechar' : 'Informar imposto e margem'}
              </button>
            </p>
          )}
          {showSettings && <ProfitSettings title={false} onSaved={() => setShowSettings(false)} />}
          {sug.basis !== 'margem' && sug.unlock_skus_count > 0 && (
            <div className="cpc-sug__unlock">
              <span>
                <b>{sug.unlock_skus_count} SKUs</b> somam {formatMoney(sug.unlock_revenue)} vendidos sem custo cadastrado (80% do que falta).
                Os maiores: {sug.unlock_skus.slice(0, 6).map((item) => item.sku).join(', ')}{sug.unlock_skus_count > 6 ? '…' : ''}
              </span>
              {onNavigate && <button type="button" className="link-button" onClick={() => onNavigate('costs')}>Cadastrar custo do produto</button>}
            </div>
          )}
        </section>
      )}

      <section className="cpc-kpis" aria-label="Resumo da conta">
        <div><span>CPC médio</span><strong>{formatMoney(a.cpc)}</strong><small>{num(a.clicks)} cliques · {formatMoney(a.spend)}</small></div>
        <div><span>Receita por clique</span><strong>{formatMoney(a.revenue_per_click)}</strong><small>conversão {formatPercent(a.cvr, { decimals: 2 })}</small></div>
        <div>
          <span>CPC máximo</span>
          <strong className={cpcTone(a.cpc, a.cpc_max)}>{formatMoney(a.cpc_max)}</strong>
          <small>{a.acos_max ? `receita por clique × ${num(a.acos_max, 1)}%` : 'sem ACOS máximo'}</small>
        </div>
        <div>
          <span>ACOS real</span><strong>{formatPercent(a.acos, { decimals: 2 })}</strong>
          <small>máximo {a.acos_max ? formatPercent(a.acos_max, { decimals: 2 }) : '—'}{data.acos_max_source ? ` (${data.acos_max_source})` : ''}</small>
        </div>
        <div title="(ROAS real ÷ ROAS objetivo − 1) × 100. O objetivo da conta é ponderado pelo gasto.">
          <span>Desvio do ROAS objetivo</span>
          <strong className={goal?.status === 'abaixo' ? 'mv-neg' : goal?.status === 'acima' ? 'mv-pos' : ''}>{formatPercent(goal?.gap_pct ?? null, { decimals: 1, signed: true })}</strong>
          <small>{goal?.objective ? `real ${num(goal.real, 2)} · objetivo ${num(goal.objective, 2)}${Number(goal.missing_revenue) > 0 ? ` · faltaram ${formatMoney(goal.missing_revenue)}` : ''}` : 'sem objetivo no relatório'}</small>
        </div>
        <div>
          <span>Cliques sem venda</span>
          <strong className="mv-neg">{formatMoney(a.wasted_spend)}</strong>
          <small>com cliques suficientes · {formatMoney(a.no_sale_spend_all)} sem venda atribuída (todos)</small>
        </div>
      </section>

      <section className="mv-card">
        <div className="table-wrap">
          <table className="mv-table ab-table cpc-table">
            <thead>
              <tr>
                <th aria-label="Detalhe" />
                <th>Campanha</th>
                <th>Plano de ajustes</th>
                <th className="num">Orçamento/dia</th>
                <th className="num">ROAS objetivo</th>
                <th className="num">ROAS real</th>
                <th className="num">CPC · máximo</th>
                <th className="num">Cliques · conversão</th>
                <th className="num">ACOS</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((row) => {
                const expanded = open === row.campaign
                const override = targets[row.campaign] ?? (row.acos_max_source === 'campanha' ? toInput(row.acos_max_declared ?? row.acos_max) : '')
                return (
                  <Fragment key={row.campaign}>
                    <tr>
                      <td>
                        <button type="button" className="bb-expand" onClick={() => setOpen(expanded ? null : row.campaign)} aria-expanded={expanded}
                          aria-label={`Detalhe de ${row.campaign}`}>
                          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </button>
                      </td>
                      <td>
                        <strong>{row.display_name ?? row.campaign}</strong>
                        <small>
                          {row.display_name ? `${row.campaign} · ` : ''}{row.status ?? 'status não informado'}
                          {row.flagged_count ? ` · ${row.flagged_count} anúncio(s) para revisar` : ''}
                        </small>
                      </td>
                      <td className="cpc-action">
                        <StatusPill tone={ACTION[row.recommendation.action]?.tone ?? 'neutral'}>{ACTION[row.recommendation.action]?.label ?? 'Sem plano'}</StatusPill>
                        <small>{row.recommendation.label}{row.recommendation.later && ', no ciclo seguinte'}</small>
                      </td>
                      <td className="num">
                        {formatMoney(row.daily_budget)}
                        <small>{row.budget_use_pct ? `${num(row.budget_use_pct)}% usado (${formatMoney(row.spend_per_day)}/dia)` : '—'}</small>
                      </td>
                      <td className="num">
                        {num(row.roas_target, 2)}
                        {row.recommendation.suggested_roas_target && <small className="cpc-suggest">→ {num(row.recommendation.suggested_roas_target, 2)}</small>}
                      </td>
                      <td className="num">{num(row.roas, 2)}<small className={row.roas_gap_status === 'abaixo' ? 'mv-neg' : row.roas_gap_status === 'acima' ? 'mv-pos' : undefined}>{gapText(row.roas_gap_pct).replace(' do objetivo', '')}</small></td>
                      <td className="num">
                        <span className={cpcTone(row.cpc, row.cpc_max)}>{formatMoney(row.cpc)}</span>
                        <small>máx. {formatMoney(row.cpc_max)}</small>
                      </td>
                      <td className="num">{num(row.clicks)}<small>{formatPercent(row.cvr, { decimals: 2 })} · {num(row.orders)} vendas</small></td>
                      <td className="num">
                        {formatPercent(row.acos, { decimals: 2 })}
                        <small title={row.acos_max_source ? SOURCE_LABEL[row.acos_max_source] : undefined}>
                          máx. {row.acos_max ? formatPercent(row.acos_max, { decimals: 2 }) : '—'}{row.acos_max_source?.startsWith('sugerido') ? ' · sug.' : ''}
                        </small>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bb-detail">
                        <td />
                        <td colSpan={8}>
                          <p className="m-0 mb-3 text-sm text-ink">
                            <strong>{row.recommendation.label}.</strong> {row.recommendation.text}{' '}
                            {onNavigate && row.recommendation.action !== 'sem_plano' && <button type="button" className="link-button" onClick={() => onNavigate('ads-diagnosis')}>Ver passo a passo no Plano de ajustes</button>}
                          </p>
                          <div className="cpc-detail">
                            <div>
                              <strong>CPC por semana</strong>
                              <p>Relatório de campanhas por espaço. Semana incompleta fica marcada: gasto e cliques dela não comparam com as cheias.</p>
                              {row.weekly.length === 0 ? <p className="mv-muted">Sem semanas publicadas.</p> : (
                                <table className="cpc-weeks">
                                  <thead><tr><th>Semana</th><th className="num">CPC</th><th className="num">Cliques</th><th className="num">Gasto</th><th className="num">ROAS</th></tr></thead>
                                  <tbody>
                                    {row.weekly.slice(-8).map((w) => (
                                      <tr key={w.week_from} className={w.partial ? 'cpc-week--partial' : undefined}>
                                        <td>{week(w.week_from)}{w.partial && <small> {w.days_covered} de 7 dias</small>}</td>
                                        <td className="num">{formatMoney(w.cpc)}</td>
                                        <td className="num">{num(w.clicks)}</td>
                                        <td className="num">{formatMoney(w.spend)}</td>
                                        <td className="num">{num(w.roas, 2)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                              <label className="ab-account cpc-override">
                                ACOS máximo desta campanha (%)
                                <input inputMode="decimal"
                                  placeholder={row.acos_max ? `${row.acos_max_source?.startsWith('sugerido') ? 'sugerido' : 'conta'}: ${toInput(row.acos_max)}` : 'ex.: 12'}
                                  value={override}
                                  aria-label={`ACOS máximo de ${row.campaign}`}
                                  onChange={(event) => { setSaved(''); setTargets((current) => ({ ...current, [row.campaign]: event.target.value })) }} />
                                <small>
                                  Vazio = usa o da conta ou, sem ele, o sugerido{row.break_even_acos ? ` (margem dos anúncios desta campanha: equilíbrio ${toInput(row.break_even_acos)}%)` : ''}.
                                  Use para campanha de lançamento ou de giro, que aceita ACOS diferente.
                                </small>
                              </label>
                            </div>
                            <div>
                              <strong>Anúncios para revisar ({row.flagged_count})</strong>
                              <p>{data.rules.listing}</p>
                              {row.flagged_listings.length === 0 ? <p className="mv-muted">Nenhum anúncio fora da regra.</p> : (
                                <ul className="cpc-flags">
                                  {row.flagged_listings.map((item) => (
                                    <li key={item.listing_id}>
                                      <span className="mv-title" title={item.title ?? undefined}>{item.title ?? item.listing_id}</span>
                                      <small>
                                        <b>{FLAG[item.flag] ?? item.flag}</b> · {item.listing_id} · gasto {formatMoney(item.spend)} · CPC {formatMoney(item.cpc)}
                                      </small>
                                      <small>{item.text}</small>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="mv-muted">
          {data.rules.suggested_acos} {data.rules.cpc_max} {data.rules.suggested_roas} {data.rules.incrementality}
          {' '}Receita atribuída inclui vendas indiretas (outro produto comprado depois do clique).
          {onNavigate && <> Quanto cada campanha pode gastar no mês fica em <button type="button" className="link-button" onClick={() => onNavigate('ads-budget')}>Limite por campanha</button>.</>}
        </p>
      </section>
    </div>
  )
}
