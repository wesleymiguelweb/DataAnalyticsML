/**
 * Período global de análise. Fica no topo da tela e vale para todas as consultas à API:
 * `api()` envia `period_from`/`period_to` e o servidor aplica o recorte às leituras de fatos.
 * O período entra na chave de cache do TanStack Query (ver main.tsx), então trocar de período
 * nunca mostra números do recorte anterior.
 */

export type AnalysisPeriod = { from: string | null; to: string | null; label: string }

const STORAGE_KEY = 'dash.periodo'
const ALL: AnalysisPeriod = { from: null, to: null, label: 'Todo o histórico' }

function load(): AnalysisPeriod {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return ALL
    const parsed = JSON.parse(raw) as Partial<AnalysisPeriod>
    const iso = /^\d{4}-\d{2}-\d{2}$/
    const from = typeof parsed.from === 'string' && iso.test(parsed.from) ? parsed.from : null
    const to = typeof parsed.to === 'string' && iso.test(parsed.to) ? parsed.to : null
    return { from, to, label: typeof parsed.label === 'string' ? parsed.label : 'Personalizado' }
  } catch {
    return ALL
  }
}

let current: AnalysisPeriod = typeof window === 'undefined' ? ALL : load()
const listeners = new Set<(period: AnalysisPeriod) => void>()

export function getPeriod(): AnalysisPeriod {
  return current
}

export function setPeriod(next: AnalysisPeriod): void {
  current = next
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // navegador sem armazenamento: o período vale só nesta aba
  }
  listeners.forEach((listener) => listener(next))
}

export function subscribePeriod(listener: (period: AnalysisPeriod) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function periodKey(period: AnalysisPeriod = current): string {
  return `${period.from ?? '-'}..${period.to ?? '-'}`
}

/** Rotas que não recebem o recorte: importação, lotes, autenticação e eventos. */
const UNSCOPED = ['/api/v1/auth', '/api/v1/ml-reports', '/api/v1/imports', '/api/v1/datasets', '/api/v1/events', '/api/v1/admin']

export function withPeriod(path: string, period: AnalysisPeriod = current): string {
  if (!path.startsWith('/api/v1/') || UNSCOPED.some((prefix) => path.startsWith(prefix))) return path
  if (!period.from && !period.to) return path
  const [base, query = ''] = path.split('?')
  const params = new URLSearchParams(query)
  if (period.from) params.set('period_from', period.from)
  if (period.to) params.set('period_to', period.to)
  return `${base}?${params.toString()}`
}

export { ALL as ALL_HISTORY }
