import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Chart } from '../../design-system/Chart'
import { Download, Play, Save, Search, Trash2 } from 'lucide-react'
import { Callout, EmptyState, SectionHeading, SegmentedControl, Skeleton, SourceNote, StatusPill } from '../../design-system/primitives'
import { api, download, saveBlob } from '../../lib/api'
import { formatDate, formatInteger } from '../../lib/format'
import {
  AGGREGATION_TAGS, addRecent, catalogSchema, chartPlan, formatCell, loadRecent, loadSaved, profileSchema, queryResultSchema, removeSaved,
  saveQuery, type LabCatalog, type LabProfile, type LabResult, type SavedQuery,
} from './labModel'
import { ProfilePanel } from './ProfilePanel'
import './lab.css'

import { C } from '../../lib/chartTheme'
const DEFAULT_SQL = `SELECT semana,
       count(DISTINCT pedido) AS pedidos,
       sum(valor_linha)       AS faturamento_bruto
FROM vendas_itens
GROUP BY semana
ORDER BY semana`

type Tab = 'result' | 'profile'
type Template = LabCatalog['templates'][number]

const post = <T,>(path: string, sql: string, schema: { parse: (value: unknown) => T }, limit?: number) =>
  api<unknown>(path, { method: 'POST', body: JSON.stringify({ sql, ...(limit ? { limit } : {}) }) }).then((payload) => schema.parse(payload))

function ResultChart({ result }: { result: LabResult }) {
  const plan = useMemo(() => chartPlan(result.columns, result.rows), [result])
  const [chosen, setChosen] = useState<number | null>(null)
  if (!plan) return null
  const y = chosen !== null && plan.y.includes(chosen) ? chosen : plan.y[0]
  const column = result.columns[y]
  return (
    <div className="cg-panel lab-chart">
      <div className="lab-chart__head">
        <strong>{column.name} por {result.columns[plan.x].name}</strong>
        {plan.y.length > 1 && (
          <select value={y} onChange={(event) => setChosen(Number(event.target.value))} aria-label="Coluna do gráfico">
            {plan.y.map((index) => <option key={index} value={index}>{result.columns[index].name}</option>)}
          </select>
        )}
      </div>
      <Chart label={`${column.name} por ${result.columns[plan.x].name}`}
        style={{ height: 220 }}
        option={{
          grid: { left: 64, right: 16, top: 16, bottom: 32 },
          tooltip: { trigger: 'axis' },
          xAxis: {
            type: 'category',
            data: result.rows.map((row) => formatCell(row[plan.x], result.columns[plan.x])),
            axisLabel: { color: C.n500, fontSize: 12 },
            axisLine: { lineStyle: { color: C.n300 } },
          },
          yAxis: { type: 'value', splitLine: { lineStyle: { color: C.n100 } }, axisLabel: { color: C.n500, fontSize: 12 } },
          // Valores só para desenhar: o número exibido na tabela vem do texto decimal da API.
          series: [{
            type: plan.kind, name: column.name, connectNulls: false, smooth: 0.25, symbolSize: 7, barMaxWidth: 36,
            data: result.rows.map((row) => (row[y] === null ? null : Number(row[y]))),
            itemStyle: { color: C.blue, borderRadius: [4, 4, 0, 0] }, lineStyle: { width: 2.5 },
          }],
        }}
      />
    </div>
  )
}

