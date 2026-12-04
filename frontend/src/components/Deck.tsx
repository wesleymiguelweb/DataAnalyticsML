import { fmt, isNum } from "../format";
import type { Kpi } from "../types";
import { Light, valor } from "./Kpis";
import { OrigemLinha } from "./Origem";
import Spark from "./Spark";

/** Painel de instrumentos: os números que se olha antes de decidir, com luz de status e tendência. Cada um leva à aba que explica.
 *  Completo no Início; nas outras abas vira uma fileira de leituras para deixar a tela para o trabalho. */
export default function Deck({ items, onGo, current, compact = false }: { items: Kpi[] | null; onGo: (tab: string) => void; current: string; compact?: boolean }) {
  const grid = compact ? "flex gap-2 md:grid md:grid-cols-4 xl:grid-cols-8" : "flex gap-2 md:grid md:grid-cols-4 min-[1680px]:grid-cols-8";
  if (!items) {
    return (
      <div className={`${grid} overflow-x-auto no-scrollbar`} aria-busy="true">
        {Array.from({ length: 8 }).map((_, i) => <div key={i} className={`${compact ? "h-[52px]" : "h-[104px]"} min-w-[10rem] animate-pulse rounded-lg bg-deck-tile md:min-w-0`} />)}
      </div>
    );
  }
  return (
    <div className="-mx-4 overflow-x-auto px-4 no-scrollbar md:mx-0 md:overflow-visible md:px-0" data-testid="deck">
      <ul className={`${grid} snap-x`}>
        {items.map((k) => {
          const up = isNum(k.delta) && k.delta >= 0;
          const here = k.link === current;
          const base = `flex h-full w-full flex-col rounded-lg border text-left transition-colors ${here ? "border-deck-soft/60 bg-deck-line/60" : "border-deck-line bg-deck-tile hover:border-deck-soft/50 hover:bg-deck-line/40"}`;
          const aria = `${k.label}: ${valor(k)}${k.note ? `, ${k.note}` : ""}. Abrir detalhes`;
          return (
            <li key={k.label} className={`${compact ? "w-[10rem]" : "w-[11.5rem]"} shrink-0 snap-start md:w-auto`}>
              {compact ? (
                <button type="button" onClick={() => k.link && onGo(k.link)} disabled={!k.link} className={`${base} px-2.5 py-1.5`} aria-label={aria} title={k.note ?? undefined}>
                  <span className="flex items-center gap-1.5 text-xs text-deck-soft"><Light tone={k.tone} deck /><span className="truncate">{k.curto ?? k.label}</span></span>
                  <span className="whitespace-nowrap font-display text-base font-bold leading-snug text-deck-ink">{valor(k)}</span>
                </button>
              ) : (
                <button type="button" onClick={() => k.link && onGo(k.link)} disabled={!k.link} className={`${base} px-3 pb-2 pt-2`} aria-label={aria}>
                  <span className="flex items-center gap-2 text-xs font-medium text-deck-soft"><Light tone={k.tone} deck /><span className="truncate">{k.label}</span></span>
                  <span className="mt-0.5 flex items-baseline gap-2">
                    <span className="whitespace-nowrap font-display text-[1.375rem] font-bold leading-tight tracking-tight text-deck-ink">{valor(k)}</span>
                    {isNum(k.delta) && <span className={`whitespace-nowrap text-xs font-semibold ${up ? "text-deck-good" : "text-deck-bad"}`}>{fmt(k.delta, "pcts")}</span>}
                  </span>
                  {k.note && <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-deck-soft">{k.note}</span>}
                  <OrigemLinha o={k.origem} />
                  {k.spark && k.spark.length > 2 && <span className="mt-auto block w-full pt-1"><Spark values={k.spark} stroke="rgb(var(--c-deck-soft) / .7)" dot="rgb(var(--c-deck-ink))" height={24} /></span>}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Versão de uma linha, fixa no topo quando o painel sai da tela. */
export function DeckSlim({ items, title, onGo }: { items: Kpi[] | null; title: string; onGo: (tab: string) => void }) {
  return (
    <div className="flex h-11 items-center gap-4 overflow-x-auto px-4 no-scrollbar">
      <span className="shrink-0 font-display text-sm font-bold text-deck-ink">{title}</span>
      {(items ?? []).map((k) => (
        <button key={k.label} type="button" onClick={() => k.link && onGo(k.link)} className="flex shrink-0 items-center gap-1.5 text-xs text-deck-soft hover:text-deck-ink">
          <Light tone={k.tone} deck />{k.curto ?? k.label}<span className="whitespace-nowrap font-semibold text-deck-ink">{valor(k)}</span>
        </button>
      ))}
    </div>
  );
}
