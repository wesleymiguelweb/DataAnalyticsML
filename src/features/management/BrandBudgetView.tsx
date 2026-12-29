import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, Save, Tags } from 'lucide-react'
import { Callout, SegmentedControl, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDate, formatMoney, formatPercent } from '../../lib/format'
import { parseMoneyInput } from './budgetStatus'
import { BrandAllocationPanel } from './BrandAllocationPanel'
import { BrandMappingPanel } from './BrandMappingPanel'
import { BrandPlanPanel } from './BrandPlanPanel'
import { GoalBudgetPanel } from './GoalBudgetPanel'
import { goalBudgetKey, goalBudgetUrl, type GoalBudget } from './goalBudgetModel'

type Suggestion = { listing_id: string; title: string | null; spend: string | null; revenue: string | null; attributed_revenue: string | null; own_roas: string | null }
type CapRule = { cap_amount: string | null; cap_mode?: 'fixed' | 'goal_pct'; cap_pct?: string | null; cap_reason?: string | null }
type BrandRow = {
  brand: string
  rule: CapRule & { floor_pct: string | null; floor_base: string | null; target_revenue: string | null; floor_amount: string | null; valid_from?: string | null; valid_to?: string | null; updated_at: string | null; author: string | null }
  revenue_month: string | null
  revenue_previous_month: string | null
  revenue_ads_days: string | null
  floor_base_value: string | null
  floor_base_estimated: boolean
  floor_amount: string | null
  spend: string | null
  projection: string | null
  attributed_revenue: string | null
  tacos: string | null
  to_floor: string | null
  room_to_cap: string | null
  status: string
  pace?: Pace
  listings_advertised: number
  suggestions: { receive: Suggestion[]; start_advertising: Suggestion[]; cut: Suggestion[] }
}
type Pace = {
  remaining_days: number
  current_daily: string | null
  daily_max_to_cap: string | null
  daily_min_to_floor: string | null
  campaigns_daily_budget: string | null
  campaigns: string[]
  max_possible: string | null
  floor_unreachable: boolean
  budget_allows_over_cap: boolean
  text: string | null
}
type Version = CapRule & { floor_pct: string | null; floor_base: string | null; target_revenue: string | null; floor_amount: string | null; valid_from: string | null; valid_to: string | null; author: string | null; created_at: string | null }
type BrandBudget = {
  month: string
  simulated?: boolean
  remaining_days?: number
  days_in_month: number
  ads_coverage: { days: number; from: string | null; to: string | null; complete: boolean }
  sales_coverage: { to: string | null; complete: boolean }
  previous_month: string
  rows: BrandRow[]
  totals: { revenue_month: string | null; spend: string | null; unmapped_revenue: string | null; unmapped_spend: string | null; conflicts: number }
  rules_help: Record<string, string>
  warnings: string[]
}
type Draft = { cap_mode: 'fixed' | 'goal_pct'; cap_pct: string; cap_amount: string; floor_pct: string; floor_base: string; target_revenue: string; floor_fixed: string }

const STATUS: Record<string, { label: string; tone: Tone }> = {
  dentro_da_regra: { label: 'Dentro da regra', tone: 'positive' },
  abaixo_do_piso: { label: 'Abaixo do piso', tone: 'warning' },
  vai_passar_do_teto: { label: 'Vai passar do limite', tone: 'warning' },
  passou_do_teto: { label: 'Passou do limite', tone: 'negative' },
  sem_regra: { label: 'Sem regra', tone: 'neutral' },
  sem_gasto_publicado: { label: 'Sem gasto publicado', tone: 'neutral' },
  sem_marca: { label: 'Informe a marca', tone: 'neutral' },
}
const BASES: Array<{ value: string; label: string }> = [
  { value: 'mes_anterior', label: 'do mês anterior' },
  { value: 'mes_atual', label: 'do mês atual' },
  { value: 'meta', label: 'da meta' },
]
const NO_BRAND = 'Sem marca'

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

function toInput(value: string | null): string {
  return value == null ? '' : value.replace('.', ',')
}

