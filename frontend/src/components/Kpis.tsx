import { fmt, isNum } from "../format";
import type { Kpi, KpisBlock } from "../types";
import OrigemChip from "./Origem";
import Spark from "./Spark";

export const TONE_LABEL: Record<string, string> = { ok: "dentro do esperado", alto: "pede ação", warn: "atenção" };
const TONE_TEXT: Record<string, string> = { ok: "text-good", alto: "text-bad", warn: "text-warn" };
const TONE_DOT: Record<string, string> = { ok: "bg-good", alto: "bg-bad", warn: "bg-warn" };

export function Light({ tone, deck = false }: { tone?: string | null; deck?: boolean }) {
  if (!tone) return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${deck ? "bg-deck-soft/50" : "bg-ink-mute/40"}`} aria-hidden="true" />;
  const c = deck ? { ok: "bg-deck-good", alto: "bg-deck-bad", warn: "bg-deck-warn" }[tone] : TONE_DOT[tone];
  // forma além da cor: círculo ok, losango atenção, quadrado ação
  const shape = tone === "ok" ? "rounded-full" : tone === "warn" ? "rotate-45 rounded-[1px]" : "rounded-[1px]";
  return <span className={`inline-block h-2 w-2 shrink-0 ${shape} ${c ?? ""}`} role="img" aria-label={TONE_LABEL[tone] ?? tone} title={TONE_LABEL[tone] ?? tone} />;
}

export function valor(k: Kpi): string {
  return typeof k.value === "string" ? k.value : fmt(k.value, k.fmt);
}

/** Faixa de 80% de um número estimado: o ponto fica onde o modelo o coloca dentro da faixa. Os extremos vêm escritos. */
export function Intervalo({ k }: { k: Kpi }) {
  if (!k.intervalo || typeof k.value !== "number") return null;
  const [lo, hi] = k.intervalo;
  const span = hi - lo;
  const pos = span > 0 ? Math.min(1, Math.max(0, (k.value - lo) / span)) : 0.5;
  return (
    <div className="mt-1.5" role="img" aria-label={`intervalo de 80%: de ${fmt(lo, k.fmt)} a ${fmt(hi, k.fmt)}`}>
      <div className="relative h-1.5 rounded-full bg-brand-soft">
        <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-panel bg-brand" style={{ left: `${pos * 100}%` }} />
      </div>
      <div className="tabnum mt-0.5 flex justify-between text-[11px] text-ink-mute"><span>{fmt(lo, k.fmt)}</span><span>faixa de 80%</span><span>{fmt(hi, k.fmt)}</span></div>
    </div>
  );
}

export default function Kpis({ b }: { b: KpisBlock }) {
  // Com origem e intervalo cada card precisa de largura para ser lido: sete ou oito cards viram duas linhas iguais de quatro, não 6 + 2.
  const larg = b.items.some((k) => k.origem) && b.items.length >= 7 && b.items.length <= 8 ? "16rem" : "10rem";
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${larg}, 1fr))` }}>
      {b.items.map((k, i) => (
        <div key={i} className="flex flex-col rounded-lg border border-line bg-panel px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-medium text-ink-soft"><Light tone={k.tone} />{k.label}</div>
          <div className={`mt-1 font-display text-2xl font-bold tracking-tight ${k.tone === "alto" ? TONE_TEXT.alto : ""}`}>{valor(k)}</div>
          {isNum(k.delta) && <div className={`tabnum text-xs font-semibold ${k.delta >= 0 ? "text-good" : "text-bad"}`}>{fmt(k.delta, "pcts")}</div>}
          {k.note && <div className="mt-0.5 text-xs text-ink-mute">{k.note}</div>}
          <Intervalo k={k} />
          {k.spark && k.spark.length > 2 && <div className="mt-auto pt-2"><Spark values={k.spark} stroke="rgb(var(--c-ink-mute))" dot="rgb(var(--c-accent))" /></div>}
          {k.origem && <div className={k.spark && k.spark.length > 2 ? "pt-1.5" : "mt-auto pt-2"}><OrigemChip o={k.origem} /></div>}
        </div>
      ))}
    </div>
  );
}
