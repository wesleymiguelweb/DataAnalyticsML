import { useEffect, useState } from "react";
import { putPremissas } from "../api";
import { fmt, isNum } from "../format";
import type { LinhaCusto, MesResultado, ResultadoData } from "../types";
import { Delta, rel } from "./CampaignsView";

const txt = (n: number | null | undefined) => (isNum(n) ? String(Math.round(n * 100) / 100).replace(".", ",") : "");
function num(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const x = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(x) ? x : null;
}

const DICA: Record<string, string> = {
  comissao_pct: "Clássico 10–14%, Premium 15–19%, conforme a categoria",
  imposto_pct: "Simples costuma ficar entre 4% e 6%; MEI não paga por venda",
  frete_unit: "o que você paga de envio por pedido, na média",
  custo_fixo_unit: "embalagem, etiqueta e manuseio por pedido",
  outros_var_pct: "gateway, antecipação, devoluções",
  custo_produto_pct: "quanto o produto custa em % do preço de venda",
  custo_fixo_mes: "aluguel, equipe, sistemas, contador",
};

function Editor({ m, salvar, salvando }: { m: MesResultado; salvar: (v: Record<string, unknown>) => void; salvando: boolean }) {
  const linhas = m.linhas;
  const [vals, setVals] = useState<Record<string, string>>({});
  useEffect(() => {
    const o: Record<string, string> = {};
    for (const l of linhas) o[l.key] = txt(l.entrada);
    if (!("margem_contrib" in o)) o.margem_contrib = "";
    o.custo_fixo_mes = txt(m.fixos);
    setVals(o);
  }, [m]);
  const commit = (k: string) => {
    const v = num(vals[k] ?? "");
    const atual = k === "custo_fixo_mes" ? m.fixos : linhas.find((l) => l.key === k)?.entrada ?? null;
    if (v === atual || (v === null && atual === null)) return;
    salvar(k === "custo_fixo_mes" || k === "margem_contrib" ? { [k]: v } : { [k]: v, margem_modo: "componentes" });
  };
  const campo = (k: string, label: string, un: "%" | "R$", sub?: string, falta?: boolean) => (
    <label key={k} htmlFor={`r-${k}`} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-x-3 gap-y-0.5 border-b border-line/60 py-2">
      <span className="min-w-0"><span className="block text-sm font-medium">{label}{falta && <span className="ml-1.5 text-xs font-semibold text-warn">falta</span>}</span>
        <span className="block text-xs text-ink-mute">{sub ?? DICA[k]}</span></span>
      <span className="relative">
        {un === "R$" && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-mute">R$</span>}
        <input id={`r-${k}`} inputMode="decimal" autoComplete="off" value={vals[k] ?? ""} placeholder={falta ? "informe" : "0"}
          onChange={(e) => setVals((o) => ({ ...o, [k]: e.target.value }))} onBlur={() => commit(k)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          className={`tabnum w-full rounded-md border bg-panel px-2.5 py-2 text-right text-base ${un === "R$" ? "pl-9" : "pr-7"} ${falta ? "border-warn" : "border-line"} focus:border-brand`} />
        {un === "%" && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-ink-mute">%</span>}
      </span>
    </label>
  );
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="custos">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-bold tracking-tight">Seus custos</h2>
        <span className="text-xs text-ink-mute" aria-live="polite">{salvando ? "salvando…" : "salva ao sair do campo"}</span>
      </div>
      <p className="text-sm text-ink-soft">Nenhum relatório do Mercado Livre traz estes custos. Valem para todos os meses e para o resto do app.</p>
      {m.direta ? (
        <div className="mt-2">
          {campo("margem_contrib", "Margem de contribuição média", "%", "o que sobra de cada venda depois de todos os custos, antes de Ads", m.linhas[0]?.entrada === null)}
          <button type="button" className="mt-2 text-sm font-medium text-brand hover:underline" onClick={() => salvar({ margem_modo: "componentes", margem_contrib: null })}>Detalhar custo por custo</button>
        </div>
      ) : (
        <div className="mt-2">
          {linhas.map((l) => campo(l.key, l.label, l.como === "venda" ? "R$" : "%", l.como === "venda" ? `${DICA[l.key]} (por pedido)` : DICA[l.key], l.obrigatorio && l.entrada === null))}
        </div>
      )}
      {campo("custo_fixo_mes", "Custos fixos do mês", "R$")}
      {!m.direta && <button type="button" className="mt-3 text-sm text-ink-soft hover:underline" onClick={() => salvar({ margem_modo: "direta" })}>Prefiro informar só a margem média</button>}
    </section>
  );
}

/** Cascata: do faturamento ao resultado, cada custo tirando sua parte. */
function Cascata({ m }: { m: MesResultado }) {
  const F = m.fat || 1;
  type Row = { label: string; v: number; tipo: "total" | "menos" | "sub"; nota?: string; falta?: boolean };
  const rows: Row[] = [{ label: "Faturamento bruto", v: m.fat, tipo: "total", nota: isNum(m.share_ads) ? `${fmt(m.share_ads, "pct0")} atribuído a Ads` : undefined }];
  if (m.canc > 0) rows.push({ label: "Cancelamentos e devoluções", v: m.canc, tipo: "menos" });
  for (const l of m.linhas) rows.push({ label: l.label, v: l.valor ?? 0, tipo: "menos", falta: l.valor === null && l.obrigatorio, nota: l.base });
  rows.push({ label: m.completo ? "Margem antes de Ads" : "Sobra antes dos custos que faltam", v: m.mc, tipo: "sub" });
  if (isNum(m.ads)) {
    rows.push({ label: "Ads", v: m.ads, tipo: "menos", nota: m.ads_fonte ?? undefined });
    rows.push({ label: m.completo ? "Resultado após Ads" : "Sobra após Ads, antes do que falta", v: m.rap ?? 0, tipo: "sub" });
  }
  if (isNum(m.fixos) && isNum(m.rop)) {
    rows.push({ label: "Custos fixos do mês", v: m.fixos, tipo: "menos" });
    rows.push({ label: "Resultado do mês", v: m.rop, tipo: "sub" });
  }
  let run = 0;
  return (
    <div className="space-y-1.5" data-testid="cascata">
      {rows.map((r, i) => {
        let left = 0, w = 0;
        if (r.tipo === "total") { run = r.v; left = 0; w = r.v; }
        else if (r.tipo === "menos") { left = run - r.v; w = r.v; run -= r.v; }
        else { left = Math.min(0, r.v); w = Math.abs(r.v); run = r.v; }
        const cor = r.tipo === "total" ? "bg-brand/70" : r.tipo === "menos" ? (r.label === "Ads" ? "bg-accent/80" : "bg-ink-mute/45") : r.v >= 0 ? "bg-good" : "bg-bad";
        return (
          <div key={i} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] ${r.tipo === "sub" ? "border-t border-line pt-1.5" : ""}`}>
            <div className="min-w-0 text-sm">
              <span className={r.tipo !== "menos" ? "font-semibold" : ""}>{r.tipo === "menos" ? "− " : ""}{r.label}</span>
              {r.falta && <span className="ml-1.5 text-xs font-semibold text-warn">falta informar</span>}
              {r.nota && <span className="block truncate text-xs text-ink-mute" title={r.nota}>{r.nota}</span>}
            </div>
            <div className="relative hidden h-5 rounded-sm bg-surface sm:block">
              {r.falta ? <div className="absolute inset-y-0 rounded-sm border border-dashed border-warn" style={{ left: `${(Math.max(0, run) / F) * 100}%`, width: "12%" }} />
                : <div className={`absolute inset-y-0 rounded-sm ${cor}`} style={{ left: `${(Math.max(0, left) / F) * 100}%`, width: `${Math.max(0.3, (w / F) * 100)}%` }} />}
            </div>
            <div className="tabnum w-36 whitespace-nowrap text-right text-sm">
              <span className={`${r.tipo !== "menos" ? "font-bold" : ""} ${r.tipo === "sub" && r.v < 0 ? "text-bad" : ""}`}>{r.falta ? "—" : `${r.tipo === "menos" ? "−" : ""}${fmt(r.v, "brl")}`}</span>
              <span className="ml-2 inline-block w-12 text-xs text-ink-mute">{r.falta ? "" : fmt(r.v / F, "pct")}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Equilibrio({ m, meta }: { m: MesResultado; meta: number | null }) {
  const e = m.eq!;
  const top = Math.max(m.fat, e.fat, meta ?? 0) * 1.12;
  const at = (v: number) => `${Math.min(100, (v / top) * 100)}%`;
  const roasAtual = isNum(m.ads) && isNum(m.rec_ads) && m.ads > 0 ? m.rec_ads / m.ads : null;
  return (
    <section className="rounded-lg border border-line bg-panel p-4 md:p-5" data-testid="equilibrio">
      <h2 className="font-display text-xl font-bold tracking-tight">Ponto de equilíbrio</h2>
      <p className="text-sm text-ink-soft">
        Com margem de {fmt(e.margem, "pct")} antes de Ads, {isNum(m.fixos) ? "custos fixos e " : ""}o Ads do mês se pagam a partir de <b className="text-ink">{fmt(e.fat, "brl")}</b> de faturamento.
        {isNum(e.seguranca) && (e.seguranca >= 0 ? ` A conta está ${fmt(e.seguranca, "pct0")} acima disso.` : ` A conta está ${fmt(-e.seguranca, "pct0")} abaixo disso.`)}
      </p>
      <div className="relative mt-10 h-4">
        <div className="absolute inset-0 flex overflow-hidden rounded-full">
          <div className="bg-bad/30" style={{ width: at(e.fat) }} /><div className="flex-1 bg-good/30" />
        </div>
        <div className="absolute -bottom-1 -top-1 w-[2px] bg-ink" style={{ left: at(e.fat) }} />
        {isNum(meta) && <div className="absolute -bottom-1 -top-1 w-[2px] bg-brand" style={{ left: at(meta) }} title={`meta ${fmt(meta, "brl")}`} />}
        <div className="absolute -top-9 flex -translate-x-1/2 flex-col items-center" style={{ left: at(m.fat) }}>
          <span className="whitespace-nowrap rounded bg-accent px-1.5 py-0.5 text-xs font-bold text-onfill">{m.mes} {fmt(m.fat, "brl")}</span>
          <span className="h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-accent" />
        </div>
      </div>
      <div className="relative mt-1 h-5 text-xs font-semibold text-ink-soft">
        <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: at(e.fat) }}>equilíbrio</span>
        {isNum(meta) && Math.abs(meta - e.fat) / top > 0.12 && <span className="absolute -translate-x-1/2 whitespace-nowrap text-brand" style={{ left: at(meta) }}>meta</span>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line pt-4 md:grid-cols-4">
        <Fig label="ROAS de equilíbrio" v={fmt(e.roas, "x")} nota={roasAtual ? `atual ${fmt(roasAtual, "x")}${e.incr < 1 ? `, incrementalidade ${fmt(e.incr, "pct0")}` : ""}` : undefined} />
        <Fig label="TACOS máximo" v={fmt(e.tacos_max, "pct")} nota={isNum(m.tacos) ? `atual ${fmt(m.tacos, "pct")}` : undefined} />
        <Fig label="Ads consome" v={fmt(e.ads_consome, "pct")} nota="da margem antes de Ads" />
        <Fig label="Custo de venda por pedido" v={fmt(m.custo_venda, "brl")} nota={`ticket ${fmt(m.fat / (m.vendas || 1), "brl")}, sem Ads`} />
      </div>
    </section>
  );
}

function Fig({ label, v, nota, tom }: { label: string; v: string; nota?: string; tom?: "bad" }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-ink-soft">{label}</div>
      <div className={`whitespace-nowrap font-display text-xl font-bold ${tom === "bad" ? "text-bad" : ""}`}>{v}</div>
      {nota && <div className="text-xs text-ink-mute">{nota}</div>}
    </div>
  );
}

function Meses({ d, onMes }: { d: ResultadoData; onMes: (k: string) => void }) {
  const mx = Math.max(...d.meses.map((m) => m.fat), 1);
  const completo = d.atual.completo;
  return (
    <section className="rounded-lg border border-line bg-panel" data-testid="meses">
      <div className="border-b border-line px-4 py-3">
        <h2 className="font-display text-xl font-bold tracking-tight">Mês a mês</h2>
        <p className="text-sm text-ink-soft">Os mesmos custos aplicados a cada mês; clique num mês para abrir. Ads só existe nos meses cobertos pelo relatório de campanhas ou pelo painel. O relatório não inclui campanhas excluídas, então os meses marcados “relatório” tendem a mostrar Ads menor do que foi.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-b border-line bg-surface text-xs text-ink-soft">
            <th className="px-4 py-2 text-left font-medium">Mês</th><th className="px-3 py-2 text-left font-medium">Faturamento</th>
            <th className="px-3 py-2 text-right font-medium">{completo ? "Margem antes de Ads" : "Sobra antes do que falta"}</th><th className="px-3 py-2 text-right font-medium">Ads</th>
            <th className="px-3 py-2 text-right font-medium">TACOS</th><th className="px-3 py-2 text-right font-medium">{completo ? "Resultado após Ads" : "Sobra após Ads"}</th>
          </tr></thead>
          <tbody>
            {[...d.meses].reverse().map((m) => (
              <tr key={m.k} onClick={() => onMes(m.k)} className={`cursor-pointer border-b border-line/60 last:border-0 hover:bg-surface/60 ${m.k === d.mes ? "bg-brand-soft" : ""}`}>
                <td className="px-4 py-2 font-medium">{m.mes}</td>
                <td className="px-3 py-2"><span className="flex items-center gap-2"><span className="h-2 rounded-sm bg-brand/60" style={{ width: `${(m.fat / mx) * 9}rem` }} /><span className="tabnum whitespace-nowrap">{fmt(m.fat, "brl")}</span></span></td>
                <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.mc, "brl")}</td>
                <td className="tabnum whitespace-nowrap px-3 py-2 text-right" title={m.ads_fonte ?? "sem dado de Ads"}>{isNum(m.ads) ? <>{fmt(m.ads, "brl")}{m.ads_fonte?.startsWith("relatório") && <span className="ml-1 text-xs text-ink-mute">relatório</span>}</> : <span className="text-ink-mute">sem dado</span>}</td>
                <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(m.tacos, "pct")}</td>
                <td className={`tabnum whitespace-nowrap px-3 py-2 text-right font-semibold ${(m.rap ?? 0) < 0 ? "text-bad" : ""}`}>{isNum(m.rap) ? fmt(m.rap, "brl") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function ResultView({ d, onMes, onSaved }: { d: ResultadoData; onMes: (k: string) => void; onSaved: () => void }) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const m = d.atual, p = d.anterior;
  const salvar = (v: Record<string, unknown>) => {
    setSalvando(true);
    putPremissas(v, {}).then(() => { setErro(null); onSaved(); }).catch((e: Error) => setErro(e.message)).finally(() => setSalvando(false));
  };
  const nomes: Record<string, string> = Object.fromEntries(m.linhas.map((l: LinhaCusto) => [l.key, l.label.toLowerCase()]));
  const i = d.opcoes.findIndex((o) => o.k === d.mes);
  return (
    <div className="space-y-4" data-testid="resultado">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl font-display text-[clamp(1.15rem,1.8vw,1.45rem)] font-bold leading-snug tracking-tight" data-testid="resultado-frase">
          {m.completo && isNum(m.rap)
            ? <>Em {m.mes} a conta faturou {fmt(m.fat, "brl")} e ficou com <span className={m.rap >= 0 ? "text-good" : "text-bad"}>{fmt(m.rap, "brl")}</span> depois de custos e Ads ({fmt(m.rap_pct, "pct")}).</>
            : m.completo
              ? <>Em {m.mes} a conta faturou {fmt(m.fat, "brl")} e a margem antes de Ads foi de {fmt(m.mc_pct, "pct")}.</>
              : <>Em {m.mes} a conta faturou {fmt(m.fat, "brl")}. Para saber quanto sobrou, falta informar: {m.faltam.map((k) => nomes[k] ?? k).join(", ")}.</>}
        </p>
        <div className="flex items-center gap-1.5">
          <button type="button" disabled={i <= 0} onClick={() => onMes(d.opcoes[i - 1].k)} className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm disabled:opacity-40" aria-label="Mês anterior">‹</button>
          <label htmlFor="res-mes" className="sr-only">Mês</label>
          <select id="res-mes" value={d.mes} onChange={(e) => onMes(e.target.value)} className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm">
            {d.opcoes.map((o) => <option key={o.k} value={o.k}>{o.mes}</option>)}
          </select>
          <button type="button" disabled={i >= d.opcoes.length - 1} onClick={() => onMes(d.opcoes[i + 1].k)} className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm disabled:opacity-40" aria-label="Próximo mês">›</button>
        </div>
      </div>
      {erro && <div className="rounded-lg border border-bad/30 bg-bad-soft p-3 text-sm" role="alert">{erro}</div>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section className="rounded-lg border border-line bg-panel p-4 md:p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-bold tracking-tight">Do faturamento ao resultado</h2>
            {p && <span className="text-xs text-ink-soft">faturamento <Delta v={rel(m.fat, p.fat)} /> contra {p.mes}</span>}
          </div>
          <p className="mb-4 text-sm text-ink-soft">{m.vendas.toLocaleString("pt-BR")} pedidos, {m.uni.toLocaleString("pt-BR")} unidades.</p>
          <Cascata m={m} />
          {!m.completo && isNum(m.custo_produto_max) && (
            <div className="mt-4 rounded-md border border-warn/40 bg-warn-soft px-4 py-3" data-testid="custo-max">
              <div className="text-sm">Sem o custo dos produtos não dá para fechar a conta. Mas dá para saber o limite:</div>
              <div className="mt-1 font-display text-2xl font-bold">{fmt(m.custo_produto_max, "pct")} do faturamento</div>
              <div className="text-sm text-ink-soft">é o custo máximo dos produtos para {m.mes} não dar prejuízo depois de Ads{isNum(m.fixos) ? " e custos fixos" : ""}. Se o seu custo médio é maior que isso, a conta perdeu dinheiro.</div>
            </div>
          )}
        </section>
        <Editor m={m} salvar={salvar} salvando={salvando} />
      </div>
      {m.eq && <Equilibrio m={m} meta={d.meta} />}
      <Meses d={d} onMes={onMes} />
    </div>
  );
}
