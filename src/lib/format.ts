/**
 * Formatação de apresentação. Nenhuma operação financeira é feita aqui:
 * os valores chegam como strings decimais da API e só são arredondados na
 * exibição. Percentuais já chegam em pontos percentuais (7.2 = 7,2%).
 */

export type DecimalString = string

const DECIMAL_PATTERN = /^(-?)(\d+)(?:\.(\d+))?$/
const CURRENCY_SYMBOLS: Record<string, string> = {
  BRL: 'R$',
  USD: 'US$',
  EUR: '€',
}

export function formatDecimal(
  value: DecimalString | null | undefined,
  precision: number,
): string | null {
  if (value == null) return null
  const match = DECIMAL_PATTERN.exec(value.trim())
  if (!match) return null
  const [, rawSign, whole, fraction = ''] = match
  const scale = 10n ** BigInt(precision)
  let scaled = BigInt(whole) * scale
    + BigInt((fraction + '0'.repeat(precision)).slice(0, precision) || '0')
  if ((fraction[precision] ?? '0') >= '5') scaled += 1n
  const negative = rawSign === '-' && scaled !== 0n
  const groupedWhole = new Intl.NumberFormat('pt-BR').format(scaled / scale)
  const decimalPart = precision ? `,${String(scaled % scale).padStart(precision, '0')}` : ''
  return `${negative ? '-' : ''}${groupedWhole}${decimalPart}`
}

export function formatMoney(
  value: DecimalString | null | undefined,
  currency = 'BRL',
  unavailable = '—',
): string {
  const formatted = formatDecimal(value, 2)
  if (formatted == null) return unavailable
  const negative = formatted.startsWith('-')
  const absolute = negative ? formatted.slice(1) : formatted
  const symbol = CURRENCY_SYMBOLS[currency] ?? currency
  return `${negative ? '-' : ''}${symbol} ${absolute}`
}

export function formatPercent(
  value: DecimalString | null | undefined,
  options: {
    decimals?: number
    signed?: boolean
    unavailable?: string
  } = {},
): string {
  const { decimals = 1, signed = false, unavailable = '—' } = options
  const formatted = formatDecimal(value, decimals)
  if (formatted == null) return unavailable
  const positive = !formatted.startsWith('-') && /[1-9]/.test(formatted)
  return `${signed && positive ? '+' : ''}${formatted}%`
}

/** Sinal de um decimal textual sem convertê-lo para `number`. */
export function decimalSign(value: DecimalString | null | undefined): -1 | 0 | 1 | null {
  if (value == null) return null
  const trimmed = value.trim()
  if (!DECIMAL_PATTERN.test(trimmed)) return null
  if (!/[1-9]/.test(trimmed)) return 0
  return trimmed.startsWith('-') ? -1 : 1
}

/** Compara valores decimais sem converter dinheiro para Number. */
export function compareDecimals(left: DecimalString, right: DecimalString): -1 | 0 | 1 {
  const parse = (value: string): { scaled: bigint; scale: number } => {
    const match = DECIMAL_PATTERN.exec(value.trim())
    if (!match) throw new Error('Valor decimal inválido.')
    const [, sign, whole, fraction = ''] = match
    const scale = fraction.length
    const magnitude = BigInt(`${whole}${fraction}`)
    return { scaled: sign === '-' ? -magnitude : magnitude, scale }
  }
  const a = parse(left)
  const b = parse(right)
  const scale = Math.max(a.scale, b.scale)
  const av = a.scaled * 10n ** BigInt(scale - a.scale)
  const bv = b.scaled * 10n ** BigInt(scale - b.scale)
  return av < bv ? -1 : av > bv ? 1 : 0
}

/** Proporção de apresentação limitada a 0–100, calculada com inteiros exatos. */
export function decimalRatioPercent(value: DecimalString, maximum: DecimalString): number {
  const compare = compareDecimals(value, '0')
  if (compare <= 0 || compareDecimals(maximum, '0') <= 0) return 0
  const parse = (input: string): { scaled: bigint; scale: number } => {
    const match = DECIMAL_PATTERN.exec(input.trim())
    if (!match) throw new Error('Valor decimal inválido.')
    const [, , whole, fraction = ''] = match
    return { scaled: BigInt(`${whole}${fraction}`), scale: fraction.length }
  }
  const a = parse(value)
  const b = parse(maximum)
  const scale = Math.max(a.scale, b.scale)
  const av = a.scaled * 10n ** BigInt(scale - a.scale)
  const bv = b.scaled * 10n ** BigInt(scale - b.scale)
  const percent = av * 100n / bv
  return Number(percent > 100n ? 100n : percent)
}

export function formatMultiple(  value: DecimalString | null | undefined,
  unavailable = '—',
): string {
  const formatted = formatDecimal(value, 2)
  return formatted == null ? unavailable : `${formatted}x`
}

export function formatInteger(value: number | null | undefined, unavailable = '—'): string {
  if (value == null || !Number.isFinite(value)) return unavailable
  return new Intl.NumberFormat('pt-BR').format(value)
}

export function formatDate(value: string | null | undefined, unavailable = 'Não declarado'): string {
  if (!value) return unavailable
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (dateOnly) {
    const [, year, month, day] = dateOnly
    return `${day}/${month}/${year}`
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return unavailable
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(date)
}

export function formatDateTime(
  value: string | null | undefined,
  unavailable = 'Não disponível',
): string {
  if (!value) return unavailable
  // Data sem hora é dia de calendário: como instante UTC, viraria 21h do dia anterior em São Paulo.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value, unavailable)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return unavailable
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(date)
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}
