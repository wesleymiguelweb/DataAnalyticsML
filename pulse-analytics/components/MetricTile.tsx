"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";

/* ------------------------------------------------------------------ */
/* Deterministic pseudo-random series (stable SSR/hydration)           */
/* ------------------------------------------------------------------ */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededSeries(seed: number, points = 200): number[] {
  const rand = mulberry32(seed);
  const out: number[] = [];
  let v = 45 + rand() * 10;
  for (let i = 0; i < points; i++) {
    const trend = Math.sin(i / 22 + seed) * 6 + i * 0.045;
    v += (rand() - 0.5) * 7;
    v = Math.max(8, Math.min(96, v));
    out.push(v + trend * 0.35);
  }
  return out;
}

function lerpColor(a: [number, number, number], b: [number, number, number], t: number) {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

const MINT: [number, number, number] = [6, 214, 160];
const ACCENT: [number, number, number] = [245, 197, 66];
const DPR_CAP = 1.75;
const SPARK_H = 120;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------ */
/* Props                                                               */
/* ------------------------------------------------------------------ */

export type MetricTileCommon = {
  title: string;
  eyebrow?: string;
  /** grid span classes, e.g. "lg:col-span-2" */
  className?: string;
  /** stagger position (60ms steps, assigned by the parent) */
  index?: number;
};

export type SparklineTileProps = MetricTileCommon & {
  variant: "sparkline";
  seed?: number;
  points?: number[];
  color?: "#f5c542" | "#06d6a0";
  formatValue?: (value: number) => string;
};

export type HeatmapTileProps = MetricTileCommon & {
  variant: "heatmap";
  seed?: number;
};

export type FunnelStage = { label: string; value: number };

export type FunnelTileProps = MetricTileCommon & {
  variant: "funnel";
  stages: FunnelStage[];
};

export type CounterTileProps = MetricTileCommon & {
  variant: "counter";
  target: number;
  format?: "compact" | "plain" | "percent" | "currency";
  prefix?: string;
  suffix?: string;
};

export type MetricTileProps =
  | SparklineTileProps
  | HeatmapTileProps
  | FunnelTileProps
  | CounterTileProps;

/* ------------------------------------------------------------------ */
/* Sparkline                                                           */
/* ------------------------------------------------------------------ */

function Sparkline({
  data,
  color,
  visible,
  reduced,
  formatValue,
  title,
}: {
  data: number[];
  color: string;
  visible: boolean;
  reduced: boolean;
  formatValue: (v: number) => string;
  title: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(0);
  const [active, setActive] = useState<number | null>(null);
  const activeRef = useRef<number | null>(null);
  const lastInspectRef = useRef(0);
  const pendingRef = useRef<number | null>(null);

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const current = data[data.length - 1] ?? 0;

  const buildOffscreen = (cssW: number, dpr: number) => {
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(cssW * dpr));
    off.height = Math.max(1, Math.round(SPARK_H * dpr));
    const octx = off.getContext("2d");
    if (!octx) return null;
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = 6;
    const x = (i: number) => pad + (i / (data.length - 1)) * (cssW - pad * 2);
    const y = (v: number) => pad + (1 - (v - min) / range) * (SPARK_H - pad * 2);
    octx.beginPath();
    data.forEach((v, i) => (i === 0 ? octx.moveTo(x(i), y(v)) : octx.lineTo(x(i), y(v))));
    octx.strokeStyle = color;
    octx.lineWidth = 2;
    octx.lineJoin = "round";
    octx.lineCap = "round";
    octx.shadowColor = color;
    octx.shadowBlur = 8;
    octx.stroke();
    // soft area fill
    octx.shadowBlur = 0;
    octx.lineTo(x(data.length - 1), SPARK_H);
    octx.lineTo(x(0), SPARK_H);
    octx.closePath();
    octx.fillStyle = color === "#f5c542" ? "rgba(245,197,66,0.10)" : "rgba(6,214,160,0.10)";
    octx.fill();
    return off;
  };

  const draw = (cssW: number) => {
    const canvas = canvasRef.current;
    const off = offscreenRef.current;
    if (!canvas || !off) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const progress = activeRef.current != null ? 1 : progressRef.current;
    ctx.clearRect(0, 0, cssW, SPARK_H);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cssW * progress, SPARK_H);
    ctx.clip();
    ctx.drawImage(off, 0, 0, cssW, SPARK_H);
    ctx.restore();

    const idx = activeRef.current ?? Math.min(data.length - 1, Math.floor(progress * data.length));
    if (progress > 0 && data.length > 1) {
      const pad = 6;
      const px = pad + (idx / (data.length - 1)) * (cssW - pad * 2);
      const v = data[idx] ?? current;
      const py = pad + (1 - (v - min) / range) * (SPARK_H - pad * 2);
      ctx.beginPath();
      if (activeRef.current != null) {
        ctx.strokeStyle = "rgba(241,245,251,0.35)";
        ctx.lineWidth = 1;
        ctx.moveTo(px, 4);
        ctx.lineTo(px, SPARK_H - 4);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.arc(px, py, activeRef.current != null ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
    void dpr;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    let raf = 0;
    let cssW = 300;

    const setup = () => {
      cssW = wrap.clientWidth || 300;
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(SPARK_H * dpr));
      offscreenRef.current = buildOffscreen(cssW, dpr);
      draw(cssW);
    };

    const ro = new ResizeObserver(setup);
    ro.observe(wrap);
    setup();

    if (visible && !reduced) {
      const started = performance.now();
      const tick = (now: number) => {
        progressRef.current = Math.min(1, (now - started) / 1000); // 200 pts × 5ms ≈ 1s
        draw(cssW);
        if (progressRef.current < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    } else if (reduced) {
      progressRef.current = 1;
      draw(cssW);
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduced, data, color]);

  const inspectAt = (clientX: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    const padRatio = 6 / rect.width;
    const clamped = Math.max(0, Math.min(1, (ratio - padRatio) / (1 - padRatio * 2)));
    setActive(Math.round(clamped * (data.length - 1)));
  };

  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const now = performance.now();
    if (now - lastInspectRef.current < 50) {
      // debounce 50ms (trailing)
      if (pendingRef.current) cancelAnimationFrame(pendingRef.current);
      pendingRef.current = requestAnimationFrame(() => inspectAt(e.clientX));
      return;
    }
    lastInspectRef.current = now;
    inspectAt(e.clientX);
  };

  useEffect(() => {
    activeRef.current = active;
    const wrap = wrapRef.current;
    if (wrap) draw(wrap.clientWidth || 300);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setActive((prev) => {
      const base = prev ?? data.length - 1;
      const next = e.key === "ArrowRight" ? base + 1 : base - 1;
      return Math.max(0, Math.min(data.length - 1, next));
    });
  };

  const activeValue = active != null ? data[active] : null;
  const tooltipLeft =
    active != null ? `${((active / (data.length - 1)) * 100).toFixed(1)}%` : "0%";

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      role="img"
      aria-label={`${title}: current value ${formatValue(current)}. Use left and right arrow keys to inspect points.`}
      className="relative cursor-crosshair"
      onMouseMove={onMouseMove}
      onMouseLeave={() => setActive(null)}
      onFocus={() => setActive(data.length - 1)}
      onBlur={() => setActive(null)}
      onKeyDown={onKeyDown}
    >
      <canvas ref={canvasRef} style={{ height: SPARK_H }} className="block w-full" />
      {activeValue != null && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 rounded-md border border-white/10 bg-ink2 px-2 py-1 font-mono text-[12px] whitespace-nowrap text-mist shadow-lg"
          style={{ left: tooltipLeft }}
        >
          {formatValue(activeValue)}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Heatmap                                                             */
/* ------------------------------------------------------------------ */

function Heatmap({ seed, visible, reduced }: { seed: number; visible: boolean; reduced: boolean }) {
  const rand = mulberry32(seed * 7919 + 13);
  const cells = useMemo(() => Array.from({ length: 256 }, () => rand()), [rand]);
  const order = useMemo(() => {
    const idx = Array.from({ length: 256 }, (_, i) => i);
    const r = mulberry32(seed * 31 + 7);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    const pos = new Array<number>(256);
    idx.forEach((cell, p) => (pos[cell] = p));
    return pos;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  const [selected, setSelected] = useState<number | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (selected != null) closeRef.current?.focus();
  }, [selected]);

  const close = () => {
    const id = selected;
    setSelected(null);
    if (id != null) document.getElementById(`heat-${seed}-${id}`)?.focus();
  };

  const mean = cells.reduce((a, b) => a + b, 0) / cells.length;
  const sorted = [...cells].sort((a, b) => a - b);

  return (
    <>
      <div
        className="grid gap-[3px]"
        style={{ gridTemplateColumns: "repeat(16, minmax(0, 1fr))" }}
        role="group"
        aria-label="Activity heatmap, 16 by 16. Activate a cell for its breakdown."
      >
        {cells.map((v, i) => (
          <button
            key={i}
            id={`heat-${seed}-${i}`}
            type="button"
            aria-label={`Row ${Math.floor(i / 16) + 1}, column ${(i % 16) + 1}: ${Math.round(v * 100)} percent of peak`}
            onClick={() => setSelected(i)}
            className="aspect-square w-full rounded-[3px] transition-transform duration-150 hover:scale-125 focus-visible:scale-125"
            style={
              {
                backgroundColor: lerpColor(MINT, ACCENT, v),
                opacity: 0.35 + v * 0.65,
                animation: visible
                  ? `cell-pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1) both`
                  : "none",
                animationDelay: reduced ? "0ms" : `${(order[i] / 256) * 800}ms`,
                transform: visible || reduced ? undefined : "scale(0)",
              } as CSSProperties
            }
          />
        ))}
      </div>

      {selected != null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="presentation"
          onKeyDown={(e) => e.key === "Escape" && close()}
        >
          <button
            type="button"
            aria-label="Close breakdown"
            className="absolute inset-0 h-full w-full cursor-default bg-ink/70 backdrop-blur-sm"
            onClick={close}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="heatmap-dialog-title"
            className="animate-modal-in relative w-full max-w-sm rounded-2xl border border-white/10 bg-ink2 p-6 shadow-2xl"
          >
            <p className="font-mono text-[12px] tracking-widest text-mint uppercase">
              Cell breakdown
            </p>
            <h4 id="heatmap-dialog-title" className="mt-2 text-xl font-bold text-mist">
              Row {Math.floor(selected / 16) + 1} · Column {(selected % 16) + 1}
            </h4>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-mist/60">Intensity</dt>
                <dd className="font-mono tabular-nums">{Math.round(cells[selected] * 100)}% of peak</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-mist/60">Share of grid total</dt>
                <dd className="font-mono tabular-nums">
                  {((cells[selected] / cells.reduce((a, b) => a + b, 0)) * 100).toFixed(2)}%
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-mist/60">Vs. grid average ({Math.round(mean * 100)}%)</dt>
                <dd className="font-mono tabular-nums">
                  {cells[selected] >= mean ? "+" : ""}
                  {Math.round((cells[selected] - mean) * 100)} pts
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-mist/60">Percentile</dt>
                <dd className="font-mono tabular-nums">
                  {Math.round((sorted.filter((x) => x <= cells[selected]).length / 256) * 100)}th
                </dd>
              </div>
            </dl>
            <div
              className="mt-4 h-2 rounded-full"
              style={{
                background: `linear-gradient(90deg, ${lerpColor(MINT, ACCENT, 0)}, ${lerpColor(
                  MINT,
                  ACCENT,
                  1
                )})`,
                width: `${Math.max(4, cells[selected] * 100)}%`,
              }}
              aria-hidden="true"
            />
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              className="mt-6 w-full rounded-lg bg-accent px-4 py-2 text-sm font-bold text-ink transition hover:brightness-110"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Funnel                                                              */
/* ------------------------------------------------------------------ */

function Funnel({
  stages,
  visible,
  reduced,
}: {
  stages: FunnelStage[];
  visible: boolean;
  reduced: boolean;
}) {
  const max = Math.max(...stages.map((s) => s.value), 1);
  const fmt = (n: number) =>
    new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

  return (
    <div className="flex flex-col gap-2.5" aria-label="Funnel stages">
      {stages.map((stage, i) => {
        const pctOfTop = (stage.value / max) * 100;
        const pctOfPrev = i === 0 ? 100 : (stage.value / stages[i - 1].value) * 100;
        return (
          <div key={stage.label}>
            <div className="mb-1 flex items-baseline justify-between text-[13px]">
              <span className="font-semibold text-mist">{stage.label}</span>
              <span className="font-mono text-mist/70 tabular-nums">
                {fmt(stage.value)}
                {i > 0 && <span className="text-mist/40"> · {pctOfPrev.toFixed(0)}% of prev.</span>}
              </span>
            </div>
            <div className="h-[26px] w-full overflow-hidden rounded-md bg-white/5">
              <div
                className="h-full rounded-md"
                style={{
                  width: visible || reduced ? `${pctOfTop}%` : "0%",
                  background: `linear-gradient(90deg, ${lerpColor(MINT, ACCENT, i / Math.max(1, stages.length - 1))}, ${lerpColor(MINT, ACCENT, Math.min(1, i / Math.max(1, stages.length - 1) + 0.25))})`,
                  transition: reduced
                    ? "none"
                    : `width 1000ms cubic-bezier(0.16, 1, 0.3, 1) ${i * 120}ms`,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Counter                                                             */
/* ------------------------------------------------------------------ */

function formatCounter(v: number, format: NonNullable<CounterTileProps["format"]>) {
  if (format === "percent") return `${v.toFixed(1)}%`;
  if (format === "currency")
    return `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v)}`;
  if (format === "compact")
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
  return new Intl.NumberFormat("en-US").format(Math.round(v));
}

function Counter({
  target,
  format = "plain",
  prefix = "",
  suffix = "",
  visible,
  reduced,
  title,
}: {
  target: number;
  format?: CounterTileProps["format"];
  prefix?: string;
  suffix?: string;
  visible: boolean;
  reduced: boolean;
  title: string;
}) {
  const [value, setValue] = useState(reduced ? target : 0);

  useEffect(() => {
    if (!visible || reduced) {
      setValue(target);
      return;
    }
    let raf = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / 1200);
      const eased = 1 - Math.pow(1 - p, 3); // ease-out cubic
      setValue(target * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, reduced, target]);

  const shown = `${prefix}${formatCounter(value, format)}${suffix}`;
  return (
    <div className="flex h-full flex-col justify-center py-2">
      <span className="sr-only">
        {title}: {prefix}
        {formatCounter(target, format)}
        {suffix}
      </span>
      <span
        aria-hidden="true"
        className="text-4xl font-bold tracking-tight text-mist tabular-nums md:text-5xl"
      >
        {shown}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tile shell                                                          */
/* ------------------------------------------------------------------ */

export default function MetricTile(props: MetricTileProps) {
  const { title, eyebrow, className = "", index = 0 } = props;
  const reduced = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (reduced) {
      setVisible(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          io.disconnect(); // trigger once
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -30% 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  return (
    <article
      ref={ref}
      className={`tile-enter ${visible ? "is-visible" : ""} ${className} group relative overflow-hidden rounded-2xl border border-white/8 bg-white/[0.03] p-5 backdrop-blur-sm transition-colors hover:border-white/15`}
      style={{ transitionDelay: `${(index % 10) * 60}ms` }}
      aria-label={title}
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          {eyebrow && (
            <p className="font-mono text-[11px] tracking-[0.18em] text-mint uppercase">{eyebrow}</p>
          )}
          <h3 className="mt-0.5 text-base font-bold text-mist">{title}</h3>
        </div>
        <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-mint/80" />
      </header>

      {props.variant === "sparkline" && (
        <Sparkline
          data={props.points ?? seededSeries(props.seed ?? 1)}
          color={props.color ?? "#f5c542"}
          visible={visible}
          reduced={reduced}
          formatValue={props.formatValue ?? ((v: number) => `${v.toFixed(1)} events/s`)}
          title={title}
        />
      )}
      {props.variant === "heatmap" && (
        <Heatmap seed={props.seed ?? 1} visible={visible} reduced={reduced} />
      )}
      {props.variant === "funnel" && (
        <Funnel stages={props.stages} visible={visible} reduced={reduced} />
      )}
      {props.variant === "counter" && (
        <Counter
          target={props.target}
          format={props.format}
          prefix={props.prefix}
          suffix={props.suffix}
          visible={visible}
          reduced={reduced}
          title={title}
        />
      )}
    </article>
  );
}
