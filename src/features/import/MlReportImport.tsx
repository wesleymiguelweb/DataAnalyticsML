import { useState } from 'react'
import { notifyIfUnauthorized } from '../../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Callout, StatusPill } from '../../design-system/primitives'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type Preview = {
  detected: 'ml_sales' | 'ml_ads' | 'ml_campaigns' | null
  message?: string
  label?: string
  period?: { from: string; to: string } | null
  rows_read?: number
  rows_valid?: number
  rows_quarantined?: number
  rows_without_activity?: number
  quarantine_reasons?: Array<{ message: string; rows: number }>
  orders?: number
  units?: string
  gross_revenue?: string
  cancelled_or_returned_lines?: number
  packs?: number
  pack_items?: number
  bonus_amount?: string
  reconciliation?: { lines_with_gap: number; gap_total: string; note: string }
  campaigns?: number
  ads?: number
  spend?: string
  attributed_revenue?: string
  acos_percent?: string | null
  roas?: string | null
  weeks?: number
  cpc?: string | null
  campaign_settings?: Array<{ campaign: string; status: string | null; daily_budget: string | null; roas_target: string | null }>
  changes?: {
    new_items?: number
    updated_items?: number
    rule: string
    already_published_same_period?: boolean
    conflicting_periods?: Array<{ from: string; to: string }>
  }
  blocking?: string
  warnings?: string[]
}

type CommitResult = { batch_id: string; kind: string; idempotent: boolean; rows_valid: number; rows_quarantined?: number; period?: { from: string; to: string } }

async function postForm<T>(path: string, form: FormData): Promise<T> {
  const response = await fetch(path, { method: 'POST', body: form })
  notifyIfUnauthorized(response)
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = body?.detail
    throw new Error(typeof detail === 'string' ? detail : 'Não foi possível ler o arquivo.')
  }
  return body as T
}

/**
 * Atalho para os dois relatórios que o Mercado Livre exporta (Vendas e Product Ads por anúncio):
 * o arquivo é reconhecido pelo cabeçalho, sem mapear colunas. A prévia não grava nada; a publicação
 * só acontece no botão, depois de ver período, totais e o que muda na base.
 */
