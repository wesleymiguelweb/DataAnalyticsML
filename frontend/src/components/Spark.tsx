import { useEffect, useRef, useState } from "react";
import { isNum } from "../format";

/** Minigráfico de tendência desenhado no tamanho real: linha no tom discreto, o ponto atual destacado. */
export default function Spark({ values, stroke, dot, height = 30 }: { values: (number | null)[]; stroke: string; dot: string; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = values.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => isNum(p[1]));
  if (pts.length < 2) return null;
  const H = height, P = 4;
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const n = values.length - 1 || 1;
  const x = (i: number) => P + (i / n) * (W - 2 * P);
  const y = (v: number) => (hi === lo ? H / 2 : H - P - ((v - lo) / (hi - lo)) * (H - 2 * P));
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  const last = pts[pts.length - 1];
  return (
    <div ref={ref} style={{ height: H }} aria-hidden="true">
      {W > 0 && (
        <svg width={W} height={H} className="block">
          <path d={d} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(last[0])} cy={y(last[1])} r={3} fill={dot} />
        </svg>
      )}
    </div>
  );
}
