import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Check, Info, Save } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout, SectionHeading, Skeleton, StatusPill } from '../../design-system/primitives'
import {
  companyDreSchema,
  companyProfileSchema,
  markupSchema,
  readinessSchema,
  type CompanyProfile,
  type MarkupResult,
  type TaxRegime,
} from './schema'
import './CompanyProfileView.css'

const REGIMES: Array<{ id: TaxRegime; label: string }> = [
  { id: 'not_declared', label: 'Não declarado' },
  { id: 'mei', label: 'MEI' },
  { id: 'simples_nacional', label: 'Simples Nacional' },
  { id: 'lucro_presumido', label: 'Lucro Presumido' },
  { id: 'lucro_real', label: 'Lucro Real' },
]

const DRE_COMPETENCES = [
  { id: 'not_declared', label: 'Não declarada' },
  { id: 'order_approval', label: 'Aprovação do pedido' },
  { id: 'invoice_issuance', label: 'Emissão da nota fiscal' },
] as const

const GATE_LABELS: Record<string, string> = {
  company_net_profit: 'Lucro líquido da empresa',
  fixed_cost_allocation: 'Rateio de custo fixo',
  margin_guardrail: 'Guardrail de margem',
}

function normalizeDecimal(value: string): string | null {
  const cleaned = value.replace(/R\$/gi, '').replace(/\s/g, '').replace(',', '.').trim()
  return cleaned === '' ? null : cleaned
}

