import { useState } from 'react'
import { Button } from '../../design-system/Button'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { StatusPill } from '../../design-system/primitives'
import { formatDate, formatDecimal, formatInteger } from '../../lib/format'

/** Tipos do perfil da base (backend/app/imports/base_profile.py, `perfil_base/v3`). Números chegam como texto decimal. */
type Level = 'erro' | 'aviso' | 'info'
type Kind = 'numero' | 'percentual' | 'data' | 'texto' | 'id' | 'sim_nao' | 'vazia' | 'misto'

export type ProfileColumn = {
  field: string
  label: string
  from_file: boolean
  kind: Kind
  kind_label: string
  n: number
  missing: number
  missing_pct: string
  distinct: number
  numbers?: {
    min: string; p25: string; median: string; p75: string; max: string; mean: string
    zeros: number; negatives: number
    outliers?: { low: number; high: number; lower_fence: string; upper_fence: string }
  }
  /** `step`: a série anda de dia em dia ou de semana em semana; `missing_steps`: quantos passos faltam nela. */
  dates?: { first: string; last: string; distinct_days: number; step: 'dia' | 'semana' | null; missing_steps: number | null }
  top?: Array<{ value: string; count: number }>
  yes?: number
  no?: number
  repeated?: number
  kinds?: Record<string, number>
}

export type ProfileCorrelation = { a: string; a_label: string; b: string; b_label: string; n: number; r: string }

export type MissingPattern = { fields: string[]; labels: string[]; rows: number; pct: string }

export type BaseProfileData = {
  version: string
  rows: { read: number; valid: number; quarantined: number; merged: number }
  columns_in_file: number | null
  columns_read: number
  columns_ignored: Array<{ name: string; reason: string | null }>
  parts: Array<{ label: string | null; rows: number; columns: ProfileColumn[]; correlations?: ProfileCorrelation[]; complete_rows?: number; missing_patterns?: MissingPattern[]; checks: Array<{ level: Level; code: string; message: string }> }>
  issues: Record<Level, number>
}

const LEVEL_TONE = { erro: 'negative', aviso: 'warning', info: 'info' } as const
const LEVEL_WORD: Record<Level, [string, string]> = { erro: ['erro', 'erros'], aviso: ['aviso', 'avisos'], info: ['nota', 'notas'] }

function plural(count: number, [one, many]: [string, string]): string {
  return `${formatInteger(count)} ${count === 1 ? one : many}`
}

/** Texto decimal da API na tela: inteiro sem casas, fração com duas. Nada é recalculado aqui. */
function decimal(value: string | undefined, kind: Kind): string {
  if (value == null) return '—'
  const shown = formatDecimal(value, value.includes('.') ? 2 : 0) ?? '—'
  return kind === 'percentual' && shown !== '—' ? `${shown}%` : shown
}

function low(column: ProfileColumn): string {
  if (column.numbers) return decimal(column.numbers.min, column.kind)
  if (column.dates) return formatDate(column.dates.first, '—')
  return '—'
}

function middle(column: ProfileColumn): string {
  return column.numbers ? decimal(column.numbers.median, column.kind) : '—'
}

function high(column: ProfileColumn): string {
  if (column.numbers) return decimal(column.numbers.max, column.kind)
  if (column.dates) return formatDate(column.dates.last, '—')
  return '—'
}

/** O que mais chama atenção na coluna, numa frase curta. */
function remark(column: ProfileColumn): string {
  const notes: string[] = []
  if (column.numbers) {
    notes.push(`média ${decimal(column.numbers.mean, column.kind)}; quartis ${decimal(column.numbers.p25, column.kind)} a ${decimal(column.numbers.p75, column.kind)}`)
    if (column.numbers.zeros) notes.push(`${formatInteger(column.numbers.zeros)} zero(s)`)
    if (column.numbers.negatives) notes.push(`${formatInteger(column.numbers.negatives)} negativo(s)`)
    const outliers = column.numbers.outliers
    if (outliers?.high) notes.push(`${formatInteger(outliers.high)} acima de ${decimal(outliers.upper_fence, column.kind)} (fora do padrão)`)
    if (outliers?.low) notes.push(`${formatInteger(outliers.low)} abaixo de ${decimal(outliers.lower_fence, column.kind)}`)
  }
  if (column.dates?.step && column.dates.missing_steps) {
    notes.push(`${formatInteger(column.dates.missing_steps)} ${column.dates.step}(s) sem linha no intervalo`)
  }
  if (column.top) notes.push(column.top.map((t) => `${t.value} (${formatInteger(t.count)})`).join(', '))
  if (column.yes != null) notes.push(`sim ${formatInteger(column.yes)} · não ${formatInteger(column.no ?? 0)}`)
  if (column.repeated) notes.push(`${formatInteger(column.repeated)} repetido(s)`)
  if (column.kinds) notes.push(Object.entries(column.kinds).map(([k, c]) => `${k} (${formatInteger(c)})`).join(', '))
  return notes.join(' · ') || '—'
}

