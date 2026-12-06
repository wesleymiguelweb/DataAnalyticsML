import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { investSim } from "../api";
import { fmt, fmtDate, isNum } from "../format";
import type { ChartBlock, InvAnuncio, InvCamp, InvDados, InvSimulacao, Origem, Section } from "../types";
import Chart from "./Chart";
import OrigemChip, { Legenda } from "./Origem";
import Sections from "./Sections";

const brl = (v: number | null | undefined) => (isNum(v) ? fmt(v, "brl") : "—");
const xx = (v: number | null | undefined) => (isNum(v) ? fmt(v, "x") : "—");
/** Probabilidade da simulação, nunca como certeza: ela só vale se as premissas do modelo valerem. */
const chance = (p: number | null | undefined, verbo: string) =>
  !isNum(p) ? "" : p >= 0.99 ? `quase todas as simulações indicam ${verbo} (só vale se o modelo estiver certo)` : p <= 0.01 ? `quase nenhuma simulação indica ${verbo}` : `${pc(p, 0)} das simulações indicam ${verbo}`;
const pc = (v: number | null | undefined, d = 0) => (isNum(v) ? (d === 0 ? fmt(v, "pct0") : fmt(v, "pct")) : "—");
const brls = (v: number) => fmt(v, "brls");

// ------------------------------------------------------------------ blocos de apoio
function Bloco({ id, titulo, pergunta, rotina, origem, children }: { id: string; titulo: string; pergunta: string; rotina: string; origem?: Origem | null; children: ReactNode }) {
  return (
    <section id={`inv-${id}`} className="scroll-mt-16 space-y-3">
      <div>
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight">{titulo}</h2>
          <span className="rounded-full border border-line px-2 py-0.5 text-[11px] text-ink-soft">rotina: {rotina}</span>
        </div>
        <p className="text-sm text-ink-soft">{pergunta}</p>
      </div>
      {children}
      {origem && <div className="px-1"><OrigemChip o={origem} /></div>}
    </section>
  );
}

interface Col<T> { id: string; label: string; num?: boolean; render: (r: T) => ReactNode; sort?: (r: T) => number | string | null; title?: string; min?: string }

function DataTable<T>({ cols, rows, pageSize = 15, sort0, desc0 = true, vazio = "Nada para mostrar.", rowKey }: {
  cols: Col<T>[]; rows: T[]; pageSize?: number; sort0?: string; desc0?: boolean; vazio?: string; rowKey: (r: T, i: number) => string;
}) {
  const [sort, setSort] = useState<string | undefined>(sort0);
  const [desc, setDesc] = useState(desc0);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    const c = cols.find((x) => x.id === sort);
    if (!c?.sort) return rows;
    const f = c.sort;
    return [...rows].sort((a, b) => {
      const x = f(a), y = f(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR");
      return desc ? -d : d;
    });
  }, [rows, cols, sort, desc]);
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const p = Math.min(page, pages - 1);
  const view = sorted.slice(p * pageSize, (p + 1) * pageSize);
  const click = (id: string) => { if (sort === id) setDesc(!desc); else { setSort(id); setDesc(true); } setPage(0); };
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-b border-line bg-surface text-left text-xs text-ink-soft">
              {cols.map((c) => (
                <th key={c.id} scope="col" title={c.title} aria-sort={sort === c.id ? (desc ? "descending" : "ascending") : undefined}
                  className={`px-3 py-2 align-bottom font-medium ${c.num ? "text-right" : ""}`}>
                  {c.sort ? <button type="button" onClick={() => click(c.id)} className="font-medium hover:text-ink">{c.label}{sort === c.id ? (desc ? " ▾" : " ▴") : ""}</button> : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((r, i) => (
              <tr key={rowKey(r, i)} className="border-b border-line/60 last:border-0 hover:bg-surface/70">
                {cols.map((c) => <td key={c.id} className={`px-3 py-2 align-top ${c.num ? "tabnum whitespace-nowrap text-right" : ""} ${c.min ?? ""}`}>{c.render(r)}</td>)}
              </tr>
            ))}
            {!view.length && <tr><td className="px-3 py-4 text-ink-mute" colSpan={cols.length}>{vazio}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-2 text-xs text-ink-soft">
          <button className="rounded border border-line px-2 py-0.5 disabled:opacity-40" disabled={p === 0} onClick={() => setPage(p - 1)}>Anterior</button>
          <span className="tabnum">{p + 1} / {pages} ({sorted.length} linhas)</span>
          <button className="rounded border border-line px-2 py-0.5 disabled:opacity-40" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Próxima</button>
        </div>
      )}
    </div>
  );
}

/** Faixa de 80% de um retorno esperado: barra fina, marca do valor central e, se houver, a linha de referência (média da conta). Os números vêm escritos ao lado. */
function RangeBar({ lo, mid, hi, media, max, label }: { lo: number | null; mid: number | null; hi: number | null; media?: number | null; max: number; label: string }) {
  if (!isNum(lo) || !isNum(mid) || !isNum(hi) || !(max > 0)) return <span className="text-ink-mute">—</span>;
  const p = (v: number) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  return (
    <span role="img" aria-label={isNum(media) ? `${label}; traço cinza: média da conta ${xx(media)}` : label} className="relative block h-3 w-20 shrink-0">
      <span className="absolute top-1/2 h-px w-full -translate-y-1/2 bg-line" />
      <span className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-brand/30" style={{ left: p(lo), width: `calc(${p(hi)} - ${p(lo)})` }} />
      <span className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-brand" style={{ left: p(mid) }} />
      {isNum(media) && <span className="absolute top-0 h-3 w-px bg-ink-mute" style={{ left: p(media) }} />}
    </span>
  );
}

