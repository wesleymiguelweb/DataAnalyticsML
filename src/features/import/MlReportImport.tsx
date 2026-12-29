import { useState } from 'react'
import { upload as postForm } from '../../lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { Callout, StatusPill, Term } from '../../design-system/primitives'
import { FONTES, MEDIDAS, type MedidaId } from '../../../frontend/contracts/glossary'
import { Button } from '../../design-system/Button'
import { formatDate, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { BaseProfile, type BaseProfileData } from './BaseProfile'
import { InformedDates } from './InformedDates'
import { appendHints, NEED_TITLE, PERIOD_SOURCE_LABEL, type Hints, type Need, type PeriodSource } from './hints'

type Kind = 'ml_sales' | 'ml_ads' | 'ml_ads_sales' | 'ml_campaigns' | 'ml_campaign_summary' | 'ml_traffic' | 'ml_listing_performance' | 'ml_business_evolution' | 'ml_listing_prices' | 'ml_top_sales' | 'ml_promo_recommendations' | 'ml_sale_problems'

type Preview = {
  detected: Kind | null
  /** O arquivo foi reconhecido, mas falta uma data que só você sabe (o título foi apagado ao tratar a base). */
  needs?: Need[]
  period_source?: PeriodSource
  captured_source?: 'file_name' | 'informed'
  message?: string
  label?: string
  /** Explicação da fonte e onde exportá-la no Mercado Livre, do glossário. */
  label_description?: string
  export_path?: string
  recognized_as?: string | null
  recognized_status?: 'nao_precisa' | 'ainda_nao' | null
  supported?: string[]
  period?: { from: string; to: string } | null
  rows_read?: number
  rows_valid?: number
  rows_quarantined?: number
  rows_without_activity?: number
  quarantine_reasons?: Array<{ message: string; rows: number }>
  columns?: { read: string[]; ignored: string[]; personal: number; missing: string[] }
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
    rows_with_share: number
    rows_without_share: number
    classes: Array<{ code: 'orcamento' | 'classificacao' | 'sem_gargalo'; rows: number; spend_pct: string | null }>
    lost_budget_max: string | null
    lost_rank_min: string | null
  }
  grain?: 'day' | 'month'
  listings?: number
  listings_with_sales?: number
  months?: number
  price_bands?: number
  buyer_types?: number
  unique_buyers_last_month?: string | null
  repurchase_pct_last_month?: string | null
  last_complete_month?: string | null
  visits_unique?: string
  sales_count?: string
  gross?: string | null
  conversion_pct?: string | null
  check_against_sales?: { days_compared: number; days_matching?: number; message: string } | null
  /** Vendas por publicidade: a receita por campanha conferida contra o relatório de campanha do mesmo período. */
  check_against_campaigns?: { status: 'confere' | 'diverge' | 'sem_base'; campaigns_compared: number; campaigns_matching: number; message: string }
  sponsored_ads?: number
  sold_ads?: number
  same_listing_share_pct?: string | null
  captured_at?: string
  with_channel_price?: number
  above_channel?: number
  median_gap_pct?: string | null
  on_sale?: number
  sold_only?: boolean
  unique_skus?: number
  total_stock?: string | null
  seller_amounts?: number
  changes?: {
    new_items?: number
    updated_items?: number
    rule: string
    already_published_same_period?: boolean
    same_file_already_published?: boolean
    replaces_periods?: Array<{ from: string; to: string }>
    conflicting_periods?: Array<{ from: string; to: string }>
    same_content_already_published?: boolean
  }
  blocking?: string
  warnings?: string[]
  /** Raio-X da base (info + describe) sobre as linhas já tratadas. */
  profile?: BaseProfileData
}

type DataFrameStatus = {
  store_version: number
  schema_version: string
  period_independent: boolean
  total_rows_standardized: number
  total_duplicates_removed: number
  global_completeness_pct: string | null
  unified_datasets: { by_month: number; by_week: number; by_listing: number }
  variables_count: number
  insights_count: number
}