function ResultTable({ result }: { result: LabResult }) {
  return (
    <div className="table-wrap lab-table">
      <table aria-label="Resultado da consulta">
        <thead>
          <tr>{result.columns.map((column) => (
            <th key={column.name} className={column.kind === 'number' ? 'num' : undefined} title={column.type}>{column.name}</th>
          ))}</tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => (
            <tr key={index}>
              {row.map((value, position) => {
                const column = result.columns[position]
                return <td key={column.name + position} className={column.kind === 'number' ? 'num' : undefined}>{formatCell(value, column)}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function LabView() {
  const editor = useRef<HTMLTextAreaElement>(null)
  const [sql, setSql] = useState(DEFAULT_SQL)
  const [tab, setTab] = useState<Tab>('result')
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const [saved, setSaved] = useState<SavedQuery[]>(loadSaved)
  const [naming, setNaming] = useState<string | null>(null)
  const [template, setTemplate] = useState<Template | null>(null)
  const [exportError, setExportError] = useState('')
  const [ranSql, setRanSql] = useState('')

  const catalogQuery = useQuery({
    queryKey: ['lab-catalog'],
    queryFn: () => api<unknown>('/api/v1/lab/catalog').then((payload) => catalogSchema.parse(payload)),
  })
  const catalog = catalogQuery.data
  const limit = catalog?.limits.default_rows

  const run = useMutation({
    mutationFn: (text: string) => post('/api/v1/lab/query', text, queryResultSchema, limit),
    onSuccess: (_result, text) => {
      addRecent(text)
      setRecent(loadRecent())
      setRanSql(text)
      profile.reset()
    },
  })
  const profile = useMutation({ mutationFn: (text: string) => post('/api/v1/lab/profile', text, profileSchema) })

  const execute = (text = sql) => {
    if (!text.trim() || run.isPending) return
    setExportError('')
    setTab('result')
    run.mutate(text)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      execute()
    }
  }
  const pickTemplate = (id: string) => {
    const chosen = catalog?.templates.find((item) => item.id === id)
    if (!chosen) return
    setTemplate(chosen)
    setSql(chosen.sql)
    execute(chosen.sql)
  }
  const insert = (text: string) => {
    const area = editor.current
    const start = area?.selectionStart ?? sql.length
    const end = area?.selectionEnd ?? sql.length
    setSql(`${sql.slice(0, start)}${text}${sql.slice(end)}`)
    area?.focus()
  }
  const showProfile = () => {
    setTab('profile')
    if (ranSql && !profile.data && !profile.isPending) profile.mutate(ranSql)
  }
  const exportCsv = async () => {
    setExportError('')
    try {
      const { blob, filename } = await download('/api/v1/lab/export', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }) })
      saveBlob(blob, filename ?? 'laboratorio.csv')
    } catch (error) {
      setExportError((error as Error).message)
    }
  }
  const confirmSave = () => {
    if (naming?.trim()) {
      saveQuery(naming, sql)
      setSaved(loadSaved())
    }
    setNaming(null)
  }

  const needle = filter.trim().toLowerCase()
  const tables = (catalog?.tables ?? []).filter((table) =>
    !needle || table.name.includes(needle) || table.label.toLowerCase().includes(needle) || table.columns.some((column) => column.name.includes(needle)))
  const groups = [...new Set((catalog?.templates ?? []).map((item) => item.group))]
  const result = run.data
  const profileData: LabProfile | undefined = profile.data

  return (
    <div className="content lab">
      <SectionHeading
        eyebrow="Dados"
        title="Laboratório SQL"
        description="Consulte as bases importadas com SQL, veja o perfil estatístico do resultado e exporte. Só leitura, só as tabelas abaixo."
        actions={catalog && <SourceNote title="Versão dos dados publicados">Dados até {formatDate(catalog.data_as_of, 'sem dados')}</SourceNote>}
      />
      <Callout tone="info" title="Exploração, não relatório oficial">
        Os números das telas do menu continuam sendo a referência. Aqui você cruza e investiga; correlação não é causa e uma consulta pode misturar períodos incompletos.
      </Callout>

      <div className="lab-layout">
        <aside className="cg-panel lab-catalog" aria-label="Tabelas disponíveis">
          <label className="lab-search">
            <Search size={14} aria-hidden="true" />
            <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Buscar tabela ou coluna" aria-label="Buscar tabela ou coluna" />
          </label>
          {catalogQuery.isLoading && <Skeleton lines={5} />}
          {catalogQuery.isError && <Callout tone="negative" title="Catálogo indisponível">{(catalogQuery.error as Error).message}</Callout>}
          {catalog && (
            <p className="lab-muted lab-model-note">
              Fatos ficam no grão do relatório; as dimensões <code>dim_data</code>, <code>dim_anuncio</code> e <code>dim_campanha</code> ligam
              os fatos por dia, anúncio e campanha. Agregue cada fato antes de juntar.
            </p>
          )}
          {tables.map((table) => {
            const expanded = open === table.name || (needle !== '' && table.columns.some((column) => column.name.includes(needle)))
            const dimension = table.role === 'dimensao'
            return (
              <div key={table.name} className="lab-table-item">
                <div className="lab-table-item__head">
                  <button type="button" className="lab-table-item__name" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : table.name)}>
                    {table.name}
                  </button>
                  {dimension && <StatusPill tone="info">dimensão</StatusPill>}
                  {table.rows === 0 ? <StatusPill tone="neutral">sem dados</StatusPill> : <span className="lab-muted">{formatInteger(table.rows)} linhas</span>}
                  <button type="button" className="lab-link" onClick={() => insert(table.name)} aria-label={`Inserir ${table.name} na consulta`}>inserir</button>
                </div>
                {expanded && (
                  <div className="lab-table-item__body">
                    <p>{table.description}</p>
                    <p className="lab-muted">Grão: {table.grain}. Origem: {table.source}.
                      {table.date_from && table.date_to ? ` ${formatDate(table.date_from)} a ${formatDate(table.date_to)}.` : ''}</p>
                    {table.rows === 0 && (
                      <p className="lab-muted">
                        {dimension
                          ? 'Montada a partir das tabelas de fatos: aparece quando houver relatório importado.'
                          : 'Importe o relatório correspondente em Dados › Importar planilhas.'}
                      </p>
                    )}
                    <ul>
                      {table.columns.map((column) => {
                        const tag = column.aggregation ? AGGREGATION_TAGS[column.aggregation] : undefined
                        return (
                          <li key={column.name}>
                            <button type="button" className="lab-link" onClick={() => insert(column.name)} title={column.description}>{column.name}</button>
                            <span className="lab-col-meta">
                              {tag && <span className={`lab-agg lab-agg--${column.aggregation}`} title={tag.hint}>{tag.label}</span>}
                              <span className="lab-type">{column.type}</span>
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )
          })}
        </aside>

        <section className="lab-main">
          <div className="cg-panel lab-editor">
            <div className="lab-toolbar">
              <select value={template?.id ?? ''} onChange={(event) => pickTemplate(event.target.value)} aria-label="Consultas prontas" disabled={!catalog}>
                <option value="">Consultas prontas…</option>
                {groups.map((group) => (
                  <optgroup key={group} label={group}>
                    {catalog?.templates.filter((item) => item.group === group).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                  </optgroup>
                ))}
              </select>
              {(saved.length > 0 || recent.length > 0) && (
                <select value="" onChange={(event) => { if (event.target.value) { setSql(event.target.value); setTemplate(null) } }} aria-label="Minhas consultas e recentes">
                  <option value="">Minhas consultas e recentes…</option>
                  {saved.length > 0 && <optgroup label="Salvas">{saved.map((item) => <option key={item.name} value={item.sql}>{item.name}</option>)}</optgroup>}
                  {recent.length > 0 && <optgroup label="Recentes">{recent.map((item) => <option key={item} value={item}>{item.replace(/\s+/g, ' ').slice(0, 70)}</option>)}</optgroup>}
                </select>
              )}
              <span className="lab-toolbar__spacer" />
              {naming === null ? (
                <button type="button" className="secondary-button" onClick={() => setNaming('')} disabled={!sql.trim()}><Save size={13} aria-hidden="true" /> Salvar</button>
              ) : (
                <form className="lab-naming" onSubmit={(event) => { event.preventDefault(); confirmSave() }}>
                  <input value={naming} onChange={(event) => setNaming(event.target.value)} placeholder="Nome da consulta" aria-label="Nome da consulta" maxLength={60} autoFocus />
                  <button type="submit" className="secondary-button">Guardar</button>
                  <button type="button" className="secondary-button" onClick={() => setNaming(null)}>Cancelar</button>
                </form>
              )}
              <button type="button" className="secondary-button" onClick={() => void exportCsv()} disabled={!sql.trim()}><Download size={13} aria-hidden="true" /> Exportar CSV</button>
              <button type="button" className="primary-button" onClick={() => execute()} disabled={run.isPending || !sql.trim()}><Play size={13} aria-hidden="true" /> {run.isPending ? 'Executando…' : 'Executar'}</button>
            </div>
            <textarea
              ref={editor}
              className="lab-sql"
              value={sql}
              onChange={(event) => setSql(event.target.value)}
              onKeyDown={onKeyDown}
              spellCheck={false}
              aria-label="Consulta SQL"
              rows={9}
            />
            <p className="lab-hint">
              Ctrl+Enter executa · só SELECT (DuckDB) · até {formatInteger(limit ?? 1000)} linhas na tela · {catalog?.limits.timeout_seconds ?? 10} s por consulta ·
              colunas <code>semana</code> e <code>mes</code> nas tabelas diárias
            </p>
            {template && <p className="lab-question"><strong>{template.question}</strong> {template.note}</p>}
            {saved.length > 0 && (
              <div className="lab-saved">
                {saved.map((item) => (
                  <span key={item.name} className="lab-saved__item">
                    {item.name}
                    <button type="button" aria-label={`Apagar a consulta salva ${item.name}`} onClick={() => { removeSaved(item.name); setSaved(loadSaved()) }}><Trash2 size={11} aria-hidden="true" /></button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {run.isError && <Callout tone="negative" title="Consulta não executada">{(run.error as Error).message}</Callout>}
          {exportError && <Callout tone="negative" title="Exportação não concluída">{exportError}</Callout>}

          {!result && !run.isPending && !run.isError && (
            <EmptyState title="Escreva uma consulta ou escolha uma pronta" description="O resultado aparece aqui com tabela, gráfico (quando a forma permite) e o perfil estatístico." />
          )}
          {run.isPending && <Skeleton lines={5} />}

          {result && (
            <>
              <div className="lab-resultbar">
                <SegmentedControl<Tab>
                  ariaLabel="Visão do resultado"
                  value={tab}
                  onChange={(next) => (next === 'profile' ? showProfile() : setTab(next))}
                  options={[{ value: 'result', label: 'Resultado' }, { value: 'profile', label: 'Perfil dos dados' }]}
                />
                <span className="lab-meta">
                  {formatInteger(result.row_count)}{result.total_rows !== null && result.total_rows !== result.row_count ? ` de ${formatInteger(result.total_rows)}` : ''} linha(s) ·
                  consulta {result.fingerprint} · {formatDate(result.calculated_at)}
                </span>
              </div>
              {tab === 'result' && (
                <>
                  {result.truncated && (
                    <Callout tone="warning" title="Resultado cortado">
                      Mostrando as primeiras {formatInteger(result.row_count)} linhas
                      {result.total_rows !== null ? ` de ${formatInteger(result.total_rows)}` : ''}. Agregue ou filtre para ver tudo; o CSV leva até {formatInteger(catalog?.limits.max_rows ?? 50000)} linhas.
                    </Callout>
                  )}
                  {result.cells_truncated > 0 && (
                    <Callout tone="warning" title="Texto longo cortado">
                      {formatInteger(result.cells_truncated)} célula(s) passaram de 2.000 caracteres e aparecem cortadas (…). Use left() ou substr() para escolher o trecho.
                    </Callout>
                  )}
                  {result.row_count === 0
                    ? <EmptyState title="A consulta não devolveu linhas" description="Confira os filtros e se a tabela tem dados (painel à esquerda mostra as linhas de cada tabela)." />
                    : (
                      <>
                        <ResultChart result={result} />
                        <div className="cg-panel"><ResultTable result={result} /></div>
                      </>
                    )}
                </>
              )}
              {tab === 'profile' && (
                <div className="cg-panel">
                  {profile.isPending && <Skeleton lines={6} />}
                  {profile.isError && <Callout tone="negative" title="Perfil não gerado">{(profile.error as Error).message}</Callout>}
                  {profileData && <ProfilePanel profile={profileData} />}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
