# PulseAnalytics

Single-page marketing site for a sub-second analytics platform. Dark, data-dense,
canvas-driven: animated hero grid, a 10-tile metric bento (sparklines, heatmaps,
funnels, counters), a fixed live-event rail, pricing with projected-usage
sparklines, and a dust-particle footer.

## Run

```bash
npm install --legacy-peer-deps
npm run dev        # http://localhost:3000
npm run build      # production build
npm run storybook  # tile variants on :6006
```

## Structure

| File | What |
|---|---|
| `app/PulseSite.tsx` | Page composition: header, hero, bento, live rail, pricing, footer; Lenis smooth scroll |
| `app/layout.tsx` | Fonts (Syne, Geist Mono via Google Fonts), metadata, globals |
| `app/globals.css` | Motion system: line reveal, tile entrance, reduced-motion freeze |
| `components/MetricTile.tsx` | `sparkline` / `heatmap` / `funnel` / `counter` tiles; IO-once entrances, canvas sparklines (200 pts, 1s draw-in, hover/keyboard tooltip), clickable 16×16 heatmap with modal breakdown |
| `components/LiveFeed.tsx` | Last-20 event rail; adds an event every 1.8s, pauses on hover/focus |
| `components/PricingCard.tsx` | Tier card + projected-usage canvas; 1.5× speed and accent glow on hover |
| `components/HeroGrid.tsx` | 40px grid drifting up 18px/s, fading to transparent at 100vh; pauses off-screen/hidden |
| `components/FooterDust.tsx` | 100 drifting particles in the footer |
| `tailwind.config.ts` | Palette (`ink` #0b0f1a, `mist` #f1f5fb, `accent` #f5c542, `mint` #06d6a0), Syne/Geist Mono, keyframes |
| `stories/` + `.storybook/` | Storybook for every tile variant, the feed and the pricing card |

## Performance & accessibility notes

- All animation is `transform`/`opacity` or canvas `requestAnimationFrame`;
  every loop pauses when off-screen (`IntersectionObserver`) or the tab is
  hidden, and devicePixelRatio is capped at 1.75.
- `prefers-reduced-motion`: loops stop, tiles/counters/sparklines render their
  final state, smooth scrolling is disabled.
- Below 768px the hero grid and footer dust are disabled, the bento collapses
  to one column, the live rail stacks below it, and pricing stacks.
- Semantic landmarks (`header`/`main`/`section`/`footer`), a single `h1`,
  labelled charts with keyboard-inspectable sparklines, visible accent focus rings.

GSAP is intentionally not bundled: IntersectionObserver + rAF + CSS easings meet
every motion requirement in the spec with a smaller LCP budget.
