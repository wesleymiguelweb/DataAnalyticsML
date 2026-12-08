import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Download, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Callout } from '../../design-system/primitives'
import { api, notifyIfUnauthorized } from '../../lib/api'
import { downloadCsv } from '../../lib/csv'
import { formatMoney } from '../../lib/format'

type Missing = { month: string; total: number; revenue: string; items: Array<{ sku: string; product_name: string | null; revenue: string; units: string }> }
type UploadResult = {
  mode: 'preview' | 'commit'
  file: string
  columns: string[]
  valid_from: string
  rows_read: number
  invalid: number
  conflicts: number
  new: number
  same: number
  corrections: number
  matched_sold: number
  not_sold: number
  corrections_sample: Array<{ sku: string; previous: string; cost: string }>
  written?: number
}

const detail = (body: unknown, fallback: string) =>
  body && typeof body === 'object' && 'detail' in body && typeof (body as { detail: unknown }).detail === 'string'
    ? String((body as { detail: string }).detail)
    : fallback

/**
 * Custo do produto em lote: baixar a lista dos SKUs vendidos sem custo, preencher a coluna de custo no Excel
 * e importar. Cada custo vira entrada aprovada com vigência e autor; reimportar não duplica e valor diferente
 * na mesma vigência vira correção. É o que libera a margem, o lucro por campanha e o ACOS sugerido pelo lucro.
 */
export function SkuCostImport() {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [validFrom, setValidFrom] = useState<string | null>(null)
  const [preview, setPreview] = useState<UploadResult | null>(null)
  const [done, setDone] = useState<UploadResult | null>(null)
  const [error, setError] = useState('')

  const missing = useQuery({
    queryKey: ['missing-cost-skus'],
    queryFn: () => api<Missing>('/api/v1/management/costs/missing-skus'),
  })
  const effectiveFrom = validFrom ?? (missing.data ? `${missing.data.month.slice(0, 4)}-01-01` : '')

  const send = useMutation({
    mutationFn: async (mode: 'preview' | 'commit') => {
      if (!file) throw new Error('Escolha a planilha de custos.')
      const form = new FormData()
      form.append('file', file)
      form.append('valid_from', effectiveFrom)
      form.append('mode', mode)
      const response = await fetch('/api/v1/management/costs/sku-upload', { method: 'POST', body: form })
      notifyIfUnauthorized(response)
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(detail(body, `Falha ao ler a planilha (${response.status}).`))
      return body as UploadResult
    },
    onSuccess: async (result) => {
      setError('')
      if (result.mode === 'preview') {
        setPreview(result)
        return
      }
      setPreview(null)
      setDone(result)
      setFile(null)
      await queryClient.invalidateQueries()
    },
    onError: (err: Error) => setError(err.message),
  })

  const downloadTemplate = () => {
    if (!missing.data) return
    downloadCsv([
      ['SKU', 'Produto', `Faturamento ${missing.data.month}`, 'Unidades', 'Custo unitário'],
      ...missing.data.items.map((item) => [item.sku, item.product_name ?? '', item.revenue.replace('.', ','), item.units, '']),
    ], `skus-sem-custo-${missing.data.month}.csv`)
  }

  const toWrite = preview ? preview.new + preview.corrections : 0

  return (
    <section className="plan-card sku-cost-import" aria-labelledby="sku-cost-import-title">
      <div className="plan-card__head">
        <h2 id="sku-cost-import-title">
          Custo do produto por planilha
          <span>libera margem, lucro por campanha e o ACOS sugerido pelo lucro</span>
        </h2>
      </div>
      <ol className="sku-cost-steps">
        <li>
          <strong>Baixe os SKUs vendidos sem custo</strong>
          {missing.data ? (
            <p>
              {missing.data.total === 0
                ? `Todos os SKUs vendidos em ${missing.data.month} têm custo.`
                : `${missing.data.total} SKU(s) vendidos em ${missing.data.month} sem custo, somando ${formatMoney(missing.data.revenue)}. A lista vem do maior faturamento para o menor.`}
            </p>
          ) : <p>Carregando…</p>}
          <button type="button" className="secondary-button" onClick={downloadTemplate} disabled={!missing.data?.total}>
            <Download size={14} /> Baixar lista (CSV)
          </button>
        </li>
        <li>
          <strong>Preencha a coluna "Custo unitário"</strong>
          <p>Custo de compra por unidade, em reais (ex.: 12,50). Serve também a planilha do seu ERP ou fornecedor com colunas de código (SKU, EAN ou Código) e de custo (Custo, CMV, Preço de custo).</p>
        </li>
        <li>
          <strong>Importe</strong>
          <div className="sku-cost-form">
            <label>
              <span>Planilha (.xlsx ou .csv)</span>
              <input type="file" accept=".xlsx,.xlsm,.csv" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); setDone(null) }} />
            </label>
            <label>
              <span>Vale a partir de</span>
              <input type="date" value={effectiveFrom} onChange={(event) => { setValidFrom(event.target.value); setPreview(null) }} />
            </label>
            <button type="button" className="secondary-button" disabled={!file || !effectiveFrom || send.isPending} onClick={() => send.mutate('preview')}>
              <FileSpreadsheet size={14} /> Conferir
            </button>
          </div>
          <small>O custo vale para as vendas a partir dessa data. Para aplicar a todo o histórico importado, use uma data anterior à primeira venda. Custo antigo diferente? Importe outra planilha com a data em que ele valia.</small>
        </li>
      </ol>

      {error && <Callout tone="negative" title="Não importado">{error}</Callout>}
      {preview && (
        <div className="sku-cost-preview" role="status">
          <p>
            <b>{preview.file}</b> · colunas lidas: {preview.columns.join(' e ')} · {preview.rows_read} linha(s).
          </p>
          <ul>
            <li><b>{preview.new}</b> custo(s) novo(s)</li>
            <li><b>{preview.corrections}</b> correção(ões) de custo já cadastrado na mesma data{preview.corrections_sample.length ? ` (ex.: ${preview.corrections_sample.slice(0, 3).map((c) => `${c.sku}: ${c.previous.replace('.', ',')} → ${c.cost.replace('.', ',')}`).join('; ')})` : ''}</li>
            <li><b>{preview.same}</b> igual(is) ao cadastrado (nada muda)</li>
            <li><b>{preview.matched_sold}</b> com venda importada · {preview.not_sold} sem venda (ficam guardados para quando venderem)</li>
            {(preview.invalid > 0 || preview.conflicts > 0) && <li>{preview.invalid} sem custo válido e {preview.conflicts} código(s) com dois custos diferentes ficaram de fora</li>}
          </ul>
          <button type="button" className="primary-button" disabled={!toWrite || send.isPending} onClick={() => send.mutate('commit')}>
            <UploadCloud size={14} /> {send.isPending ? 'Gravando…' : `Gravar ${toWrite} custo(s)`}
          </button>
        </div>
      )}
      {done && (
        <Callout tone="positive" title="Custos gravados">
          <CheckCircle2 size={14} aria-hidden /> {done.written ?? 0} custo(s) aprovado(s) a partir de {done.valid_from.split('-').reverse().join('/')}. Margem, DRE e ACOS sugerido já usam os novos valores.
        </Callout>
      )}
    </section>
  )
}
