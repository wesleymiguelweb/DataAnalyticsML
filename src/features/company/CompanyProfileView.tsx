import { useState, type FormEvent } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Info } from 'lucide-react'
import { api } from '../../lib/api'
import { formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout, SectionHeading, Skeleton, StatusPill } from '../../design-system/primitives'
import {
  companyDreSchema,
  companyProfileSchema,
  markupSchema,
  type CompanyProfile,
  type MarkupResult,
} from './schema'
// Estilos de outras telas que este arquivo reaproveita (declarados aqui: cada tela baixa só o CSS que usa).
import '../analysis/AnalysisWorkbench.css'

const SECTION = 'rounded-lg border border-line bg-surface p-3.5'
const HEAD = 'flex items-center justify-between gap-2'
const TITLE2 = 'm-0 text-xs font-bold text-text'
const NOTE = 'm-0 mt-2 mb-3 max-w-[110ch] text-xs leading-normal text-muted'
const TILES =
  'grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2 [&>div]:rounded-md [&>div]:border [&>div]:border-line [&>div]:bg-surface-subtle [&>div]:px-2.5 [&>div]:py-2 [&_span]:block [&_span]:text-xs [&_span]:font-bold [&_span]:tracking-wide [&_span]:text-faint [&_span]:uppercase [&_strong]:mt-0.5 [&_strong]:block [&_strong]:text-sm [&_strong]:font-bold [&_strong]:tabular-nums [&_strong]:text-text'
const FORM =
  'mb-3 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] items-end gap-2.5 [&_label]:flex [&_label]:flex-col [&_label]:gap-1 [&_span]:text-xs [&_span]:font-bold [&_span]:tracking-wide [&_span]:text-faint [&_span]:uppercase [&_input]:h-9 [&_input]:rounded-md [&_input]:border [&_input]:border-line [&_input]:bg-surface [&_input]:px-2.5 [&_input]:text-sm [&_input]:text-ink'

function normalizeDecimal(value: string): string | null {
  const cleaned = value.replace(/R\$/gi, '').replace(/\s/g, '').replace(',', '.').trim()
  return cleaned === '' ? null : cleaned
}

function CompanyForm({ profile, onNavigate }: { profile: CompanyProfile; onNavigate?: (view: string) => void }) {
  const dreQuery = useQuery({
    queryKey: ['company-dre'],
    queryFn: async () => companyDreSchema.parse(await api<unknown>('/api/v1/company/dre')),
  })

  const [unitCost, setUnitCost] = useState('')
  const [feePercent, setFeePercent] = useState('16,00')
  const [units, setUnits] = useState('1000')
  const [markup, setMarkup] = useState<MarkupResult | null>(null)

  const validCost = /^\d+(\.\d+)?$/.test(normalizeDecimal(unitCost) ?? '') && Number(normalizeDecimal(unitCost)) > 0
  const validUnits = /^\d+$/.test(units.trim()) && Number(units) > 0
  const markupMissing = !validCost ? 'Informe o custo de caixa unitário (número maior que zero).' : !validUnits ? 'Informe as unidades projetadas (número inteiro).' : null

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

  return (
    <div className="flex flex-col gap-3 font-sans">
      <Callout tone="info" title="Definições da empresa, não do canal">
        Regime tributário, alíquota efetiva e custos fixos não vêm da API do Mercado Livre. Sem
        essas definições, indicadores que dependem delas permanecem <strong>indisponíveis</strong> —
        nunca viram zero.{onNavigate && <> Para mudar, use <button type="button" className="link-button" onClick={() => onNavigate('company')}>Configurações › Imposto e margem</button>.</>}
      </Callout>

      <section className={SECTION}>
        <div className={HEAD}>
          <h2 className={TITLE2}>DRE da empresa</h2>
          <StatusPill tone={dreQuery.data?.status === 'complete_actual' ? 'positive' : 'warning'}>
            {dreQuery.data?.status === 'complete_actual' ? 'Resultado calculado' : 'Resultado indisponível'}
          </StatusPill>
        </div>
        <p className={NOTE}>
          O imposto da empresa <strong>substitui</strong> o imposto declarado pelo canal — nunca é
          contado duas vezes. O custo fixo mensal entra apenas nesta visão.
        </p>
        {dreQuery.isLoading && <Skeleton lines={4} />}
        {dreQuery.data && (
          <>
            <div className={`${TILES} mb-3`}>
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
                      <td><code className="text-xs text-muted">{line.formula}</code></td>
                      <td>{line.source}</td>
                      <td>{line.status === 'unavailable' ? 'Indisponível' : 'Declarado'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {dreQuery.data.guardrail.min_margin_percent && (
              <p className="m-0 mt-2.5 text-xs text-muted">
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

      <section className={SECTION}>
        <div className={HEAD}><h2 className={TITLE2}>Precificação por markup</h2><StatusPill tone="info">Simulação local · não altera anúncios</StatusPill></div>
        <p className={NOTE}><code className="text-xs text-muted">{markup?.formula ?? 'markup = 1 / (1 - despesa_fixa% - despesa_variável% - lucro_alvo%)'}</code></p>
        <form className={FORM} onSubmit={markupMutation.mutate}>
          <label><span>Custo de caixa unitário (R$)</span><input inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} placeholder="Ex.: 4,00" /></label>
          <label><span>Tarifa percentual (%)</span><input inputMode="decimal" value={feePercent} onChange={(event) => setFeePercent(event.target.value)} /></label>
          <label><span>Unidades projetadas</span><input inputMode="numeric" value={units} onChange={(event) => setUnits(event.target.value)} /></label>
          <button type="submit" className="primary-button" disabled={markupMutation.isPending || markupMissing !== null}>Calcular preço</button>
        </form>
        {markupMissing && <p className={NOTE}>{markupMissing}</p>}
        {markupMutation.isError && <p className="text-xs text-negative">{markupMutation.error instanceof Error ? markupMutation.error.message : 'Falha no cálculo.'}</p>}
        {markup && (
          <div className={TILES}>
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

export function CompanyProfileView({ onNavigate }: { onNavigate?: (view: string) => void } = {}) {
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
      {query.data && <CompanyForm key={query.data.updated_at ?? 'new'} profile={query.data} onNavigate={onNavigate} />}
      <p className="m-0 flex items-center gap-1.5 text-xs text-faint"><Info size={12} /> Definições persistidas em SQLite local (<code>data/sqlite/app.db</code>, ADR 0002); correções geram nova versão, sem apagar histórico.</p>
    </div>
  )
}
