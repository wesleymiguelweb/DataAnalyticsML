"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type FeedEventType = "purchase" | "signup" | "upgrade" | "invite" | "activation";

export type FeedEvent = {
  id: number;
  type: FeedEventType;
  text: string;
  meta: string;
  at: number;
};

const TYPE_STYLE: Record<FeedEventType, { label: string; color: string }> = {
  purchase: { label: "purchase", color: "#06d6a0" },
  signup: { label: "signup", color: "#f5c542" },
  upgrade: { label: "upgrade", color: "#f5c542" },
  invite: { label: "invite", color: "#06d6a0" },
  activation: { label: "activation", color: "#06d6a0" },
};

const POOL: Array<Omit<FeedEvent, "id" | "at">> = [
  { type: "purchase", text: "Order #84,210 completed", meta: "$1,240 · Pro workspace" },
  { type: "signup", text: "New workspace created", meta: "Lisbon · referral" },
  { type: "activation", text: "First event streamed", meta: "0.4s to first insight" },
  { type: "upgrade", text: "Team plan activated", meta: "12 seats · annual" },
  { type: "purchase", text: "Subscription renewed", meta: "$490 · Scale plan" },
  { type: "invite", text: "Teammate invited", meta: "2 pending seats" },
  { type: "signup", text: "New workspace created", meta: "Austin · organic" },
  { type: "activation", text: "Dashboard shared", meta: "3 viewers live" },
  { type: "purchase", text: "Order #84,205 completed", meta: "$86 · Starter" },
  { type: "upgrade", text: "Usage limit raised", meta: "10M events/mo" },
  { type: "invite", text: "Teammate invited", meta: "admin role" },
  { type: "signup", text: "New workspace created", meta: "Berlin · docs" },
];

let nextId = 1000;

function makeEvent(at: number, offset = 0): FeedEvent {
  const tpl = POOL[(nextId + offset) % POOL.length];
  return { ...tpl, id: nextId++, at };
}

function ago(at: number, now: number) {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 2) return "now";
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m`;
}

/**
 * Live event rail: last 20 events, newest first.
 * Desktop: fixed right panel (positioned by the parent). Auto-add pauses on
 * hover/focus and under prefers-reduced-motion.
 */
export default function LiveFeed({ className = "" }: { className?: string }) {
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [events, setEvents] = useState<FeedEvent[]>(() =>
    Array.from({ length: 12 }, (_, i) => makeEvent(Date.now() - (12 - i) * 4200)).reverse()
  );
  const reducedRef = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedRef.current = mq.matches;
    const on = () => (reducedRef.current = mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => {
      if (reducedRef.current || document.hidden) return;
      setNow(Date.now());
      setEvents((prev) => [makeEvent(Date.now()), ...prev].slice(0, 20));
    }, 1800);
    const tick = window.setInterval(() => setNow(Date.now()), 5000);
    return () => {
      window.clearInterval(id);
      window.clearInterval(tick);
    };
  }, [paused]);

  const rows = useMemo(() => events, [events]);

  return (
    <aside
      aria-label="Live event feed"
      className={`flex flex-col border-white/8 bg-ink2/90 ${className}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="flex items-center justify-between border-b border-white/8 px-4 py-3">
        <h2 className="flex items-center gap-2 font-mono text-[12px] font-medium tracking-[0.2em] text-mist uppercase">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full bg-mint animate-live-dot motion-reduce:animate-none"
          />
          Live feed
        </h2>
        <span className="font-mono text-[11px] text-mist/50" aria-live="off">
          {paused ? "paused" : `${rows.length} events`}
        </span>
      </div>

      <ul className="feed-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {rows.map((ev) => {
          const style = TYPE_STYLE[ev.type];
          return (
            <li
              key={ev.id}
              className="animate-feed-in rounded-lg px-2.5 py-2 transition-colors hover:bg-white/5"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="font-mono text-[11px] font-medium tracking-[0.14em] uppercase"
                  style={{ color: style.color }}
                >
                  {style.label}
                </span>
                <span className="font-mono text-[11px] text-mist/40 tabular-nums">
                  {ago(ev.at, now)}
                </span>
              </div>
              <p className="mt-0.5 text-[13px] leading-snug font-medium text-mist">{ev.text}</p>
              <p className="text-[12px] text-mist/45">{ev.meta}</p>
            </li>
          );
        })}
      </ul>

      <p className="border-t border-white/8 px-4 py-3 font-mono text-[11px] text-mist/40">
        Hover to pause · median latency 0.38s
      </p>
    </aside>
  );
}
