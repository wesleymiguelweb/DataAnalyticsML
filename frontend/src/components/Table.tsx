import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmt, isNum } from "../format";
import type { Column, Row, TableBlock } from "../types";

const TAG_GOOD = /^(ok|escolhido|rejeita h0|acima|aumentar|completo|dentro do objetivo|em ordem|cobre( \(.*\))?|foto de .*|feito|alta|escalar ads)$/i;
const TAG_BAD = /^(falhou|abaixo|reduzir|reduzir ads|alto|acima do equilíbrio|sem equilíbrio|sem venda, cliques ≥ mínimo|pendente(: .*)?|não cobre|não enviada|foto velha|sem período|diferente|sem custo)$/i;
const TAG_WARN = /^(n\/d|não rejeita h0|parcial|sem diferença clara|alerta|qualidade do dado|entre objetivo e equilíbrio|sem venda, poucos cliques|fora da faixa da tabela|sem anúncio ligado|falta base|baixo|baixa|média|falta o custo de ads por venda|manual(: .*)?|campo manual|exportar do canal|cobre em parte|cobre a mais|sem dado|hoje|aguardar a semana fechar|observar ads|título sugere .*)$/i;

/** Colunas que viram filtro (lista de valores) quando a tabela tem poucos valores distintos nelas. */
const DIM_KEY = /^(marca|canal|tipo|entrega|curva|situacao|situacao_estoque|status|acao|decisao|conf|confianca|origem|area|prev|leitura|fonte_fat|comp_fonte|estoque)$/;
const DIM_LABEL = /^(marca|canal|tipo|entrega|curva|situação|decisão|confiança|ação|área|previsibilidade|de onde veio|leitura|estoque)/i;
/** Colunas que ficam visíveis mesmo em tela estreita: a decisão e o motivo valem mais que mais uma métrica. */
const PRIO_KEY = /^(acao|decisao|motivo|situacao|leitura|o_que_fazer|fazer)$/;
const MIN_LINHAS_BUSCA = 10;

