import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CircleDollarSign, Download, Printer, Sparkles, Zap } from 'lucide-react'
import { PanelHeader } from '../overview/OverviewView'
import { csvCell, money, percentPoints, saveDownload } from '../overview/helpers'
import { type Promotion } from '../overview/types'
import { api } from '../../lib/api'

export function Promotions() {
  const [form, setForm] = useState({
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

  const simulation = useMutation({
    mutationFn: (payload: typeof form) =>
      api<Promotion>('/api/v1/promotions/simulate', { method: 'POST', body: JSON.stringify(payload) }),
  })

  const update = (key: keyof typeof form, value: string | number) => {
    setForm((current) => ({ ...current, [key]: typeof value === 'string' ? value : Number(value) }))
    simulation.reset()
  }

  const result = simulation.data
  const exportScenario = () => {
    if (!result) return
    const rows: Array<[string, string | number | null]> = [
      ['Produto / SKU', form.sku_or_title],
      ['Preço original', form.original_price],
      ['COGS unitário', form.cogs],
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

  return (
    <div className="content">
      <section className="toolbar-card">
        <div><h2 className="m-0 text-xl font-bold text-ink">Simulador da Central de Promoções</h2><p>Teste margem, desconto e cofinanciamento antes da ativação</p></div>
        {result && <span className={`promotion-verdict ${result.verdict.toLowerCase()}`}>{result.verdict_badge}</span>}
      </section>
      <section className="promotion-layout">
        <article className="panel promotion-form">
          <PanelHeader title="Premissas da promoção" subtitle="Dados de custo e oferta" action="Recalcular" />
          <div className="form-grid">
            {fields.map(([key, label, type]) => (
              <label key={key}><span>{label}</span><input type={type} value={form[key]} onChange={(event) => update(key, event.target.value)} /></label>
            ))}
          </div>
          <p className="marketplace-missing-note">Visitas orgânicas e estoque vendável ainda não têm uma base publicada nesta tela; esses indicadores ficam indisponíveis até existir uma fonte compatível.</p>
          <button className="primary-button full" disabled={simulation.isPending} onClick={() => simulation.mutate(form)}>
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
                  <span>Preço original: {money(form.original_price)} · COGS: {money(form.cogs)} · Frete seller: {money(form.seller_shipping)}</span>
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
    </div>
  )
}
