"use client";

import { useEffect } from "react";
import Lenis from "lenis";
import { motion } from "framer-motion";
import HeroGrid from "@/components/HeroGrid";
import FooterDust from "@/components/FooterDust";
import LiveFeed from "@/components/LiveFeed";
import MetricTile, { seededSeries, type MetricTileProps } from "@/components/MetricTile";
import PricingCard, { type PricingTier } from "@/components/PricingCard";

const HEADLINE_LINES = ["Metrics that", "move at the", "speed of you."];

const TILES: MetricTileProps[] = [
  {
    variant: "sparkline",
    title: "Events per second",
    eyebrow: "Stream",
    seed: 11,
    color: "#f5c542",
    className: "lg:col-span-2",
  },
  { variant: "heatmap", title: "Activity · hour × region", eyebrow: "Density", seed: 3 },
  {
    variant: "counter",
    title: "Events today",
    eyebrow: "Volume",
    target: 1284000,
    format: "compact",
  },
  {
    variant: "sparkline",
    title: "Conversion rate",
    eyebrow: "Funnel",
    seed: 29,
    color: "#06d6a0",
    points: seededSeries(29).map((v) => 2.1 + v / 22),
    formatValue: (v: number) => `${v.toFixed(2)}%`,
  },
  {
    variant: "funnel",
    title: "Growth funnel",
    eyebrow: "Activation",
    className: "lg:col-span-2",
    stages: [
      { label: "Sessions", value: 124000 },
      { label: "Signups", value: 18600 },
      { label: "Activated", value: 9300 },
      { label: "Paid", value: 2790 },
    ],
  },
  { variant: "heatmap", title: "Traffic density", eyebrow: "Geo", seed: 7 },
  {
    variant: "counter",
    title: "Uptime, 30 days",
    eyebrow: "Reliability",
    target: 99.99,
    format: "percent",
  },
  {
    variant: "sparkline",
    title: "Revenue today",
    eyebrow: "Billing",
    seed: 41,
    color: "#f5c542",
    formatValue: (v: number) => `$${Math.round(v * 1240).toLocaleString("en-US")}`,
  },
  {
    variant: "funnel",
    title: "Purchase funnel",
    eyebrow: "Commerce",
    stages: [
      { label: "Searches", value: 84200 },
      { label: "Product views", value: 31100 },
      { label: "Checkouts", value: 6820 },
      { label: "Purchases", value: 2410 },
    ],
  },
  {
    variant: "sparkline",
    title: "Median latency",
    eyebrow: "Pipeline",
    seed: 53,
    color: "#06d6a0",
    points: seededSeries(53).map((v) => 0.18 + v / 160),
    formatValue: (v: number) => `${v.toFixed(2)}s`,
  },
];

const TIERS: PricingTier[] = [
  {
    name: "Starter",
    price: "$0",
    period: "/ month",
    blurb: "For side projects and first launches.",
    features: ["100k events / month", "Live dashboard", "7-day retention", "Community support"],
    cta: "Start free",
  },
  {
    name: "Growth",
    price: "$49",
    period: "/ month",
    blurb: "For teams shipping to real users daily.",
    features: [
      "10M events / month",
      "Funnels, cohorts & retention",
      "13-month retention",
      "Slack alerts",
      "Priority support",
    ],
    cta: "Start 14-day trial",
    highlighted: true,
  },
  {
    name: "Scale",
    price: "$149",
    period: "/ month",
    blurb: "For high-volume products that cannot blink.",
    features: [
      "Unlimited events",
      "Sub-second custom queries",
      "Unlimited retention",
      "SSO & audit log",
      "Dedicated success manager",
    ],
    cta: "Talk to us",
  },
];

function Logo() {
  return (
    <a href="#top" className="flex items-center gap-2.5" aria-label="PulseAnalytics home">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M2 12h4l2.5-6 3 12L14 12h8"
            stroke="#0b0f1a"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="text-[17px] font-bold tracking-tight text-mist">
        Pulse<span className="text-accent">Analytics</span>
      </span>
    </a>
  );
}

