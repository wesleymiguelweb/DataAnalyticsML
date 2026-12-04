import { useCallback, useEffect, useRef, useState } from "react";
import { getAvisos } from "../api";
import type { Aviso } from "../types";
import { ExplainParts } from "./ExplainBox";

/** Avisos que pedem ação (ofertas do Mercado Ads, verba da marca, relatório velho).
 *  Ao abrir o app, os de "agir hoje" e "atenção" que você ainda não viu hoje aparecem em popup. O sino no topo mostra todos.
 *  "Lembrar amanhã" esconde até amanhã; "Não mostrar de novo" esconde aquele aviso (um aviso novo sobre o mesmo assunto tem outro id). */
const NIVEL: Record<Aviso["nivel"], { rotulo: string; pill: string; tag: string; ordem: number }> = {
  critico: { rotulo: "Agir hoje", pill: "bg-bad text-onfill", tag: "text-bad", ordem: 0 },
  atencao: { rotulo: "Atenção", pill: "bg-warn text-onfill", tag: "text-warn", ordem: 1 },
  info: { rotulo: "Para saber", pill: "bg-brand-soft text-brand", tag: "text-brand", ordem: 2 },
};
const K_VISTOS = "avisos-vistos", K_MUDOS = "avisos-silenciados";

function ler(k: string): Record<string, string> {
  try { return JSON.parse(window.localStorage.getItem(k) ?? "{}") as Record<string, string>; } catch { return {}; }
}
function gravar(k: string, v: Record<string, string>) {
  try { window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento: o aviso volta na próxima vez */ }
}
const hojeIso = () => new Date().toLocaleDateString("sv-SE");

export default function Avisos({ versao, go }: { versao: number; go: (tab: string) => void }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [aberto, setAberto] = useState(false);
  const [mudos, setMudos] = useState<Record<string, string>>(() => ler(K_MUDOS));
  const jaAbriu = useRef(false);
  const primeiro = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let vivo = true;
    getAvisos().then((a) => {
      if (!vivo) return;
      setAvisos(a);
      if (jaAbriu.current) return;
      const vistos = ler(K_VISTOS), m = ler(K_MUDOS), h = hojeIso();
      if (a.some((x) => x.nivel !== "info" && !m[x.id] && vistos[x.id] !== h)) { setAberto(true); jaAbriu.current = true; }
    }).catch(() => { /* sem avisos: o app segue normal */ });
    return () => { vivo = false; };
  }, [versao]);

  const fechar = useCallback(() => {
    const v = ler(K_VISTOS), h = hojeIso();
    for (const a of avisos) v[a.id] = h;
    gravar(K_VISTOS, v);
    setAberto(false);
  }, [avisos]);

  useEffect(() => {
    if (!aberto) return;
    primeiro.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aberto, fechar]);

  const silenciar = (id: string) => { const m = { ...mudos, [id]: hojeIso() }; gravar(K_MUDOS, m); setMudos(m); };
  const amanha = (id: string) => { const v = ler(K_VISTOS); v[id] = hojeIso(); gravar(K_VISTOS, v); setAvisos((a) => [...a]); };
  const visiveis = avisos.filter((a) => !mudos[a.id]).sort((a, b) => NIVEL[a.nivel].ordem - NIVEL[b.nivel].ordem);
  const pior = visiveis[0]?.nivel;

  return (
    <>
      <button type="button" onClick={() => setAberto(true)} data-testid="avisos-sino" aria-label={`Avisos: ${visiveis.length}`}
        className="relative rounded-md border border-deck-line bg-deck-tile px-3 py-[9px] text-xs font-semibold text-deck-ink hover:border-deck-soft/50">
        <svg viewBox="0 0 24 24" className="-mt-0.5 mr-1 inline h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden="true">
          <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9" /><path d="M10 20a2 2 0 0 0 4 0" />
        </svg>
        Avisos
        {visiveis.length > 0 && (
          <span className={`ml-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] ${pior ? NIVEL[pior].pill : ""}`}>{visiveis.length}</span>
        )}
      </button>
      {aberto && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) fechar(); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="avisos-titulo" data-testid="avisos-popup"
            className="flex max-h-[85vh] w-[min(44rem,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel text-ink shadow-2xl">
            <div className="border-b border-line px-5 py-4">
              <h2 id="avisos-titulo" className="font-display text-xl font-bold tracking-tight">Avisos de hoje</h2>
              <p className="text-sm text-ink-soft">
                {visiveis.length ? "O que pede ação, do mais urgente para o menos. Cada aviso diz o que aconteceu, por que importa e o que fazer."
                  : "Nada pede ação agora."}
              </p>
            </div>
            <ul className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              {visiveis.map((a, i) => {
                const n = NIVEL[a.nivel];
                return (
                  <li key={a.id} className="rounded-lg border border-line bg-surface/50 p-4">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${n.pill}`}>{n.rotulo}</span>
                      <span className="font-semibold">{a.titulo}</span>
                    </div>
                    <ExplainParts aconteceu={a.aconteceu} importa={a.importa} fazer={a.fazer} tag={n.tag} />
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <button ref={i === 0 ? primeiro : undefined} type="button" onClick={() => { fechar(); go(a.link); }}
                        className="rounded-md bg-brand px-3 py-1.5 font-semibold text-onfill hover:opacity-90">Abrir</button>
                      <button type="button" onClick={() => amanha(a.id)} className="rounded-md border border-line px-3 py-1.5 hover:border-brand">Lembrar amanhã</button>
                      <button type="button" onClick={() => silenciar(a.id)} className="rounded-md px-3 py-1.5 text-ink-soft underline hover:text-ink">Não mostrar de novo</button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="flex justify-end border-t border-line px-5 py-3">
              <button type="button" onClick={fechar} className="rounded-md border border-line px-4 py-2 text-sm font-semibold hover:border-brand">Fechar</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
