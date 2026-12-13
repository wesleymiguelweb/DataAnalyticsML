import { formatMoney } from '../../lib/format'
import { DataStateBadge, Skeleton } from '../../design-system/primitives'
import type { FinancialOverviewPayload } from '../../../frontend/contracts/analytics'
import { FinancialHighlights } from './FinancialHighlights'

type Props = {
  data?: FinancialOverviewPayload
  loading?: boolean
  onNavigate: (view: string) => void
}

const MISSING_LABELS: Record<string, string> = {
  net_revenue: 'Receita líquida',
  sale_fee: 'Tarifa do canal',
  shipping_cost: 'Frete do vendedor',
  tax_amount: 'Imposto do canal',
  cogs: 'Custo unitário (COGS)',
  contribution_before_ads: 'Contribuição pré-Ads',
  ads_spend: 'Gasto em publicidade (Ads)',
  same_period: 'Período igual entre vendas e Ads',
  same_currency: 'Mesma moeda em vendas e Ads',
}

function missingNames(missing: string[]): string[] {
  return missing.map((name) => MISSING_LABELS[name] ?? name)
}

function Kpi({
  label,
  value,
  currency,
  hint,
  status,
}: {
  label: string
  value: string | null | undefined
  currency: string
  hint: string
  status?: string
}) {
  return (
    <article className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-text">{label}</span>
        {status && status !== 'unavailable' && <DataStateBadge state={status} />}
      </div>
      <strong className={value == null ? 'text-base font-bold text-faint' : 'text-2xl font-bold leading-none text-ink'}>
        {value == null ? '—' : formatMoney(value, currency)}
      </strong>
      <p className="m-0 text-xs leading-normal text-muted">{hint}</p>
    </article>
  )
}

export function SimpleFinancialOverview({ data, loading, onNavigate }: Props) {
  if (loading && !data) {
    return <Skeleton lines={4} />
  }

  const currency = data?.currency_code ?? 'BRL'
  const simple = data?.simple

  const grossRevenue = simple?.gross_revenue ?? data?.cards.find((card) => card.id === 'gross_revenue')?.value ?? null
  const marginBeforeAds = simple?.margin_before_ads ?? null
  const marginAfterAds = simple?.margin_after_ads ?? null

  const marginBeforeMissing = simple?.margin_before_ads_missing ?? ['contribution_before_ads']
  const marginAfterMissing = simple?.margin_after_ads_missing ?? marginBeforeMissing
  const whatIsMissing = missingNames(marginAfterAds == null ? marginAfterMissing : [])
  const canFillCost = marginBeforeMissing.includes('cogs') || marginAfterMissing.includes('cogs')

  return (
    <div className="flex flex-col gap-3 font-sans">
      <section className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-[repeat(3,minmax(180px,1fr))]" aria-label="Resumo financeiro principal">
        <Kpi
          label="Receita reconhecida"
          value={grossRevenue}
          currency={currency}
          hint="Vendas sem as canceladas e devolvidas. O faturamento bruto do Resumo inclui todas as vendas."
          status={grossRevenue == null ? 'unavailable' : undefined}
        />
        <Kpi
          label="Margem Bruta / Pré-Ads"
          value={marginBeforeAds}
          currency={currency}
          hint="Contribuição antes da publicidade: receita líquida − CMV − imposto − tarifa − frete."
          status={marginBeforeAds == null ? 'unavailable' : undefined}
        />
        <Kpi
          label="Margem Pós Ads"
          value={marginAfterAds}
          currency={currency}
          hint="Contribuição pré-Ads menos gasto efetivo em publicidade."
          status={marginAfterAds == null ? 'unavailable' : undefined}
        />
      </section>

      {marginAfterAds == null && (
        <div className="flex flex-col items-start justify-between gap-3 rounded-md border border-warning bg-warning-soft p-3 min-[900px]:flex-row min-[900px]:items-center" role="note">
          <div>
            <strong>Falta pouco para concluir sua margem</strong>
            <p className="m-0 mt-1 text-xs leading-normal text-warning">
              {whatIsMissing.length > 0
                ? `Complete: ${whatIsMissing.join(', ')}.`
                : 'Dados insuficientes ou moeda/período incompatíveis para calcular.'}
            </p>
          </div>
          <button type="button" className="primary-button" onClick={() => onNavigate('planning')}>
            {canFillCost ? 'Cadastrar custo por unidade' : 'Preencher dados que faltam'} <span aria-hidden="true">→</span>
          </button>
        </div>
      )}

      <details className="mt-1">
        <summary className="cursor-pointer text-xs font-semibold text-muted">Ver diagnóstico financeiro completo</summary>
        <FinancialHighlights data={data} loading={loading} onNavigate={onNavigate} />
      </details>
    </div>
  )
}
