import type { AnalysisPeriod } from '../../lib/period'

function shift(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

function previousMonth(iso: string): { from: string; to: string } {
  const end = shift(monthStart(iso), -1)
  return { from: monthStart(end), to: end }
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function monthLabel(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]}/${iso.slice(0, 4)}`
}

/** Domingo mais recente até o dia (o próprio dia, se for domingo): fim da semana dos relatórios do Mercado Ads. */
function lastSunday(iso: string): string {
  return shift(iso, -new Date(`${iso}T12:00:00Z`).getUTCDay())
}

/**
 * Atalhos a partir da última venda publicada: as janelas da rotina (dia, semana fechada, 30, 60 e 90 dias) e os meses.
 * A semana fecha no domingo para casar com os relatórios semanais de Ads.
 */
export function salesPresets(last: string | null | undefined): AnalysisPeriod[] {
  if (!last || !/^\d{4}-\d{2}-\d{2}$/.test(last) || Number.isNaN(Date.parse(`${last}T12:00:00Z`))) {
    return []
  }
  const sunday = lastSunday(last)
  const prev = previousMonth(last)
  return [
    { from: last, to: last, label: 'Dia da última venda' },
    { from: shift(sunday, -6), to: sunday, label: 'Última semana fechada (segunda a domingo)' },
    { from: shift(last, -6), to: last, label: 'Últimos 7 dias' },
    { from: shift(last, -29), to: last, label: 'Últimos 30 dias' },
    { from: shift(last, -59), to: last, label: 'Últimos 60 dias' },
    { from: shift(last, -89), to: last, label: 'Últimos 90 dias' },
    { from: monthStart(last), to: last, label: `Mês da última venda (${monthLabel(last)})` },
    { ...prev, label: `Mês anterior (${monthLabel(prev.from)})` },
  ]
}
