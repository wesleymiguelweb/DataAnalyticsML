"use client";

import { useEffect, useRef, useState } from "react";
import { seededSeries } from "./MetricTile";

export type PricingTier = {
  name: string;
  price: string;
  period: string;
  blurb: string;
  features: string[];
  cta: string;
  highlighted?: boolean;
};

const H = 120;
const DPR_CAP = 1.75;
const LOOP_MS = 2600;

function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mini canvas projecting usage; redraws in a loop, 1.5× faster while the card is hovered. */
function UsageSparkline({ seed, hovered }: { seed: number; hovered: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoveredRef = useRef(hovered);
  hoveredRef.current = hovered;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rand = mulberry(seed * 104729 + 5);
    // projected usage curve: gentle climb with weekly rhythm
    const data = seededSeries(seed, 90).map((v, i) => v + i * 0.28 + Math.sin(i / 9) * 5);
    void rand;

    let width = 0;
    let raf = 0;
    let running = false;
    let progress = 0;
    let last = performance.now();

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
      const w = canvas.clientWidth || 260;
      if (canvas.width !== Math.round(w * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(H * dpr);
      }
      width = w;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, H);
      const min = Math.min(...data);
      const max = Math.max(...data);
      const range = max - min || 1;
      const pad = 6;
      const upto = Math.max(2, Math.floor(progress * data.length));
      ctx.beginPath();
      for (let i = 0; i < upto && i < data.length; i++) {
        const x = pad + (i / (data.length - 1)) * (w - pad * 2);
        const y = pad + (1 - (data[i] - min) / range) * (H - pad * 2);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "#06d6a0";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.shadowColor = "#06d6a0";
      ctx.shadowBlur = 7;
      ctx.stroke();
      ctx.shadowBlur = 0;
      void width;
    };

    const frame = (now: number) => {
      if (!running) return;
      const dt = now - last;
      last = now;
      const speed = hoveredRef.current ? 1.5 : 1;
      progress = (progress + dt / (LOOP_MS / speed)) % 1;
      draw();
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (running || reduced) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    const io = new IntersectionObserver(
      (entries) => (entries[0]?.isIntersecting && !document.hidden ? start() : stop()),
      { threshold: 0.05 }
    );
    io.observe(canvas);
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    if (reduced) {
      progress = 1;
      draw();
    } else draw();

    return () => {
      stop();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [seed]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ height: H }}
      className="block h-[120px] w-full"
    />
  );
}

export default function PricingCard({ tier, seed = 1 }: { tier: PricingTier; seed?: number }) {
  const [hovered, setHovered] = useState(false);
  return (
    <article
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className={`relative flex flex-col rounded-2xl border p-6 transition-shadow duration-300 ${
        tier.highlighted
          ? "border-accent/70 bg-white/[0.05] shadow-[0_0_24px_rgba(245,197,66,0.22)]"
          : "border-white/10 bg-white/[0.03]"
      } hover:shadow-[0_0_24px_rgba(245,197,66,0.45)]`}
    >
      {tier.highlighted && (
        <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 font-mono text-[11px] font-bold tracking-widest text-ink uppercase">
          Most popular
        </span>
      )}
      <h3 className="text-lg font-bold text-mist">{tier.name}</h3>
      <p className="mt-1 text-sm text-mist/60">{tier.blurb}</p>
      <p className="mt-4 flex items-baseline gap-1">
        <span className="text-4xl font-bold tracking-tight text-mist">{tier.price}</span>
        <span className="font-mono text-[13px] text-mist/50">{tier.period}</span>
      </p>

      <div className="mt-4 rounded-xl border border-white/6 bg-ink/40 p-2">
        <UsageSparkline seed={seed} hovered={hovered} />
        <p className="px-1 pt-1 font-mono text-[11px] text-mist/40">
          Projected usage · hover to speed up
        </p>
      </div>

      <ul className="mt-5 flex-1 space-y-2.5 text-sm text-mist/75">
        {tier.features.map((f) => (
          <li key={f} className="flex gap-2">
            <span aria-hidden="true" className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
            {f}
          </li>
        ))}
      </ul>

      <a
        href="#pricing"
        aria-label={`Start with the ${tier.name} plan`}
        className={`mt-6 rounded-xl px-4 py-3 text-center text-sm font-bold transition ${
          tier.highlighted
            ? "bg-accent text-ink hover:brightness-110"
            : "border border-white/15 text-mist hover:border-accent/60 hover:text-accent"
        }`}
      >
        {tier.cta}
      </a>
    </article>
  );
}
