import {
  Area, Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis,
} from "recharts";
import { useState } from "react";
import { axis, fmt, isNum } from "../format";
import { useChartColors, type ChartColors } from "../theme";
import type { ChartBlock, Fmt, Series } from "../types";

const colorOf = (C: ChartColors, s: Series, i: number) => s.color ?? (s.thin ? C.muted : C.series[i % C.series.length]);
const nome = (l: string) => l.replace(/\s*\(eixo direito\)/i, "");

function TooltipBox({ active, payload, label, series, xfmt }: { active?: boolean; payload?: any[]; label?: unknown; series: Series[]; xfmt: Fmt }) {
  if (!active || !payload?.length) return null;
  const byKey = new Map(series.map((s) => [s.key, s]));
  const rows = payload.filter((p) => p.value !== null && p.value !== undefined && byKey.has(String(p.dataKey)));
  if (!rows.length) return null;
  return (
    <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow">
      <div className="mb-1 font-semibold">{isNum(label) ? fmt(label, xfmt) : String(label ?? "")}</div>
      {rows.map((p) => {
        const s = byKey.get(String(p.dataKey))!;
        return (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-sm" style={{ background: p.color ?? p.stroke }} />{nome(s.label)}</span>
            <span className="tabnum font-medium">{fmt(p.value, s.fmt)}</span>
          </div>
        );
      })}
    </div>
  );
}

function ScatterChartBox({ b }: { b: ChartBlock }) {
  const C = useChartColors();
  const tick = { fontSize: 12, fill: C.axis };
  const s = b.series[0];
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const d of b.data) {
    const g = b.colorKey ? String(d[b.colorKey] ?? "") : "";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(d);
  }
  const names = [...groups.keys()].sort();
  return (
    <ResponsiveContainer width="100%" height={b.height}>
      <ScatterChart margin={{ top: 8, right: 16, bottom: 4, left: 4 }}>
        <CartesianGrid stroke={C.grid} vertical={false} />
        <XAxis type="number" dataKey={b.x} tickFormatter={(v) => axis(v, b.xfmt)} tick={tick} stroke={C.grid} name="x" />
        <YAxis type="number" dataKey={s.key} tickFormatter={(v) => axis(v, b.yfmt ?? s.fmt)} tick={tick} stroke={C.grid} width={84} name={s.label} />
        <ZAxis range={[40, 40]} />
        <Tooltip
          cursor={{ strokeDasharray: "3 3" }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const d = payload[0].payload as Record<string, unknown>;
            return (
              <div className="rounded-md border border-line bg-panel px-3 py-2 text-xs shadow">
                {Boolean(d.label || d[b.colorKey ?? ""]) && <div className="mb-1 font-semibold">{String(d.label ?? d[b.colorKey ?? ""])}</div>}
                <div className="tabnum">x: {fmt(d[b.x], b.xfmt)}</div>
                <div className="tabnum">{s.label}: {fmt(d[s.key], b.yfmt ?? s.fmt)}</div>
              </div>
            );
          }}
        />
        {b.colorKey && names.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        {names.map((n, i) => <Scatter key={n} name={n || s.label} data={groups.get(n)} fill={C.series[i % C.series.length]} fillOpacity={0.75} stroke={C.surface} strokeWidth={1} isAnimationActive={false} />)}
      </ScatterChart>
    </ResponsiveContainer>
  );
}

interface PanelProps { b: ChartBlock; series: Series[]; idx: number[]; height: number; yfmt?: Fmt | null; refs: ChartBlock["refs"]; sync?: string; showX: boolean }

