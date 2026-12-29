import type { StoreSnapshot } from './mlAnalytics'

function decReq(n: number, places = 2): string {
  return Number(n).toFixed(places)
}

const CUTS = [7, 14, 21]
const TRAIN_DAYS = 56
const MIN_TRAIN_DAYS = 28
const MIN_BACKTEST_TESTS = 6

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function iso(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return iso(d)
}

function monthBounds(day: string): { from: string; to: string; days: number } {
  const [y, m] = day.split('-').map(Number)
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(days)}`, days }
}

function weekday(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay()
}

function gapsOf(daily: Map<string, number>): string[] {
  if (daily.size === 0) return []
  const dates = [...daily.keys()].sort()
  const first = dates[0]
  const last = dates.at(-1) as string
  const out: string[] = []
  let cursor = first
  while (cursor <= last) {
    if (!daily.has(cursor)) out.push(cursor)
    cursor = addDays(cursor, 1)
  }
  return out
}

function dowMeans(daily: Map<string, number>, cut: string): Map<number, number> | null {
  const byWeekday = new Map<number, number[]>()
  for (let i = 0; i < 7; i++) byWeekday.set(i, [])
  let known = 0
  for (const [day, value] of daily) {
    const from = addDays(cut, -(TRAIN_DAYS - 1))
    if (day >= from && day <= cut) {
      byWeekday.get(weekday(day))?.push(value)
      known += 1
    }
  }
  if (known < MIN_TRAIN_DAYS) return null
  const means = new Map<number, number>()
  for (const [wd, values] of byWeekday) {
    if (values.length < 2) return null
    means.set(wd, values.reduce((s, v) => s + v, 0) / values.length)
  }
  return means
}

function spread(total: number, weights: number[]): number[] {
  const whole = weights.reduce((s, w) => s + w, 0)
  const out: number[] = []
  let done = 0
  let running = 0
  weights.forEach((weight, index) => {
    running += weight
    const target = whole > 0 ? Math.round(total * running * 100) / 100 : 0
    const part = Math.round((target - done) * 100) / 100
    out.push(index === weights.length - 1 ? Math.round((target - done) * 100) / 100 : part)
    done = target
  })
  return out
}

function mtd(daily: Map<string, number>, monthStart: string, cut: string): number {
  let total = 0
  for (const [day, value] of daily) if (day >= monthStart && day <= cut) total += value
  return total
}

function previousMonthTotal(
  daily: Map<string, number>,
  monthStart: string,
): { month: string; total: number } | null {
  const prevEnd = addDays(monthStart, -1)
  const { from, to } = monthBounds(prevEnd)
  let cursor = from
  let total = 0
  while (cursor <= to) {
    const value = daily.get(cursor)
    if (value === undefined) return null
    total += value
    cursor = addDays(cursor, 1)
  }
  return { month: from.slice(0, 7), total }
}

type Method = 'dia_da_semana' | 'ritmo_do_mes' | 'mes_anterior'

function backtest(daily: Map<string, number>) {
  if (daily.size === 0 || gapsOf(daily).length > 0) return [] as Array<Record<string, unknown>>
  const dates = [...daily.keys()].sort()
  const first = dates[0]
  const last = dates.at(-1) as string
  const rows: Array<Record<string, unknown>> = []
  let monthStart = `${first.slice(0, 7)}-01`
  for (;;) {
    const bounds = monthBounds(monthStart)
    if (bounds.to > last) break
    if (monthStart >= first) {
      let actual = 0
      let cursor = bounds.from
      while (cursor <= bounds.to) {
        actual += daily.get(cursor) ?? 0
        cursor = addDays(cursor, 1)
      }
      const previous = previousMonthTotal(daily, bounds.from)
      for (const cutDay of CUTS) {
        const cut = addDays(bounds.from, cutDay - 1)
        const means = dowMeans(daily, cut)
        if (!means) continue
        const done = mtd(daily, bounds.from, cut)
        const remaining: string[] = []
        let c = addDays(cut, 1)
        while (c <= bounds.to) {
          remaining.push(c)
          c = addDays(c, 1)
        }
        const model = done + remaining.reduce((s, d) => s + (means.get(weekday(d)) ?? 0), 0)
        const runRate = cutDay > 0 ? (done / cutDay) * bounds.days : null
        const projections: Record<Method, number | null> = {
          dia_da_semana: model,
          ritmo_do_mes: runRate,
          mes_anterior: previous?.total ?? null,
        }
        const errorPct = (name: Method) => {
          const value = projections[name]
          return value === null || actual === 0 ? null : decReq((Math.abs(value - actual) / actual) * 100)
        }
        rows.push({
          month: bounds.from.slice(0, 7),
          cut_day: cutDay,
          actual: decReq(actual),
          dia_da_semana: projections.dia_da_semana === null ? null : decReq(projections.dia_da_semana),
          ritmo_do_mes: projections.ritmo_do_mes === null ? null : decReq(projections.ritmo_do_mes),
          mes_anterior: projections.mes_anterior === null ? null : decReq(projections.mes_anterior),
          error_pct: {
            dia_da_semana: errorPct('dia_da_semana'),
            ritmo_do_mes: errorPct('ritmo_do_mes'),
            mes_anterior: errorPct('mes_anterior'),
          },
        })
      }
    }
    monthStart = addDays(bounds.to, 1).slice(0, 7) + '-01'
    if (monthStart > last) break
  }
  return rows
}

function mape(rows: Array<Record<string, unknown>>, method: Method): number | null {
  const errors = rows
    .map((r) => (r.error_pct as Record<Method, string | null>)?.[method])
    .filter((v): v is string => v !== null && v !== undefined)
    .map(Number)
    .filter(Number.isFinite)
  return errors.length ? errors.reduce((s, v) => s + v, 0) / errors.length : null
}

function dec(value: number | null | undefined): string | null {
  return value === null || value === undefined || !Number.isFinite(value) ? null : decReq(value)
}

export type ProjectionGoals = { revenueGoal: (month: string) => number | null; minMarginPct: number | null }

/** Ritmo necessário por dia e por semana para a meta. Só com projeção validada; meta não inventa projeção. */
function goalPace(input: {
  target: number | null
  actual: number
  central: number | null
  daysRemaining: number
  weeks: Array<Record<string, unknown>>
  remainingByWeek: number[]
}): Record<string, unknown> {
  const { target, actual, central, daysRemaining, weeks, remainingByWeek } = input
  if (target === null) return { status: 'sem_meta', target: null, weeks }
  const remaining = Math.max(target - actual, 0)
  const pace = {
    target: decReq(target),
    actual_to_date: decReq(actual),
    remaining_to_goal: decReq(remaining),
    required_per_day: daysRemaining > 0 ? decReq(remaining / daysRemaining) : null,
  }
  if (target <= actual) return { ...pace, status: 'meta_batida', weeks }
  if (central === null) return { ...pace, status: 'sem_projecao', weeks: [] }
  const totalWeight = remainingByWeek.reduce((s, v) => s + v, 0)
  return {
    ...pace,
    status: 'ok',
    projected_central: decReq(central),
    gap: decReq(target - central),
    on_track: central >= target,
    pct_projected_of_target: decReq((central / target) * 100),
    projected_per_day: daysRemaining > 0 ? decReq((central - actual) / daysRemaining) : null,
    weeks: weeks.map((week, i) => ({
      ...week,
      required: totalWeight > 0 ? decReq((remaining * remainingByWeek[i]) / totalWeight) : null,
    })),
  }
}

export function buildProjection(snapshot: StoreSnapshot, goals?: ProjectionGoals): Record<string, unknown> {
  const calculatedAt = new Date().toISOString()
  const daily = new Map<string, number>()
  for (const line of snapshot.salesLines) {
    if (!line.order_date) continue
    daily.set(line.order_date, (daily.get(line.order_date) ?? 0) + (line.line_amount ?? 0))
  }
  const dates = [...daily.keys()].sort()
  const asOf = dates.at(-1) ?? calculatedAt.slice(0, 10)
  const month = asOf.slice(0, 7)
  const bounds = monthBounds(asOf)
  const daysElapsed = Math.round(
    (new Date(`${asOf}T00:00:00Z`).getTime() - new Date(`${bounds.from}T00:00:00Z`).getTime()) / 86_400_000,
  ) + 1
  const daysRemaining = bounds.days - daysElapsed
  const actualToDate = mtd(daily, bounds.from, asOf)
  const gaps = gapsOf(daily)
  // Ritmo só com o mês observado sem lacuna desde o dia 1º: dia faltando não é dia zerado.
  let monthGapFree = gaps.length === 0
  if (monthGapFree) {
    let cursor = bounds.from
    while (cursor <= asOf) {
      if (!daily.has(cursor)) { monthGapFree = false; break }
      cursor = addDays(cursor, 1)
    }
  }
  const runRate = monthGapFree && daysElapsed > 0 ? (actualToDate / daysElapsed) * bounds.days : null
  const previous = previousMonthTotal(daily, bounds.from)
  const growthVsPrev = previous && previous.total > 0 && runRate !== null
    ? ((runRate - previous.total) / previous.total) * 100
    : null

  const actualDays = dates
    .filter((d) => d >= bounds.from && d <= bounds.to)
    .map((d) => ({ date: d, value: decReq(daily.get(d) ?? 0) }))

  const btRows = backtest(daily)
  const enoughTests = btRows.length >= MIN_BACKTEST_TESTS
  const dowMaape = mape(btRows, 'dia_da_semana')
  const naiveMaape = mape(btRows, 'ritmo_do_mes')
  const beatsBaseline = dowMaape !== null && naiveMaape !== null && dowMaape < naiveMaape
  const useDow = enoughTests && beatsBaseline

  let projection: Record<string, unknown> | null = null
  let remainingDays: Array<{ date: string; projected: string }> = []
  let reason: string | null = null
  if (daily.size === 0) {
    reason = 'Sem vendas importadas na base.'
  } else if (gaps.length > 0) {
    reason = `Faltam ${gaps.length} dia(s) sem venda registrada no intervalo observado (${gaps[0]} a ${gaps.at(-1)}); dia sem registro não é dia zerado.`
  } else if (!enoughTests) {
    reason = `Histórico insuficiente para validar o método (${btRows.length} de ${MIN_BACKTEST_TESTS} testes).`
  }

  if (!reason && useDow) {
    const means = dowMeans(daily, asOf)
    if (means) {
      const remaining: string[] = []
      let cursor = addDays(asOf, 1)
      while (cursor <= bounds.to) {
        remaining.push(cursor)
        cursor = addDays(cursor, 1)
      }
      const projectedValues = remaining.map((d) => means.get(weekday(d)) ?? 0)
      remainingDays = remaining.map((d, i) => ({ date: d, projected: decReq(projectedValues[i] ?? 0) }))
      const central = actualToDate + projectedValues.reduce((s, v) => s + v, 0)
      const band = dowMaape ?? 0
      projection = {
        central: decReq(central),
        method: 'dia_da_semana',
        error_band_pct: decReq(band),
        low: decReq(central * (1 - band / 100)),
        high: decReq(central * (1 + band / 100)),
      }
    } else {
      reason = 'Sem base suficiente por dia da semana nas últimas 8 semanas.'
    }
  } else if (!reason && enoughTests && !beatsBaseline) {
    // O teste não validou o método do dia da semana: a tela usa o ritmo apenas como cenário não validado.
    reason = 'O método do dia da semana não bateu o ritmo do mês no teste com meses anteriores.'
  }

  const btSummary = btRows.length
    ? {
        tests: btRows.length,
        months: [...new Set(btRows.map((r) => String(r.month)))].sort(),
        cuts: CUTS,
        mape: {
          dia_da_semana: dowMaape !== null ? decReq(dowMaape) : null,
          ritmo_do_mes: naiveMaape !== null ? decReq(naiveMaape) : null,
          mes_anterior: (() => {
            const v = mape(btRows, 'mes_anterior')
            return v !== null ? decReq(v) : null
          })(),
        },
        worst_pct: decReq(Math.max(...btRows.map((r) => Number((r.error_pct as Record<Method, string | null>).dia_da_semana ?? 0)))),
        beats_baseline: beatsBaseline,
        rows: btRows,
      }
    : null

  const status = daily.size === 0 ? 'empty' : projection ? 'ok' : 'insufficient_history'
  const weeks: Array<Record<string, unknown>> = []
  if (projection && daysRemaining > 0) {
    let cursor = bounds.from
    while (cursor <= bounds.to) {
      const weekEnd = addDays(cursor, 6) <= bounds.to ? addDays(cursor, 6) : bounds.to
      const projWeek = remainingDays
        .filter((d) => d.date >= cursor && d.date <= weekEnd)
        .reduce((s, d) => s + Number(d.projected), 0)
      const actualWeek = actualDays
        .filter((d) => d.date >= cursor && d.date <= weekEnd)
        .reduce((s, d) => s + Number(d.value), 0)
      weeks.push({
        from: cursor,
        to: weekEnd,
        days: Math.round((new Date(`${weekEnd}T00:00:00Z`).getTime() - new Date(`${cursor}T00:00:00Z`).getTime()) / 86_400_000) + 1,
        partial: weekEnd < addDays(cursor, 6),
        projected: decReq(actualWeek + projWeek),
        required: null,
      })
      cursor = addDays(weekEnd, 1)
    }
  }

  const minMargin = goals?.minMarginPct ?? null
  const goal = goalPace({
    target: goals?.revenueGoal(month) ?? null,
    actual: actualToDate,
    central: projection ? Number(projection.central) : null,
    daysRemaining,
    weeks,
    remainingByWeek: weeks.map((week) => remainingDays
      .filter((d) => d.date >= String(week.from) && d.date <= String(week.to))
      .reduce((s, d) => s + Number(d.projected), 0)),
  })

  const caveats: string[] = []
  if (['11', '12'].includes(month.slice(5, 7))) {
    caveats.push('Novembro/dezembro têm datas promocionais: com menos de um ano de histórico o método não as aprende.')
  }
  if (gaps.length) caveats.push(`${gaps.length} dia(s) sem venda no intervalo observado foram tratados como lacuna, não como zero.`)
  if (!monthGapFree && daily.size > 0) caveats.push('O mês tem dias sem registro: ritmo e projeção ficam indisponíveis em vez de tratar lacuna como zero.')
  else if (!projection && runRate !== null) caveats.push('O ritmo do mês é um cenário não validado, não uma previsão.')

  return {
    status,
    message: status === 'empty' ? 'Importe a planilha de vendas do Mercado Livre para projetar o mês.' : undefined,
    reason,
    month,
    as_of: asOf,
    days_elapsed: daysElapsed,
    days_remaining: daysRemaining,
    actual_to_date: daily.size > 0 ? decReq(actualToDate) : null,
    actual_days: actualDays,
    projection,
    remaining_days: remainingDays,
    baselines: { ritmo_do_mes: dec(runRate), mes_anterior: previous ? decReq(previous.total) : null },
    backtest: btSummary,
    previous_month: previous ? { month: previous.month, total: decReq(previous.total) } : null,
    growth_vs_previous_pct: dec(growthVsPrev),
    caveats,
    run_rate: runRate !== null
      ? { central: decReq(runRate), validated: useDow, note: useDow ? 'Método do dia da semana validado no teste com meses anteriores.' : 'Use como cenário, não como previsão.' }
      : null,
    goal: {
      month,
      ...goal,
      min_contribution_margin_pct: dec(minMargin),
      contribution: { status: 'unavailable', reason: 'Meta e margem mínima são informadas pelo usuário; sem CMV/impostos completos a contribuição fica indisponível.' },
    },
    ads_scenario: {
      kind: 'campaign_limited',
      status: 'empty',
      weeks_used: 0,
      days_used: 0,
      period: null,
      assumptions: ['Cenário de Ads indisponível neste runtime: requer relatório de campanha por semana com share de orçamento.'],
      campaigns: [],
      totals: {
        rows_with_share: 0,
        budget_limited_rows: 0,
        extra_spend: '0.00',
        extra_revenue: '0.00',
        extra_spend_above_target: '0.00',
        extra_revenue_above_target: '0.00',
        budget_limited_spend_pct: null,
      },
      per_week: { extra_spend: '0.00', extra_revenue: '0.00' },
    },
    data_notes: gaps.length ? [`Intervalo observado com lacunas: ${gaps[0]} a ${gaps.at(-1)}.`] : [],
    data_as_of: asOf,
    calculated_at: calculatedAt,
    source: 'Relatório de vendas importado',
    how_to_read: [
      'A projeção é a realização do mês mais a média por dia da semana das últimas 8 semanas para os dias restantes.',
      'A faixa é o erro médio medido no teste com meses anteriores, não um intervalo de confiança.',
      'Dia sem registro no intervalo observado é lacuna, nunca zero.',
    ],
  }
}

export { spread }