export function MlReportImport({ onOpenQueries }: { onOpenQueries?: () => void }) {
  const queryClient = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [result, setResult] = useState<CommitResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'preview' | 'commit' | null>(null)

  const choose = async (next: File | null) => {
    setFile(next)
    setPreview(null)
    setResult(null)
    setError('')
    if (!next) return
    setBusy('preview')
    try {
      const form = new FormData()
      form.append('file', next)
      setPreview(await postForm<Preview>('/api/v1/ml-reports/preview', form))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na leitura.')
    } finally {
      setBusy(null)
    }
  }

  const publish = async () => {
    if (!file) return
    setBusy('commit')
    setError('')
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('confirm', 'true')
      const committed = await postForm<CommitResult>('/api/v1/ml-reports/commit', form)
      setResult(committed)
      await queryClient.invalidateQueries()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na publicação.')
    } finally {
      setBusy(null)
    }
  }

  const sales = preview?.detected === 'ml_sales'
  const ads = preview?.detected === 'ml_ads'
  const campaigns = preview?.detected === 'ml_campaigns'

  return (
    <section className="ml-import cg-panel" aria-labelledby="ml-import-title">
      <div className="ml-import__head">
        <FileSpreadsheet size={20} aria-hidden="true" />
        <div>
          <h3 id="ml-import-title">Relatório do Mercado Livre, sem mapear colunas</h3>
          <p>
            Envie o relatório de <b>Vendas</b> (Vendas → Exportar), o de <b>Product Ads por anúncio</b> (Mercado Ads → Exportar) ou o de
            {' '}<b>Campanhas por espaço de publicidade</b> (Mercado Ads → Relatórios), que traz orçamento diário e ROAS objetivo.
            O sistema reconhece o arquivo, tira o período das próprias datas e mostra o que vai publicar.
            Dados do comprador não são lidos.
          </p>
        </div>
      </div>

      <label className="ml-import__drop">
        <UploadCloud size={18} aria-hidden="true" />
        <span>{file ? file.name : 'Escolher arquivo .xlsx'}</span>
        <input
          type="file"
          accept=".xlsx,.xlsm"
          onChange={(event) => void choose(event.target.files?.[0] ?? null)}
        />
      </label>

      {busy === 'preview' && <p className="ml-import__status">Lendo o arquivo…</p>}
      {error && <Callout tone="negative" title="Não deu certo">{error}</Callout>}

      {preview && preview.detected === null && (
        <Callout tone="warning" title="Arquivo não reconhecido">{preview.message}</Callout>
      )}

      {preview && preview.detected && !result && (
        <div className="ml-import__preview">
          <div className="ml-import__title">
            <StatusPill tone="info">{preview.label}</StatusPill>
            <span>
              Período nos dados: <b>{formatDate(preview.period?.from)} a {formatDate(preview.period?.to)}</b>
            </span>
          </div>
          <dl className="ml-import__grid">
            <div><dt>Linhas lidas</dt><dd>{formatInteger(preview.rows_read)}</dd></div>
            <div><dt>{sales ? 'Itens de venda válidos' : campaigns ? 'Linhas campanha × semana × espaço' : 'Anúncios com atividade'}</dt><dd>{formatInteger(preview.rows_valid)}</dd></div>
            <div><dt>Em quarentena</dt><dd>{formatInteger(preview.rows_quarantined)}</dd></div>
            {sales && (
              <>
                <div><dt>Pedidos</dt><dd>{formatInteger(preview.orders)}</dd></div>
                <div><dt>Faturamento bruto</dt><dd>{formatMoney(preview.gross_revenue)}</dd></div>
                <div><dt>Cancelados/devolvidos</dt><dd>{formatInteger(preview.cancelled_or_returned_lines)} itens</dd></div>
              </>
            )}
            {campaigns && (
              <>
                <div><dt>Campanhas · semanas</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.weeks)}</dd></div>
                <div><dt>Gasto</dt><dd>{formatMoney(preview.spend)}</dd></div>
                <div><dt>Receita atribuída</dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
                <div><dt>CPC médio</dt><dd>{formatMoney(preview.cpc ?? null)}</dd></div>
              </>
            )}
            {ads && (
              <>
                <div><dt>Gasto</dt><dd>{formatMoney(preview.spend)}</dd></div>
                <div><dt>Receita atribuída</dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
                <div><dt>ACOS · ROAS</dt><dd>{formatPercent(preview.acos_percent ?? null)} · {formatMultiple(preview.roas ?? null)}</dd></div>
                <div><dt>Campanhas · anúncios</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.ads)}</dd></div>
              </>
            )}
          </dl>

          {sales && preview.changes && (
            <p className="ml-import__changes">
              <b>{formatInteger(preview.changes.new_items)}</b> itens novos e <b>{formatInteger(preview.changes.updated_items)}</b> já
              publicados que serão atualizados. {preview.changes.rule}
            </p>
          )}
          {sales && preview.packs ? (
            <p className="ml-import__note">
              {formatInteger(preview.packs)} pacotes com vários produtos: o valor do pacote foi repartido entre os {formatInteger(preview.pack_items)} produtos
              pelo preço × unidades. Esses itens ficam marcados como rateio.
            </p>
          ) : null}
          {sales && preview.reconciliation && preview.reconciliation.lines_with_gap > 0 && (
            <p className="ml-import__note">
              Em {formatInteger(preview.reconciliation.lines_with_gap)} vendas o Total do Mercado Livre não fecha com as colunas do relatório
              (diferença somada: {formatMoney(preview.reconciliation.gap_total)}). A diferença fica registrada por venda e não é atribuída a tarifa nem frete.
            </p>
          )}
          {ads && preview.changes?.already_published_same_period && (
            <p className="ml-import__note">Este período de Ads já está publicado; publicar de novo o mesmo arquivo não duplica nada.</p>
          )}
          {campaigns && preview.campaign_settings && (
            <p className="ml-import__note">
              Configuração lida (vale a do dia da exportação): {preview.campaign_settings.slice(0, 6).map((c) =>
                `${c.campaign} — orçamento ${formatMoney(c.daily_budget)}/dia, ROAS objetivo ${c.roas_target ?? '—'}`).join('; ')}
              {preview.campaign_settings.length > 6 ? ` e mais ${preview.campaign_settings.length - 6}.` : '.'}
            </p>
          )}
          {preview.quarantine_reasons && preview.quarantine_reasons.length > 0 && (
            <ul className="ml-import__reasons">
              {preview.quarantine_reasons.map((reason) => <li key={reason.message}>{reason.rows} linha(s): {reason.message}</li>)}
            </ul>
          )}
          {preview.blocking && <Callout tone="negative" title="Publicação bloqueada">{preview.blocking}</Callout>}

          <div className="ml-import__actions">
            <button type="button" className="primary-button" onClick={() => void publish()} disabled={busy !== null || Boolean(preview.blocking)}>
              {busy === 'commit' ? 'Publicando…' : 'Publicar na base'}
            </button>
            <button type="button" className="secondary-button" onClick={() => void choose(null)} disabled={busy !== null}>Cancelar</button>
          </div>
        </div>
      )}

      {result && (
        <Callout tone="positive" title={result.idempotent ? 'Este arquivo já estava publicado' : 'Publicado'} icon={<CheckCircle2 size={16} />}>
          {formatInteger(result.rows_valid)} {result.kind === 'ml_sales' ? 'itens de venda' : result.kind === 'ml_campaigns' ? 'linhas de campanha por semana' : 'anúncios'} de {formatDate(result.period?.from)} a{' '}
          {formatDate(result.period?.to)} · lote {result.batch_id}. Todas as telas já usam estes dados.{' '}
          {onOpenQueries && <button type="button" className="link-button" onClick={onOpenQueries}>Abrir Consultas</button>}
        </Callout>
      )}
    </section>
  )
}
