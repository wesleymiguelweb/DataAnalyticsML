import { useEffect, useRef, useState } from "react";
import { precoBusca, precoCalc } from "../api";
import { fmt, fmtDate, isNum } from "../format";
import { useDark } from "../theme";
import type { AnuncioBusca, PrecoDefaults, PrecoLinha, PrecoResult } from "../types";
import { Light } from "./Kpis";

type Campos = {
  preco: string; custo: string; tipo: "classico" | "premium"; comissao_classico: string; comissao_premium: string; regime: string; imposto_pct: string;
  envio: string; embalagem: string; ads_pct: string; outros_pct: string; desconto_pct: string; margem_alvo_pct: string; margem_min_pct: string;
  ads_modo: "aporte" | "percentual"; aporte_pct: string; roas: string; incr_pct: string;
};
const TEXTO = new Set<keyof Campos>(["tipo", "regime", "ads_modo"]);

// guarda a simulação ao trocar de aba
let memoria: { campos: Campos; anuncio: AnuncioBusca | null; fonteRoas: string } | null = null;

const txt = (n: number | null | undefined) => (isNum(n) ? String(Math.round(n * 100) / 100).replace(".", ",") : "");
function num(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(x) ? x : null;
}

function inicial(d: PrecoDefaults): Campos {
  return {
    preco: "", custo: "", tipo: d.tipo, comissao_classico: txt(d.comissao_classico), comissao_premium: txt(d.comissao_premium), regime: d.regime,
    imposto_pct: txt(d.imposto_pct), envio: txt(d.envio) || "", embalagem: txt(d.embalagem) || "", ads_pct: txt(d.ads_pct), outros_pct: txt(d.outros_pct),
    desconto_pct: "", margem_alvo_pct: txt(d.margem_alvo_pct), margem_min_pct: txt(d.margem_min_pct),
    ads_modo: d.aporte_pct !== null && d.roas !== null ? d.ads_modo : "percentual", aporte_pct: txt(d.aporte_pct), roas: txt(d.roas), incr_pct: txt(d.incr_pct),
  };
}

/** Preço "de vitrine" terminado em ,90, nunca abaixo do valor pedido. */
const vitrine = (v: number) => Math.ceil(v - 0.9 - 1e-9) + 0.9;

const FONTE: Record<string, string> = { informado: "das Premissas", medido: "medido nos relatórios", calculado: "calculado nas Premissas", "padrão": "valor padrão", ausente: "valor padrão" };

const STATUS: Record<string, { label: string; tone: string }> = {
  otimo: { label: "Na margem alvo ou acima", tone: "ok" },
  ok: { label: "Entre a margem mínima e a alvo", tone: "warn" },
  abaixo: { label: "Abaixo da margem mínima", tone: "alto" },
  prejuizo: { label: "Prejuízo por unidade", tone: "alto" },
  semcusto: { label: "Falta o custo do produto", tone: "warn" },
};

const PARTES: [string, string][] = [
  ["custo", "Custo do produto"], ["comissao", "Comissão do Mercado Livre"], ["imposto", "Imposto"], ["envio", "Envio"],
  ["embalagem", "Embalagem e operação"], ["ads", "Ads"], ["outros", "Outros custos variáveis"],
];
const RAMP_LIGHT = ["#0e3d7e", "#1757ac", "#2370cd", "#338ced", "#6aabf1", "#9dc8f7", "#b6d5f8"];
const RAMP_DARK = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1b64be", "#1757ac"];

const field = "w-full rounded-md border border-line bg-panel px-2.5 py-2 text-base tabnum hover:border-ink-mute/60 focus:border-brand";

