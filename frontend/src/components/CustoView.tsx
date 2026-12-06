import { useEffect, useMemo, useRef, useState } from "react";
import { custoBusca, custoCalc, setElo } from "../api";
import { fmt, isNum } from "../format";
import type { CustoAresta, CustoBusca, CustoItem, CustoNo, CustoResultado, CustosExtra, Origem, Section, TableBlock } from "../types";
import OrigemChip, { Legenda } from "./Origem";
import Sections from "./Sections";

type Modo = "codigo" | "manual";
type Sel = { ean: string; desc: string };
type Campos = {
  S: string; T: string; acrescimo: string; imp: string; op: string; mkt: string; contrib: string; fre: string; emb: string;
  tipo: "" | "classico" | "premium"; comissao_pct: string; custo_ml: string; outros: string; prov: "" | "sim" | "nao";
  parcela_pct: string; conv_min_pct: string; ads_venda: string;
};
const VAZIO: Campos = {
  S: "", T: "", acrescimo: "", imp: "", op: "", mkt: "", contrib: "", fre: "", emb: "", tipo: "", comissao_pct: "", custo_ml: "", outros: "", prov: "",
  parcela_pct: "", conv_min_pct: "", ads_venda: "",
};
const PCT_K = [["imp", "Impostos"], ["op", "Operação"], ["mkt", "Marketplaces"], ["contrib", "Contribuição"], ["fre", "Frete"], ["emb", "Embalagem"]] as const;

// guarda a conta ao trocar de aba
let memoria: { campos: Campos; sel: Sel | null; modo: Modo } | null = null;

const txt = (n: number | null | undefined, casas = 2) => (isNum(n) ? String(Math.round(n * 10 ** casas) / 10 ** casas).replace(".", ",") : "");
function num(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(x) ? x : null;
}

function corpo(c: Campos, modo: Modo, sel: Sel | null): Record<string, unknown> | null {
  const b: Record<string, unknown> = {};
  const put = (k: string, s: string) => { const v = num(s); if (v !== null) b[k] = v; };
  if (modo === "codigo") {
    if (!sel) return null;
    b.codigo = sel.ean;
    put("S", c.S);
  } else {
    if (num(c.S) === null && num(c.T) === null) return null;
    put("S", c.S);
    put("T", c.T);
  }
  put("acrescimo", c.acrescimo);
  const pcts: Record<string, number> = {};
  for (const [k] of PCT_K) { const v = num(c[k]); if (v !== null) pcts[k] = v; }
  if (Object.keys(pcts).length) b.pcts = pcts;
  if (c.tipo) b.tipo = c.tipo;
  put("comissao_pct", c.comissao_pct);
  put("custo_ml", c.custo_ml);
  put("outros", c.outros);
  if (c.prov) b.prov = c.prov;
  put("parcela_pct", c.parcela_pct);
  put("conv_min_pct", c.conv_min_pct);
  put("ads_venda", c.ads_venda);
  return b;
}

/** De onde vem cada número da conta: símbolo e texto juntos, nunca só cor. */
const FONTE: Record<string, { s: string; t: string; warn?: boolean }> = {
  tabela: { s: "●", t: "da tabela" },
  digitado: { s: "■", t: "digitado por você" },
  informado: { s: "■", t: "sua premissa" },
  medido: { s: "●", t: "medido nos relatórios" },
  "código": { s: "●", t: "medido neste código" },
  calculado: { s: "◆", t: "calculado" },
  "padrão": { s: "■", t: "padrão provisório", warn: true },
  ausente: { s: "■", t: "padrão provisório", warn: true },
};
function Fonte({ f, className = "" }: { f?: string | null; className?: string }) {
  const x = FONTE[f ?? ""] ?? FONTE["padrão"];
  return <span className={`whitespace-nowrap text-[11px] ${x.warn ? "font-semibold text-warn" : "text-ink-mute"} ${className}`}><span aria-hidden="true">{x.s} </span>{x.t}</span>;
}

const field = "w-full rounded-md border border-line bg-panel px-2.5 py-2 text-sm tabnum hover:border-ink-mute/60 focus:border-brand";

