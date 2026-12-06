import { useEffect, useState } from "react";
import { scenario } from "../api";
import type { Params } from "../api";
import type { Section } from "../types";
import Sections from "./Sections";

interface Form { spend_pct: number; incrementalidade: number; beta: number; conv_close: number; top_n: number; reativar: number; target: number }
const INIT: Form = { spend_pct: 0, incrementalidade: 100, beta: 0.7, conv_close: 0, top_n: 20, reativar: 0, target: 0 };

function Slider({ label, hint, value, min, max, step, unit, onChange }: { label: string; hint?: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <div className="flex items-baseline justify-between text-sm"><span className="font-medium">{label}</span><span className="tabnum text-ink-soft">{value.toLocaleString("pt-BR")}{unit}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-brand" aria-label={label} />
      {hint && <div className="text-xs text-ink-mute">{hint}</div>}
    </label>
  );
}

export default function ScenarioPanel({ params, version, incr }: { params: Params; version: number; incr: number }) {
  const [f, setF] = useState<Form>({ ...INIT, incrementalidade: Math.round(incr * 100) });
  useEffect(() => { setF((o) => ({ ...o, incrementalidade: Math.round(incr * 100) })); }, [incr]);
  const [out, setOut] = useState<Section[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((o) => ({ ...o, [k]: v }));

  useEffect(() => {
    const ac = new AbortController();
    const t = setTimeout(() => {
      scenario({ de: params.de || null, ate: params.ate || null, ...f }, ac.signal)
        .then((r) => { setOut(r.sections); setErr(null); })
        .catch((e: Error) => { if (e.name !== "AbortError") setErr(e.message); });
    }, 300);
    return () => { clearTimeout(t); ac.abort(); };
  }, [f, params.de, params.ate, version]);

  return (
    <section id="sec-simulador">
      <div className="mb-3">
        <h2 className="text-lg font-semibold">Simulador de cenários</h2>
        <p className="text-sm text-ink-soft">Mexa nas alavancas e veja o efeito mensal. Tudo aqui é cenário: o resultado depende das premissas que você escolhe, e elas não foram testadas nos dados.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4 rounded-lg border border-line bg-panel p-4">
          <Slider label="Investimento em Ads" value={f.spend_pct} min={-50} max={100} step={5} unit="%" onChange={(v) => set("spend_pct", v)} hint="Variação sobre o gasto atual das campanhas." />
          <Slider label="Incrementalidade das vendas de Ads" value={f.incrementalidade} min={10} max={100} step={5} unit="%" onChange={(v) => set("incrementalidade", v)} hint="Parte das vendas atribuídas que não ocorreria sem o anúncio. Começa no valor das Premissas." />
          <Slider label="Resposta da receita ao gasto (β)" value={f.beta} min={0.3} max={1} step={0.05} unit="" onChange={(v) => set("beta", v)} hint="1 = receita cresce na mesma proporção do gasto; menor = retorno decrescente." />
          <hr className="border-line" />
          <Slider label="Fechar diferença de conversão" value={f.conv_close} min={0} max={100} step={5} unit="%" onChange={(v) => set("conv_close", v)} hint="Em relação a anúncios de preço parecido." />
          <Slider label="Quantos gargalos atacar" value={f.top_n} min={5} max={50} step={5} unit="" onChange={(v) => set("top_n", v)} />
          <Slider label="Recuperar anúncios inativos" value={f.reativar} min={0} max={100} step={5} unit="%" onChange={(v) => set("reativar", v)} hint="Parte do faturamento anterior que volta com a reativação." />
          <hr className="border-line" />
          <label className="block text-sm">
            <span className="font-medium">Meta de vendas por mês (R$)</span>
            <input type="number" min={0} step={1000} value={f.target || ""} placeholder="vazio: usa a meta das Premissas" onChange={(e) => set("target", Number(e.target.value) || 0)} className="mt-1 w-full rounded-md border border-line px-2.5 py-1.5" />
          </label>
          <button className="text-xs text-ink-soft underline" onClick={() => setF({ ...INIT, incrementalidade: Math.round(incr * 100) })}>Zerar alavancas</button>
        </div>
        <div>{err ? <div className="rounded-lg border border-bad/30 bg-bad-soft p-3 text-sm">{err}</div> : out ? <Sections sections={out} /> : <div className="text-sm text-ink-mute">Calculando…</div>}</div>
      </div>
    </section>
  );
}
