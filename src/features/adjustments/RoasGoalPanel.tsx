import { useMemo } from 'react'
import { Chart } from '../../design-system/Chart'
import { StatusPill } from '../../design-system/primitives'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import type { PlanCampaign } from './adjustmentModel'
import { GAP, gapText, type Lever, type RoasGoal } from './roasGoalModel'

const gap = (value: string | null) => formatPercent(value, { decimals: 1, signed: true })
const leverValue = (lever: Lever, value: string) => (lever.unit === 'money' ? formatMoney(value) : formatPercent(value, { decimals: 2 }))

/** Distância entre o ROAS objetivo e o real: da conta e de cada campanha com meta no relatório. */
export function RoasGoalPanel({ goal, campaigns, cycle }: { goal: { current: RoasGoal; previous: RoasGoal }; campaigns: PlanCampaign[]; cycle: { from: string; to: string } }) {
  const c = PALETTES[useThemeMode()]
  const now = goal.current
  const rows = useMemo(() => campaigns.filter((i) => i.goal_gap?.current.gap_pct != null)
    .sort((a, b) => Number(b.goal_gap!.current.gap_pct) - Number(a.goal_gap!.current.gap_pct)), [campaigns])
  const option = useMemo(() => {
    const values = rows.map((r) => Number(r.goal_gap!.current.gap_pct))
    return {
      grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis', axisPointer: { type: 'shadow' },
        formatter: (points: Array<{ dataIndex: number }>) => {
          const g = rows[points[0].dataIndex].goal_gap!.current
          return `<strong>${rows[points[0].dataIndex].campaign}</strong><br/>Real ${formatMultiple(g.real)} · objetivo ${formatMultiple(g.objective)}<br/>Desvio ${gap(g.gap_pct)}<br/>Gasto ${formatMoney(g.spend)}`
        },
      },
      xAxis: { type: 'value', min: Math.min(-20, Math.floor(Math.min(0, ...values) / 20) * 20), max: Math.max(20, Math.ceil(Math.max(0, ...values) / 20) * 20), axisLabel: { color: c.n500, formatter: '{value}%' }, splitLine: { lineStyle: { color: c.n150 } } },
      yAxis: { type: 'category', data: rows.map((r) => r.campaign), axisLabel: { color: c.n500, width: 130, overflow: 'truncate' }, axisTick: { show: false }, axisLine: { onZero: false, show: false } },
      series: [{
        name: 'Desvio do objetivo', type: 'bar', barMaxWidth: 16,
        data: rows.map((r, i) => ({ value: values[i], itemStyle: { color: r.goal_gap!.current.status === 'abaixo' ? c.redStrong : r.goal_gap!.current.status === 'acima' ? c.greenStrong : c.n300 }, label: { position: 'right' } })),
        label: { show: true, color: c.n700, fontSize: 11, formatter: (p: { dataIndex: number }) => gap(rows[p.dataIndex].goal_gap!.current.gap_pct) },
      }],
    }
  }, [rows, c])
  if (now.objective === null) return null
  const missing = Number(now.missing_revenue ?? 0)
  return (
    <section className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4" aria-labelledby="roas-goal">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="roas-goal" className="m-0 text-base font-bold text-ink">ROAS objetivo × real</h3>
          <p className="m-0 text-sm text-muted">{formatDate(cycle.from)} a {formatDate(cycle.to)}. O objetivo da conta é ponderado pelo gasto: o ROAS que sairia se cada campanha entregasse a própria meta.</p>
        </div>
        <StatusPill tone={GAP[now.status].tone}>{GAP[now.status].label}</StatusPill>
      </div>
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        {[
          { label: 'Desvio', value: gap(now.gap_pct), foot: `ciclo anterior ${gap(goal.previous.gap_pct)}` },
          { label: 'Real', value: formatMultiple(now.real), foot: 'receita atribuída ÷ gasto' },
          { label: 'Objetivo', value: formatMultiple(now.objective), foot: `${now.campaigns} campanhas com meta` },
          { label: missing >= 0 ? 'Receita que faltou' : 'Receita além da meta', value: formatMoney(String(Math.abs(missing))), foot: `${now.below.campaigns} abaixo da meta somam ${formatMoney(now.below.missing_revenue)}` },
        ].map((f) => (
          <div key={f.label} className="flex flex-col">
            <dt className="text-xs text-muted">{f.label}</dt>
            <dd className="m-0 text-xl font-bold text-ink tabular-nums">{f.value}</dd>
            <dd className="m-0 text-xs text-muted">{f.foot}</dd>
          </div>
        ))}
      </dl>
      {rows.length > 0 && <Chart label="Desvio percentual entre o ROAS real e o objetivo de cada campanha no ciclo atual; à esquerda do zero, abaixo da meta" option={option} style={{ height: 36 + rows.length * 28 }} />}
      <p className="m-0 text-sm text-muted">
        Desvio = (real ÷ objetivo − 1) × 100. Até −10% ainda conta como dentro da meta. O relatório só traz o objetivo do dia da exportação: se a meta mudou no meio do ciclo e você não registrou o ajuste, o desvio dos dias antigos fica aproximado.
      </p>
    </section>
  )
}

/** O que fecharia o desvio de uma campanha, um fator por vez, e se bater a meta dá lucro. */
export function GoalGapDetail({ item }: { item: PlanCampaign }) {
  const now = item.goal_gap?.current
  if (!now) return null
  return (
    <div className="flex flex-col gap-2">
      {now.gap_pct !== null && (
        <p className="m-0 text-sm text-ink">
          <strong>{gapText(now.gap_pct, 1)}.</strong> Real {formatMultiple(now.real)}, objetivo {formatMultiple(now.objective)}
          {Number(now.missing_revenue) > 0 && <>, {formatMoney(now.missing_revenue)} de receita a menos no ciclo</>}. {item.objective_check && <span className="text-muted">{item.objective_check.text}</span>}
        </p>
      )}
      {item.levers && item.levers.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-ink">O que fecharia o desvio</summary>
          <p className="mt-1 mb-2 text-sm text-muted">Cada linha, sozinha, leva o ROAS ao objetivo. Na prática é uma combinação.</p>
          <ul className="m-0 flex flex-col gap-2 pl-5 text-sm text-ink">
            {item.levers.map((l) => (
              <li key={l.id}><strong>{l.label}: {leverValue(l, l.current)} para {leverValue(l, l.needed)}</strong> ({formatPercent(l.change_pct, { decimals: 0, signed: true })}). <span className="text-muted">{l.how}</span></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
