import { fmt, isNum } from "../format";
import type { HeatmapBlock } from "../types";

// azul ↔ vermelho com centro neutro; magnitude em um só matiz (azul), do claro ao escuro
function color(v: number, max: number, diverging: boolean): string {
  if (diverging) {
    const t = Math.min(1, Math.abs(v));
    return v >= 0 ? `rgba(37,125,224,${0.08 + t * 0.72})` : `rgba(236,70,71,${0.08 + t * 0.72})`;
  }
  const t = max > 0 ? Math.min(1, Math.max(0, v / max)) : 0;
  return `rgba(37,125,224,${0.06 + t * 0.74})`;
}

export default function Heatmap({ b }: { b: HeatmapBlock }) {
  const flat = b.values.flat().filter(isNum);
  const max = flat.length ? Math.max(...flat.map(Math.abs)) : 1;
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">{b.title}</div>
      <div className="overflow-x-auto p-3">
        <table className="text-xs">
          <thead>
            <tr>
              <th />
              {b.cols.map((c) => <th key={c} className="px-2 pb-1 text-left font-medium text-ink-soft"><div className="max-w-[7rem] whitespace-normal leading-tight">{c}</div></th>)}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={r + i}>
                <th className="whitespace-nowrap pr-3 text-right font-medium text-ink-soft">{r}</th>
                {b.cols.map((_, j) => {
                  const v = b.values[i]?.[j];
                  return (
                    <td key={j} className="tabnum h-8 min-w-[3.6rem] border border-panel text-center" style={{ background: isNum(v) ? color(v, max, b.diverging) : "rgb(var(--c-surface))", color: isNum(v) && (b.diverging ? Math.abs(v) : max > 0 ? v / max : 0) > 0.6 ? "#fff" : undefined }}>
                      {isNum(v) ? fmt(v, b.fmt) : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.note && <div className="border-t border-line px-4 py-2 text-xs text-ink-soft">{b.note}</div>}
    </div>
  );
}
