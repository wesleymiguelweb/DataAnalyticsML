import { useEffect, useMemo, useRef, useState } from "react";
import { fmt, fmtDate, isNum } from "../format";
import { useChartColors } from "../theme";
import type { Anuncio, ProdutosData } from "../types";
import { Etapa, Taxa } from "./CampaignsView";

const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const SEGCOR: Record<string, { dot: string; chip: string }> = {
  inativa: { dot: "#dc3c3d", chip: "border-bad/40 bg-bad-soft text-bad" },
  vitrine: { dot: "#f2a600", chip: "border-warn/40 bg-warn-soft text-warn" },
  joia: { dot: "#0aac23", chip: "border-good/40 bg-good-soft text-good" },
  estrela: { dot: "#257de0", chip: "border-brand/40 bg-brand-soft text-brand" },
  media: { dot: "#9aa5bd", chip: "border-line bg-surface text-ink-soft" },
  fraco: { dot: "#6c7aa3", chip: "border-line bg-surface text-ink-mute" },
};

function Chip({ a }: { a: Anuncio }) {
  return <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-medium ${(SEGCOR[a.seg] ?? SEGCOR.media).chip}`}>{a.seg_nome}</span>;
}

/** Conversão do anúncio contra a da faixa de preço: barra até 2× a referência, traço na referência. */
function ConvBar({ a }: { a: Anuncio }) {
  if (!isNum(a.ref) || !isNum(a.conv)) return <span className="text-xs text-ink-mute">{fmt(a.conv, "pct2")}</span>;
  const idx = a.conv / a.ref;
  return (
    <span className="flex items-center gap-2" title={`Conversão ${fmt(a.conv, "pct2")}; faixa ${fmt(a.ref, "pct2")}; intervalo ${fmt(a.lo, "pct2")} a ${fmt(a.hi, "pct2")}`}>
      <span className="relative h-2 w-20 rounded-full bg-line">
        <span className={`absolute inset-y-0 left-0 rounded-full ${idx >= 1 ? "bg-good" : "bg-warn"}`} style={{ width: `${Math.min(1, idx / 2) * 100}%` }} />
        <span className="absolute -bottom-0.5 -top-0.5 left-1/2 w-px bg-ink" />
      </span>
      <span className="tabnum whitespace-nowrap text-xs">{fmt(a.conv, "pct2")}</span>
    </span>
  );
}

function Mapa({ d, filtro, onSeg }: { d: ProdutosData; filtro: string | null; onSeg: (s: string | null) => void }) {
  const C = useChartColors();
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(0);
  const [hover, setHover] = useState<Anuncio | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = d.anuncios.filter((a) => a.vis >= d.min_vis && isNum(a.ref) && isNum(a.conv) && a.seg !== "inativa");
  const H = 360, m = { l: 48, r: 14, t: 14, b: 36 };
  const xmin = Math.log10(d.min_vis), xmax = Math.log10(Math.max(...pts.map((a) => a.vis), 100) * 1.2);
  const ymax = 3;
  const x = (v: number) => m.l + ((Math.log10(v) - xmin) / (xmax - xmin)) * (W - m.l - m.r);
  const y = (v: number) => H - m.b - (Math.min(v, ymax) / ymax) * (H - m.t - m.b);
  const xt = [30, 100, 300, 1000, 3000, 10000].filter((t) => Math.log10(t) <= xmax);
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="mapa">
      <h2 className="font-display text-xl font-bold tracking-tight">Mapa dos anúncios</h2>
      <p className="text-sm text-ink-soft">Visitas no período × conversão comparada à da mesma faixa de preço (1x = igual à faixa). Anúncios com {d.min_vis}+ visitas.</p>
      <div ref={box} className="relative mt-3" style={{ height: H }}>
        {W > 0 && (
          <svg width={W} height={H} className="block" role="img" aria-label="Anúncios por visitas e conversão relativa">
            {[0, 1, 2, 3].map((t) => <g key={t}><line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} stroke={t === 1 ? C.axis : C.grid} strokeDasharray={t === 1 ? "4 4" : undefined} /><text x={m.l - 8} y={y(t) + 4} textAnchor="end" fontSize={12} fill={C.axis}>{t}x</text></g>)}
            {xt.map((t) => <text key={t} x={x(t)} y={H - m.b + 18} textAnchor="middle" fontSize={12} fill={C.axis}>{t >= 1000 ? `${t / 1000} mil` : t}</text>)}
            <text x={W - m.r} y={H - 4} textAnchor="end" fontSize={12} fill={C.axis}>visitas (escala log) →</text>
            <line x1={x(d.vis_ref)} x2={x(d.vis_ref)} y1={m.t} y2={H - m.b} stroke={C.muted} strokeDasharray="3 4" />
            <g fontSize={12} fill={C.axis} style={{ paintOrder: "stroke", stroke: C.surface, strokeWidth: 4 }}>
              <text x={m.l + 6} y={m.t + 12}>Converte bem, pouca visita</text>
              <text x={W - m.r - 6} y={m.t + 12} textAnchor="end">Vende e tem visita</text>
              <text x={W - m.r - 6} y={H - m.b - 8} textAnchor="end">Muita visita, pouca venda</text>
            </g>
            {pts.map((a) => {
              const on = !filtro || filtro === a.seg;
              return (
                <circle key={a.id} cx={x(a.vis)} cy={y((a.conv ?? 0) / (a.ref ?? 1))} r={on ? 4.5 : 3} fill={(SEGCOR[a.seg] ?? SEGCOR.media).dot} fillOpacity={on ? 0.85 : 0.15}
                  stroke={C.surface} strokeWidth={1} onMouseEnter={() => setHover(a)} onMouseLeave={() => setHover(null)} onClick={() => onSeg(a.seg)} style={{ cursor: "pointer" }} />
              );
            })}
          </svg>
        )}
        {hover && W > 0 && (
          <div className="pointer-events-none absolute z-10 w-72 rounded-md border border-line bg-panel px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(x(hover.vis) + 12, W - 290), top: Math.max(0, Math.min(y((hover.conv ?? 0) / (hover.ref ?? 1)) - 20, H - 140)) }}>
            <div className="mb-1 line-clamp-2 font-semibold">{hover.titulo}</div>
            <div className="grid grid-cols-2 gap-x-3 tabnum">
              <span className="text-ink-soft">Visitas</span><span className="text-right">{fmt(hover.vis, "int")}</span>
              <span className="text-ink-soft">Vendas</span><span className="text-right">{fmt(hover.vendas, "int")}</span>
              <span className="text-ink-soft">Conversão</span><span className="text-right">{fmt(hover.conv, "pct2")}</span>
              <span className="text-ink-soft">Faixa de preço</span><span className="text-right">{fmt(hover.ref, "pct2")}</span>
            </div>
            <div className="mt-1.5"><Chip a={hover} /></div>
          </div>
        )}
      </div>
    </section>
  );
}

const POR_PAGINA = 40;

function Lista({ d, filtro, onSeg }: { d: ProdutosData; filtro: string | null; onSeg: (s: string | null) => void }) {
  const [q, setQ] = useState("");
  const [marca, setMarca] = useState("");
  const [ordem, setOrdem] = useState<"potencial" | "vis" | "rec" | "conv">("potencial");
  const [pag, setPag] = useState(0);
  useEffect(() => setPag(0), [q, marca, filtro, ordem]);
  const rows = useMemo(() => {
    const t = norm(q).split(/\s+/).filter(Boolean);
    return d.anuncios
      .filter((a) => (!filtro || a.seg === filtro) && (!marca || a.marca === marca) && (!t.length || t.every((w) => norm(a.titulo).includes(w) || a.id === q.trim())))
      .sort((a, b) => (ordem === "conv" ? (b.conv ?? 0) - (a.conv ?? 0) : (b[ordem] as number) - (a[ordem] as number)));
  }, [d.anuncios, q, marca, filtro, ordem]);
  const vis = rows.slice(pag * POR_PAGINA, (pag + 1) * POR_PAGINA);
  const maxV = Math.max(...rows.map((a) => a.vis), 1);
  return (
    <section className="rounded-lg border border-line bg-panel" data-testid="lista">
      <div className="space-y-3 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight">Funil de cada anúncio</h2>
          <span className="text-sm text-ink-soft">{fmt(rows.length, "int")} anúncios{filtro ? " neste grupo" : ""}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="pr-q" className="sr-only">Buscar</label>
          <input id="pr-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por palavra do título ou ID" className="min-w-[14rem] flex-1 rounded-md border border-line bg-panel px-2.5 py-2 text-base" />
          <label htmlFor="pr-marca" className="sr-only">Marca</label>
          <select id="pr-marca" value={marca} onChange={(e) => setMarca(e.target.value)} className="rounded-md border border-line bg-panel px-2.5 py-2 text-sm">
            <option value="">Todas as marcas</option>{d.marcas.map((m) => <option key={m.marca} value={m.marca}>{m.marca}</option>)}
          </select>
          <label htmlFor="pr-ordem" className="sr-only">Ordenar</label>
          <select id="pr-ordem" value={ordem} onChange={(e) => setOrdem(e.target.value as typeof ordem)} className="rounded-md border border-line bg-panel px-2.5 py-2 text-sm">
            <option value="potencial">Maior potencial</option><option value="vis">Mais visitas</option><option value="rec">Mais receita</option><option value="conv">Maior conversão</option>
          </select>
          {filtro && <button type="button" onClick={() => onSeg(null)} className="rounded-md border border-line px-2.5 py-2 text-sm text-ink-soft hover:bg-surface">Ver todos ✕</button>}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[980px] text-sm">
          <thead><tr className="border-b border-line bg-surface text-left text-xs text-ink-soft">
            <th className="px-4 py-2 font-medium">Anúncio</th><th className="px-3 py-2 font-medium">Visitas › vendas</th>
            <th className="px-3 py-2 font-medium">Conversão vs. faixa</th><th className="px-3 py-2 text-right font-medium">Receita</th>
            <th className="px-3 py-2 text-right font-medium">Potencial/mês</th><th className="px-3 py-2 font-medium">O que fazer</th>
          </tr></thead>
          <tbody>
            {vis.map((a) => (
              <tr key={a.id} className="border-b border-line/60 align-top last:border-0 hover:bg-surface/50">
                <td className="max-w-[22rem] px-4 py-2">
                  <div className="line-clamp-2 font-medium">{a.titulo}</div>
                  <div className="text-xs text-ink-mute">{a.id} · {a.marca}{a.status === "Inativa" ? " · inativa" : ""}{isNum(a.preco) ? ` · ${fmt(a.preco, "brl")}/un.` : ""}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5"><span className="h-2 rounded-sm bg-brand/50" style={{ width: `${Math.max(2, (a.vis / maxV) * 6)}rem` }} /><span className="tabnum whitespace-nowrap text-xs">{fmt(a.vis, "int")}</span></div>
                  <div className="mt-1 flex items-center gap-1.5"><span className="h-2 rounded-sm bg-accent" style={{ width: `${Math.max(0.15, (a.vendas / maxV) * 6)}rem` }} /><span className="tabnum whitespace-nowrap text-xs">{fmt(a.vendas, "int")} {a.vendas === 1 ? "venda" : "vendas"} · {fmt(a.comp, "int")} {a.comp === 1 ? "comprador" : "compradores"}</span></div>
                </td>
                <td className="px-3 py-2"><ConvBar a={a} /></td>
                <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(a.rec, "brl")}</td>
                <td className="tabnum whitespace-nowrap px-3 py-2 text-right font-semibold">{a.potencial > 0 ? fmt(a.potencial, "brl") : <span className="font-normal text-ink-mute">—</span>}</td>
                <td className="px-3 py-2"><Chip a={a} /><div className="mt-1 text-xs text-ink-soft">{a.acao}</div>{a.flags.length > 0 && <div className="text-xs text-warn">{a.flags.join(" · ")}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > POR_PAGINA && (
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-sm">
          <button type="button" disabled={pag === 0} onClick={() => setPag(pag - 1)} className="rounded-md border border-line px-3 py-1.5 disabled:opacity-40">Anteriores</button>
          <span className="text-ink-soft">{pag * POR_PAGINA + 1}–{Math.min(rows.length, (pag + 1) * POR_PAGINA)} de {fmt(rows.length, "int")}</span>
          <button type="button" disabled={(pag + 1) * POR_PAGINA >= rows.length} onClick={() => setPag(pag + 1)} className="rounded-md border border-line px-3 py-1.5 disabled:opacity-40">Próximos</button>
        </div>
      )}
    </section>
  );
}

export default function ProductsView({ d }: { d: ProdutosData }) {
  const [filtro, setFiltro] = useState<string | null>(null);
  const t = d.tot;
  const segs = d.segmentos.filter((s) => s.n > 0);
  const pot = segs.reduce((a, s) => a + s.potencial, 0);
  const inat = segs.find((s) => s.seg === "inativa");
  const escolher = (s: string | null) => { setFiltro(s); if (s) document.getElementById("pr-lista")?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  return (
    <div className="space-y-4" data-testid="produtos">
      <p className="max-w-4xl font-display text-[clamp(1.15rem,1.8vw,1.45rem)] font-bold leading-snug tracking-tight">
        {fmt(pot, "brl")} por mês em oportunidades nos anúncios{inat && inat.potencial > 0 ? <>, dos quais <span className="text-bad">{fmt(inat.potencial, "brl")}</span> em {inat.n} anúncios que venderam e estão inativos</> : ""}.
      </p>
      <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="funil-produtos">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-xl font-bold tracking-tight">Funil dos anúncios</h2>
          <span className="text-sm text-ink-soft">{fmtDate(d.de)} a {fmtDate(d.ate)}</span>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-y-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-x-2">
          <Etapa label="Visitas únicas" v={t.vis} ant={null} f="int" />
          <div className="hidden lg:flex"><Taxa label="Visita › comprador" v={t.conv_comp} ant={null} /></div>
          <Etapa label="Compradores" v={t.comp} ant={null} f="int" />
          <div className="hidden lg:flex"><Taxa label="Pedidos por comprador" v={t.comp ? t.vendas / t.comp : null} ant={null} f="num2" /></div>
          <Etapa label="Vendas" v={t.vendas} ant={null} f="int" />
          <div className="hidden lg:flex"><Taxa label="Ticket" v={t.ticket} ant={null} f="brl" /></div>
          <Etapa label="Receita" v={t.rec} ant={null} f="brl" />
        </div>
        <div className="mt-5 grid gap-6 border-t border-line pt-4 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold">Conversão por faixa de preço</h3>
            <p className="text-xs text-ink-mute">É a referência de cada anúncio: comparar item de R$ 30 com câmera de R$ 1.000 aponta problema que não existe.</p>
            <div className="mt-2 space-y-1.5">
              {d.faixas.map((f) => {
                const mx = Math.max(...d.faixas.map((x) => x.conv ?? 0), 0.0001);
                return (
                  <div key={f.faixa} className="grid grid-cols-[8.5rem_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                    <span>{f.nome}</span>
                    <span className="h-3 rounded-sm bg-brand/60" style={{ width: `${((f.conv ?? 0) / mx) * 100}%` }} />
                    <span className="tabnum whitespace-nowrap text-xs text-ink-soft">{fmt(f.conv, "pct2")} · {f.n} anúncios</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Concentração</h3>
            <p className="mt-1 text-sm"><b>{d.conc.n50}</b> anúncios fazem metade da receita e <b>{d.conc.n80}</b> fazem 80%. Os 10 maiores somam {fmt(d.conc.top10, "pct0")}.</p>
            <p className="mt-1 text-sm text-ink-soft">{fmt(d.conc.com_venda, "int")} de {fmt(d.conc.total, "int")} anúncios venderam no período; {fmt(d.conc.sem_visita, "int")} não tiveram nenhuma visita; {fmt(d.poucos, "int")} tiveram menos de {d.min_vis} visitas, pouco para julgar a conversão.</p>
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" role="list" aria-label="Grupos de anúncios">
        {segs.map((s) => (
          <button key={s.seg} type="button" role="listitem" onClick={() => escolher(filtro === s.seg ? null : s.seg)} aria-pressed={filtro === s.seg}
            className={`flex flex-col rounded-lg border bg-panel p-3 text-left transition-colors ${filtro === s.seg ? "border-brand ring-1 ring-brand" : "border-line hover:border-ink-mute/60"}`}>
            <span className="flex items-center gap-2 text-sm font-semibold"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: (SEGCOR[s.seg] ?? SEGCOR.media).dot }} />{s.nome}</span>
            <span className="mt-1 font-display text-2xl font-bold">{s.potencial > 0 ? fmt(s.potencial, "brl") : fmt(s.n, "int")}</span>
            <span className="text-xs text-ink-soft">{s.potencial > 0 ? `por mês · ${s.n} anúncios` : `anúncios · ${fmt(s.share_vis, "pct0")} das visitas`}</span>
            <span className="mt-auto pt-2 text-xs text-ink">{s.acao}</span>
          </button>
        ))}
      </div>

      <Mapa d={d} filtro={filtro} onSeg={escolher} />
      <div id="pr-lista"><Lista d={d} filtro={filtro} onSeg={setFiltro} /></div>
    </div>
  );
}
