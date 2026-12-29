import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, CalendarDays, NotebookPen } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Callout, EmptyState, SectionHeading, Skeleton } from '../../design-system/primitives'
import {
  weeklyNotesSchema,
  type WeeklyNotesResponse,
} from '../../../frontend/contracts/analytics.schema'
import './WeeklyJournal.css'

type Props = {
  campaignNames: string[]
}

function shiftWeek(weekStart: string, weeks: number): string | null {
  const date = new Date(`${weekStart}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  date.setUTCDate(date.getUTCDate() + weeks * 7)
  return date.toISOString().slice(0, 10)
}

function currentWeekStart(): string {
  const now = new Date()
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

function shortDate(value: string): string {
  if (value.length !== 10) return value
  return `${value.slice(8, 10)}/${value.slice(5, 7)}`
}

function weekRange(data: WeeklyNotesResponse): string {
  return `${shortDate(data.week_start)} a ${shortDate(data.week_end)}/${data.week_end.slice(0, 4)}`
}

export function WeeklyJournal({ campaignNames }: Props) {
  const queryClient = useQueryClient()
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [campaign, setCampaign] = useState('')
  const [note, setNote] = useState('')

  const query = useQuery({
    queryKey: ['weekly-notes', 'ws_principal', 'loja_oficial', weekStart ?? 'current'],
    queryFn: () =>
      api<unknown>(
        `/api/v1/analytics/weekly-notes${weekStart ? `?week_start=${weekStart}` : ''}`,
      ).then((payload) => weeklyNotesSchema.parse(payload)),
  })
  const data = query.data

  const mutation = useMutation({
    mutationFn: (input: { note: string; campaign: string | null; weekStart: string }) =>
      api<{ id: number }>('/api/v1/analytics/weekly-notes', {
        method: 'POST',
        body: JSON.stringify({
          note: input.note,
          campaign: input.campaign,
          week_start: input.weekStart,
        }),
      }),
    onSuccess: () => {
      setNote('')
      queryClient.invalidateQueries({ queryKey: ['weekly-notes'] }, { cancelRefetch: false })
    },
  })

  const previousWeek = data ? shiftWeek(data.week_start, -1) : null
  const nextWeek = data ? shiftWeek(data.week_start, 1) : null
  const currentWeek = currentWeekStart()
  const canGoNext = nextWeek !== null && nextWeek <= currentWeek
  const isLatest = data ? data.week_start === currentWeek : true
  const trimmedNote = note.trim()

  const submit = () => {
    if (!data || trimmedNote.length === 0 || mutation.isPending) return
    mutation.mutate({
      note: trimmedNote,
      campaign: campaign.trim() || null,
      weekStart: data.week_start,
    })
  }

  return (
    <section className="weekly-journal" aria-label="Diário semanal de ajustes">
      <SectionHeading
        eyebrow="Diário da semana"
        title="O que foi ajustado e por quê"
        description="Registre as mudanças feitas em campanhas, preços ou custos. O diário é append-only: cada nota fica com autor e data, sem sobrescrever o histórico."
        actions={
          <div className="weekly-journal__nav">
            <button
              type="button"
              className="secondary-button"
              onClick={() => previousWeek && setWeekStart(previousWeek)}
              disabled={!previousWeek || query.isFetching}
            >
              <ArrowLeft size={14} /> Semana anterior
            </button>
            {!isLatest && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => setWeekStart(null)}
                disabled={query.isFetching}
              >
                Semana atual
              </button>
            )}
            <button
              type="button"
              className="secondary-button"
              onClick={() => canGoNext && nextWeek && setWeekStart(nextWeek)}
              disabled={!canGoNext || query.isFetching}
            >
              Semana seguinte <ArrowRight size={14} />
            </button>
          </div>
        }
      />

      {query.isLoading && !data && <Skeleton lines={3} />}

      {query.isError && (
        <Callout tone="negative" title="Não foi possível carregar o diário">
          {query.error instanceof Error ? query.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      {data && (
        <>
          <div className="weekly-journal__week">
            <CalendarDays size={15} aria-hidden="true" />
            <strong>{weekRange(data)}</strong>
            <span>
              {data.count} nota(s) registrada(s) nesta semana
              {isLatest ? ' · semana em andamento' : ' · semana passada'}
            </span>
          </div>

          <form
            className="weekly-journal__form"
            onSubmit={(event) => {
              event.preventDefault()
              submit()
            }}
          >
            <label className="weekly-journal__field">
              <span>Campanha ou anúncio (opcional)</span>
              <input
                value={campaign}
                list="weekly-journal-campaigns"
                maxLength={120}
                placeholder="Ex.: Campanha Performance — SKU-1"
                onChange={(event) => setCampaign(event.target.value)}
              />
              <datalist id="weekly-journal-campaigns">
                {campaignNames.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label className="weekly-journal__field weekly-journal__field--note">
              <span>Ajuste feito e motivo</span>
              <textarea
                value={note}
                maxLength={2000}
                rows={3}
                placeholder="Ex.: Reduzi o ROAS objetivo de 12% para 10% porque o ACOS caiu e a verba deixou de ser o limite."
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <div className="weekly-journal__actions">
              <span className="weekly-journal__hint">
                {trimmedNote.length}/2000 · a nota entra na semana exibida
              </span>
              <button
                type="submit"
                className="primary-button"
                disabled={trimmedNote.length === 0 || mutation.isPending}
              >
                <NotebookPen size={15} />
                {mutation.isPending ? 'Registrando…' : 'Registrar ajuste'}
              </button>
            </div>
            {mutation.isError && (
              <p className="weekly-journal__error" role="alert">
                {mutation.error instanceof Error ? mutation.error.message : 'Falha ao registrar.'}
              </p>
            )}
          </form>

          {data.notes.length === 0 ? (
            <EmptyState
              title="Nenhum ajuste registrado nesta semana"
              description="Quando houver uma mudança de campanha, preço ou custo, registre aqui o que mudou e o motivo. O histórico fica disponível para as próximas semanas."
              icon={<CalendarDays size={22} />}
            />
          ) : (
            <ol className="weekly-journal__list">
              {data.notes.map((item) => (
                <li key={item.id} className="weekly-journal__entry">
                  <div className="weekly-journal__entry-head">
                    <span className="weekly-journal__campaign">
                      {item.campaign ?? 'Conta'}
                    </span>
                    <span className="weekly-journal__meta">
                      {item.author} · {formatDateTime(item.created_at)}
                    </span>
                  </div>
                  <p>{item.note}</p>
                </li>
              ))}
            </ol>
          )}

          <p className="weekly-journal__scope">{data.scope_note}</p>
        </>
      )}
    </section>
  )
}
