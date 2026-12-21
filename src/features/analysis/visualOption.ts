import type { EChartsOption } from 'echarts'
import { escapeHtml, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { C, alpha } from '../../lib/chartTheme'
import type { AnalysisVisual } from './schema'

const PALETTE = [C.blue, C.green, C.amber, C.teal, C.violet, C.red]

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function formatValue(unit: string, value: unknown, currency: string): string {
  if (value == null) return '—'
  if (unit === 'currency') return formatMoney(String(value), currency)
  if (unit === 'percent') return formatPercent(String(value))
  if (unit === 'multiple') return formatMultiple(String(value))
  const numeric = asNumber(value)
  if (numeric == null) return String(value)
  return formatInteger(numeric)
}

function axisLabel(unit: string, currency: string) {
  return (value: number) => formatValue(unit, value, currency)
}

export function buildOption(visual: AnalysisVisual, currency: string): EChartsOption | null {
  const rows = visual.data
  if (rows.length === 0) return null
  const labels = rows.map((row) => String(row.label ?? ''))
  const tooltipBase = {
    trigger: 'axis' as const,
    confine: true,
    backgroundColor: alpha(C.n900, 0.94),
    borderWidth: 0,
    textStyle: { color: C.white, fontSize: 12 },
  }
  const grid = { left: 8, right: 18, top: 18, bottom: 8, containLabel: true }

  if (visual.kind === 'hbar' || visual.kind === 'bar') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const horizontal = visual.kind === 'hbar'
    const categories = horizontal ? labels : labels
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatValue(visual.unit, row.value, currency))}`
        },
      },
      grid: horizontal ? { ...grid, left: 8, right: 64 } : grid,
      xAxis: horizontal
        ? { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } }
        : { type: 'category', data: categories, axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: labels.length > 6 ? 24 : 0 } },
      yAxis: horizontal
        ? { type: 'category', data: categories, inverse: true, axisLabel: { color: C.n500, fontSize: 12, width: 160, overflow: 'truncate' } }
        : { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } },
      series: [
        {
          type: 'bar',
          barMaxWidth: 26,
          data: values.map((value) => ({
            value,
            itemStyle: { color: value < 0 ? C.red : C.blue, borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
          })),
          label: {
            show: true,
            position: horizontal ? 'right' : 'top',
            color: C.n600,
            fontSize: 12,
            formatter: (params: unknown) => {
              const entry = params as { dataIndex?: number }
              const row = rows[entry.dataIndex ?? 0]
              return row ? formatValue(visual.unit, row.value, currency) : ''
            },
          },
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'pareto') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const cumulative = rows.map((row) => asNumber(row.cumulative_percent) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            escapeHtml(formatValue(visual.unit, row.value, currency)),
            `Acumulado: ${escapeHtml(formatPercent(String(row.cumulative_percent ?? '0')))}`,
          ].join('<br/>')
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid: { ...grid, bottom: 28 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: labels.length > 5 ? 26 : 0 } },
      yAxis: [
        { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } },
        { type: 'value', min: 0, max: 100, axisLabel: { color: C.n400, fontSize: 12, formatter: (value: number) => `${value}%` }, splitLine: { show: false } },
      ],
      series: [
        { name: String(visual.series[0]?.label ?? 'Valor'), type: 'bar', data: values, barMaxWidth: 34, itemStyle: { color: C.blue, borderRadius: [4, 4, 0, 0] } },
        { name: 'Acumulado', type: 'line', yAxisIndex: 1, data: cumulative, smooth: true, symbolSize: 6, itemStyle: { color: C.amber }, lineStyle: { width: 2 } },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'histogram') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          return row ? `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatInteger(asNumber(row.value) ?? 0))} entidade(s)` : ''
        },
      },
      grid,
      xAxis: { type: 'category', data: labels, axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: labels.length > 5 ? 24 : 0 } },
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: C.n400, fontSize: 12 }, splitLine: { lineStyle: { color: C.n100 } } },
      series: [
        { type: 'bar', data: values, barMaxWidth: 44, itemStyle: { color: C.blue, borderRadius: [4, 4, 0, 0] }, label: { show: true, position: 'top', color: C.n600, fontSize: 12 } },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'scatter') {
    const points = rows
      .map((row) => ({ x: asNumber(row.x), y: asNumber(row.y), label: String(row.label ?? '') }))
      .filter((point): point is { x: number; y: number; label: string } => point.x != null && point.y != null)
    if (points.length === 0) return null
    const option = {
      tooltip: {
        ...tooltipBase,
        trigger: 'item' as const,
        formatter: (input: unknown) => {
          const point = (input as { data?: { label?: string; value?: [number, number] } }).data
          if (!point || !point.value) return ''
          return [
            `<strong>${escapeHtml(point.label ?? '')}</strong>`,
            `${escapeHtml(visual.series[0]?.label ?? 'X')}: ${escapeHtml(formatValue(visual.unit, point.value[0], currency))}`,
            `${escapeHtml(visual.series[1]?.label ?? 'Y')}: ${escapeHtml(formatValue(visual.unit, point.value[1], currency))}`,
          ].join('<br/>')
        },
      },
      grid,
      xAxis: {
        type: 'value',
        name: visual.series[0]?.label,
        nameTextStyle: { color: C.n400, fontSize: 12 },
        axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      yAxis: {
        type: 'value',
        name: visual.series[1]?.label,
        nameTextStyle: { color: C.n400, fontSize: 12 },
        axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) },
        splitLine: { lineStyle: { color: C.n100 } },
      },
      series: [
        {
          type: 'scatter',
          symbolSize: 9,
          itemStyle: { color: C.blue, opacity: 0.78 },
          data: points.map((point) => ({ value: [point.x, point.y], label: point.label })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'funnel') {
    const values = rows.map((row) => asNumber(row.value) ?? 0)
    const option = {
      tooltip: {
        ...tooltipBase,
        trigger: 'item' as const,
        formatter: (input: unknown) => {
          const params = input as { dataIndex?: number }
          const row = rows[params.dataIndex ?? 0]
          if (!row) return ''
          const rate = row.rate_percent == null ? '' : `<br/>Taxa da etapa: ${escapeHtml(formatPercent(String(row.rate_percent)))}`
          return `<strong>${escapeHtml(String(row.label ?? ''))}</strong><br/>${escapeHtml(formatInteger(asNumber(row.value) ?? 0))}${rate}`
        },
      },
      series: [
        {
          type: 'funnel',
          sort: 'none',
          top: 8,
          bottom: 8,
          left: '8%',
          right: '8%',
          minSize: '26%',
          maxSize: '100%',
          gap: 2,
          label: { position: 'inside', color: C.white, fontSize: 12, formatter: (params: unknown) => String((params as { name?: string }).name ?? '') },
          itemStyle: { borderColor: C.white, borderWidth: 1 },
          data: rows.map((row, index) => ({
            name: String(row.label ?? ''),
            value: values[index],
            itemStyle: { color: PALETTE[index % PALETTE.length] },
          })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'waterfall') {
    const starts = rows.map((row) => asNumber(row.start) ?? 0)
    const ends = rows.map((row) => asNumber(row.end) ?? 0)
    const isTotal = rows.map((row) => row.total === true)
    const bases = rows.map((_, index) => (isTotal[index] ? Math.min(0, ends[index]) : Math.min(starts[index], ends[index])))
    const heights = rows.map((_, index) => (isTotal[index] ? Math.abs(ends[index]) : Math.abs(ends[index] - starts[index])))
    const colors = rows.map((_, index) => {
      if (isTotal[index]) return C.n700
      return ends[index] >= starts[index] ? C.green : C.red
    })
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            `Efeito: ${escapeHtml(formatValue(visual.unit, row.delta, currency))}`,
            `Saldo: ${escapeHtml(formatValue(visual.unit, row.end, currency))}`,
          ].join('<br/>')
        },
      },
      grid: { ...grid, bottom: 34 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: C.n500, fontSize: 12, interval: 0, rotate: labels.length > 4 ? 24 : 0 } },
      yAxis: { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } },
      series: [
        { type: 'bar', stack: 'bridge', silent: true, data: bases, itemStyle: { color: 'transparent' }, emphasis: { disabled: true } },
        {
          type: 'bar',
          stack: 'bridge',
          barMaxWidth: 38,
          data: heights.map((value, index) => ({ value, itemStyle: { color: colors[index], borderRadius: [3, 3, 0, 0] } })),
          label: {
            show: true,
            position: 'top',
            color: C.n600,
            fontSize: 12,
            formatter: (params: unknown) => {
              const entry = params as { dataIndex?: number }
              const row = rows[entry.dataIndex ?? 0]
              if (!row) return ''
              return formatValue(visual.unit, row.delta, currency)
            },
          },
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  if (visual.kind === 'line' || visual.kind === 'area') {
    const seriesKeys = visual.series.map((item) => item.key).filter((key) => rows.some((row) => asNumber(row[key]) != null))
    if (seriesKeys.length === 0) return null
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number }>
          const row = rows[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          return [
            `<strong>${escapeHtml(String(row.label ?? ''))}</strong>`,
            ...visual.series.map((item) => `${escapeHtml(item.label)}: ${escapeHtml(formatValue(visual.unit, row[item.key], currency))}`),
          ].join('<br/>')
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      grid: { ...grid, bottom: 30 },
      xAxis: { type: 'category', boundaryGap: false, data: labels, axisLabel: { color: C.n500, fontSize: 12 } },
      yAxis: { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } },
      series: seriesKeys.map((key, index) => ({
        name: visual.series.find((item) => item.key === key)?.label ?? key,
        type: 'line',
        smooth: true,
        symbolSize: 6,
        areaStyle: visual.kind === 'area' ? { opacity: 0.12 } : undefined,
        itemStyle: { color: PALETTE[index % PALETTE.length] },
        data: rows.map((row) => asNumber(row[key])),
      })),
    }
    return option as unknown as EChartsOption
  }

  // Parte-todo (família "part to whole" do datavizproject): poucas partes exclusivas
  // viram donut; muitas viram treemap. Parte negativa ou nula não entra — nada vira zero.
  if (visual.kind === 'part_to_whole') {
    const parts = rows
      .map((row) => ({ label: String(row.label ?? ''), value: asNumber(row.value), share: asNumber(row.share_percent) }))
      .filter((part): part is { label: string; value: number; share: number | null } => part.value != null)
    if (parts.length === 0 || parts.some((part) => part.value < 0)) return null
    const positive = parts.filter((part) => part.value > 0)
    if (positive.length === 0) return null
    const tooltip = {
      trigger: 'item' as const,
      confine: true,
      backgroundColor: alpha(C.n900, 0.94),
      borderWidth: 0,
      textStyle: { color: C.white, fontSize: 12 },
      formatter: (input: unknown) => {
        const entry = input as { data?: { name?: string; value?: number }; name?: string }
        const part = positive.find((item) => item.label === (entry.data?.name ?? entry.name))
        if (!part) return ''
        const share = part.share == null ? '' : `<br/>Participação: ${escapeHtml(formatPercent(String(part.share)))}`
        return `<strong>${escapeHtml(part.label)}</strong><br/>${escapeHtml(formatValue(visual.unit, part.value, currency))}${share}`
      },
    }
    if (positive.length > 6) {
      const option = {
        tooltip,
        series: [
          {
            type: 'treemap',
            data: positive.map((part, index) => ({
              name: part.label,
              value: part.value,
              itemStyle: { color: PALETTE[index % PALETTE.length], borderColor: C.white },
            })),
            label: { show: true, color: C.white, fontSize: 12 },
            itemStyle: { borderColor: C.white, borderWidth: 1 },
          },
        ],
      }
      return option as unknown as EChartsOption
    }
    const option = {
      tooltip,
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      series: [
        {
          type: 'pie',
          radius: ['42%', '70%'],
          center: ['50%', '44%'],
          itemStyle: { borderColor: C.white, borderWidth: 2 },
          label: { color: C.n600, fontSize: 12, formatter: (params: unknown) => String((params as { name?: string }).name ?? '') },
          data: positive.map((part, index) => ({
            name: part.label,
            value: part.value,
            itemStyle: { color: PALETTE[index % PALETTE.length] },
          })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  // Fluxo (sankey): linhas origem→destino com contagem; etapa sem fluxo não é desenhada.
  if (visual.kind === 'sankey') {
    const links = rows
      .map((row) => ({
        source: String(row.source ?? ''),
        target: String(row.target ?? ''),
        value: asNumber(row.value),
      }))
      .filter(
        (link): link is { source: string; target: string; value: number } =>
          link.source !== '' && link.target !== '' && link.value != null && link.value > 0,
      )
    if (links.length === 0) return null
    const nodes = [...new Set(links.flatMap((link) => [link.source, link.target]))].map((name) => ({ name }))
    const option = {
      tooltip: {
        trigger: 'item' as const,
        confine: true,
        backgroundColor: alpha(C.n900, 0.94),
        borderWidth: 0,
        textStyle: { color: C.white, fontSize: 12 },
        formatter: (input: unknown) => {
          const entry = input as { data?: { source?: string; target?: string; value?: number } }
          if (!entry.data?.source) return escapeHtml(String(entry.data?.value ?? ''))
          return `<strong>${escapeHtml(entry.data.source)} → ${escapeHtml(entry.data.target ?? '')}</strong><br/>${escapeHtml(formatValue(visual.unit, entry.data.value, currency))}`
        },
      },
      series: [
        {
          type: 'sankey',
          data: nodes,
          links,
          nodeWidth: 14,
          nodeGap: 18,
          label: { color: C.n600, fontSize: 12 },
          itemStyle: { borderWidth: 0 },
          lineStyle: { color: 'gradient', opacity: 0.45 },
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  // Atual × meta (bullet): barra do valor observado e marcador vertical na meta de cada linha.
  if (visual.kind === 'bullet') {
    const items = rows
      .map((row) => ({ label: String(row.label ?? ''), value: asNumber(row.value), target: asNumber(row.target) }))
      .filter((item): item is { label: string; value: number; target: number | null } => item.value != null)
    if (items.length === 0) return null
    const option = {
      tooltip: {
        ...tooltipBase,
        formatter: (input: unknown) => {
          const params = (Array.isArray(input) ? input : [input]) as Array<{ dataIndex?: number; seriesName?: string }>
          const row = items[params[0]?.dataIndex ?? 0]
          if (!row) return ''
          const target = row.target == null ? '' : `<br/>Meta: ${escapeHtml(formatValue(visual.unit, row.target, currency))}`
          return `<strong>${escapeHtml(row.label)}</strong><br/>Atual: ${escapeHtml(formatValue(visual.unit, row.value, currency))}${target}`
        },
      },
      grid: { ...grid, left: 8, right: 64 },
      xAxis: { type: 'value', axisLabel: { color: C.n400, fontSize: 12, formatter: axisLabel(visual.unit, currency) }, splitLine: { lineStyle: { color: C.n100 } } },
      yAxis: { type: 'category', inverse: true, data: items.map((item) => item.label), axisLabel: { color: C.n500, fontSize: 12, width: 160, overflow: 'truncate' } },
      series: [
        {
          name: 'Atual',
          type: 'bar',
          barMaxWidth: 18,
          data: items.map((item) => ({
            value: item.value,
            itemStyle: { color: C.blue, borderRadius: [0, 4, 4, 0] },
          })),
        },
        {
          name: 'Meta',
          type: 'scatter',
          symbol: 'rect',
          symbolSize: [3, 18],
          itemStyle: { color: C.n900 },
          data: items
            .map((item, index) => (item.target == null ? null : { value: [item.target, index], label: item.label }))
            .filter((point) => point != null),
          z: 5,
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  // Perfil comparativo (radar): cada linha é uma entidade sobre as mesmas dimensões.
  if (visual.kind === 'radar') {
    const keys = visual.series.map((item) => item.key).filter((key) => rows.some((row) => asNumber(row[key]) != null))
    if (keys.length === 0) return null
    const entities = rows
      .map((row) => ({
        label: String(row.label ?? ''),
        values: keys.map((key) => asNumber(row[key])),
      }))
      .filter((entity) => entity.values.every((value) => value != null))
    if (entities.length === 0) return null
    const indicators = keys.map((key, index) => {
      const max = Math.max(...entities.map((entity) => entity.values[index] ?? 0))
      return {
        name: visual.series.find((item) => item.key === key)?.label ?? key,
        max: max > 0 ? max : 1,
      }
    })
    const option = {
      tooltip: {
        trigger: 'item' as const,
        confine: true,
        backgroundColor: alpha(C.n900, 0.94),
        borderWidth: 0,
        textStyle: { color: C.white, fontSize: 12 },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.n500, fontSize: 12 } },
      radar: { indicator: indicators, axisName: { color: C.n500, fontSize: 12 } },
      series: [
        {
          type: 'radar',
          data: entities.map((entity, index) => ({
            name: entity.label,
            value: entity.values,
            itemStyle: { color: PALETTE[index % PALETTE.length] },
            lineStyle: { color: PALETTE[index % PALETTE.length] },
            areaStyle: { color: alpha(PALETTE[index % PALETTE.length], 0.12) },
          })),
        },
      ],
    }
    return option as unknown as EChartsOption
  }

  return null
}
