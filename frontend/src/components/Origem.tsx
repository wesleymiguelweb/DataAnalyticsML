import { useEffect, useId, useRef, useState } from "react";
import { fmtDate } from "../format";
import type { Origem as O } from "../types";

/** A natureza do número vem sempre escrita, com um símbolo de forma própria: nunca só por cor. */
const NAT: Record<O["natureza"], { rotulo: string; simbolo: string; cor: string }> = {
  medido: { rotulo: "medido", simbolo: "●", cor: "text-ink-soft" },
  calculado: { rotulo: "calculado", simbolo: "◆", cor: "text-ink-soft" },
  estimado: { rotulo: "estimado", simbolo: "▲", cor: "text-brand" },
  premissa: { rotulo: "premissa sua", simbolo: "■", cor: "text-warn" },
};

function diasTxt(d: number | null): string {
  if (d === null) return "";
  if (d <= 0) return "termina hoje";
  return d === 1 ? "termina há 1 dia" : `termina há ${d} dias`;
}

/** Linha curta (natureza · fonte · período) que abre o detalhe: arquivo, período real, fórmula e aviso de dado de exemplo. */
export default function OrigemChip({ o, className = "" }: { o?: O | null; className?: string }) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [aberto]);
  if (!o) return null;
  const n = NAT[o.natureza];
  const exemplo = o.fontes.some((f) => f.exemplo);
  const falta = o.fontes.some((f) => f.falta);
  return (
    <span ref={ref} className={`relative inline-block max-w-full align-top ${className}`}>
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-controls={id} data-testid="origem"
        className="flex max-w-full flex-wrap items-baseline gap-x-1.5 rounded text-left text-[11px] leading-snug text-ink-mute hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
        <span className="shrink-0 whitespace-nowrap"><span className={n.cor} aria-hidden="true">{n.simbolo} </span><span className={`font-semibold ${n.cor}`}>{n.rotulo}</span></span>
        {(exemplo || falta) && <span className="shrink-0 whitespace-nowrap font-semibold text-warn">{falta ? "sem relatório" : "dado de exemplo"}</span>}
        <span className="shrink-0 underline decoration-dotted" aria-hidden="true">ⓘ</span>
        <span className="min-w-0 break-words">· {o.curto}{o.periodo ? ` · ${o.periodo}` : ""}</span>
        <span className="sr-only">de onde vem este número</span>
      </button>
      {aberto && (
        <span id={id} role="dialog" aria-label="Origem do número"
          className="absolute left-0 top-full z-30 mt-1 block w-[min(24rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-3 text-left text-xs leading-relaxed text-ink shadow-xl">
          <span className="block font-semibold"><span className={n.cor} aria-hidden="true">{n.simbolo} </span>{n.rotulo[0].toUpperCase() + n.rotulo.slice(1)}</span>
          <span className="block text-ink-soft">{o.natureza_texto}</span>
          {o.formula && <span className="mt-2 block"><span className="font-semibold">Como foi feito: </span><span className="text-ink-soft">{o.formula}</span></span>}
          <span className="mt-2 block font-semibold">Relatórios</span>
          <span className="block space-y-1.5">
            {o.fontes.map((f) => (
              <span key={f.tipo} className="block">
                <span className="font-medium">{f.rotulo}</span>
                {f.falta ? <span className="block text-warn">Não enviado: este número não pôde ser calculado com dado real.</span> : (
                  <>
                    {f.arquivo && <span className="block break-all text-ink-soft">{f.arquivo}</span>}
                    {f.de && f.ate && <span className="block text-ink-soft">Relatório cobre {fmtDate(f.de)} a {fmtDate(f.ate)}{f.dias !== null ? ` · ${diasTxt(f.dias)}` : ""}</span>}
                    {f.exemplo && <span className="block text-warn">Arquivo de exemplo que veio com o app: envie o seu em Dados.</span>}
                  </>
                )}
              </span>
            ))}
          </span>
          {o.periodo && <span className="mt-2 block text-ink-soft">Período usado neste número: {o.periodo}</span>}
          {o.nota && <span className="mt-2 block text-ink-soft">{o.nota}</span>}
        </span>
      )}
    </span>
  );
}

/** Versão sem interação para onde já há um botão (tiles do painel de instrumentos). */
export function OrigemLinha({ o }: { o?: O | null }) {
  if (!o) return null;
  const n = NAT[o.natureza];
  const exemplo = o.fontes.some((f) => f.exemplo);
  return (
    <span className="mt-0.5 block truncate text-[10px] leading-snug text-deck-soft/80" title={`${n.rotulo}: ${o.natureza_texto}${o.formula ? ` Como foi feito: ${o.formula}.` : ""}`}>
      <span aria-hidden="true">{n.simbolo} </span>{n.rotulo}{o.periodo ? ` · ${o.periodo}` : ""}{exemplo ? " · exemplo" : ""}
    </span>
  );
}

export function Legenda() {
  return (
    <p className="text-[11px] text-ink-mute">
      Cada número diz de onde vem: <span aria-hidden="true">●</span> medido (lido do relatório) · <span aria-hidden="true">◆</span> calculado (conta sobre o medido) · <span className="text-brand"><span aria-hidden="true">▲</span> estimado</span> (modelo, sempre com intervalo) · <span className="text-warn"><span aria-hidden="true">■</span> premissa sua</span> (você informou).
    </p>
  );
}
