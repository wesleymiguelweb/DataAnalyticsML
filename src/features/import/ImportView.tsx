import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Activity, Download, Printer, Sparkles, Upload } from 'lucide-react'
import { MlReportImport } from './MlReportImport'
import { InboxPanel } from './InboxPanel'
import { ColumnMappingEditor } from './ColumnMappingEditor'
import { suggestedFieldMapping } from './mapping'
import { type CombinePreview, type ImportProfile, type ImportResult, type JoinSource, type MappingField, type SkuCostPreview } from './types'
import { PanelHeader } from '../overview/OverviewView'
import { exactDecimal, exactMoney } from '../overview/helpers'
import { type KnowledgeAnswer } from '../overview/types'
import { useLocalRuntime } from '../../lib/useLocalRuntime'
import { api, download, saveBlob, upload } from '../../lib/api'

export function ImportView({ onNavigate }: { onNavigate?: (view: string) => void } = {}) {
  const [file, setFile] = useState<File | null>(null)
  const [profile, setProfile] = useState<ImportProfile | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [sheetName, setSheetName] = useState('')
  const [tableName, setTableName] = useState('')
  const [numberFormat, setNumberFormat] = useState('pt-BR')
  const [currencyCode, setCurrencyCode] = useState('BRL')
  const [datasetType, setDatasetType] = useState<'product_ads' | 'order_items'>('product_ads')
  const [headerConfirmed, setHeaderConfirmed] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [publishMessage, setPublishMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [exportLoading, setExportLoading] = useState(false)
  const [exportError, setExportError] = useState('')
  const [knowledgeQuestion, setKnowledgeQuestion] = useState('')
  const localRuntime = useLocalRuntime()
  const knowledgeMutation = useMutation({
    mutationFn: (question: string) => api<KnowledgeAnswer>(
      '/api/v1/analytics/knowledge/query',
      { method: 'POST', body: JSON.stringify({ question }) },
    ),
  })

  const fieldOptions = datasetType === 'product_ads'
    ? [
        { key: 'date', label: 'Data do relatório', required: true },
        { key: 'clicks', label: 'Cliques', required: true },
        { key: 'impressions', label: 'Impressões', required: true },
        { key: 'spend', label: 'Gasto / custo', required: true },
        { key: 'attributed_revenue', label: 'Receita atribuída', required: true },
        { key: 'attributed_orders', label: 'Contagem de vendas atribuídas (origem)', required: true },
        { key: 'report_row_type', label: 'Tipo da linha (daily/total)', required: false },
        { key: 'direct_attributed_revenue', label: 'Receita direta', required: false },
        { key: 'direct_attributed_orders', label: 'Contagem de vendas diretas', required: false },
        { key: 'indirect_attributed_revenue', label: 'Receita indireta', required: false },
        { key: 'indirect_attributed_orders', label: 'Contagem de vendas indiretas', required: false },
        { key: 'currency_code', label: 'Moeda da linha', required: false },
        { key: 'campaign_id', label: 'ID da campanha', required: false },
        { key: 'ad_group_id', label: 'ID do grupo', required: false },
        { key: 'ad_id', label: 'ID do anúncio', required: false },
      ]
    : [
        { key: 'order_id', label: 'ID do pedido', required: true },
        { key: 'order_date', label: 'Data do pedido', required: true },
        { key: 'sku', label: 'SKU', required: false },
        { key: 'product_name', label: 'Produto', required: false },
        { key: 'quantity', label: 'Quantidade', required: true },
        { key: 'unit_price', label: 'Preço unitário', required: false },
        { key: 'total_amount', label: 'Total da linha (não total do pedido)', required: false },
        { key: 'order_item_id', label: 'ID estável do item', required: false },
        { key: 'order_status', label: 'Status do pedido', required: false },
      ]

  const previewFile = async (selected: File, nextSheet = '', nextTable = '') => {
    setLoading(true)
    setError('')
    setExportError('')
    setResult(null)
    try {
      const form = new FormData()
      form.append('file', selected)
      if (nextSheet) form.append('sheet_name', nextSheet)
      if (nextTable) form.append('table_name', nextTable)
      const nextProfile = await upload<ImportProfile>('/api/v1/imports/preview', form)
      const nextMapping: Record<string, string> = {}
      nextProfile.columns.forEach((column) => {
        if (column.suggested_field && !Object.values(nextMapping).includes(column.name)) {
          nextMapping[column.suggested_field] = column.name
        }
      })
      setFile(selected)
      setProfile(nextProfile)
      setMapping(nextMapping)
      setSheetName(nextProfile.selected_sheet ?? '')
      setTableName(nextProfile.selected_table ?? '')
      setHeaderConfirmed(selected.name.toLowerCase().endsWith('.csv') || Boolean(nextProfile.selected_table))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível ler o arquivo.')
      setProfile(null)
    } finally {
      setLoading(false)
    }
  }

  const processAds = async () => {
    if (!file) return
    setLoading(true)
    setError('')
    setExportError('')
    setResult(null)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('mapping_json', JSON.stringify(mapping))
      form.append('number_format', numberFormat)
      form.append('currency_code', currencyCode)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const endpoint = datasetType === 'product_ads'
        ? '/api/v1/imports/validate-product-ads'
        : '/api/v1/imports/validate-order-items'
      setResult(await upload<ImportResult>(endpoint, form))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível validar o arquivo.')
    } finally {
      setLoading(false)
    }
  }

  const publishBatch = async () => {
    if (!file) return
    setPublishMessage('')
    const form = new FormData()
    form.append('file', file)
    form.append('dataset_type', datasetType)
    form.append('mapping_json', JSON.stringify(mapping))
    form.append('number_format', numberFormat)
    form.append('currency_code', currencyCode)
    if (sheetName) form.append('sheet_name', sheetName)
    if (tableName) form.append('table_name', tableName)
    try {
      const body = await upload<{ batch_id?: string; rows_valid?: number; rows_quarantined?: number } | null>('/api/v1/datasets/commit', form)
      setPublishMessage(`Lote ${body?.batch_id} publicado · ${body?.rows_valid} linha(s) válida(s) · ${body?.rows_quarantined} em quarentena.`)
    } catch (error) {
      setPublishMessage(error instanceof Error ? error.message : 'Não foi possível publicar o lote.')
    }
  }

  const exportAnalysis = async () => {
    if (!file || result?.status !== 'validated') return
    setExportLoading(true)
    setExportError('')
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('dataset_type', datasetType)
      form.append('mapping_json', JSON.stringify(mapping))
      form.append('number_format', numberFormat)
      form.append('currency_code', currencyCode)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const { blob } = await download('/api/v1/imports/export-report', { body: form })
      saveBlob(blob, `dash-analytics-${datasetType}-analysis.zip`)
    } catch (requestError) {
      setExportError(requestError instanceof Error ? requestError.message : 'Não foi possível exportar a análise.')
    } finally {
      setExportLoading(false)
    }
  }

  const handleFile = (selected?: File) => {
    if (!selected) return
    void previewFile(selected)
  }

  const askKnowledge = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    knowledgeMutation.mutate(knowledgeQuestion.trim())
  }

  const availableTables = profile?.tables_by_sheet[sheetName] ?? []
  const requiredMapped = fieldOptions.filter((field) => field.required).every((field) => mapping[field.key])
  const salesAmountMapped = datasetType === 'product_ads'
    || Boolean(mapping.unit_price || mapping.total_amount)
  const canProcess = Boolean(file && profile && requiredMapped && salesAmountMapped && headerConfirmed)

  return (
    <div className="content">
      <MlReportImport onOpenQueries={onNavigate ? () => onNavigate('query') : undefined} />
      {onNavigate && (
        <section
          className="import-intro"
          style={{ marginTop: 16 }}
          aria-label="Base histórica para comparação anual YoY"
        >
          <div>
            <div className="eyebrow">Base histórica · Comparativo Anual (YoY)</div>
            <h2>Quer comparar 2025 com o período atual?</h2>
            <p>
              Use o assistente de importação histórica para enviar planilhas consolidadas de ERP (XLSX ou CSV até 60 MB, com
              filtro automático para Mercado Livre Clássico, Full e Conta 02) e gerar o plano de ação anual.
            </p>
          </div>
          <div className="import-intro-actions">
            <button type="button" className="primary-button" onClick={() => onNavigate('yoy')}>
              Abrir Comparativo Anual
            </button>
          </div>
        </section>
      )}
      <InboxPanel />
      {/* Mapeamento manual, junção de arquivos e ajuda dos catálogos só existem no backend Python. */}
      {!localRuntime && <>
      <section className="import-intro">
        <div><div className="eyebrow">OUTRAS PLANILHAS · MAPEAMENTO MANUAL</div><h2>Para outros arquivos, mapeie as colunas e revise antes de publicar</h2><p>O arquivo é lido sem alteração. Escolha um tipo suportado; campos e números são validados antes do relatório.</p></div>
        <div className="import-intro-actions">
          <label><span>Tipo de base</span><select value={datasetType} onChange={(event) => {
            const nextDataset = event.target.value as 'product_ads' | 'order_items'
            const allowedFields = new Set(nextDataset === 'product_ads'
              ? ['date', 'clicks', 'impressions', 'spend', 'attributed_revenue', 'attributed_orders', 'report_row_type', 'direct_attributed_revenue', 'direct_attributed_orders', 'indirect_attributed_revenue', 'indirect_attributed_orders', 'campaign_id', 'ad_group_id', 'ad_id', 'currency_code']
              : ['order_id', 'order_date', 'sku', 'product_name', 'quantity', 'unit_price', 'total_amount', 'order_item_id', 'order_status'])
            const nextMapping: Record<string, string> = {}
            profile?.columns.forEach((column) => {
              const field = column.suggested_field
              if (field && allowedFields.has(field) && !Object.values(nextMapping).includes(column.name)) {
                nextMapping[field] = column.name
              }
            })
            setDatasetType(nextDataset)
            setMapping(nextMapping)
            setResult(null)
          }}><option value="product_ads">Relatório Product Ads</option><option value="order_items">Itens de pedidos/vendas</option></select></label>
          <span className="local-only-badge">Sem chamadas ao Mercado Livre</span>
        </div>
      </section>
      <section className="import-flow">
        <article className="panel import-step">
          <div className="step-heading"><span>1</span><div><h3>Selecionar relatório</h3><p>CSV ou XLSX · até 10 MB e 50 mil linhas</p></div></div>
          <label className="import-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); handleFile(event.dataTransfer.files[0]) }}>
            <input
            type="file"
            accept=".csv,.xlsx"
            onChange={(event) => {
              const picked = event.target.files?.[0]
              event.target.value = '' // escolher o mesmo arquivo de novo (corrigido no Excel) precisa reler
              handleFile(picked)
            }}
          />
            <div className="upload-icon"><Upload size={24} /></div>
            <strong>{loading ? 'Lendo e perfilando arquivo...' : file?.name ?? 'Escolha ou arraste um arquivo'}</strong>
            <span>{profile ? `${profile.row_count.toLocaleString('pt-BR')} linhas · ${profile.headers.length} colunas` : 'CSV / XLSX. Não é necessário alterar os tipos no Excel.'}</span>
            {!loading && <em>Procurar arquivo</em>}
          </label>
          {profile && profile.worksheets.length > 0 && (
            <div className="source-selectors">
              <label><span>Aba</span><select value={sheetName} onChange={(event) => { setTableName(''); if (file) void previewFile(file, event.target.value) }}>{profile.worksheets.map((sheet) => <option key={sheet}>{sheet}</option>)}</select></label>
              <label><span>Tabela nomeada (opcional)</span><select value={tableName} onChange={(event) => { if (file) void previewFile(file, sheetName, event.target.value) }}><option value="">Usar intervalo da aba</option>{availableTables.map((table) => <option key={table}>{table}</option>)}</select></label>
            </div>
          )}
          {profile && file?.name.toLowerCase().endsWith('.xlsx') && !tableName && (
            <label className="header-confirm"><input type="checkbox" checked={headerConfirmed} onChange={(event) => setHeaderConfirmed(event.target.checked)} /><span>Confirmo que a primeira linha exibida abaixo contém os cabeçalhos da tabela.</span></label>
          )}
          {profile && (
            <div className="source-selectors">
          <label className="number-format-select"><span>Formato numérico do arquivo</span><select value={numberFormat} onChange={(event) => { setNumberFormat(event.target.value); setResult(null) }}><option value="pt-BR">Português (Brasil): 1.234,56</option><option value="en-US">Internacional: 1,234.56</option></select></label>
          <label className="number-format-select"><span>Moeda da origem</span><select value={currencyCode} onChange={(event) => { setCurrencyCode(event.target.value); setResult(null) }}><option value="BRL">BRL · Real</option><option value="USD">USD · Dólar</option><option value="EUR">EUR · Euro</option></select></label>
            </div>
          )}
        </article>

        <article className="panel import-step">
          <div className="step-heading"><span>2</span><div><h3>Revisar campos e amostra</h3><p>Confirme o significado das colunas; tipos inferidos são sugestões.</p></div></div>
          {!profile ? <div className="step-empty">O perfil do arquivo e a prévia aparecerão após selecioná-lo.</div> : (
            <>
              <div className="import-context">
                <span className="import-context__item">
                  Cabeçalho na linha <strong>{profile.header_row_number}</strong>
                </span>
                <span className="import-context__item">
                  Período:{' '}
                  <strong>
                    {profile.period.from && profile.period.to
                      ? `${profile.period.from} a ${profile.period.to}`
                      : 'não identificado'}
                  </strong>
                  {profile.period.source && <em> ({profile.period.source})</em>}
                </span>
                <span className="import-context__item import-context__item--muted">
                  Confira antes de importar; a origem não é alterada.
                </span>
              </div>
              <div className="column-map">
                {fieldOptions.map((field) => (
                  <label key={field.key}>
                    <span>{field.label}{field.required && <b> obrigatório</b>}</span>
                    <select value={mapping[field.key] ?? ''} onChange={(event) => { setMapping((current) => ({ ...current, [field.key]: event.target.value })); setResult(null) }}>
                      <option value="">Não mapear</option>{profile.headers.map((header) => <option key={header} value={header}>{header}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <div className="profile-table-wrap">
                <table className="profile-table"><thead><tr>{profile.columns.map((column) => <th key={column.name}>{column.name}<span>{column.inferred_type} · {Math.round(column.confidence * 100)}%</span></th>)}</tr></thead>
                  <tbody>{profile.preview.map((row, index) => <tr key={index}>{profile.headers.map((header) => <td key={header}>{String(row[header] ?? '—')}</td>)}</tr>)}</tbody>
                </table>
              </div>
              {profile.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
            </>
          )}
        </article>
      </section>

      <div className="import-action-row">
        {error && <div className="import-error" role="alert">{error}</div>}
        <button className="primary-button" disabled={!canProcess || loading} onClick={() => void processAds()}>
          <Activity size={16} /> {loading ? 'Validando...' : datasetType === 'product_ads' ? 'Validar e gerar relatório Product Ads' : 'Validar e analisar itens de pedidos'}
        </button>
      </div>

      {result && (
        <section className="panel import-outcome">
          <PanelHeader title={result.status === 'validated' ? 'Relatório validado' : 'Importação bloqueada'} subtitle={`${result.row_count} linhas · SHA-256 ${result.file_hash.slice(0, 16)}…`} action={result.reconciliation_status === 'not_applicable' ? 'Sem total de controle' : result.reconciliation_passed ? 'Reconciliação aprovada' : 'Revisar dados'} />
          {result.status === 'validated' && result.decision_highlights && (
            <section className="decision-highlights" aria-labelledby="decision-highlights-title">
              <div className="decision-highlights-heading">
                <div><h3 id="decision-highlights-title">Pontos importantes para decisão</h3><p>Observações derivadas somente dos campos validados; não presumem causalidade nem lucro.</p></div>
              </div>
              <div className="decision-highlights-grid">
                {result.decision_highlights.map((highlight) => (
                  <article className={`decision-highlight ${highlight.severity}`} key={highlight.title}>
                    <span>{highlight.severity === 'limitation' ? 'Limite' : highlight.severity === 'attention' ? 'Atenção' : 'Achado'}</span>
                    <strong>{highlight.title}</strong>
                    <p>{highlight.observation}</p>
                    <small>{highlight.decision_support}</small>
                  </article>
                ))}
              </div>
            </section>
          )}
          {result.status === 'validated' && result.metrics && datasetType === 'product_ads' && result.metrics.spend !== undefined && (
            <>
              <div className="import-metric-grid">
                <div><span>Gasto Ads</span><strong>{exactMoney(result.metrics.spend)}</strong></div>
                <div><span>Receita atribuída</span><strong>{exactMoney(result.metrics.attributed_revenue ?? '0')}</strong></div>
                <div><span>ACOS recalculado</span><strong>{result.metrics.acos_percent == null ? '—' : `${exactDecimal(result.metrics.acos_percent, 2)}%`}</strong></div>
                <div><span>ROAS recalculado</span><strong>{result.metrics.roas == null ? '—' : `${exactDecimal(result.metrics.roas, 2)}x`}</strong></div>
                <div><span>Cliques / impressões</span><strong>{(result.metrics.clicks ?? 0).toLocaleString('pt-BR')} / {(result.metrics.impressions ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Contagem atribuída</span><strong>{(result.metrics.attributed_orders ?? 0).toLocaleString('pt-BR')}</strong></div>
              </div>
              <div className="import-lineage"><strong>Grão identificado:</strong> {result.grain} · <strong>Cobertura:</strong> {result.coverage} · {result.daily_rows} linhas diárias e {result.control_rows} linha(s) de controle.</div>
            </>
          )}
          {result.status === 'validated' && result.metrics?.line_revenue !== undefined && (
            <>
              <div className="import-metric-grid">
                <div><span>Valor somado das linhas</span><strong>{exactMoney(result.metrics.line_revenue)}</strong></div>
                <div><span>Pedidos distintos</span><strong>{(result.metrics.order_count ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Itens / linhas</span><strong>{(result.metrics.line_count ?? 0).toLocaleString('pt-BR')}</strong></div>
                <div><span>Quantidade</span><strong>{exactDecimal(result.metrics.quantity ?? '0', 2)}</strong></div>
                <div><span>Período da base</span><strong>{result.period?.from ?? '—'} a {result.period?.to ?? '—'}</strong></div>
                <div><span>Linhas sem SKU</span><strong>{(result.metrics.missing_sku_rows ?? 0).toLocaleString('pt-BR')}</strong></div>
              </div>
              {result.top_skus && result.top_skus.length > 0 && <div className="table-wrap import-result-table"><table><thead><tr><th>SKU</th><th>Pedidos</th><th>Quantidade</th><th>Valor das linhas</th></tr></thead><tbody>{result.top_skus.map((row, index) => <tr key={`${row.sku}-${index}`}><td>{row.sku ?? 'Sem SKU'}</td><td>{row.order_count}</td><td>{exactDecimal(row.quantity, 2)}</td><td>{exactMoney(row.line_revenue)}</td></tr>)}</tbody></table></div>}
            </>
          )}
          {result.errors && result.errors.length > 0 && <div className="import-errors-list">{result.errors.map((rowError, index) => <div key={`${rowError.row_number}-${index}`}>Linha {rowError.row_number}{rowError.field ? ` · ${rowError.field}` : ''}: {rowError.message}</div>)}{result.errors_truncated && <span>Exibindo os primeiros 200 erros.</span>}</div>}
          {result.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          {result.status === 'validated' && (
            <div className="analysis-export-panel">
              <div><strong>Leve o resultado para a tomada de decisão</strong><span>O pacote contém resumo, dados normalizados, série temporal, pontos de decisão e proveniência.</span></div>
              <div className="analysis-export-buttons">
                <button className="secondary-button" onClick={() => void publishBatch()}><Upload size={14} /> Publicar lote validado</button>
                <button className="secondary-button" onClick={() => window.print()}><Printer size={14} /> Salvar relatório em PDF</button>
                <button className="primary-button" disabled={exportLoading} onClick={() => void exportAnalysis()}>
                  <Download size={14} /> {exportLoading ? 'Preparando arquivos...' : 'Baixar dados analisados'}
                </button>
              </div>
            </div>
          )}
          {publishMessage && <div className="import-warning" role="status">{publishMessage}</div>}
          {exportError && <div className="import-error" role="alert">{exportError}</div>}
          <div className="not-persisted-notice">A prévia não altera o modelo analítico. Publicar o lote grava os fatos normalizados no SQLite local com hash, quarentena e possibilidade de rollback; a integração desses fatos aos dashboards é a próxima etapa.</div>
        </section>
      )}

      <SkuCostAnalysisPanel />
      <CombineFilesPanel />

      <section className="panel knowledge-panel" aria-labelledby="knowledge-title">
        <div className="knowledge-heading">
          <div className="upload-icon"><Sparkles size={20} /></div>
          <div>
            <h3 id="knowledge-title">Ajuda fundamentada</h3>
            <p>Consulte definições, fórmulas e limites dos catálogos aprovados do projeto.</p>
          </div>
        </div>
        <form className="knowledge-form" onSubmit={askKnowledge}>
          <input
            aria-label="Pergunta sobre métricas ou análises"
            maxLength={500}
            value={knowledgeQuestion}
            onChange={(event) => setKnowledgeQuestion(event.target.value)}
            placeholder="Ex.: Como interpretar ACOS e ROAS?"
          />
          <button className="primary-button" disabled={knowledgeMutation.isPending || knowledgeQuestion.trim().length < 3}>
            <Sparkles size={15} />{knowledgeMutation.isPending ? 'Consultando...' : 'Consultar catálogos'}
          </button>
        </form>
        <p className="knowledge-boundary">Busca local com fontes citadas. Não envia arquivos a serviços externos nem calcula/substitui os resultados do pipeline.</p>
        {knowledgeMutation.error && <div className="knowledge-error" role="alert">{knowledgeMutation.error.message}</div>}
        {knowledgeMutation.data && (
          <div className="knowledge-answer" role="status">
            <strong>{knowledgeMutation.data.status === 'grounded' ? 'Resposta baseada em fontes' : 'Contexto insuficiente'}</strong>
            <p>{knowledgeMutation.data.answer}</p>
            {knowledgeMutation.data.sources.length > 0 && (
              <details>
                <summary>Fontes recuperadas ({knowledgeMutation.data.sources.length})</summary>
                <ul>
                  {knowledgeMutation.data.sources.map((source) => (
                    <li key={source.source_id}>
                      <strong>{source.title}</strong>
                      <span>{source.source_path}</span>
                      <p>{source.excerpt}</p>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </section>
      </>}
    </div>
  )
}

export function SpreadsheetSourcePicker({
  title,
  source,
  onChange,
  onError,
}: {
  title: string
  source: JoinSource
  onChange: (source: JoinSource) => void
  onError: (message: string) => void
}) {
  const [loading, setLoading] = useState(false)

  const inspectFile = async (file: File, sheetName = '', tableName = '') => {
    onError('')
    onChange({ ...source, file, profile: null, sheetName, tableName, key: '' })
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      if (sheetName) form.append('sheet_name', sheetName)
      if (tableName) form.append('table_name', tableName)
      const profile = await upload<ImportProfile>('/api/v1/imports/preview', form)
      const stableFieldPriority = ['sku', 'seller_sku', 'order_id', 'order_item_id', 'ad_id', 'campaign_id']
      const key = stableFieldPriority
        .map((field) => profile.columns.find((column) =>
          column.suggested_field === field && column.is_identifier && !column.sensitive,
        )?.name)
        .find((column): column is string => Boolean(column))
        ?? profile.columns.find((column) => column.is_identifier && !column.sensitive)?.name
        ?? ''
      onChange({
        ...source,
        file,
        profile,
        sheetName: profile.selected_sheet ?? '',
        tableName: profile.selected_table ?? '',
        key,
        headerConfirmed: file.name.toLowerCase().endsWith('.csv') || Boolean(profile.selected_table),
      })
    } catch (requestError) {
      onChange({ ...source, file, profile: null, sheetName, tableName, key: '', headerConfirmed: false })
      onError(requestError instanceof Error ? requestError.message : 'Não foi possível ler esta base.')
    } finally {
      setLoading(false)
    }
  }

  const availableTables = source.profile?.tables_by_sheet[source.sheetName] ?? []
  const selectedKey = source.profile?.columns.find((column) => column.name === source.key)
  const needsHeaderConfirmation = Boolean(
    source.profile && source.file?.name.toLowerCase().endsWith('.xlsx') && !source.tableName,
  )

  return (
    <article className="panel combine-source">
      <div className="step-heading">
        <span>{title === 'Base A' ? 'A' : 'B'}</span>
        <div><h3>{title}</h3><p>CSV/XLSX · até 10 MB e 50 mil linhas</p></div>
      </div>
      <label className="combine-file-input">
        <span>Selecionar arquivo</span>
        <input
          type="file"
          accept=".csv,.xlsx"
          onChange={(event) => {
            const file = event.target.files?.[0]
            // O nome mostrado vem do estado; esvaziar o campo faz escolher o mesmo arquivo de novo (já corrigido) reler.
            event.target.value = ''
            if (file) void inspectFile(file)
          }}
        />
        <strong>{loading ? 'Perfilando base...' : source.file?.name ?? 'Escolher CSV ou XLSX'}</strong>
      </label>
      {source.profile && source.file && (
        <>
          {source.profile.worksheets.length > 0 && (
            <div className="combine-source-selectors">
              <label><span>Aba</span>
                <select
                  value={source.sheetName}
                  onChange={(event) => {
                    if (source.file) void inspectFile(source.file, event.target.value)
                  }}
                >
                  {source.profile.worksheets.map((sheet) => <option key={sheet}>{sheet}</option>)}
                </select>
              </label>
              <label><span>Tabela nomeada</span>
                <select
                  value={source.tableName}
                  onChange={(event) => {
                    if (source.file) void inspectFile(source.file, source.sheetName, event.target.value)
                  }}
                >
                  <option value="">Intervalo da aba</option>
                  {availableTables.map((table) => <option key={table}>{table}</option>)}
                </select>
              </label>
            </div>
          )}
          <label className="combine-control">
            <span>Coluna de chave estável</span>
            <select
              value={source.key}
              onChange={(event) => onChange({ ...source, key: event.target.value })}
            >
              <option value="">Selecione uma chave</option>
              {source.profile.columns.map((column) => (
                column.is_identifier && !column.sensitive
                  ? <option key={column.name} value={column.name}>{column.name} · {column.inferred_type}</option>
                  : null
              ))}
            </select>
          </label>
          <label className="combine-control">
            <span>Formato numérico desta base</span>
            <select
              value={source.numberFormat}
              onChange={(event) => onChange({ ...source, numberFormat: event.target.value as JoinSource['numberFormat'] })}
            >
              <option value="pt-BR">Português (Brasil): 1.234,56</option>
              <option value="en-US">Internacional: 1,234.56</option>
            </select>
          </label>
          <div className="combine-profile-summary">
            {source.profile.row_count.toLocaleString('pt-BR')} linhas · {source.profile.headers.length} colunas
            {selectedKey && <span> · Chave: {selectedKey.name} ({selectedKey.distinct_count} valores distintos)</span>}
          </div>
          {needsHeaderConfirmation && (
            <label className="header-confirm">
              <input
                type="checkbox"
                checked={source.headerConfirmed}
                onChange={(event) => onChange({ ...source, headerConfirmed: event.target.checked })}
              />
              <span>Confirmo que a primeira linha da amostra contém os cabeçalhos.</span>
            </label>
          )}
          <div className="profile-table-wrap combine-profile-preview">
            <table className="profile-table">
              <thead><tr>{source.profile.headers.slice(0, 6).map((header) => <th key={header}>{header}</th>)}</tr></thead>
              <tbody>{source.profile.preview.slice(0, 3).map((row, index) => (
                <tr key={index}>{source.profile?.headers.slice(0, 6).map((header) => (
                  <td key={header}>{String(row[header] ?? '—')}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </article>
  )
}

export function CombineFilesPanel() {
  const emptySource = (): JoinSource => ({
    file: null,
    profile: null,
    sheetName: '',
    tableName: '',
    key: '',
    numberFormat: 'pt-BR',
    headerConfirmed: false,
  })
  const [left, setLeft] = useState<JoinSource>(emptySource)
  const [right, setRight] = useState<JoinSource>(emptySource)
  const [cardinality, setCardinality] = useState<CombinePreview['relationship']['cardinality']>('many_to_one')
  const [sameSourceConfirmed, setSameSourceConfirmed] = useState(false)
  const [relationshipConfirmed, setRelationshipConfirmed] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const mutation = useMutation({
    mutationFn: async () => {
      if (!left.file || !right.file || !left.key || !right.key) {
        throw new Error('Selecione as duas bases e uma chave para cada arquivo.')
      }
      const form = new FormData()
      form.append('left_file', left.file)
      form.append('right_file', right.file)
      form.append('left_key', left.key)
      form.append('right_key', right.key)
      form.append('cardinality', cardinality)
      form.append('same_source_confirmed', String(sameSourceConfirmed))
      form.append('relationship_confirmed', String(relationshipConfirmed))
      form.append('left_number_format', left.numberFormat)
      form.append('right_number_format', right.numberFormat)
      if (left.sheetName) form.append('left_sheet_name', left.sheetName)
      if (left.tableName) form.append('left_table_name', left.tableName)
      if (right.sheetName) form.append('right_sheet_name', right.sheetName)
      if (right.tableName) form.append('right_table_name', right.tableName)
      return upload<CombinePreview>('/api/v1/imports/combine-preview', form)
    },
  })
  const canCombine = Boolean(
    left.file && left.profile && left.key && right.file && right.profile && right.key
      && sameSourceConfirmed && relationshipConfirmed
      && (!left.file.name.toLowerCase().endsWith('.xlsx') || left.tableName || left.headerConfirmed)
      && (!right.file.name.toLowerCase().endsWith('.xlsx') || right.tableName || right.headerConfirmed),
  )
  const updateLeft = (source: JoinSource) => {
    const sourceChanged = left.file !== source.file
      || left.sheetName !== source.sheetName
      || left.tableName !== source.tableName
    const relationshipChanged = sourceChanged || left.key !== source.key
    setLeft(source)
    if (sourceChanged) setSameSourceConfirmed(false)
    if (relationshipChanged) setRelationshipConfirmed(false)
    mutation.reset()
    setUploadError('')
  }
  const updateRight = (source: JoinSource) => {
    const sourceChanged = right.file !== source.file
      || right.sheetName !== source.sheetName
      || right.tableName !== source.tableName
    const relationshipChanged = sourceChanged || right.key !== source.key
    setRight(source)
    if (sourceChanged) setSameSourceConfirmed(false)
    if (relationshipChanged) setRelationshipConfirmed(false)
    mutation.reset()
    setUploadError('')
  }
  const updateCardinality = (value: CombinePreview['relationship']['cardinality']) => {
    setCardinality(value)
    setRelationshipConfirmed(false)
    mutation.reset()
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUploadError('')
    mutation.mutate()
  }
  const errorMessage = uploadError || (mutation.error instanceof Error ? mutation.error.message : '')
  const preview = mutation.data

  return (
    <section className="panel combine-panel" aria-labelledby="combine-title">
      <div className="combine-header">
        <div>
          <div className="eyebrow">PREPARAÇÃO PYTHON + SQL</div>
          <h3 id="combine-title">Combinar duas bases exportadas</h3>
          <p>Relacione arquivos do mesmo perfil por uma chave confirmada e gere uma prévia tabular em DuckDB.</p>
        </div>
        <span className="local-only-badge">Somente em memória</span>
      </div>
      <div className="combine-sources">
        <SpreadsheetSourcePicker
          title="Base A"
          source={left}
          onChange={updateLeft}
          onError={setUploadError}
        />
        <SpreadsheetSourcePicker
          title="Base B"
          source={right}
          onChange={updateRight}
          onError={setUploadError}
        />
      </div>
      <form onSubmit={submit}>
        <div className="combine-settings">
          <label className="combine-control">
            <span>Cardinalidade esperada</span>
            <select
              value={cardinality}
              onChange={(event) => updateCardinality(event.target.value as CombinePreview['relationship']['cardinality'])}
            >
              <option value="one_to_one">1:1 · chave única nos dois arquivos</option>
              <option value="many_to_one">N:1 · Base A repete; Base B é única</option>
              <option value="one_to_many">1:N · Base A é única; Base B repete</option>
            </select>
          </label>
          <div className="combine-confirmations">
            <label><input type="checkbox" checked={sameSourceConfirmed} onChange={(event) => { setSameSourceConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que ambas as bases pertencem ao mesmo vendedor, site e perfil operacional.</span>
            </label>
            <label><input type="checkbox" checked={relationshipConfirmed} onChange={(event) => { setRelationshipConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que as chaves selecionadas identificam a mesma entidade nos dois arquivos.</span>
            </label>
          </div>
        </div>
        <p className="combine-policy">A junção exata preserva registros sem correspondência. Relações N:N são bloqueadas; não há fuzzy join nem soma automática entre grãos diferentes.</p>
        {errorMessage && <div className="combine-error" role="alert">{errorMessage}</div>}
        <div className="combine-submit">
          <button className="primary-button" disabled={!canCombine || mutation.isPending}>
            <Activity size={15} />{mutation.isPending ? 'Preparando em SQL...' : 'Combinar e validar relação'}
          </button>
        </div>
      </form>
      {preview && (
        <div className="combine-result" role="status">
          <div className="combine-result-heading">
            <div><h4>DataFrame temporário preparado · {preview.query_engine}</h4><p>Grão resultante: {preview.relationship.grain}</p></div>
            <strong>{preview.dataframe.row_count.toLocaleString('pt-BR')} linhas</strong>
          </div>
          <div className="combine-reconciliation">
            <span>{preview.reconciliation.matched_rows.toLocaleString('pt-BR')} correspondências</span>
            <span>{preview.reconciliation.unmatched_left_rows.toLocaleString('pt-BR')} sem par na Base A</span>
            <span>{preview.reconciliation.unmatched_right_rows.toLocaleString('pt-BR')} sem par na Base B</span>
            <span>{preview.reconciliation.passed ? 'Reconciliação aprovada' : 'Revisar reconciliação'}</span>
          </div>
          <div className="profile-table-wrap combine-output-table">
            <table className="profile-table">
              <thead><tr>{preview.dataframe.columns.map((column) => (
                <th key={column.name} title={column.original_name ?? column.name}>
                  {column.name}<span>{column.data_type}{column.redacted ? ' · redigido' : ''}</span>
                </th>
              ))}</tr></thead>
              <tbody>{preview.dataframe.preview_rows.map((row, index) => (
                <tr key={index}>{preview.dataframe.columns.map((column) => (
                  <td key={column.name}>{String(row[column.name] ?? '—')}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
          {preview.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          <div className="not-persisted-notice">Prévia limitada a {preview.dataframe.preview_limit} linhas. O DataFrame é descartado ao final da requisição; ainda não há publicação ou consulta posterior em banco persistente.</div>
        </div>
      )}
    </section>
  )
}

export function SkuCostAnalysisPanel() {
  const emptySource = (): JoinSource => ({
    file: null,
    profile: null,
    sheetName: '',
    tableName: '',
    key: '',
    numberFormat: 'pt-BR',
    headerConfirmed: false,
  })
  const salesFields: MappingField[] = [
    { key: 'order_id', label: 'ID do pedido', required: true },
    { key: 'order_date', label: 'Data do pedido', required: true },
    { key: 'sku', label: 'SKU exato', required: true },
    { key: 'quantity', label: 'Quantidade', required: true },
    { key: 'order_item_id', label: 'ID do item (se houver)' },
    { key: 'order_status', label: 'Status do pedido (se houver)' },
    { key: 'currency_code', label: 'Moeda na linha (se houver)' },
  ]
  const costFields: MappingField[] = [
    { key: 'sku', label: 'SKU exato', required: true },
    { key: 'valid_from', label: 'Custo vigente desde', required: true },
    { key: 'cogs', label: 'Custo unitário (COGS)', required: true },
    { key: 'product_name', label: 'Nome do produto (opcional)' },
    { key: 'currency_code', label: 'Moeda na linha (se houver)' },
  ]
  const [sales, setSales] = useState<JoinSource>(emptySource)
  const [costs, setCosts] = useState<JoinSource>(emptySource)
  const [salesMapping, setSalesMapping] = useState<Record<string, string>>({})
  const [costsMapping, setCostsMapping] = useState<Record<string, string>>({})
  const [salesValueField, setSalesValueField] = useState<'unit_price' | 'total_amount'>('unit_price')
  const [currencyCode, setCurrencyCode] = useState('BRL')
  const [sameProfileConfirmed, setSameProfileConfirmed] = useState(false)
  const [skuRelationshipConfirmed, setSkuRelationshipConfirmed] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const mutation = useMutation({
    mutationFn: async () => {
      if (!sales.file || !costs.file) throw new Error('Selecione os arquivos de vendas e de custos.')
      const salesValueMapping = { ...salesMapping }
      delete salesValueMapping.unit_price
      delete salesValueMapping.total_amount
      salesValueMapping[salesValueField] = salesMapping[salesValueField] ?? ''
      const form = new FormData()
      form.append('sales_file', sales.file)
      form.append('costs_file', costs.file)
      form.append('sales_mapping_json', JSON.stringify(salesValueMapping))
      form.append('costs_mapping_json', JSON.stringify(costsMapping))
      form.append('sales_number_format', sales.numberFormat)
      form.append('costs_number_format', costs.numberFormat)
      form.append('currency_code', currencyCode)
      if (sales.sheetName) form.append('sales_sheet_name', sales.sheetName)
      if (sales.tableName) form.append('sales_table_name', sales.tableName)
      if (costs.sheetName) form.append('costs_sheet_name', costs.sheetName)
      if (costs.tableName) form.append('costs_table_name', costs.tableName)
      return upload<SkuCostPreview>('/api/v1/imports/sku-cost-preview', form)
    },
  })
  const updateSales = (source: JoinSource) => {
    if (source.profile && source.profile !== sales.profile) {
      const suggestions = suggestedFieldMapping(source.profile, [
        ...salesFields,
        { key: 'unit_price', label: 'Preço unitário' },
        { key: 'total_amount', label: 'Valor total da linha' },
      ])
      const nextValueField = suggestions.total_amount ? 'total_amount' : 'unit_price'
      setSalesMapping(suggestions)
      setSalesValueField(nextValueField)
    }
    const sourceChanged = source.file !== sales.file
      || source.sheetName !== sales.sheetName
      || source.tableName !== sales.tableName
    if (sourceChanged) {
      setSameProfileConfirmed(false)
      setSkuRelationshipConfirmed(false)
    }
    setSales(source)
    mutation.reset()
    setUploadError('')
  }
  const updateCosts = (source: JoinSource) => {
    if (source.profile && source.profile !== costs.profile) {
      setCostsMapping(suggestedFieldMapping(source.profile, costFields))
    }
    const sourceChanged = source.file !== costs.file
      || source.sheetName !== costs.sheetName
      || source.tableName !== costs.tableName
    if (sourceChanged) {
      setSameProfileConfirmed(false)
      setSkuRelationshipConfirmed(false)
    }
    setCosts(source)
    mutation.reset()
    setUploadError('')
  }
  const validSpreadsheetSelection = (source: JoinSource) => Boolean(
    source.profile && source.file
      && (!source.file.name.toLowerCase().endsWith('.xlsx') || source.tableName || source.headerConfirmed),
  )
  const requiredSalesMapped = ['order_id', 'order_date', 'sku', 'quantity', salesValueField]
    .every((field) => salesMapping[field])
  const requiredCostsMapped = ['sku', 'valid_from', 'cogs'].every((field) => costsMapping[field])
  const canAnalyze = Boolean(
    validSpreadsheetSelection(sales) && validSpreadsheetSelection(costs)
      && requiredSalesMapped && requiredCostsMapped
      && sameProfileConfirmed && skuRelationshipConfirmed,
  )
  const updateSalesMapping = (mapping: Record<string, string>) => {
    if (mapping.sku !== salesMapping.sku) setSkuRelationshipConfirmed(false)
    setSalesMapping(mapping)
    mutation.reset()
  }
  const updateCostsMapping = (mapping: Record<string, string>) => {
    if (mapping.sku !== costsMapping.sku) setSkuRelationshipConfirmed(false)
    setCostsMapping(mapping)
    mutation.reset()
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUploadError('')
    mutation.mutate()
  }
  const result = mutation.data
  const errorMessage = uploadError || (mutation.error instanceof Error ? mutation.error.message : '')

  return (
    <section className="panel combine-panel sku-cost-panel" aria-labelledby="sku-cost-title">
      <div className="combine-header">
        <div>
          <div className="eyebrow">TESTE COM DADOS DO VENDEDOR · SEM VÍNCULO</div>
          <h3 id="sku-cost-title">Vendas por SKU com histórico de COGS</h3>
          <p>Relacione duas planilhas por SKU exato e aplique o último custo vigente na data de cada pedido.</p>
        </div>
        <span className="local-only-badge">Sem API · Sem persistência</span>
      </div>
      <div className="combine-sources">
        <div>
          <SpreadsheetSourcePicker title="Vendas" source={sales} onChange={updateSales} onError={setUploadError} />
          {sales.profile && (
            <div className="sku-cost-mapping">
              <label className="combine-control">
                <span>Valor informado por item</span>
                <select
                  value={salesValueField}
                  onChange={(event) => {
                    setSalesValueField(event.target.value as 'unit_price' | 'total_amount')
                    mutation.reset()
                  }}
                >
                  <option value="unit_price">Preço unitário × quantidade</option>
                  <option value="total_amount">Valor total da linha</option>
                </select>
              </label>
              <ColumnMappingEditor
                profile={sales.profile}
                fields={[...salesFields, {
                  key: salesValueField,
                  label: salesValueField === 'unit_price' ? 'Preço unitário' : 'Valor total da linha',
                  required: true,
                }]}
                mapping={salesMapping}
                onChange={updateSalesMapping}
              />
            </div>
          )}
        </div>
        <div>
          <SpreadsheetSourcePicker title="Histórico de custos" source={costs} onChange={updateCosts} onError={setUploadError} />
          {costs.profile && (
            <div className="sku-cost-mapping">
              <ColumnMappingEditor
                profile={costs.profile}
                fields={costFields}
                mapping={costsMapping}
                onChange={updateCostsMapping}
              />
            </div>
          )}
        </div>
      </div>
      <form onSubmit={submit}>
        <div className="combine-settings">
          <label className="combine-control">
            <span>Moeda declarada para os dois arquivos</span>
            <select value={currencyCode} onChange={(event) => {
              setCurrencyCode(event.target.value)
              setSameProfileConfirmed(false)
              mutation.reset()
            }}>
              <option value="BRL">BRL · Real</option>
              <option value="USD">USD · Dólar</option>
              <option value="EUR">EUR · Euro</option>
            </select>
          </label>
          <div className="combine-confirmations">
            <label>
              <input type="checkbox" checked={sameProfileConfirmed} onChange={(event) => { setSameProfileConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que as duas bases pertencem ao mesmo vendedor, site, perfil e moeda.</span>
            </label>
            <label>
              <input type="checkbox" checked={skuRelationshipConfirmed} onChange={(event) => { setSkuRelationshipConfirmed(event.target.checked); mutation.reset() }} />
              <span>Confirmo que os SKUs são chaves exatas equivalentes nas duas bases; não usar título como vínculo.</span>
            </label>
          </div>
        </div>
        <p className="combine-policy">A análise preserva status, não filtra cancelamentos/devoluções e não deduz tarifas, frete, impostos ou Ads. O resultado após COGS não é margem nem lucro.</p>
        {errorMessage && <div className="combine-error" role="alert">{errorMessage}</div>}
        <div className="combine-submit">
          <button className="primary-button" disabled={!canAnalyze || mutation.isPending}>
            <Activity size={15} />{mutation.isPending ? 'Analisando arquivos...' : 'Validar e analisar cobertura por SKU'}
          </button>
        </div>
      </form>
      {result && (
        <div className="combine-result" role="status">
          <div className="combine-result-heading">
            <div>
              <h4>{result.status === 'validated' ? 'Prévia por SKU validada' : 'Arquivos precisam de correção'}</h4>
              <p>
                {result.currency_code ?? currencyCode} · período {result.period?.from ?? '—'} a {result.period?.to ?? '—'}
                {' · '}vendas: {result.lineage?.sales_file_name ?? sales.file?.name ?? 'arquivo local'}
                {' · '}custos: {result.lineage?.costs_file_name ?? costs.file?.name ?? 'arquivo local'}
                {' · '}somente leitura
              </p>
            </div>
            {result.cost_coverage_status && <strong>Cobertura COGS: {result.cost_coverage_status}</strong>}
          </div>
          {result.metrics && (
            <div className="combine-reconciliation sku-cost-metrics">
              <span>{result.metrics.line_count.toLocaleString('pt-BR')} linhas · {result.metrics.order_count.toLocaleString('pt-BR')} pedidos</span>
              <span>Valor bruto das linhas: {result.metrics.gross_line_amount ? exactMoney(result.metrics.gross_line_amount) : '—'}</span>
              <span>COGS em linhas mapeadas: {result.metrics.cogs_amount_on_costed_lines ? exactMoney(result.metrics.cogs_amount_on_costed_lines) : '—'}</span>
              <span>Valor − COGS (parcial): {result.metrics.line_amount_after_cogs_on_costed_lines ? exactMoney(result.metrics.line_amount_after_cogs_on_costed_lines) : '—'}</span>
              <span>Linhas sem SKU: {result.metrics.unmatched_sku_rows}</span>
              <span>Sem custo vigente: {result.metrics.missing_effective_cost_rows}</span>
            </div>
          )}
          {result.decision_highlights?.map((highlight) => (
            <article className={`decision-highlight ${highlight.severity}`} key={highlight.title}>
              <span>{highlight.severity === 'limitation' ? 'Limite' : highlight.severity === 'attention' ? 'Atenção' : 'Achado'}</span>
              <strong>{highlight.title}</strong>
              <p>{highlight.observation}</p>
              <small>{highlight.decision_support}</small>
            </article>
          ))}
          {result.top_skus && result.top_skus.length > 0 && (
            <div className="table-wrap import-result-table">
              <table>
                <thead><tr><th>SKU exato</th><th>Pedidos</th><th>Unidades</th><th>Valor bruto</th><th>Linhas com custo</th><th>COGS</th><th>Valor − COGS</th></tr></thead>
                <tbody>{result.top_skus.slice(0, 20).map((row, index) => (
                  <tr key={`${row.sku ?? 'sem-sku'}-${index}`}>
                    <td>{row.sku ?? 'Sem SKU'}</td>
                    <td>{row.order_count}</td>
                    <td>{row.quantity ? exactDecimal(row.quantity, 2) : '—'}</td>
                    <td>{row.gross_line_amount ? exactMoney(row.gross_line_amount) : '—'}</td>
                    <td>{row.costed_line_count}/{row.line_count}</td>
                    <td>{row.cogs_amount ? exactMoney(row.cogs_amount) : '—'}</td>
                    <td>{row.line_amount_after_cogs ? exactMoney(row.line_amount_after_cogs) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {result.errors?.map((rowError, index) => (
            <div className="import-warning" key={`${rowError.row_number}-${index}`}>
              Linha {rowError.row_number}{rowError.field ? ` · ${rowError.field}` : ''}: {rowError.message}
            </div>
          ))}
          {result.errors_truncated && <div className="import-warning">Exibindo os primeiros 200 erros.</div>}
          {result.warnings.map((warning) => <div className="import-warning" key={warning}>{warning}</div>)}
          <div className="not-persisted-notice">Prévia limitada aos 20 SKUs de maior valor bruto; o pacote completo ainda não é salvo nem publicado. Os arquivos originais permanecem inalterados.</div>
        </div>
      )}
    </section>
  )
}
