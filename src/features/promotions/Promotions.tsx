import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDownToLine, CircleDollarSign, Download, Printer, Search, Sparkles, Zap } from 'lucide-react'
import { PanelHeader } from '../overview/OverviewView'
import { csvCell, money, percentPoints, saveDownload } from '../overview/helpers'
import { type Promotion } from '../overview/types'
import { api } from '../../lib/api'
import { formatInteger, formatMoney } from '../../lib/format'
import { StatusPill } from '../../design-system/primitives'
import { CreateGrowthActionModal } from '../growth/CreateGrowthActionModal'
import type { GrowthActionDraft } from '../growth/types'

type PromoRecItem = {
  item_id: string
  raw_item_id: string
  seller_amount: string | null
  sku: string | null
  title: string | null
  stock: number | null
  units_sold: number
  gross_revenue: string | null
  unit_price: string | null
  cogs: string | null
  platform_fee_percent: string
  seller_shipping: string
  packaging_cost: string
  tax_rate_percent: string
  min_company_margin_percent: string
  captured_on: string
}

type PromoRecResponse = {
  available: boolean
  captured_on: string | null
  total: number
  filtered_total: number
  page: number
  page_size: number
  total_pages: number
  stats: {
    total_items: number
    with_cogs: number
    with_stock: number
    with_seller_amount: number
  }
  items: PromoRecItem[]
}

