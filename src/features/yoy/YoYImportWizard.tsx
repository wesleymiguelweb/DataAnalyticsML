import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, UploadCloud, X } from 'lucide-react'
import { toast } from 'sonner'
import { upload } from '../../lib/api'
import { formatDate, formatInteger, formatMoney } from '../../lib/format'
import { Button } from '../../design-system/Button'
import { Callout } from '../../design-system/primitives'
import {
  COLUMN_FIELD_LABELS,
  type HistoricalColumnKey,
  type HistoricalColumnMapping,
  type HistoricalInspectResult,
  type HistoricalPreviewResult,
} from './types'
import './YoYCentral.css'

type Step = 1 | 2 | 3 | 4

const MAPPING_ORDER: HistoricalColumnKey[] = [
  'order_id',
  'date',
  'channel',
  'sku',
  'ean',
  'brand',
  'description',
  'qty',
  'unit_price',
  'total',
]

export function YoYImportWizard({
  open,
  onClose,
  onCommitted,
}: {
  open: boolean
  onClose: () => void
  onCommitted: () => void
}) {
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [step, setStep] = useState<Step>(1)
  const [file, setFile] = useState<File | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inspect, setInspect] = useState<HistoricalInspectResult | null>(null)
  const [sheetName, setSheetName] = useState<string>('')
  const [mapping, setMapping] = useState<HistoricalColumnMapping | null>(null)
  const [replaceYear, setReplaceYear] = useState(true)
  const [preview, setPreview] = useState<HistoricalPreviewResult | null>(null)
  const [committedSummary, setCommittedSummary] = useState<HistoricalPreviewResult | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const resetAll = () => {
    setStep(1)
    setFile(null)
    setLoading(false)
    setError(null)
    setInspect(null)
    setSheetName('')
    setMapping(null)
    setPreview(null)
    setCommittedSummary(null)
  }

  const handleClose = () => {
    resetAll()
    onClose()
  }

  const activeSheet = inspect?.sheets.find((s) => s.name === sheetName) ?? inspect?.sheets[0] ?? null

  const handleFileSelected = async (selected: File | null) => {
    if (!selected) return
    setFile(selected)
    setError(null)
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', selected)
      const res = await upload<HistoricalInspectResult>('/api/v1/yoy/import/inspect', form)
      setInspect(res)
      const recName = res.recommendedSheet
      setSheetName(recName)
      const recSheet = res.sheets.find((s) => s.name === recName) ?? res.sheets[0]
      if (recSheet) setMapping({ ...recSheet.suggestedMapping })
      setStep(2)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ler o arquivo.')
    } finally {
      setLoading(false)
    }
  }

  const handleSelectSheet = (name: string) => {
    setSheetName(name)
    const found = inspect?.sheets.find((s) => s.name === name)
    if (found) setMapping({ ...found.suggestedMapping })
    setPreview(null)
  }

  const handlePreview = async () => {
    if (!file || !sheetName) return
    setError(null)
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append(
        'options',
        JSON.stringify({
          sheetName,
          headerRow: activeSheet?.headerRow ?? null,
          mapping,
          replaceYear,
        }),
      )
      const res = await upload<HistoricalPreviewResult>('/api/v1/yoy/import/preview', form)
      setPreview(res)
      setStep(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao pré-visualizar dados da planilha.')
    } finally {
      setLoading(false)
    }
  }

  const handleCommit = async () => {
    if (!file || !sheetName) return
    setError(null)
    setLoading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append(
        'options',
        JSON.stringify({
          sheetName,
          headerRow: activeSheet?.headerRow ?? null,
          mapping,
          replaceYear,
        }),
      )
      const res = await upload<{ preview: HistoricalPreviewResult }>('/api/v1/yoy/import/commit', form)
      setCommittedSummary(res.preview)
      setStep(4)
      toast.success(`Base histórica ${res.preview.year} gravada com sucesso (${formatInteger(res.preview.rowsValidMl)} linhas ML).`)
      onCommitted()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao gravar base histórica.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div
      className="yoy-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="yoy-wizard-title"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) handleClose()
      }}
    >
      <div className="yoy-modal">
        <div className="yoy-modal__head">
          <div>
            <h2 id="yoy-wizard-title" className="yoy-modal__title">Importar base histórica de vendas</h2>
            <div className="yoy-steps" aria-label="Etapas da importação">
              <span className={`yoy-steps__item ${step === 1 ? 'is-active' : ''}`}>1. Arquivo</span>
              <span aria-hidden="true">·</span>
              <span className={`yoy-steps__item ${step === 2 ? 'is-active' : ''}`}>2. Aba e colunas</span>
              <span aria-hidden="true">·</span>
              <span className={`yoy-steps__item ${step === 3 ? 'is-active' : ''}`}>3. Validação e vínculo</span>
              <span aria-hidden="true">·</span>
              <span className={`yoy-steps__item ${step === 4 ? 'is-active' : ''}`}>4. Concluído</span>
            </div>
          </div>
          <button type="button" className="secondary-button" onClick={handleClose} aria-label="Fechar assistente">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="yoy-modal__body">
          {error && <Callout tone="negative" title="Erro na importação">{error}</Callout>}

          {step === 1 && (
            <>
              <p className="yoy-note">
                Envie sua planilha consolidada do ano anterior (XLSX ou CSV, até 60 MB). Mesmo arquivos Excel renomeados com
                extensão <strong>.csv</strong> são detectados pela assinatura binária. Apenas os canais Mercado Livre
                (fora do Full, Meli Full e conta 02) entram na base comparativa YoY.
              </p>
              <button
                type="button"
                className="yoy-dropzone"
                onClick={() => fileRef.current?.click()}
                disabled={loading}
              >
                <UploadCloud size={28} aria-hidden="true" />
                <strong>{loading ? 'Inspecionando abas e colunas...' : 'Clique para selecionar a planilha histórica'}</strong>
                <span style={{ fontSize: 12, color: 'var(--ds-text-muted)' }}>
                  Ex.: Base de Vendas 2025 (.xlsx ou .csv) · leitura por streaming segura
                </span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="sr-only"
                onChange={(ev) => void handleFileSelected(ev.target.files?.[0] ?? null)}
              />
            </>
          )}

          {step === 2 && inspect && activeSheet && mapping && (
            <>
              <div className="yoy-note">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <FileSpreadsheet size={16} aria-hidden="true" />
                  <strong>{inspect.fileName}</strong>
                  <span>·</span>
                  <span>{(inspect.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB</span>
                  <span>·</span>
                  <span>Formato real: {inspect.detectedFormat.toUpperCase()}</span>
                </div>
                {inspect.warnings.map((w, i) => (
                  <p key={i} style={{ margin: '4px 0 0' }}>{w}</p>
                ))}
              </div>

              <div className="yoy-mapping-grid">
                <label className="yoy-field">
                  Aba da planilha
                  <select className="yoy-select" value={sheetName} onChange={(ev) => handleSelectSheet(ev.target.value)}>
                    {inspect.sheets.map((s) => (
                      <option key={s.name} value={s.name}>
                        {s.name}{s.isLikelySalesBase ? ' (recomendada)' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="yoy-field">
                  Modo de carga
                  <select
                    className="yoy-select"
                    value={replaceYear ? 'replace' : 'append'}
                    onChange={(ev) => setReplaceYear(ev.target.value === 'replace')}
                  >
                    <option value="replace">Substituir dados do mesmo ano</option>
                    <option value="append">Acrescentar lote ao ano</option>
                  </select>
                </label>
              </div>

              <div>
                <h3 className="yoy-panel__title" style={{ marginBottom: 8 }}>Mapeamento de colunas</h3>
                <div className="yoy-mapping-grid">
                  {MAPPING_ORDER.map((key) => (
                    <label key={key} className="yoy-field">
                      {COLUMN_FIELD_LABELS[key]}
                      <select
                        className="yoy-select"
                        value={mapping[key] ?? -1}
                        onChange={(ev) => {
                          const v = Number(ev.target.value)
                          setMapping((prev) => (prev ? { ...prev, [key]: v >= 0 ? v : null } : prev))
                        }}
                      >
                        <option value={-1}>— não mapear —</option>
                        {activeSheet.headers.map((h, idx) => (
                          <option key={`${idx}-${h}`} value={idx}>
                            {h || `Coluna ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </div>

              {activeSheet.sampleRows.length > 0 && (
                <div className="yoy-table-wrap">
                  <table className="yoy-table">
                    <thead>
                      <tr>
                        {activeSheet.headers.slice(0, 8).map((h, i) => (
                          <th key={`${i}-${h}`}>{h || `Col ${i + 1}`}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {activeSheet.sampleRows.slice(0, 3).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {activeSheet.headers.slice(0, 8).map((_, cIdx) => (
                            <td key={cIdx}>{row[cIdx] ?? ''}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {step === 3 && preview && (
            <>
              <div className="yoy-sim-kpis">
                <div className="yoy-sim-stat">
                  <span className="yoy-sim-stat__label">Receita bruta ML ({preview.year})</span>
                  <span className="yoy-sim-stat__val">{formatMoney((preview.totalGrossRevenueCents / 100).toFixed(2), 'BRL')}</span>
                </div>
                <div className="yoy-sim-stat">
                  <span className="yoy-sim-stat__label">Pedidos únicos ML</span>
                  <span className="yoy-sim-stat__val">{formatInteger(preview.uniqueOrders)}</span>
                </div>
                <div className="yoy-sim-stat">
                  <span className="yoy-sim-stat__label">SKUs / Linhas ML</span>
                  <span className="yoy-sim-stat__val">
                    {formatInteger(preview.uniqueSkus)} / {formatInteger(preview.rowsValidMl)}
                  </span>
                </div>
                <div className="yoy-sim-stat">
                  <span className="yoy-sim-stat__label">Vínculo com catálogo atual</span>
                  <span className="yoy-sim-stat__val">{preview.matchSummary.coveragePct.toFixed(1)}%</span>
                </div>
              </div>

              <div className="yoy-note">
                Cobertura: <strong>{preview.dateFrom ? formatDate(preview.dateFrom) : '—'}</strong> até{' '}
                <strong>{preview.dateTo ? formatDate(preview.dateTo) : '—'}</strong>
                {' · '}
                {formatInteger(preview.rowsIgnoredOtherChannel)} linhas de outros canais ignoradas
                {' · '}
                {formatInteger(preview.duplicateOrderSkuChannelKeys)} chaves (Pedido, SKU, Canal) repetidas preservadas
                {' · '}
                {formatInteger(preview.matchSummary.withCogsCount)} SKUs com CMV cadastrado.
              </div>

              {preview.warnings.length > 0 && (
                <div className="yoy-note" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {preview.warnings.map((w, i) => (
                    <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="yoy-table-wrap">
                <table className="yoy-table">
                  <thead>
                    <tr>
                      <th>Canal Mercado Livre</th>
                      <th className="is-num">Linhas</th>
                      <th className="is-num">Pedidos</th>
                      <th className="is-num">Unidades</th>
                      <th className="is-num">Receita bruta</th>
                      <th className="is-num">Participação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.byChannel.map((ch) => (
                      <tr key={ch.channel}>
                        <td>{ch.label}</td>
                        <td className="is-num">{formatInteger(ch.rows)}</td>
                        <td className="is-num">{formatInteger(ch.orders)}</td>
                        <td className="is-num">{formatInteger(ch.units)}</td>
                        <td className="is-num">{formatMoney((ch.revenueCents / 100).toFixed(2), 'BRL')}</td>
                        <td className="is-num">{ch.sharePct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {step === 4 && committedSummary && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '24px 0', textAlign: 'center' }}>
              <CheckCircle2 size={36} color="var(--ds-positive)" aria-hidden="true" />
              <h3 className="yoy-panel__title">Base histórica {committedSummary.year} pronta na Central YoY</h3>
              <p className="yoy-panel__subtitle" style={{ maxWidth: 460 }}>
                {formatInteger(committedSummary.rowsValidMl)} linhas de {formatInteger(committedSummary.uniqueOrders)} pedidos ML
                foram gravadas ({formatMoney((committedSummary.totalGrossRevenueCents / 100).toFixed(2), 'BRL')}).
                Você já pode comparar desvios, simular metas e gerar ações no Quadro de Growth.
              </p>
            </div>
          )}
        </div>

        <div className="yoy-modal__foot">
          <div style={{ fontSize: 12, color: 'var(--ds-text-muted)' }}>
            {step === 3 && preview ? `Hash SHA-256: ${preview.fileHash.slice(0, 12)}…` : 'Processamento local sem chamadas externas'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {step > 1 && step < 4 && (
              <Button variant="secondary" onClick={() => setStep((step - 1) as Step)} disabled={loading}>
                Voltar
              </Button>
            )}
            {step === 2 && (
              <Button variant="primary" onClick={() => void handlePreview()} disabled={loading || !sheetName}>
                {loading ? 'Validando planilha...' : 'Pré-visualizar e reconciliar'}
              </Button>
            )}
            {step === 3 && (
              <Button variant="primary" onClick={() => void handleCommit()} disabled={loading || !preview?.canCommit}>
                {loading ? 'Gravando base...' : 'Gravar base histórica'}
              </Button>
            )}
            {step === 4 && (
              <Button variant="primary" onClick={handleClose}>
                Abrir Central YoY
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
