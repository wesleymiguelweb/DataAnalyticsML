import { fmt } from "../format";
import type { CentralDados, CentralEtapa, CentralResumo, Section } from "../types";
import ActionQueue from "./ActionQueue";
import Icon from "./Icon";
import { BlockView } from "./Sections";

/** O estado de cada etapa vem escrito, com símbolo de forma própria: nunca só por cor. */
const TOM: Record<CentralEtapa["tom"], { simbolo: string; texto: string; cor: string; borda: string }> = {
  ok: { simbolo: "●", texto: "Em ordem", cor: "text-good", borda: "border-t-good" },
  atencao: { simbolo: "▲", texto: "Pede atenção", cor: "text-brand", borda: "border-t-brand" },
  falta: { simbolo: "■", texto: "Falta informação", cor: "text-warn", borda: "border-t-warn" },
};

const irPara = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** Nas etapas 1–3 o selo pede atenção; só a etapa Ação pede decisão, que é onde ela se toma. */
function Tom({ t, acao = false }: { t: CentralEtapa["tom"]; acao?: boolean }) {
  const m = TOM[t];
  return <span className={`inline-flex items-center gap-1 text-xs font-semibold ${m.cor}`}><span aria-hidden="true">{m.simbolo}</span>{t === "atencao" && acao ? "Pede decisão" : m.texto}</span>;
}

/** Roteiro: as quatro etapas lado a lado, cada uma com a leitura em uma linha. */
function Roteiro({ d }: { d: CentralDados }) {
  return (
    <nav aria-label="Etapas da decisão" data-testid="roteiro">
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {d.etapas.map((e) => (
          <li key={e.id}>
            <a href={`#sec-etapa_${e.id}`} onClick={(ev) => { ev.preventDefault(); irPara(`sec-etapa_${e.id}`); }}
              className={`flex h-full flex-col rounded-lg border border-t-4 border-line ${TOM[e.tom].borda} bg-panel p-3.5 transition-colors hover:border-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`}>
              <span className="flex items-center gap-2">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-onfill">{e.n}</span>
                <span className="font-display text-base font-bold leading-tight">{e.rotulo}</span>
                <span className="ml-auto text-xs text-ink-mute">{e.pergunta}</span>
              </span>
              <span className="mt-2 text-sm leading-snug text-ink">{e.manchete}</span>
              <span className="mt-auto pt-2"><Tom t={e.tom} acao={e.id === "acao"} /></span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function Etapa({ e, s, d, ultima, onChange }: { e: CentralEtapa; s: Section | undefined; d: CentralDados; ultima: boolean; onChange: () => void }) {
  const prox = d.etapas[e.n];
  return (
    <section id={`sec-etapa_${e.id}`} aria-labelledby={`et-${e.id}`} className="scroll-mt-16 rounded-xl border border-line bg-surface/40 p-4 md:p-5">
      <header className="flex flex-wrap items-start gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-onfill" aria-hidden="true">{e.n}</span>
        <div className="min-w-0 flex-1">
          <h2 id={`et-${e.id}`} className="font-display text-xl font-bold tracking-tight">{e.rotulo}<span className="ml-2 text-base font-medium text-ink-soft">{e.pergunta}</span></h2>
          <p className="mt-0.5 text-sm text-ink-soft">{e.manchete}</p>
        </div>
        <Tom t={e.tom} acao={e.id === "acao"} />
      </header>
      <div className="mt-4 space-y-3">
        {s?.blocks.map((b, i) => <BlockView key={i} b={b} />)}
        {e.id === "acao" && <ActionQueue acoes={d.acoes} onChange={onChange} />}
      </div>
      <footer className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
        {e.detalhes.length > 0 && (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-ink-mute">Aprofundar</span>
            {e.detalhes.map((x) => (
              <a key={x.rotulo} href={`#${x.tab}${x.ancora ? `/${x.ancora}` : ""}`} className="rounded-full border border-line bg-panel px-3 py-1 text-xs text-ink-soft hover:border-brand hover:text-brand">{x.rotulo} →</a>
            ))}
          </span>
        )}
        {!ultima && prox && (
          <button type="button" onClick={() => irPara(`sec-etapa_${prox.id}`)} className="ml-auto rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-onfill hover:opacity-90">
            Próxima: {prox.rotulo} ↓
          </button>
        )}
      </footer>
    </section>
  );
}

export default function CentralView({ sections, d, onChange, go }: { sections: Section[]; d: CentralDados; onChange: () => void; go: (t: string) => void }) {
  return (
    <div className="space-y-5" data-testid="central">
      <p className="text-sm text-ink-soft">Decisão desta central: <b className="text-ink">{d.decisao}</b>. Siga as quatro etapas em ordem; cada uma mostra o número, de onde ele vem e o caminho para o detalhe.</p>
      {d.pre.map((p) => (
        <div key={p.txt} className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm" data-testid="pre">
          <span><span aria-hidden="true">■ </span><b>Antes de decidir:</b> {p.txt}</span>
          <button type="button" onClick={() => go(p.tab)} className="font-semibold underline">{p.rotulo}</button>
        </div>
      ))}
      <Roteiro d={d} />
      {d.etapas.map((e, i) => <Etapa key={e.id} e={e} s={sections.find((s) => s.id === `etapa_${e.id}`)} d={d} ultima={i === d.etapas.length - 1} onChange={onChange} />)}
    </div>
  );
}

/** Ponto de entrada na Início: uma decisão por cartão, com quantas estão abertas e a de maior valor. */
export function DecidirPorArea({ itens, rotulos }: { itens: CentralResumo[]; rotulos?: Record<string, string> }) {
  if (!itens.length) return null;
  return (
    <section aria-labelledby="decidir-area" data-testid="decidir-area">
      <h2 id="decidir-area" className="font-display text-xl font-bold tracking-tight">Decidir por área</h2>
      <p className="mb-3 text-sm text-ink-soft">Cada área reúne, em quatro etapas, o que aconteceu, por quê, o que esperar e o que decidir.</p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {itens.map((c) => (
          <li key={c.id}>
            <a href={`#${c.id}`} className="flex h-full flex-col gap-1 rounded-lg border border-line bg-panel p-3.5 hover:border-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
              <span className="flex items-center gap-2 font-display text-base font-bold"><Icon name={c.id} />{rotulos?.[c.id] ?? c.rotulo}</span>
              <span className="text-xs text-ink-soft">{c.sub}</span>
              <span className="mt-auto pt-2 text-sm">
                {c.abertas > 0 ? (
                  <><span className="font-semibold text-brand"><span aria-hidden="true">▲ </span>{c.abertas} {c.abertas === 1 ? "decisão aberta" : "decisões abertas"}</span>
                    {c.maior_valor ? <span className="block text-xs text-ink-mute">maior: {fmt(c.maior_valor, "brl")}{c.vtipo ? `, ${c.vtipo}` : ""}</span> : null}</>
                ) : <span className="text-ink-soft"><span aria-hidden="true">● </span>Nada em aberto</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