function CompanyForm({ profile, showForm = true, onNavigate }: { profile: CompanyProfile; showForm?: boolean; onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [regime, setRegime] = useState<TaxRegime>(profile.tax_regime)
  const [taxRate, setTaxRate] = useState(profile.effective_tax_rate_percent ?? '')
  const [fixedCost, setFixedCost] = useState(profile.monthly_fixed_cost ?? '')
  const [guardrail, setGuardrail] = useState(profile.min_margin_guardrail_percent ?? '')
  const [currency, setCurrency] = useState(profile.currency_code)
  const [timezone, setTimezone] = useState(profile.timezone)
  const [dreCompetence, setDreCompetence] = useState(profile.dre_competence)
  const [packagingCost, setPackagingCost] = useState(profile.packaging_cost ?? '')
  const [distributeAds, setDistributeAds] = useState(profile.distribute_ads_cost_to_orders)
  const [separateAds, setSeparateAds] = useState(profile.separate_advertising_from_profit)
  const [deductAdsDashboard, setDeductAdsDashboard] = useState(profile.deduct_ads_from_dashboard_profit)
  const [fullOutsourced, setFullOutsourced] = useState(profile.full_outsourced_distribution)
  const [fullCollectionM3, setFullCollectionM3] = useState(profile.full_collection_cost_per_m3 ?? '')
  const [fullItemsM3, setFullItemsM3] = useState(profile.full_items_per_m3 ?? '')
  const [fullPayCollection, setFullPayCollection] = useState(profile.full_pay_collection_to_warehouse)
  const [flexOutsourced, setFlexOutsourced] = useState(profile.flex_outsourced_distribution)
  const [flexCarrierCost, setFlexCarrierCost] = useState(profile.flex_carrier_cost ?? '')

  const readinessQuery = useQuery({
    queryKey: ['company-readiness'],
    queryFn: async () => readinessSchema.parse(await api<unknown>('/api/v1/company/readiness')).items,
  })

  const dreQuery = useQuery({
    queryKey: ['company-dre'],
    queryFn: async () => companyDreSchema.parse(await api<unknown>('/api/v1/company/dre')),
  })

  const [unitCost, setUnitCost] = useState('')
  const [feePercent, setFeePercent] = useState('16,00')
  const [units, setUnits] = useState('1000')
  const [markup, setMarkup] = useState<MarkupResult | null>(null)

  const markupMutation = useMutation({
    mutationFn: async (event: FormEvent) => {
      event.preventDefault()
      const response = await api<unknown>('/api/v1/company/pricing/markup', {
        method: 'POST',
        body: JSON.stringify({
          unit_cash_cost: normalizeDecimal(unitCost),
          platform_fee_percent: normalizeDecimal(feePercent),
          units: Number(units),
        }),
      })
      return markupSchema.parse(response)
    },
    onSuccess: (result) => setMarkup(result),
  })

  const mutation = useMutation({
    mutationFn: async (event: FormEvent) => {
      event.preventDefault()
      return api<unknown>('/api/v1/company/profile', {
        method: 'PUT',
        body: JSON.stringify({
          tax_regime: regime,
          effective_tax_rate_percent: normalizeDecimal(taxRate),
          monthly_fixed_cost: normalizeDecimal(fixedCost),
          min_margin_guardrail_percent: normalizeDecimal(guardrail),
          dre_competence: dreCompetence,
          packaging_cost: normalizeDecimal(packagingCost),
          distribute_ads_cost_to_orders: distributeAds,
          separate_advertising_from_profit: separateAds,
          deduct_ads_from_dashboard_profit: deductAdsDashboard,
          full_outsourced_distribution: fullOutsourced,
          full_collection_cost_per_m3: normalizeDecimal(fullCollectionM3),
          full_items_per_m3: normalizeDecimal(fullItemsM3),
          full_pay_collection_to_warehouse: fullPayCollection,
          flex_outsourced_distribution: flexOutsourced,
          flex_carrier_cost: normalizeDecimal(flexCarrierCost),
          currency_code: currency,
          timezone,
        }),
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['company-profile'] })
      queryClient.invalidateQueries({ queryKey: ['company-readiness'] })
      queryClient.invalidateQueries({ queryKey: ['company-dre'] })
      queryClient.invalidateQueries({ queryKey: ['diagnostics-summary'] })
    },
  })

  return (
    <div className="cmp-view">
      <Callout tone="info" title="Definições da empresa, não do canal">
        Regime tributário, alíquota efetiva e custos fixos não vêm da API do Mercado Livre. Sem
        essas definições, indicadores que dependem delas permanecem <strong>indisponíveis</strong> —
        nunca viram zero.{!showForm && onNavigate && <> Para mudar, use <button type="button" className="link-button" onClick={() => onNavigate('company')}>Configurações › Imposto e margem</button>.</>}
      </Callout>

      {showForm && <section className="cmp-grid">
        <form className="cmp-form" onSubmit={mutation.mutate}>
          <h2>Perfil financeiro</h2>
          <label>
            <span>Regime tributário</span>
            <select value={regime} onChange={(event) => setRegime(event.target.value as TaxRegime)}>
              {REGIMES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <label>
            <span>Alíquota efetiva (%)</span>
            <input inputMode="decimal" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} placeholder="Ex.: 25,00" />
            <small>Use ponto ou vírgula decimal. Vazio = não declarado.</small>
          </label>
          <label>
            <span>Custo fixo mensal (R$)</span>
            <input inputMode="decimal" value={fixedCost} onChange={(event) => setFixedCost(event.target.value)} placeholder="Ex.: 12000,00" />
            <small>Não é custo do pedido; entra no DRE da empresa por período.</small>
          </label>
          <label>
            <span>Guardrail de margem mínima (%)</span>
            <input inputMode="decimal" value={guardrail} onChange={(event) => setGuardrail(event.target.value)} placeholder="Ex.: 8,00" />
          </label>
          <div className="cmp-row">
            <label><span>Moeda</span><input value={currency} onChange={(event) => setCurrency(event.target.value)} maxLength={3} /></label>
            <label><span>Timezone</span><input value={timezone} onChange={(event) => setTimezone(event.target.value)} /></label>
          </div>

          <h3>Custos gerais</h3>
          <p className="cmp-note">Impostos e embalagem que valem para todo o negócio.</p>
          <label>
            <span>Competência da DRE</span>
            <select value={dreCompetence} onChange={(event) => setDreCompetence(event.target.value as typeof dreCompetence)}>
              {DRE_COMPETENCES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <small>O mês em que cada venda entra no relatório. Hoje a DRE usa a data do pedido da planilha; mudar a competência só vale quando a origem trouxer a data correspondente.</small>
          </label>
          <label>
            <span>Embalagem efetiva (R$)</span>
            <input inputMode="decimal" value={packagingCost} onChange={(event) => setPackagingCost(event.target.value)} placeholder="Ex.: 1,40" />
            <small>Valor aplicado hoje nos relatórios e como padrão da Calculadora.</small>
          </label>
          <label className="cmp-check">
            <input type="checkbox" checked={distributeAds} onChange={(event) => setDistributeAds(event.target.checked)} />
            <span><strong>Distribuir custo de Ads nos pedidos</strong><small>Ligado: cada pedido mostra uma estimativa do Ads do dia. Desligado: o Ads fica na DRE e em Publicidade.</small></span>
          </label>
          <label className="cmp-check">
            <input type="checkbox" checked={separateAds} onChange={(event) => setSeparateAds(event.target.checked)} />
            <span><strong>Separar publicidade do lucro</strong><small>Ligado: publicidade em linha à parte. Desligado: já entra no lucro líquido.</small></span>
          </label>
          <label className="cmp-check">
            <input type="checkbox" checked={deductAdsDashboard} onChange={(event) => setDeductAdsDashboard(event.target.checked)} />
            <span><strong>Descontar Ads do lucro no Dashboard</strong><small>Ligado: o card Lucro das vendas já sai descontado do Ads do período.</small></span>
          </label>

          <h3>Custos do Full</h3>
          <p className="cmp-note">Quanto você paga para operar no Full.</p>
          <label className="cmp-check">
            <input type="checkbox" checked={fullOutsourced} onChange={(event) => setFullOutsourced(event.target.checked)} />
            <span><strong>Usar distribuição terceirizada / Prep Center</strong><small>Aplica a taxa terceirizada no lugar da coleta própria.</small></span>
          </label>
          <label>
            <span>Custo da coleta por m³ (R$)</span>
            <input inputMode="decimal" value={fullCollectionM3} onChange={(event) => setFullCollectionM3(event.target.value)} placeholder="Ex.: 70,00" />
            <small>Usado na calculadora e no lucro até a fatura fechar.</small>
          </label>
          <label>
            <span>Itens por m³</span>
            <input inputMode="decimal" value={fullItemsM3} onChange={(event) => setFullItemsM3(event.target.value)} placeholder="Ex.: 50" />
            <small>Usado na calculadora e nos produtos sem medidas.</small>
          </label>
          <label className="cmp-check">
            <input type="checkbox" checked={fullPayCollection} onChange={(event) => setFullPayCollection(event.target.checked)} />
            <span><strong>Pagar coleta para galpão</strong><small>Inclui o custo de levar os itens até o galpão do Full.</small></span>
          </label>

          <h3>Custos do Flex</h3>
          <p className="cmp-note">Quanto você paga por entrega no Flex.</p>
          <label className="cmp-check">
            <input type="checkbox" checked={flexOutsourced} onChange={(event) => setFlexOutsourced(event.target.checked)} />
            <span><strong>Usar distribuição terceirizada / Prep Center</strong><small>Substitui a transportadora pelo custo terceirizado.</small></span>
          </label>
          <label>
            <span>Transportadora (R$)</span>
            <input inputMode="decimal" value={flexCarrierCost} onChange={(event) => setFlexCarrierCost(event.target.value)} placeholder="Ex.: 12,99" />
            <small>Custo por entrega no Flex informado nas suas configurações.</small>
          </label>
          <button type="submit" className="primary-button" disabled={mutation.isPending}>
            {mutation.isPending ? <Check size={14} /> : <Save size={14} />} Salvar definições
          </button>
          {mutation.isError && <p className="cmp-error">{mutation.error instanceof Error ? mutation.error.message : 'Falha ao salvar.'}</p>}
          <p className="cmp-updated">Atualizado em {formatDateTime(profile.updated_at)}</p>
        </form>

        <section className="cmp-gates">
          <h2>O que cada definição libera</h2>
          {readinessQuery.isLoading && <Skeleton lines={3} />}
          {readinessQuery.data && Object.entries(readinessQuery.data).map(([key, gate]) => (
            <div className="cmp-gate" key={key}>
              <StatusPill tone={gate.enabled ? 'positive' : 'warning'}>
                {gate.enabled ? 'Liberado' : 'Bloqueado'}
              </StatusPill>
              <div>
                <strong>{GATE_LABELS[key] ?? key}</strong>
                <p>{gate.enabled ? 'Definição declarada e disponível para cálculo.' : (gate.reason ?? 'Insuficiente para cálculo com acurácia.')}</p>
              </div>
            </div>
          ))}
          <div className="cmp-gate cmp-gate--note">
            <Building2 size={16} />
            <p>
              As definições são escopo de <code>workspace_id</code> + <code>profile_id</code>.
              Não exigem OAuth nem seller ID e não alteram anúncios, preços ou campanhas.
            </p>
          </div>
        </section>
      </section>}

      <section className="cmp-dre">
        <div className="cmp-dre__head">
          <h2>DRE da empresa</h2>
          <StatusPill tone={dreQuery.data?.status === 'complete_actual' ? 'positive' : 'warning'}>
            {dreQuery.data?.status === 'complete_actual' ? 'Resultado calculado' : 'Resultado indisponível'}
          </StatusPill>
        </div>
        <p className="cmp-dre__note">
          O imposto da empresa <strong>substitui</strong> o imposto declarado pelo canal — nunca é
          contado duas vezes. O custo fixo mensal entra apenas nesta visão.
        </p>
        {dreQuery.isLoading && <Skeleton lines={4} />}
        {dreQuery.data && (
          <>
            <div className="cmp-dre__totals">
              <div><span>Contribuição do canal</span><strong>{formatMoney(dreQuery.data.totals.channel_contribution_after_ads, profile.currency_code)}</strong></div>
              <div><span>Imposto do canal</span><strong>{formatMoney(dreQuery.data.totals.channel_tax_amount, profile.currency_code)}</strong></div>
              <div><span>Imposto da empresa</span><strong>{formatMoney(dreQuery.data.totals.company_tax_amount, profile.currency_code)}</strong></div>
              <div><span>Resultado da empresa</span><strong>{formatMoney(dreQuery.data.totals.company_profit, profile.currency_code)}</strong></div>
              <div><span>Margem da empresa</span><strong>{formatPercent(dreQuery.data.totals.company_margin_percent)}</strong></div>
              <div><span>Diferença vs. canal</span><strong>{formatMoney(dreQuery.data.totals.difference_vs_channel, profile.currency_code)}</strong></div>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Linha</th><th>Valor</th><th>Fórmula</th><th>Origem</th><th>Estado</th></tr></thead>
                <tbody>
                  {dreQuery.data.lines.map((line) => (
                    <tr key={line.key}>
                      <td>{line.label}</td>
                      <td>{formatMoney(line.amount, profile.currency_code)}</td>
                      <td><code>{line.formula}</code></td>
                      <td>{line.source}</td>
                      <td>{line.status === 'unavailable' ? 'Indisponível' : 'Declarado'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dreQuery.data.guardrail.min_margin_percent && (
              <p className="cmp-dre__guardrail">
                Guardrail de {formatPercent(dreQuery.data.guardrail.min_margin_percent)}:{' '}
                {dreQuery.data.guardrail.status === 'within' ? 'dentro do limite' :
                  dreQuery.data.guardrail.status === 'below' ? 'abaixo do limite' : 'indisponível'}
              </p>
            )}
            {dreQuery.data.warnings.length > 0 && (
              <ul className="an-warnings">{dreQuery.data.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
            )}
          </>
        )}
      </section>

      <section className="cmp-dre cmp-pricing">
        <div className="cmp-dre__head"><h2>Precificação por markup</h2><StatusPill tone="info">Simulação local · não altera anúncios</StatusPill></div>
        <p className="cmp-dre__note"><code>{markup?.formula ?? 'markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)'}</code></p>
        <form className="cmp-pricing__form" onSubmit={markupMutation.mutate}>
          <label><span>Custo de caixa unitário (R$)</span><input inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} placeholder="Ex.: 4,00" /></label>
          <label><span>Tarifa percentual (%)</span><input inputMode="decimal" value={feePercent} onChange={(event) => setFeePercent(event.target.value)} /></label>
          <label><span>Unidades projetadas</span><input inputMode="numeric" value={units} onChange={(event) => setUnits(event.target.value)} /></label>
          <button type="submit" className="primary-button" disabled={markupMutation.isPending}>Calcular preço</button>
        </form>
        {markupMutation.isError && <p className="cmp-error">{markupMutation.error instanceof Error ? markupMutation.error.message : 'Falha no cálculo.'}</p>}
        {markup && (
          <div className="cmp-pricing__result">
            <div><span>Markup</span><strong>{formatMultiple(markup.markup_multiplier)}</strong></div>
            <div><span>Preço recomendado</span><strong>{formatMoney(markup.recommended_unit_price, profile.currency_code)}</strong></div>
            <div><span>Receita projetada</span><strong>{formatMoney(markup.dre?.revenue ?? null, profile.currency_code)}</strong></div>
            <div><span>Lucro operacional</span><strong>{formatMoney(markup.dre?.operating_profit ?? null, profile.currency_code)}</strong></div>
            <div><span>Margem obtida</span><strong>{formatPercent(markup.dre?.operating_margin_percent ?? null)}</strong></div>
            <div><span>Meta atendida</span><strong>{markup.dre?.target_achieved == null ? 'Indisponível' : markup.dre.target_achieved ? 'Sim' : 'Não'}</strong></div>
          </div>
        )}
        {markup && markup.warnings.length > 0 && (
          <ul className="an-warnings">{markup.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        )}
      </section>
    </div>
  )
}

export function CompanyProfileView({ showForm = true, onNavigate }: { showForm?: boolean; onNavigate?: (view: string) => void } = {}) {
  const query = useQuery({
    queryKey: ['company-profile'],
    queryFn: async () => companyProfileSchema.parse(await api<unknown>('/api/v1/company/profile')),
  })

  return (
    <div className="content">
      <SectionHeading
        eyebrow="Governança financeira"
        title="Empresa"
        description="Definições que impactam o resultado financeiro e não dependem do canal de venda."
      />
      {query.isLoading && <Skeleton lines={4} />}
      {query.isError && (
        <Callout tone="negative" title="Não foi possível carregar o perfil da empresa">
          {query.error instanceof Error ? query.error.message : 'Falha desconhecida.'}
        </Callout>
      )}
      {query.data && <CompanyForm key={query.data.updated_at ?? 'new'} profile={query.data} showForm={showForm} onNavigate={onNavigate} />}
      <p className="cmp-footnote"><Info size={12} /> Definições persistidas em SQLite local (<code>data/sqlite/app.db</code>, ADR 0002); correções geram nova versão, sem apagar histórico.</p>
    </div>
  )
}