const SEG_COR: Record<string, string> = {
  acima: "bg-good-soft text-good", ok: "bg-surface text-ink-soft", zero_duvida: "bg-warn-soft text-warn", zero: "bg-bad-soft text-bad", abaixo: "bg-bad-soft text-bad", parado: "bg-surface text-ink-mute",
};
const SEG_BARRA: Record<string, string> = { acima: "bg-good", ok: "bg-ink-mute/50", zero_duvida: "bg-warn", zero: "bg-bad", abaixo: "bg-bad/55" };
const SEG_ORDEM = ["acima", "ok", "zero_duvida", "zero", "abaixo", "parado"];

function SegTag({ seg, nome }: { seg: string; nome: string }) {
  return <span className={`inline-block max-w-[12rem] rounded px-2 py-0.5 text-xs font-medium leading-snug ${SEG_COR[seg] ?? "bg-surface text-ink-soft"}`}>{nome}</span>;
}

function Cartao({ titulo, valor, nota, children }: { titulo: string; valor: string; nota?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col rounded-lg border border-line bg-panel px-4 py-3">
      <div className="text-xs font-medium text-ink-soft">{titulo}</div>
      <div className="mt-1 font-display text-2xl font-bold tracking-tight">{valor}</div>
      {nota && <div className="mt-0.5 text-xs text-ink-mute">{nota}</div>}
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ 1. onde está o dinheiro
function Dinheiro({ d }: { d: InvDados }) {
  const segs = useMemo(() => [...d.segmentos].sort((a, b) => SEG_ORDEM.indexOf(a.seg) - SEG_ORDEM.indexOf(b.seg)), [d.segmentos]);
  const gasto = segs.filter((s) => s.inv > 0);
  const total = d.conta.inv;
  const pareto: ChartBlock = {
    type: "chart", title: "Concentração: parte do gasto e da receita que os anúncios mais caros respondem", kind: "line", x: "x", xfmt: "pct0", yfmt: "pct0", height: 260, stacked: false, refs: [], ymin: 0, ymax: 1,
    data: d.pareto.pontos.map((p) => ({ x: p.pct_ads, inv: p.inv, rec: p.rec })),
    series: [{ key: "inv", label: "Investimento acumulado", fmt: "pct0" }, { key: "rec", label: "Receita acumulada", fmt: "pct0" }],
    note: `Eixo horizontal: fração dos ${fmt(d.pareto.n, "int")} anúncios que gastaram, do maior gasto ao menor. ${fmt(d.pareto.n80_inv, "int")} anúncios respondem por 80% do gasto e ${fmt(d.pareto.n80_rec, "int")} por 80% da receita.`,
  };
  const pv = d.poucas_vendas;
  return (
    <Bloco id="dinheiro" titulo="Onde está o dinheiro" pergunta="Quanto do investimento está em anúncio que rende, em anúncio que não rende e em anúncio que ainda não dá para julgar?" rotina="mês" origem={d.origens.segmentos}>
      <div className="rounded-lg border border-line bg-panel p-4">
        <div className="mb-2 text-sm font-semibold">Investimento de {brl(total)} por situação do anúncio</div>
        <div className="flex h-4 gap-0.5" role="img" aria-label={gasto.map((s) => `${s.nome}: ${pc(s.share_inv, 0)} do investimento`).join("; ")}>
          {gasto.map((s) => <span key={s.seg} className={`h-4 rounded-sm ${SEG_BARRA[s.seg] ?? "bg-ink-mute/50"}`} style={{ width: `${Math.max(0.5, (s.share_inv ?? 0) * 100)}%` }} title={`${s.nome}: ${pc(s.share_inv, 1)}`} />)}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
          {gasto.map((s) => (
            <li key={s.seg} className="flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${SEG_BARRA[s.seg] ?? "bg-ink-mute/50"}`} aria-hidden="true" />{s.nome} <span className="tabnum font-semibold text-ink">{pc(s.share_inv, 1)}</span></li>
          ))}
        </ul>
      </div>
      <DataTable<typeof segs[number]> rowKey={(r) => r.seg} sort0="ord" desc0={false} pageSize={10}
        cols={[
          { id: "ord", label: "Situação", sort: (r) => SEG_ORDEM.indexOf(r.seg), render: (r) => <SegTag seg={r.seg} nome={r.nome} /> },
          { id: "n", label: "Anúncios", num: true, sort: (r) => r.n, render: (r) => fmt(r.n, "int") },
          { id: "inv", label: "Investimento", num: true, sort: (r) => r.inv, render: (r) => brl(r.inv) },
          { id: "sh", label: "% do gasto", num: true, sort: (r) => r.share_inv, render: (r) => pc(r.share_inv, 1) },
          { id: "rec", label: "Receita", num: true, sort: (r) => r.rec, render: (r) => brl(r.rec) },
          { id: "roas", label: "ROAS medido", num: true, sort: (r) => (r.inv ? r.rec / r.inv : null), render: (r) => (r.inv ? xx(r.rec / r.inv) : "—") },
          { id: "dec", label: "Custo para decidir", num: true, title: "Quanto custaria em cliques chegar a uma conclusão sobre os anúncios deste grupo", sort: (r) => r.custo_decidir, render: (r) => (r.custo_decidir ? brl(r.custo_decidir) : "—") },
          { id: "acao", label: "O que fazer", min: "min-w-[16rem] max-w-xl", render: (r) => <span className="text-ink-soft">{r.acao}</span> },
        ]}
        rows={segs} />
      <div className="grid gap-3 md:grid-cols-2">
        <Chart b={pareto} />
        <div className="space-y-3">
          <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm leading-relaxed">
            <div className="font-semibold">O ROAS da conta repousa em poucos pedidos</div>
            {fmt(pv.n_poucas, "int")} anúncios têm até 3 vendas e juntos respondem por {pc(pv.share_rec, 0)} da receita e {pc(pv.share_inv, 0)} do gasto. {pv.n_atip > 0 && <>Há {fmt(pv.n_atip, "int")} anúncios cujo ticket é atípico ({brl(pv.rec_atip)} de receita).</>} Um pedido a mais ou a menos muda o ROAS desses anúncios: use a faixa, não o ponto.
          </div>
          <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-relaxed text-ink-soft">
            <div className="font-semibold text-ink">Por que “sem venda” quase nunca é prova</div>
            Dos {fmt(d.modelo.zero_obs, "int")} anúncios com clique e sem venda, o modelo esperava ver cerca de {fmt(d.modelo.zero_esp, "int")} por puro acaso. Só entram como “comprovado” os que passam do teste estatístico; os demais ficam em “pouco dado” até juntar cliques.
          </div>
        </div>
      </div>
    </Bloco>
  );
}

// ------------------------------------------------------------------ 2. campanhas
function efeito(f: number | null, rotulo: string) {
  if (!isNum(f)) return null;
  const t = f >= 1.15 ? "text-good" : f <= 0.87 ? "text-bad" : "text-ink-soft";
  const seta = f >= 1.15 ? "↑" : f <= 0.87 ? "↓" : "≈";
  return <span key={rotulo} className="whitespace-nowrap"><span className="text-ink-mute">{rotulo} </span><span className={`tabnum font-semibold ${t}`}><span aria-hidden="true">{seta} </span>×{fmt(f, "num2")}</span></span>;
}

function Campanhas({ d }: { d: InvDados }) {
  const max = useMemo(() => Math.max(1, ...d.campanhas.map((c) => c.fut_hi ?? 0).filter(isNum)), [d.campanhas]);
  const rows = d.campanhas.filter((c) => c.inv > 0);
  return (
    <Bloco id="campanhas" titulo="Campanhas: onde o real rende mais" pergunta="Qual campanha devolve mais por real investido, e o que a separa da média da conta: conversão, ticket ou custo do clique?" rotina="semana" origem={d.origens.campanhas}>
      <p className="text-xs text-ink-mute">ROAS = conversão × ticket ÷ custo por clique. Cada “efeito” é quanto aquele fator multiplica o ROAS da conta; os três multiplicados dão ROAS da campanha ÷ ROAS da conta. A barra mostra a faixa de 80% do ROAS esperado para o próximo período; a linha cinza é a média da conta ({xx(d.mu_roas)}).</p>
      <DataTable<InvCamp> rowKey={(r) => r.camp} sort0="inv" pageSize={12}
        cols={[
          { id: "camp", label: "Campanha", sort: (r) => r.camp, render: (r) => (
            <span><span className="font-semibold">{r.camp}</span>{r.sazonal && <span className="ml-1.5 rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-soft">sazonal</span>}{!r.ativa && <span className="ml-1.5 rounded bg-surface px-1.5 py-0.5 text-[11px] text-ink-mute">sem gasto recente</span>}
              <span className="block text-xs text-ink-mute">{r.grupo}{r.curva ? ` · curva ${r.curva}` : ""}</span></span>) },
          { id: "inv", label: "Investimento", num: true, sort: (r) => r.inv, render: (r) => <span>{brl(r.inv)}<span className="block text-xs text-ink-mute">{pc(r.share_inv, 0)} do gasto</span><span className="block text-xs text-ink-mute" title="Quanto do orçamento diário somado a campanha usou">usa {pc(r.uso_orc, 0)} do orçamento</span></span> },
          { id: "roas", label: "ROAS medido", num: true, sort: (r) => r.roas, render: (r) => xx(r.roas) },
          { id: "esp", label: "ROAS esperado (80%)", sort: (r) => r.roas_fut, render: (r) => (
            <span className="flex items-center gap-2"><RangeBar lo={r.fut_lo} mid={r.roas_fut} hi={r.fut_hi} media={d.mu_roas} max={max} label={`ROAS esperado ${xx(r.roas_fut)}, faixa de ${xx(r.fut_lo)} a ${xx(r.fut_hi)}`} />
              <span className="tabnum text-xs"><span className="font-semibold">{xx(r.roas_fut)}</span><span className="block text-ink-mute">{xx(r.fut_lo)} a {xx(r.fut_hi)}</span></span></span>) },
          { id: "mm", label: "Margem mínima", num: true, title: "Margem que o produto precisa ter para esta campanha pagar o próprio Ads (1 ÷ ROAS esperado)", sort: (r) => r.margem_min, render: (r) => pc(r.margem_min, 1) },
          { id: "alav", label: "O que a separa da conta", min: "min-w-[13rem]", render: (r) => (
            <span className="flex flex-col gap-0.5 text-xs">
              <span className="flex flex-wrap gap-x-3">{efeito(r.f_cvr, "conversão")}{efeito(r.f_ticket, "ticket")}{efeito(r.f_cpc, "custo do clique")}</span>
              {r.alavanca && <span className={r.alavanca_problema ? "text-bad" : "text-good"}>{r.alavanca_problema ? "Pior fator: " : "Melhor fator: "}{r.alavanca}</span>}
            </span>) },
          { id: "zero", label: "Gasto sem venda", num: true, title: "Gasto em anúncios com clique e sem venda, com prova estatística ou ainda em dúvida", sort: (r) => r.inv_zero + r.inv_duvida, render: (r) => (r.inv_zero + r.inv_duvida > 0 ? <span>{brl(r.inv_zero + r.inv_duvida)}<span className="block text-xs text-ink-mute">{brl(r.inv_zero)} comprovado</span></span> : "—") },
        ]}
        rows={rows} />
    </Bloco>
  );
}

// ------------------------------------------------------------------ 3. anúncios
function Anuncios({ d }: { d: InvDados }) {
  const [q, setQ] = useState("");
  const [seg, setSeg] = useState("");
  const [camp, setCamp] = useState("");
  const [teste, setTeste] = useState(false);
  const [margem, setMargem] = useState(d.margem.valor ? Math.round(d.margem.valor * 100) : 20);
  const nomes = useMemo(() => Object.fromEntries(d.segmentos.map((s) => [s.seg, s.nome])), [d.segmentos]);
  const camps = useMemo(() => [...new Set(d.anuncios.map((a) => a.camp))].sort(), [d.anuncios]);
  const be = margem > 0 ? 1 / ((margem / 100) * d.margem.incr) : null;
  const max = useMemo(() => {
    const v = d.anuncios.map((a) => a.roas_p90).filter(isNum).sort((a, b) => a - b);
    return Math.max(1, v[Math.floor(v.length * 0.9)] ?? 1);
  }, [d.anuncios]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return d.anuncios.filter((a) => (!t || a.titulo.toLowerCase().includes(t) || a.id.includes(t)) && (!seg || a.seg === seg) && (!camp || a.camp === camp)
      && (!teste || (be !== null && isNum(a.roas_esp) && a.roas_esp < be)));
  }, [d.anuncios, q, seg, camp, teste, be]);
  const cob = d.anuncios.reduce((s, a) => s + a.inv, 0) / (d.conta.inv || 1);
  const campo = "rounded-md border border-line bg-panel px-2 py-1.5 text-sm";
  return (
    <Bloco id="anuncios" titulo="Retorno esperado por anúncio" pergunta="Quais anúncios merecem ficar, quais merecem sair e quais ainda não têm cliques suficientes para decidir?" rotina="mês" origem={d.origens.anuncios}>
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-panel p-3 text-sm">
        <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Buscar</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="título ou código" className={`${campo} w-56`} /></label>
        <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Situação</span>
          <select value={seg} onChange={(e) => setSeg(e.target.value)} className={campo}><option value="">Todas</option>{SEG_ORDEM.filter((s) => nomes[s] && s !== "parado").map((s) => <option key={s} value={s}>{nomes[s]}</option>)}</select></label>
        <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Campanha</span>
          <select value={camp} onChange={(e) => setCamp(e.target.value)} className={campo}><option value="">Todas</option>{camps.map((c) => <option key={c}>{c}</option>)}</select></label>
        <div className="flex items-end gap-2 rounded-md border border-line px-2 py-1.5">
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={teste} onChange={(e) => setTeste(e.target.checked)} />Só abaixo do equilíbrio com margem de</label>
          <input type="number" min={1} max={90} value={margem} onChange={(e) => setMargem(Number(e.target.value))} aria-label="Margem a testar, em por cento" className="w-16 rounded border border-line bg-panel px-1.5 py-0.5 text-sm" /><span className="text-xs text-ink-soft">%</span>
          {be !== null && <span className="text-xs text-ink-mute">equilíbrio {xx(be)}</span>}
        </div>
        <span className="ml-auto text-xs text-ink-mute">{fmt(rows.length, "int")} de {fmt(d.anuncios.length, "int")} anúncios · {pc(cob, 0)} do investimento</span>
      </div>
      <DataTable<InvAnuncio> rowKey={(r, i) => `${r.id}-${r.camp}-${i}`} sort0="inv" pageSize={20} vazio="Nenhum anúncio com esse filtro."
        cols={[
          { id: "t", label: "Anúncio", sort: (r) => r.titulo, min: "min-w-[15rem] max-w-sm", render: (r) => (
            <span><span className="line-clamp-2 font-medium" title={r.titulo}>{r.titulo}</span>
              <span className="block text-xs text-ink-mute">{r.id} · {r.camp}{r.n_camp > 1 ? ` e mais ${r.n_camp - 1}` : ""}{r.atip ? " · ticket atípico" : ""}</span></span>) },
          { id: "seg", label: "Situação", sort: (r) => SEG_ORDEM.indexOf(r.seg), render: (r) => <SegTag seg={r.seg} nome={nomes[r.seg] ?? r.seg} /> },
          { id: "inv", label: "Gasto", num: true, sort: (r) => r.inv, render: (r) => <span>{brl(r.inv)}<span className="block text-xs text-ink-mute">{fmt(r.cli, "int")} cliques</span></span> },
          { id: "v", label: "Vendas", num: true, sort: (r) => r.vendas, render: (r) => <span>{fmt(r.vendas, "int")}{r.vi > 0 && <span className="block text-xs text-ink-mute">{fmt(r.vd, "int")} diretas</span>}</span> },
          { id: "roas", label: "ROAS medido", num: true, sort: (r) => r.roas, render: (r) => xx(r.roas) },
          { id: "esp", label: "ROAS esperado (80%)", sort: (r) => r.roas_esp, render: (r) => (
            <span className="flex items-center gap-2"><RangeBar lo={r.roas_p10} mid={r.roas_p50} hi={r.roas_p90} media={d.mu_roas} max={max} label={`ROAS esperado ${xx(r.roas_esp)}, faixa de ${xx(r.roas_p10)} a ${xx(r.roas_p90)}`} />
              <span className="tabnum text-xs"><span className="font-semibold">{xx(r.roas_esp)}</span><span className="block text-ink-mute">{xx(r.roas_p10)} a {xx(r.roas_p90)}</span></span></span>) },
          { id: "mm", label: "Margem mínima", num: true, sort: (r) => r.margem_min, render: (r) => pc(r.margem_min, 1) },
          { id: "falta", label: "Para decidir", num: true, title: "Cliques que faltam para a ausência de venda deixar de ser acaso, e quanto custariam", sort: (r) => r.custo_decidir,
            render: (r) => (r.cli_faltam ? <span>{fmt(r.cli_faltam, "int")} cliques<span className="block text-xs text-ink-mute">≈ {brl(r.custo_decidir)}</span></span> : <span className="text-ink-mute">—</span>) },
        ]}
        rows={rows} />
      <p className="text-xs text-ink-mute">Mostrando os {fmt(d.anuncios.length, "int")} anúncios de maior gasto. “Margem mínima” é 1 ÷ ROAS esperado: abaixo dela, o anúncio gasta mais em Ads do que ganha na venda.</p>
    </Bloco>
  );
}

// ------------------------------------------------------------------ 4. margem
function Margem({ d }: { d: InvDados }) {
  const m = d.margem;
  return (
    <Bloco id="margem" titulo="E se a margem for X?" pergunta="Com que margem de produto o Ads de cada anúncio deixa de se pagar?" rotina="mês" origem={d.origens.equilibrio}>
      {m.valor ? (
        <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm">Margem informada: <b>{pc(m.valor, 1)}</b> ({m.fonte}), incrementalidade {pc(m.incr, 0)}. ROAS de equilíbrio da conta: <b>{xx(m.be)}</b>.</div>
      ) : (
        <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm">Sem margem informada, o app não calcula lucro. A tabela mostra o que aconteceria em cada margem possível. <a href="#resultado" className="font-semibold underline">Informar custos</a></div>
      )}
      <DataTable<InvDados["equilibrio"][number]> rowKey={(r) => String(r.margem)} sort0="m" desc0={false} pageSize={8}
        cols={[
          { id: "m", label: "Margem do produto", num: true, sort: (r) => r.margem, render: (r) => <span className={m.valor && Math.abs(r.margem - m.valor) < 0.005 ? "font-bold text-brand" : ""}>{pc(r.margem, 0)}</span> },
          { id: "be", label: "ROAS de equilíbrio", num: true, render: (r) => xx(r.be) },
          { id: "ne", label: "Anúncios abaixo (esperado)", num: true, title: "ROAS esperado menor que o equilíbrio", render: (r) => fmt(r.n_esp, "int") },
          { id: "ie", label: "Gasto neles", num: true, render: (r) => <span>{brl(r.inv_esp)}<span className="block text-xs text-ink-mute">{pc(r.share_esp, 1)} do gasto</span></span> },
          { id: "np", label: "Abaixo com certeza", num: true, title: "Mesmo o cenário favorável (90%) fica abaixo do equilíbrio", render: (r) => fmt(r.n_prov, "int") },
          { id: "ip", label: "Gasto neles ", num: true, render: (r) => <span>{brl(r.inv_prov)}<span className="block text-xs text-ink-mute">{pc(r.share_prov, 1)} do gasto</span></span> },
        ]}
        rows={d.equilibrio} />
    </Bloco>
  );
}

// ------------------------------------------------------------------ 5. simulador
function Simulador({ d }: { d: InvDados }) {
  const camps = d.cenario;
  const [deltas, setDeltas] = useState<Record<string, number>>({});
  const [res, setRes] = useState<InvSimulacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const ativos = useMemo(() => Object.fromEntries(Object.entries(deltas).filter(([, v]) => v !== 0)), [deltas]);
  const chave = JSON.stringify(ativos);
  useEffect(() => {
    if (!Object.keys(ativos).length) { setRes(null); setErro(null); setBusy(false); return; }
    const n = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      investSim(ativos).then((r) => { if (n === seq.current) { setRes(r); setErro(r.ok ? null : r.motivo ?? "Sem resposta."); setBusy(false); } })
        .catch((e: Error) => { if (n === seq.current) { setErro(e.message); setBusy(false); } });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
  const el = d.elasticidade;
  const dias = d.janela.dias;
  const set = (c: string, v: number) => setDeltas((o) => ({ ...o, [c]: v }));
  const margem = d.margem.valor;
  const marg = res?.ok && res.d_inv > 0 && res.d_rec.p50 > 0 ? res.d_inv / res.d_rec.p50 : null;
  const margP10 = res?.ok && res.d_inv > 0 && res.d_rec.p10 > 0 ? res.d_inv / res.d_rec.p10 : null;
  const sug = d.sugestao;
  return (
    <Bloco id="simulador" titulo="Projeção e realocação de verba" pergunta="Se eu mexer no gasto de cada campanha, quanto a receita deve mudar, com que margem de erro, e o dinheiro novo se paga?" rotina="semana" origem={d.origens.simulacao}>
      {el ? (
        <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-relaxed">
          <b>Como a receita responde ao gasto (elasticidade): {fmt(el.b, "num2")}</b>, intervalo de {pc(el.nivel, 0)} de {fmt(el.b_lo, "num2")} a {fmt(el.b_hi, "num2")}, estimado em {fmt(el.n, "int")} semanas de {fmt(el.camps, "int")} campanhas.
          {" "}{el.satura ? "O intervalo fica abaixo de 1: dobrar o gasto menos que dobra a receita." : el.escala ? "O intervalo fica acima de 1: o histórico sugere ganho de escala, mas pode ser sazonalidade." : "O intervalo inclui 1: o histórico não prova retornos decrescentes nem crescentes."}
          {" "}Gasto e demanda sobem juntos nas datas fortes, o que tende a inflar este número; por isso a simulação trabalha com o intervalo e o aumento tem um cenário pessimista.
        </div>
      ) : <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm">Poucas semanas de campanha no histórico: sem elasticidade não há simulação. Envie mais semanas com “Somar ao histórico”.</div>}
      {sug && (
        <div className="rounded-lg border border-brand/30 bg-brand-soft px-4 py-3 text-sm leading-relaxed" data-testid="sugestao">
          <div className="font-semibold">Sugestão do app: mover {brl(sug.valor)} no período sem gastar mais</div>
          <ul className="mt-1 list-inside list-disc text-ink-soft">
            {sug.moves.map((m) => <li key={m.camp}><b className="text-ink">{m.tipo === "tirar" ? "Tirar" : "Pôr"} {brl(Math.abs(m.valor))}</b> {m.tipo === "tirar" ? "de" : "em"} {m.camp} ({fmt(m.delta, "pcts")}, ROAS esperado {xx(m.roas)}). {m.lever}</li>)}
          </ul>
          <div className="mt-1">Receita extra esperada: <b>{brls(sug.efeito.d_rec.p50)}</b> (faixa de 80%: {brls(sug.efeito.d_rec.p10)} a {brls(sug.efeito.d_rec.p90)}). Se o dinheiro novo render só metade do que o atual rende: <b>{brls(sug.efeito_pess.d_rec.p50)}</b>.</div>
          <button type="button" onClick={() => setDeltas(sug.deltas)} className="mt-2 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-onfill hover:opacity-90">Carregar no simulador</button>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="rounded-lg border border-line bg-panel">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5"><span className="text-sm font-semibold">Mudança de gasto por campanha</span>
            <button type="button" onClick={() => setDeltas({})} disabled={!Object.keys(ativos).length} className="text-xs text-ink-soft underline disabled:opacity-40">limpar</button></div>
          <ul className="divide-y divide-line">
            {camps.map((c) => {
              const dv = deltas[c.camp] ?? 0;
              const dia0 = c.inv / dias, dia1 = (c.inv * (1 + dv)) / dias;
              const passa = isNum(c.teto) && dv > 0 && c.inv * (1 + dv) > c.teto + 1;
              return (
                <li key={c.camp} className="px-4 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{c.camp}</span>
                    <span className="tabnum text-xs text-ink-soft">ROAS esperado {xx(c.roas_fut)} · {brl(dia0)}/dia{dv !== 0 && <> → <b className="text-ink">{brl(dia1)}/dia</b></>}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-3">
                    <input type="range" min={-90} max={100} step={5} value={Math.round(dv * 100)} onChange={(e) => set(c.camp, Number(e.target.value) / 100)} aria-label={`Mudança do gasto de ${c.camp}`} className="h-1.5 flex-1 accent-brand" />
                    <span className={`tabnum w-14 text-right text-sm font-semibold ${dv > 0 ? "text-good" : dv < 0 ? "text-bad" : "text-ink-mute"}`}>{dv === 0 ? "0%" : fmt(dv, "pcts").replace(",0", "")}</span>
                  </div>
                  {dv !== 0 && <p className="mt-1 text-xs text-ink-soft">{dv > 0 ? c.lever_sobe : c.lever_desce}</p>}
                  {passa && <p className="mt-1 text-xs text-warn">Passa do maior gasto semanal já visto nesta campanha (com 25% de folga): o histórico não cobre esse nível e a estimativa perde confiança.</p>}
                  {!c.ativa && dv > 0 && <p className="mt-1 text-xs text-warn">Sem gasto recente: o retorno esperado vem do passado e pode não se repetir.</p>}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="space-y-3" aria-live="polite">
          {!res && !erro && <div className="rounded-lg border border-line bg-panel px-4 py-6 text-center text-sm text-ink-mute">Mexa em uma campanha para ver o efeito. Os números saem com faixa de 80%.</div>}
          {erro && <div className="rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-sm" role="alert">{erro}</div>}
          {res?.ok && (
            <div className={busy ? "space-y-3 opacity-60 transition-opacity" : "space-y-3"}>
              <Cartao titulo="Mudança no investimento" valor={Math.abs(res.d_inv) < 0.5 ? "sem mudança" : brls(res.d_inv)} nota={`${brl(res.inv_dia0)}/dia → ${brl(res.inv_dia1)}/dia (${fmt(dias, "int")} dias)`} />
              <Cartao titulo="Receita atribuída a Ads" valor={brls(res.d_rec.p50)} nota={`faixa de 80%: ${brls(res.d_rec.p10)} a ${brls(res.d_rec.p90)} · ${chance(res.p_rec_pos, "subir")}`}>
                <ResultBar lo={res.d_rec.p10} mid={res.d_rec.p50} hi={res.d_rec.p90} label="efeito na receita" />
              </Cartao>
              {res.d_inv > 1 && marg !== null && (
                <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-relaxed">
                  <div className="font-semibold">O dinheiro novo se paga?</div>
                  Cada R$ 1 a mais devolve {brl(1 / marg)} de receita (mediana). Só paga o próprio Ads se a margem do produto passar de <b>{pc(marg, 1)}</b>{margP10 !== null && <> (no cenário ruim, {pc(margP10, 1)})</>}.
                  {margem !== null && <> Sua margem é {pc(margem, 1)}: {margem * d.margem.incr > marg ? "paga" : "não paga"} na mediana.</>}
                </div>
              )}
              {res.d_inv > 1 && <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm text-ink-soft">Cenário pessimista (o dinheiro novo rende metade): receita {brls(res.pess.d_rec.p50)} (faixa {brls(res.pess.d_rec.p10)} a {brls(res.pess.d_rec.p90)}).</div>}
              {res.d_lucro && <Cartao titulo="Lucro (margem informada)" valor={brls(res.d_lucro.p50)} nota={`faixa de 80%: ${brls(res.d_lucro.p10)} a ${brls(res.d_lucro.p90)} · ${chance(res.p_lucro_pos ?? null, "dar lucro")}`} />}
              {!res.d_lucro && <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-xs">Sem margem informada, o lucro desta mudança não é calculado. <a href="#resultado" className="font-semibold underline">Informar custos</a></div>}
              {res.fora_da_faixa.length > 0 && <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-xs">{res.fora_da_faixa.map((f) => f.camp).join(", ")}: acima do que o histórico semanal cobre. Aumente em passos e meça.</div>}
            </div>
          )}
        </div>
      </div>
    </Bloco>
  );
}

function ResultBar({ lo, mid, hi, label }: { lo: number; mid: number; hi: number; label: string }) {
  const min = Math.min(0, lo), max = Math.max(0, hi), span = max - min || 1;
  const p = (v: number) => `${((v - min) / span) * 100}%`;
  return (
    <span role="img" aria-label={`${label}: de ${brls(lo)} a ${brls(hi)}, centro em ${brls(mid)}`} className="relative mt-2 block h-3">
      <span className="absolute top-1/2 h-px w-full -translate-y-1/2 bg-line" />
      <span className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-brand/30" style={{ left: p(lo), width: `calc(${p(hi)} - ${p(lo)})` }} />
      <span className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 bg-brand" style={{ left: p(mid) }} />
      <span className="absolute top-0 h-3 w-px bg-ink" style={{ left: p(0) }} title="zero" />
    </span>
  );
}

// ------------------------------------------------------------------ 6. candidatos
function Candidatos({ d }: { d: InvDados }) {
  if (!d.candidatos.length) return null;
  const max = Math.max(1, ...d.candidatos.map((c) => c.roas_p90 ?? 0));
  return (
    <Bloco id="candidatos" titulo="Fora do Ads: candidatos a testar" pergunta="Quais anúncios vendem sozinhos, não estão em campanha e têm retorno esperado para justificar um teste?" rotina="mês" origem={d.origens.candidatos}>
      <DataTable<InvDados["candidatos"][number]> rowKey={(r) => r.id} sort0="rec" pageSize={10}
        cols={[
          { id: "t", label: "Anúncio", min: "min-w-[15rem] max-w-sm", sort: (r) => r.titulo, render: (r) => <span><span className="line-clamp-2 font-medium" title={r.titulo}>{r.titulo}</span><span className="block text-xs text-ink-mute">{r.id} · {r.marca}</span></span> },
          { id: "vis", label: "Visitas", num: true, sort: (r) => r.vis, render: (r) => fmt(r.vis, "int") },
          { id: "v", label: "Vendas", num: true, sort: (r) => r.vendas, render: (r) => fmt(r.vendas, "int") },
          { id: "conv", label: "Conversão", num: true, sort: (r) => r.conv, render: (r) => pc(r.conv, 1) },
          { id: "rec", label: "Receita", num: true, sort: (r) => r.rec, render: (r) => brl(r.rec) },
          { id: "cpc", label: "CPC de referência", num: true, title: "Custo por clique médio da marca em Ads: o do anúncio só se conhece depois do teste", render: (r) => brl(r.cpc_ref) },
          { id: "esp", label: "ROAS esperado (80%)", sort: (r) => r.roas_esp, render: (r) => (
            <span className="flex items-center gap-2"><RangeBar lo={r.roas_p10} mid={r.roas_p50} hi={r.roas_p90} media={d.mu_roas} max={max} label={`ROAS esperado ${xx(r.roas_esp)}, faixa de ${xx(r.roas_p10)} a ${xx(r.roas_p90)}`} />
              <span className="tabnum text-xs"><span className="font-semibold">{xx(r.roas_esp)}</span><span className="block text-ink-mute">{xx(r.roas_p10)} a {xx(r.roas_p90)}</span></span></span>) },
          { id: "mm", label: "Margem mínima", num: true, sort: (r) => r.margem_min, render: (r) => pc(r.margem_min, 1) },
          { id: "teste", label: "Teste", num: true, title: "Cliques para ver a primeira venda esperada e o que custariam", render: (r) => <span>{fmt(r.cli_teste, "int")} cliques<span className="block text-xs text-ink-mute">≈ {brl(r.custo_teste)}</span></span> },
          { id: "camp", label: "Campanha", render: (r) => r.camp_sug ?? <span className="text-ink-mute">—</span> },
        ]}
        rows={d.candidatos} />
      <p className="text-xs text-ink-mute">A conversão aqui é a orgânica: com anúncio patrocinado ela costuma diferir. O ROAS esperado é uma aposta com faixa larga, não uma promessa.</p>
    </Bloco>
  );
}

// ------------------------------------------------------------------ 7. assistidas
function Assistidas({ d }: { d: InvDados }) {
  const a = d.assistidas;
  if (!a) return null;
  return (
    <Bloco id="assistidas" titulo="Vendas assistidas" pergunta="Que parte da receita de Ads vem de gente que clicou num anúncio e comprou outro?" rotina="mês" origem={d.origens.assistidas}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Cartao titulo="Receita de Ads" valor={brl(a.rec)} nota={`${fmt(a.vendas, "int")} vendas em ${fmt(a.dias, "int")} dias (${fmtDate(a.de)} a ${fmtDate(a.ate)})`} />
        <Cartao titulo="Venda direta" valor={pc(1 - (a.share_ass ?? 0), 0)} nota={`${brl(a.rec_dir)} · o anúncio clicado é o vendido`} />
        <Cartao titulo="Venda assistida" valor={pc(a.share_ass, 0)} nota={`${brl(a.rec_ass)} · clicou num, comprou outro`} />
      </div>
      {isNum(a.share_familia) && a.rec_familia > 0 && (
        <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-relaxed text-ink-soft">
          <b className="text-ink">{pc(a.share_familia, 0)} da receita assistida ({brl(a.rec_familia)}) vai para um anúncio do mesmo produto</b> (outra cor, kit ou versão): o clique foi pago num anúncio e a venda caiu no irmão. Nesses casos o investimento é do produto, não do anúncio, e cortar o anúncio “sem venda” pode derrubar a venda do outro.
          <ul className="mt-1 list-inside list-disc text-xs">{a.pares_familia.slice(0, 4).map((p, i) => <li key={i} className="truncate" title={`${p.pat} → ${p.ven}`}>{p.pat} → {p.ven} ({brl(p.rec)})</li>)}</ul>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <DataTable<typeof a.por_camp[number]> rowKey={(r) => r.camp} sort0="ass" pageSize={8}
          cols={[
            { id: "c", label: "Campanha", sort: (r) => r.camp, render: (r) => r.camp },
            { id: "rec", label: "Receita", num: true, sort: (r) => r.rec, render: (r) => brl(r.rec) },
            { id: "ass", label: "Assistida", num: true, sort: (r) => r.share_ass, render: (r) => pc(r.share_ass, 0) },
          ]} rows={a.por_camp} />
        <DataTable<typeof a.pontes[number]> rowKey={(r, i) => `${r.id}-${i}`} sort0="rec" pageSize={8}
          cols={[
            { id: "t", label: "Anúncios que vendem em outro anúncio", min: "min-w-[16rem] max-w-sm", sort: (r) => r.titulo, render: (r) => <span className="line-clamp-2" title={r.titulo}>{r.titulo}</span> },
            { id: "rec", label: "Receita", num: true, sort: (r) => r.rec, render: (r) => brl(r.rec) },
            { id: "dest", label: "Destinos", num: true, sort: (r) => r.destinos, render: (r) => fmt(r.destinos, "int") },
          ]} rows={a.pontes} />
      </div>
    </Bloco>
  );
}

// ------------------------------------------------------------------ 8. modelo
function Modelo({ d }: { d: InvDados }) {
  const m = d.modelo;
  const c = m.calibracao;
  const razao = (v: number, e: number) => (e > 0 ? v / e : null);
  const leitura = (r: number | null) => (r === null ? "—" : r < 0.85 ? "modelo otimista" : r > 1.15 ? "modelo pessimista" : "dentro de ±15%");
  return (
    <Bloco id="modelo" titulo="Como o modelo se saiu" pergunta="O retorno esperado descreve bem o que o próprio relatório mostra? Onde ele erra?" rotina="mês" origem={d.origens.modelo}>
      <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-relaxed text-ink-soft">
        No total, o modelo esperava <b className="text-ink">{fmt(c.esp_vendas, "int")} vendas</b> e o relatório tem <b className="text-ink">{fmt(c.vendas, "int")}</b> ({fmt(razao(c.vendas, c.esp_vendas) ?? 0, "num2")} do esperado). Por faixa de cliques o acerto varia, sem direção única: por isso o retorno esperado vem como faixa e não como ponto.
        Taxa de venda de partida: {pc(m.prior_cvr, 2)} por clique; peso da prior κ = {fmt(m.kappa, "int")}{m.kappa <= 10 ? " (no piso: os anúncios diferem mais entre si do que a prior comporta, então o dado de cada um pesa cedo)" : ""}; {fmt(m.n_testes, "int")} testes de significância controlados por falsas descobertas.
      </div>
      <DataTable<typeof c.faixas[number]> rowKey={(r) => r.faixa} sort0="o" desc0={false} pageSize={8}
        cols={[
          { id: "o", label: "Cliques do anúncio", sort: (r) => c.faixas.indexOf(r), render: (r) => r.faixa },
          { id: "n", label: "Anúncios", num: true, render: (r) => fmt(r.n, "int") },
          { id: "cli", label: "Cliques", num: true, render: (r) => fmt(r.cli, "int") },
          { id: "v", label: "Vendas reais", num: true, render: (r) => fmt(r.vendas, "int") },
          { id: "e", label: "Vendas esperadas", num: true, render: (r) => fmt(r.esp_vendas, "int") },
          { id: "r", label: "Real ÷ esperado", num: true, render: (r) => fmt(razao(r.vendas, r.esp_vendas) ?? 0, "num2") },
          { id: "l", label: "Leitura", render: (r) => <span className={leitura(razao(r.vendas, r.esp_vendas)) === "dentro de ±15%" ? "text-good" : "text-warn"}>{leitura(razao(r.vendas, r.esp_vendas))}</span> },
        ]} rows={c.faixas} />
    </Bloco>
  );
}

// ------------------------------------------------------------------ tela
const NAV: { id: string; t: string; r: string }[] = [
  { id: "dinheiro", t: "Onde está o dinheiro", r: "mês" }, { id: "campanhas", t: "Campanhas", r: "semana" }, { id: "anuncios", t: "Anúncios", r: "mês" },
  { id: "margem", t: "E se a margem for X?", r: "mês" }, { id: "simulador", t: "Simulador", r: "semana" }, { id: "candidatos", t: "Fora do Ads", r: "mês" },
  { id: "assistidas", t: "Assistidas", r: "mês" }, { id: "modelo", t: "Modelo", r: "mês" },
];

export default function InvestmentView({ d, sections, onJanela, loading }: { d: InvDados; sections: Section[]; onJanela: (de: string) => void; loading?: boolean }) {
  const resumo = sections.filter((s) => s.id === "resumo");
  const notas = sections.filter((s) => s.id === "notas");
  return (
    <div className={`space-y-8 ${loading ? "opacity-60 transition-opacity" : ""}`} data-testid="investimento">
      <div className="flex flex-wrap items-end gap-3">
        {d.janela.opcoes.length > 1 && (
          <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Período do relatório</span>
            <select value={d.janela.de} onChange={(e) => onJanela(e.target.value)} className="rounded-md border border-line bg-panel px-2 py-1.5 text-sm" aria-label="Período do relatório por anúncio">
              {d.janela.opcoes.map((o) => <option key={o.de} value={o.de}>{fmtDate(o.de)} a {fmtDate(o.ate)} ({o.dias} dias)</option>)}
            </select></label>
        )}
        <nav className="flex min-w-0 flex-1 flex-wrap gap-1.5 text-xs" aria-label="Blocos desta aba">
          {NAV.map((n) => (
            <button key={n.id} type="button" onClick={() => document.getElementById(`inv-${n.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              className="rounded-full border border-line bg-panel px-2.5 py-1 text-ink-soft hover:border-brand hover:text-brand">{n.t} <span className="text-ink-mute">· {n.r}</span></button>
          ))}
        </nav>
      </div>
      <Legenda />
      <Sections sections={resumo} />
      <Dinheiro d={d} />
      <Campanhas d={d} />
      <Anuncios d={d} />
      <Margem d={d} />
      <Simulador d={d} />
      <Candidatos d={d} />
      <Assistidas d={d} />
      <Modelo d={d} />
      <Sections sections={notas} />
    </div>
  );
}
