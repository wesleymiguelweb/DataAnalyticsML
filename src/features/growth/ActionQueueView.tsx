import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Pagination } from '../../design-system/Pagination'
import { Callout, SegmentedControl, SourceNote, StatusPill } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate, formatMoney } from '../../lib/format'
import { today } from '../stock/stockModel'
import { ManualActions } from './ManualActions'
import { BOUND, SCREEN, VERDICT, type ActionItem, type ActionQueue, type QueueOk } from './queueModel'
import { RulesPanel } from './RulesPanel'

const CARD = 'rounded-lg border border-line bg-surface p-5'
const FIELD = 'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-info'
const plain = (v: string) => v.replace(/\.00$/, '').replace('.', ',')

/** Registro do que a pessoa fez ou decidiu não fazer. Mudança de campanha vai para o Plano de ajustes. */
function Decide({ item, mode, onClose }: { item: ActionItem; mode: 'feita' | 'dispensada'; onClose: () => void }) {
  const client = useQueryClient()
  const [day, setDay] = useState(today)
  const [note, setNote] = useState('')
  const [to, setTo] = useState(item.change ? plain(item.change.to) : '')
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api('/api/v1/growth/queue/decisions', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { onClose(); return client.invalidateQueries() },
  })
  const done = mode === 'feita'
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate({ key: item.key, state: mode, note, ...(done && { day, ...(item.change && { to: to.trim().replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') }) }) }) }
  return (
    <form onSubmit={submit} aria-label={done ? 'Registrar como feita' : 'Dispensar ação'} className="flex flex-wrap items-end gap-3 rounded-md bg-canvas p-4">
      {done && item.change && <label className="flex flex-col gap-1 text-sm text-muted">{item.change.label} ficou em<input className={cx(FIELD, 'w-32')} inputMode="decimal" required value={to} onChange={(e) => setTo(e.target.value)} /></label>}
      {done && <label className="flex flex-col gap-1 text-sm text-muted">Feito em<input className={FIELD} type="date" required max={today()} value={day} onChange={(e) => setDay(e.target.value)} /></label>}
      <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm text-muted">{done ? 'Anotação (opcional)' : 'Por que não fazer (opcional)'}<input className={FIELD} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <Button type="submit" variant="primary" disabled={save.isPending}>{done ? 'Registrar' : 'Dispensar por 28 dias'}</Button>
      <Button variant="ghost" onClick={onClose}>Cancelar</Button>
      <small className={cx('w-full text-xs', save.isError ? 'text-negative' : 'text-muted')} role={save.isError ? 'alert' : undefined}>
        {save.isError ? save.error.message : done ? 'Só anota: o app não muda nada no Mercado Livre.' : 'Se o problema continuar, a ação volta para a fila.'}
      </small>
    </form>
  )
}

function Action({ item, open, onToggle, onNavigate }: { item: ActionItem; open: boolean; onToggle: () => void; onNavigate: (view: string) => void }) {
  const [mode, setMode] = useState<'feita' | 'dispensada' | null>(null)
  const id = `acao-${item.key.replace(/\W+/g, '-')}`
  return (
    <li className="border-b border-line last:border-0">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_18px] items-center gap-x-5 gap-y-2 border-0 bg-transparent px-1 py-4 text-left text-ink hover:bg-canvas focus-visible:outline-2 focus-visible:outline-info md:grid-cols-[minmax(0,1fr)_220px_18px]">
        <span className="min-w-0">
          <strong className="block text-sm text-ink">{item.title}</strong>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted tabular-nums"><StatusPill tone="neutral">{item.kind_label}</StatusPill>{!item.title.endsWith(item.label) && item.label}{item.rules.map((r) => <StatusPill key={r} tone="warning">Sua regra: {r}</StatusPill>)}</span>
        </span>
        <span className="row-start-2 flex flex-col gap-1.5 md:row-start-auto">
          {item.value === null ? <span className="text-sm text-muted">sem valor estimado</span> : (
            <>
              <span className="text-sm text-muted">{BOUND[item.bound]} <strong className="text-lg text-ink tabular-nums">{formatMoney(item.value)}</strong></span>
              <span className="block h-1.5 rounded-full bg-canvas" aria-hidden><span className="block h-full rounded-full bg-info" style={{ width: `${item.bar_pct ?? 0}%` }} /></span>
            </>
          )}
        </span>
        <ChevronDown size={18} aria-hidden className={cx('text-muted', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-4 px-1 pb-5">
          <div className="grid gap-x-8 gap-y-4 text-sm leading-relaxed text-ink md:grid-cols-2">
            <div className="flex flex-col gap-1.5"><h4 className="m-0 text-sm font-bold">A prova</h4>{item.proof.map((p) => <p key={p} className="m-0">{p}</p>)}<p className="m-0 text-muted">{item.value_note}</p></div>
            <div className="flex flex-col gap-1.5"><h4 className="m-0 text-sm font-bold">Como fazer</h4><ol className="m-0 flex flex-col gap-1 pl-5">{item.how.map((h) => <li key={h}>{h}</li>)}</ol><p className="m-0 text-muted">Medição: {item.measured_by}</p></div>
          </div>
          {item.caution && <Callout tone="warning" title="Antes de fazer">{item.caution}</Callout>}
          {item.previous && <p className="m-0 text-sm text-muted">Já passou por aqui em {formatDate(item.previous.day)}. {item.previous.message}</p>}
          {mode ? <Decide item={item} mode={mode} onClose={() => setMode(null)} /> : (
            <div className="flex flex-wrap items-center gap-2">
              {item.can_register && <Button variant="primary" onClick={() => setMode('feita')}>Já fiz</Button>}
              <Button onClick={() => onNavigate(item.screen)}>Abrir {SCREEN[item.screen] ?? 'a tela'}</Button>
              <Button variant="ghost" onClick={() => setMode('dispensada')}>Não vou fazer</Button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function Results({ data }: { data: QueueOk }) {
  const client = useQueryClient()
  const undo = useMutation({ mutationFn: (id: string) => api(`/api/v1/growth/queue/decisions/${encodeURIComponent(id)}`, { method: 'DELETE' }), onSuccess: () => client.invalidateQueries() })
  if (data.done.length === 0 && data.dismissed.length === 0) return null
  return (
    <section className={cx(CARD, 'flex flex-col gap-3')} aria-labelledby="done-title">
      <div><h3 id="done-title" className="m-0 text-base font-bold text-ink">O que já foi feito</h3>
        {data.measured_gain !== null && <p className="m-0 text-sm text-muted">As ações medidas somam <strong className="text-ink tabular-nums">{formatMoney(data.measured_gain)}</strong> em 14 dias.</p>}</div>
      <ul className="m-0 list-none p-0">
        {data.done.map((d) => {
          const v = VERDICT[d.verdict] ?? VERDICT.sem_dados
          return (
            <li key={d.id} className="flex flex-col gap-1 border-b border-line py-3 last:border-0">
              <span className="flex flex-wrap items-center gap-2 text-sm text-ink"><StatusPill tone={v.tone}>{v.label}</StatusPill><strong>{d.title}</strong><span className="text-muted">{formatDate(d.day)}</span>
                {d.source === 'fila' && <Button size="sm" variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(d.id)}>Desfazer registro</Button>}</span>
              <span className="text-sm text-muted">{d.message}{d.expected !== null && d.gain !== null && ` A estimativa era ${formatMoney(d.expected)}.`}{d.note && ` Anotação: ${d.note}`}</span>
            </li>
          )
        })}
        {data.dismissed.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 border-b border-line py-3 text-sm text-ink last:border-0"><StatusPill tone="neutral">Dispensada</StatusPill>{d.title}<span className="text-muted">volta em {formatDate(d.back_on)} se continuar.{d.note && ` Motivo: ${d.note}`}</span>
            <Button size="sm" variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(d.id)}>Trazer de volta</Button></li>
        ))}
      </ul>
    </section>
  )
}

/** O que fazer agora, em uma fila só: toda ação medida pelo que custa esperar 14 dias. */
export function ActionQueueView({ onNavigate = () => {} }: { onNavigate?: (view: string) => void }) {
  const [kind, setKind] = useState('todas')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  /** `undefined` = a pessoa ainda não mexeu: a primeira da fila vem aberta. */
  const [open, setOpen] = useState<string | null | undefined>(undefined)
  const params = new URLSearchParams({ kind, page: String(page), page_size: String(pageSize) })
  const query = useQuery({ queryKey: ['action-queue', kind, page, pageSize], queryFn: () => api<ActionQueue>(`/api/v1/growth/queue?${params}`), placeholderData: keepPreviousData })
  return (
    <QueryBoundary query={query} lines={8}>
      {(data) => {
        if (data.status !== 'ok') return <Callout tone="warning" title="Falta a planilha de Vendas">{data.reason} <Button size="sm" variant="ghost" onClick={() => onNavigate('import')}>Importar planilha</Button></Callout>
        const current = open === undefined ? data.items[0]?.key ?? null : open
        return (
          <div className="flex flex-col gap-5">
            <h2 className="m-0 max-w-3xl text-2xl font-bold tracking-tight text-ink">{data.headline}</h2>
            <section className={cx(CARD, 'flex flex-col gap-4')} aria-labelledby="queue-title">
              <div className="max-w-3xl"><h3 id="queue-title" className="m-0 text-base font-bold text-ink">Fila de ações, da que mais custa esperar para a que menos custa</h3><p className="m-0 text-sm text-muted">{data.basis_note}</p></div>
              {data.kinds.length > 1 && <SegmentedControl ariaLabel="Tipo de ação" value={kind} onChange={(k) => { setKind(k); setPage(1); setOpen(undefined) }} options={[{ value: 'todas', label: `Todas (${data.total})` }, ...data.kinds.map((k) => ({ value: k.id, label: `${k.label} (${k.count})` }))]} />}
              {data.items.length === 0 ? <p className="m-0 text-sm text-muted">Nenhuma ação aqui. Importe relatórios mais novos para a fila se refazer.</p>
                : <ul inert={query.isPlaceholderData} aria-busy={query.isPlaceholderData} className={cx('m-0 list-none border-t border-line p-0 transition-opacity', query.isPlaceholderData && 'opacity-40')}>{data.items.map((i) => <Action key={i.key} item={i} open={i.key === current} onToggle={() => setOpen(i.key === current ? null : i.key)} onNavigate={onNavigate} />)}</ul>}
              {data.filtered_total > 10 && <Pagination page={data.page} pageSize={data.page_size} total={data.filtered_total} onPageChange={(p) => { setPage(p); setOpen(undefined) }} onPageSizeChange={(n) => { setPageSize(n); setPage(1) }} busy={query.isFetching} />}
              <SourceNote>Dados até {formatDate(data.data_as_of)}. Os valores são estimativas separadas e não se somam.{data.small > 0 && ` ${data.small === 1 ? 'Uma ação ficou' : `${data.small} ações ficaram`} de fora por valer menos de R$ 20 em 14 dias.`}</SourceNote>
            </section>
            {data.gaps.length > 0 && (
              <section className={cx(CARD, 'flex flex-col gap-2')} aria-labelledby="gaps-title">
                <h3 id="gaps-title" className="m-0 text-base font-bold text-ink">O que a fila ainda não enxerga</h3>
                <ul className="m-0 list-none p-0">{data.gaps.map((g) => <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm text-ink last:border-0">{g.text}<Button size="sm" onClick={() => onNavigate(g.screen)}>{SCREEN[g.screen] ?? 'Abrir'}</Button></li>)}</ul>
              </section>
            )}
            <Results data={data} />
            <RulesPanel data={data} onNavigate={onNavigate} />
            <ManualActions />
          </div>
        )
      }}
    </QueryBoundary>
  )
}