function Panel({ b, series, idx, height, yfmt, refs, sync, showX }: PanelProps) {
  const C = useChartColors();
  const tick = { fontSize: 12, fill: C.axis };
  const horizontal = b.kind === "hbar";
  const kindOf = (s: Series): "bar" | "line" | "area" =>
    b.kind === "bar" || b.kind === "hbar" ? "bar" : b.kind === "line" ? "line" : b.kind === "area" ? "area" : s.kind ?? "line";
  const rotate = !horizontal && b.data.length > 14;
  const yf = yfmt ?? series[0]?.fmt;
  return (
    <ResponsiveContainer width="100%" height={horizontal ? Math.max(height, 36 * b.data.length + 60) : height}>
      <ComposedChart data={b.data} syncId={sync} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 16, bottom: rotate && showX ? 28 : 4, left: 4 }}>
        <CartesianGrid stroke={C.grid} horizontal={!horizontal} vertical={horizontal} />
        {horizontal ? (
          <>
            <XAxis type="number" tickFormatter={(v) => axis(v, yf)} tick={tick} stroke={C.grid} />
            <YAxis type="category" dataKey={b.x} width={150} tick={tick} stroke={C.grid} />
          </>
        ) : (
          <>
            <XAxis dataKey={b.x} tick={tick} stroke={C.grid} interval="preserveStartEnd" angle={rotate ? -35 : 0} textAnchor={rotate ? "end" : "middle"}
              height={showX ? (rotate ? 52 : 30) : 6} hide={!showX} tickFormatter={(v) => (isNum(v) ? axis(v, b.xfmt) : String(v))} />
            <YAxis tickFormatter={(v) => axis(v, yf)} tick={tick} stroke={C.grid} width={84} domain={b.ymax != null ? [b.ymin ?? 0, b.ymax] : undefined} allowDataOverflow={b.ymax != null} />
          </>
        )}
        <Tooltip cursor={{ stroke: C.muted, strokeWidth: 1, fill: C.grid, fillOpacity: 0.35 }} content={<TooltipBox series={series} xfmt={b.xfmt} />} />
        {series.length > 1 && <Legend wrapperStyle={{ fontSize: 13 }} formatter={(v: string) => <span style={{ color: C.axis }}>{nome(v)}</span>} />}
        {refs.map((r, i) => (
          <ReferenceLine key={i} y={horizontal ? undefined : r.y} x={horizontal ? r.y : undefined} stroke={C.ref} strokeDasharray="4 4"
            label={{ value: r.label, position: "insideTopRight", fontSize: 12, fill: C.ref }} />
        ))}
        {series.map((s, j) => {
          const c = colorOf(C, s, idx[j]);
          const k = kindOf(s);
          if (k === "bar") return <Bar key={s.key} dataKey={s.key} name={s.label} fill={c} stackId={b.stacked ? "a" : undefined} radius={b.stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]} maxBarSize={36} stroke={b.stacked ? C.surface : undefined} strokeWidth={b.stacked ? 1 : 0} isAnimationActive={false} />;
          if (k === "area") return <Area key={s.key} dataKey={s.key} name={s.label} stroke={c} strokeWidth={2} fill={c} fillOpacity={0.15} isAnimationActive={false} />;
          return (
            <Line key={s.key} dataKey={s.key} name={s.label} stroke={c} strokeWidth={s.thin ? 1 : 2} strokeDasharray={s.dashed ? "6 4" : s.thin ? "2 3" : undefined}
              dot={b.data.length <= 24 && !s.thin ? { r: 3, strokeWidth: 2, stroke: C.surface, fill: c } : false} activeDot={{ r: 4, stroke: C.surface, strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
          );
        })}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

let syncSeq = 0;

/** Duas medidas de escalas diferentes viram dois painéis com o mesmo eixo de tempo, nunca um gráfico com dois eixos verticais. */
function CartesianBox({ b }: { b: ChartBlock }) {
  const [sync] = useState(() => `s${++syncSeq}`);
  const idx = b.series.map((_, i) => i);
  const right = b.series.filter((s) => s.axis === "right");
  if (!right.length || b.kind === "hbar") return <Panel b={b} series={b.series} idx={idx} height={b.height} yfmt={b.yfmt} refs={b.refs} showX />;
  const left = b.series.filter((s) => s.axis !== "right");
  const li = idx.filter((i) => b.series[i].axis !== "right");
  const ri = idx.filter((i) => b.series[i].axis === "right");
  return (
    <div>
      <Panel b={b} series={left} idx={li} height={Math.round(b.height * 0.62)} yfmt={b.yfmt} refs={b.refs.filter((r) => r.axis !== "right")} sync={sync} showX={false} />
      <div className="px-2 pt-1 text-xs font-medium text-ink-soft">{right.map((s) => nome(s.label)).join(" · ")}</div>
      <Panel b={b} series={right} idx={ri} height={Math.round(b.height * 0.42)} yfmt={b.y2fmt} refs={b.refs.filter((r) => r.axis === "right")} sync={sync} showX />
    </div>
  );
}

export default function Chart({ b }: { b: ChartBlock }) {
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">{nome(b.title)}</div>
      <div className="px-2 py-3">{b.kind === "scatter" ? <ScatterChartBox b={b} /> : <CartesianBox b={b} />}</div>
      {b.note && <div className="border-t border-line px-4 py-2 text-xs text-ink-soft">{b.note}</div>}
    </div>
  );
}
