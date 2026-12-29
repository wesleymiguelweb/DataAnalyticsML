import { useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { usePagedQuery } from '../../api/usePagedQuery'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatDecimal, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type Answer = 'sim' | 'nao' | 'conferir'
type Check = { id: string; label: string; answer: Answer; evidence: string | null; automatic: boolean }
type Item = {
  listing_id: string; title: string | null; group: string; verdict: string; checks: Check[]; no: number; open: number
  sales: string | null; visits: string | null; spend: string | null; acos_percent: string | null; in_ads: 'com_impressao' | 'sem_impressao' | 'fora'
}
type Group = {
  id: string; label: string; help: string; listings: number; without_ads: number
  spend: string | null; spend_pct: string | null; acos_percent: string | null; roas: string | null
}
type Extra = {
  status: 'ok' | 'unavailable'; reason?: string
  period: { from: string; to: string }; ads_period: { from: string; to: string } | null
  headline: string; findings: string[]; groups: Group[]; how_to_read: string[]
}

const GROUP_TONE: Record<string, Tone> = { candidato: 'positive', arrumar: 'negative', pouco_historico: 'warning', sem_base: 'neutral' }
const ANSWER: Record<Answer, { label: string; tone: Tone }> = {
  sim: { label: 'Sim', tone: 'positive' }, nao: { label: 'Não', tone: 'negative' }, conferir: { label: 'Conferir', tone: 'neutral' },
}

function Checklist({ item }: { item: Item }) {
  const client = useQueryClient()
  const [error, setError] = useState('')
  const save = useMutation({
    mutationFn: (body: { check: string; answer: Answer }) => api(`/api/v1/management/ads-readiness/${item.listing_id}`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => { setError(''); void client.invalidateQueries({ queryKey: ['ads-readiness'] }, { cancelRefetch: false }) },
    onError: (e) => setError(e instanceof Error ? e.message : 'Não foi possível salvar.'),
  })
  return (
    <details>
      <summary className="cursor-pointer text-sm whitespace-nowrap">{item.verdict}</summary>
      <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
        {item.checks.map((check) => (
          <li key={check.id} className="flex flex-wrap items-center gap-2 text-xs">
            {check.automatic
              ? <StatusPill tone={ANSWER[check.answer].tone}>{ANSWER[check.answer].label}</StatusPill>
              : (
                <select aria-label={`${check.label} de ${item.title ?? item.listing_id}`} value={check.answer} disabled={save.isPending}
                  className="rounded-sm border border-line-strong bg-surface px-1 py-0.5 text-xs text-ink"
                  onChange={(event) => save.mutate({ check: check.id, answer: event.target.value as Answer })}>
                  {(Object.keys(ANSWER) as Answer[]).map((a) => <option key={a} value={a}>{ANSWER[a].label}</option>)}
                </select>
              )}
            <span className="text-ink">{check.label}</span>
            {check.evidence && <span className="text-muted">{check.evidence}</span>}
          </li>
        ))}
      </ul>
      {error && <p className="m-0 mt-1 text-xs text-negative">{error}</p>}
    </details>
  )
}

/** Quais anúncios merecem Ads: checklist de 10 itens, metade medida nos relatórios. Regras em docs/contracts/ads_readiness.md. */
export function AdsReadinessView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [group, setGroup] = useState('')
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const params = new URLSearchParams({ ...(group && { group }), ...(search && { search }) }).toString()
  const paged = usePagedQuery<Item, Extra>({ key: ['ads-readiness', group, search], path: `/api/v1/management/ads-readiness${params ? `?${params}` : ''}` })
  const pick = (id: string) => { setGroup((current) => (current === id ? '' : id)); paged.setPage(1) }
  const submit = (event: FormEvent) => { event.preventDefault(); setSearch(typed.trim()); paged.setPage(1) }

  const columns = (groups: Group[]): DataColumn<Item>[] => [
    { id: 'title', header: 'Anúncio', cell: (i) => <><span className="text-ink">{i.title ?? 'Sem título'}</span><small className="block text-xs text-muted">{i.listing_id}</small></> },
    { id: 'group', header: 'Grupo', cell: (i) => <StatusPill tone={GROUP_TONE[i.group]}>{groups.find((g) => g.id === i.group)?.label ?? i.group}</StatusPill> },
    { id: 'checks', header: 'Checklist', cell: (i) => <Checklist item={i} /> },
    { id: 'visits', header: 'Visitas', align: 'right', cell: (i) => formatDecimal(i.visits, 0) ?? '—' },
    { id: 'sales', header: 'Vendas', align: 'right', cell: (i) => formatDecimal(i.sales, 0) ?? '—' },
    { id: 'spend', header: 'Gasto em Ads', align: 'right', cell: (i) => (i.spend === null ? (i.in_ads === 'sem_impressao' ? 'Sem impressão' : 'Fora de Ads') : formatMoney(i.spend, 'BRL')) },
    { id: 'acos', header: 'ACOS', align: 'right', cell: (i) => (i.spend !== null && i.acos_percent === null ? 'Sem venda' : formatPercent(i.acos_percent, { decimals: 1 })) },
  ]

  return (
    <QueryBoundary query={paged.query} lines={8}>
      {(data) => data.status === 'unavailable' ? (
        <EmptyState title="Falta o Desempenho das publicações" description={data.reason ?? ''}
          action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
      ) : (
        <div className="flex flex-col gap-5">
          <header>
            <h2 className="m-0 text-xl font-bold text-ink">{data.headline}</h2>
            <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted">
              {data.findings.map((text) => <li key={text}>{text}</li>)}
            </ul>
          </header>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {data.groups.map((g) => (
              <button key={g.id} type="button" aria-pressed={group === g.id} onClick={() => pick(g.id)}
                className={`surface-card flex flex-col gap-1 p-4 text-left ${group === g.id ? 'ring-2 ring-info' : ''}`}>
                <span><StatusPill tone={GROUP_TONE[g.id]}>{g.label}</StatusPill></span>
                <strong className="text-2xl font-bold text-ink tabular-nums">{formatInteger(g.listings)}</strong>
                <span className="text-sm text-ink">{formatMoney(g.spend, 'BRL')} em Ads{g.spend_pct && ` (${formatPercent(g.spend_pct, { decimals: 1 })})`}</span>
                <span className="text-xs text-muted">ACOS {formatPercent(g.acos_percent, { decimals: 1 })} · ROAS {formatMultiple(g.roas)} · {formatInteger(g.without_ads)} sem impressão em Ads</span>
                <span className="text-xs leading-normal text-muted">{g.help}</span>
              </button>
            ))}
          </div>
          <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
            <input type="search" aria-label="Buscar anúncio por título ou código" placeholder="Buscar por título ou código" value={typed} onChange={(e) => setTyped(e.target.value)}
              className="h-9 w-72 max-w-full rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink" />
            <button type="submit" className="secondary-button">Buscar</button>
            {(group || search) && <button type="button" className="secondary-button" onClick={() => { setGroup(''); setSearch(''); setTyped(''); paged.setPage(1) }}>Limpar filtros</button>}
          </form>
          <DataTable rows={data.items} columns={columns(data.groups)} getRowId={(i) => i.listing_id} caption="Anúncios ativos e checklist para Ads"
            empty={{ title: 'Nenhum anúncio neste filtro', description: 'Limpe os filtros para ver todos.' }}
            server={{ page: paged.page, pageSize: paged.pageSize, total: data.filtered_total, onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize, busy: paged.busy }} />
          <Callout tone="info" title="Como ler">{data.how_to_read.join(' ')}</Callout>
          <SourceNote>
            Desempenho das publicações de {formatDate(data.period.from)} a {formatDate(data.period.to)}
            {data.ads_period ? `; Ads por anúncio de ${formatDate(data.ads_period.from)} a ${formatDate(data.ads_period.to)}` : '; sem relatório de anúncios patrocinados no período'}.
          </SourceNote>
        </div>
      )}
    </QueryBoundary>
  )
}