export default function PulseSite() {
  // Smooth scrolling (Lenis), skipped entirely under reduced motion.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ duration: 1.15, smoothWheel: true });
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute("href");
      if (!id || id === "#") return;
      const target = document.querySelector(id);
      if (target) {
        e.preventDefault();
        lenis.scrollTo(target as HTMLElement, { offset: -72 });
        history.pushState(null, "", id);
      }
    };
    document.addEventListener("click", onClick);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("click", onClick);
      lenis.destroy();
    };
  }, []);

  return (
    <div id="top" className="min-h-svh bg-ink text-mist">
      <a
        href="#metrics"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-ink"
      >
        Skip to metrics
      </a>

      <header className="fixed inset-x-0 top-0 z-40 border-b border-white/5 bg-ink/75 backdrop-blur-md lg:right-[320px]">
        <div className="mx-auto flex h-[68px] max-w-[1280px] items-center justify-between px-5 md:px-8">
          <Logo />
          <nav aria-label="Primary" className="flex items-center gap-6">
            <a href="#metrics" className="hidden text-sm text-mist/70 transition hover:text-mist sm:block">
              Metrics
            </a>
            <a href="#live" className="hidden text-sm text-mist/70 transition hover:text-mist lg:block">
              Live feed
            </a>
            <a href="#pricing" className="hidden text-sm text-mist/70 transition hover:text-mist sm:block">
              Pricing
            </a>
            <a
              href="#pricing"
              className="rounded-lg bg-accent px-4 py-2 text-sm font-bold text-ink transition hover:brightness-110"
            >
              Start free
            </a>
          </nav>
        </div>
      </header>

      <main className="lg:pr-[320px]">
        {/* ---------- HERO ---------- */}
        <section
          aria-labelledby="hero-heading"
          className="relative flex min-h-svh items-center justify-center overflow-hidden"
        >
          <HeroGrid />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-[-20%] left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-accent/10 blur-[120px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-[8%] bottom-[6%] h-[260px] w-[420px] rounded-full bg-mint/10 blur-[100px]"
          />

          <div className="relative z-10 px-6 pt-28 pb-20 text-center">
            <motion.p
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-1.5 font-mono text-[12px] tracking-[0.18em] text-mint uppercase"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-mint animate-live-dot motion-reduce:animate-none" />
              Real-time product analytics
            </motion.p>

            <h1
              id="hero-heading"
              className="text-[44px] leading-[0.96] font-bold tracking-[-0.04em] text-mist md:text-[88px]"
            >
              {HEADLINE_LINES.map((line, i) => (
                <span key={line} className="reveal-line">
                  <span
                    style={{ animationDelay: `${i * 80}ms` }}
                    className={i === HEADLINE_LINES.length - 1 ? "text-accent" : undefined}
                  >
                    {line}
                  </span>
                </span>
              ))}
            </h1>

            <motion.p
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="mx-auto mt-6 max-w-xl text-[17px] leading-relaxed text-mist/70"
            >
              Stream events from your product and watch answers land in under a second —
              funnels, retention and revenue, live while they happen.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="mt-9 flex flex-wrap items-center justify-center gap-3"
            >
              <a
                href="#pricing"
                className="rounded-xl bg-accent px-7 py-3.5 text-base font-bold text-ink shadow-[0_0_24px_rgba(245,197,66,0.25)] transition hover:brightness-110"
              >
                Start free
              </a>
              <a
                href="#metrics"
                className="rounded-xl border border-white/15 px-7 py-3.5 text-base font-bold text-mist transition hover:border-mint/60 hover:text-mint"
              >
                View demo
              </a>
            </motion.div>

            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.8, delay: 0.85 }}
              className="mt-10 font-mono text-[13px] text-mist/45"
            >
              0.38s median latency · 99.99% uptime · SOC 2 Type II
            </motion.p>

            <a
              href="#metrics"
              aria-label="Scroll to live metrics"
              className="mt-14 inline-block text-mist/40 transition hover:text-accent motion-safe:animate-bounce"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 4v16m0 0l-6-6m6 6l6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          </div>
        </section>

        {/* ---------- METRIC BENTO ---------- */}
        <section id="metrics" aria-labelledby="metrics-heading" className="relative py-20 md:py-28">
          <div className="mx-auto max-w-[1280px] px-5 md:px-8">
            <p className="font-mono text-[12px] tracking-[0.22em] text-mint uppercase">Live metrics</p>
            <h2 id="metrics-heading" className="mt-3 text-4xl font-bold tracking-tight text-mist md:text-5xl">
              Every number, moving.
            </h2>
            <p className="mt-4 max-w-2xl text-[17px] leading-relaxed text-mist/65">
              Sparklines, heatmaps, funnels and counters rendered on canvas at 60fps —
              hover a chart to inspect the exact point, click a heatmap cell for its breakdown.
            </p>

            <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {TILES.map((tile, i) => (
                <MetricTile key={`${tile.variant}-${tile.title}`} {...tile} index={i} />
              ))}
            </div>
          </div>
        </section>

        {/* ---------- LIVE FEED (fixed rail on desktop, below bento on mobile) ---------- */}
        <LiveFeed
          className="h-[480px] border-t lg:fixed lg:inset-y-0 lg:right-0 lg:z-40 lg:h-auto lg:w-[320px] lg:border-t-0 lg:border-l"
        />

        {/* ---------- PRICING ---------- */}
        <section id="pricing" aria-labelledby="pricing-heading" className="relative py-20 md:py-28">
          <div className="mx-auto max-w-6xl px-5 md:px-8">
            <p className="text-center font-mono text-[12px] tracking-[0.22em] text-mint uppercase">
              Pricing
            </p>
            <h2
              id="pricing-heading"
              className="mt-3 text-center text-4xl font-bold tracking-tight text-mist md:text-5xl"
            >
              Priced for teams that ship daily.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-center text-[17px] leading-relaxed text-mist/65">
              Start free, scale when the events do. Every plan streams in sub-second —
              hover a card to feel the usage curve speed up.
            </p>

            <div className="mt-12 grid gap-5 md:grid-cols-3">
              {TIERS.map((tier, i) => (
                <PricingCard key={tier.name} tier={tier} seed={5 + i * 4} />
              ))}
            </div>

            <p className="mt-8 text-center font-mono text-[12px] text-mist/40">
              Prices in USD · Cancel anytime · No credit card to start
            </p>
          </div>
        </section>
      </main>

      {/* ---------- FOOTER ---------- */}
      <footer className="relative overflow-hidden border-t border-white/8 bg-ink lg:pr-[320px]">
        <FooterDust />
        <div className="relative z-10 mx-auto max-w-[1280px] px-5 py-14 md:px-8">
          <div className="flex flex-col justify-between gap-10 md:flex-row">
            <div>
              <Logo />
              <p className="mt-4 max-w-xs text-sm leading-relaxed text-mist/55">
                Analytics that stream. Insights that land before the moment passes.
              </p>
              <p className="mt-5 text-[13px] text-mist/50">
                <a
                  href="https://animatedwebs.com/templates/pulse-analytics-dashboard?ref=credit"
                  className="text-mist/55 underline decoration-white/20 underline-offset-4 transition hover:text-accent hover:decoration-accent"
                >
                  Motion by AnimatedWebs
                </a>
              </p>
            </div>

            <nav aria-label="Footer" className="grid grid-cols-2 gap-10 sm:grid-cols-3">
              <div>
                <h3 className="font-mono text-[12px] tracking-[0.18em] text-mist/45 uppercase">Product</h3>
                <ul className="mt-3 space-y-2 text-sm">
                  <li><a className="text-mist/70 transition hover:text-accent" href="#metrics">Live metrics</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#pricing">Pricing</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Overview</a></li>
                </ul>
              </div>
              <div>
                <h3 className="font-mono text-[12px] tracking-[0.18em] text-mist/45 uppercase">Company</h3>
                <ul className="mt-3 space-y-2 text-sm">
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">About</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Careers</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Contact</a></li>
                </ul>
              </div>
              <div>
                <h3 className="font-mono text-[12px] tracking-[0.18em] text-mist/45 uppercase">Legal</h3>
                <ul className="mt-3 space-y-2 text-sm">
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Privacy</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Terms</a></li>
                  <li><a className="text-mist/70 transition hover:text-accent" href="#top">Security</a></li>
                </ul>
              </div>
            </nav>
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-white/6 pt-6 font-mono text-[12px] text-mist/40">
            <p>© 2026 PulseAnalytics, Inc.</p>
            <p className="flex items-center gap-2">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-mint" />
              All systems normal · 0.38s median
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
