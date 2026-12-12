/**
 * Datas que o vendedor informa quando a base tratada perdeu o título: o período do relatório ou o dia em que a
 * planilha de preços foi baixada. O servidor só usa o que falta no arquivo (o escrito no arquivo vale mais) e grava
 * no lote que a data foi informada.
 */
export type Need = 'period' | 'captured_on'

export type Hints = { period_start?: string; period_end?: string; captured_on?: string }

export type PeriodSource = 'file' | 'informed' | 'file_name' | 'data'

export const PERIOD_SOURCE_LABEL: Record<PeriodSource, string> = {
  file: 'escrito no arquivo',
  informed: 'informado por você',
  file_name: 'lido do nome do arquivo',
  data: 'tirado das datas das linhas',
}

export const NEED_TITLE: Record<Need, string> = {
  period: 'Falta o período do relatório',
  captured_on: 'Falta o dia em que a planilha foi baixada',
}

/** Acrescenta ao formulário só as datas preenchidas (vazio não é enviado: o servidor não confunde com informado). */
export function appendHints(form: FormData, hints?: Hints): void {
  if (!hints) return
  for (const key of ['period_start', 'period_end', 'captured_on'] as const) {
    const value = hints[key]
    if (value) form.append(key, value)
  }
}

/** Hoje no fuso do navegador, em AAAA-MM-DD (o limite dos campos de data: exportação não vem do futuro). */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** O que impede reenviar: campo faltando ou período invertido. `null` quando está pronto. */
export function hintsProblem(needs: Need[], hints: Hints): string | null {
  if (needs.includes('period')) {
    if (!hints.period_start || !hints.period_end) return 'Preencha o primeiro e o último dia.'
    if (hints.period_end < hints.period_start) return 'O último dia vem antes do primeiro.'
  }
  if (needs.includes('captured_on') && !hints.captured_on) return 'Preencha o dia em que baixou a planilha.'
  return null
}
