import { useQuery } from '@tanstack/react-query'
import { navAreas } from '../../app/navigation'
import { screensUsing, type Base } from '../../app/screenGuide'
import { EmptyState, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { AdsExportsPanel } from './AdsExportsPanel'
import { formatDate, formatDateTime, formatInteger, formatPercent } from '../../lib/format'

type Check = { id: string; title: string; status: 'ok' | 'warning' | 'problem' | 'unavailable'; result: string; meaning: string; view: string }
type BaseRow = {
  kind: string; label: string; adds: string; imported: boolean; files: number; rows_read: number; rows_valid: number; rows_quarantined: number; from: string | null; to: string | null; days: number
  gaps: Array<{ from: string; to: string }>; behind_days: number | null; last_import: string | null; personal_columns: number; columns: Array<{ name: string; used: boolean; filled_pct: string | null }>
}
export type DataQuality =
  | { status: 'unavailable'; reason: string }
  | {
    status: 'ok'; calculated_at: string; data_as_of: string | null; headline: string; attention: string[]
    pipeline: Array<{ id: string; title: string; value: string | null; detail: string }>
    checks: Check[]; bases: BaseRow[]; coverage: { months: Array<{ month: string; label: string }>; rows: Array<{ kind: string; label: string; cells: number[] }> }
  }
const CHECK: Record<Check['status'], { label: string; tone: Tone }> = { ok: { label: 'Fecha', tone: 'positive' }, warning: { label: 'Com ressalva', tone: 'warning' }, problem: { label: 'Não fecha', tone: 'negative' }, unavailable: { label: 'Sem dado', tone: 'neutral' } }
const LABELS = new Map(navAreas.flatMap((a) => a.tabs).map((t) => [t.view, t.label]))

function Columns({ base }: { base: BaseRow }) {
  if (base.columns.length === 0) return <p className="m-0 text-xs text-muted">Este arquivo foi importado antes de o app guardar a lista de colunas. Importe de novo para ver.</p>
  const used = base.columns.filter((c) => c.used)
  const rest = base.columns.filter((c) => !c.used)
  return (
    <div className="flex flex-col gap-3">
      <ul className="m-0 grid list-none gap-x-6 gap-y-1 p-0 text-xs [grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr))]">
        {used.map((c) => (
          <li key={c.name} className="flex items-center justify-between gap-2"><span className="truncate text-ink" title={c.name}>{c.name}</span>
            <span className="flex shrink-0 items-center gap-2 text-muted tabular-nums"><span className="h-1.5 w-14 overflow-hidden rounded-sm bg-neutral-soft" aria-hidden><span className="block h-full bg-info" style={{ width: `${Number(c.filled_pct ?? 0)}%` }} /></span>{formatPercent(c.filled_pct, { decimals: 0 })}</span></li>
        ))}
      </ul>
      <p className="m-0 text-xs text-muted">A barra mostra quantas linhas têm a coluna preenchida; vazio é normal em colunas de devolução e reclamação.{rest.length > 0 && ` Não usadas, porque nenhum indicador depende delas ou o app recalcula: ${rest.map((c) => c.name).join(', ')}.`}{base.personal_columns > 0 && ` ${base.personal_columns} ${base.personal_columns === 1 ? 'coluna com dado pessoal não é lida' : 'colunas com dados pessoais não são lidas'}.`}</p>
    </div>
  )
}

/** O caminho do arquivo ao indicador e se as bases fecham entre si. Regras em docs/contracts/data_quality.md. */
export function DataQualityView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['data-quality'], queryFn: () => api<DataQuality>('/api/v1/data/quality') })
  return (
    <QueryBoundary query={query} lines={10}>
      {(data) => data.status === 'unavailable' ? (
        <EmptyState title="Nada para avaliar ainda" description={data.reason} action={onNavigate && <button type="button" className="secondary-button" onClick={() => onNavigate('import')}>Importar planilhas</button>} />
      ) : (
        <div className="flex flex-col gap-6">
          <header>
            <h2 className="m-0 text-xl font-bold text-ink">{data.headline}</h2>
            <p className="mt-1 mb-0 text-sm text-muted">Dados até {formatDate(data.data_as_of)}. Vale para tudo o que está importado, sem depender do período escolhido no topo.</p>
            {data.attention.length > 0 && <ul className="mt-2 mb-0 flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed text-muted">{data.attention.map((t) => <li key={t}>{t}</li>)}</ul>}
          </header>

          <section aria-labelledby="dq-pipeline">
            <h3 id="dq-pipeline" className="m-0 mb-3 text-lg font-bold text-ink">Do arquivo ao indicador</h3>
            <ol className="m-0 grid list-none gap-3 p-0 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
              {data.pipeline.map((p) => <li key={p.id} className="surface-card p-4"><span className="text-sm text-muted">{p.title}</span><strong className="mt-1 block text-2xl font-bold text-ink tabular-nums">{p.value ?? 'sem dado'}</strong><p className="mt-1 mb-0 text-xs leading-normal text-muted">{p.detail}</p></li>)}
            </ol>
          </section>

          <section className="surface-card overflow-x-auto p-4" aria-labelledby="dq-checks">
            <h3 id="dq-checks" className="m-0 mb-2 text-base font-bold text-ink">As bases fecham entre si?</h3>
            <table className="w-full border-collapse text-sm">
              <thead><tr><th scope="col" className="text-left">Conferência</th><th scope="col" className="text-left">Resultado</th><th scope="col" className="text-left">Situação</th></tr></thead>
              <tbody>{data.checks.map((c) => (
                <tr key={c.id} className="border-t border-line-subtle align-top">
                  <th scope="row" className="py-2 pr-4 text-left text-sm font-semibold tracking-normal whitespace-normal text-ink normal-case">{c.title}<small className="block text-xs font-normal text-muted">{c.meaning}</small></th>
                  <td className="py-2 pr-4 text-ink">{c.result}</td>
                  <td className="py-2"><StatusPill tone={CHECK[c.status].tone}>{CHECK[c.status].label}</StatusPill>{c.status !== 'ok' && onNavigate && LABELS.has(c.view) && <button type="button" className="link-button mt-1 block text-left text-xs" onClick={() => onNavigate(c.view)}>Ver em {LABELS.get(c.view)}</button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>

          <section className="surface-card overflow-x-auto p-4" aria-labelledby="dq-coverage">
            <h3 id="dq-coverage" className="m-0 text-base font-bold text-ink">Quais meses dão para comparar</h3>
            <p className="mt-1 mb-3 text-sm text-muted">Percentual dos dias do mês que cada base cobre. Só compare bases em meses em que as duas estão cheias.</p>
            <table className="border-separate border-spacing-0.5 text-xs">
              <thead><tr><th scope="col" className="text-left"><span className="sr-only">Base</span></th>{data.coverage.months.map((m) => <th key={m.month} scope="col" className="px-1 text-center font-normal text-muted">{m.label}</th>)}</tr></thead>
              <tbody>{data.coverage.rows.map((r) => (
                <tr key={r.kind}><th scope="row" className="pr-3 text-left text-xs font-normal tracking-normal whitespace-nowrap text-ink normal-case">{r.label}</th>
                  {r.cells.map((v, i) => <td key={data.coverage.months[i].month} className="h-8 min-w-12 rounded-sm text-center tabular-nums" style={{ background: v === 0 ? 'var(--ds-n-100)' : `color-mix(in srgb, var(--ds-blue-600) ${10 + v * 0.25}%, var(--ds-surface))`, color: v === 0 ? 'var(--ds-text-muted)' : 'var(--ds-text-strong)' }}>{v === 0 ? '–' : `${v}%`}</td>)}</tr>
              ))}</tbody>
            </table>
          </section>

          <AdsExportsPanel />

          <section aria-labelledby="dq-bases" className="flex flex-col gap-2">
            <h3 id="dq-bases" className="m-0 text-lg font-bold text-ink">Base por base</h3>
            {data.bases.map((b) => {
              const views = screensUsing(b.kind as Base)
              return (
                <details key={b.kind} className="surface-card p-4">
                  <summary className="cursor-pointer text-sm text-ink">
                    <strong>{b.label}</strong>{' '}
                    <span className="text-muted">{b.imported ? `${formatDate(b.from)} a ${formatDate(b.to)}, ${formatInteger(b.rows_valid)} linhas válidas${b.rows_quarantined > 0 ? `, ${formatInteger(b.rows_quarantined)} separadas por erro` : ''}` : 'não importada'}</span>
                  </summary>
                  <div className="mt-3 flex flex-col gap-3 text-sm">
                    <p className="m-0 text-muted">{b.adds}{views.length > 0 && ` ${b.imported ? 'Usada em' : 'Acrescentaria detalhe em'}: ${views.map((v) => LABELS.get(v)).filter(Boolean).join(', ')}.`}</p>
                    {b.gaps.length > 0 && <p className="m-0 text-ink">Dias sem dado: {b.gaps.slice(0, 6).map((g) => (g.from === g.to ? formatDate(g.from) : `${formatDate(g.from)} a ${formatDate(g.to)}`)).join('; ')}{b.gaps.length > 6 && ` e mais ${b.gaps.length - 6} trechos`}.</p>}
                    {b.imported && <Columns base={b} />}
                    {b.last_import && <p className="m-0 text-xs text-muted">Última importação em {formatDateTime(b.last_import)}, {b.files} {b.files === 1 ? 'arquivo ativo' : 'arquivos ativos'}.</p>}
                  </div>
                </details>
              )
            })}
          </section>
          <SourceNote>Arquivos importados neste computador. Nada aqui corrige dado: só mede.</SourceNote>
        </div>
      )}
    </QueryBoundary>
  )
}