type CommitResult = {
  batch_id: string
  kind: Kind
  idempotent: boolean
  rows_valid: number
  rows_quarantined?: number
  period?: { from: string; to: string }
  warnings?: string[]
  dataframe_status?: DataFrameStatus
}

type Item = {
  file: File
  preview?: Preview
  result?: CommitResult
  error?: string
  /** Datas informadas por você: vão na prévia e na publicação. */
  hints?: Hints
  state: 'lendo' | 'falta_data' | 'pronto' | 'publicando' | 'publicado' | 'nao_usado' | 'bloqueado' | 'erro'
}

const UNIT: Record<Kind, string> = {
  ml_sales: 'itens de venda',
  ml_campaigns: 'linhas de campanha por semana',
  ml_campaign_summary: 'linhas de campanha por período',
  ml_ads: 'anúncios',
  ml_ads_sales: 'combinações campanha × anúncio patrocinado × anúncio vendido',
  ml_traffic: 'dias ou meses de visitas',
  ml_listing_performance: 'anúncios e variações',
  ml_business_evolution: 'linhas de meses, faixas de preço e tipos de comprador',
  ml_listing_prices: 'anúncios e variações com preço',
  ml_top_sales: 'SKUs no Top Vendas',
  ml_promo_recommendations: 'anúncios sugeridos para promoção',
  ml_sale_problems: 'cancelamentos e reclamações',
}

/** Nome da medida pelo glossário, com a explicação ao passar o mouse. */
function M({ id }: { id: MedidaId }) {
  return <Term name={MEDIDAS[id].nome} description={MEDIDAS[id].descricao} />
}