function Campo({ id, label, value, onChange, unidade, fonte, disabled, placeholder, falta }: {
  id: string; label: string; value: string; onChange: (v: string) => void; unidade: "R$" | "%" | "x"; fonte?: string | null; disabled?: boolean; placeholder?: string; falta?: boolean;
}) {
  return (
    <label htmlFor={id} className="block">
      <span className="block truncate text-xs font-medium text-ink-soft">{label}</span>
      <span className="relative mt-1 block">
        {unidade === "R$" && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-mute">R$</span>}
        <input id={id} inputMode="decimal" autoComplete="off" value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
          className={`${field} ${unidade === "R$" ? "pl-9" : "pr-7"} ${falta ? "border-warn" : ""} disabled:opacity-50`} />
        {unidade !== "R$" && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-mute">{unidade}</span>}
      </span>
      {fonte && <span className="mt-0.5 block truncate text-xs text-ink-mute" title={FONTE[fonte] ?? fonte}>{FONTE[fonte] ?? fonte}</span>}
    </label>
  );
}

function Figura({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-ink-soft">{label}</div>
      <div className={`whitespace-nowrap font-display text-[1.375rem] font-bold leading-tight tracking-tight ${tone === "bad" ? "text-bad" : ""}`}>{value}</div>
      {note && <div className="text-xs text-ink-mute">{note}</div>}
    </div>
  );
}

/** Régua de preço: onde o preço está em relação ao lucro zero, à margem mínima e à margem alvo. */
function Regua({ r }: { r: PrecoResult }) {
  const p = r.preco ?? 0;
  const pts = [r.preco_minimo, r.preco_margem_min, r.preco_alvo].filter(isNum);
  const top = Math.max(p, ...pts) * 1.15 || 1;
  const at = (v: number) => Math.min(100, Math.max(0, (v / top) * 100));
  const zonas = [
    { de: 0, ate: r.preco_minimo ?? top, cls: "bg-bad/30", nome: "prejuízo" },
    { de: r.preco_minimo ?? top, ate: r.preco_margem_min ?? top, cls: "bg-warn/35", nome: "abaixo da mínima" },
    { de: r.preco_margem_min ?? top, ate: r.preco_alvo ?? top, cls: "bg-brand/25", nome: "entre mínima e alvo" },
    { de: r.preco_alvo ?? top, ate: top, cls: "bg-good/30", nome: "na meta" },
  ];
  const marcas: { v: number; label: string }[] = [];
  if (isNum(r.preco_minimo)) marcas.push({ v: r.preco_minimo, label: "0%" });
  if (isNum(r.preco_margem_min)) marcas.push({ v: r.preco_margem_min, label: fmt(r.margem_min, "pct0") });
  if (isNum(r.preco_alvo)) marcas.push({ v: r.preco_alvo, label: fmt(r.margem_alvo, "pct0") });
  let ultimo = -99, linha = 0;
  const pos = marcas.map((m) => {
    const x = at(m.v);
    linha = x - ultimo < 6 ? 1 - linha : 0;
    ultimo = x;
    return { ...m, x, linha };
  });
  const px = at(p);
  return (
    <div className="pt-9" data-testid="regua">
      <div className="relative h-4">
        <div className="absolute inset-0 flex overflow-hidden rounded-full">
          {zonas.map((z) => z.ate > z.de && <div key={z.nome} className={z.cls} style={{ width: `${((z.ate - z.de) / top) * 100}%` }} title={z.nome} />)}
        </div>
        {pos.map((m) => <div key={m.label} className="absolute -bottom-1 -top-1 w-px bg-ink-soft" style={{ left: `${m.x}%` }} />)}
        <div className={`absolute -top-9 flex flex-col ${px > 78 ? "-translate-x-[calc(100%-7px)] items-end" : px < 15 ? "-translate-x-[7px] items-start" : "-translate-x-1/2 items-center"}`} style={{ left: `${px}%` }}>
          <span className="whitespace-nowrap rounded bg-accent px-1.5 py-0.5 text-xs font-bold text-onfill">seu preço {fmt(p, "brl")}</span>
          <span className="mx-[1px] h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-accent" />
        </div>
        <div className="absolute -top-1 h-6 w-[3px] -translate-x-1/2 rounded bg-accent" style={{ left: `${px}%` }} />
      </div>
      <div className="relative mt-1 h-9 text-xs font-semibold text-ink-soft">
        {pos.map((m) => <span key={m.label} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${m.x}%`, top: m.linha ? 16 : 0 }}>{m.label}</span>)}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
        <span className="font-medium text-ink">Margem no preço:</span>
        {zonas.map((z) => <span key={z.nome} className="flex items-center gap-1.5"><i className={`inline-block h-2.5 w-4 rounded-sm ${z.cls}`} />{z.nome}</span>)}
      </div>
    </div>
  );
}

function Destino({ r, semCusto }: { r: PrecoResult; semCusto: boolean }) {
  const dark = useDark();
  const ramp = dark ? RAMP_DARK : RAMP_LIGHT;
  const P = r.preco_efetivo ?? 0;
  const partes = PARTES.map(([k, nome], i) => ({ k, nome, v: r.partes?.[k] ?? 0, cor: ramp[i] })).filter((x) => x.v > 0.004);
  const custos = partes.reduce((a, x) => a + x.v, 0);
  const lucro = r.lucro ?? 0;
  const escala = Math.max(P, custos) || 1;
  return (
    <div>
      <div className="relative">
        <div className="flex h-9 gap-[2px] overflow-hidden rounded-md" role="img" aria-label="Divisão do preço entre custos e lucro">
          {partes.map((x) => <div key={x.k} style={{ width: `${(x.v / escala) * 100}%`, background: x.cor }} title={`${x.nome}: ${fmt(x.v, "brl")}`} />)}
          {lucro > 0 && <div className="bg-accent" style={{ width: `${(lucro / escala) * 100}%` }} title={`Lucro: ${fmt(lucro, "brl")}`} />}
        </div>
        {lucro < 0 && <div className="absolute -bottom-1 -top-1 w-[3px] rounded bg-ink" style={{ left: `${(P / escala) * 100}%` }} title="preço de venda" />}
      </div>
      {lucro < 0 && <p className="mt-1.5 text-xs text-bad">Os custos passam do preço em {fmt(-lucro, "brl")}: a marca escura é o preço.</p>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <tbody>
            <tr className="border-b border-line"><td className="py-1.5 font-semibold">Preço de venda{r.preco !== P ? " com desconto" : ""}</td><td className="tabnum whitespace-nowrap py-1.5 text-right font-semibold">{fmt(P, "brl")}</td><td className="w-16 py-1.5 text-right text-ink-mute">100%</td></tr>
            {partes.map((x) => (
              <tr key={x.k} className="border-b border-line/60">
                <td className="py-1.5"><span className="flex items-center gap-2"><i className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: x.cor }} />{x.nome}</span></td>
                <td className="tabnum whitespace-nowrap py-1.5 text-right">−{fmt(x.v, "brl")}</td>
                <td className="tabnum py-1.5 text-right text-ink-mute">{fmt(x.v / P, "pct")}</td>
              </tr>
            ))}
            <tr>
              <td className="py-1.5 font-semibold"><span className="flex items-center gap-2"><i className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm bg-accent" />{semCusto ? "Sobra para pagar o produto" : "Lucro"}</span></td>
              <td className={`tabnum whitespace-nowrap py-1.5 text-right font-bold ${lucro < 0 ? "text-bad" : ""}`}>{fmt(lucro, "brl")}</td>
              <td className="tabnum py-1.5 text-right text-ink-mute">{fmt(lucro / P, "pct")}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Lucro por origem da venda: a orgânica não paga clique; a que vem de Ads paga preço ÷ ROAS; a média pondera pelo aporte. */
function Origem({ r, semCusto }: { r: PrecoResult; semCusto: boolean }) {
  const a = r.ads!;
  const P = r.preco_efetivo ?? 0;
  const ap = a.aporte ?? 0;
  const cards = [
    { k: "org", nome: "Venda orgânica", sub: "não passou por anúncio", v: a.lucro_organico, m: a.lucro_organico / P, peso: 1 - ap, cor: "bg-brand/40" },
    { k: "ads", nome: "Venda via Ads", sub: isNum(a.roas) ? `paga ${fmt(P / a.roas, "brl")} de clique (ROAS ${fmt(a.roas, "x")})` : "sem ROAS", v: a.lucro_via_ads, m: a.margem_via_ads, peso: ap, cor: "bg-accent" },
  ];
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="calc-origem">
      <h3 className="text-sm font-semibold">Lucro por origem da venda</h3>
      <p className="text-xs text-ink-mute">{fmt(ap, "pct0")} das vendas vêm de Ads. O lucro por unidade lá em cima é a média das duas, pesada por essa parte.</p>
      <div className="mt-3 flex h-3 gap-[2px] overflow-hidden rounded-full" role="img" aria-label={`${fmt(1 - ap, "pct0")} orgânicas, ${fmt(ap, "pct0")} via Ads`}>
        <div className="bg-brand/40" style={{ width: `${(1 - ap) * 100}%` }} /><div className="bg-accent" style={{ width: `${ap * 100}%` }} />
      </div>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {cards.map((x) => (
          <div key={x.k} className="rounded-md border border-line p-3">
            <div className="flex items-center gap-2 text-sm font-semibold"><i className={`inline-block h-2.5 w-2.5 rounded-sm ${x.cor}`} />{x.nome}<span className="font-normal text-ink-mute">{fmt(x.peso, "pct0")} das vendas</span></div>
            <div className={`mt-1 font-display text-2xl font-bold ${(x.v ?? 0) < 0 ? "text-bad" : ""}`}>{fmt(x.v, "brl")}</div>
            <div className="text-xs text-ink-soft">{semCusto ? "sobra para o produto" : `margem ${fmt(x.m, "pct")}`} · {x.sub}</div>
          </div>
        ))}
      </div>
      {!semCusto && (
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 md:grid-cols-4">
          <Figura label="ROAS de equilíbrio" value={isNum(r.roas_equilibrio) ? fmt(r.roas_equilibrio, "x") : "sem lucro"} note="venda via Ads com lucro zero" />
          <Figura label={`ROAS para margem ${fmt(r.margem_min, "pct0")}`} value={isNum(a.roas_margem_min) ? fmt(a.roas_margem_min, "x") : "inalcançável"} note="na venda via Ads" />
          <Figura label="Preço mínimo via Ads" value={fmt(a.preco_minimo_via_ads, "brl")} note="venda que veio de Ads, lucro zero" />
          <Figura label={`Ganho real por venda de Ads`} value={fmt(a.valor_incremental, "brl")} tone={(a.valor_incremental ?? 0) < 0 ? "bad" : undefined}
            note={`com ${fmt(a.incr, "pct0")} de incrementalidade`} />
        </div>
      )}
      {!semCusto && isNum(a.valor_incremental) && a.valor_incremental < 0 && (a.lucro_via_ads ?? 0) >= 0 && (
        <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm">Pela atribuição do Mercado Livre a venda via Ads dá lucro, mas com {fmt(a.incr, "pct0")} de incrementalidade o anúncio custa mais do que o lucro que ele realmente acrescenta.</p>
      )}
    </section>
  );
}

function Tabela({ titulo, nota, linhas, primeira, rotulo, extra }: {
  titulo: string; nota: string; linhas: PrecoLinha[]; primeira: string; rotulo: (l: PrecoLinha) => string; extra?: { label: string; v: (l: PrecoLinha) => string };
}) {
  return (
    <div className="rounded-lg border border-line bg-panel">
      <div className="border-b border-line px-4 py-2.5"><div className="text-sm font-semibold">{titulo}</div><div className="text-xs text-ink-mute">{nota}</div></div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-surface text-xs text-ink-soft">
            <th className="px-3 py-1.5 text-left font-medium">{primeira}</th><th className="px-3 py-1.5 text-right font-medium">Preço</th>
            <th className="px-3 py-1.5 text-right font-medium">Lucro</th><th className="px-3 py-1.5 text-right font-medium">Margem</th>
            {extra && <th className="px-3 py-1.5 text-right font-medium">{extra.label}</th>}
          </tr></thead>
          <tbody>
            {linhas.map((l, i) => {
              const atual = l.fator === 0;
              return (
                <tr key={i} className={`border-b border-line/60 last:border-0 ${atual ? "bg-brand-soft font-semibold" : ""}`}>
                  <td className="whitespace-nowrap px-3 py-1.5">{rotulo(l)}{l.cruza && <span className="ml-1.5 text-xs font-normal text-warn" title="Cruza R$ 79: muda a regra de envio">cruza R$ 79</span>}</td>
                  <td className="tabnum whitespace-nowrap px-3 py-1.5 text-right">{fmt(l.preco, "brl")}</td>
                  <td className={`tabnum whitespace-nowrap px-3 py-1.5 text-right ${l.lucro < 0 ? "text-bad" : ""}`}>{fmt(l.lucro, "brl")}</td>
                  <td className={`tabnum whitespace-nowrap px-3 py-1.5 text-right ${(l.margem ?? 0) < 0 ? "text-bad" : ""}`}>{fmt(l.margem, "pct")}</td>
                  {extra && <td className="tabnum whitespace-nowrap px-3 py-1.5 text-right">{extra.v(l)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function PricingCalc({ defaults, onPremissas }: { defaults: PrecoDefaults; onPremissas: () => void }) {
  const [c, setC] = useState<Campos>(() => memoria?.campos ?? inicial(defaults));
  const [anuncio, setAnuncio] = useState<AnuncioBusca | null>(memoria?.anuncio ?? null);
  const [fonteRoas, setFonteRoas] = useState<string>(memoria?.fonteRoas ?? defaults.fonte_roas);
  const [res, setRes] = useState<PrecoResult | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [achados, setAchados] = useState<AnuncioBusca[] | null>(null);
  const seq = useRef(0);
  const set = <K extends keyof Campos>(k: K) => (v: Campos[K]) => setC((o) => ({ ...o, [k]: v }));

  const escolher = (a: AnuncioBusca) => {
    const preco = a.preco_atual ?? a.preco;
    // custo e envio são do produto: não herda os do anúncio anterior; o ROAS passa a ser o das campanhas da marca, se houver
    const rm = defaults.roas_marca[a.marca];
    // se o anúncio gastou em Ads no relatório por anúncio, o ROAS esperado dele (já corrigido pela sorte) vale mais que a média da marca
    const ra = a.ads && isNum(a.ads.roas_esp) && a.ads.inv >= 20 ? a.ads.roas_esp : null;
    setC((o) => ({ ...o, preco: txt(preco), custo: isNum(a.custo) ? txt(a.custo) : "", envio: txt(defaults.envio), roas: isNum(ra) ? txt(ra) : isNum(rm) ? txt(rm) : txt(defaults.roas) }));
    setFonteRoas(isNum(ra) && a.ads ? `ROAS esperado deste anúncio em Ads, ${fmtDate(a.ads.de)} a ${fmtDate(a.ads.ate)}` : isNum(rm) ? `campanhas ${a.marca}, 8 semanas` : defaults.fonte_roas);
    setAnuncio(a);
    setQ("");
    setAchados(null);
  };

  // abre já com o anúncio que mais vende, para a calculadora começar com dados reais
  useEffect(() => {
    if (memoria) return;
    let vivo = true;
    precoBusca("").then((l) => { if (vivo && l[0]) escolher(l[0]); }).catch(() => undefined);
    return () => { vivo = false; };
  }, []);

  useEffect(() => { memoria = { campos: c, anuncio, fonteRoas }; }, [c, anuncio, fonteRoas]);

  useEffect(() => {
    const t = setTimeout(() => {
      const id = ++seq.current;
      const body: Record<string, unknown> = { tipo: c.tipo, regime: c.regime, ads_modo: c.ads_modo };
      for (const k of Object.keys(c) as (keyof Campos)[]) if (!TEXTO.has(k)) body[k] = num(c[k] as string);
      precoCalc(body).then((r) => { if (id === seq.current) { setRes(r); setErro(null); } }).catch((e: Error) => { if (id === seq.current) setErro(e.message); });
    }, 120);
    return () => clearTimeout(t);
  }, [c]);

  useEffect(() => {
    if (q.trim().length < 2) { setAchados(null); return; }
    const t = setTimeout(() => { precoBusca(q).then(setAchados).catch(() => setAchados([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const semCusto = !num(c.custo);
  const r = res?.ok ? res : null;
  const st = r ? STATUS[semCusto ? "semcusto" : r.status ?? "ok"] : null;
  const fontes = defaults.fontes;
  const mei = c.regime === "mei";

  const resumo = r && st && (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <span className="text-xs font-medium text-ink-soft">{semCusto ? "Sobra por unidade" : r.ads?.modo === "aporte" ? "Lucro médio por unidade" : "Lucro por unidade"}</span>
      <span className={`font-display text-xl font-bold ${(r.lucro ?? 0) < 0 ? "text-bad" : "text-accent"}`}>{fmt(r.lucro, "brl")}</span>
      <span className="text-sm">margem <b className="tabnum">{fmt(r.margem, "pct")}</b></span>
      <span className="flex items-center gap-1.5 text-xs text-ink-soft"><Light tone={st.tone} />{st.label}</span>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]" data-testid="calc">
      {r && <div className="sticky top-11 z-10 -mx-4 border-b border-line bg-panel/95 px-4 py-2 backdrop-blur lg:hidden">{resumo}</div>}

      <form className="space-y-4 rounded-lg border border-line bg-panel p-4 lg:self-start" onSubmit={(e) => e.preventDefault()} aria-label="Entradas da calculadora">
        <div className="relative">
          <label htmlFor="pc-busca" className="text-xs font-medium text-ink-soft">Puxar preço e custo de um anúncio</label>
          <input id="pc-busca" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Busque por palavra do título ou ID" autoComplete="off" className={`${field} mt-1`} />
          {achados && (
            <ul className="absolute left-0 right-0 z-20 mt-1 max-h-80 overflow-y-auto rounded-md border border-line bg-panel shadow-lg" data-testid="busca">
              {!achados.length && <li className="px-3 py-2 text-sm text-ink-mute">Nenhum anúncio com essas palavras.</li>}
              {achados.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => escolher(a)} className="block w-full border-b border-line/60 px-3 py-2 text-left last:border-0 hover:bg-surface">
                    <span className="line-clamp-2 text-sm">{a.titulo}</span>
                    <span className="text-xs text-ink-mute">{a.preco_atual ? `preço ${fmt(a.preco_atual, "brl")}` : `preço médio ${fmt(a.preco, "brl")}`} · {fmt(a.vendas, "int")} vendas · {isNum(a.custo) ? `custo ${fmt(a.custo, "brl")}` : "sem custo cadastrado"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {anuncio && (
            <div className="mt-2 flex items-start gap-2 rounded-md bg-surface px-2.5 py-2 text-xs">
              <span className="min-w-0 flex-1"><span className="line-clamp-2 font-medium text-ink">{anuncio.titulo}</span>
                <span className="text-ink-mute">{anuncio.preco_atual ? "preço do arquivo de custos" : "preço médio realizado"} · {fmt(anuncio.vendas, "int")} vendas{isNum(anuncio.conv) ? ` · conversão ${fmt(anuncio.conv, "pct")}` : ""}</span></span>
              <button type="button" className="shrink-0 px-1 text-ink-mute hover:text-ink" onClick={() => setAnuncio(null)} aria-label="Desvincular anúncio">✕</button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Campo id="pc-preco" label="Preço de venda" unidade="R$" value={c.preco} onChange={set("preco")} placeholder="0,00" />
          <Campo id="pc-custo" label="Custo do produto" unidade="R$" value={c.custo} onChange={set("custo")} placeholder="falta" falta={semCusto} />
        </div>

        <fieldset>
          <legend className="text-xs font-medium text-ink-soft">Tipo de anúncio</legend>
          <div className="mt-1 grid grid-cols-2 rounded-md border border-line p-0.5" role="radiogroup">
            {(["classico", "premium"] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={c.tipo === t} onClick={() => set("tipo")(t)}
                className={`rounded px-3 py-2 text-sm font-medium ${c.tipo === t ? "bg-brand-dark text-onfill" : "text-ink-soft hover:bg-surface"}`}>
                {t === "classico" ? "Clássico" : "Premium"}
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <div className="grid grid-cols-2 gap-3">
            <Campo id="pc-cc" label="Comissão Clássico" unidade="%" value={c.comissao_classico} onChange={set("comissao_classico")} fonte={fontes.comissao} />
            <Campo id="pc-cp" label="Comissão Premium" unidade="%" value={c.comissao_premium} onChange={set("comissao_premium")} />
          </div>
          <p className="mt-1 text-xs text-ink-mute">Faixa do Mercado Livre: 10–14% no Clássico e 15–19% no Premium, conforme a categoria. Use a do seu anúncio.</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label htmlFor="pc-regime" className="block">
            <span className="text-xs font-medium text-ink-soft">Regime tributário</span>
            <select id="pc-regime" value={c.regime} onChange={(e) => set("regime")(e.target.value)} className={`${field} mt-1`}>
              <option value="simples">Simples</option>
              <option value="mei">MEI</option>
              <option value="personalizado">Outro regime</option>
            </select>
          </label>
          <Campo id="pc-imp" label="Imposto" unidade="%" value={mei ? "0" : c.imposto_pct} onChange={set("imposto_pct")} disabled={mei} fonte={mei ? null : fontes.imposto} />
        </div>

        <div>
          <div className="grid grid-cols-2 gap-3">
            <Campo id="pc-envio" label="Envio por unidade" unidade="R$" value={c.envio} onChange={set("envio")} fonte={fontes.envio} placeholder="0,00" />
            <Campo id="pc-emb" label="Embalagem e operação" unidade="R$" value={c.embalagem} onChange={set("embalagem")} fonte={fontes.embalagem} placeholder="0,00" />
          </div>
          <p className="mt-1 text-xs text-ink-mute">Abaixo de R$ 79: custo de envio por peso e medidas (Full, Coleta, Agência) ou custo fixo por unidade (Flex). A partir de R$ 79: o frete grátis que você paga.</p>
        </div>

        <fieldset className="space-y-3 rounded-md border border-line p-3" data-testid="pc-ads">
          <legend className="px-1 text-xs font-semibold text-ink">Publicidade</legend>
          <div className="grid grid-cols-2 rounded-md border border-line p-0.5" role="radiogroup" aria-label="Como calcular o custo de Ads">
            {(["aporte", "percentual"] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={c.ads_modo === m} onClick={() => set("ads_modo")(m)}
                className={`rounded px-2 py-1.5 text-sm font-medium ${c.ads_modo === m ? "bg-brand-dark text-onfill" : "text-ink-soft hover:bg-surface"}`}>
                {m === "aporte" ? "Aporte e ROAS" : "% fixo do preço"}
              </button>
            ))}
          </div>
          {c.ads_modo === "aporte" ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Campo id="pc-aporte" label="Vendas que vêm de Ads" unidade="%" value={c.aporte_pct} onChange={set("aporte_pct")} fonte={defaults.fonte_aporte} />
                <Campo id="pc-roas" label="ROAS do anúncio" unidade="x" value={c.roas} onChange={(v) => { set("roas")(v); setFonteRoas("informado aqui"); }} fonte={fonteRoas} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Campo id="pc-incr" label="Incrementalidade" unidade="%" value={c.incr_pct} onChange={set("incr_pct")} fonte="Premissas" />
                <Campo id="pc-outros" label="Outros (% do preço)" unidade="%" value={c.outros_pct} onChange={set("outros_pct")} />
              </div>
              {anuncio?.ads && (
                <div className="rounded-md border border-line bg-surface/60 px-3 py-2 text-xs leading-relaxed text-ink-soft" data-testid="ads-do-anuncio">
                  <b className="text-ink">Este anúncio em Ads ({fmtDate(anuncio.ads.de)} a {fmtDate(anuncio.ads.ate)}):</b> gastou {fmt(anuncio.ads.inv, "brl")} e vendeu {fmt(anuncio.ads.vendas, "int")} ({fmt(anuncio.ads.cli, "int")} cliques), ROAS medido {fmt(anuncio.ads.roas, "x")}.
                  {isNum(anuncio.ads.roas_esp) && <> Esperado <b className="text-ink">{fmt(anuncio.ads.roas_esp, "x")}</b>, faixa de 80% de {fmt(anuncio.ads.roas_p10, "x")} a {fmt(anuncio.ads.roas_p90, "x")}.</>}
                  {anuncio.ads.vendas <= 3 && " Poucas vendas: o ROAS medido depende de poucos pedidos."}
                  {anuncio.ads.atip && " O ticket dele é bem acima do normal da campanha."}
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {isNum(anuncio.ads.roas_esp) && <button type="button" className="rounded border border-line bg-panel px-2 py-0.5 font-medium text-brand hover:bg-surface" onClick={() => { set("roas")(txt(anuncio.ads?.roas_esp ?? null)); setFonteRoas("ROAS esperado do anúncio"); }}>Usar o esperado</button>}
                    {isNum(anuncio.ads.roas_p10) && <button type="button" className="rounded border border-line bg-panel px-2 py-0.5 font-medium text-brand hover:bg-surface" onClick={() => { set("roas")(txt(anuncio.ads?.roas_p10 ?? null)); setFonteRoas("cenário ruim do anúncio (p10)"); }}>Testar o cenário ruim ({fmt(anuncio.ads.roas_p10, "x")})</button>}
                  </div>
                </div>
              )}
              <p className="text-xs text-ink-mute">
                Só as vendas que vêm de Ads pagam clique, e cada uma custa preço ÷ ROAS. Na média do anúncio: aporte ÷ ROAS
                {num(c.aporte_pct) !== null && (num(c.roas) ?? 0) > 0 ? <> = <b className="text-ink">{fmt((num(c.aporte_pct) ?? 0) / 100 / (num(c.roas) ?? 1), "pct2")} do preço</b></> : ""}.
                Incrementalidade é a parte dessas vendas que não aconteceria sem o anúncio.
              </p>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Campo id="pc-ads" label="Ads (% do preço)" unidade="%" value={c.ads_pct} onChange={set("ads_pct")} fonte={fontes.ads} />
              <Campo id="pc-outros" label="Outros (% do preço)" unidade="%" value={c.outros_pct} onChange={set("outros_pct")} />
            </div>
          )}
          {defaults.aviso_ads && c.ads_modo === "percentual" && <p className="rounded-md bg-warn-soft px-2.5 py-2 text-xs">{defaults.aviso_ads}</p>}
        </fieldset>

        <div className="grid grid-cols-3 gap-3">
          <Campo id="pc-desc" label="Desconto" unidade="%" value={c.desconto_pct} onChange={set("desconto_pct")} placeholder="0" />
          <Campo id="pc-mmin" label="Margem mín." unidade="%" value={c.margem_min_pct} onChange={set("margem_min_pct")} />
          <Campo id="pc-malvo" label="Margem alvo" unidade="%" value={c.margem_alvo_pct} onChange={set("margem_alvo_pct")} />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
          <button type="button" className="font-medium text-brand hover:underline" onClick={() => { setC((o) => ({ ...inicial(defaults), preco: o.preco, custo: o.custo })); setFonteRoas(defaults.fonte_roas); }}>Voltar aos valores das Premissas</button>
          <button type="button" className="text-ink-soft hover:underline" onClick={onPremissas}>Editar Premissas</button>
        </div>
      </form>

      <div className="min-w-0 space-y-4">
        {erro && <div className="rounded-lg border border-bad/30 bg-bad-soft p-3 text-sm" role="alert">{erro}</div>}
        {res && !res.ok && <div className="rounded-lg border border-line bg-panel p-6 text-sm text-ink-soft">{res.avisos[0] ?? "Informe o preço de venda."}</div>}
        {!res && !erro && <div className="rounded-lg border border-line bg-panel p-6 text-sm text-ink-mute">Calculando…</div>}
        {r && st && (
          <>
            <section className="rounded-lg border border-line bg-panel p-4 md:p-5" aria-live="polite" data-testid="calc-resultado">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-ink-soft"><Light tone={st.tone} />{st.label}</div>
                  <div className={`mt-1 font-display text-[clamp(2.6rem,5vw,3.75rem)] font-bold leading-none tracking-[-0.02em] ${(r.lucro ?? 0) < 0 ? "text-bad" : "text-accent"}`} data-testid="calc-lucro">{fmt(r.lucro, "brl")}</div>
                  <div className="mt-1 text-sm text-ink-soft">{semCusto ? "sobra por unidade para pagar o produto" : r.ads?.modo === "aporte" ? "de lucro médio por unidade, somando vendas orgânicas e via Ads" : "de lucro por unidade vendida"}, no {r.tipo === "premium" ? "Premium" : "Clássico"}{r.preco !== r.preco_efetivo ? ` com ${fmt(1 - (r.preco_efetivo ?? 0) / (r.preco ?? 1), "pct0")} de desconto` : ""}</div>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                  <Figura label="Margem" value={fmt(r.margem, "pct")} tone={(r.margem ?? 0) < 0 ? "bad" : undefined} />
                  <Figura label="ROI" value={semCusto ? "—" : fmt(r.roi, "pct0")} note="lucro ÷ custo" />
                  <Figura label="Markup" value={semCusto ? "—" : fmt(r.markup, "num2")} note="preço ÷ custo" />
                  <Figura label="Você recebe" value={fmt(r.repasse, "brl")} note="após comissão e envio" />
                </div>
              </div>
              {semCusto ? (
                <div className="mt-5 rounded-md border border-dashed border-warn/60 px-4 py-3 text-sm">
                  Informe o <button type="button" className="font-semibold text-brand underline" onClick={() => document.getElementById("pc-custo")?.focus()}>custo do produto</button> para ver preço mínimo, preço para a margem alvo, desconto máximo e ROAS de equilíbrio. Sem ele, esses números sairiam errados.
                </div>
              ) : (
                <>
                  <Regua r={r} />
                  <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 md:grid-cols-4">
                    <Figura label="Preço mínimo" value={fmt(r.preco_minimo, "brl")} note="lucro zero" />
                    <div>
                      <Figura label={`Preço para margem ${fmt(r.margem_alvo, "pct0")}`} value={fmt(r.preco_alvo, "brl")} />
                      {isNum(r.preco_alvo) && Math.abs(vitrine(r.preco_alvo) - (r.preco ?? 0)) > 0.005 && (
                        <button type="button" className="text-xs font-medium text-brand hover:underline" onClick={() => set("preco")(txt(vitrine(r.preco_alvo ?? 0)))}>usar {fmt(vitrine(r.preco_alvo ?? 0), "brl")}</button>
                      )}
                    </div>
                    <Figura label="Desconto máximo" value={fmt(r.desconto_max, "pct")} note={`mantém margem ${fmt(r.margem_min, "pct0")}`} />
                    {r.ads?.modo === "aporte"
                      ? <Figura label="Ads por unidade" value={fmt(r.ads.custo_unit, "brl")} note={`${fmt(r.ads.pct_efetivo, "pct2")} do preço, na média`} />
                      : <Figura label="ROAS de equilíbrio" value={isNum(r.roas_equilibrio) ? fmt(r.roas_equilibrio, "x") : "sem lucro"} note="abaixo disso, o Ads come o lucro" />}
                  </div>
                </>
              )}
            </section>

            {r.ads && r.ads.modo === "aporte" && <Origem r={r} semCusto={semCusto} />}

            {r.avisos.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm" data-testid="calc-avisos">
                {r.avisos.map((a) => <p key={a}>{a}</p>)}
              </div>
            )}

            <div className="grid gap-4 xl:grid-cols-2">
              <section className="rounded-lg border border-line bg-panel p-4">
                <h3 className="text-sm font-semibold">Para onde vai o preço</h3>
                <p className="mb-3 text-xs text-ink-mute">Cada parte por unidade vendida. Comissão, imposto e Ads incidem sobre o preço{r.preco !== r.preco_efetivo ? " já com desconto" : ""}.</p>
                <Destino r={r} semCusto={semCusto} />
              </section>
              <section className="rounded-lg border border-line bg-panel p-4">
                <h3 className="text-sm font-semibold">Clássico ou Premium no mesmo preço</h3>
                <p className="mb-3 text-xs text-ink-mute">O Premium dá parcelamento sem juros e cobra mais comissão.</p>
                <div className="grid grid-cols-2 gap-3">
                  {(["classico", "premium"] as const).map((t) => {
                    const x = r[t]!;
                    const sel = r.tipo === t;
                    return (
                      <button type="button" key={t} onClick={() => set("tipo")(t)} aria-pressed={sel}
                        className={`rounded-md border p-3 text-left ${sel ? "border-brand bg-brand-soft" : "border-line hover:border-ink-mute/60"}`}>
                        <div className="text-sm font-semibold">{t === "classico" ? "Clássico" : "Premium"}<span className="ml-1.5 font-normal text-ink-mute">{fmt(x.comissao, "pct")}</span></div>
                        <div className={`mt-1 font-display text-xl font-bold ${x.lucro < 0 ? "text-bad" : ""}`}>{fmt(x.lucro, "brl")}</div>
                        <div className="text-xs text-ink-soft">margem {fmt(x.margem, "pct")}</div>
                      </button>
                    );
                  })}
                </div>
                {isNum(r.preco_premium_mesmo_lucro) && (
                  <p className="mt-3 text-sm">Para o Premium dar o mesmo lucro do Clássico, o preço precisa ir a <b className="tabnum">{fmt(r.preco_premium_mesmo_lucro, "brl")}</b> ({fmt(r.preco_premium_mesmo_lucro / (r.preco ?? 1) - 1, "pcts")}). Só compensa se o parcelamento vender mais do que isso custa.</p>
                )}
              </section>
            </div>

            <div className="grid gap-4 2xl:grid-cols-2">
              <Tabela titulo="Escada de preço" nota="O mesmo produto 15% abaixo até 15% acima do preço atual." linhas={r.escada ?? []} primeira="Variação"
                rotulo={(l) => (l.fator === 0 ? "preço atual" : fmt(l.fator, "pcts"))} />
              <Tabela titulo="Quanto o desconto custa" nota="Sobre o preço de tabela. A última coluna é quanto a mais precisa vender para manter o lucro total." linhas={r.descontos ?? []} primeira="Desconto"
                rotulo={(l) => fmt(l.desconto, "pct0")} extra={{ label: "Vender a mais", v: (l) => (isNum(l.vendas_para_empatar) ? fmt(l.vendas_para_empatar, "pcts") : "não empata") }} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
