import { useMemo, useState } from 'react'
import { Chart } from '../../design-system/Chart'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { parseContract } from '../../lib/contract'
import { forecastSchema } from '../../../frontend/contracts/analytics.schema'
import type {
  ForecastMetric,
  ForecastPayload,
} from '../../../frontend/contracts/analytics'
import { formatDecimal, formatInteger, formatMoney, formatPercent } from '../../lib/format'
import {
  Callout,
  EmptyState,
  MetricCard,
  Skeleton,
  SourceNote,
  StatusPill,
} from '../../design-system/primitives'
import './ForecastPanel.css'

import { C, alpha, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
import { useThemeMode } from '../../lib/theme'
const METRIC_OPTIONS: Array<{ id: ForecastMetric; label: string }> = [
  { id: 'units_sold', label: 'Unidades vendidas' },
  { id: 'net_revenue', label: 'Receita líquida' },
  { id: 'ads_spend', label: 'Gasto de Ads' },
]

const HORIZONS = [7, 14, 28]

function showValue(value: string | null, unit: 'count' | 'currency', currency: string): string {
  if (value == null) return 'Indisponível'
  if (unit === 'currency') return formatMoney(value, currency)
  return `${formatDecimal(value, 1) ?? '0'} un.`
}

function showPercentFromRatio(value: string | null): string {
  if (value == null) return 'Indisponível'
  return formatPercent(String(Number(value) * 100), { decimals: 1, signed: true })
}

export function ForecastPanel() {
  const themeMode = useThemeMode()
  const [metric, setMetric] = useState<ForecastMetric>('units_sold')
  const [scope, setScope] = useState<'account' | 'sku'>('account')
  const [sku, setSku] = useState('')
  const [horizon, setHorizon] = useState(7)

  const effectiveScope = metric === 'ads_spend' ? 'account' : scope
  const skuReady = effectiveScope === 'account' || sku.trim().length > 0

  const params = useMemo(() => {
    const search = new URLSearchParams({
      metric,
      grain: effectiveScope,
      horizon: String(horizon),
    })
    if (effectiveScope === 'sku') search.set('sku', sku.trim())
    return search.toString()
  }, [metric, effectiveScope, horizon, sku])

  const query = useQuery({
    queryKey: ['forecast', metric, effectiveScope, sku.trim(), horizon],
    queryFn: () => api<unknown>(`/api/v1/analytics/forecast?${params}`)
      .then((payload) => parseContract(forecastSchema, payload, 'a previsão')),
    enabled: skuReady,
    retry: false,
  })

  const data = query.data as ForecastPayload | undefined
  const currency = data?.currency_code ?? 'BRL'

  const chart = useMemo(() => {
    if (!data || data.history.length === 0) return null
    const historyDates = data.history.map((point) => point.date)
    const forecastDates = data.forecast.map((point) => point.date)
    const dates = [...historyDates, ...forecastDates]
    const historyValues = data.history.map((point) => Number(point.value))
    const forecastValues = data.forecast.map((point) => Number(point.value))
    const lower = data.forecast.map((point) => Number(point.lower))
    const upper = data.forecast.map((point) => Number(point.upper))
    const pad = (values: number[]) => [...historyDates.map(() => null), ...values]
    const band = data.forecast.map((point) => [
      { xAxis: point.date, yAxis: Number(point.lower) },
      { xAxis: point.date, yAxis: Number(point.upper) },
    ])
    const money = data.unit === 'currency'
      ? (value: number | null) => (value == null ? '—' : formatMoney(String(value), currency))
      : (value: number | null) => (value == null ? '—' : `${formatDecimal(String(value), 1) ?? '0'} un.`)

    const pal = dvpPalette(themeMode)
    return {
      grid: { left: 56, right: 18, top: 44, bottom: 42 },
      tooltip: {
        trigger: 'axis',
        formatter: (input: unknown) => {
          const params = Array.isArray(input) ? input : [input]
          const idx = (params[0] as { dataIndex?: number })?.dataIndex ?? 0
          const dateLabel = dates[idx] ?? ''
          const histIdx = idx
          const fcIdx = idx - historyDates.length
          if (histIdx < historyValues.length) {
            return formatRichTooltip({
              title: dateLabel,
              subtitle: 'Histórico observado',
              rows: [{ label: 'Observado', value: money(historyValues[histIdx]), dotColor: pal.revenue, tone: 'info' }],
            })
          }
          if (fcIdx >= 0 && fcIdx < forecastValues.length) {
            return formatRichTooltip({
              title: dateLabel,
              subtitle: 'Projeção walk-forward (80%)',
              rows: [
                { label: 'Previsão central', value: money(forecastValues[fcIdx]), dotColor: pal.efficiency, tone: 'positive' },
                { label: 'Intervalo 80%', value: `${money(lower[fcIdx])} — ${money(upper[fcIdx])}` },
              ],
            })
          }
          return ''
        },
      },
      legend: {
        top: 4,
        textStyle: { fontSize: 12, color: C.n500 },
        data: ['Observado', 'Previsão', 'Faixa de 80%'],
      },
      xAxis: {
        type: 'category',
        data: dates,
        axisLabel: { fontSize: 12, color: C.n400 },
        axisLine: { lineStyle: { color: C.n150 } },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          fontSize: 12,
          color: C.n400,
          formatter: (value: number) => (data.unit === 'currency'
            ? formatMoney(String(value), currency)
            : formatInteger(value)),
        },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      series: [
        {
          name: 'Observado',
          type: 'line',
          smooth: 0.2,
          data: [...historyValues, ...forecastDates.map(() => null)],
          showSymbol: false,
          lineStyle: { width: 2.5, color: pal.revenue },
          itemStyle: { color: pal.revenue },
        },
        {
          name: 'Previsão',
          type: 'line',
          smooth: 0.2,
          data: [...historyDates.map(() => null), ...forecastValues],
          showSymbol: false,
          lineStyle: { width: 2.5, type: 'dashed', color: pal.efficiency },
          itemStyle: { color: pal.efficiency },
          markArea: {
            silent: true,
            itemStyle: { color: alpha(pal.efficiency, 0.12) },
            data: band,
          },
        },
        {
          name: 'Faixa de 80%',
          type: 'line',
          data: pad(upper),
          showSymbol: false,
          lineStyle: { width: 1, type: 'dotted', color: alpha(pal.efficiency, 0.55) },
          itemStyle: { color: alpha(pal.efficiency, 0.55) },
          silent: true,
        },
        {
          name: 'Limite inferior',
          type: 'line',
          data: pad(lower),
          showSymbol: false,
          lineStyle: { width: 1, type: 'dotted', color: alpha(pal.efficiency, 0.55) },
          itemStyle: { color: alpha(pal.efficiency, 0.55) },
          silent: true,
          legendHoverLink: false,
        },
      ],
    }
  }, [data, currency, themeMode])

  return (
    <section className="forecast-panel" aria-label="Previsão de série diária">
      <div className="forecast-controls">
        <label>
          O que prever
          <select value={metric} onChange={(event) => setMetric(event.target.value as ForecastMetric)}>
            {METRIC_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <div className="forecast-scope" role="group" aria-label="Escopo da previsão">
          <button
            className={effectiveScope === 'account' ? 'active' : ''}
            disabled={metric === 'ads_spend'}
            onClick={() => setScope('account')}
          >
            Conta
          </button>
          <button
            className={effectiveScope === 'sku' ? 'active' : ''}
            disabled={metric === 'ads_spend'}
            onClick={() => setScope('sku')}
          >
            SKU
          </button>
        </div>
        {effectiveScope === 'sku' && (
          <label>
            SKU
            <input
              value={sku}
              onChange={(event) => setSku(event.target.value)}
              placeholder="SKU-A"
            />
          </label>
        )}
        <label>
          Horizonte
          <select value={horizon} onChange={(event) => setHorizon(Number(event.target.value))}>
            {HORIZONS.map((days) => (
              <option key={days} value={days}>{days} dias</option>
            ))}
          </select>
        </label>
        {query.isFetching && <span className="forecast-fetching">Atualizando…</span>}
      </div>

      {!skuReady && (
        <EmptyState
          title="Informe o SKU"
          description="A previsão por SKU precisa de um identificador. O histórico e a cobertura aparecem antes de qualquer projeção."
        />
      )}

      {skuReady && query.isLoading && <Skeleton lines={4} />}

      {skuReady && query.isError && (
        <Callout tone="negative" title="Não foi possível montar a previsão">
          {query.error instanceof Error ? query.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      {data && (
        <>
          <div className="forecast-context">
            <StatusPill tone={data.status === 'ok' ? 'positive' : 'warning'}>
              {data.status === 'ok' ? 'Previsão validada' : 'Histórico insuficiente'}
            </StatusPill>
            <SourceNote
              title={`Métrica ${data.label} · moeda ${data.currency_code ?? 'não declarada'} · fingerprint ${data.fingerprint.slice(0, 12)}`}
            >
              {data.period
                ? `Série de ${data.period.from} a ${data.period.to}`
                : 'Sem período apurado'}
              {' · '}última observação {data.last_observation_date ?? 'não declarada'}
              {' · '}calculado em {data.calculated_at.slice(0, 19).replace('T', ' ')}
            </SourceNote>
          </div>

          {data.status !== 'ok' && (
            <Callout tone="warning" title="Ainda não dá para prever com base estatística">
              {data.reason ?? 'Histórico insuficiente.'} A tela mostra o histórico disponível sem
              completar valores ausentes fora da cobertura observada.
            </Callout>
          )}

          <div className="forecast-kpis">
            <MetricCard
              label="Cobertura"
              value={data.coverage.density == null
                ? 'Indisponível'
                : formatPercent(String(Number(data.coverage.density) * 100), { decimals: 1 })}
              hint={`${data.coverage.observed_days} dias observados em ${data.coverage.calendar_days} · ${data.coverage.missing_days} sem lançamento`}
              tone={data.coverage.density != null && Number(data.coverage.density) >= 0.8 ? 'positive' : 'warning'}
            />
            <MetricCard
              label="Modelo escolhido"
              value={data.model?.label ?? '—'}
              hint={data.model
                ? `MAE ${showValue(data.model.mae, data.unit, currency)} · ${data.model.n_obs} observações`
                : 'Nenhum modelo validado'}
              tone={data.status === 'ok' ? 'info' : 'neutral'}
            />
            <MetricCard
              label="Vantagem vs. ingênuo"
              value={data.status === 'ok' ? showPercentFromRatio(data.skill) : '—'}
              hint={data.beats_naive
                ? 'Erro menor que repetir o último valor na validação'
                : 'Sem vantagem relevante: use como cenário base'}
              tone={data.beats_naive ? 'positive' : 'neutral'}
            />
            <MetricCard
              label="Faixa de incerteza"
              value={data.interval_level == null ? '—' : `${Math.round(data.interval_level * 100)}%`}
              hint="Calculada pelo erro histórico do modelo; não é garantia"
              tone="violet"
            />
          </div>

          <div className="forecast-chart">
            {chart ? (
              <Chart label="Série observada, previsão e intervalo de incerteza" option={chart} style={{ height: 320 }} />
            ) : (
              <EmptyState
                title="Sem série para desenhar"
                description="O período observado não tem nenhum ponto com data e valor utilizável."
              />
            )}
            <p className="forecast-chart__note">
              Linha cheia: observado. Linha tracejada: previsão. Faixa clara: intervalo de 80%.
              {' '}Cada ponto é um dia; a previsão não transforma dia sem lançamento em venda confirmada.
            </p>
          </div>

          {data.status === 'ok' && data.backtest.length > 0 && (
            <div className="forecast-backtest">
              <div className="forecast-block__head">
                <h4>Backtest com origem móvel</h4>
                <span>Cada modelo é treinado só no passado e testado no ponto seguinte.</span>
              </div>
              <div className="ind-table-wrap">
                <table className="ind-table ind-table--compact">
                  <thead>
                    <tr>
                      <th>Modelo</th>
                      <th>MAE</th>
                      <th>RMSE</th>
                      <th>MAPE</th>
                      <th>Vantagem</th>
                      <th>Testes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.backtest.map((row) => (
                      <tr key={row.model}>
                        <th scope="row">
                          {row.label}
                          {row.model === data.model?.id && <StatusPill tone="positive">escolhido</StatusPill>}
                        </th>
                        <td>{showValue(row.mae, data.unit, currency)}</td>
                        <td>{showValue(row.rmse, data.unit, currency)}</td>
                        <td>{row.mape_percent == null ? '—' : formatPercent(row.mape_percent, { decimals: 1 })}</td>
                        <td>{showPercentFromRatio(row.skill)}</td>
                        <td>{formatInteger(row.n_test)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="forecast-notes">
            <div>
              <h4>Premissas</h4>
              <ul>
                {data.assumptions.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </div>
            <div>
              <h4>Limites e avisos</h4>
              <ul>
                {data.warnings.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </div>
          </div>

          <p className="forecast-footnote">
            Método: {data.methodology.method}. A escolha do modelo usa o menor erro médio
            absoluto no backtest; nenhum modelo é escolhido pelo ajuste no próprio treino.
            Previsão é cenário, não compromisso de resultado.
          </p>
        </>
      )}
    </section>
  )
}
