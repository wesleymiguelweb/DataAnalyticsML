const WEEKDAY = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' })

/** Dia da semana por extenso de uma data ISO ("quarta-feira"), sem depender do fuso do navegador. */
export const weekday = (iso: string): string => WEEKDAY.format(new Date(`${iso}T12:00:00Z`))

/** "nas 4 últimas quartas", "nos 4 últimos sábados": rótulo da faixa do diário. */
export function bandLabel(iso: string, n: number): string {
  const day = weekday(iso).split('-')[0]
  const male = day === 'sábado' || day === 'domingo'
  return `${male ? 'nos' : 'nas'} ${n} ${male ? 'últimos' : 'últimas'} ${day}s`
}