function Campo({ id, label, value, onChange, unidade, placeholder, fonte, falta }: {
  id: string; label: string; value: string; onChange: (v: string) => void; unidade: "R$" | "%"; placeholder?: string; fonte?: string | null; falta?: boolean;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="block truncate text-xs font-medium text-ink-soft">{label}</span>
      <span className="relative mt-1 block">
        {unidade === "R$" && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-mute">R$</span>}
        <input id={id} inputMode="decimal" autoComplete="off" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
          className={`${field} ${unidade === "R$" ? "pl-8" : "pr-6"} ${falta ? "border-warn" : ""}`} />
        {unidade === "%" && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-mute">%</span>}
      </span>
      {fonte !== undefined && <span className="mt-0.5 block"><Fonte f={fonte} /></span>}
    </label>
  );
}

function Figura({ label, value, note, fonte, tone }: { label: string; value: string; note?: string; fonte?: string | null; tone?: "bad" }) {
  return (
    <div className="min-w-0 rounded-md border border-line bg-surface/60 p-3">
      <div className="text-xs font-medium text-ink-soft">{label}</div>
      <div className={`whitespace-nowrap font-display text-[1.375rem] font-bold leading-tight tracking-tight ${tone === "bad" ? "text-bad" : ""}`}>{value}</div>
      {note && <div className="text-xs text-ink-soft">{note}</div>}
      {fonte !== undefined && <Fonte f={fonte} />}
    </div>
  );
}

const TOM: Record<string, string> = { ok: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", alto: "bg-bad-soft text-bad" };
function Situacao({ texto, tom }: { texto: string; tom: string }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${TOM[tom] ?? "bg-brand-soft text-brand-dark"}`}>{texto}</span>;
}

/** Conta completa de um item: de onde vem o equilíbrio, para onde vai o varejo e o que isso permite gastar em Ads. */
function Resultado({ r, item }: { r: CustoResultado; item?: CustoItem }) {
  if (!r.ok) {
    return <div className="rounded-md border border-warn/40 bg-warn-soft p-3 text-sm" role="status">{r.avisos.join(" ")}</div>;
  }
  const f = r.fontes ?? {};
  const eq = r.equilibrio ?? 0;
  const tipoNome = r.tipo === "classico" ? "Clássico" : "Premium";
  const ads = r.ads;
  const confere = isNum(r.liquido_planilha) && isNum(r.liquido) ? Math.abs(r.liquido - r.liquido_planilha) <= 0.005 : null;
  const linhasEq: { k: string; rotulo: string; v: number; sinal: "+" | "−"; fonte: string; nota?: string }[] = [
    { k: "A", rotulo: "Repasse do canal (acréscimo sobre o varejo)", v: r.canal?.repasse ?? 0, sinal: "+", fonte: f.acrescimo ?? "tabela" },
    { k: "res", rotulo: "Reserva da tabela para o ML (marketplaces + frete sobre S)", v: r.canal?.reserva ?? 0, sinal: "+", fonte: f.prov ?? "padrão", nota: (r.prov ?? 0) > 0 ? undefined : "não considerada" },
    { k: "com", rotulo: `Comissão ${tipoNome} (${fmt(r.comissao, "pct")} do preço final)`, v: r.canal?.comissao_rs ?? 0, sinal: "−", fonte: f.comissao ?? "padrão" },
    { k: "ml", rotulo: "Frete e custo fixo do ML", v: r.canal?.ml ?? 0, sinal: "−", fonte: f.ml ?? "padrão" },
    { k: "out", rotulo: "Outros custos por venda", v: r.canal?.outros ?? 0, sinal: "−", fonte: f.outros ?? "padrão" },
  ];
  return (
    <div className="space-y-4" aria-live="polite" data-testid="custo-resultado">
      {r.item && (r.item.sku_marca || r.item.ean_marca) && (
        <div className="text-xs text-ink-soft">Códigos da marca: {[r.item.ean_marca && `EAN ${r.item.ean_marca}`, r.item.sku_marca && `SKU ${r.item.sku_marca}`].filter(Boolean).join(" · ")}</div>
      )}
      {!!r.avisos.length && (
        <ul className="space-y-1">
          {r.avisos.map((a, i) => <li key={i} className="rounded-md border border-warn/40 bg-warn-soft px-3 py-1.5 text-xs"><span aria-hidden="true">▲ </span>{a}</li>)}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Figura label="Preço final no anúncio" value={fmt(r.T, "brl")} note={`varejo ${fmt(r.S, "brl")} + ${fmt(r.A, "brl")} do canal`} fonte={f.S === "tabela" ? "tabela" : "digitado"} />
        <Figura label="Líquido que paga o produto" value={fmt(r.liquido, "brl")} note={`${fmt(r.liquido_pct, "pct")} do varejo; não é a margem real`} fonte="calculado" tone={(r.liquido ?? 0) <= 0 ? "bad" : undefined} />
        <Figura label="Equilíbrio de Ads por venda" value={fmt(eq, "brl")} note={`ACOS ${fmt(r.acos_eq, "pct")} · ROAS ${isNum(r.roas_eq) ? fmt(r.roas_eq, "x") : "—"}`} fonte={(r.provisorio?.length ?? 0) > 0 ? "padrão" : "calculado"} tone={eq <= 0 ? "bad" : undefined} />
        <Figura label="Objetivo de Ads por venda" value={fmt(r.teto, "brl")} note={`${fmt(r.parcela, "pct0")} do equilíbrio · ACOS ${fmt(r.acos_obj, "pct")} · ROAS ${isNum(r.roas_obj) ? fmt(r.roas_obj, "x") : "—"}`} fonte={f.parcela ?? "padrão"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-1 text-sm font-semibold">De onde vem o equilíbrio</h4>
          <table className="w-full text-sm">
            <tbody>
              {linhasEq.map((l) => (
                <tr key={l.k} className="border-b border-line/60 align-top">
                  <td className="py-1.5 pr-2">{l.rotulo}<div><Fonte f={l.fonte} />{l.nota && <span className="ml-2 text-[11px] text-ink-mute">{l.nota}</span>}</div></td>
                  <td className={`tabnum whitespace-nowrap py-1.5 text-right ${l.v === 0 ? "text-ink-mute" : ""}`}>{l.sinal === "+" ? "+" : "−"}{fmt(l.v, "brl")}</td>
                </tr>
              ))}
              <tr><td className="py-1.5 font-semibold">= Equilíbrio por venda</td><td className={`tabnum whitespace-nowrap py-1.5 text-right font-bold ${eq <= 0 ? "text-bad" : ""}`}>{fmt(eq, "brl")}</td></tr>
            </tbody>
          </table>
          <p className="mt-1 text-xs text-ink-soft">É o máximo de Ads por venda que o canal sustenta antes de a venda deixar de pagar o que o ML cobra. Acima disso, cada venda via Ads custa mais do que o repasse cobre.</p>
        </div>
        <div>
          <h4 className="mb-1 text-sm font-semibold">Para onde vai o varejo (S)</h4>
          <table className="w-full text-sm">
            <tbody>
              {(r.linhas ?? []).map((l) => (
                <tr key={l.k} className="border-b border-line/60">
                  <td className="py-1.5">{l.rotulo.replace(/\s*\(.*\)$/, "")}</td>
                  <td className="tabnum py-1.5 text-right text-ink-mute">{fmt(l.pct, "pct")}</td>
                  <td className="tabnum whitespace-nowrap py-1.5 text-right">−{fmt(l.valor, "brl")}</td>
                </tr>
              ))}
              <tr><td className="py-1.5 font-semibold">Líquido para o produto</td><td className="tabnum py-1.5 text-right text-ink-mute">{fmt(r.liquido_pct, "pct")}</td><td className="tabnum whitespace-nowrap py-1.5 text-right font-bold">{fmt(r.liquido, "brl")}</td></tr>
            </tbody>
          </table>
          <p className="mt-1 text-xs text-ink-soft">
            Percentuais <Fonte f={f.pcts} />.
            {confere === true && <> <span aria-hidden="true">● </span>Confere com a coluna K da tabela.</>}
            {confere === false && <span className="font-semibold text-warn"> <span aria-hidden="true">▲ </span>Difere da coluna K da tabela ({fmt(r.liquido_planilha, "brl")}).</span>}
          </p>
        </div>
      </div>

      <div className="rounded-md border border-line p-3">
        <h4 className="text-sm font-semibold">{f.ads === "código" ? "O Ads deste código contra o equilíbrio" : f.ads === "digitado" ? "O custo de Ads que você digitou contra o equilíbrio" : "O Ads de referência contra o equilíbrio"}</h4>
        {ads?.referencia && isNum(ads.valor) && (
          <p className="mt-0.5 text-xs text-ink-soft"><span aria-hidden="true">■ </span>Média de campanhas com ticket parecido, não deste produto: serve para dimensionar, não para julgar o item.</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div>
            <div className="text-xs text-ink-soft">Custo de Ads por venda</div>
            <div className="tabnum font-bold">{isNum(ads?.valor) ? fmt(ads?.valor, "brl") : "—"}</div>
            <Fonte f={f.ads} />
          </div>
          {isNum(ads?.sobra) && (
            <div>
              <div className="text-xs text-ink-soft">{(ads?.sobra ?? 0) >= 0 ? "Folga até o equilíbrio" : "Acima do equilíbrio em"}</div>
              <div className={`tabnum font-bold ${(ads?.sobra ?? 0) < 0 ? "text-bad" : ""}`}>{fmt(Math.abs(ads?.sobra ?? 0), "brl")}</div>
            </div>
          )}
          <div className="self-center">{ads && <Situacao texto={ads.referencia ? `Referência: ${ads.situacao.charAt(0).toLowerCase()}${ads.situacao.slice(1)}` : ads.situacao} tom={ads.referencia ? "info" : ads.tom} />}</div>
          <div>
            <div className="text-xs text-ink-soft">CPC máximo ({fmt(r.conv_min, "pct0")} de conversão)</div>
            <div className="tabnum font-bold">{fmt(r.cpc_eq_min, "brl")}</div>
            {isNum(r.cpc_eq_ref) && <div className="text-[11px] text-ink-mute">{fmt(r.cpc_eq_ref, "brl")} com a conversão medida</div>}
          </div>
          {isNum(r.cliques_teste) && (
            <div>
              <div className="text-xs text-ink-soft">Cliques para um teste justo</div>
              <div className="tabnum font-bold">{fmt(r.cliques_teste, "int")}</div>
              <div className="text-[11px] text-ink-mute">95% de ver ao menos 1 venda</div>
            </div>
          )}
        </div>
        {item && item.n > 0 && (
          <p className="mt-3 rounded-md bg-surface px-3 py-2 text-sm" data-testid="ads-codigo">
            <span aria-hidden="true">● </span>
            <b>Neste código</b>: {fmt(item.inv, "brl")} em {item.n} {item.n === 1 ? "anúncio ligado" : "anúncios ligados"}, {fmt(item.vendas, "int")} vendas
            {isNum(item.cps) ? <> · custo por venda <b>{fmt(item.cps, "brl")}</b></> : " · sem venda no período"}.
          </p>
        )}
        {item && item.n === 0 && (
          <p className="mt-3 text-xs text-ink-soft"><span aria-hidden="true">■ </span>Nenhum anúncio de Ads está ligado a este código. Para medir o custo deste produto, ligue um anúncio em “Ligar anúncios à tabela”.</p>
        )}
      </div>
      {r.preco_zero && <p className="text-xs text-ink-soft"><span aria-hidden="true">◆ </span>{r.preco_zero.texto}</p>}
    </div>
  );
}

export default function CustoView({ d, sections, ver, loading, onChange, onPremissas, go }: {
  d: CustosExtra; sections: Section[]; ver: string; loading: boolean; onChange: () => void; onPremissas: () => void; go: (t: string) => void;
}) {
  const m = d.modelo;
  const [modo, setModo] = useState<Modo>(memoria?.modo ?? (d.tem_tabela ? "codigo" : "manual"));
  const [sel, setSel] = useState<Sel | null>(memoria?.sel ?? null);
  const [c, setC] = useState<Campos>(memoria?.campos ?? VAZIO);
  const [q, setQ] = useState("");
  const [achados, setAchados] = useState<CustoBusca[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [r, setR] = useState<CustoResultado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [calc, setCalc] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reqCalc = useRef(0);
  const reqBusca = useRef(0);
  const set = (k: keyof Campos) => (v: string) => setC((o) => ({ ...o, [k]: v }));
  useEffect(() => { memoria = { campos: c, sel, modo }; }, [c, sel, modo]);

  // conta ao vivo: cada tecla recalcula (o cálculo é leve) e respostas antigas são descartadas
  useEffect(() => {
    const b = corpo(c, modo, sel);
    if (!b) { setR(null); setErro(null); return; }
    const id = ++reqCalc.current;
    const t = window.setTimeout(() => {
      setCalc(true);
      custoCalc(b)
        .then((x) => { if (id === reqCalc.current) { setR(x); setErro(null); setCalc(false); } })
        .catch((e: Error) => { if (id === reqCalc.current) { setErro(e.message); setR(null); setCalc(false); } });
    }, 180);
    return () => window.clearTimeout(t);
  }, [c, modo, sel, ver]);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2 || !d.tem_tabela) { setAchados([]); setBuscando(false); return; }
    const id = ++reqBusca.current;
    setBuscando(true);
    const h = window.setTimeout(() => {
      custoBusca(t)
        .then((x) => { if (id === reqBusca.current) { setAchados(x); setBuscando(false); } })
        .catch(() => { if (id === reqBusca.current) { setAchados([]); setBuscando(false); } });
    }, 250);
    return () => window.clearTimeout(h);
  }, [q, d.tem_tabela, ver, tick]);

  const item = useMemo(() => d.itens.find((x) => x.ean === sel?.ean), [d.itens, sel]);
  const escolher = (ean: string, desc: string) => { setSel({ ean, desc }); setModo("codigo"); setQ(""); setAchados([]); setC((o) => ({ ...o, S: "", T: "" })); };
  const ligar = async (idn: string, ean: string) => {
    setBusy(idn);
    try { await setElo(idn, ean); onChange(); setTick((t) => t + 1); } finally { setBusy(null); }
  };
  const semTabela = !d.tem_tabela;
  const pctsFalta = semTabela && PCT_K.some(([k]) => num(c[k]) === null);
  const rel = sections.find((s) => s.id === "relacoes");
  const origemRel = (rel?.blocks.find((b): b is TableBlock => b.type === "table"))?.origem ?? null;
  const ph = (v: number | null | undefined, casas = 2) => (isNum(v) ? txt(v, casas) : "");

  return (
    <div className="space-y-8">
      {d.resumo && (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${d.resumo.tom === "alto" ? "border-bad/30 bg-bad-soft" : "border-line bg-surface"}`} data-testid="custo-resumo">
          <p className="min-w-0 flex-1"><span aria-hidden="true">{d.resumo.tom === "alto" ? "▲ " : "◆ "}</span>{d.resumo.texto}</p>
          <button type="button" onClick={() => document.getElementById("sec-controle")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="shrink-0 rounded-md border border-line bg-panel px-3 py-1.5 text-xs font-semibold hover:border-brand">Ver o controle</button>
        </div>
      )}
      <section id="sec-calculadora" className="rounded-lg border border-line bg-panel p-4" aria-labelledby="calc-t">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="calc-t" className="font-display text-xl font-bold tracking-tight">Calculadora de custo e equilíbrio</h2>
            <p className="text-sm text-ink-soft">Pelo código do produto na tabela ou com o preço digitado: quanto o canal sustenta de Ads por venda.</p>
          </div>
          <div role="group" aria-label="Como calcular" className="flex overflow-hidden rounded-md border border-line text-sm">
            <button type="button" disabled={semTabela} aria-pressed={modo === "codigo"} onClick={() => setModo("codigo")}
              className={`px-3 py-1.5 ${modo === "codigo" ? "bg-brand text-onfill" : "hover:bg-surface"} disabled:opacity-40`}>Por código</button>
            <button type="button" aria-pressed={modo === "manual"} onClick={() => setModo("manual")}
              className={`border-l border-line px-3 py-1.5 ${modo === "manual" ? "bg-brand text-onfill" : "hover:bg-surface"}`}>Digitar à mão</button>
          </div>
        </div>

        {semTabela && (
          <div className="mb-3 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
            Sem a tabela de preço a conta usa só o que você digitar: informe o preço, o acréscimo e os seis percentuais. <a href="#dados" className="font-semibold underline">Enviar a tabela em Dados</a> libera a busca por código.
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <div className="space-y-3">
            {modo === "codigo" && (
              <div>
                {sel ? (
                  <div className="rounded-md border border-brand/40 bg-brand-soft/40 p-3 text-sm" data-testid="item-escolhido">
                    <div className="font-semibold">{sel.desc}</div>
                    <div className="text-xs text-ink-soft">EAN OPECO {sel.ean}{item?.sku_opeco ? ` · SKU OPECO ${item.sku_opeco}` : ""}</div>
                    <button type="button" onClick={() => { setSel(null); setR(null); }} className="mt-1 text-xs font-semibold text-brand underline">Trocar de produto</button>
                  </div>
                ) : (
                  <label htmlFor="custo-q" className="block">
                    <span className="block text-xs font-medium text-ink-soft">Código ou produto</span>
                    <input id="custo-q" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" role="combobox" aria-expanded={achados.length > 0} aria-controls="custo-achados"
                      placeholder="EAN, SKU OPECO, SKU da marca, número do anúncio (MLB…) ou palavras"
                      className={`${field} mt-1`} />
                    <span className="mt-0.5 block text-[11px] text-ink-mute">{buscando ? "Procurando…" : `${d.itens.length} itens na tabela`}</span>
                  </label>
                )}
                {!sel && q.trim().length >= 2 && !buscando && achados.length === 0 && (
                  <p className="mt-2 rounded-md bg-surface px-3 py-2 text-xs text-ink-soft">Nada encontrado para “{q.trim()}”. Confira o código ou digite o preço à mão em “Digitar à mão”.</p>
                )}
                {!sel && achados.length > 0 && (
                  <ul id="custo-achados" className="mt-2 max-h-[22rem] space-y-1.5 overflow-y-auto" data-testid="custo-achados">
                    {achados.map((a, i) => (
                      <li key={`${a.tipo}-${a.ean ?? a.anuncio?.idn}-${i}`} className="rounded-md border border-line bg-surface/60 p-2 text-sm">
                        {a.tipo === "item" && a.ean ? (
                          <button type="button" onClick={() => escolher(a.ean as string, a.desc ?? a.ean as string)} className="block w-full text-left">
                            <span className="block font-medium">{a.desc}</span>
                            <span className="block text-xs text-ink-soft">EAN {a.ean}{a.sku_opeco ? ` · SKU ${a.sku_opeco}` : ""} · varejo {fmt(a.S, "brl")} · final {fmt(a.T, "brl")}</span>
                            <span className="block text-[11px] text-ink-mute">achado por {a.como}{a.anuncio ? ` · anúncio ${a.anuncio.id} ligado (${a.anuncio.metodo ?? ""})` : ""}</span>
                          </button>
                        ) : a.anuncio && (
                          <div>
                            <div className="font-medium">{a.anuncio.titulo || a.anuncio.id}</div>
                            <div className="text-xs text-ink-soft">Anúncio {a.anuncio.id}{isNum(a.anuncio.inv) ? ` · Ads ${fmt(a.anuncio.inv, "brl")}` : ""}{isNum(a.anuncio.vendas) ? ` · ${fmt(a.anuncio.vendas, "int")} vendas` : ""}{isNum(a.anuncio.preco) ? ` · preço médio ${fmt(a.anuncio.preco, "brl")}` : ""}</div>
                            <div className="mt-1 text-xs"><span aria-hidden="true">■ </span>{a.anuncio.metodo?.includes("não é") ? "Você marcou este anúncio como fora da tabela." : "Sem item da tabela ligado: o custo por código não se aplica a ele ainda."}</div>
                            {(a.anuncio.sugestoes ?? []).map((s) => (
                              <button key={s.ean} type="button" disabled={busy === a.anuncio?.idn} onClick={() => void ligar(a.anuncio?.idn ?? "", s.ean)}
                                className="mt-1 block w-full rounded border border-line px-2 py-1 text-left text-xs hover:bg-panel">Ligar a <b>{s.desc}</b> (parecido {fmt(s.nota, "num2")})</button>
                            ))}
                            <select aria-label={`Ligar ${a.anuncio.id} a um item`} value="" disabled={busy === a.anuncio.idn} className="mt-1 w-full rounded border border-line bg-panel px-2 py-1 text-xs"
                              onChange={(e) => { if (e.target.value) void ligar(a.anuncio?.idn ?? "", e.target.value); }}>
                              <option value="">Ligar a outro item da tabela…</option>
                              {d.itens.map((x) => <option key={x.ean} value={x.ean}>{x.desc} ({x.ean})</option>)}
                            </select>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {modo === "manual" ? (
              <div className="grid grid-cols-2 gap-3">
                <Campo id="custo-S" label="Varejo pretendido (S)" unidade="R$" value={c.S} onChange={set("S")} placeholder="ex.: 7,15" />
                <Campo id="custo-T" label="ou preço final do anúncio" unidade="R$" value={c.T} onChange={set("T")} placeholder="ex.: 19,15" />
                <p className="col-span-2 -mt-1 text-[11px] text-ink-mute">Informe um dos dois. Com o preço final, S = preço final − acréscimo do canal.</p>
              </div>
            ) : (
              sel && <Campo id="custo-S" label="Simular outro varejo (S)" unidade="R$" value={c.S} onChange={set("S")} placeholder={item ? txt(item.S) : ""} fonte={c.S ? "digitado" : "tabela"} />
            )}

            <details className="rounded-md border border-line" open={pctsFalta || undefined}>
              <summary className="cursor-pointer px-3 py-2 text-sm font-medium">Premissas desta conta <span className="font-normal text-ink-mute">(vazio usa as de Premissas)</span></summary>
              <div className="space-y-3 border-t border-line p-3">
                {m.provisorio.length > 0 && (
                  <p className="rounded-md bg-warn-soft px-2 py-1.5 text-xs"><span aria-hidden="true">▲ </span>Ainda padrão: {m.provisorio.join(", ")}. <button type="button" onClick={onPremissas} className="font-semibold underline">Informar em Premissas</button></p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Campo id="custo-A" label="Acréscimo do canal" unidade="R$" value={c.acrescimo} onChange={set("acrescimo")} placeholder={ph(m.A)} fonte={c.acrescimo ? "digitado" : (m.fontes.acrescimo ?? "")} falta={semTabela && !c.acrescimo} />
                  {PCT_K.map(([k, nome]) => (
                    <Campo key={k} id={`custo-${k}`} label={`${nome} sobre S`} unidade="%" value={c[k]} onChange={set(k)} placeholder={m.pcts ? ph((m.pcts[k] ?? 0) * 100, 2) : ""}
                      fonte={c[k] ? "digitado" : (m.pcts ? "tabela" : "")} falta={semTabela && !c[k]} />
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-line pt-3">
                  <label htmlFor="custo-tipo" className="block"><span className="block text-xs font-medium text-ink-soft">Tipo de anúncio</span>
                    <select id="custo-tipo" value={c.tipo} onChange={(e) => set("tipo")(e.target.value)} className={`${field} mt-1`}>
                      <option value="">Padrão ({m.tipo === "premium" ? "Premium" : "Clássico"})</option><option value="classico">Clássico</option><option value="premium">Premium</option>
                    </select><span className="mt-0.5 block"><Fonte f={c.tipo ? "digitado" : m.fontes.tipo} /></span></label>
                  <Campo id="custo-com" label="Comissão do ML" unidade="%" value={c.comissao_pct} onChange={set("comissao_pct")}
                    placeholder={ph((m.com[(c.tipo || m.tipo) as "classico" | "premium"]) * 100, 2)} fonte={c.comissao_pct ? "digitado" : ((c.tipo || m.tipo) === "premium" ? m.fontes.comissao_premium : m.fontes.comissao_classico)} />
                  <Campo id="custo-ml" label="Frete e custo fixo do ML" unidade="R$" value={c.custo_ml} onChange={set("custo_ml")} placeholder={ph(m.ml)} fonte={c.custo_ml ? "digitado" : m.fontes.ml} />
                  <Campo id="custo-out" label="Outros por venda" unidade="R$" value={c.outros} onChange={set("outros")} placeholder={ph(m.outros)} fonte={c.outros ? "digitado" : m.fontes.outros} />
                  <label htmlFor="custo-prov" className="block"><span className="block text-xs font-medium text-ink-soft">A tabela já provisiona o ML?</span>
                    <select id="custo-prov" value={c.prov} onChange={(e) => set("prov")(e.target.value)} className={`${field} mt-1`}>
                      <option value="">Padrão ({m.prov > 0 ? "sim" : "não"})</option><option value="sim">Sim</option><option value="nao">Não</option>
                    </select><span className="mt-0.5 block"><Fonte f={c.prov ? "digitado" : m.fontes.prov} /></span></label>
                  <Campo id="custo-par" label="Parcela do equilíbrio como objetivo" unidade="%" value={c.parcela_pct} onChange={set("parcela_pct")} placeholder={ph(m.parcela * 100, 0)} fonte={c.parcela_pct ? "digitado" : m.fontes.parcela} />
                  <Campo id="custo-conv" label="Conversão mínima" unidade="%" value={c.conv_min_pct} onChange={set("conv_min_pct")} placeholder={ph(m.conv_min * 100, 1)} fonte={c.conv_min_pct ? "digitado" : m.fontes.conv_min} />
                  <Campo id="custo-ads" label="Custo de Ads por venda" unidade="R$" value={c.ads_venda} onChange={set("ads_venda")} placeholder={isNum(m.ads_venda) ? txt(m.ads_venda) : "sem medida"} fonte={c.ads_venda ? "digitado" : (m.ads_venda_fonte ?? "")} />
                </div>
                {Object.values(c).some(Boolean) && <button type="button" onClick={() => setC(VAZIO)} className="text-xs font-semibold text-brand underline">Limpar o que digitei</button>}
              </div>
            </details>
          </div>

          <div className={`min-w-0 ${calc || loading ? "opacity-70 transition-opacity" : ""}`}>
            {erro && <div className="rounded-md border border-bad/30 bg-bad-soft p-3 text-sm" role="alert">{erro}</div>}
            {!erro && r && <Resultado r={r} item={modo === "codigo" ? item : undefined} />}
            {!erro && !r && (
              <div className="grid h-full min-h-[10rem] place-items-center rounded-md border border-dashed border-line p-6 text-center text-sm text-ink-soft">
                {modo === "codigo" ? "Busque um produto pelo código ou pelo nome para ver o custo e o equilíbrio de Ads." : "Informe o varejo pretendido (S) ou o preço final para calcular."}
              </div>
            )}
          </div>
        </div>
        <div className="mt-3"><Legenda /></div>
      </section>

      <Sections sections={sections.filter((s) => s.id !== "relacoes")} />

      <Ligar d={d} busy={busy} onLigar={ligar} />
      <MapaBases rel={d.relacoes} origem={origemRel} titulo={rel?.title} subtitulo={rel?.subtitle} go={go} />
    </div>
  );
}

/** Vínculos entre anúncios e itens da tabela: o que o app sugere pelo título e o que você já decidiu. */
function Ligar({ d, busy, onLigar }: { d: CustosExtra; busy: string | null; onLigar: (idn: string, ean: string) => Promise<void> }) {
  const [sel, setSel] = useState<Record<string, string>>({});
  if (!d.tem_tabela) return null;
  const cobre = d.relacoes.edges.find((e) => e.chave.startsWith("item da tabela com anúncio"));
  const total = d.pendentes.reduce((s, p) => s + p.inv, 0);
  return (
    <section id="sec-ligar" aria-labelledby="ligar-t" data-testid="ligar">
      <div className="mb-3">
        <h2 id="ligar-t" className="font-display text-xl font-bold tracking-tight">Ligar anúncios à tabela</h2>
        <p className="text-sm text-ink-soft">Só anúncios ligados a um item têm o equilíbrio do próprio código; os demais usam o preço médio, se couber na faixa da tabela.</p>
      </div>
      <div className="space-y-3 rounded-lg border border-line bg-panel p-4">
        {cobre && (
          <p className="text-sm">
            <b>{cobre.num ?? 0} de {cobre.den ?? 0}</b> itens da tabela têm anúncio que gastou em Ads
            {isNum(cobre.pct_inv) && <> · <b>{fmt(cobre.pct_inv, "pct0")}</b> do investimento está em anúncios ligados</>}.
          </p>
        )}
        {d.pendentes.length === 0 ? (
          <p className="rounded-md bg-surface px-3 py-2 text-sm text-ink-soft">
            Nenhum anúncio que gastou tem título parecido com um item da tabela. Se você sabe de um, busque o número dele (MLB…) na calculadora acima e ligue por lá.
          </p>
        ) : (
          <>
            <p className="text-sm"><b>{d.pendentes.length} anúncios</b> com título parecido com itens da tabela, <b>{fmt(total, "brl")}</b> de Ads. Confira a sugestão antes de confirmar: título parecido não é o mesmo produto.</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead><tr className="bg-surface text-left text-xs text-ink-soft"><th className="px-3 py-2 font-medium">Anúncio</th><th className="px-3 py-2 text-right font-medium">Ads</th><th className="px-3 py-2 font-medium">Item da tabela</th><th className="px-3 py-2" /></tr></thead>
                <tbody>
                  {d.pendentes.map((p) => {
                    const v = sel[p.idn] ?? p.sug[0]?.ean ?? "";
                    return (
                      <tr key={p.idn} className="border-b border-line/60 align-top">
                        <td className="px-3 py-2"><div>{p.titulo}</div><div className="text-xs text-ink-mute">{p.id}{isNum(p.preco) ? ` · preço médio ${fmt(p.preco, "brl")}` : ""} · {fmt(p.vendas, "int")} vendas</div></td>
                        <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(p.inv, "brl")}</td>
                        <td className="px-3 py-2">
                          <select value={v} onChange={(e) => setSel((o) => ({ ...o, [p.idn]: e.target.value }))} aria-label={`Item para ${p.id}`} className="w-full max-w-md rounded-md border border-line bg-panel px-2 py-1 text-sm">
                            {p.sug.map((s) => <option key={s.ean} value={s.ean}>Sugestão: {s.desc} (parecido {fmt(s.nota, "num2")})</option>)}
                            {d.itens.filter((x) => !p.sug.some((s) => s.ean === x.ean)).map((x) => <option key={x.ean} value={x.ean}>{x.desc} ({x.ean})</option>)}
                          </select>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right">
                          <button disabled={!v || busy === p.idn} onClick={() => void onLigar(p.idn, v)} className="rounded-md bg-brand px-2.5 py-1 text-xs font-medium text-onfill disabled:opacity-40">Confirmar</button>
                          <button disabled={busy === p.idn} onClick={() => void onLigar(p.idn, "-")} className="ml-1.5 rounded-md border border-line px-2.5 py-1 text-xs text-ink-soft hover:bg-surface">Não é da tabela</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        {d.elos.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-3 text-xs">
            <span className="text-ink-soft">Decisões suas:</span>
            {d.elos.map((e) => (
              <span key={e.idn} className="rounded border border-line bg-surface px-2 py-0.5" title={e.titulo}>
                {e.idn} → {e.ean === "-" ? "não é da tabela" : e.desc}
                <button className="ml-1 text-bad" aria-label={`Desfazer ligação ${e.idn}`} disabled={busy === e.idn} onClick={() => void onLigar(e.idn, "")}>×</button>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

const SELO: Record<CustoAresta["estado"], { s: string; t: string; cls: string }> = {
  ok: { s: "●", t: "Em ordem", cls: "bg-good-soft text-good" },
  parcial: { s: "▲", t: "Cobre parte", cls: "bg-warn-soft text-warn" },
  baixo: { s: "▲", t: "Cobre pouco", cls: "bg-bad-soft text-bad" },
  manual: { s: "◆", t: "Ligação sua", cls: "bg-brand-soft text-brand-dark" },
  "falta base": { s: "■", t: "Falta a base", cls: "bg-warn-soft text-warn" },
};

/** Quais relatórios entram na conta, por qual chave se ligam e quanto da conta cada ligação cobre. */
function MapaBases({ rel, origem, titulo, subtitulo, go }: { rel: CustosExtra["relacoes"]; origem: Origem | null; titulo?: string; subtitulo?: string | null; go: (t: string) => void }) {
  const nome = (id: string) => rel.nodes.find((n: CustoNo) => n.id === id)?.rotulo ?? id;
  return (
    <section id="sec-relacoes" aria-labelledby="rel-t" data-testid="mapa-bases">
      <div className="mb-3">
        <h2 id="rel-t" className="font-display text-xl font-bold tracking-tight">{titulo ?? "Relação entre as bases"}</h2>
        <p className="text-sm text-ink-soft">{subtitulo ?? "Por qual chave cada relatório se liga ao outro e quanto da conta a ligação cobre"}</p>
      </div>
      <div className="space-y-3 rounded-lg border border-line bg-panel p-4">
        <ul className="flex flex-wrap gap-2" aria-label="Bases">
          {rel.nodes.map((n) => (
            <li key={n.id} className={`rounded-md border px-2.5 py-1.5 text-xs ${n.carregado ? "border-line bg-surface" : "border-dashed border-line text-ink-mute"}`}>
              <span className="block font-semibold text-ink">{n.carregado ? "● " : "■ "}{n.rotulo}</span>
              <span className="block text-ink-mute">{n.carregado ? `${fmt(n.linhas, "int")} linhas` : "não enviada"} · {n.chave}</span>
            </li>
          ))}
        </ul>
        <ul className="divide-y divide-line/60">
          {rel.edges.map((e, i) => {
            const z = SELO[e.estado];
            const pct = isNum(e.pct) ? Math.max(0, Math.min(1, e.pct)) : 0;
            return (
              <li key={i} className="grid gap-x-4 gap-y-1 py-2.5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] md:items-center">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{nome(e.de)} <span aria-hidden="true" className="text-ink-mute">→</span><span className="sr-only"> liga com </span> {nome(e.para)}</div>
                  <div className="text-xs text-ink-soft">{e.chave}</div>
                </div>
                <div className="min-w-0">
                  <div className="h-2 overflow-hidden rounded-full bg-surface" role="img" aria-label={isNum(e.pct) ? `cobertura de ${fmt(e.pct, "pct0")}` : "sem cobertura calculada"}>
                    <div className={`h-full ${e.estado === "ok" ? "bg-good" : e.estado === "baixo" ? "bg-bad" : "bg-warn"}`} style={{ width: `${pct * 100}%` }} />
                  </div>
                  <div className="tabnum mt-0.5 text-xs text-ink-soft">
                    {e.num === null ? "—" : e.den ? `${fmt(e.num, "int")} de ${fmt(e.den, "int")} (${fmt(e.pct, "pct0")})` : `${fmt(e.num, "int")} confirmados`}
                    {isNum(e.dinheiro) && isNum(e.pct_inv) && <> · Ads coberto {fmt(e.dinheiro, "brl")} ({fmt(e.pct_inv, "pct0")})</>}
                  </div>
                </div>
                <span className={`inline-block w-fit whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${z.cls}`}><span aria-hidden="true">{z.s} </span>{z.t}</span>
                <p className="text-xs text-ink-mute md:col-span-3">{e.obs}{e.estado === "falta base" && <> <button type="button" onClick={() => go("dados")} className="font-semibold underline">Enviar em Dados</button></>}</p>
              </li>
            );
          })}
        </ul>
        {origem && <OrigemChip o={origem} />}
      </div>
    </section>
  );
}
