"use client";

import { useEffect, useRef } from "react";

const COUNT = 100;
const DRIFT = 12; // 0.2px/frame at 60fps ≈ 12px/s upward
const DPR_CAP = 1.75;

type Particle = {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
  color: string;
};

const COLORS = ["241,245,251", "245,197,66", "6,214,160"];

/** Subtle drifting dust behind the footer. Pauses off-screen; static under reduced motion / <768px. */
export default function FooterDust() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.matchMedia("(max-width: 767px)").matches;
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let raf = 0;
    let running = false;
    let started = 0;

    const seed = () => {
      particles = Array.from({ length: COUNT }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.6 + Math.random() * 1.4,
        speed: 0.6 + Math.random() * 0.8,
        phase: i * 0.7,
        color: COLORS[i % COLORS.length],
      }));
    };

    const draw = (now: number) => {
      const t = (now - started) / 1000;
      ctx.clearRect(0, 0, width, height);
      for (const p of particles) {
        const y = mod(p.y - t * DRIFT * p.speed, height);
        const x = p.x + Math.sin(t * 0.4 + p.phase) * 6;
        ctx.beginPath();
        ctx.fillStyle = `rgba(${p.color},0.5)`;
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const mod = (n: number, m: number) => ((n % m) + m) % m;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!particles.length) seed();
      draw(performance.now());
    };

    const frame = (now: number) => {
      if (!running) return;
      draw(now);
      raf = requestAnimationFrame(frame);
    };
    const start = () => {
      if (running || reduced || small) return;
      running = true;
      started = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !document.hidden) start();
        else stop();
      },
      { threshold: 0.02 }
    );
    observer.observe(canvas);
    const onVisibility = () => (document.hidden ? stop() : start());
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    resize();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      observer.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 hidden h-full w-full md:block"
    />
  );
}
