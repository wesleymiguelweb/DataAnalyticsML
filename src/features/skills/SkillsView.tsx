import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { api } from '../../lib/api'
import { Button } from '../../design-system/Button'
import { cx } from '../../design-system/cx'
import { Skeleton, StatusPill } from '../../design-system/primitives'
import { SKILLS, summarize, type ResultStatus, type Skill } from './skills'
import { CopilotPanel } from './CopilotPanel'

/**
 * Estratégias: duas coisas distintas (docs/SKILLS.md).
 * 1. Copiloto analítico — playbooks do produto servidos pelo backend (`/intelligence/*`), com pergunta livre.
 * 2. Rotinas rápidas — leituras fixas calculadas de endpoints de analytics sobre a base importada
 *    (catálogo em `./skills.ts`); as que dependem de fonte fora das planilhas ficam no roadmap
 *    (docs/PRODUCT_VALUE_PLAN.md), fora da tela.
 */
export function SkillsView() {
  const visible = SKILLS.filter((skill) => skill.available)

  return (
    <div className="content flex flex-col gap-6 font-sans">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="m-0 text-xl font-bold text-ink">Estratégias</h2>
          <p className="m-0 mt-1 text-sm text-muted">
            Pergunte ao copiloto sobre a base importada ou abra uma rotina rápida já calculada.
          </p>
        </div>
      </header>

      <CopilotPanel />

      <section aria-label="Rotinas rápidas" className="flex flex-col gap-4">
        <div>
          <h3 className="m-0 text-base font-bold text-ink">Rotinas rápidas</h3>
          <p className="m-0 mt-1 text-sm text-muted">
            {visible.length} leituras calculadas com as vendas e os Ads importados, sem pergunta livre.
          </p>
        </div>
      {visible.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line-strong bg-surface p-8 text-center">
          <p className="m-0 text-base font-semibold text-ink">Nenhuma rotina disponível</p>
          <p className="m-0 mt-1 text-sm text-muted">
            Importe as planilhas de vendas e de Ads para liberar as leituras.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {visible.map((skill) => <SkillCard key={skill.id} skill={skill} />)}
        </div>
      )}

      </section>

      <p className="m-0 text-xs text-faint">
        Leitura sob consulta dos dados publicados. Nada é alterado no Mercado Livre e nada é agendado.
      </p>
    </div>
  )
}

const STATUS: Record<ResultStatus, { label: string; tone: 'positive' | 'warning' | 'neutral' | 'negative' }> = {
  complete: { label: 'Completa', tone: 'positive' },
  partial: { label: 'Parcial', tone: 'warning' },
  unavailable: { label: 'Sem dados', tone: 'neutral' },
  demo: { label: 'Demonstração', tone: 'negative' },
}

function CardHeader({ skill, status }: { skill: Skill; status?: ResultStatus }) {
  const pill = status ? STATUS[status] : skill.available ? { label: 'Calculando', tone: 'neutral' as const } : STATUS.unavailable
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <span className="text-xs font-semibold tracking-wide text-faint uppercase">{skill.category}</span>
        <h3 className="m-0 mt-1 text-base font-bold text-ink">{skill.name}</h3>
      </div>
      <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
    </div>
  )
}

function SkillCard({ skill }: { skill: Skill }) {
  const query = useQuery({
    queryKey: ['skill', skill.id, skill.endpoint],
    queryFn: async () => summarize(skill, await api<unknown>(skill.endpoint as string)),
    enabled: Boolean(skill.endpoint),
  })
  const result = query.data

  return (
    <article className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5 shadow-sm">
      <CardHeader skill={skill} status={result?.status} />

      {query.isPending && <Skeleton lines={4} />}

      {query.isError && (
        <div className="flex items-center justify-between gap-3 rounded-md bg-negative-soft p-3">
          <p className="m-0 text-sm text-negative">
            Não foi possível calcular: {query.error instanceof Error ? query.error.message : 'falha inesperada.'}
          </p>
          <Button size="sm" onClick={() => query.refetch()}>Tentar de novo</Button>
        </div>
      )}

      {result && (
        <>
          {result.status === 'demo' && (
            <p className="m-0 rounded-md bg-negative-soft px-3 py-2 text-sm font-semibold text-negative">
              Números de demonstração: nenhuma base sua foi publicada para esta leitura. Não use para decidir.
            </p>
          )}
          <p className="m-0 text-sm text-text">{result.summary}</p>
          <dl className="m-0 grid grid-cols-2 gap-2">
            {result.findings.map((finding) => (
              <div key={finding.label} className="rounded-md bg-surface-subtle px-3 py-2">
                <dt className="text-xs text-muted">{finding.label}</dt>
                <dd className={cx('m-0 text-lg font-bold', finding.value === '—' ? 'text-faint' : 'text-ink')}>
                  {finding.value}
                </dd>
              </div>
            ))}
          </dl>
          {result.warnings.length > 0 && (
            <ul className="m-0 flex flex-col gap-1 rounded-md bg-warning-soft py-2 pr-3 pl-7 text-xs text-warning">
              {result.warnings.slice(0, 3).map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          {result.actions.length > 0 && (
            <div>
              <p className="m-0 mb-1 text-xs font-semibold text-muted">O que olhar primeiro</p>
              <ol className="m-0 flex flex-col gap-1 pl-5 text-sm text-text">
                {result.actions.map((action, index) => <li key={`${index}-${action}`}>{action}</li>)}
              </ol>
            </div>
          )}
        </>
      )}

      <footer className="mt-auto flex items-center justify-between gap-3 border-t border-line-subtle pt-3">
        <span className="text-xs text-faint">Fonte: {result?.source ?? skill.source}</span>
        <Button size="sm" variant="ghost" disabled={query.isFetching} onClick={() => query.refetch()} aria-label={`Recalcular ${skill.name}`}>
          <RefreshCw size={14} aria-hidden="true" className={query.isFetching ? 'animate-spin' : undefined} />
          {query.isFetching ? 'Calculando…' : 'Recalcular'}
        </Button>
      </footer>
    </article>
  )
}
