import { useState } from 'react'
import { upload as postForm } from '../../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Callout, StatusPill } from '../../design-system/primitives'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

type Kind = 'ml_sales' | 'ml_ads' | 'ml_campaigns' | 'ml_campaign_summary' | 'ml_traffic' | 'ml_listing_performance'

type Preview = {
  detected: Kind | null
  message?: string
  label?: string
  recognized_as?: string | null
  recognized_status?: 'nao_precisa' | 'ainda_nao' | null
  supported?: string[]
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
  impression_share?: {
    won: string | null
    lost_budget: string | null
    lost_rank: string | null
    rows_with_share: number
    rows_without_share: number
  }
  grain?: 'day' | 'month'
  listings?: number
  listings_with_sales?: number
  visits_unique?: string
  sales_count?: string
  gross?: string | null
  conversion_pct?: string | null
  check_against_sales?: { days_compared: number; days_matching?: number; message: string } | null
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

type CommitResult = { batch_id: string; kind: Kind; idempotent: boolean; rows_valid: number; rows_quarantined?: number; period?: { from: string; to: string }; warnings?: string[] }

type Item = {
  file: File
  preview?: Preview
  result?: CommitResult
  error?: string
  state: 'lendo' | 'pronto' | 'publicando' | 'publicado' | 'nao_usado' | 'bloqueado' | 'erro'
}

const UNIT: Record<Kind, string> = {
  ml_sales: 'itens de venda',
  ml_campaigns: 'linhas de campanha por semana',
  ml_campaign_summary: 'linhas de campanha por período',
  ml_ads: 'anúncios',
  ml_traffic: 'dias ou meses de visitas',
  ml_listing_performance: 'anúncios e variações',
}

const STATE_LABEL: Record<Item['state'], { text: string; tone: 'info' | 'positive' | 'warning' | 'negative' | 'neutral' }> = {
  lendo: { text: 'Lendo…', tone: 'neutral' },
  pronto: { text: 'Pronto para publicar', tone: 'info' },
  publicando: { text: 'Publicando…', tone: 'neutral' },
  publicado: { text: 'Publicado', tone: 'positive' },
  nao_usado: { text: 'Não usado pelo app', tone: 'warning' },
  bloqueado: { text: 'Bloqueado', tone: 'negative' },
  erro: { text: 'Erro', tone: 'negative' },
}

/**
 * Relatórios do Mercado Livre sem mapear colunas: Vendas, Anúncios patrocinados por anúncio, Campanhas e
 * Desempenho dos produtos (visitas). Aceita vários arquivos de uma vez. A prévia não grava nada; a publicação só
 * acontece no botão. Arquivo conhecido que o app não usa diz o que é e por quê, em vez de "não reconhecido".
 */
export function MlReportImport({ onOpenQueries }: { onOpenQueries?: () => void }) {
  const queryClient = useQueryClient()
  const [items, setItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)

  const update = (index: number, patch: Partial<Item>) =>
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))

  const choose = async (files: FileList | null) => {
    const list = files ? Array.from(files) : []
    setItems(list.map((file) => ({ file, state: 'lendo' })))
    if (!list.length) return
    setBusy(true)
    for (const [index, file] of list.entries()) {
      try {
        const form = new FormData()
        form.append('file', file)
        const preview = await postForm<Preview>('/api/v1/ml-reports/preview', form)
        update(index, { preview, state: preview.detected === null ? 'nao_usado' : preview.blocking ? 'bloqueado' : 'pronto' })
      } catch (err) {
        update(index, { error: err instanceof Error ? err.message : 'Falha na leitura.', state: 'erro' })
      }
    }
    setBusy(false)
  }

  const publish = async (indexes: number[]) => {
    setBusy(true)
    for (const index of indexes) {
      const item = items[index]
      update(index, { state: 'publicando' })
      try {
        const form = new FormData()
        form.append('file', item.file)
        form.append('confirm', 'true')
        const result = await postForm<CommitResult>('/api/v1/ml-reports/commit', form)
        update(index, { result, state: 'publicado' })
      } catch (err) {
        update(index, { error: err instanceof Error ? err.message : 'Falha na publicação.', state: 'erro' })
      }
    }
    await queryClient.invalidateQueries()
    setBusy(false)
  }

  const ready = items.map((item, index) => (item.state === 'pronto' ? index : -1)).filter((index) => index >= 0)
  const single = items.length === 1 ? items[0] : null

  return (
    <section className="ml-import cg-panel" aria-labelledby="ml-import-title">
      <div className="ml-import__head">
        <FileSpreadsheet size={20} aria-hidden="true" />
        <div>
          <h3 id="ml-import-title">Relatórios do Mercado Livre, sem mapear colunas</h3>
          <p>
            Lidos direto: <b>Vendas</b> (Vendas → Exportar), <b>Anúncios patrocinados por anúncio</b> e <b>Campanhas</b> (Mercado Ads →
            Relatórios) e <b>Desempenho dos produtos</b> (Métricas → Exportar, por dia ou por mês), que traz visitas e conversão.
            Pode escolher vários de uma vez. O app reconhece cada arquivo pelo cabeçalho e mostra o que vai publicar. Dados do comprador não são lidos.
          </p>
        </div>
      </div>

      <label className="ml-import__drop">
        <UploadCloud size={18} aria-hidden="true" />
        <span>{items.length > 1 ? `${items.length} arquivos` : single ? single.file.name : 'Escolher um ou mais arquivos .xlsx'}</span>
        <input type="file" accept=".xlsx,.xlsm" multiple onChange={(event) => void choose(event.target.files)} />
      </label>

      {single && <SingleFile item={single} busy={busy} onPublish={() => void publish([0])} onCancel={() => void choose(null)} onOpenQueries={onOpenQueries} />}

      {items.length > 1 && (
        <div className="ml-import__batch">
          <table className="ml-import__table">
            <thead><tr><th>Arquivo</th><th>O que é</th><th>Período</th><th>Situação</th></tr></thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.file.name}>
                  <td className="ml-import__file">{item.file.name}</td>
                  <td>{item.preview?.label ?? item.preview?.recognized_as ?? (item.preview ? 'Não reconhecido' : '—')}</td>
                  <td>{item.preview?.period ? `${formatDate(item.preview.period.from)} a ${formatDate(item.preview.period.to)}` : '—'}</td>
                  <td>
                    <StatusPill tone={STATE_LABEL[item.state].tone}>{STATE_LABEL[item.state].text}</StatusPill>
                    {(item.error || item.preview?.blocking || (item.state === 'nao_usado' && item.preview?.message)) && (
                      <small className="ml-import__why">{item.error ?? item.preview?.blocking ?? item.preview?.message}</small>
                    )}
                    {item.result && <small className="ml-import__why">{item.result.idempotent ? 'Já estava publicado.' : `${formatInteger(item.result.rows_valid)} ${UNIT[item.result.kind]}.`}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ml-import__actions">
            <button type="button" className="primary-button" disabled={busy || ready.length === 0} onClick={() => void publish(ready)}>
              {busy ? 'Trabalhando…' : `Publicar ${ready.length} reconhecido${ready.length === 1 ? '' : 's'}`}
            </button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void choose(null)}>Limpar</button>
          </div>
        </div>
      )}
    </section>
  )
}

