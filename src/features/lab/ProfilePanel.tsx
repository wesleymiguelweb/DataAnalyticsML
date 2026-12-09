import { Callout, StatusPill } from '../../design-system/primitives'
import { formatDate, formatInteger } from '../../lib/format'
import type { LabProfile } from './labModel'

type ColumnProfile = LabProfile['columns'][number]

const numberText = (value: number | string | null | undefined): string => {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (Number.isInteger(value)) return formatInteger(value)
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: Math.abs(value) >= 1 ? 2 : 4 }).format(value)
}

const GRAIN_PLURAL: Record<string, string> = { dia: 'dia(s)', semana: 'semana(s)', 'mês': 'mês(es)' }
const KIND_LABEL: Record<ColumnProfile['kind'], string> = { number: 'número', date: 'data', text: 'texto', bool: 'sim/não' }
const percent = (value: number) => `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value)}%`

function Histogram({ counts }: { counts: number[] }) {
  const top = Math.max(...counts, 1)
  return (
    <span className="lab-hist" role="img" aria-label={`Distribuição em ${counts.length} faixas`}>
      {counts.map((count, index) => (
        <i key={index} style={{ height: `${Math.max(count ? 8 : 0, (count / top) * 100)}%` }} title={`${count} linhas`} />
      ))}
    </span>
  )
}

function Summary({ column }: { column: ColumnProfile }) {
  if (column.n === 0) return <span className="lab-muted">sem nenhum valor</span>
  if (column.kind === 'number') {
    return (
      <span>
        mín {numberText(column.min)} · mediana {numberText(column.median)} · média {numberText(column.mean)} · máx {numberText(column.max)}
        {column.zeros ? <em> · {formatInteger(column.zeros)} zero(s)</em> : null}
        {column.negatives ? <em> · {formatInteger(column.negatives)} negativo(s)</em> : null}
      </span>
    )
  }
  if (column.kind === 'date') {
    return (
      <span>
        {formatDate(String(column.min ?? ''), '—')} a {formatDate(String(column.max ?? ''), '—')}
        {column.missing_periods ? <em> · {formatInteger(column.missing_periods)} {GRAIN_PLURAL[column.granularity ?? ''] ?? 'período(s)'} sem registro entre a primeira e a última data</em> : null}
      </span>
    )
  }
  if (column.kind === 'bool') return <span>sim {formatInteger(column.true ?? 0)} · não {formatInteger(column.false ?? 0)}</span>
  return (
    <span>
      {(column.top ?? []).slice(0, 3).map((item) => `${item.value} (${percent(item.pct)})`).join(' · ')}
      {column.looks_like_id ? <em> · parece um identificador (quase todo valor é único)</em> : null}
    </span>
  )
}

/** Análise exploratória do resultado da consulta: o servidor calcula, a tela só apresenta. */
export function ProfilePanel({ profile }: { profile: LabProfile }) {
  if (profile.status === 'empty') {
    return <Callout tone="info" title="Resultado vazio">A consulta não devolveu linhas; não há o que perfilar. Ajuste os filtros ou importe a planilha dessa tabela.</Callout>
  }
  const quality = profile.quality
  return (
    <div className="lab-profile">
      <p className="lab-meta">
        {formatInteger(profile.rows)} linhas × {profile.columns.length} colunas · consulta {profile.fingerprint}
      </p>
      {profile.warnings.map((warning) => <Callout key={warning} tone="warning" title="Atenção">{warning}</Callout>)}
      <div className="lab-pills">
        {quality.duplicate_rows > 0 && <StatusPill tone="warning">{quality.duplicate_rows} linha(s) repetida(s)</StatusPill>}
        {quality.constant_columns.length > 0 && <StatusPill tone="neutral" title={quality.constant_columns.join(', ')}>{quality.constant_columns.length} coluna(s) constante(s)</StatusPill>}
        {quality.empty_columns.length > 0 && <StatusPill tone="warning" title={quality.empty_columns.join(', ')}>{quality.empty_columns.length} coluna(s) vazia(s)</StatusPill>}
        {quality.high_missing_columns.length > 0 && <StatusPill tone="warning" title={quality.high_missing_columns.join(', ')}>{quality.high_missing_columns.length} com metade ou mais ausente</StatusPill>}
      </div>

      <div className="table-wrap lab-table">
        <table aria-label="Perfil por coluna">
          <thead>
            <tr><th>Coluna</th><th>Tipo</th><th className="num">Preenchidas</th><th className="num">Ausentes</th><th className="num">Distintos</th><th>Resumo</th><th>Distribuição</th></tr>
          </thead>
          <tbody>
            {profile.columns.map((column) => (
              <tr key={column.name}>
                <td><strong>{column.name}</strong></td>
                <td>{KIND_LABEL[column.kind]}</td>
                <td className="num">{formatInteger(column.n)}</td>
                <td className="num">{column.missing ? `${formatInteger(column.missing)} (${percent(column.missing_pct)})` : '0'}</td>
                <td className="num">{formatInteger(column.distinct)}</td>
                <td className="lab-summary">
                  <Summary column={column} />
                  {column.outliers_iqr && (column.outliers_iqr.low > 0 || column.outliers_iqr.high > 0) && (
                    <em> · fora da faixa usual (1,5×IQR): {column.outliers_iqr.low} abaixo, {column.outliers_iqr.high} acima</em>
                  )}
                </td>
                <td>{column.histogram ? <Histogram counts={column.histogram.counts} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="lab-subtitle">Relação entre colunas numéricas</h3>
      {profile.correlations.pairs.length === 0 ? (
        <p className="lab-muted">São necessárias ao menos duas colunas numéricas com variação para medir relação.</p>
      ) : (
        <div className="table-wrap lab-table">
          <table aria-label="Correlações">
            <thead><tr><th>Par</th><th className="num">Spearman</th><th className="num">Pearson</th><th className="num">Linhas usadas</th><th>Leitura</th></tr></thead>
            <tbody>
              {profile.correlations.pairs.map((pair) => (
                <tr key={`${pair.a}|${pair.b}`}>
                  <td>{pair.a} × {pair.b}</td>
                  <td className="num">{numberText(Math.round(pair.spearman * 100) / 100)}</td>
                  <td className="num">{numberText(Math.round(pair.pearson * 100) / 100)}</td>
                  <td className="num">{formatInteger(pair.n)}</td>
                  <td>
                    <StatusPill tone={pair.strength === 'forte' ? 'info' : 'neutral'}>{pair.strength}</StatusPill>{' '}
                    {pair.low_sample && <StatusPill tone="warning" title={`Abaixo de ${profile.correlations.min_reliable_rows} linhas`}>amostra pequena</StatusPill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ul className="lab-notes">{profile.notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </div>
  )
}
