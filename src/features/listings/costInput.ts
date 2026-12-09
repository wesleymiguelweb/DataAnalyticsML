export type InputName = 'unit_cost' | 'fee_rate' | 'fixed_fee'

/**
 * Texto digitado (12,50 · 12.50 · R$ 1.234,56 · 14,5%) -> número com ponto decimal, como o servidor espera.
 * Aceita até 4 casas, como o servidor. `null` = campo vazio; 'invalid' = não é um número positivo.
 * Sem vírgula, "1.234" só vira 1234 nos campos em reais (ponto de milhar); na tarifa o ponto é decimal.
 */
export function parseCostInput(text: string, field: InputName): string | null | 'invalid' {
  const raw = text.replace(/R\$|%|\s/g, '')
  if (!raw) return null
  let normalized = raw
  if (raw.includes(',')) normalized = raw.replace(/\./g, '').replace(',', '.')
  else if (field !== 'fee_rate' && /^\d{1,3}(\.\d{3})+$/.test(raw)) normalized = raw.replace(/\./g, '')
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(normalized)) return 'invalid'
  return normalized
}
