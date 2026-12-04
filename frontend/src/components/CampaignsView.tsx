import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmt, fmtDate, isNum } from "../format";
import { useChartColors } from "../theme";
import type { AdsM, Campanha, CampanhasData, ChartBlock, Espaco } from "../types";
import Chart from "./Chart";
import Spark from "./Spark";

export const rel = (a: number | null | undefined, b: number | null | undefined) => (isNum(a) && isNum(b) && b !== 0 ? a / b - 1 : null);

/** Variação com sinal; `bom` diz se subir é bom (ACOS e CPC: subir é ruim). */
export function Delta({ v, bom = "up", className = "" }: { v: number | null; bom?: "up" | "down" | "neutro"; className?: string }) {
  if (!isNum(v)) return null;
  const good = bom === "up" ? v >= 0 : v <= 0;
  const cor = bom === "neutro" || Math.abs(v) < 0.005 ? "text-ink-soft" : good ? "text-good" : "text-bad";
  return <span className={`whitespace-nowrap text-xs font-semibold ${cor} ${className}`}>{fmt(v, "pcts")}</span>;
}

const NIVEL: Record<string, { cls: string; dot: string; label: string }> = {
  alto: { cls: "border-bad/40 bg-bad-soft text-bad", dot: "#dc3c3d", label: "pede ação" },
  oportunidade: { cls: "border-good/40 bg-good-soft text-good", dot: "#0aac23", label: "oportunidade" },
  medio: { cls: "border-warn/40 bg-warn-soft text-warn", dot: "#f2a600", label: "atenção" },
  ok: { cls: "border-line bg-surface text-ink-soft", dot: "#257de0", label: "manter" },
  baixo: { cls: "border-line bg-surface text-ink-mute", dot: "#9aa5bd", label: "sem base" },
};