function fromRow(row: BrandRow): Draft {
  return {
    cap_mode: row.rule.cap_mode ?? 'fixed',
    cap_pct: toInput(row.rule.cap_pct ?? null),
    cap_amount: row.rule.cap_mode === 'goal_pct' ? '' : toInput(row.rule.cap_amount),
    floor_pct: toInput(row.rule.floor_pct),
    floor_base: row.rule.floor_base ?? 'mes_anterior',
    target_revenue: toInput(row.rule.target_revenue),
    floor_fixed: toInput(row.rule.floor_amount),
  }
}

function shortMonth(month: string | null | undefined): string {
  if (!month) return '—'
  const names = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return `${names[Number(month.slice(5, 7)) - 1]}/${month.slice(0, 4)}`
}

function validity(from: string | null | undefined, to: string | null | undefined, current: string): string {
  if (!from) return ''
  const start = from === current ? 'desde este mês' : `desde ${shortMonth(from)}`
  return `${start} · ${to ? `até ${shortMonth(to)}` : 'sem fim'}`
}

function dailyRange(pace: Pace): string {
  const min = pace.daily_min_to_floor ? formatMoney(pace.daily_min_to_floor) : null
  const max = pace.daily_max_to_cap ? formatMoney(pace.daily_max_to_cap) : null
  if (min && max) return `${min} a ${max}/dia`
  if (max) return `até ${max}/dia`
  return `pelo menos ${min}/dia`
}

function ruleText(v: Version): string {
  const parts: string[] = []
  if (v.cap_mode === 'goal_pct') parts.push(`limite de ${formatPercent(v.cap_pct ?? null, { decimals: 2 })} da meta do mês`)
  else if (v.cap_amount) parts.push(`limite ${formatMoney(v.cap_amount)}`)
  if (v.floor_pct) parts.push(`piso ${v.floor_pct.replace('.', ',')}% ${BASES.find((b) => b.value === v.floor_base)?.label ?? ''}${v.floor_base === 'meta' && v.target_revenue ? ` (${formatMoney(v.target_revenue)})` : ''}`)
  if (v.floor_amount) parts.push(`mínimo ${formatMoney(v.floor_amount)}`)
  return parts.length ? parts.join(' · ') : 'sem limite e sem piso'
}

/** Verba da marca: valor fixo em R$, que só avisa a diferença, ou % da meta, que acompanha a meta sozinha. */
function CapEditor({ brand, draft, amount, reason, edited, suggested, onChange }: {
  brand: string; draft: Draft; amount: string | null; reason: string | null; edited: boolean
  suggested: { suggested: string | null; suggested_goal_pct: string | null } | undefined; onChange: (patch: Partial<Draft>) => void
}) {
  const byGoal = draft.cap_mode === 'goal_pct'
  const hint = byGoal ? suggested?.suggested_goal_pct : suggested?.suggested
  return (
    <div className="bb-cap">
      <select value={draft.cap_mode} aria-label={`Tipo da verba de ${brand}`} onChange={(event) => onChange({ cap_mode: event.target.value as Draft['cap_mode'] })}>
        <option value="fixed">R$ fixo</option>
        <option value="goal_pct">% da meta</option>
      </select>
      {byGoal
        ? <input className="ab-input" inputMode="decimal" placeholder="Ex.: 2,5" aria-label={`Verba de ${brand} em % da meta`} value={draft.cap_pct} onChange={(event) => onChange({ cap_pct: event.target.value })} />
        : <input className="ab-input" inputMode="decimal" placeholder="sem limite" aria-label={`Limite de ${brand}`} value={draft.cap_amount} onChange={(event) => onChange({ cap_amount: event.target.value })} />}
      {byGoal && !edited && <small>{amount ? `= ${formatMoney(amount)}` : reason}</small>}
      {hint && (
        <small>
          sugerida {byGoal ? formatPercent(hint, { decimals: 2 }) : formatMoney(hint)}{' '}
          <button type="button" className="link-button" aria-label={`Usar a verba sugerida em ${brand}`} onClick={() => onChange(byGoal ? { cap_pct: toInput(hint) } : { cap_amount: toInput(hint) })}>usar</button>
        </small>
      )}
    </div>
  )
}

