"use client";

import { useEffect, useRef } from "react";

const SPACING = 40; // px between grid lines
const SPEED = 18; // 0.3px/frame at 60fps ≈ 18px/s, upward
const DPR_CAP = 1.75;

/**
 * Animated blueprint grid behind the hero.
 * - 1px lines every 40px, drifting upward, fading out from top (0) to 100vh.
 * - Pauses when off-screen or the tab is hidden; static frame under
 *   prefers-reduced-motion and on viewports below 768px.
 */
export default function HeroGrid() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.matchMedia("(max-width: 767px)").matches;
    let raf = 0;
    let running = false;
    let started = 0;
    let width = 0;
    let height = 0;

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
      draw(0);
    };

    const draw = (offset: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "rgba(241, 245, 251, 0.055)";
      // vertical lines
      for (let x = SPACING / 2; x < width; x += SPACING) {
        ctx.fillRect(x, 0, 1, height);
      }
      // horizontal lines, moving upward, wrapping seamlessly
      const startY = SPACING / 2 - (offset % SPACING);
      for (let y = startY; y < height; y += SPACING) {
        ctx.fillRect(0, y, width, 1);
      }
      // fade the grid out from top (0) to bottom (100vh of the hero)
      ctx.save();
      ctx.globalCompositeOperation = "destination-in";
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, "rgba(0,0,0,1)");
      grad.addColorStop(0.55, "rgba(0,0,0,0.55)");
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    };

    const frame = (now: number) => {
      if (!running) return;
      draw(((now - started) / 1000) * SPEED);
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      if (running || reduced || small) return;
      running = true;
      started = performance.now() - ((offsetRef.current / SPEED) * 1000);
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const offsetRef = { current: 0 };

    let intersecting = false;
    const observer = new IntersectionObserver(
      (entries) => {
        intersecting = !!entries[0]?.isIntersecting;
        if (intersecting && !document.hidden) start();
        else stop();
      },
      { threshold: 0.02 }
    );
    observer.observe(canvas);

    const onVisibility = () => {
      if (document.hidden) stop();
      else if (intersecting) start();
    };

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 hidden h-full w-full md:block"
    />
  );
}