function columnsFor(total: number): DataColumn<ProfileColumn>[] {
  return [
    {
      id: 'coluna', header: 'Coluna', sortValue: (c) => c.label,
      cell: (c) => (
        <span>
          {c.label}
          {!c.from_file && <span className="text-xs text-muted"> · calculada</span>}
        </span>
      ),
    },
    { id: 'tipo', header: 'Tipo', sortValue: (c) => c.kind_label, cell: (c) => c.kind_label },
    {
      id: 'preenchidas', header: 'Preenchidas', align: 'right', sortValue: (c) => c.n,
      cell: (c) => (c.missing ? `${formatInteger(c.n)} de ${formatInteger(total)} (${c.missing_pct.replace('.', ',')}% vazias)` : formatInteger(c.n)),
    },
    { id: 'distintos', header: 'Distintos', align: 'right', sortValue: (c) => c.distinct, cell: (c) => formatInteger(c.distinct) },
    { id: 'min', header: 'Mínimo', align: 'right', cell: low },
    { id: 'mediana', header: 'Mediana', align: 'right', cell: middle },
    { id: 'max', header: 'Máximo', align: 'right', cell: high },
    { id: 'obs', header: 'O que se vê', cell: remark },
  ]
}

/**
 * Raio-X da base: o `info()` e o `describe()` do arquivo depois do tratamento, antes de publicar. Mostra quantas linhas
 * entraram, que colunas foram lidas ou deixadas de fora (e por quê) e, por coluna, tipo, preenchimento e distribuição.
 * O cálculo é do servidor; aqui só se apresenta.
 */
export function BaseProfile({ profile }: { profile: BaseProfileData }) {
  const [open, setOpen] = useState(false)
  const checks = profile.parts.flatMap((part) => part.checks.map((check) => ({ ...check, part: part.label })))
  const ordered = [...checks].sort((a, b) => ['erro', 'aviso', 'info'].indexOf(a.level) - ['erro', 'aviso', 'info'].indexOf(b.level))
  const { rows } = profile
  const columnCount = profile.parts.reduce((sum, part) => sum + part.columns.length, 0)
  const ignored = profile.columns_ignored
  return (
    <section aria-label="Raio-X da base" className="grid gap-2 rounded-md border border-line bg-surface-subtle p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b className="text-ink">Raio-X da base</b>
        {(['erro', 'aviso', 'info'] as const).map((level) => profile.issues[level] > 0 && (
          <StatusPill key={level} tone={LEVEL_TONE[level]}>{plural(profile.issues[level], LEVEL_WORD[level])}</StatusPill>
        ))}
        {profile.issues.erro + profile.issues.aviso === 0 && <StatusPill tone="positive">Sem erro nem aviso</StatusPill>}
      </div>
      <p className="m-0 text-xs text-text">
        {formatInteger(rows.read)} linhas lidas → {formatInteger(rows.valid)} prontas para publicar
        {rows.quarantined > 0 && <> · {formatInteger(rows.quarantined)} em quarentena</>}
        {rows.merged > 0 && <> · {formatInteger(rows.merged)} juntadas a outra linha</>}
        {profile.columns_in_file != null && (
          <>. {formatInteger(profile.columns_in_file)} colunas no arquivo: {formatInteger(profile.columns_read)} lidas, {formatInteger(ignored.length)} não usadas.</>
        )}
      </p>
      {ordered.length > 0 && (
        <ul className="m-0 grid gap-1 pl-4 text-xs" aria-label="Checagens da base">
          {ordered.map((check) => (
            <li key={`${check.part}-${check.code}-${check.message}`} className={check.level === 'erro' ? 'text-negative' : check.level === 'aviso' ? 'text-warning' : 'text-text'}>
              {check.part ? `${check.part}: ` : ''}{check.message}
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Esconder as colunas' : `Ver as ${formatInteger(columnCount)} colunas`}
        </Button>
      </div>
      {open && (
        <div className="grid gap-3">
          {profile.parts.map((part) => (
            <div key={part.label ?? 'base'} className="grid gap-1">
              {part.label && <b className="text-xs text-ink">{part.label} · {formatInteger(part.rows)} linhas</b>}
              <DataTable rows={part.columns} columns={columnsFor(part.rows)} getRowId={(c) => c.field} pageSize={50}
                caption={part.label ? `Colunas — ${part.label}` : 'Colunas da base'} />
              {part.missing_patterns && part.missing_patterns.length > 0 && (
                <div className="grid gap-1 text-xs">
                  <b className="text-ink">
                    Ausências que se repetem{' '}
                    <span className="text-muted">
                      ({formatInteger(part.complete_rows ?? 0)} de {formatInteger(part.rows)} linhas completas)
                    </span>
                  </b>
                  <ul className="m-0 pl-4 text-text" aria-label="Padrões de ausência da base">
                    {part.missing_patterns.map((pattern) => (
                      <li key={pattern.fields.join('|')}>
                        Faltam {pattern.labels.join(', ')} em {formatInteger(pattern.rows)} linha(s) ({pattern.pct.replace('.', ',')}%)
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {part.correlations && part.correlations.length > 0 && (
                <div className="grid gap-1 text-xs">
                  <b className="text-ink">Correlações mais fortes <span className="text-muted">(Pearson · associação, não causa)</span></b>
                  <ul className="m-0 pl-4 text-text" aria-label="Correlações da base">
                    {part.correlations.map((correlation) => (
                      <li key={`${correlation.a}-${correlation.b}`}>
                        {correlation.a_label} × {correlation.b_label}: r {formatDecimal(correlation.r, 2)} ({formatInteger(correlation.n)} pares)
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
          {ignored.length > 0 && (
            <div className="grid gap-1 text-xs">
              <b className="text-ink">Colunas do arquivo que o app não usa</b>
              <ul className="m-0 pl-4 text-text" aria-label="Colunas não usadas">
                {ignored.map((column) => (
                  <li key={column.name}>{column.name}{column.reason ? <span className="text-muted"> — {column.reason}</span> : null}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
