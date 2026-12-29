import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatDate, formatMoney, formatMultiple, formatPercent } from '../../lib/format'

export type Unit = 'currency' | 'percent' | 'multiple'
export type Rate = { field: string; label: string; unit: 'currency' | 'percent'; value: string | null; valid_from: string | null }
export type ExtraCost = { id: string; name: string; basis: string; origin: string | null; delivery: string | null; value: string; valid_from: string }
/** O que o servidor devolve para montar os campos manuais (costs/impact e net/result). */
export type CostFieldsData = { rates: Rate[]; extras: ExtraCost[]; options: { basis: Record<string, string>; origin: Record<string, string>; delivery: Record<string, string> } }
export type Headline = Record<string, string | null>
export type Saved = { before: Headline; after: Headline }
export const HISTORY_START = '2000-01-01'
export const HEADLINE: Array<{ id: string; label: string; unit: Unit }> = [
  { id: 'coverage_pct', label: 'Vendas com custo', unit: 'percent' },
  { id: 'contribution', label: 'Lucro antes dos Ads', unit: 'currency' },
  { id: 'margin_pct', label: 'Margem antes dos Ads', unit: 'percent' },
  { id: 'break_even_acos', label: 'ACOS de equilíbrio', unit: 'percent' },
  { id: 'after_ads', label: 'Lucro depois dos Ads', unit: 'currency' },
  { id: 'profit', label: 'Lucro da operação', unit: 'currency' },
]
export const RATE_HELP: Record<string, string> = {
  effective_tax_rate_percent: 'Alíquota efetiva sobre o faturamento. No MEI, use 0 e lance o DAS em custos gerais.',
  packaging_cost_per_unit: 'Caixa, etiqueta e fita por unidade vendida.',
  default_unit_cost_percent: 'Opcional. Preenche os produtos sem custo com uma estimativa, sempre marcada como estimada.',
}
export const INPUT = 'h-9 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'

export const show = (value: string | null | undefined, unit: Unit) =>
  unit === 'currency' ? formatMoney(value ?? null) : unit === 'percent' ? formatPercent(value ?? null, { decimals: 1 }) : formatMultiple(value ?? null)
export const toInput = (value: string | null) => (value === null ? '' : value.replace('.', ','))
export const since = (day: string | null) => (day === null ? '' : day === HISTORY_START ? 'todo o histórico' : `desde ${formatDate(day)}`)

/** Grava um custo e guarda o antes e depois devolvido pelo servidor; todas as telas recalculam. */
export function useSaveCost(onSaved: (label: string, saved: Saved) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body, method = 'PUT' }: { path: string; body: Record<string, unknown>; label: string; method?: 'PUT' | 'POST' | 'DELETE' }) => api<Saved>(path, { method, body: JSON.stringify(body) }),
    onSuccess: (saved, { label }) => { onSaved(label, saved); void client.invalidateQueries(undefined, { cancelRefetch: false }) },
  })
}

export type Step = { id: string; label: string; amount: string | null; kind: 'total' | 'out'; pct: string | null; reason: string | null }
export const negative = (value: string | null) => (value?.startsWith('-') ? 'text-negative' : 'text-ink')
