import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import { Button } from '../../design-system/Button'
import { Skeleton } from '../../design-system/primitives'
import { formatMoney } from '../../lib/format'
import './CatalogView.css'

type CatalogOrigin = 'erp_import' | 'historical_2025'

type CatalogProduct = {
  internalSku: string
  ean: string | null
  aliases: string[]
  ncm: string | null
  brand: string | null
  description: string | null
  retailPriceCents: number | null
  erpStock: number | null
  meliFullStock: number | null
  origin: CatalogOrigin
  capturedAt: string
  updatedAt: string
}

type CatalogConflict = {
  id: string
  kind: 'duplicate_ean' | 'missing_ean' | 'sku_conflict'
  ean: string | null
  internalSkus: string[]
  source: CatalogOrigin
  detail: string
  createdAt: string
}

type CatalogBatch = {
  batchId: string
  fileName: string
  origin: CatalogOrigin
  importedAt: string
  capturedAt: string
  rowsRead: number
  rowsCreated: number
  rowsUpdated: number
  rowsSkipped: number
  conflictsCount: number
  ignoredMarketplaceColumns: string[]
}

type CatalogStatus = {
  totalProducts: number
  fromErp: number
  fromHistorical2025: number
  withEan: number
  withoutEan: number
  withErpStock: number
  withFullStock: number
  erpRuptureCount: number
  fullRuptureCount: number
  conflictsCount: number
  brands: string[]
  batches: CatalogBatch[]
}

type ErpColumnMapping = {
  internalSku: string | null
  ean: string | null
  ncm: string | null
  brand: string | null
  description: string | null
  retailPrice: string | null
  erpStock: string | null
  meliFullStock: string | null
}

type ErpPreviewResult = {
  fileName: string
  sheetName: string
  detectedFormat: 'xlsx' | 'csv'
  headers: string[]
  headerRow: number
  suggestedMapping: ErpColumnMapping
  ignoredMarketplaceColumns: string[]
  rowsRead: number
  rowsValid: number
  rowsMissingEan: number
  rowsDuplicateEan: number
  rowsSkipped: number
  sampleRows: Array<{
    internalSku: string
    ean: string | null
    ncm: string | null
    brand: string | null
    description: string | null
    retailPriceCents: number | null
    erpStock: number | null
    meliFullStock: number | null
  }>
  warnings: string[]
  canCommit: boolean
}

const MAPPING_LABELS: Array<{ key: keyof ErpColumnMapping; label: string }> = [
  { key: 'internalSku', label: 'Código interno / SKU *' },
  { key: 'ean', label: 'EAN / GTIN' },
  { key: 'ncm', label: 'NCM' },
  { key: 'brand', label: 'Marca' },
  { key: 'description', label: 'Descrição do produto' },
  { key: 'retailPrice', label: 'Preço varejo' },
  { key: 'erpStock', label: 'Estoque ERP' },
  { key: 'meliFullStock', label: 'Estoque Meli Full' },
]

function formatCents(cents: number | null): string {
  if (cents === null) return 'Indisponível'
  return formatMoney((cents / 100).toFixed(2), 'BRL')
}

function originLabel(origin: CatalogOrigin): string {
  return origin === 'erp_import' ? 'ERP confirmado' : 'Histórico 2025'
}

