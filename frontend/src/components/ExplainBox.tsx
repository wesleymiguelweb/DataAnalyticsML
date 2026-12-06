import type { ExplainBlock } from "../types";

/** Explicação em três partes, lida de cima para baixo: o que aconteceu (com os números), por que importa, o que fazer. */
const STYLE: Record<string, { box: string; bar: string; tag: string }> = {
  info: { box: "border-line bg-panel", bar: "bg-brand", tag: "text-brand" },
  ok: { box: "border-good/30 bg-good-soft", bar: "bg-good", tag: "text-good" },
  warn: { box: "border-warn/40 bg-warn-soft", bar: "bg-warn", tag: "text-warn" },
  alto: { box: "border-bad/40 bg-bad-soft", bar: "bg-bad", tag: "text-bad" },
};

export function ExplainParts({ aconteceu, importa, fazer, tag }: { aconteceu: string; importa: string; fazer: string[]; tag: string }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm leading-relaxed sm:grid-cols-[9.5rem_1fr]">
      <dt className={`text-xs font-semibold uppercase tracking-wide ${tag} sm:pt-0.5`}>O que aconteceu</dt>
      <dd>{aconteceu}</dd>
      <dt className={`text-xs font-semibold uppercase tracking-wide ${tag} sm:pt-0.5`}>Por que importa</dt>
      <dd className="text-ink-soft">{importa}</dd>
      <dt className={`text-xs font-semibold uppercase tracking-wide ${tag} sm:pt-0.5`}>O que fazer</dt>
      <dd>
        {fazer.length === 1 ? fazer[0] : (
          <ol className="list-decimal space-y-1 pl-5">{fazer.map((f, i) => <li key={i}>{f}</li>)}</ol>
        )}
      </dd>
    </dl>
  );
}

export default function ExplainBox({ b }: { b: ExplainBlock }) {
  const st = STYLE[b.tone] ?? STYLE.info;
  return (
    <div className={`relative overflow-hidden rounded-lg border py-3 pl-5 pr-4 ${st.box}`}>
      <span className={`absolute inset-y-0 left-0 w-1 ${st.bar}`} aria-hidden="true" />
      <div className="mb-2 font-semibold">{b.title}</div>
      <ExplainParts aconteceu={b.aconteceu} importa={b.importa} fazer={b.fazer} tag={st.tag} />
    </div>
  );
}