function SuggestionList({ title, help, items, field }: { title: string; help: string; items: Suggestion[]; field: 'roas' | 'revenue' | 'spend' }) {
  return (
    <div className="bb-suggest">
      <strong>{title}</strong>
      <p>{help}</p>
      {items.length === 0 ? <p className="mv-muted">Nenhum anúncio neste critério.</p> : (
        <ul>
          {items.map((item) => (
            <li key={item.listing_id}>
              <span className="mv-title" title={item.title ?? undefined}>{item.title ?? item.listing_id}</span>
              <small>
                {item.listing_id} · gasto {formatMoney(item.spend, 'BRL', '—')} · venda própria {formatMoney(item.revenue, 'BRL', '—')}
                {field === 'roas' && item.own_roas && <> · {formatMoney(item.own_roas)} de venda por R$ 1</>}
              </small>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * Verba por marca: em Regras, cada marca pode ter limite mensal (valor máximo aprovado em R$) e/ou piso (% do
 * faturamento da marca sobre o mês anterior, o mês atual ou uma meta). Em Plano do mês, a verba
 * vira distribuição pelas campanhas da marca, com versões salvas e diário de ações.
 * Gasto vem do relatório de Ads; marca vem da ligação anúncio → marca. Nada muda no Mercado Livre.
 */
export function BrandBudgetView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [section, setSection] = useState<'anuncios' | 'regras' | 'plano'>('anuncios')
  const [month, setMonth] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [newBrand, setNewBrand] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [showMapping, setShowMapping] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [simulation, setSimulation] = useState<BrandBudget | null>(null)
  const [noEnd, setNoEnd] = useState(true)
  const [validTo, setValidTo] = useState('')

  const query = useQuery({
    queryKey: ['brand-budget', month],
    queryFn: () => api<BrandBudget>(`/api/v1/management/brand-budget${month ? `?month=${month}` : ''}`),
  })
  const data = simulation ?? query.data
  const activeMonth = month ?? query.data?.month ?? ''

  const goalBudget = useQuery({
    queryKey: goalBudgetKey(activeMonth),
    enabled: Boolean(activeMonth) && section === 'regras',
    queryFn: () => api<GoalBudget>(goalBudgetUrl(activeMonth)),
  })
  const suggestedOf = (brand: string) => goalBudget.data?.brands?.find((b) => b.brand === brand)

  const history = useQuery({
    queryKey: ['brand-rule-history', activeMonth, open],
    enabled: Boolean(open && activeMonth),
    queryFn: () => api<{ versions: Version[] }>(
      `/api/v1/management/brand-budget/history?month=${activeMonth}&brand=${encodeURIComponent(open ?? '')}`,
    ),
  })

  const rows = useMemo(() => {
    if (!data) return []
    const known = new Set(data.rows.map((row) => row.brand.toLowerCase()))
    const extra = Object.keys(drafts).filter((brand) => !known.has(brand.toLowerCase()))
    return [...data.rows, ...extra.map((brand): BrandRow => ({
      brand, rule: { cap_amount: null, floor_pct: null, floor_base: null, target_revenue: null, floor_amount: null, updated_at: null, author: null },
      revenue_month: null, revenue_previous_month: null, revenue_ads_days: null, floor_base_value: null, floor_base_estimated: false,
      floor_amount: null, spend: null, projection: null, attributed_revenue: null, tacos: null, to_floor: null, room_to_cap: null,
      status: 'sem_regra', listings_advertised: 0, suggestions: { receive: [], start_advertising: [], cut: [] },
    }))]
  }, [data, drafts])

  const save = useMutation({
    mutationFn: (items: unknown[]) => api<BrandBudget & { saved: number }>('/api/v1/management/brand-budget', {
      method: 'PUT', body: JSON.stringify({ month: activeMonth, valid_to: noEnd || !validTo ? null : validTo, items }),
    }),
    onSuccess: async (result) => {
      setDrafts({})
      setSimulation(null)
      setSaved(`Regras salvas para ${result.saved} marca(s), valendo de ${monthLabel(activeMonth)} ${noEnd || !validTo ? 'em diante, sem fim' : `até ${monthLabel(validTo)}`}. As versões anteriores ficam no histórico.`)
      await queryClient.invalidateQueries({ queryKey: ['brand-budget'] }, { cancelRefetch: false })
      await queryClient.invalidateQueries({ queryKey: ['goal-budget'] }, { cancelRefetch: false })
      await queryClient.invalidateQueries({ queryKey: ['management-summary'] }, { cancelRefetch: false })
    },
    onError: (err: Error) => setError(err.message),
  })

  const draftOf = (row: BrandRow): Draft => drafts[row.brand] ?? fromRow(row)
  const edit = (row: BrandRow, patch: Partial<Draft>) => {
    setSaved('')
    setSimulation(null)
    setDrafts((current) => ({ ...current, [row.brand]: { ...draftOf(row), ...patch } }))
  }
  const simulate = useMutation({
    mutationFn: (items: unknown[]) => api<BrandBudget>('/api/v1/management/brand-budget/simulate', {
      method: 'POST', body: JSON.stringify({ month: activeMonth, items }),
    }),
    onSuccess: (result) => setSimulation(result),
    onError: (err: Error) => setError(err.message),
  })
  const buildItems = (): unknown[] | null => {
    setError('')
    setSaved('')
    const items = []
    for (const [brand, draft] of Object.entries(drafts)) {
      const byGoal = draft.cap_mode === 'goal_pct'
      const cap = byGoal ? null : parseMoneyInput(draft.cap_amount)
      const capPct = byGoal ? parseMoneyInput(draft.cap_pct) : null
      const floor = parseMoneyInput(draft.floor_pct)
      const target = parseMoneyInput(draft.target_revenue)
      const fixed = parseMoneyInput(draft.floor_fixed)
      if (capPct === 'invalid' || (byGoal && !capPct)) {
        setError(`${brand}: informe o percentual da meta, por exemplo 2,5.`)
        return null
      }
      if (cap === 'invalid' || floor === 'invalid' || target === 'invalid' || fixed === 'invalid') {
        setError(`Valor inválido em ${brand}. Use números como 3.000,00 (limite e piso em R$) e 3 ou 2,5 (piso em %).`)
        return null
      }
      if (floor && draft.floor_base === 'meta' && !target) {
        setError(`${brand}: piso sobre a meta precisa da meta de faturamento.`)
        return null
      }
      items.push({ brand, cap_mode: draft.cap_mode, cap_pct: capPct, cap_amount: cap, floor_pct: floor, floor_base: floor ? draft.floor_base : null, target_revenue: target, floor_amount: fixed })
    }
    return items
  }
  const submit = () => {
    const items = buildItems()
    if (items?.length) save.mutate(items)
  }
  const runSimulation = () => {
    const items = buildItems()
    if (items?.length) simulate.mutate(items)
  }
  const addBrand = () => {
    const name = newBrand.trim()
    if (!name || name.toLowerCase() === NO_BRAND.toLowerCase()) return
    setDrafts((current) => ({ ...current, [name]: { cap_mode: 'fixed', cap_pct: '', cap_amount: '', floor_pct: '', floor_base: 'mes_anterior', target_revenue: '', floor_fixed: '' } }))
    setNewBrand('')
  }

  const brands = rows.filter((row) => row.brand !== NO_BRAND).map((row) => row.brand)
  const unmapped = data?.rows.find((row) => row.brand === NO_BRAND)
  const changed = Object.keys(drafts).length
  // Enquanto as regras carregam, `activeMonth` ainda é '' — o título não pode virar "undefined de".
  const monthReady = /^\d{4}-(0[1-9]|1[0-2])$/.test(activeMonth)

  return (
    <div className="content ab">
      <header className="ab-head">
        <div>
          <h2>{section === 'plano' ? 'Plano de verba por campanha' : section === 'anuncios' ? 'Onde colocar a verba' : 'Verba por marca'}{monthReady ? ` — ${monthLabel(activeMonth)}` : ''}</h2>
          {section === 'anuncios' ? (
            <p>A verba de cada marca repartida entre os anúncios, por venda, recorrência, estoque, custo e dependência de publicidade.</p>
          ) : section === 'plano' ? (
            <p>
              A verba da marca no mês é distribuída nas campanhas próprias, com o porquê de cada valor, os cliques e as vendas esperados
              e o ROAS necessário. Dá para simular outro valor, salvar versões do plano e registrar as ações aplicadas no Mercado Ads.
              Nada é alterado na plataforma: plano salvo e diário são registros locais.
            </p>
          ) : (
            <p>
              Para cada marca, use a <b>verba do mês</b> (um valor fixo em R$ ou um percentual da meta, que recalcula quando a meta muda), o <b>piso</b> (% do faturamento da marca e/ou mínimo em R$ que tem de ser investido) ou os dois.
              Cada regra vale a partir de um mês, até outro ou <b>sem fim</b>: nos meses seguintes continua valendo até você mudar.
              Cada alteração vira uma versão nova, e <b>Simular</b> mostra o efeito antes de salvar.
              Gasto dos relatórios de Ads {data?.ads_coverage.to ? <>até {formatDate(data.ads_coverage.to)} ({data.ads_coverage.days} de {data.days_in_month} dias)</> : 'ainda não publicado neste mês'}.
            </p>
          )}
        </div>
        <label className="ab-month">
          Mês
          <input type="month" value={activeMonth} onChange={(event) => { setMonth(event.target.value || null); setDrafts({}); setOpen(null) }} />
        </label>
      </header>

      <div className="bb-section-switch">
        <SegmentedControl<'anuncios' | 'regras' | 'plano'>
          value={section}
          onChange={setSection}
          ariaLabel="Seção da verba por marca"
          options={[{ value: 'anuncios', label: 'Por anúncio' }, { value: 'plano', label: 'Por campanha' }, { value: 'regras', label: 'Verba e regras' }]}
        />
      </div>

      {section === 'anuncios' ? (
        <BrandAllocationPanel month={activeMonth} onEditRules={() => setSection('regras')} onNavigate={onNavigate} />
      ) : section === 'plano' ? (
        <BrandPlanPanel month={activeMonth} brands={brands} onEditRules={() => setSection('regras')} />
      ) : query.isLoading ? (
        <Skeleton lines={8} />
      ) : query.isError || !data ? (
        <Callout tone="negative" title="Não foi possível ler a verba por marca">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout>
      ) : (
        <>
      {monthReady && <GoalBudgetPanel month={activeMonth} editGoal />}
      {data.warnings.map((warning) => <Callout key={warning} tone="info" title="Leia antes">{warning}</Callout>)}
      {unmapped && (
        <div className="bb-mapping-cta">
          <Tags size={16} aria-hidden="true" />
          <span>
            {unmapped.revenue_month != null && <><b>{formatMoney(unmapped.revenue_month)}</b> de faturamento</>}
            {unmapped.revenue_month != null && unmapped.spend != null && ' e '}
            {unmapped.spend != null && <><b>{formatMoney(unmapped.spend)}</b> de gasto</>}
            {unmapped.revenue_month == null && unmapped.spend == null && 'Há anúncios'} estão sem marca.
            A marca vem, nesta ordem, do anúncio, do SKU, da campanha ou do nome da campanha ("Rofer [A]" → Rofer).
          </span>
          <button type="button" className="secondary-button" onClick={() => setShowMapping((value) => !value)}>
            {showMapping ? 'Fechar marcas pendentes' : 'Informar marcas pendentes'}
          </button>
        </div>
      )}
      {showMapping && <BrandMappingPanel month={activeMonth} />}
      {error && <Callout tone="negative" title="Regras não salvas">{error}</Callout>}
      {simulation && (
        <div className="bb-simulation" role="status">
          <span><b>Simulação:</b> a tabela mostra o resultado com os valores digitados. Nada foi salvo; as regras em vigor continuam as anteriores.</span>
          <button type="button" className="link-button" onClick={() => setSimulation(null)}>Voltar às regras salvas</button>
        </div>
      )}
      {saved && <Callout tone="positive" title="Salvo">{saved}</Callout>}

      <section className="mv-card">
        <div className="ab-toolbar">
          <form className="bb-add" onSubmit={(event) => { event.preventDefault(); addBrand() }}>
            <input value={newBrand} onChange={(event) => setNewBrand(event.target.value)} placeholder="Adicionar marca" aria-label="Adicionar marca" maxLength={120} />
            <button type="submit" className="secondary-button" disabled={!newBrand.trim()}>Adicionar</button>
          </form>
          <div className="ab-toolbar__actions">
            <fieldset className="bb-vigencia" aria-label="Vigência das regras">
              <span>Vale de <b>{shortMonth(activeMonth)}</b> até</span>
              <input type="month" value={validTo} min={activeMonth} disabled={noEnd} aria-label="Último mês da regra"
                onChange={(event) => setValidTo(event.target.value)} />
              <label><input type="checkbox" checked={noEnd} onChange={(event) => setNoEnd(event.target.checked)} /> Sem fim</label>
            </fieldset>
            <button type="button" className="secondary-button" onClick={runSimulation} disabled={!changed || simulate.isPending}
              title="Calcula com os valores digitados sem gravar nada">
              {simulate.isPending ? 'Simulando…' : 'Simular'}
            </button>
            <button type="button" className="primary-button" onClick={submit} disabled={!changed || save.isPending}>
              <Save size={14} /> {save.isPending ? 'Salvando…' : `Salvar regras${changed ? ` (${changed})` : ''}`}
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="mv-table ab-table bb-table">
            <thead>
              <tr>
                <th aria-label="Detalhe" />
                <th>Marca</th>
                <th className="num">Faturamento do mês</th>
                <th className="num">Verba do mês</th>
                <th>Piso (% do faturamento · mínimo R$)</th>
                <th className="num">Piso efetivo</th>
                <th className="num">Gasto</th>
                {!data.ads_coverage.complete && <th className="num">Projeção</th>}
                <th className="num">TACOS</th>
                <th>Situação</th>
                <th className="num">Falta · folga</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const draft = draftOf(row)
                const isUnmapped = row.brand === NO_BRAND
                const s = STATUS[row.status] ?? { label: row.status, tone: 'neutral' as Tone }
                const expanded = open === row.brand
                return (
                  <Fragment key={row.brand}>
                    <tr className={drafts[row.brand] ? 'is-edited' : ''}>
                      <td>
                        {!isUnmapped && (
                          <button type="button" className="bb-expand" onClick={() => setOpen(expanded ? null : row.brand)} aria-expanded={expanded} aria-label={`Onde pôr ou tirar verba de ${row.brand}`}>
                            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        )}
                      </td>
                      <td>
                        <strong>{row.brand}</strong>
                        <small>{row.listings_advertised} anúncios com Ads</small>
                        {row.rule.valid_from && <small className="bb-validity">regra {validity(row.rule.valid_from, row.rule.valid_to, activeMonth)}</small>}
                      </td>
                      <td className="num">{formatMoney(row.revenue_month, 'BRL', '—')}<small>mês anterior {formatMoney(row.revenue_previous_month, 'BRL', '—')}</small></td>
                      <td className="num">
                        {isUnmapped ? '—' : (
                          <CapEditor brand={row.brand} draft={draft} amount={row.rule.cap_amount} reason={row.rule.cap_reason ?? null} edited={Boolean(drafts[row.brand])}
                            suggested={suggestedOf(row.brand)} onChange={(patch) => edit(row, patch)} />
                        )}
                      </td>
                      <td>
                        {isUnmapped ? '—' : (
                          <div className="bb-floor">
                            <div className="bb-floor__line">
                            <input className="ab-input bb-pct" inputMode="decimal" placeholder="—" aria-label={`Piso de ${row.brand} em %`}
                              value={draft.floor_pct} onChange={(event) => edit(row, { floor_pct: event.target.value })} />
                            <span>%</span>
                            <select value={draft.floor_base} aria-label={`Base do piso de ${row.brand}`} onChange={(event) => edit(row, { floor_base: event.target.value })}>
                              {BASES.map((base) => <option key={base.value} value={base.value}>{base.label}</option>)}
                            </select>
                            </div>
                            {draft.floor_base === 'meta' && (
                              <input className="ab-input" inputMode="decimal" placeholder="meta R$" aria-label={`Meta de faturamento de ${row.brand}`}
                                value={draft.target_revenue} onChange={(event) => edit(row, { target_revenue: event.target.value })} />
                            )}
                            <div className="bb-floor__line">
                              <span className="bb-or">mín.</span>
                              <input className="ab-input bb-min" inputMode="decimal" placeholder="R$" aria-label={`Piso em reais de ${row.brand}`}
                                value={draft.floor_fixed} onChange={(event) => edit(row, { floor_fixed: event.target.value })} />
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="num" title={row.floor_base_value ? `Base: ${formatMoney(row.floor_base_value)}${row.floor_base_estimated ? ' (projeção do mês)' : ''}` : undefined}>
                        {formatMoney(row.floor_amount, 'BRL', '—')}{row.floor_base_estimated && <small>estimado</small>}
                      </td>
                      <td className="num">{formatMoney(row.spend, 'BRL', '—')}</td>
                      {!data.ads_coverage.complete && <td className="num">{formatMoney(row.projection, 'BRL', '—')}</td>}
                      <td className="num">{formatPercent(row.tacos, { unavailable: '—' })}</td>
                      <td><StatusPill tone={s.tone}>{s.label}</StatusPill></td>
                      <td className="num">
                        {row.to_floor && row.to_floor !== '0.00' ? <span className="mv-neg">faltam {formatMoney(row.to_floor)}</span> : null}
                        {row.room_to_cap ? <span className={row.room_to_cap.startsWith('-') ? 'mv-neg' : 'mv-pos'}>{row.room_to_cap.startsWith('-') ? 'acima ' : 'folga '}{formatMoney(row.room_to_cap.replace('-', ''))}</span> : null}
                        {!row.to_floor && !row.room_to_cap && '—'}
                        {row.pace && row.pace.remaining_days > 0 && (row.pace.daily_min_to_floor || row.pace.daily_max_to_cap) && (
                          <small>{dailyRange(row.pace)} nos {row.pace.remaining_days} dias</small>
                        )}
                        {row.pace?.floor_unreachable && <small className="mv-neg">orçamento não alcança o piso</small>}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bb-detail">
                        <td />
                        <td colSpan={data.ads_coverage.complete ? 9 : 10}>
                          <div className="bb-control">
                            <div>
                              <strong>Ritmo e previsão</strong>
                              {row.pace?.text
                                ? <p>{row.pace.text}</p>
                                : <p className="mv-muted">
                                    {data.ads_coverage.complete
                                      ? `Mês fechado: o gasto foi ${formatMoney(row.spend, 'BRL', '—')} (${formatMoney(row.pace?.current_daily, 'BRL', '—')} por dia).`
                                      : 'Sem gasto publicado no mês ou sem regra: importe o Product Ads do dia 1º até ontem.'}
                                  </p>}
                              {row.pace && row.pace.campaigns.length > 0 && (
                                <p className="mv-muted">Campanhas da marca: {row.pace.campaigns.join(', ')} · orçamento diário somado {formatMoney(row.pace.campaigns_daily_budget, 'BRL', '—')}.</p>
                              )}
                            </div>
                            <div>
                              <strong>Histórico da regra em {monthLabel(activeMonth)}</strong>
                              {history.isLoading ? <p className="mv-muted">Carregando…</p> : (history.data?.versions.length ?? 0) === 0
                                ? <p className="mv-muted">Nenhuma regra salva para esta marca no mês.</p>
                                : (
                                  <ul className="bb-history">
                                    {history.data?.versions.map((v, index) => (
                                      <li key={`${v.created_at}-${index}`} className={index === 0 ? 'is-current' : ''}>
                                        <span>{ruleText(v)}</span>
                                        <small>{index === 0 ? 'em vigor · ' : ''}{validity(v.valid_from, v.valid_to, activeMonth)} · salva em {v.created_at ? formatDate(v.created_at.slice(0, 10)) : ''} por {v.author ?? '—'}</small>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                            </div>
                          </div>
                          <div className="bb-suggest-grid">
                            <SuggestionList title="Pôr mais verba" help={data.rules_help.receive} items={row.suggestions.receive} field="roas" />
                            <SuggestionList title="Vendem sem Ads" help={data.rules_help.start_advertising} items={row.suggestions.start_advertising} field="revenue" />
                            <SuggestionList title="Tirar verba primeiro" help={data.rules_help.cut} items={row.suggestions.cut} field="roas" />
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
          Limite mensal: {data.rules_help.teto} Piso: {data.rules_help.piso} Base do mês anterior: {data.rules_help.mes_anterior}
          {' '}Base do mês atual: {data.rules_help.mes_atual} TACOS = gasto ÷ faturamento bruto da marca nos dias do relatório de Ads.
          {onNavigate && <> O limite de gasto por campanha fica em <button type="button" className="link-button" onClick={() => onNavigate('ads-budget')}>Limite por campanha</button>.</>}
        </p>
      </section>
        </>
      )}
    </div>
  )
}