const STATE_LABEL: Record<Item['state'], { text: string; tone: 'info' | 'positive' | 'warning' | 'negative' | 'neutral' }> = {
  lendo: { text: 'Lendo…', tone: 'neutral' },
  falta_data: { text: 'Falta uma data', tone: 'warning' },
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

  const read = async (index: number, file: File, hints?: Hints) => {
    update(index, { state: 'lendo', error: undefined, hints })
    try {
      const form = new FormData()
      form.append('file', file)
      appendHints(form, hints)
      const preview = await postForm<Preview>('/api/v1/ml-reports/preview', form)
      if (!preview || typeof preview !== 'object' || !('detected' in preview)) {
        throw new Error('Resposta inválida do servidor ao ler o arquivo.')
      }
      const state: Item['state'] = preview.detected === null ? 'nao_usado'
        : preview.needs?.length ? 'falta_data' : preview.blocking ? 'bloqueado' : 'pronto'
      update(index, { preview, state })
    } catch (err) {
      update(index, { error: err instanceof Error ? err.message : 'Falha na leitura.', state: 'erro' })
    }
  }

  const choose = async (list: File[]) => {
    setItems(list.map((file) => ({ file, state: 'lendo' })))
    if (!list.length) return
    setBusy(true)
    for (const [index, file] of list.entries()) await read(index, file)
    setBusy(false)
  }

  /** Lê de novo com as datas informadas: a nova prévia mostra o resultado antes de publicar. */
  const inform = async (index: number, hints: Hints) => {
    setBusy(true)
    await read(index, items[index].file, hints)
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
        appendHints(form, item.hints)
        const result = await postForm<CommitResult>('/api/v1/ml-reports/commit', form)
        update(index, { result, state: 'publicado' })
      } catch (err) {
        update(index, { error: err instanceof Error ? err.message : 'Falha na publicação.', state: 'erro' })
      }
    }
    await queryClient.invalidateQueries(undefined, { cancelRefetch: false })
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
            Lidos direto:{' '}
            {Object.values(FONTES).map((fonte, index, all) => (
              <span key={fonte.kind}>
                <b><Term name={fonte.nome} description={fonte.descricao} /></b> ({fonte.onde_exportar}){index < all.length - 1 ? '; ' : '. '}
              </span>
            ))}
            Pode escolher vários de uma vez. O app reconhece cada arquivo pelo cabeçalho e mostra o que vai publicar. Dados do comprador não são lidos.
          </p>
        </div>
      </div>

      <label className="ml-import__drop">
        <UploadCloud size={18} aria-hidden="true" />
        <span>{items.length > 1 ? `${items.length} arquivos` : single ? single.file.name : 'Escolher um ou mais arquivos .xlsx ou .csv'}</span>
        <input
          type="file"
          accept=".xlsx,.xlsm,.csv"
          multiple
          onChange={(event) => {
            const picked = Array.from(event.currentTarget.files ?? [])
            // Esvazia o campo: o navegador só dispara `change` quando a seleção muda, então, sem isto, escolher os
            // mesmos arquivos de novo (depois de "Limpar" ou para conferir o reenvio) não fazia nada.
            event.currentTarget.value = ''
            void choose(picked)
          }}
        />
      </label>

      {single && (
        <SingleFile item={single} busy={busy} onPublish={() => void publish([0])} onCancel={() => void choose([])}
          onInform={(hints) => void inform(0, hints)} onOpenQueries={onOpenQueries} />
      )}

      {items.length > 1 && (
        <div className="ml-import__batch">
          <table className="ml-import__table">
            <thead><tr><th>Arquivo</th><th>O que é</th><th>Período</th><th>Situação</th></tr></thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={item.file.name}>
                  <td className="ml-import__file">{item.file.name}</td>
                  <td>{item.preview?.label ? <Term name={item.preview.label} description={item.preview.label_description} /> : item.preview?.recognized_as ?? (item.preview ? 'Não reconhecido' : '—')}</td>
                  <td>{item.preview?.period ? `${formatDate(item.preview.period.from)} a ${formatDate(item.preview.period.to)}` : '—'}</td>
                  <td>
                    <StatusPill tone={STATE_LABEL[item.state].tone}>{STATE_LABEL[item.state].text}</StatusPill>
                    {(item.error || item.preview?.blocking || (item.state === 'nao_usado' && item.preview?.message)) && (
                      <small className="ml-import__why">{item.error ?? item.preview?.blocking ?? item.preview?.message}</small>
                    )}
                    {item.result && (
                      <small className="ml-import__why">
                        {item.result.idempotent ? 'Já estava publicado.' : `${formatInteger(item.result.rows_valid)} ${UNIT[item.result.kind]}.`}
                        {item.result.dataframe_status && (
                          <> · DataFrame v{item.result.dataframe_status.store_version} ({formatInteger(item.result.dataframe_status.total_rows_standardized)} reg.)</>
                        )}
                      </small>
                    )}
                    {item.preview && <QuarantineNote preview={item.preview} />}
                    <TwinNote items={items} index={index} />
                    {item.state === 'falta_data' && item.preview?.needs && (
                      <div className="mt-2 grid gap-2">
                        <small className="ml-import__why">{item.preview.message}</small>
                        <InformedDates needs={item.preview.needs} initial={item.hints} busy={busy} onApply={(hints) => void inform(index, hints)} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ml-import__actions">
            <button type="button" className="primary-button" disabled={busy || ready.length === 0} onClick={() => void publish(ready)}>
              {busy ? 'Trabalhando…' : `Publicar ${ready.length} reconhecido${ready.length === 1 ? '' : 's'}`}
            </button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void choose([])}>Limpar</button>
          </div>
        </div>
      )}
    </section>
  )
}

/**
 * Dois arquivos da mesma lista que são o mesmo relatório do mesmo período: ao publicar tudo, o que vem depois na lista
 * substitui o anterior (a regra é "vale a exportação publicada por último"). O arquivo não diz qual é mais novo, então
 * a tela avisa e deixa a conferência com quem exportou.
 */
