import type { Tone } from '../../design-system/primitives'

/** Situação da verba de Ads (mesmas chaves que o servidor devolve). */
export const BUDGET_STATUS: Record<string, { label: string; tone: Tone }> = {
  no_ritmo: { label: 'No ritmo', tone: 'positive' },
  abaixo_do_ritmo: { label: 'Abaixo do ritmo', tone: 'info' },
  acima_do_ritmo: { label: 'Acima do ritmo', tone: 'warning' },
  estourou: { label: 'Passou da verba', tone: 'negative' },
  sem_verba: { label: 'Sem limite', tone: 'neutral' },
  sem_dados: { label: 'Sem gasto publicado', tone: 'neutral' },
  sem_ritmo: { label: 'Sem ritmo', tone: 'neutral' },
}

/** "1.200,50", "1200,5", "1200.50" ou "R$ 1.200" → "1200.50". Sem Number: só texto. */
export function parseMoneyInput(text: string): string | null | 'invalid' {
  const raw = text.replace(/R\$|\s/g, '')
  if (!raw) return null
  let normalized = raw
  if (raw.includes(',')) normalized = raw.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) normalized = raw.replace(/\./g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return 'invalid'
  const [whole, fraction = ''] = normalized.split('.')
  return `${whole}.${(fraction + '00').slice(0, 2)}`
}
