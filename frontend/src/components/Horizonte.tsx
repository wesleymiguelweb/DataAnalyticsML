import { useRef } from "react";
import { fmtDate } from "../format";
import type { Horizonte, Section, TabExtra } from "../types";
import Sections from "./Sections";

export const HORIZONTES: { id: Horizonte; rotulo: string; prefixo: string; pergunta: string }[] = [
  { id: "dia", rotulo: "Dia", prefixo: "hz_dia", pergunta: "O dia saiu do normal? Falta estoque ou o gasto de Ads fugiu da faixa?" },
  { id: "semana", rotulo: "Semana", prefixo: "hz_sem", pergunta: "Qual campanha merece mais verba, qual merece menos, e o que mudou desde a semana passada?" },
  { id: "mes", rotulo: "Mês", prefixo: "hz_mes", pergunta: "O mês fechou com margem depois de Ads, e para onde vai o dinheiro do próximo?" },
];

/** O que fazer em cada rotina e onde está a ferramenta: o painel agrupa por decisão, não por relatório. */
const ROTINA: Record<Horizonte, { t: string; d: string; tab: string }[]> = {
  dia: [
    { t: "Conferir vendas, visitas e conversão", d: "contra o mesmo dia da semana anterior e a faixa normal", tab: "descritiva" },
    { t: "Repor o que vende e está acabando", d: "estoque dos anúncios que giram", tab: "oportunidades" },
    { t: "Conferir o gasto do Mercado Ads", d: "o painel dele deve ficar perto da faixa abaixo", tab: "cruzamento" },
  ],
  semana: [
    { t: "Decidir verba por campanha", d: "subir, baixar ou trocar o ROAS objetivo", tab: "semanal" },
    { t: "Mover verba entre campanhas", d: "simule o efeito, com intervalo, antes de mexer", tab: "investimento" },
    { t: "Registrar o que foi feito", d: "para medir o efeito na semana seguinte", tab: "semanal" },
  ],
  mes: [
    { t: "Fechar o resultado após Ads", d: "vendas, custos de venda e investimento", tab: "resultado" },
    { t: "Revisar o retorno esperado por anúncio", d: "quem paga a margem e quem não paga", tab: "investimento" },
    { t: "Preço e promoções do próximo mês", d: "desconto que a margem aguenta", tab: "promocoes" },
  ],
};

function Rotina({ hz }: { hz: Horizonte }) {
  return (
    <ul className="grid gap-2 md:grid-cols-3" aria-label="Rotina deste horizonte">
      {ROTINA[hz].map((r, i) => (
        <li key={r.t}>
          <a href={`#${r.tab}`} className="flex h-full gap-3 rounded-md border border-line bg-panel p-3 hover:border-brand">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface text-xs font-bold text-ink-soft" aria-hidden="true">{i + 1}</span>
            <span className="min-w-0"><span className="block text-sm font-semibold">{r.t}</span><span className="block text-xs text-ink-soft">{r.d}</span></span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export function filtrarHorizonte(sections: Section[], hz: Horizonte): Section[] {
  const p = HORIZONTES.find((h) => h.id === hz)?.prefixo ?? "hz_dia";
  return sections.filter((s) => s.id.startsWith(p));
}

/** Dia, Semana e Mês na mesma tela: cada um mostra só os números e as decisões da sua rotina. */
export default function HorizonPanel({ sections, extra, hz, onHz, semana, onSemana }: {
  sections: Section[]; extra: TabExtra; hz: Horizonte; onHz: (h: Horizonte) => void; semana: string; onSemana: (s: string) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const atual = HORIZONTES.find((h) => h.id === hz) ?? HORIZONTES[0];
  const sel = semana || extra.semana || "";
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const j = (i + d + HORIZONTES.length) % HORIZONTES.length;
    onHz(HORIZONTES[j].id);
    refs.current[j]?.focus();
  };
  return (
    <section aria-label="Painel de controle" data-testid="horizonte" className="space-y-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div role="tablist" aria-label="Horizonte de gestão" className="inline-flex rounded-lg border border-line bg-panel p-1">
          {HORIZONTES.map((h, i) => (
            <button key={h.id} ref={(el) => { refs.current[i] = el; }} role="tab" id={`hz-tab-${h.id}`} aria-selected={h.id === hz} aria-controls="hz-painel" tabIndex={h.id === hz ? 0 : -1}
              onClick={() => onHz(h.id)} onKeyDown={(e) => onKey(e, i)}
              className={`min-h-10 rounded-md px-5 py-1.5 text-sm font-semibold transition-colors ${h.id === hz ? "bg-ink text-onfill" : "text-ink-soft hover:bg-surface hover:text-ink"}`}>{h.rotulo}</button>
          ))}
        </div>
        {hz === "semana" && (extra.semanas?.length ?? 0) > 0 && (
          <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Semana analisada</span>
            <select value={sel} onChange={(e) => onSemana(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm" aria-label="Semana analisada">
              {(extra.semanas ?? []).slice().reverse().map((w) => <option key={w.de} value={w.de}>Semana de {fmtDate(w.de)}</option>)}
            </select>
          </label>
        )}
        <p className="min-w-0 flex-1 basis-72 text-sm text-ink-soft">{atual.pergunta}</p>
      </div>
      <div id="hz-painel" role="tabpanel" aria-labelledby={`hz-tab-${hz}`} className="space-y-6">
        <Rotina hz={hz} />
        <Sections sections={filtrarHorizonte(sections, hz)} />
      </div>
    </section>
  );
}