function TwinNote({ items, index }: { items: Item[]; index: number }) {
  const mine = items[index].preview
  if (!mine?.detected || !mine.period) return null
  const twins = items.flatMap((other, i) => {
    const theirs = other.preview
    const same = i !== index && theirs?.detected === mine.detected
      && theirs.period?.from === mine.period?.from && theirs.period?.to === mine.period?.to
    return same ? [i] : []
  })
  if (twins.length === 0) return null
  const next = twins.find((i) => i > index)
  return (
    <small className="ml-import__why">
      {next !== undefined
        ? `Mesmo relatório e período de ${items[next].file.name}, que vem depois na lista: ao publicar tudo, ele substitui este.`
        : 'Mesmo relatório e período de outro arquivo desta lista: ao publicar tudo, este substitui o anterior.'}
      {' '}Confira qual é a exportação mais recente.
    </small>
  )
}

/** Linhas que ficaram fora dos totais, com o motivo. Sem isto a tabela de vários arquivos dizia "Pronto" e escondia a quarentena. */
function QuarantineNote({ preview }: { preview: Preview }) {
  const count = preview.rows_quarantined ?? 0
  if (count === 0) return null
  const reasons = preview.quarantine_reasons ?? []
  const shown = reasons.slice(0, 2).map((reason) => reason.message).join(' · ')
  const more = reasons.length - 2
  return (
    <small className="ml-import__why">
      {formatInteger(count)} {count === 1 ? 'linha ficou' : 'linhas ficaram'} em quarentena, fora dos totais
      {shown ? `: ${shown}${more > 0 ? ` (e mais ${more} motivo${more === 1 ? '' : 's'})` : ''}` : '.'}
    </small>
  )
}

