import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { MessageCircleQuestion, Play, RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime, formatInteger } from '../../lib/format'
import { Button } from '../../design-system/Button'
import { Callout, Skeleton, StatusPill } from '../../design-system/primitives'
import { EventRail } from '../../design-system/EventRail'
import {
  PLAYBOOK_PRESETS,
  ROLE_LABELS,
  agentAnswerSchema,
  copilotRoleSchema,
  memoryResponseSchema,
  playbookObjective,
  playbooksResponseSchema,
  type AgentAnswer,
  type CopilotRole,
} from './copilot'

/**
 * Copiloto analítico: playbooks do produto (`GET /intelligence/skills`) + pergunta livre ao agente
 * determinístico (`POST /intelligence/ask`). Só leitura: nenhum número é calculado aqui — a resposta
 * traz evidências de ferramentas, a trilha do ciclo e os avisos, e a execução fica registrada no servidor
 * (run + memória append-only).
 *
 * Links de outras telas chegam com `?role=…&question=…` (ex.: área Análises → playbook).
 */

const ANSWER_STATUS = {
  ok: { label: 'Completa', tone: 'positive' as const },
  partial: { label: 'Parcial', tone: 'warning' as const },
  unavailable: { label: 'Sem dados', tone: 'neutral' as const },
}

const EVIDENCE_STATUS = {
  ok: { label: 'Ok', tone: 'positive' as const },
  partial: { label: 'Parcial', tone: 'warning' as const },
  unavailable: { label: 'Indisponível', tone: 'neutral' as const },
}

type AskInput = { question: string; role: CopilotRole }

