import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { FlaskConical, CheckCircle2, AlertTriangle, HelpCircle } from 'lucide-react'
import { api } from '../../lib/api'
import { StatusPill } from '../../design-system/primitives'

type CompareResponse = {
  rate_before_pct: number | null
  rate_after_pct: number | null
  diff_pp: number | null
  relative_pct: number | null
  ci95_low_pp: number | null
  ci95_high_pp: number | null
  z_score: number | null
  p_value: number | null
  significant: boolean
  sample_ok: boolean
  verdict: 'improved' | 'worsened' | 'inconclusive' | 'insufficient_sample'
  verdict_pt: string
  explanation_pt: string
  ci_before: { rate_pct: number; low_pct: number; high_pct: number } | null
  ci_after: { rate_pct: number; low_pct: number; high_pct: number } | null
}

export function StatsCompareCard() {
  const [label, setLabel] = useState('Taxa de conversão (vendas ÷ visitas)')
  const [direction, setDirection] = useState<'higher' | 'lower'>('higher')
  const [convBefore, setConvBefore] = useState('32')
  const [sampleBefore, setSampleBefore] = useState('1400')
  const [convAfter, setConvAfter] = useState('54')
  const [sampleAfter, setSampleAfter] = useState('1550')

  const compare = useMutation({
    mutationFn: () =>
      api<CompareResponse>('/api/v1/stats/compare', {
        method: 'POST',
        body: JSON.stringify({
          conversions_before: Number(convBefore),
          sample_before: Number(sampleBefore),
          conversions_after: Number(convAfter),
          sample_after: Number(sampleAfter),
          direction,
        }),
      }),
  })

  const res = compare.data
  const tone = !res
    ? 'neutral'
    : res.verdict === 'improved'
      ? 'positive'
      : res.verdict === 'worsened'
        ? 'negative'
        : 'warning'

  const pt = (n: number, decimals = 2) => n.toFixed(decimals).replace('.', ',')

  return (
    <section aria-label="Comparador estatístico A/B" className="an-panel flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="m-0 flex items-center gap-2 text-base font-bold text-ink">
          <FlaskConical size={16} className="text-info" />
          Comparador estatístico A/B (Antes × Depois)
        </h2>
        <p className="m-0 mt-0.5 text-xs text-muted">
          Evite agir em cima de ruído: compare taxas de conversão, CTR ou cancelamento com intervalo de confiança de 95% e veredito em português simples.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted md:col-span-2">
          Nome do teste
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          O que é melhor
          <select
            aria-label="O que é melhor"
            value={direction}
            onChange={(e) => setDirection(e.target.value as 'higher' | 'lower')}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink"
          >
            <option value="higher">Maior é melhor (ex.: conversão, CTR)</option>
            <option value="lower">Menor é melhor (ex.: cancelamento)</option>
          </select>
        </label>
      </div>

      <div className="grid items-end gap-3 md:grid-cols-5">
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Eventos Antes
          <input
            type="number"
            min="0"
            value={convBefore}
            onChange={(e) => setConvBefore(e.target.value)}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Amostra Antes
          <input
            type="number"
            min="1"
            value={sampleBefore}
            onChange={(e) => setSampleBefore(e.target.value)}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Eventos Depois
          <input
            type="number"
            min="0"
            value={convAfter}
            onChange={(e) => setConvAfter(e.target.value)}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink tabular-nums"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted">
          Amostra Depois
          <input
            type="number"
            min="1"
            value={sampleAfter}
            onChange={(e) => setSampleAfter(e.target.value)}
            className="rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm font-normal text-ink tabular-nums"
          />
        </label>
        <button
          type="button"
          className="primary-button h-[36px] justify-center whitespace-nowrap"
          disabled={compare.isPending}
          onClick={() => compare.mutate()}
        >
          {compare.isPending ? 'Calculando…' : 'Comparar períodos'}
        </button>
      </div>

      {compare.isError && (
        <p className="m-0 text-xs text-negative">
          Não foi possível calcular o teste. Revise os valores informados.
        </p>
      )}

      {res && (
        <div className="rounded-lg border border-line bg-bg p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-ink">
              {res.verdict === 'improved' ? (
                <CheckCircle2 size={16} className="text-positive" />
              ) : res.verdict === 'worsened' ? (
                <AlertTriangle size={16} className="text-negative" />
              ) : (
                <HelpCircle size={16} className="text-warning" />
              )}
              <span>{res.verdict_pt}</span>
            </div>
            <StatusPill tone={tone}>
              {res.diff_pp !== null ? `${res.diff_pp > 0 ? '+' : ''}${pt(res.diff_pp)} p.p.` : '—'}
            </StatusPill>
          </div>

          <p className="m-0 mt-1 text-xs text-muted">{res.explanation_pt}</p>

          <div
            className="mt-3 gap-3 text-xs tabular-nums"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}
          >
            <div className="rounded border border-line bg-surface p-2.5">
              <span className="block truncate text-muted" title={label}>Antes · {label}</span>
              <strong className="mt-0.5 block text-base text-ink">{res.rate_before_pct != null ? `${pt(res.rate_before_pct)}%` : '—'}</strong>
              {res.ci_before && (
                <span className="block text-[11px] text-faint">IC 95%: {pt(res.ci_before.low_pct)}% – {pt(res.ci_before.high_pct)}%</span>
              )}
            </div>
            <div className="rounded border border-line bg-surface p-2.5">
              <span className="block text-muted">Depois</span>
              <strong className="mt-0.5 block text-base text-ink">{res.rate_after_pct != null ? `${pt(res.rate_after_pct)}%` : '—'}</strong>
              {res.ci_after && (
                <span className="block text-[11px] text-faint">IC 95%: {pt(res.ci_after.low_pct)}% – {pt(res.ci_after.high_pct)}%</span>
              )}
            </div>
            <div className="rounded border border-line bg-surface p-2.5">
              <span className="block text-muted">Variação relativa</span>
              <strong className="mt-0.5 block text-base text-ink">
                {res.relative_pct != null ? `${res.relative_pct > 0 ? '+' : ''}${pt(res.relative_pct, 1)}%` : '—'}
              </strong>
              <span className="block text-[11px] text-faint">
                {res.p_value != null ? `z = ${pt(res.z_score ?? 0)} · p = ${pt(res.p_value, 4)}` : 'Amostra abaixo do mínimo'}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