function SingleFile({ item, busy, onPublish, onCancel, onInform, onOpenQueries }: {
  item: Item; busy: boolean; onPublish: () => void; onCancel: () => void; onInform: (hints: Hints) => void
  onOpenQueries?: () => void
}) {
  const [correcting, setCorrecting] = useState(false)
  const preview = item.preview
  const result = item.result
  if (item.state === 'lendo') return <p className="ml-import__status">Lendo o arquivo…</p>
  if (item.error && !result) {
    return (
      <div className="grid gap-3">
        <Callout tone="negative" title="Não deu certo">{item.error}</Callout>
        {item.hints && preview?.needs && (
          <InformedDates needs={preview.needs} initial={item.hints} busy={busy} onApply={onInform} />
        )}
      </div>
    )
  }
  if (!preview) return null
  if (preview.needs?.length) {
    return (
      <div className="grid gap-3">
        <Callout tone="warning" title={`${preview.label}: ${NEED_TITLE[preview.needs[0]].toLowerCase()}`}>
          {preview.message} A data informada fica registrada no lote como informada por você.
        </Callout>
        <InformedDates needs={preview.needs} initial={item.hints} busy={busy} onApply={onInform} />
        <div><Button size="sm" onClick={onCancel} disabled={busy}>Cancelar</Button></div>
      </div>
    )
  }
  if (preview.detected === null) {
    return (
      <Callout tone="warning" title={preview.recognized_as ? `${preview.recognized_as}: ${preview.recognized_status === 'nao_precisa' ? 'não precisa importar' : 'ainda não é lido pelo app'}` : 'Arquivo não reconhecido'}>
        {preview.message}
      </Callout>
    )
  }
  if (result) {
    const df = result.dataframe_status
    return (
      <Callout tone="positive" title={result.idempotent ? 'Este arquivo já estava publicado' : 'Publicado e padronizado no DataFrame'} icon={<CheckCircle2 size={16} />}>
        {formatInteger(result.rows_valid)} {UNIT[result.kind]} de {formatDate(result.period?.from)} a{' '}
        {formatDate(result.period?.to)} · lote {result.batch_id}.{' '}
        {df && (
          <>
            DataFrame v{df.store_version} atualizado (independente do período):{' '}
            <b>{formatInteger(df.total_rows_standardized)}</b> registros padronizados,{' '}
            <b>{formatInteger(df.total_duplicates_removed)}</b> duplicata(s) removida(s),{' '}
            <b>{df.unified_datasets.by_listing}</b> anúncios e <b>{df.unified_datasets.by_month}</b> meses cruzados
            {df.global_completeness_pct != null ? ` · completude ${formatPercent(df.global_completeness_pct, { decimals: 1 })}` : ''}.{' '}
          </>
        )}
        Todas as telas e cards já usam estes dados.{' '}
        {onOpenQueries && <button type="button" className="link-button" onClick={onOpenQueries}>Abrir Consultas</button>}
      </Callout>
    )
  }
  const sales = preview.detected === 'ml_sales'
  const ads = preview.detected === 'ml_ads'
  const adsSales = preview.detected === 'ml_ads_sales'
  const campaigns = preview.detected === 'ml_campaigns'
  const campaignSummary = preview.detected === 'ml_campaign_summary'
  const traffic = preview.detected === 'ml_traffic'
  const listingPerformance = preview.detected === 'ml_listing_performance'
  const business = preview.detected === 'ml_business_evolution'
  const prices = preview.detected === 'ml_listing_prices'
  const topSales = preview.detected === 'ml_top_sales'
  const promoRecs = preview.detected === 'ml_promo_recommendations'
  // Data que não veio escrita no arquivo pode ser corrigida aqui (nome de arquivo renomeado, exportação até outro dia).
  const source: PeriodSource | undefined = prices ? preview.captured_source : preview.period_source
  const correctable = source === 'file_name' || source === 'data' || source === 'informed'
  const correctNeeds: Need[] = prices ? ['captured_on'] : ['period']
  const current: Hints = prices
    ? { captured_on: preview.period?.from }
    : { period_start: preview.period?.from, period_end: preview.period?.to }
  return (
    <div className="ml-import__preview">
      <div className="ml-import__title">
        <StatusPill tone="info"><Term name={preview.label ?? ''} description={preview.label_description} /></StatusPill>
        {prices || topSales || promoRecs
          ? <span>Captura em <b>{formatDate(preview.period?.from)}</b>{preview.captured_at && preview.captured_source !== 'informed' ? ` às ${preview.captured_at.slice(11, 16)}` : ''}</span>
          : <span>Período: <b>{formatDate(preview.period?.from)} a {formatDate(preview.period?.to)}</b></span>}
        {source && source !== 'file' && <span className="text-xs text-muted">({PERIOD_SOURCE_LABEL[source]})</span>}
        {correctable && !correcting && (
          <Button size="sm" variant="ghost" onClick={() => setCorrecting(true)} disabled={busy}>
            {prices ? 'Corrigir o dia' : 'Corrigir o período'}
          </Button>
        )}
      </div>
      {correcting && (
        <InformedDates needs={correctNeeds} initial={current} busy={busy} applyLabel="Ler de novo com essas datas"
          onApply={(hints) => { setCorrecting(false); onInform(hints) }} />
      )}
      <dl className="ml-import__grid">
        <div><dt>Linhas lidas</dt><dd>{formatInteger(preview.rows_read)}</dd></div>
        <div><dt>{sales ? 'Itens de venda válidos' : campaigns ? 'Linhas campanha × semana × espaço' : campaignSummary ? 'Linhas campanha × período' : adsSales ? 'Combinações patrocinado × vendido' : traffic ? (preview.grain === 'day' ? 'Dias' : 'Meses') : listingPerformance || prices ? 'Anúncios e variações' : business ? 'Meses, faixas e tipos de comprador' : topSales ? 'SKUs válidos' : promoRecs ? 'Anúncios recomendados' : 'Anúncios com atividade'}</dt><dd>{formatInteger(preview.rows_valid)}</dd></div>
        <div><dt>Em quarentena</dt><dd>{formatInteger(preview.rows_quarantined)}</dd></div>
        {sales && (
          <>
            <div><dt><M id="pedidos" /></dt><dd>{formatInteger(preview.orders)}</dd></div>
            <div><dt><M id="faturamento_bruto" /></dt><dd>{formatMoney(preview.gross_revenue)}</dd></div>
            <div><dt>Cancelados/devolvidos</dt><dd>{formatInteger(preview.cancelled_or_returned_lines)} itens</dd></div>
          </>
        )}
        {campaigns && (
          <>
            <div><dt>Campanhas · semanas</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.weeks)}</dd></div>
            <div><dt><M id="gasto_ads" /></dt><dd>{formatMoney(preview.spend)}</dd></div>
            <div><dt><M id="receita_ads" /></dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
            <div><dt><M id="cpc" /></dt><dd>{formatMoney(preview.cpc ?? null)}</dd></div>
          </>
        )}
        {campaignSummary && (
          <>
            <div><dt>Campanhas · períodos</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.weeks)}</dd></div>
            <div><dt><M id="gasto_ads" /></dt><dd>{formatMoney(preview.spend)}</dd></div>
            <div><dt><M id="receita_ads" /></dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
            <div><dt><M id="acos" /> · <M id="roas" /></dt><dd>{formatPercent(preview.acos_percent ?? null)} · {formatMultiple(preview.roas ?? null)}</dd></div>
          </>
        )}
        {adsSales && (
          <>
            <div><dt>Campanhas · anúncios patrocinados</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.sponsored_ads)}</dd></div>
            <div><dt><M id="receita_ads" /></dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
            <div><dt>Receita do próprio anúncio</dt><dd>{formatPercent(preview.same_listing_share_pct ?? null)}</dd></div>
            <div><dt>Vendas por publicidade</dt><dd>{formatInteger(preview.orders)}</dd></div>
          </>
        )}
        {ads && (
          <>
            <div><dt><M id="gasto_ads" /></dt><dd>{formatMoney(preview.spend)}</dd></div>
            <div><dt><M id="receita_ads" /></dt><dd>{formatMoney(preview.attributed_revenue)}</dd></div>
            <div><dt><M id="acos" /> · <M id="roas" /></dt><dd>{formatPercent(preview.acos_percent ?? null)} · {formatMultiple(preview.roas ?? null)}</dd></div>
            <div><dt>Campanhas · anúncios</dt><dd>{formatInteger(preview.campaigns)} · {formatInteger(preview.ads)}</dd></div>
          </>
        )}
        {traffic && (
          <>
            <div><dt><M id="visitas" /></dt><dd>{formatInteger(preview.visits_unique == null ? null : Number(preview.visits_unique))}</dd></div>
            <div><dt><M id="vendas_ml" /></dt><dd>{formatInteger(preview.sales_count == null ? null : Number(preview.sales_count))}</dd></div>
            <div><dt><M id="conversao" /></dt><dd>{formatPercent(preview.conversion_pct ?? null, { decimals: 2 })}</dd></div>
            <div><dt><M id="vendas_brutas" /></dt><dd>{preview.gross == null ? 'não vem no relatório mensal' : formatMoney(preview.gross)}</dd></div>
          </>
        )}
        {listingPerformance && (
          <>
            <div><dt>Anúncios · que venderam</dt><dd>{formatInteger(preview.listings)} · {formatInteger(preview.listings_with_sales)}</dd></div>
            <div><dt><M id="visitas" /></dt><dd>{formatInteger(preview.visits_unique == null ? null : Number(preview.visits_unique))}</dd></div>
            <div><dt><M id="vendas_ml" /></dt><dd>{formatInteger(preview.sales_count == null ? null : Number(preview.sales_count))}</dd></div>
            <div><dt><M id="conversao" /></dt><dd>{formatPercent(preview.conversion_pct ?? null, { decimals: 2 })}</dd></div>
            <div><dt><M id="vendas_brutas_anuncios" /></dt><dd>{formatMoney(preview.gross ?? null)}</dd></div>
          </>
        )}
        {prices && (
          <>
            <div><dt>Anúncios</dt><dd>{formatInteger(preview.listings)}</dd></div>
            <div><dt>Acima do <Term name="preço em outros canais" description={MEDIDAS.preco_outros_canais.descricao} /></dt><dd>{formatInteger(preview.above_channel)} de {formatInteger(preview.with_channel_price)}</dd></div>
            <div><dt><Term name="Diferença mediana para outros canais" description={MEDIDAS.diferenca_outros_canais.descricao} /></dt><dd>{formatPercent(preview.median_gap_pct ?? null, { decimals: 2 })}</dd></div>
            <div><dt>Em promoção</dt><dd>{formatInteger(preview.on_sale)}</dd></div>
          </>
        )}
        {business && (
          <>
            <div><dt>Meses · faixas · tipos</dt><dd>{formatInteger(preview.months)} · {formatInteger(preview.price_bands)} · {formatInteger(preview.buyer_types)}</dd></div>
            <div><dt>Compradores no último mês completo</dt><dd>{formatInteger(preview.unique_buyers_last_month == null ? null : Number(preview.unique_buyers_last_month))}</dd></div>
            <div><dt>Recompra no último mês completo</dt><dd>{formatPercent(preview.repurchase_pct_last_month ?? null, { decimals: 2 })}</dd></div>
          </>
        )}
        {topSales && (
          <>
            <div><dt>SKUs distintos</dt><dd>{formatInteger(preview.unique_skus ?? preview.rows_valid)}</dd></div>
            <div><dt>Unidades vendidas</dt><dd>{formatInteger(preview.units == null ? null : Number(preview.units))}</dd></div>
            <div><dt>Faturamento bruto</dt><dd>{formatMoney(preview.gross_revenue ?? null)}</dd></div>
            <div><dt>Estoque informado</dt><dd>{preview.total_stock != null ? formatInteger(Number(preview.total_stock)) : '—'}</dd></div>
          </>
        )}
        {promoRecs && (
          <>
            <div><dt>Anúncios recomendados</dt><dd>{formatInteger(preview.listings ?? preview.rows_valid)}</dd></div>
            <div><dt>Com valor vendedor sugerido</dt><dd>{formatInteger(preview.seller_amounts)}</dd></div>
          </>
        )}
      </dl>

      {business && preview.changes && <p className="ml-import__note">{preview.changes.rule}</p>}
      {(listingPerformance || prices) && preview.changes && <p className="ml-import__note">{preview.changes.rule}</p>}
      {sales && preview.changes && (
        <p className="ml-import__changes">
          <b>{formatInteger(preview.changes.new_items)}</b> itens novos e <b>{formatInteger(preview.changes.updated_items)}</b> já
          publicados que serão atualizados. {preview.changes.rule}
        </p>
      )}
      {adsSales && preview.check_against_campaigns && (
        <p className="ml-import__note" data-status={preview.check_against_campaigns.status}>
          {preview.check_against_campaigns.status === 'confere' ? '✓ ' : preview.check_against_campaigns.status === 'diverge' ? '⚠ ' : ''}
          {preview.check_against_campaigns.message}
        </p>
      )}
      {adsSales && preview.changes && (
        <p className="ml-import__note">
          {preview.changes.replaces_periods && preview.changes.replaces_periods.length > 0
            ? `Substitui o que já está publicado de ${preview.changes.replaces_periods.map((p) => `${formatDate(p.from)} a ${formatDate(p.to)}`).join('; ')}. `
            : ''}
          {preview.changes.rule}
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
      {ads && preview.changes?.already_published_same_period && preview.changes?.same_file_already_published && (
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
        <ul className="ml-import__reasons" aria-label="Linhas em quarentena">
          {preview.quarantine_reasons.map((reason) => <li key={reason.message}>{reason.rows} linha(s): {reason.message}</li>)}
        </ul>
      )}
      {preview.columns && preview.columns.missing.length > 0 && (
        <Callout tone="warning" title="Este arquivo não traz colunas que o anterior tinha">
          {preview.columns.missing.join(', ')}. O que depende delas fica sem dado neste período. Se não era para faltar, exporte de novo com todas as colunas.
        </Callout>
      )}
      {preview.columns && (
        <details className="text-xs leading-normal text-muted">
          <summary className="cursor-pointer">
            {formatInteger(preview.columns.read.length)} colunas lidas{preview.columns.ignored.length > 0 && `, ${formatInteger(preview.columns.ignored.length)} sem uso`}{preview.columns.personal > 0 && `, ${formatInteger(preview.columns.personal)} do comprador nunca lidas`}
          </summary>
          <p className="m-0 mt-1"><b>Lidas:</b> {preview.columns.read.join(', ')}.</p>
          {preview.columns.ignored.length > 0 && <p className="m-0 mt-1"><b>Sem uso:</b> {preview.columns.ignored.join(', ')}.</p>}
        </details>
      )}
      {preview.profile && <BaseProfile profile={preview.profile} />}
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

const SHARE_CLASS_LABEL = {
  classificacao: 'Limitadas por classificação',
  orcamento: 'Limitadas por orçamento',
  sem_gargalo: 'Sem gargalo claro',
} as const

/**
 * Por que as campanhas perdem impressões, em duas causas que pedem ações opostas: o orçamento do dia acabou (mais
 * verba ajuda) ou o anúncio perde o leilão por classificação (mais verba não ajuda). A participação do Mercado Ads é
 * nativa de cada campanha e período e não é aditiva, então não há média: cada linha é classificada pelos próprios
 * valores e o que se mostra é contagem e fatia do gasto. Sem participação calculada, nada vira 0%.
 */
function ImpressionShareBlock({ share }: { share: NonNullable<Preview['impression_share']> }) {
  if (share.rows_with_share === 0) {
    return (
      <p className="ml-import__note">
        Nenhuma linha trouxe participação de impressões calculada pelo Mercado Livre; ela fica indisponível, não zero.
      </p>
    )
  }
  const spendOf = (code: string) => share.classes.find((c) => c.code === code)?.spend_pct
  const rankSpend = spendOf('classificacao') == null ? null : Number(spendOf('classificacao'))
  const budgetSpend = spendOf('orcamento') == null ? null : Number(spendOf('orcamento'))
  return (
    <div className="ml-import__share">
      <dl className="ml-import__grid" aria-label="Por que as campanhas perdem impressões">
        {share.classes.map((c) => (
          <div key={c.code}>
            <dt>{SHARE_CLASS_LABEL[c.code]}</dt>
            <dd>
              {c.rows} de {share.rows_with_share} campanhas-período
              {c.spend_pct != null && <> · {formatPercent(c.spend_pct)} do gasto</>}
            </dd>
          </div>
        ))}
      </dl>
      {rankSpend != null && rankSpend >= 50 && (
        <p className="ml-import__note">
          A maior parte do gasto está em campanhas que perdem por classificação, não por falta de verba: mais verba não aumenta as impressões.
          Segundo o Mercado Livre, a classificação depende da relevância do anúncio e do objetivo de retorno (ROAS objetivo) da campanha.
        </p>
      )}
      {budgetSpend != null && budgetSpend >= 50 && (
        <p className="ml-import__note">
          A maior parte do gasto está em campanhas cujo orçamento diário acaba antes do fim do dia: nelas, mais verba aumenta as impressões.
        </p>
      )}
    </div>
  )
}