export function CopilotPanel() {
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const initialRole = copilotRoleSchema.safeParse(searchParams.get('role'))
  const [question, setQuestion] = useState(searchParams.get('question') ?? '')
  const [role, setRole] = useState<CopilotRole>(initialRole.success ? initialRole.data : 'analista')
  const [lastAsk, setLastAsk] = useState<AskInput | null>(null)

  const playbooks = useQuery({
    queryKey: ['intelligence-skills'],
    queryFn: async () => playbooksResponseSchema.parse(await api<unknown>('/api/v1/intelligence/skills')),
  })

  // Memória append-only do servidor: o trilho de perguntas recentes (padrão Pulse)
  // mostra só o que já foi perguntado, com data — nunca uma fila inventada.
  const recent = useQuery({
    queryKey: ['copilot-memory', 'ws_principal', 'loja_oficial'],
    queryFn: async () =>
      memoryResponseSchema.parse(
        await api<unknown>('/api/v1/intelligence/memory?workspace_id=ws_principal&profile_id=loja_oficial&limit=8'),
      ),
  })

  const ask = useMutation({
    mutationFn: async (input: AskInput) => {
      setLastAsk(input)
      return agentAnswerSchema.parse(
        await api<unknown>('/api/v1/intelligence/ask', {
          method: 'POST',
          body: JSON.stringify({
            question: input.question,
            role: input.role,
            workspace_id: 'ws_principal',
            profile_id: 'loja_oficial',
          }),
        }),
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['copilot-memory'] }, { cancelRefetch: false })
    },
  })

  const runAsk = (input: AskInput) => ask.mutate(input)
  const canAsk = question.trim().length >= 3 && !ask.isPending

  return (
    <section aria-label="Copiloto analítico" className="flex flex-col gap-4">
      <div>
        <h3 className="m-0 flex items-center gap-2 text-base font-bold text-ink">
          <MessageCircleQuestion size={18} aria-hidden="true" className="text-brand-strong" />
          Perguntar ao copiloto
        </h3>
        <p className="m-0 mt-1 max-w-3xl text-sm text-muted">
          Resposta montada por ferramentas determinísticas sobre os dados já importados, com as evidências ao lado.
          Somente leitura: nada é alterado no Mercado Livre, e ausência de dado aparece como indisponível — nunca como zero.
        </p>
      </div>

      {playbooks.isLoading && <Skeleton lines={3} />}
      {playbooks.isError && (
        <Callout tone="negative" title="Não foi possível carregar os playbooks">
          {playbooks.error instanceof Error ? playbooks.error.message : 'Falha inesperada.'}{' '}
          <button type="button" className="link-button" onClick={() => void playbooks.refetch()}>Tentar de novo</button>
        </Callout>
      )}
      {playbooks.data && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {playbooks.data.skills.map((playbook) => {
            const preset = PLAYBOOK_PRESETS[playbook.skill_id]
            const playbookRole = copilotRoleSchema.safeParse(playbook.roles[0])
            const effectiveRole: CopilotRole = preset?.role ?? (playbookRole.success ? playbookRole.data : 'analista')
            const effectiveQuestion = preset?.question ?? playbook.name
            return (
              <article key={playbook.skill_id} className="rounded-lg border border-line bg-surface p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold tracking-wide text-faint uppercase">
                      {preset?.typeLabel ?? 'Playbook'}
                    </span>
                    <h4 className="m-0 mt-0.5 text-base font-bold text-ink">{playbook.name}</h4>
                  </div>
                  <StatusPill tone="neutral">{ROLE_LABELS[effectiveRole]}</StatusPill>
                </div>
                <p className="m-0 mt-2 text-sm leading-relaxed text-text">{playbookObjective(playbook.instructions)}</p>
                <p className="m-0 mt-2 text-xs text-faint">
                  Ferramentas: {playbook.tools.join(', ')}
                </p>
                <div className="mt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={ask.isPending}
                    onClick={() => {
                      setRole(effectiveRole)
                      setQuestion(effectiveQuestion)
                      runAsk({ role: effectiveRole, question: effectiveQuestion })
                    }}
                  >
                    <Play size={13} aria-hidden="true" /> Perguntar com este playbook
                  </Button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <form
        className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-sm"
        onSubmit={(event) => {
          event.preventDefault()
          if (canAsk) runAsk({ role, question: question.trim() })
        }}
      >
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_240px]">
          <label className="grid gap-1 text-xs font-semibold text-muted" htmlFor="copilot-question">
            Pergunta
            <textarea
              id="copilot-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              rows={2}
              placeholder="Ex.: Quais anúncios de Ads estão em prejuízo?"
              className="rounded-md border border-line-strong bg-surface px-2.5 py-2 text-sm text-ink"
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted" htmlFor="copilot-role">
            Papel do copiloto
            <select
              id="copilot-role"
              value={role}
              onChange={(event) => {
                const parsed = copilotRoleSchema.safeParse(event.target.value)
                if (parsed.success) setRole(parsed.data)
              }}
              className="h-9 rounded-md border border-line-strong bg-surface px-2.5 text-sm text-ink"
            >
              {(Object.keys(ROLE_LABELS) as CopilotRole[]).map((id) => (
                <option key={id} value={id}>{ROLE_LABELS[id]}</option>
              ))}
            </select>
          </label>
        </div>
        <div>
          <Button type="submit" disabled={!canAsk}>
            {ask.isPending ? <RefreshCw size={14} aria-hidden="true" className="animate-spin" /> : <Play size={14} aria-hidden="true" />}
            {ask.isPending ? 'Apurando…' : 'Perguntar'}
          </Button>
        </div>
      </form>

      {ask.isError && (
        <Callout tone="negative" alert title="Não foi possível responder">
          {ask.error instanceof Error ? ask.error.message : 'Falha inesperada.'}{' '}
          {lastAsk && (
            <button type="button" className="link-button" onClick={() => runAsk(lastAsk)}>Tentar de novo</button>
          )}
        </Callout>
      )}

      {ask.data && <AnswerView answer={ask.data} />}

      {recent.data && (
        <EventRail
          title="Perguntas recentes"
          emptyText="Nenhuma pergunta registrada ainda. A próxima pergunta ao copiloto aparece aqui, com a data em que foi feita."
          items={recent.data.entries.map((entry) => ({
            id: entry.run_id,
            label: (ROLE_LABELS as Record<string, string>)[entry.role] ?? 'Copiloto',
            title: entry.question,
            meta: ANSWER_STATUS[entry.status].label,
            tone: entry.status === 'ok' ? 'mint' : entry.status === 'partial' ? 'accent' : 'neutral',
            timeLabel: formatDateTime(entry.created_at),
            timeIso: entry.created_at,
          }))}
        />
      )}
    </section>
  )
}

function AnswerView({ answer }: { answer: AgentAnswer }) {
  const status = ANSWER_STATUS[answer.status]
  const trace = answer.trace ?? []
  return (
    <section aria-label="Resposta do copiloto" className="rounded-lg border border-line bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-base font-bold text-ink">Resposta</h4>
        <StatusPill tone={status.tone}>{status.label}</StatusPill>
      </div>
      <p className="m-0 mt-1 text-sm text-muted">“{answer.question}”</p>
      <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-text">{answer.answer}</p>

      {answer.warnings && answer.warnings.length > 0 && (
        <ul className="m-0 mt-3 flex list-disc flex-col gap-1 rounded-md bg-warning-soft py-2 pr-3 pl-7 text-xs text-warning">
          {answer.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      )}

      {answer.evidence.length > 0 && (
        <div className="mt-4">
          <h5 className="m-0 mb-2 text-xs font-bold tracking-wide text-faint uppercase">Evidências ({formatInteger(answer.evidence.length)})</h5>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {answer.evidence.map((item) => (
              <li key={item.evidence_id} className="rounded-md bg-surface-subtle px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-ink">{item.tool}</strong>
                  <StatusPill tone={EVIDENCE_STATUS[item.status].tone}>{EVIDENCE_STATUS[item.status].label}</StatusPill>
                </div>
                <p className="m-0 mt-1 text-sm text-text">{item.summary}</p>
                <p className="m-0 mt-0.5 text-xs text-faint">Fonte: {item.source}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {trace.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-info">
            Como foi apurado ({formatInteger(trace.length)} passo{trace.length === 1 ? '' : 's'})
          </summary>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm text-text">
            {trace.map((step) => (
              <li key={step.index}>
                {step.rationale}
                {step.tool ? <> — ferramenta <strong>{step.tool}</strong></> : null}
                {step.observation_summary ? <> · {step.observation_summary}</> : null}
              </li>
            ))}
          </ol>
        </details>
      )}

      <p className="mt-4 border-t border-line-subtle pt-3 text-xs text-faint">
        Execução {answer.run_id.slice(0, 8)} registrada no servidor
        {answer.coverage ? <> · cobertura {answer.coverage}</> : null}
        {answer.data_as_of ? <> · dados até {formatDateTime(answer.data_as_of)}</> : null}
        <> · calculado em {formatDateTime(answer.calculated_at)}</>
        {answer.memory_ref ? <> · memória append-only {answer.memory_ref}</> : null}
      </p>
    </section>
  )
}