function Acao({ c }: { c: Campanha }) {
  const n = NIVEL[c.nivel] ?? NIVEL.ok;
  return <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-medium ${n.cls}`} title={c.diag.map((d) => d.t).join("\n")}>{c.acao}</span>;
}

function Periodo({ d, onJanela }: { d: CampanhasData; onJanela: (de: string, ate: string) => void }) {
  const j = d.janela;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="inline-flex rounded-md border border-line bg-panel p-0.5" role="radiogroup" aria-label="Janela de análise">
        {j.opcoes.map((o) => {
          const sel = o.de === j.de && j.semanas === o.n;
          return (
            <button key={o.n} type="button" role="radio" aria-checked={sel} onClick={() => onJanela(o.de, o.ate)}
              className={`rounded px-3 py-1.5 text-sm font-medium ${sel ? "bg-brand-dark text-onfill" : "text-ink-soft hover:bg-surface"}`}>
              {o.tudo ? <>Tudo<span className="hidden sm:inline"> ({o.n} sem.)</span></> : <>{o.n}<span className="sm:hidden"> sem.</span><span className="hidden sm:inline"> semanas</span></>}
            </button>
          );
        })}
      </div>
      <p className="text-sm text-ink-soft">
        {fmtDate(j.de)} a {fmtDate(j.ate)}{j.prev_de ? <>, comparado com as {j.prev_semanas} semanas anteriores ({fmtDate(j.prev_de)} a {fmtDate(j.prev_ate)})</> : ", sem período anterior para comparar"}
      </p>
    </div>
  );
}

export function Etapa({ label, v, ant, f }: { label: string; v: number; ant: number | null | undefined; f: "int" | "brl" }) {
  const max = Math.max(v, ant ?? 0) || 1;
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-ink-soft">{label}</div>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="whitespace-nowrap font-display text-[clamp(1.4rem,2.2vw,1.9rem)] font-bold leading-tight tracking-tight">{f === "brl" ? fmt(v, "brl") : fmt(v, "int")}</span>
        <Delta v={rel(v, ant)} />
      </div>
      {isNum(ant) && (
        <div className="mt-2 space-y-1" aria-hidden="true">
          <div className="h-2 rounded-sm bg-accent" style={{ width: `${(v / max) * 100}%` }} />
          <div className="h-2 rounded-sm bg-ink-mute/35" style={{ width: `${(ant / max) * 100}%` }} />
        </div>
      )}
    </div>
  );
}

export function Taxa({ label, v, ant, f = "pct2" }: { label: string; v: number | null; ant: number | null | undefined; f?: "pct2" | "brl" | "num2" }) {
  return (
    <div className="flex flex-col items-center justify-center px-1 text-center">
      <svg viewBox="0 0 24 12" className="h-3 w-6 text-ink-mute" aria-hidden="true"><path d="M1 6h20M16 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      <span className="mt-1 text-xs text-ink-soft">{label}</span>
      <span className="whitespace-nowrap text-sm font-semibold">{fmt(v, f)}</span>
      <Delta v={rel(v, ant)} />
    </div>
  );
}

function FunilAds({ d }: { d: CampanhasData }) {
  const a = d.funil.atual, p = d.funil.anterior;
  const limpo = a.roas_limpo ?? a.roas;
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="funil-ads">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-bold tracking-tight">Funil de Ads</h2>
        <span className="flex items-center gap-3 text-xs text-ink-soft">
          <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-4 rounded-sm bg-accent" />período</span>
          {p && <span className="flex items-center gap-1.5"><i className="inline-block h-2 w-4 rounded-sm bg-ink-mute/35" />anterior</span>}
        </span>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-y-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-x-2">
        <Etapa label="Impressões" v={a.imp} ant={p?.imp} f="int" />
        <div className="hidden lg:flex"><Taxa label="CTR" v={a.ctr} ant={p?.ctr} /></div>
        <Etapa label="Cliques" v={a.cli} ant={p?.cli} f="int" />
        <div className="hidden lg:flex"><Taxa label="Conversão" v={a.cvr} ant={p?.cvr} /></div>
        <Etapa label="Vendas por Ads" v={a.vendas} ant={p?.vendas} f="int" />
        <div className="hidden lg:flex"><Taxa label="Ticket" v={a.ticket} ant={p?.ticket} f="brl" /></div>
        <Etapa label="Receita atribuída" v={a.rec} ant={p?.rec} f="brl" />
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center lg:hidden">
        <Taxa label="CTR" v={a.ctr} ant={p?.ctr} /><Taxa label="Conversão" v={a.cvr} ant={p?.cvr} /><Taxa label="Ticket" v={a.ticket} ant={p?.ticket} f="brl" />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 sm:grid-cols-3 lg:grid-cols-5">
        <Fig label="Investimento" v={fmt(a.inv, "brl")} delta={<Delta v={rel(a.inv, p?.inv)} bom="neutro" />} />
        <Fig label="ROAS sem atípicos" v={fmt(limpo, "x")} delta={<Delta v={rel(limpo, p?.roas_limpo ?? p?.roas)} />}
          nota={isNum(d.be) ? `equilíbrio ${fmt(d.be, "x")}` : "sem margem, sem equilíbrio"} tom={isNum(d.be) && isNum(limpo) && limpo < d.be ? "bad" : undefined} />
        <Fig label="ROAS atribuído" v={fmt(a.roas, "x")} nota={a.rec_atip ? `${fmt(a.rec_atip, "brl")} de pedido atípico` : "sem pedido atípico"} />
        <Fig label="ACOS" v={fmt(a.acos, "pct")} delta={<Delta v={rel(a.acos, p?.acos)} bom="down" />} />
        <Fig label="CPC" v={fmt(a.cpc, "brl")} delta={<Delta v={rel(a.cpc, p?.cpc)} bom="down" />} />
      </div>
    </section>
  );
}

function Fig({ label, v, delta, nota, tom }: { label: string; v: string; delta?: ReactNode; nota?: string; tom?: "bad" }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-ink-soft">{label}</div>
      <div className="flex items-baseline gap-2"><span className={`whitespace-nowrap font-display text-lg font-bold ${tom === "bad" ? "text-bad" : ""}`}>{v}</span>{delta}</div>
      {nota && <div className="truncate text-xs text-ink-mute" title={nota}>{nota}</div>}
    </div>
  );
}

function Sinais({ d }: { d: CampanhasData }) {
  const top = [...d.campanhas].filter((c) => (c.nivel === "alto" || c.nivel === "oportunidade") && c.inv >= 100).slice(0, 4);
  const al = d.alertas.filter((a) => a.nivel !== "baixo").slice(0, 4);
  if (!top.length && !al.length) return null;
  return (
    <section className="rounded-lg border border-line bg-panel p-4" data-testid="sinais">
      <h2 className="font-display text-lg font-bold tracking-tight">O que pede decisão</h2>
      <ul className="mt-2 divide-y divide-line">
        {al.map((a) => (
          <li key={a.t} className="py-2 text-sm"><span className={`mr-2 inline-block h-2 w-2 ${a.nivel === "alto" ? "bg-bad" : "rotate-45 bg-warn"}`} aria-hidden="true" />{a.t}{a.d && <span className="block pl-4 text-xs text-ink-soft">{a.d}</span>}</li>
        ))}
        {top.map((c) => (
          <li key={c.camp} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0"><b>{c.camp}</b> <span className="text-ink-soft">· {fmt(c.inv, "brl")} · ROAS {fmt(c.roas_limpo, "x")}</span></span><Acao c={c} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function FunilConta({ d }: { d: CampanhasData }) {
  const m = d.conta?.meses ?? [];
  if (m.length < 2) return null;
  const a = m[m.length - 1], p = m[m.length - 2];
  const mx = Math.max(...d.aporte.map((x) => x.rec_conta), 1);
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="funil-conta">
      <h2 className="font-display text-xl font-bold tracking-tight">Funil da conta e o peso de Ads</h2>
      <p className="text-sm text-ink-soft">{a.mes} contra {p.mes}. A conta toda, com e sem anúncio patrocinado.</p>
      <div className="grid gap-x-8 xl:grid-cols-2">
      <div>
      <div className="mt-4 grid grid-cols-1 gap-x-2 gap-y-4 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Etapa label="Visitas únicas" v={a.vis} ant={p.vis} f="int" />
        <div className="hidden sm:flex"><Taxa label="Conversão" v={a.conv} ant={p.conv} /></div>
        <Etapa label="Vendas" v={a.vendas} ant={p.vendas} f="int" />
        <div className="hidden sm:flex"><Taxa label="Vendas por comprador" v={a.vendas / (a.comp || 1)} ant={p.vendas / (p.comp || 1)} f="num2" /></div>
        <Etapa label="Compradores únicos" v={a.comp} ant={p.comp} f="int" />
      </div>
      {d.conta?.intencao_quebra_label && (
        <p className="mt-3 text-xs text-ink-mute">“Intenção de compra” ficou fora: desde {d.conta.intencao_quebra_label} o relatório mostra menos intenções que vendas, o que a definição do Mercado Livre não permite.</p>
      )}
      </div>
      {d.aporte.length > 0 && (
        <div className="mt-5 border-t border-line pt-4 xl:mt-4 xl:border-l xl:border-t-0 xl:pl-8 xl:pt-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold">Receita da conta: atribuída a Ads × orgânica</h3>
            <span className="flex items-center gap-3 text-xs text-ink-soft">
              <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-4 rounded-sm bg-accent" />Ads (diretas + indiretas)</span>
              <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-4 rounded-sm bg-brand/30" />orgânica</span>
            </span>
          </div>
          <div className="mt-3 space-y-2.5">
            {d.aporte.map((x) => (
              <div key={x.k} className="grid grid-cols-[3.2rem_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                <span className="text-ink-soft">{x.mes}</span>
                <div className="flex h-6 overflow-hidden rounded" style={{ width: `${(x.rec_conta / mx) * 100}%` }} title={`${fmt(x.rec_ads, "brl")} de Ads, ${fmt(x.rec_org, "brl")} orgânica`}>
                  <div className="flex items-center bg-accent pl-1.5 text-xs font-semibold text-onfill" style={{ width: `${(x.share ?? 0) * 100}%` }}>{fmt(x.share, "pct0")}</div>
                  <div className="ml-[2px] flex-1 bg-brand/30" />
                </div>
                <span className="tabnum whitespace-nowrap text-right text-xs text-ink-soft">{fmt(x.rec_conta, "brl")} · TACOS {fmt(x.tacos, "pct")}{x.dias < x.dias_mes ? ` · ${x.dias} dias` : ""}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-ink-mute">
            Receita de Ads repartida pelos dias de cada semana do relatório. {isNum(d.aporte_premissa) ? `O painel do Mercado Ads mostra ${fmt(d.aporte_premissa / 100, "pct0")} só entre os anúncios divulgados; aqui o denominador é a conta toda.` : ""} Receita atribuída não é receita a mais: parte dela viria sem anúncio
            {d.incr < 1 ? ` (incrementalidade nas Premissas: ${fmt(d.incr, "pct0")})` : ""}.
          </p>
        </div>
      )}
      </div>
    </section>
  );
}

/** Matriz de decisão: gasto × retorno, bolha pela receita, linhas de referência dividem os quadrantes. */
function Matriz({ d, foco, onFoco }: { d: CampanhasData; foco: string | null; onFoco: (c: string) => void }) {
  const C = useChartColors();
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  const [hover, setHover] = useState<Campanha | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = d.campanhas.filter((c) => c.inv >= 5 && isNum(c.roas_limpo));
  const H = 380, m = { l: 52, r: 16, t: 16, b: 40 };
  const xmax = Math.max(...pts.map((c) => c.inv), d.ref_inv, 1) * 1.1;
  const ymax = Math.min(Math.max(...pts.map((c) => c.roas_limpo ?? 0), d.ref_roas ?? 0, 1) * 1.12, 80);
  const rmax = Math.max(...pts.map((c) => c.rec), 1);
  const x = (v: number) => m.l + (v / xmax) * (W - m.l - m.r);
  const y = (v: number) => H - m.b - (Math.min(v, ymax) / ymax) * (H - m.t - m.b);
  const r = (v: number) => 5 + Math.sqrt(v / rmax) * 18;
  const ticks = (max: number) => { const st = [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => max / s <= 5) ?? max / 4; return Array.from({ length: Math.floor(max / st) + 1 }, (_, i) => i * st); };
  const nomes = new Set([...pts].sort((a, b) => b.inv - a.inv).slice(0, W < 560 ? 4 : 6).map((c) => c.camp));
  const ry = isNum(d.ref_roas) ? y(d.ref_roas) : null, rx = x(d.ref_inv);
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="matriz">
      <h2 className="font-display text-xl font-bold tracking-tight">Matriz de decisão</h2>
      <p className="text-sm text-ink-soft">Investimento no período × ROAS sem atípicos. Bolha = receita atribuída. Linha horizontal: {d.ref_tipo} ({fmt(d.ref_roas, "x")}); vertical: gasto mediano.{!d.be && " Sem margem nas Premissas, a linha é a média da conta, não o equilíbrio."}</p>
      <div ref={box} className="relative mt-3" style={{ height: H }}>
        {W > 0 && (
          <svg width={W} height={H} className="block" role="img" aria-label="Campanhas por investimento e ROAS">
            {ry !== null && <rect x={m.l} y={m.t} width={W - m.l - m.r} height={ry - m.t} fill={C.series[2]} opacity={0.06} />}
            {ticks(ymax).map((t) => <g key={`y${t}`}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={C.grid} /><text x={m.l - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill={C.axis}>{t}x</text></g>)}
            {ticks(xmax).filter((_, i, a) => W > 520 || i % 2 === 0 || i === a.length - 1).map((t) => <text key={`x${t}`} x={x(t)} y={H - m.b + 18} textAnchor="middle" fontSize={12} fill={C.axis}>{t >= 1000 ? `R$ ${fmt(t / 1000, "num")} mil` : `R$ ${t}`}</text>)}
            <text x={W - m.r} y={H - 6} textAnchor="end" fontSize={12} fill={C.axis}>investimento →</text>
            {ry !== null && <line x1={m.l} x2={W - m.r} y1={ry} y2={ry} stroke={C.ref} strokeDasharray="5 4" />}
            <line x1={rx} x2={rx} y1={m.t} y2={H - m.b} stroke={C.muted} strokeDasharray="3 4" />
            <g fontSize={12} fill={C.axis} style={{ paintOrder: "stroke", stroke: C.surface, strokeWidth: 4 }}>
              <text x={m.l + 6} y={m.t + 14}>Escalar: retorno alto, pouco gasto</text>
              <text x={W - m.r - 6} y={m.t + 14} textAnchor="end">Proteger: retorno alto, muito gasto</text>
              {ry !== null && <text x={W - m.r - 6} y={H - m.b - 8} textAnchor="end">Corrigir: muito gasto, retorno baixo</text>}
              {ry !== null && <text x={m.l + 6} y={H - m.b - 8}>Testar ou pausar</text>}
            </g>
            {[...pts].sort((a, b) => b.rec - a.rec).map((c) => {
              const cx = x(c.inv), cy = y(c.roas_limpo ?? 0), rr = r(c.rec);
              const sel = foco === c.camp;
              return (
                <g key={c.camp} onMouseEnter={() => setHover(c)} onMouseLeave={() => setHover(null)} onClick={() => onFoco(c.camp)} style={{ cursor: "pointer" }}>
                  <circle cx={cx} cy={cy} r={rr + 6} fill="transparent" />
                  <circle cx={cx} cy={cy} r={rr} fill={(NIVEL[c.nivel] ?? NIVEL.ok).dot} fillOpacity={0.75} stroke={sel ? C.axis : C.surface} strokeWidth={sel ? 2.5 : 2} />
                  {nomes.has(c.camp) && (
                    <text x={cx + (cx > W * 0.72 ? -rr - 4 : rr + 4)} y={cy + 4} textAnchor={cx > W * 0.72 ? "end" : "start"} fontSize={12} fontWeight={600} fill={C.axis}
                      style={{ paintOrder: "stroke", stroke: C.surface, strokeWidth: 4 }}>{c.camp}</text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {hover && W > 0 && (
          <div className="pointer-events-none absolute z-10 w-64 rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(x(hover.inv) + 14, W - 264), top: Math.max(0, Math.min(y(hover.roas_limpo ?? 0) - 20, H - 150)) }}>
            <div className="mb-1 font-semibold">{hover.camp}</div>
            <div className="grid grid-cols-2 gap-x-3 tabnum">
              <span className="text-ink-soft">Investimento</span><span className="text-right">{fmt(hover.inv, "brl")}</span>
              <span className="text-ink-soft">Receita</span><span className="text-right">{fmt(hover.rec, "brl")}</span>
              <span className="text-ink-soft">ROAS limpo</span><span className="text-right">{fmt(hover.roas_limpo, "x")}</span>
              <span className="text-ink-soft">Objetivo</span><span className="text-right">{fmt(hover.obj, "x")}</span>
              <span className="text-ink-soft">Uso do orçamento</span><span className="text-right">{fmt(hover.uso_orc, "pct0")}</span>
            </div>
            <div className="mt-1.5"><Acao c={hover} /></div>
          </div>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        {Object.entries(NIVEL).map(([k, n]) => <span key={k} className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: n.dot }} />{n.label}</span>)}
        <span>· clique numa bolha para abrir a campanha na tabela</span>
      </div>
    </section>
  );
}

function Uso({ v }: { v: number | null }) {
  if (!isNum(v)) return <span className="text-ink-mute">—</span>;
  const c = v >= 0.9 ? "bg-good" : v < 0.6 ? "bg-warn" : "bg-brand";
  return (
    <span className="flex items-center justify-end gap-2" title="Investimento ÷ (orçamento diário × dias ativos)">
      <span className="tabnum">{fmt(v, "pct0")}</span>
      <span className="h-1.5 w-12 overflow-hidden rounded-full bg-line"><span className={`block h-full ${c}`} style={{ width: `${Math.min(1, v) * 100}%` }} /></span>
    </span>
  );
}

function linhaMetricas(m: AdsM & { roas_limpo?: number | null }, ref: number | null, ant?: { roas_limpo?: number | null; inv?: number } | null) {
  const roas = m.roas_limpo ?? m.roas;
  return (
    <>
      <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.inv, "brl")}{ant && <Delta v={rel(m.inv, ant.inv)} bom="neutro" className="ml-1.5" />}</td>
      <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.rec, "brl")}</td>
      <td className={`tabnum whitespace-nowrap px-3 py-2 text-right font-semibold ${isNum(ref) && isNum(roas) && roas < ref ? "text-bad" : ""}`}>{fmt(roas, "x")}{ant && <Delta v={rel(roas, ant.roas_limpo)} className="ml-1.5" />}</td>
      <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.ctr, "pct2")}</td>
      <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.cvr, "pct")}</td>
    </>
  );
}

function Arvore({ d, foco, onFoco }: { d: CampanhasData; foco: string | null; onFoco: (c: string | null) => void }) {
  const C = useChartColors();
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const ref = d.be ?? null;
  useEffect(() => {
    if (!foco) return;
    setAbertos((a) => ({ ...a, [foco]: true }));
    document.getElementById(`camp-${foco}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [foco]);
  const toggle = (k: string) => setAbertos((a) => ({ ...a, [k]: !a[k] }));
  return (
    <section className="rounded-lg border border-line bg-panel" data-testid="arvore">
      <div className="border-b border-line px-4 py-3">
        <h2 className="font-display text-xl font-bold tracking-tight">Grupos, campanhas e espaços</h2>
        <p className="text-sm text-ink-soft">Grupo = marca no nome da campanha; curva entre colchetes. Abra a campanha para ver onde o anúncio aparece (página e posição). A tendência mostra o ROAS de todas as semanas do relatório; o ponto é a última.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-sm">
          <thead>
            <tr className="border-b border-line bg-surface text-left text-xs text-ink-soft">
              <th className="px-4 py-2 font-medium">Grupo › campanha › espaço</th><th className="px-3 py-2 font-medium">Decisão</th>
              <th className="px-3 py-2 text-right font-medium">Investimento</th><th className="px-3 py-2 text-right font-medium">Receita</th>
              <th className="px-3 py-2 text-right font-medium">ROAS limpo</th>
              <th className="px-3 py-2 text-right font-medium">CTR</th><th className="px-3 py-2 text-right font-medium">Conversão</th>
              <th className="px-3 py-2 text-right font-medium">Uso do orçamento</th><th className="px-3 py-2 font-medium">Tendência do ROAS</th>
            </tr>
          </thead>
          <tbody>
            {d.grupos.map((g) => {
              const cs = d.campanhas.filter((c) => c.grupo === g.grupo);
              const gk = `g:${g.grupo}`;
              const aberto = abertos[gk] ?? true;
              return (
                <Fragment key={g.grupo}>
                  <tr className="border-b border-line bg-surface/60">
                    <td className="px-4 py-2 font-semibold">
                      <button type="button" onClick={() => toggle(gk)} aria-expanded={aberto} className="flex items-center gap-2 text-left">
                        <span className="inline-block w-3 text-ink-mute">{aberto ? "▾" : "▸"}</span>{g.grupo}<span className="font-normal text-ink-mute">{g.n} campanha{g.n > 1 ? "s" : ""} · {fmt(g.share_inv, "pct0")} do gasto</span>
                      </button>
                    </td>
                    <td />
                    <td className="tabnum whitespace-nowrap px-3 py-2 text-right font-semibold">{fmt(g.inv, "brl")}</td>
                    <td className="tabnum whitespace-nowrap px-3 py-2 text-right font-semibold">{fmt(g.rec, "brl")}</td>
                    <td className={`tabnum whitespace-nowrap px-3 py-2 text-right font-semibold ${isNum(ref) && isNum(g.roas_limpo) && g.roas_limpo < ref ? "text-bad" : ""}`}>{fmt(g.roas_limpo, "x")}</td>
                    <td colSpan={4} />
                  </tr>
                  {aberto && cs.map((c) => {
                    const ab = abertos[c.camp];
                    const serie = c.serie.map((s) => s.roas);
                    return (
                      <Fragment key={c.camp}>
                        <tr id={`camp-${c.camp}`} className={`border-b border-line/60 hover:bg-surface/50 ${foco === c.camp ? "bg-brand-soft" : ""}`}>
                          <td className="py-2 pl-9 pr-3">
                            <button type="button" onClick={() => { toggle(c.camp); onFoco(c.camp); }} aria-expanded={!!ab} className="flex items-center gap-2 text-left">
                              <span className="inline-block w-3 text-ink-mute">{ab ? "▾" : "▸"}</span>
                              <span className="font-medium">{c.camp}</span>
                              {c.status && c.status !== "Sem status" && <span className="text-xs text-ink-mute">{c.status.toLowerCase()}</span>}
                            </button>
                            <div className="pl-5 text-xs text-ink-mute">objetivo {fmt(c.obj, "x")} · orçamento {fmt(c.orc, "brl")}/dia</div>
                          </td>
                          <td className="px-3 py-2"><Acao c={c} /></td>
                          {linhaMetricas(c, c.be ?? ref, c.anterior)}
                          <td className="px-3 py-2"><Uso v={c.uso_orc} /></td>
                          <td className="w-32 px-3 py-2"><Spark values={serie} stroke={C.muted} dot={C.accent} height={26} /></td>
                        </tr>
                        {ab && (
                          <>
                            <tr className="border-b border-line/60 bg-surface/40">
                              <td colSpan={9} className="py-2 pl-14 pr-4 text-xs text-ink-soft">{c.diag.map((x) => <p key={x.s}>{x.t}</p>)}</td>
                            </tr>
                            {c.espacos.map((e) => (
                              <tr key={e.pagina + e.espaco} className="border-b border-line/60 bg-surface/40 text-ink-soft">
                                <td className="py-1.5 pl-14 pr-3">{e.pagina} · {e.espaco}</td>
                                <td className="px-3 py-1.5 text-xs">{e.inv > 5 && e.vendas === 0 ? <span className="font-medium text-bad">gasta sem vender</span> : ""}</td>
                                {linhaMetricas(e, c.be ?? ref)}
                                <td colSpan={2} className="tabnum px-3 py-1.5 text-xs">{fmt(e.imp, "int")} impr. · {fmt(e.cli, "int")} cliques</td>
                              </tr>
                            ))}
                          </>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Espacos({ es }: { es: Espaco[] }) {
  const mx = Math.max(...es.map((e) => Math.max(e.share_inv ?? 0, e.share_rec ?? 0)), 0.01) * 1.08;
  const pior = es.filter((e) => (e.share_inv ?? 0) > 0.05 && (e.share_inv ?? 0) > 1.5 * (e.share_rec ?? 0));
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="espacos">
      <h2 className="font-display text-xl font-bold tracking-tight">Onde o dinheiro vai e de onde a receita volta</h2>
      <p className="text-sm text-ink-soft">Cada espaço de publicidade: parte do investimento × parte da receita atribuída, no período. Ponto da receita à esquerda do gasto = espaço que custa mais do que devolve.</p>
      <div className="mt-3 flex flex-wrap gap-x-4 text-xs text-ink-soft">
        <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full border-2 border-ink-soft bg-panel" />% do investimento</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full bg-accent" />% da receita</span>
      </div>
      <div className="mt-2 space-y-1">
        {es.filter((e) => (e.share_inv ?? 0) >= 0.002 || e.rec > 0).map((e) => {
          const a = ((e.share_inv ?? 0) / mx) * 100, b = ((e.share_rec ?? 0) / mx) * 100;
          const ruim = pior.includes(e);
          return (
            <div key={e.pagina + e.espaco} className="grid grid-cols-1 items-center gap-x-4 gap-y-1 border-b border-line/60 py-2 md:grid-cols-[14rem_minmax(0,1fr)_auto]">
              <div className="text-sm"><span className="font-medium">{e.espaco}</span> <span className="text-ink-mute">· {e.pagina}</span></div>
              <div className="relative h-5" aria-label={`${fmt(e.share_inv, "pct")} do investimento, ${fmt(e.share_rec, "pct")} da receita`}>
                <div className="absolute left-0 right-0 top-1/2 h-px bg-line" />
                <div className={`absolute top-1/2 h-[3px] -translate-y-1/2 ${b < a ? "bg-bad" : "bg-good"}`} style={{ left: `${Math.min(a, b)}%`, width: `${Math.abs(a - b)}%` }} />
                <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-soft bg-panel" style={{ left: `${a}%` }} />
                <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" style={{ left: `${b}%` }} />
              </div>
              <div className="tabnum whitespace-nowrap text-xs text-ink-soft md:text-right">
                gasto {fmt(e.share_inv, "pct")} · receita {fmt(e.share_rec, "pct")} · ROAS <b className={ruim ? "text-bad" : "text-ink"}>{fmt(e.roas, "x")}</b> · CTR {fmt(e.ctr, "pct2")}
              </div>
            </div>
          );
        })}
      </div>
      {pior.length > 0 && (
        <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm">
          {pior.map((e) => `${e.espaco} (${e.pagina})`).join(" e ")} {pior.length > 1 ? "levam" : "leva"} {fmt(pior.reduce((s, e) => s + (e.share_inv ?? 0), 0), "pct0")} do investimento e {pior.length > 1 ? "devolvem" : "devolve"} {fmt(pior.reduce((s, e) => s + (e.share_rec ?? 0), 0), "pct0")} da receita.
          O Mercado Ads não deixa escolher o espaço por campanha; o controle é indireto: ROAS objetivo mais alto tira a campanha dos leilões mais caros.
        </p>
      )}
    </section>
  );
}

export default function CampaignsView({ d, onJanela }: { d: CampanhasData; onJanela: (de: string, ate: string) => void }) {
  const [foco, setFoco] = useState<string | null>(null);
  const semanal: ChartBlock = useMemo(() => ({
    type: "chart", title: "Semana a semana: investimento e ROAS", kind: "combo", x: "label", xfmt: "text", height: 280, stacked: false, refs: [],
    data: d.semanas.map((s) => ({ label: fmtDate(s.de).slice(0, 5), inv: s.inv, roas: s.roas })),
    series: [{ key: "inv", label: "Investimento", fmt: "brl", kind: "bar" }, { key: "roas", label: "ROAS atribuído", fmt: "x", kind: "line", axis: "right" }],
    yfmt: "brl", y2fmt: "x", note: "Todas as semanas do relatório; o período escolhido é o das últimas barras.",
  }), [d.semanas]);
  return (
    <div className="space-y-4" data-testid="campanhas">
      <Periodo d={d} onJanela={onJanela} />
      <FunilAds d={d} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Matriz d={d} foco={foco} onFoco={setFoco} />
        <Sinais d={d} />
      </div>
      <Arvore d={d} foco={foco} onFoco={setFoco} />
      <Espacos es={d.espacos} />
      <FunilConta d={d} />
      <Chart b={semanal} />
    </div>
  );
}
