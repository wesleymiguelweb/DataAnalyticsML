import { Chart } from '../../design-system/Chart'
import { Callout, StatusPill } from '../../design-system/primitives'
import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import type { AnalysisVisual } from './schema'
import { buildOption } from './visualOption'

const KIND_LABEL: Record<string, string> = {
  hbar: 'Ranking',
  bar: 'Comparação',
  pareto: 'Concentração',
  histogram: 'Distribuição',
  scatter: 'Relação',
  funnel: 'Funil',
  waterfall: 'Ponte',
  line: 'Tendência',
  area: 'Tendência',
  part_to_whole: 'Composição',
  sankey: 'Fluxo',
  bullet: 'Atual × meta',
  radar: 'Perfil comparativo',
}

const TONE: Record<string, 'positive' | 'warning' | 'neutral'> = {
  ok: 'positive',
  partial: 'warning',
  unavailable: 'neutral',
}

function formatCell(unit: string, value: unknown, currency: string): string {
  if (value === null || value === undefined || value === '') return '—'
  if (unit === 'currency') return formatMoney(String(value), currency)
  if (unit === 'percent') return formatPercent(String(value))
  if (typeof value === 'number' && Number.isFinite(value)) return formatInteger(value)
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    const numeric = Number(value)
    return Number.isFinite(numeric) ? formatInteger(numeric) : value
  }
  return String(value)
}

const EXTRA_LABEL: Record<string, string> = { rate_percent: '% da etapa anterior', cumulative_percent: 'Acumulado', share_percent: 'Participação' }

export function VisualDataTable({ visual, currency }: { visual: AnalysisVisual; currency: string }) {
  const rows = visual.data
  if (rows.length === 0) return null
  const isFlow = visual.kind === 'sankey'
  const seriesKeys = visual.series.map((s) => s.key)
  const extraKeys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
    .filter((k) => k !== 'label' && k !== 'source' && k !== 'target' && !seriesKeys.includes(k))
    .slice(0, 3)
  const labelHeader = isFlow ? 'Fluxo' : 'Item'
  return (
    <div className="table-wrap">
      <table className="mv-table ab-table" aria-label={`Dados de ${visual.title}`}>
        <thead>
          <tr>
            <th>{labelHeader}</th>
            {visual.series.map((s) => (
              <th key={s.key} className="num">{s.label}</th>
            ))}
            {extraKeys.map((key) => (
              <th key={key} className="num">{EXTRA_LABEL[key] ?? key}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${String(row.label ?? row.source ?? index)}-${index}`}>
              <td>{isFlow ? `${String(row.source ?? '—')} → ${String(row.target ?? '—')}` : String(row.label ?? '—')}</td>
              {visual.series.map((s) => (
                <td key={s.key} className="num">{formatCell(visual.unit, row[s.key], currency)}</td>
              ))}
              {extraKeys.map((key) => (
                <td key={key} className="num">{formatCell(key.endsWith('_percent') ? 'percent' : visual.unit, row[key], currency)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function VisualCard({ visual, currency }: { visual: AnalysisVisual; currency: string }) {
  const option = visual.status === 'ok' ? buildOption(visual, currency) : null

  return (
    <article className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3.5">
      <header className="flex items-start justify-between gap-2.5">
        <div>
          <span className="mb-0.5 block text-xs font-bold tracking-wide text-faint uppercase">{KIND_LABEL[visual.kind] ?? visual.kind}</span>
          <h3 className="m-0 text-sm font-bold leading-tight text-text">{visual.title}</h3>
        </div>
        <StatusPill tone={TONE[visual.status] ?? 'neutral'}>{visual.status}</StatusPill>
      </header>

      {visual.status === 'unavailable' ? (
        <Callout tone="neutral" title="Indisponível">
          {visual.reason ?? 'Sem base suficiente para publicar este visual.'}
        </Callout>
      ) : (
        <>
          {visual.headline && <p className="m-0 text-xs font-semibold leading-normal text-text">{visual.headline}</p>}
          {option && (
            <div className="min-h-65">
              <Chart label={`${visual.title}${visual.headline ? `. ${visual.headline}` : ''}`} option={option} style={{ height: 260 }} notMerge lazyUpdate />
            </div>
          )}
          <VisualDataTable visual={visual} currency={currency} />
          <p className="m-0 text-xs leading-normal text-muted">{visual.reading}</p>
          {visual.action && (
            <Callout tone="info" title="Próxima ação">
              {visual.action}
            </Callout>
          )}
        </>
      )}

      <details className="mt-0.5 border-t border-dashed border-line pt-2 text-xs leading-normal text-muted">
        <summary className="cursor-pointer font-semibold">Como ler este gráfico</summary>
        <p className="m-0 mt-1.5"><strong>Quando usar:</strong> {visual.guide.when_to_use}</p>
        <p className="m-0 mt-1.5"><strong>Exemplo:</strong> {visual.guide.example}</p>
        <p className="m-0 mt-1.5"><strong>Evitar:</strong> {visual.guide.avoid}</p>
      </details>
    </article>
  )
}

export function VisualsPanel({ visuals, currency }: { visuals: AnalysisVisual[]; currency: string }) {
  if (visuals.length === 0) return null
  return (
    <section className="flex flex-col gap-2.5" aria-label="Visuais da análise">
      <div className="an-panel__head">
        <h2>Leitura visual do recorte</h2>
        <span>{visuals.length} visual(is) calculado(s) no servidor</span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(340px,1fr))] gap-3">
        {visuals.map((visual) => (
          <VisualCard key={visual.visual_id} visual={visual} currency={currency} />
        ))}
      </div>
    </section>
  )
}
