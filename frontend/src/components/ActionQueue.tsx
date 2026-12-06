import { useMemo, useState } from "react";
import { setAcao } from "../api";
import { fmt, fmtDate } from "../format";
import type { Acao, AcaoStatus, Horizonte } from "../types";

const AREA: Record<string, string> = { Produto: "border-l-brand", Ads: "border-l-accent", Promoções: "border-l-good", Premissas: "border-l-warn", Dados: "border-l-warn", Anúncios: "border-l-brand" };
const URG = new Set(["Repor estoque", "Pausar ou reestruturar", "Subir ROAS objetivo", "config", "Dados"]);
const HZ_ROTULO: Record<Horizonte, string> = { dia: "do dia", semana: "da semana", mes: "do mês" };
const FILTROS: [AcaoStatus, string][] = [["a fazer", "A fazer"], ["em andamento", "Em andamento"], ["feito", "Feitas"], ["ignorado", "Ignoradas"]];
const dm = (s?: string | null) => (s ? fmtDate(s).slice(0, 5) : "");

/** Fila de ações com situação (a fazer › em andamento › feito ou ignorado), prazo e nota. `plano` mostra filtros por área e tipo. */
export default function ActionQueue({ acoes, onChange, hz, plano = false }: { acoes: Acao[]; onChange: () => void; hz?: Horizonte; plano?: boolean }) {
  const [filtro, setFiltro] = useState<AcaoStatus>("a fazer");
  const [escopo, setEscopo] = useState<"hz" | "todas">("hz");
  const [area, setArea] = useState("");
  const [busca, setBusca] = useState("");
  const [soAtras, setSoAtras] = useState(false);
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const [notas, setNotas] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const nHz = hz ? acoes.filter((a) => a.status === "a fazer" && a.hz === hz).length : 0;
  const nTodas = acoes.filter((a) => a.status === "a fazer").length;
  const areas = useMemo(() => [...new Set(acoes.map((a) => a.area))].sort(), [acoes]);
  const q = busca.trim().toLowerCase();
  const noEscopo = (a: Acao) => (!hz || escopo === "todas" || a.hz === hz) && (!area || a.area === area) && (!soAtras || !!a.atrasada)
    && (!q || a.titulo.toLowerCase().includes(q) || a.porque.toLowerCase().includes(q));
  const lista = acoes.filter((a) => a.status === filtro && noEscopo(a));
  const n = (s: AcaoStatus) => acoes.filter((a) => a.status === s && noEscopo(a)).length;
  const nAtras = acoes.filter((a) => a.atrasada).length;
  const mudar = async (a: Acao, s: AcaoStatus) => {
    setBusy(a.id); setErro(null);
    try { await setAcao(a.id, s, notas[a.id]); onChange(); } catch (e) { setErro((e as Error).message); } finally { setBusy(null); }
  };
  const btn = "rounded-md border border-line px-2.5 py-1 text-xs hover:bg-surface disabled:opacity-50";

  return (
    <div className="rounded-lg border border-line bg-panel" data-testid="fila">
      <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2">
        {hz && (
          <div className="mr-2 flex gap-1 border-r border-line pr-3" role="group" aria-label="Escopo das decisões">
            <button onClick={() => setEscopo("hz")} aria-pressed={escopo === "hz"} className={`rounded-md px-3 py-1.5 text-sm ${escopo === "hz" ? "bg-brand-soft font-semibold text-brand-dark" : "text-ink-soft hover:bg-surface"}`}>
              {HZ_ROTULO[hz][0].toUpperCase() + HZ_ROTULO[hz].slice(1)} <span className="tabnum opacity-70">({nHz})</span></button>
            <button onClick={() => setEscopo("todas")} aria-pressed={escopo === "todas"} className={`rounded-md px-3 py-1.5 text-sm ${escopo === "todas" ? "bg-brand-soft font-semibold text-brand-dark" : "text-ink-soft hover:bg-surface"}`}>
              Todas <span className="tabnum opacity-70">({nTodas})</span></button>
          </div>
        )}
        {FILTROS.map(([s, l]) => (
          <button key={s} onClick={() => setFiltro(s)} aria-pressed={filtro === s} className={`rounded-md px-3 py-1.5 text-sm ${filtro === s ? "bg-ink text-onfill" : "text-ink-soft hover:bg-surface"}`}>
            {l} <span className="tabnum opacity-70">({n(s)})</span>
          </button>
        ))}
        {plano && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar ação ou produto" aria-label="Buscar ação"
              className="w-52 rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm" />
            <select value={area} onChange={(e) => setArea(e.target.value)} aria-label="Área" className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm">
              <option value="">Todas as áreas</option>
              {areas.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <label className="flex items-center gap-1.5 text-sm text-ink-soft"><input type="checkbox" checked={soAtras} onChange={(e) => setSoAtras(e.target.checked)} /> Só atrasadas ({nAtras})</label>
          </div>
        )}
      </div>
      {erro && <p className="px-4 pt-2 text-sm text-bad" role="alert">{erro}</p>}
      <ul className="divide-y divide-line">
        {lista.map((a) => (
          <li key={a.id} className={`border-l-4 ${AREA[a.area] ?? "border-l-line"} px-4 py-3`}>
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded bg-surface px-1.5 py-0.5 font-medium text-ink-soft">{a.area}</span>
                  {a.hz && <span className="rounded bg-surface px-1.5 py-0.5 text-ink-soft">{a.hz === "mes" ? "mês" : a.hz}</span>}
                  {(URG.has(a.tipo) || a.prio === 1) && <span className="rounded bg-bad-soft px-1.5 py-0.5 font-medium text-bad">urgente</span>}
                  {a.atrasada && <span className="rounded bg-warn-soft px-1.5 py-0.5 font-medium text-warn">atrasada</span>}
                  {a.criada && <span className="text-ink-mute">apareceu em {dm(a.criada)}{a.prazo && (a.status === "a fazer" || a.status === "em andamento") ? ` · prazo ${dm(a.prazo)}` : ""}</span>}
                  {a.em && a.status !== "a fazer" && <span className="text-ink-mute">· {a.status} em {dm(a.em)}</span>}
                </div>
                <div className="mt-1 text-sm font-semibold">{a.titulo}</div>
                <p className={`mt-0.5 text-sm text-ink-soft ${abertos[a.id] ? "" : "line-clamp-2"}`}>{a.porque}</p>
                {a.porque.length > 160 && (
                  <div><button className="text-xs text-brand underline" onClick={() => setAbertos((o) => ({ ...o, [a.id]: !o[a.id] }))}>{abertos[a.id] ? "menos" : "ler tudo"}</button></div>
                )}
                {a.nota && notas[a.id] === undefined && <p className="mt-1 text-xs text-ink"><span className="font-medium">Nota:</span> {a.nota}</p>}
                {(plano || notas[a.id] !== undefined) && (
                  <input value={notas[a.id] ?? a.nota ?? ""} onChange={(e) => setNotas((o) => ({ ...o, [a.id]: e.target.value }))} maxLength={300}
                    placeholder="Nota (opcional): o que mudou, ex.: ROAS 8 → 10" aria-label={`Nota de ${a.titulo}`}
                    className="mt-1.5 block w-full max-w-xl rounded-md border border-line bg-panel px-2 py-1 text-xs" />
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                {a.valor !== null && a.valor > 0 && (
                  <div className="text-right"><div className="tabnum text-base font-semibold">{fmt(a.valor, "brl")}</div><div className="max-w-[14rem] text-[11px] text-ink-mute">{a.vtipo}</div></div>
                )}
                <div className="flex flex-wrap justify-end gap-1.5">
                  <a href={`#${a.link}`} className={btn}>Ver detalhe</a>
                  {a.status === "a fazer" && <button disabled={busy === a.id} onClick={() => void mudar(a, "em andamento")} className={btn}>Começar</button>}
                  {(a.status === "a fazer" || a.status === "em andamento") && (
                    <>
                      <button disabled={busy === a.id} onClick={() => void mudar(a, "feito")} className="rounded-md bg-good px-2.5 py-1 text-xs font-medium text-onfill disabled:opacity-50">Feito</button>
                      <button disabled={busy === a.id} onClick={() => void mudar(a, "ignorado")} className={`${btn} text-ink-soft`}>Ignorar</button>
                    </>
                  )}
                  {a.status !== "a fazer" && <button disabled={busy === a.id} onClick={() => void mudar(a, "a fazer")} className={btn}>Reabrir</button>}
                  {!plano && notas[a.id] === undefined && <button onClick={() => setNotas((o) => ({ ...o, [a.id]: a.nota ?? "" }))} className={`${btn} text-ink-soft`}>Nota</button>}
                </div>
              </div>
            </div>
          </li>
        ))}
        {!lista.length && <li className="px-4 py-6 text-center text-sm text-ink-mute">{filtro === "a fazer" ? (hz && escopo === "hz" && nTodas ? `Nada em aberto ${HZ_ROTULO[hz]}. Há ${nTodas} em outros horizontes.` : "Nada em aberto com este filtro.") : "Nenhuma ação aqui."}</li>}
      </ul>
    </div>
  );
}