function Tag({ v }: { v: unknown }) {
  const s = String(v ?? "");
  if (!s) return null;
  const c = TAG_GOOD.test(s) ? "bg-good-soft text-good" : TAG_BAD.test(s) ? "bg-bad-soft text-bad" : TAG_WARN.test(s) ? "bg-warn-soft text-warn" : "bg-brand-soft text-brand-dark";
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${c}`}>{s}</span>;
}

function cell(c: Column, r: Row) {
  if (c.fmt === "tag") return <Tag v={r[c.key]} />;
  const v = r[c.key];
  const f = c.fmt === "dyn" ? ((r.fmt as string) ?? "num2") : c.fmt;
  const isNumeric = isNum(v) && f !== "text";
  const neg = isNumeric && (c.fmt === "brls" || c.fmt === "pcts" || (c.fmt === "dyn" && (f === "brls" || f === "pcts"))) ? ((v as number) < 0 ? "text-bad" : (v as number) > 0 ? "text-good" : "") : "";
  return <span className={neg}>{fmt(v, c.fmt, r)}</span>;
}

const ehNum = (c: Column) => c.fmt !== "text" && c.fmt !== "tag";

export default function Table({ b }: { b: TableBlock }) {
  const [sort, setSort] = useState<string | null>(b.sort ?? null);
  const [desc, setDesc] = useState<boolean>(b.desc);
  const [page, setPage] = useState(0);
  const [busca, setBusca] = useState("");
  const [filtros, setFiltros] = useState<Record<string, string>>({});
  const [escolha, setEscolha] = useState<Set<string> | null>(null);
  const [menu, setMenu] = useState(false);
  const [abertas, setAbertas] = useState<Record<number, boolean>>({});
  const caixa = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = caixa.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((e) => setW(e[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // filtros: colunas de dimensão com 2 a 30 valores distintos
  const dims = useMemo(() => {
    if (b.rows.length < 6) return [] as { c: Column; vals: [string, number][] }[];
    const out: { c: Column; vals: [string, number][] }[] = [];
    for (const c of b.columns) {
      if (ehNum(c) || !(DIM_KEY.test(c.key) || DIM_LABEL.test(c.label))) continue;
      const cnt = new Map<string, number>();
      for (const r of b.rows) { const v = String(r[c.key] ?? "").trim(); if (v) cnt.set(v, (cnt.get(v) ?? 0) + 1); }
      if (cnt.size >= 2 && cnt.size <= 30) out.push({ c, vals: [...cnt.entries()].sort((a, z) => z[1] - a[1] || a[0].localeCompare(z[0], "pt-BR")) });
    }
    return out.slice(0, 5);
  }, [b.rows, b.columns]);

  const q = busca.trim().toLowerCase();
  const filtradas = useMemo(() => {
    const textos = b.columns.filter((c) => !ehNum(c) || /^(idn|id|ean|anuncio|codigo)$/.test(c.key));
    return b.rows.filter((r) => Object.entries(filtros).every(([k, v]) => !v || String(r[k] ?? "").trim() === v)
      && (!q || textos.some((c) => String(r[c.key] ?? "").toLowerCase().includes(q))));
  }, [b.rows, b.columns, filtros, q]);

  const rows = useMemo(() => {
    if (!sort) return filtradas;
    const out = [...filtradas];
    out.sort((x, y) => {
      const a = x[sort], c = y[sort];
      if (a == null && c == null) return 0;
      if (a == null) return 1;
      if (c == null) return -1;
      const d = isNum(a) && isNum(c) ? a - c : String(a).localeCompare(String(c), "pt-BR");
      return desc ? -d : d;
    });
    return out;
  }, [filtradas, sort, desc]);

  // colunas que cabem: a tabela é medida depois de desenhada e perde, uma por vez, a coluna de menor prioridade até caber.
  // Prioridade: as duas primeiras (o que é a linha), depois decisão e motivo, depois a ordem da tabela. O resto abre no “+” da linha.
  const tabela = useRef<HTMLTableElement>(null);
  const [corte, setCorte] = useState(0);
  const ordem = useMemo(() => {
    const pr = (i: number) => (i < 2 ? 0 : b.columns[i].prio ?? (PRIO_KEY.test(b.columns[i].key) ? 1 : 2));
    return [...b.columns.keys()].sort((i, j) => pr(i) - pr(j) || i - j);
  }, [b.columns]);
  useEffect(() => setCorte(0), [w, b.columns]);
  const visiveis = useMemo(() => {
    if (escolha) return b.columns.filter((c) => escolha.has(c.key));
    const ok = new Set(ordem.slice(0, Math.max(3, ordem.length - corte)));
    return b.columns.filter((_, i) => ok.has(i));
  }, [b.columns, escolha, ordem, corte]);
  const escondidas = b.columns.filter((c) => !visiveis.includes(c));

  const pages = Math.max(1, Math.ceil(rows.length / b.pageSize));
  const p = Math.min(page, pages - 1);
  const view = rows.slice(p * b.pageSize, (p + 1) * b.pageSize);
  useLayoutEffect(() => {
    if (escolha || !w || !tabela.current) return;
    if (tabela.current.scrollWidth > w + 2 && visiveis.length > 3) setCorte((c) => c + 1);
  }, [visiveis, w, escolha, view]);
  const click = (k: string) => { if (sort === k) setDesc(!desc); else { setSort(k); setDesc(true); } setPage(0); };
  const alterna = (k: string) => {
    const s = new Set(escolha ?? visiveis.map((c) => c.key));
    if (s.has(k)) { if (s.size > 1) s.delete(k); } else s.add(k);
    setEscolha(s);
  };
  const temFerramentas = b.rows.length >= MIN_LINHAS_BUSCA || dims.length > 0 || escondidas.length > 0 || !!escolha;
  const filtrando = !!q || Object.values(filtros).some(Boolean);

  return (
    <div className="rounded-lg border border-line bg-panel" ref={caixa}>
      {b.title && <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">{b.title}</div>}
      {temFerramentas && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs">
          {b.rows.length >= MIN_LINHAS_BUSCA && (
            <input value={busca} onChange={(e) => { setBusca(e.target.value); setPage(0); }} placeholder="Buscar" aria-label={`Buscar em ${b.title ?? "tabela"}`}
              className="w-44 rounded-md border border-line bg-panel px-2 py-1 text-xs" />
          )}
          {dims.map(({ c, vals }) => (
            <select key={c.key} value={filtros[c.key] ?? ""} aria-label={`Filtrar por ${c.label}`} onChange={(e) => { setFiltros((f) => ({ ...f, [c.key]: e.target.value })); setPage(0); }}
              className={`max-w-[14rem] rounded-md border px-1.5 py-1 text-xs ${filtros[c.key] ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-panel"}`}>
              <option value="">{c.label}: todas</option>
              {vals.map(([v, n]) => <option key={v} value={v}>{v} ({n})</option>)}
            </select>
          ))}
          {filtrando && <button className="text-brand underline" onClick={() => { setBusca(""); setFiltros({}); setPage(0); }}>limpar ({rows.length} de {b.rows.length})</button>}
          {(escondidas.length > 0 || escolha) && (
            <span className="relative ml-auto">
              <button className="rounded-md border border-line px-2 py-1 hover:bg-surface" aria-expanded={menu} onClick={() => setMenu(!menu)}>
                Colunas ({visiveis.length} de {b.columns.length}){escondidas.length ? " · as outras abrem na linha" : ""}
              </button>
              {menu && (
                <div className="absolute right-0 z-20 mt-1 max-h-72 w-64 overflow-auto rounded-md border border-line bg-panel p-2 shadow-lg">
                  {b.columns.map((c) => (
                    <label key={c.key} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={visiveis.includes(c)} onChange={() => alterna(c.key)} />{c.label}</label>
                  ))}
                  {escolha && <button className="mt-1 text-brand underline" onClick={() => setEscolha(null)}>ajustar à tela</button>}
                </div>
              )}
            </span>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table ref={tabela} className="w-full min-w-max text-sm">
          <thead>
            <tr className="border-b border-line bg-surface text-left text-xs text-ink-soft">
              {escondidas.length > 0 && <th className="w-6 px-1" aria-label="Detalhe" />}
              {visiveis.map((c) => (
                <th key={c.key} onClick={() => click(c.key)} className={`cursor-pointer select-none whitespace-nowrap px-3 py-2 font-medium hover:text-ink ${ehNum(c) && c.align !== "left" ? "text-right" : ""}`}>
                  {c.label}{sort === c.key ? (desc ? " ▾" : " ▴") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((r, i) => {
              const k = p * b.pageSize + i;
              return (
                <Fragment key={k}>
                  <tr className="border-b border-line/60 last:border-0 hover:bg-surface/70">
                    {escondidas.length > 0 && (
                      <td className="px-1 py-2 align-top"><button className="h-5 w-5 rounded text-ink-mute hover:bg-surface hover:text-ink" aria-expanded={!!abertas[k]}
                        aria-label="Ver as outras colunas" onClick={() => setAbertas((o) => ({ ...o, [k]: !o[k] }))}>{abertas[k] ? "−" : "+"}</button></td>
                    )}
                    {visiveis.map((c) => {
                      const long = c.fmt === "text" && typeof r[c.key] === "string" && (r[c.key] as string).length > 60;
                      return (
                        <td key={c.key} className={`px-3 py-2 align-top ${ehNum(c) && c.align !== "left" ? "tabnum whitespace-nowrap text-right" : ""} ${long ? "min-w-[15rem] max-w-md" : ""}`}>
                          {cell(c, r)}
                        </td>
                      );
                    })}
                  </tr>
                  {abertas[k] && escondidas.length > 0 && (
                    <tr className="border-b border-line/60 bg-surface/50">
                      <td />
                      <td colSpan={visiveis.length} className="px-3 py-2">
                        <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
                          {escondidas.map((c) => (
                            <div key={c.key} className="flex gap-2"><dt className="text-ink-mute">{c.label}:</dt><dd className={ehNum(c) ? "tabnum" : ""}>{cell(c, r)}</dd></div>
                          ))}
                        </dl>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!view.length && <tr><td className="px-3 py-4 text-ink-mute" colSpan={visiveis.length + 1}>{filtrando ? "Nenhuma linha com este filtro." : "Sem linhas."}</td></tr>}
          </tbody>
        </table>
      </div>
      {(pages > 1 || b.note) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2 text-xs text-ink-soft">
          <span className="max-w-3xl">{b.note}</span>
          {pages > 1 && (
            <span className="flex items-center gap-2">
              <button className="rounded border border-line px-2 py-0.5 disabled:opacity-40" disabled={p === 0} onClick={() => setPage(p - 1)}>Anterior</button>
              <span className="tabnum">{p + 1} / {pages} ({rows.length} linhas)</span>
              <button className="rounded border border-line px-2 py-0.5 disabled:opacity-40" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>Próxima</button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
