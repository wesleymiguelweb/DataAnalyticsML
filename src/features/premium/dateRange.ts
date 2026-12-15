/**
 * Datas do painel premium: grade do calendário (segunda a domingo, como os relatórios do
 * Mercado Ads) e a validação do recorte personalizado. Funções puras, sem DOM: o que a tela
 * mostra é o recorte que o servidor aplica; aqui só se monta data e se barra recorte inválido.
 */

import { z } from 'zod'

export type IsoDay = string

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** `2026-11-30` é uma data; `2026-02-31` não é (transborda para março e não volta). */
export function isIsoDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
}

export function isoDay(year: number, month: number, day: number): IsoDay {
  const mm = String(month + 1).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

/** Rótulo acessível do dia: "sexta-feira, 11 de dezembro de 2026". */
export function dayLabel(iso: IsoDay): string {
  const format = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  })
  return format.format(new Date(`${iso}T12:00:00Z`))
}

/** Título do mês visível no calendário: "novembro de 2026". */
export function monthTitle(year: number, month: number): string {
  const format = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return format.format(new Date(Date.UTC(year, month, 1)))
}

export const WEEKDAY_LABELS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'] as const

/**
 * Células do mês (`month` 0–11), semana começando na segunda: `null` é o espaço fora do mês.
 * O total é múltiplo de 7 para a grade fechar em semanas inteiras.
 */
export function monthCells(year: number, month: number): Array<IsoDay | null> {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay() // 0 = domingo
  const leading = (firstWeekday + 6) % 7
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const cells: Array<IsoDay | null> = Array.from({ length: leading }, () => null)
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(isoDay(year, month, day))
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}

/** Move o mês visível em `delta` meses, virando o ano quando precisa. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + month + delta
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 }
}

/**
 * Recorte personalizado: os dois lados são obrigatórios, precisam ser dias reais e o início não
 * pode ser depois do fim. "Todo o histórico" não passa por aqui — é o atalho sem recorte.
 */
export const customRangeSchema = z.object({
  from: z.string(),
  to: z.string(),
}).superRefine((value, ctx) => {
  const fromOk = isIsoDay(value.from)
  const toOk = isIsoDay(value.to)
  if (!fromOk) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Informe o início.' })
  if (!toOk) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Informe o fim.' })
  if (fromOk && toOk && value.from > value.to) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'A data inicial é posterior à final.' })
  }
})

export type CustomRange = z.infer<typeof customRangeSchema>