function SingleFile({ item, busy, onPublish, onCancel, onOpenQueries }: {
  item: Item; busy: boolean; onPublish: () => void; onCancel: () => void; onOpenQueries?: () => void
}) {
  const preview = item.preview
  const result = item.result
  if (item.state === 'lendo') return <p className="ml-import__status">Lendo o arquivo…</p>
  if (item.error && !result) return <Callout tone="negative" title="Não deu certo">{item.error}</Callout>
  if (!preview) return null
  if (preview.detected === null) {
    return (
      <Callout tone="warning" title={preview.recognized_as ? `${preview.recognized_as}: ${preview.recognized_status === 'nao_precisa' ? 'não precisa importar' : 'ainda não é lido pelo app'}` : 'Arquivo não reconhecido'}>
        {preview.message}
      </Callout>
    )
  }
  if (result) {
    return (
      <Callout tone="positive" title={result.idempotent ? 'Este arquivo já estava publicado' : 'Publicado'} icon={<CheckCircle2 size={16} />}>
        {formatInteger(result.rows_valid)} {UNIT[result.kind]} de {formatDate(result.period?.from)} a{' '}
        {formatDate(result.period?.to)} · lote {result.batch_id}. Todas as telas já usam estes dados.{' '}
        {onOpenQueries && <button type="button" className="link-button" onClick={onOpenQueries}>Abrir Consultas</button>}
      </Callout>
    )
  }
  const sales = preview.detected === 'ml_sales'
  const ads = preview.detected === 'ml_ads'
  const campaigns = preview.detected === 'ml_campaigns'
  const campaignSummary = preview.detected === 'ml_campaign_summary'
  const traffic = preview.detected === 'ml_traffic'
  const listingPerformance = preview.detected === 'ml_listing_performance'
  return (
    <div className="ml-import__preview">
      <div className="ml-import__title">
        <StatusPill tone="info">{preview.label}</StatusPill>
        <span>Período nos dados: <b>{formatDate(preview.period?.from)} a {formatDate(preview.period?.to)}</b></span>
      </div>
      <dl className="ml-import__grid">
        <div><dt>Linhas lidas</dt><dd>{formatInteger(preview.rows_read)}</dd></div>
        <div><dt>{sales ? 'Itens de venda válidos' : campaigns ? 'Linhas campanha × semana × espaço' : campaignSummary ? 'Linhas campanha × período' : traffic ? (preview.grain === 'day' ? 'Dias' : 'Meses') : listingPerformance ? 'Anúncios e variações' : 'Anúncios com atividade'}</dt><dd>{formatInteger(preview.rows_valid)}</dd></div>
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
        {campaignSummary && (
          <>
            <div><dt>Campanhas · períodos</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.weeks)}</dd></div>
            <div><dt>Gasto</dt><dd>{formatMoney(preview.spend)}</dd></div>
            <div><dt>Receita atribuída</dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
            <div><dt>ACOS · ROAS</dt><dd>{formatPercent(preview.acos_percent ?? null)} · {formatMultiple(preview.roas ?? null)}</dd></div>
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
        {traffic && (
          <>
            <div><dt>Visitas únicas</dt><dd>{formatInteger(preview.visits_unique == null ? null : Number(preview.visits_unique))}</dd></div>
            <div><dt>Vendas (contagem do ML)</dt><dd>{formatInteger(preview.sales_count == null ? null : Number(preview.sales_count))}</dd></div>
            <div><dt>Conversão</dt><dd>{formatPercent(preview.conversion_pct ?? null, { decimals: 2 })}</dd></div>
            <div><dt>Vendas brutas</dt><dd>{preview.gross == null ? 'não vem no relatório mensal' : formatMoney(preview.gross)}</dd></div>
          </>
        )}
        {listingPerformance && (
          <>
            <div><dt>Anúncios · que venderam</dt><dd>{formatInteger(preview.listings)} · {formatInteger(preview.listings_with_sales)}</dd></div>
            <div><dt>Visitas únicas (soma)</dt><dd>{formatInteger(preview.visits_unique == null ? null : Number(preview.visits_unique))}</dd></div>
            <div><dt>Vendas (contagem do ML)</dt><dd>{formatInteger(preview.sales_count == null ? null : Number(preview.sales_count))}</dd></div>
            <div><dt>Conversão</dt><dd>{formatPercent(preview.conversion_pct ?? null, { decimals: 2 })}</dd></div>
            <div><dt>Vendas brutas (arredondadas)</dt><dd>{formatMoney(preview.gross ?? null)}</dd></div>
          </>
        )}
      </dl>

      {listingPerformance && preview.changes && <p className="ml-import__note">{preview.changes.rule}</p>}
      {sales && preview.changes && (
        <p className="ml-import__changes">
          <b>{formatInteger(preview.changes.new_items)}</b> itens novos e <b>{formatInteger(preview.changes.updated_items)}</b> já
          publicados que serão atualizados. {preview.changes.rule}
        </p>
      )}
      {traffic && preview.check_against_sales && <p className="ml-import__note">{preview.check_against_sales.message}</p>}
      {traffic && preview.changes && <p className="ml-import__note">{preview.changes.rule}</p>}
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
      {campaignSummary && preview.impression_share && <ImpressionShareBlock share={preview.impression_share} />}
      {campaignSummary && preview.changes && <p className="ml-import__note">{preview.changes.rule}</p>}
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
      {preview.warnings && preview.warnings.length > 0 && (
        <ul className="ml-import__reasons" aria-label="Avisos da leitura">
          {preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      )}
      {preview.quarantine_reasons && preview.quarantine_reasons.length > 0 && (
        <ul className="ml-import__reasons">
          {preview.quarantine_reasons.map((reason) => <li key={reason.message}>{reason.rows} linha(s): {reason.message}</li>)}
        </ul>
      )}
      {preview.blocking && <Callout tone="negative" title="Publicação bloqueada">{preview.blocking}</Callout>}

      <div className="ml-import__actions">
        <button type="button" className="primary-button" onClick={onPublish} disabled={busy || Boolean(preview.blocking)}>
          {item.state === 'publicando' ? 'Publicando…' : 'Publicar na base'}
        </button>
        <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancelar</button>
      </div>
    </div>
  )
}

/**
 * Participação de impressões da conta, em duas causas que pedem ações opostas: perder por orçamento (a verba do dia
 * acabou → mais verba ajuda) ou por classificação (o anúncio perde o leilão → mais verba não ajuda). Sem participação
 * calculada nada é mostrado como 0%: vira traço.
 */
function ImpressionShareBlock({ share }: { share: NonNullable<Preview['impression_share']> }) {
  const lostRank = share.lost_rank == null ? null : Number(share.lost_rank)
  const lostBudget = share.lost_budget == null ? null : Number(share.lost_budget)
  const rankIsTheLimit = lostRank != null && lostBudget != null && lostRank >= 50 && lostBudget < 10
  return (
    <div className="ml-import__share">
      <dl className="ml-import__grid" aria-label="Participação de impressões">
        <div><dt>Ganhas</dt><dd>{formatPercent(share.won)}</dd></div>
        <div><dt>Perdidas por orçamento</dt><dd>{formatPercent(share.lost_budget)}</dd></div>
        <div><dt>Perdidas por classificação</dt><dd>{formatPercent(share.lost_rank)}</dd></div>
      </dl>
      {rankIsTheLimit && (
        <p className="ml-import__note">
          Quase tudo o que a campanha perde é por classificação, não por falta de verba: mais verba não aumenta as impressões.
          Segundo o Mercado Livre, a classificação depende da relevância do anúncio e do objetivo de retorno (ROAS objetivo) da campanha.
        </p>
      )}
    </div>
  )
}
