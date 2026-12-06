import { Info } from 'lucide-react'
import { formatDate, formatDateTime } from '../lib/format'

type ContextAnalysis = {
  currency_code?: string | null
  period_start?: string | null
  period_end?: string | null
  data_origin?: string | null
  updated_at?: string | null
}

const ORIGIN_LABELS: Record<string, string> = {
  demo_seed: 'Demonstração em memória',
  manual_entry: 'Entrada manual',
  imported: 'Importado',
  mixed: 'Origens misturadas',
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))]
}

export type CompanyContext = {
  workspace_id?: string | null
  profile_id?: string | null
  tax_regime_label?: string | null
  effective_tax_rate_percent?: string | null
  currency_code?: string | null
}

/**
 * Faixa de contexto obrigatória em toda tela de decisão.
 * Não inventa período, moeda nem data: quando a análise não declara, diz isso.
 */
export function DataContextBar({ analyses, company }: { analyses: ContextAnalysis[]; company?: CompanyContext | null }) {
  const currencies = unique(analyses.map((item) => item.currency_code))
  const origins = unique(analyses.map((item) => item.data_origin))
  const periods = unique(
    analyses.map((item) =>
      item.period_start && item.period_end
        ? `${item.period_start}|${item.period_end}`
        : null,
    ),
  )
  const updated = analyses
    .map((item) => item.updated_at)
    .filter((value): value is string => Boolean(value))
    .sort()

  const periodLabel =
    periods.length === 0
      ? 'Período não declarado'
      : periods.length > 1
        ? 'Períodos diferentes entre análises'
        : `${formatDate(periods[0].split('|')[0])} a ${formatDate(periods[0].split('|')[1])}`

  const originLabel =
    origins.length === 0
      ? 'Não declarada'
      : origins.length > 1
        ? 'Mista'
        : (ORIGIN_LABELS[origins[0]] ?? origins[0])

  return (
    <section className="ds-context-bar" aria-label="Contexto dos dados exibidos">
      <div className="ds-context-item">
        <span>Período</span>
        <strong className={periods.length === 1 ? '' : 'is-warning'}>{periodLabel}</strong>
      </div>
      <div className="ds-context-item">
        <span>Moeda</span>
        <strong>{currencies.length === 1 ? currencies[0] : currencies.length > 1 ? 'Mista — selecione uma' : 'Não declarada'}</strong>
      </div>
      <div className="ds-context-item">
        <span>Origem</span>
        <strong>{originLabel}</strong>
      </div>
      {company && (
        <>
          <div className="ds-context-item">
            <span>Regime da empresa</span>
            <strong className={company.tax_regime_label === 'Não declarado' ? 'is-warning' : ''}>
              {company.tax_regime_label ?? 'Não declarado'}
            </strong>
          </div>
          <div className="ds-context-item">
            <span>Alíquota efetiva</span>
            <strong className={company.effective_tax_rate_percent ? '' : 'is-warning'}>
              {company.effective_tax_rate_percent ? `${company.effective_tax_rate_percent.replace('.', ',')}%` : 'Não declarada'}
            </strong>
          </div>
        </>
      )}
      <div className="ds-context-item">
        <span>Cobertura</span>
        <strong>Parcial — sem conciliação externa</strong>
      </div>
      <div className="ds-context-item">
        <span>Dados até</span>
        <strong>{updated.length ? formatDateTime(updated[updated.length - 1]) : 'Não declarado'}</strong>
      </div>
      <div className="ds-context-item ds-context-item--note">
        <span title="Razões calculadas entre somas; percentuais em pontos percentuais">
          <Info size={12} aria-hidden="true" /> Leitura: valores declarados nas análises, não receita conciliada
        </span>
      </div>
    </section>
  )
}
