/** Datas comerciais que mudam a demanda por si só: comparar um ciclo que as contém com outro comum atribui à campanha o efeito da data. */
const DAY = 86_400_000
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d)
/** O enésimo dia da semana do mês (0 = domingo). */
const nth = (y: number, m: number, dow: number, n: number) => { const first = new Date(at(y, m, 1)).getUTCDay(); return at(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7) }

export type CommercialDate = { id: string; label: string; from: string; to: string }
function datesOf(y: number): CommercialDate[] {
  // `before`: dias de procura antes da data; `after`: dias depois em que ela ainda pesa.
  const e = (id: string, label: string, t: number, before = 14, after = 0) => ({ id, label, from: iso(t - before * DAY), to: iso(t + after * DAY) })
  return [
    e('consumidor', 'Dia do Consumidor', at(y, 3, 15), 7), e('maes', 'Dia das Mães', nth(y, 5, 0, 2)), e('namorados', 'Dia dos Namorados', at(y, 6, 12)), e('pais', 'Dia dos Pais', nth(y, 8, 0, 2)),
    e('criancas', 'Dia das Crianças', at(y, 10, 12)), e('black_friday', 'Black Friday', nth(y, 11, 4, 4) + DAY, 7, 3), e('natal', 'Natal', at(y, 12, 24), 19),
  ]
}
/** Datas que ocupam pelo menos `min` dias do intervalo. */
export function commercialDates(from: string, to: string, min = 4): CommercialDate[] {
  const years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])]
  return years.flatMap(datesOf).filter((d) => {
    const a = d.from > from ? d.from : from
    const b = d.to < to ? d.to : to
    return a <= b && (Date.parse(b) - Date.parse(a)) / DAY + 1 >= min
  })
}