export function CatalogView({ onNavigate: _onNavigate }: { onNavigate?: (view: string) => void }) {
  const [status, setStatus] = useState<CatalogStatus | null>(null)
  const [products, setProducts] = useState<CatalogProduct[]>([])
  const [conflicts, setConflicts] = useState<CatalogConflict[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'products' | 'conflicts' | 'batches'>('products')

  // Filters
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [brand, setBrand] = useState('all')
  const [originFilter, setOriginFilter] = useState<'all' | CatalogOrigin>('all')
  const [stockFilter, setStockFilter] = useState<'all' | 'erp_rupture' | 'full_rupture' | 'missing_ean'>('all')

  // Feedback
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [syncingHist, setSyncingHist] = useState(false)

  // ERP import wizard
  const [showImport, setShowImport] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [capturedAt, setCapturedAt] = useState(() => new Date().toISOString().slice(0, 10))
  const [preview, setPreview] = useState<ErpPreviewResult | null>(null)
  const [mapping, setMapping] = useState<ErpColumnMapping | null>(null)
  const [busyImport, setBusyImport] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search)
      setPage(1)
    }, 220)
    return () => window.clearTimeout(t)
  }, [search])

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({
        page: String(page),
        page_size: '50',
        origin: originFilter,
        stock_filter: stockFilter,
      })
      if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim())
      if (brand !== 'all') qs.set('brand', brand)

      const [stRes, prRes, cfRes] = await Promise.all([
        fetch('/api/v1/catalog/status'),
        fetch(`/api/v1/catalog/products?${qs.toString()}`),
        fetch('/api/v1/catalog/conflicts'),
      ])
      if (stRes.ok) setStatus((await stRes.json()) as CatalogStatus)
      if (prRes.ok) {
        const data = (await prRes.json()) as {
          items: CatalogProduct[]
          count: number
          page: number
          totalPages: number
        }
        setProducts(data.items)
        setTotalCount(data.count)
        setTotalPages(data.totalPages)
      }
      if (cfRes.ok) {
        const data = (await cfRes.json()) as { items: CatalogConflict[] }
        setConflicts(data.items)
      }
    } catch {
      setNotice({ kind: 'error', text: 'Não foi possível carregar o catálogo de produtos.' })
    } finally {
      setLoading(false)
    }
  }, [page, originFilter, stockFilter, debouncedSearch, brand])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const runPreview = useCallback(async (selectedFile: File, customMapping?: ErpColumnMapping | null) => {
    setBusyImport(true)
    setNotice(null)
    try {
      const fd = new FormData()
      fd.append('file', selectedFile)
      if (customMapping) fd.append('mapping', JSON.stringify(customMapping))
      const res = await fetch('/api/v1/catalog/import/preview', { method: 'POST', body: fd })
      const body = (await res.json()) as ErpPreviewResult & { detail?: string }
      if (!res.ok) {
        setNotice({ kind: 'error', text: body.detail ?? 'Falha ao analisar a planilha do ERP.' })
        return
      }
      setPreview(body)
      setMapping(body.suggestedMapping)
    } catch {
      setNotice({ kind: 'error', text: 'Erro de conexão ao pré-visualizar a planilha do ERP.' })
    } finally {
      setBusyImport(false)
    }
  }, [])

  const handleFilePicked = (picked: File | null) => {
    if (!picked) return
    setFile(picked)
    setPreview(null)
    setMapping(null)
    void runPreview(picked, null)
  }

  const handleMappingChange = (key: keyof ErpColumnMapping, value: string) => {
    if (!mapping || !file) return
    const next: ErpColumnMapping = { ...mapping, [key]: value || null }
    setMapping(next)
    void runPreview(file, next)
  }

  const handleCommitImport = async () => {
    if (!file || !mapping) return
    setBusyImport(true)
    setNotice(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('mapping', JSON.stringify(mapping))
      fd.append('captured_at', capturedAt)
      const res = await fetch('/api/v1/catalog/import/commit', { method: 'POST', body: fd })
      const body = (await res.json()) as {
        detail?: string
        batch?: CatalogBatch
      }
      if (!res.ok) {
        setNotice({ kind: 'error', text: body.detail ?? 'Falha ao importar o catálogo ERP.' })
        return
      }
      const b = body.batch
      setNotice({
        kind: 'ok',
        text: b
          ? `Catálogo atualizado: ${b.rowsCreated} criados, ${b.rowsUpdated} atualizados (${b.conflictsCount} conflito(s)).`
          : 'Catálogo ERP importado com sucesso.',
      })
      setShowImport(false)
      setFile(null)
      setPreview(null)
      setMapping(null)
      setPage(1)
      await loadAll()
    } catch {
      setNotice({ kind: 'error', text: 'Erro ao gravar o catálogo ERP.' })
    } finally {
      setBusyImport(false)
    }
  }

  const handleSyncHistorical = async () => {
    setSyncingHist(true)
    setNotice(null)
    try {
      const res = await fetch('/api/v1/catalog/sync-historical', { method: 'POST' })
      const body = (await res.json()) as { detail?: string; year?: number; batch?: CatalogBatch }
      if (!res.ok) {
        setNotice({ kind: 'error', text: body.detail ?? 'Nenhuma base histórica disponível para aproveitar.' })
        return
      }
      const b = body.batch
      setNotice({
        kind: 'ok',
        text: b
          ? `De-Para de ${body.year ?? 2025} sincronizado: ${b.rowsCreated} novos códigos, ${b.rowsUpdated} complementados (dados ERP preservados).`
          : 'De-Para histórico sincronizado.',
      })
      await loadAll()
    } catch {
      setNotice({ kind: 'error', text: 'Falha ao sincronizar pares SKU ↔ EAN da base histórica.' })
    } finally {
      setSyncingHist(false)
    }
  }

  const handleDelete = async (internalSku: string) => {
    setNotice(null)
    try {
      const res = await fetch(`/api/v1/catalog/products/${encodeURIComponent(internalSku)}`, { method: 'DELETE' })
      if (!res.ok) {
        setNotice({ kind: 'error', text: `Não foi possível remover ${internalSku}.` })
        return
      }
      await loadAll()
    } catch {
      setNotice({ kind: 'error', text: `Erro ao remover ${internalSku}.` })
    }
  }

  const eanCoveragePct =
    status && status.totalProducts > 0 ? Math.round((status.withEan / status.totalProducts) * 100) : null

  return (
    <div className="cat-view">
      <header className="cat-head">
        <div className="cat-head__copy">
          <h1 className="cat-head__title">Catálogo ERP e De-Para EAN</h1>
          <div className="cat-head__meta">
            Liga o código interno do ERP ao EAN usado pelo Mercado Livre, exibindo NCM, marca, preço de varejo, estoque ERP e Meli Full. Outros marketplaces são ignorados.
          </div>
        </div>
        <div className="cat-head__actions">
          <Button
            variant="ghost"
            onClick={() => void handleSyncHistorical()}
            disabled={syncingHist}
          >
            <RefreshCw size={15} />
            {syncingHist ? 'Sincronizando...' : 'Aproveitar De-Para de 2025'}
          </Button>
          <Button variant="primary" onClick={() => setShowImport((v) => !v)}>
            <Upload size={15} />
            {showImport ? 'Fechar importação' : 'Importar ERP'}
          </Button>
        </div>
      </header>

      {notice && (
        <div className={`cat-notice ${notice.kind === 'error' ? 'cat-notice--error' : 'cat-notice--ok'}`} role="status">
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: 'var(--ds-text-xs)' }}
          >
            Dispensar
          </button>
        </div>
      )}

      {showImport && (
        <section className="cat-panel" aria-label="Importar planilha do ERP">
          <div className="cat-wizard-head">
            <h2 className="cat-wizard-title">Importar planilha do ERP (CSV ou XLSX)</h2>
            <span className="cat-steps">
              1. Enviar arquivo · 2. Conferir colunas e ignorar outros canais · 3. Confirmar
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx"
            style={{ display: 'none' }}
            onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
          />

          {!preview ? (
            <div
              className="cat-dropzone"
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click()
              }}
            >
              <Upload size={22} />
              <strong>{busyImport ? 'Analisando planilha...' : 'Selecionar exportação do ERP'}</strong>
              <span className="cat-sub">
                Aceita CSV ou XLSX até 25 MB. Macros e fórmulas externas são bloqueadas. Colunas Amazon/Shopee/Magalu são ignoradas automaticamente.
              </span>
            </div>
          ) : (
            <>
              <div className="cat-toolbar" style={{ marginBottom: 'var(--ds-space-3)' }}>
                <div className="cat-toolbar__group">
                  <span className="cat-code">{preview.fileName}</span>
                  <span className="cat-sub" style={{ marginTop: 0 }}>
                    {preview.rowsValid} válidos · {preview.rowsMissingEan} sem EAN · {preview.rowsDuplicateEan} EAN(s) duplicado(s)
                  </span>
                </div>
                <div className="cat-toolbar__group">
                  <label className="cat-field" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <span>Data da captura:</span>
                    <input
                      type="date"
                      className="cat-input"
                      value={capturedAt}
                      onChange={(e) => setCapturedAt(e.target.value)}
                    />
                  </label>
                  <Button variant="ghost" onClick={() => fileInputRef.current?.click()}>
                    Trocar arquivo
                  </Button>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <ul className="cat-warning-list">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}

              {mapping && (
                <div className="cat-mapping-grid">
                  {MAPPING_LABELS.map((field) => (
                    <label key={field.key} className="cat-field">
                      <span>{field.label}</span>
                      <select
                        className="cat-select"
                        value={mapping[field.key] ?? ''}
                        onChange={(e) => handleMappingChange(field.key, e.target.value)}
                      >
                        <option value="">Não mapear</option>
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              {preview.sampleRows.length > 0 && (
                <div className="cat-table-wrap">
                  <table className="cat-table">
                    <thead>
                      <tr>
                        <th>Código interno</th>
                        <th>EAN</th>
                        <th>NCM</th>
                        <th>Marca</th>
                        <th>Descrição</th>
                        <th className="is-num">Preço varejo</th>
                        <th className="is-num">Estoque ERP</th>
                        <th className="is-num">Meli Full</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.sampleRows.map((r, idx) => (
                        <tr key={`${r.internalSku}-${idx}`}>
                          <td className="cat-code">{r.internalSku}</td>
                          <td className="cat-code">{r.ean ?? <span className="cat-state-muted">Ausente</span>}</td>
                          <td>{r.ncm ?? '—'}</td>
                          <td>{r.brand ?? '—'}</td>
                          <td>{r.description ?? '—'}</td>
                          <td className="is-num">{formatCents(r.retailPriceCents)}</td>
                          <td className={`is-num ${r.erpStock !== null && r.erpStock <= 0 ? 'cat-state-rupture' : ''}`}>
                            {r.erpStock === null ? 'Indisp.' : r.erpStock}
                          </td>
                          <td className={`is-num ${r.meliFullStock !== null && r.meliFullStock <= 0 ? 'cat-state-rupture' : ''}`}>
                            {r.meliFullStock === null ? 'Indisp.' : r.meliFullStock}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="cat-wizard-foot">
                <Button variant="ghost" onClick={() => { setPreview(null); setFile(null); setMapping(null) }}>
                  Cancelar
                </Button>
                <Button
                  variant="primary"
                  disabled={!preview.canCommit || busyImport}
                  onClick={() => void handleCommitImport()}
                >
                  {busyImport ? 'Salvando...' : `Confirmar ${preview.rowsValid} produto(s)`}
                </Button>
              </div>
            </>
          )}
        </section>
      )}

      <section className="cat-kpi-grid" aria-label="Cobertura do catálogo">
        <div className="cat-kpi">
          <span className="cat-kpi__label">Produtos cadastrados</span>
          <span className="cat-kpi__value">{status ? status.totalProducts.toLocaleString('pt-BR') : '—'}</span>
          <span className="cat-kpi__sub">
            {status
              ? `${status.fromErp} ERP · ${status.fromHistorical2025} histórico 2025`
              : 'Carregando'}
          </span>
        </div>
        <div className="cat-kpi">
          <span className="cat-kpi__label">Cobertura de EAN</span>
          <span className="cat-kpi__value">{eanCoveragePct !== null ? `${eanCoveragePct}%` : 'Indisp.'}</span>
          <span className="cat-kpi__sub">
            {status ? `${status.withEan} com EAN · ${status.withoutEan} sem EAN` : '—'}
          </span>
        </div>
        <div className="cat-kpi">
          <span className="cat-kpi__label">Ruptura ERP / Meli Full</span>
          <span className={`cat-kpi__value ${status && status.erpRuptureCount > 0 ? 'cat-state-rupture' : ''}`}>
            {status ? `${status.erpRuptureCount} / ${status.fullRuptureCount}` : '—'}
          </span>
          <span className="cat-kpi__sub">
            {status ? `${status.withErpStock} com ERP · ${status.withFullStock} com Full` : '—'}
          </span>
        </div>
        <div className="cat-kpi">
          <span className="cat-kpi__label">Conflitos de vínculo</span>
          <span className={`cat-kpi__value ${status && status.conflictsCount > 0 ? 'cat-state-rupture' : ''}`}>
            {status ? status.conflictsCount.toLocaleString('pt-BR') : '—'}
          </span>
          <span className="cat-kpi__sub">EANs duplicados ou ausentes</span>
        </div>
      </section>

      <nav className="cat-tabs" aria-label="Abas do catálogo">
        <button
          type="button"
          className={`cat-tab ${tab === 'products' ? 'is-active' : ''}`}
          onClick={() => setTab('products')}
        >
          Produtos ({totalCount.toLocaleString('pt-BR')})
        </button>
        <button
          type="button"
          className={`cat-tab ${tab === 'conflicts' ? 'is-active' : ''}`}
          onClick={() => setTab('conflicts')}
        >
          Conflitos ({conflicts.length})
        </button>
        <button
          type="button"
          className={`cat-tab ${tab === 'batches' ? 'is-active' : ''}`}
          onClick={() => setTab('batches')}
        >
          Importações ({status?.batches.length ?? 0})
        </button>
      </nav>

      {tab === 'products' && (
        <section className="cat-panel">
          <div className="cat-toolbar">
            <div className="cat-toolbar__group">
              <div className="cat-search">
                <Search size={14} />
                <input
                  type="search"
                  className="cat-input"
                  placeholder="Buscar código, EAN, NCM, marca..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select
                className="cat-select"
                value={brand}
                onChange={(e) => { setBrand(e.target.value); setPage(1) }}
                aria-label="Filtrar marca"
              >
                <option value="all">Todas as marcas</option>
                {(status?.brands ?? []).map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
              <select
                className="cat-select"
                value={originFilter}
                onChange={(e) => { setOriginFilter(e.target.value as 'all' | CatalogOrigin); setPage(1) }}
                aria-label="Filtrar origem"
              >
                <option value="all">Todas as origens</option>
                <option value="erp_import">ERP confirmado</option>
                <option value="historical_2025">Histórico 2025</option>
              </select>
              <select
                className="cat-select"
                value={stockFilter}
                onChange={(e) => {
                  setStockFilter(e.target.value as 'all' | 'erp_rupture' | 'full_rupture' | 'missing_ean')
                  setPage(1)
                }}
                aria-label="Filtrar condição"
              >
                <option value="all">Todas as situações</option>
                <option value="erp_rupture">Estoque ERP ≤ 0</option>
                <option value="full_rupture">Meli Full ≤ 0</option>
                <option value="missing_ean">Sem EAN</option>
              </select>
            </div>
          </div>

          {loading ? (
            <Skeleton lines={6} />
          ) : products.length === 0 ? (
            <div style={{ padding: 'var(--ds-space-6) 0', textAlign: 'center', color: 'var(--ds-text-muted)' }}>
              Nenhum produto encontrado. Importe a planilha do ERP ou clique em &ldquo;Aproveitar De-Para de 2025&rdquo;.
            </div>
          ) : (
            <>
              <div className="cat-table-wrap">
                <table className="cat-table">
                  <thead>
                    <tr>
                      <th>Código interno / Descrição</th>
                      <th>EAN</th>
                      <th>NCM</th>
                      <th>Marca</th>
                      <th className="is-num">Preço varejo</th>
                      <th className="is-num">Estoque ERP</th>
                      <th className="is-num">Meli Full</th>
                      <th>Origem / Captura</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p) => (
                      <tr key={p.internalSku}>
                        <td>
                          <span className="cat-code">{p.internalSku}</span>
                          {p.description && <span className="cat-sub">{p.description}</span>}
                        </td>
                        <td className="cat-code">
                          {p.ean ?? <span className="cat-state-muted">Sem EAN</span>}
                        </td>
                        <td>{p.ncm ?? <span className="cat-state-muted">—</span>}</td>
                        <td>{p.brand ?? <span className="cat-state-muted">—</span>}</td>
                        <td className="is-num">{formatCents(p.retailPriceCents)}</td>
                        <td className={`is-num ${p.erpStock !== null && p.erpStock <= 0 ? 'cat-state-rupture' : p.erpStock !== null ? 'cat-state-ok' : 'cat-state-muted'}`}>
                          {p.erpStock === null ? 'Indisp.' : `${p.erpStock}${p.erpStock <= 0 ? ' (ruptura)' : ''}`}
                        </td>
                        <td className={`is-num ${p.meliFullStock !== null && p.meliFullStock <= 0 ? 'cat-state-rupture' : p.meliFullStock !== null ? 'cat-state-ok' : 'cat-state-muted'}`}>
                          {p.meliFullStock === null ? 'Indisp.' : `${p.meliFullStock}${p.meliFullStock <= 0 ? ' (zero)' : ''}`}
                        </td>
                        <td>
                          <span>{originLabel(p.origin)}</span>
                          <span className="cat-sub">{p.capturedAt}</span>
                        </td>
                        <td className="is-num">
                          <button
                            type="button"
                            onClick={() => void handleDelete(p.internalSku)}
                            title={`Remover ${p.internalSku}`}
                            aria-label={`Remover ${p.internalSku}`}
                            style={{ background: 'none', border: 'none', color: 'var(--ds-text-faint)', cursor: 'pointer', padding: 4 }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="cat-pagination">
                <span>
                  Página {page} de {totalPages} · {totalCount.toLocaleString('pt-BR')} produto(s)
                </span>
                <div className="cat-toolbar__group">
                  <Button variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Anterior
                  </Button>
                  <Button variant="ghost" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    Próxima
                  </Button>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {tab === 'conflicts' && (
        <section className="cat-panel">
          {conflicts.length === 0 ? (
            <div style={{ padding: 'var(--ds-space-5) 0', color: 'var(--ds-text-muted)' }}>
              Nenhum conflito de EAN ou código interno registrado.
            </div>
          ) : (
            conflicts.map((c) => (
              <div key={c.id} className="cat-conflict-row">
                <div className="cat-conflict-row__title">
                  <AlertTriangle size={14} style={{ verticalAlign: '-2px', marginRight: 6, color: 'var(--ds-negative)' }} />
                  {c.kind === 'duplicate_ean' ? `EAN duplicado: ${c.ean}` : `Sem EAN: ${c.internalSkus.join(', ')}`}
                  <span className="cat-sub" style={{ display: 'inline', marginLeft: 8 }}>
                    {originLabel(c.source)}
                  </span>
                </div>
                <div className="cat-conflict-row__meta">{c.detail}</div>
              </div>
            ))
          )}
        </section>
      )}

      {tab === 'batches' && (
        <section className="cat-panel">
          {(status?.batches.length ?? 0) === 0 ? (
            <div style={{ padding: 'var(--ds-space-5) 0', color: 'var(--ds-text-muted)' }}>
              Nenhuma importação ou sincronização registrada ainda.
            </div>
          ) : (
            <div className="cat-table-wrap">
              <table className="cat-table">
                <thead>
                  <tr>
                    <th>Arquivo / Origem</th>
                    <th>Captura</th>
                    <th className="is-num">Lidos</th>
                    <th className="is-num">Criados</th>
                    <th className="is-num">Atualizados</th>
                    <th className="is-num">Conflitos</th>
                    <th>Colunas ignoradas</th>
                  </tr>
                </thead>
                <tbody>
                  {status!.batches.map((b) => (
                    <tr key={b.batchId}>
                      <td>
                        <strong>{b.fileName}</strong>
                        <span className="cat-sub">{originLabel(b.origin)} · {b.importedAt.slice(0, 16).replace('T', ' ')}</span>
                      </td>
                      <td>{b.capturedAt}</td>
                      <td className="is-num">{b.rowsRead}</td>
                      <td className="is-num">{b.rowsCreated}</td>
                      <td className="is-num">{b.rowsUpdated}</td>
                      <td className="is-num">{b.conflictsCount}</td>
                      <td className="cat-sub">{b.ignoredMarketplaceColumns.length > 0 ? b.ignoredMarketplaceColumns.join(', ') : 'Nenhuma'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