export function Promotions() {
  const [form, setForm] = useState<{
    sku_or_title: string
    original_price: number
    cogs: number | ''
    platform_fee_percent: number
    seller_shipping: number
    packaging_cost: number
    tax_rate_percent: number
    min_company_margin_percent: number
    proposed_discount_percent: number
    marketplace_cofunded_percent: number
    current_monthly_units: number
  }>({
    sku_or_title: 'Produto em análise',
    original_price: 199.9,
    cogs: 105,
    platform_fee_percent: 16,
    seller_shipping: 18,
    packaging_cost: 3,
    tax_rate_percent: 6,
    min_company_margin_percent: 12,
    proposed_discount_percent: 10,
    marketplace_cofunded_percent: 0,
    current_monthly_units: 100,
  })
  const [loadedNote, setLoadedNote] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [onlyMissingCogs, setOnlyMissingCogs] = useState(false)
  const [page, setPage] = useState(1)
  const [actionDraft, setActionDraft] = useState<GrowthActionDraft | null>(null)

  const recs = useQuery({
    queryKey: ['promo-recommendations', search, onlyMissingCogs, page],
    queryFn: () => {
      const qs = new URLSearchParams({ page: String(page), page_size: '15' })
      if (search.trim()) qs.set('search', search.trim())
      if (onlyMissingCogs) qs.set('only_missing_cogs', 'true')
      return api<PromoRecResponse>(`/api/v1/promotions/recommendations?${qs.toString()}`)
    },
  })

  const simulation = useMutation({
    mutationFn: (payload: typeof form) =>
      api<Promotion>('/api/v1/promotions/simulate', {
        method: 'POST',
        body: JSON.stringify({ ...payload, cogs: Number(payload.cogs) }),
      }),
  })

  const update = (key: keyof typeof form, value: string | number) => {
    setForm((current) => ({
      ...current,
      [key]: key === 'sku_or_title' ? String(value) : value === '' ? '' : Number(value),
    }))
    setFormError(null)
    simulation.reset()
  }

  const loadIntoSimulator = (item: PromoRecItem) => {
    const orig = item.unit_price ? Number(item.unit_price) : item.seller_amount ? Number(item.seller_amount) : form.original_price
    const hasCogs = item.cogs !== null
    setForm({
      sku_or_title: [item.sku, item.title ?? item.item_id].filter(Boolean).join(' · '),
      original_price: Number.isFinite(orig) && orig > 0 ? orig : form.original_price,
      cogs: hasCogs ? Number(item.cogs) : '',
      platform_fee_percent: Number(item.platform_fee_percent) || 16,
      seller_shipping: Number(item.seller_shipping) || 0,
      packaging_cost: Number(item.packaging_cost) || 0,
      tax_rate_percent: Number(item.tax_rate_percent) || 6,
      min_company_margin_percent: Number(item.min_company_margin_percent) || 12,
      proposed_discount_percent: 10,
      marketplace_cofunded_percent: 0,
      current_monthly_units: item.units_sold > 0 ? item.units_sold : 1,
    })
    setFormError(null)
    setLoadedNote(
      hasCogs
        ? `Item ${item.item_id} carregado com CMV real (${formatMoney(item.cogs)}).`
        : `Item ${item.item_id} carregado sem CMV cadastrado — informe o custo unitário antes de simular.`,
    )
    simulation.reset()
  }

  const handleSimulate = () => {
    if (form.cogs === '' || !Number.isFinite(Number(form.cogs)) || Number(form.cogs) <= 0) {
      setFormError('Informe o CMV unitário deste produto antes de simular.')
      return
    }
    setFormError(null)
    simulation.mutate(form)
  }

  const result = simulation.data
  const exportScenario = () => {
    if (!result) return
    const rows: Array<[string, string | number | null]> = [
      ['Produto / SKU', form.sku_or_title],
      ['Preço original', form.original_price],
      ['COGS unitário', form.cogs === '' ? null : form.cogs],
      ['Tarifa marketplace (%)', form.platform_fee_percent],
      ['Frete do vendedor', form.seller_shipping],
      ['Embalagem', form.packaging_cost],
      ['Imposto (%)', form.tax_rate_percent],
      ['Margem mínima (%)', form.min_company_margin_percent],
      ['Desconto proposto (%)', form.proposed_discount_percent],
      ['Cofinanciamento (%)', form.marketplace_cofunded_percent],
      ['Vendas mensais atuais', form.current_monthly_units],
      ['Veredito', result.verdict_badge],
      ['Preço promocional efetivo', result.effective_seller_price],
      ['Preço promocional proposto', result.proposed_promo_price],
      ['Preço piso permitido', result.min_allowed_promo_price],
      ['Margem atual (%)', result.original_margin_percent],
      ['Margem promocional (%)', result.promo_margin_percent],
      ['Aumento de volume de equilíbrio (%)', result.breakeven_volume_increase_percent],
      ['Armadilha de taxa fixa', result.has_fixed_fee_trap ? 'Sim' : 'Não'],
      ['Fundamento', result.rationale],
    ]
    const contents = `\ufeff${[['Campo', 'Valor'], ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`
    saveDownload(
      new Blob([contents], { type: 'text/csv;charset=utf-8' }),
      `dash-analytics-cenario-promocao-${new Date().toISOString().slice(0, 10)}.csv`,
    )
  }
  const fields: Array<[keyof typeof form, string, string]> = [
    ['sku_or_title', 'Produto / SKU', 'text'],
    ['original_price', 'Preço original', 'number'],
    ['cogs', 'COGS unitário', 'number'],
    ['platform_fee_percent', 'Tarifa do marketplace', 'number'],
    ['seller_shipping', 'Frete do vendedor', 'number'],
    ['packaging_cost', 'Embalagem', 'number'],
    ['tax_rate_percent', 'Imposto', 'number'],
    ['min_company_margin_percent', 'Margem mínima', 'number'],
    ['proposed_discount_percent', 'Desconto promocional', 'number'],
    ['marketplace_cofunded_percent', 'Cofinanciamento ML', 'number'],
    ['current_monthly_units', 'Vendas mensais', 'number'],
  ]

  const recData = recs.data

  return (
    <div className="content">
      <section className="toolbar-card">
        <div><h2 className="m-0 text-xl font-bold text-ink">Simulador da Central de Promoções</h2><p>Teste margem, desconto e cofinanciamento antes da ativação</p></div>
        {result && <span className={`promotion-verdict ${result.verdict.toLowerCase()}`}>{result.verdict_badge}</span>}
      </section>
      {loadedNote && (
        <p className="mb-3 rounded-md border border-line bg-surface-subtle px-3 py-2 text-xs text-muted">{loadedNote}</p>
      )}
      <section className="promotion-layout">
        <article className="panel promotion-form">
          <PanelHeader title="Premissas da promoção" subtitle="Dados de custo e oferta" action="Recalcular" />
          <div className="form-grid">
            {fields.map(([key, label, type]) => (
              <label key={key}>
                <span>{label}</span>
                <input
                  type={type}
                  value={form[key]}
                  placeholder={key === 'cogs' ? 'Informe o CMV' : undefined}
                  onChange={(event) => update(key, event.target.value)}
                />
              </label>
            ))}
          </div>
          {formError && <div className="import-error mt-2" role="alert">{formError}</div>}
          <p className="marketplace-missing-note">
            Estoque vendável entra automaticamente quando a planilha Top Vendas for importada. Itens sem CMV mostram &ldquo;Sem CMV&rdquo; na fila abaixo.
          </p>
          <button className="primary-button full" disabled={simulation.isPending} onClick={handleSimulate}>
            <CircleDollarSign size={17} /> {simulation.isPending ? 'Calculando...' : 'Simular promoção'}
          </button>
        </article>
        <article className="panel promotion-result">
          <PanelHeader title="Resultado financeiro" subtitle="Cálculo em tempo real" action="Auditar" />
          {result ? (
            <div className="result-content">
              <div className="margin-compare">
                <div><span>Margem atual</span><strong>{percentPoints(result.original_margin_percent)}</strong></div>
                <div className="arrow">→</div>
                <div><span>Margem promocional</span><strong>{percentPoints(result.promo_margin_percent)}</strong></div>
              </div>
              {result.has_fixed_fee_trap && <div className="risk-alert"><Zap size={16} /><div><strong>Armadilha de R$ 79 detectada</strong><span>O preço promocional cruza a faixa de taxa fixa.</span></div></div>}
              <div className="result-metrics">
                <div><span>Preço promocional</span><strong>{money(result.proposed_promo_price)}</strong></div>
                <div><span>Preço piso</span><strong>{money(result.min_allowed_promo_price)}</strong></div>
                <div><span>Aumento necessário</span><strong>{result.breakeven_volume_increase_percent == null ? '—' : percentPoints(result.breakeven_volume_increase_percent)}</strong></div>
              </div>
              <section className="promotion-decision-points">
                <h3>Pontos importantes para decisão</h3>
                <p className="rationale">{result.rationale}</p>
                {result.breakeven_volume_increase_percent == null && <p className="decision-note">Não há volume de equilíbrio calculável com estas premissas; não interprete o campo indisponível como zero.</p>}
                <div className="promotion-assumptions">
                  <strong>Premissas aplicadas</strong>
                  <span>Preço original: {money(form.original_price)} · COGS: {form.cogs === '' ? 'Não informado' : money(form.cogs)} · Frete seller: {money(form.seller_shipping)}</span>
                  <span>Tarifa: {form.platform_fee_percent}% · Imposto: {form.tax_rate_percent}% · Desconto: {form.proposed_discount_percent}% · Cofinanciamento: {form.marketplace_cofunded_percent}%</span>
                  <span>Margem mínima configurada: {form.min_company_margin_percent}% · Vendas mensais informadas: {form.current_monthly_units}</span>
                </div>
              </section>
              <div className="analysis-export-buttons promotion-export-actions">
                <button className="secondary-button" onClick={exportScenario}><Download size={14} /> Baixar cenário CSV</button>
                <button className="primary-button" onClick={() => window.print()}><Printer size={14} /> Salvar análise em PDF</button>
              </div>
            </div>
          ) : (
            <div className="empty-result"><Sparkles size={30} /><strong>Configure e simule uma promoção</strong><span>O resultado financeiro será calculado pelo motor oficial.</span></div>
          )}
          {simulation.error && <div className="import-error" role="alert">{simulation.error.message}</div>}
        </article>
      </section>

      <section className="panel mt-4" aria-label="Recomendações de promoções importadas">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="m-0 text-base font-bold text-ink">Anúncios recomendados para promoção</h3>
            <p className="m-0 text-xs text-muted">
              {recData?.available
                ? `${formatInteger(recData.stats.total_items)} anúncio(s) importado(s) · ${formatInteger(recData.stats.with_cogs)} com CMV · ${formatInteger(recData.stats.with_stock)} com estoque`
                : 'Importe a planilha Recomendações de Promoções (modelo_promocoes_rentabilidade.xlsx) em Dados › Importar planilhas para carregar os itens.'}
            </p>
          </div>
          {recData?.available && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative flex items-center">
                <Search size={14} className="pointer-events-none absolute left-2.5 text-muted" aria-hidden />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                  placeholder="Buscar MLB, SKU ou título"
                  className="h-8 rounded-md border border-line-strong bg-surface pl-8 pr-2.5 text-xs text-ink"
                />
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={onlyMissingCogs}
                  onChange={(e) => { setOnlyMissingCogs(e.target.checked); setPage(1) }}
                />
                Só sem CMV
              </label>
            </div>
          )}
        </div>

        {recData?.available && (
          <>
            <div className="table-wrap">
              <table className="mv-table">
                <thead>
                  <tr>
                    <th>MLB / Anúncio</th>
                    <th>SKU</th>
                    <th className="num">Estoque</th>
                    <th className="num">Preço médio</th>
                    <th className="num">Sug. vendedor</th>
                    <th className="num">CMV unit.</th>
                    <th className="num">Vendas</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {recData.items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="text-center text-xs text-muted">
                        Nenhum anúncio encontrado com os filtros atuais.
                      </td>
                    </tr>
                  ) : (
                    recData.items.map((item) => (
                      <tr key={item.item_id}>
                        <td>
                          <strong>{item.item_id}</strong>
                          {item.title && <small className="block max-w-xs truncate text-muted">{item.title}</small>}
                        </td>
                        <td>{item.sku ?? '—'}</td>
                        <td className="num tabular-nums">{item.stock !== null ? formatInteger(item.stock) : '—'}</td>
                        <td className="num tabular-nums">{formatMoney(item.unit_price, 'BRL', '—')}</td>
                        <td className="num tabular-nums">{formatMoney(item.seller_amount, 'BRL', '—')}</td>
                        <td className="num tabular-nums">
                          {item.cogs !== null ? formatMoney(item.cogs, 'BRL', '—') : <StatusPill tone="warning">Sem CMV</StatusPill>}
                        </td>
                        <td className="num tabular-nums">{item.units_sold > 0 ? formatInteger(item.units_sold) : '—'}</td>
                        <td className="num whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() =>
                                setActionDraft({
                                  title: `Testar promoção em ${item.sku ?? item.item_id}`,
                                  hypothesis: 'Entrar na promoção sugerida aumenta giro preservando margem líquida após CMV e tarifas.',
                                  lever: 'promocao',
                                  priority: 'baixa',
                                  target_type: item.sku ? 'sku' : 'conta',
                                  target_id: item.sku ?? 'CONTA',
                                  target_label: item.title ?? item.item_id,
                                  metric_key: 'units_sold',
                                  metric_label: 'Unidades vendidas',
                                  metric_unit: 'count',
                                  direction: 'higher',
                                })
                              }
                            >
                              + Ação
                            </button>
                            <button type="button" className="secondary-button" onClick={() => loadIntoSimulator(item)}>
                              <ArrowDownToLine size={12} aria-hidden /> Carregar no simulador
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {recData.total_pages > 1 && (
              <div className="mt-3 flex items-center justify-between text-xs text-muted">
                <span>
                  Página {recData.page} de {recData.total_pages} ({formatInteger(recData.filtered_total)} item(ns))
                </span>
                <div className="flex gap-2">
                  <button type="button" className="secondary-button" disabled={recData.page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Anterior
                  </button>
                  <button type="button" className="secondary-button" disabled={recData.page >= recData.total_pages} onClick={() => setPage((p) => p + 1)}>
                    Próxima
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <CreateGrowthActionModal
        open={actionDraft !== null}
        onClose={() => setActionDraft(null)}
        draft={actionDraft}
      />
    </div>
  )
}
