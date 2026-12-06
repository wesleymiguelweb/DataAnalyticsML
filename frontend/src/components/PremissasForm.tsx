import { useEffect, useState } from "react";
import { getPremissas, putPremissas } from "../api";
import { fmt } from "../format";
import type { PremField, PremSchema } from "../types";
import DownloadButton from "./DownloadButton";
import { parseNumero } from "../numero";

const UNIT: Record<string, string> = { pct: "%", brl: "R$", int: "" };
const FONTE: Record<string, string> = {
  informado: "bg-good-soft text-good", medido: "bg-brand-soft text-brand-dark", calculado: "bg-brand-soft text-brand-dark",
  "padrão": "bg-warn-soft text-warn", ausente: "bg-bad-soft text-bad",
};

function show(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).replace(".", ",");
}

function hint(f: PremField): string {
  if (f.fonte === "medido" && f.value !== null) return `medido: ${show(f.value)}`;
  if (f.fonte === "padrão" && f.value !== null) return `padrão: ${show(f.value)}`;
  return "vazio";
}

export default function PremissasForm({ onSaved }: { onSaved: () => void }) {
  const [sc, setSc] = useState<PremSchema | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [marcas, setMarcas] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmar, setConfirmar] = useState(false);

  const load = (s: PremSchema) => {
    setSc(s);
    const v: Record<string, string> = {};
    for (const f of s.fields) v[f.key] = s.saved[f.key] === undefined || s.saved[f.key] === null ? "" : (f.kind === "date" ? String(s.saved[f.key]) : show(s.saved[f.key]));
    if (!v.margem_modo) v.margem_modo = String(s.fields.find((f) => f.key === "margem_modo")?.value ?? "direta");
    setVals(v);
    const m: Record<string, string> = {};
    const sm = (s.saved.marcas as Record<string, unknown>) ?? {};
    for (const b of s.marcas) m[b] = sm[b] === undefined ? "" : show(sm[b]);
    setMarcas(m);
    setDirty(false);
  };
  useEffect(() => { getPremissas().then(load).catch((e: Error) => setMsg({ ok: false, t: e.message })); }, []);

  if (!sc) return <div className="text-sm text-ink-mute">{msg ? msg.t : "Carregando premissas…"}</div>;
  const set = (k: string, v: string) => { setVals((o) => ({ ...o, [k]: v })); setDirty(true); };
  const toNum = (v: string) => (v.trim() === "" ? null : parseNumero(v));

  async function save(replace = false) {
    setBusy(true);
    setMsg(null);
    try {
      const values: Record<string, unknown> = {};
      for (const f of sc!.fields) {
        const v = vals[f.key] ?? "";
        values[f.key] = f.kind === "select" || f.kind === "date" ? (v || null) : toNum(v);
        if (f.kind !== "select" && f.kind !== "date" && v.trim() !== "" && !Number.isFinite(toNum(v) as number)) throw new Error(`${f.label}: valor inválido`);
      }
      const mb: Record<string, unknown> = {};
      for (const b of sc!.marcas) mb[b] = toNum(marcas[b] ?? "");
      const r = replace ? await putPremissas({}, {}, true) : await putPremissas(values, mb);
      load(r);
      setMsg({ ok: true, t: replace ? "Premissas apagadas." : "Premissas salvas. Todas as abas foram recalculadas." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, t: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const modo = vals.margem_modo || "direta";
  return (
    <div className="space-y-4" data-testid="premissas-form">
      <div className="rounded-lg border border-line bg-panel p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-sm">
            <span className="text-ink-soft">Margem de contribuição em uso: </span>
            <b className="tabnum">{sc.margem === null ? "não definida" : fmt(sc.margem, "pct")}</b>
            <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${FONTE[sc.margem_fonte] ?? ""}`}>{sc.margem_fonte}</span>
            <div className="text-xs text-ink-mute">{sc.margem_nota}</div>
          </div>
          <div className="ml-auto flex gap-2">
            <button className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50" disabled={busy || !dirty} onClick={() => save()}>
              {busy ? "Salvando…" : dirty ? "Salvar e recalcular" : "Salvo"}
            </button>
            {confirmar ? (
              <span className="flex items-center gap-1.5 text-xs">
                <span className="text-bad">Apagar todas as premissas?</span>
                <button className="rounded-md bg-bad px-3 py-2 font-medium text-onfill" disabled={busy} onClick={() => { setConfirmar(false); void save(true); }}>Sim, apagar</button>
                <button className="rounded-md border border-line px-3 py-2" onClick={() => setConfirmar(false)}>Cancelar</button>
              </span>
            ) : (
              <button className="rounded-md border border-line px-3 py-2 text-xs text-ink-soft hover:bg-surface" disabled={busy} onClick={() => setConfirmar(true)}>Apagar tudo</button>
            )}
          </div>
        </div>
        {sc.avisos.map((a) => <div key={a} className="mt-2 rounded bg-warn-soft px-3 py-1.5 text-xs">{a}</div>)}
        {msg && <div className={`mt-2 text-xs ${msg.ok ? "text-good" : "text-bad"}`} role="status">{msg.t}</div>}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {sc.groups.map((g) => {
          const fields = sc.fields.filter((f) => f.group === g.id && (!f.when || f.when === modo));
          return (
            <fieldset key={g.id} className="rounded-lg border border-line bg-panel p-4">
              <legend className="px-1 text-sm font-semibold">{g.label}</legend>
              <p className="mb-3 text-xs text-ink-soft">{g.help}</p>
              <div className="space-y-3">
                {fields.map((f) => (
                  <label key={f.key} className="block">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-medium">{f.label}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] ${FONTE[f.fonte] ?? ""}`}>{f.fonte}</span>
                    </div>
                    {f.kind === "date" ? (
                      <input type="date" value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm" aria-label={f.label} />
                    ) : f.kind === "select" ? (
                      <select value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm" aria-label={f.label}>
                        {(f.options ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    ) : (
                      <div className="mt-1 flex items-center rounded-md border border-line focus-within:border-brand">
                        {f.kind === "brl" && <span className="pl-2 text-xs text-ink-mute">R$</span>}
                        <input inputMode="decimal" value={vals[f.key] ?? ""} placeholder={hint(f)} onChange={(e) => set(f.key, e.target.value)}
                          className="w-full rounded-md px-2 py-1.5 text-sm outline-none" aria-label={f.label} />
                        {f.kind === "pct" && <span className="pr-2 text-xs text-ink-mute">{UNIT[f.kind]}</span>}
                      </div>
                    )}
                    <div className="mt-0.5 text-xs text-ink-mute">{f.default_label && f.fonte === "padrão" ? `Padrão em uso: ${f.default_label} ` : ""}{f.help}</div>
                  </label>
                ))}
              </div>
              {g.id === "margem" && (
                <div className="mt-4 border-t border-line pt-3">
                  <div className="text-sm font-medium">Margem por marca (%)</div>
                  <p className="mb-2 text-xs text-ink-mute">Opcional. Substitui a margem média nas campanhas e anúncios da marca (marca lida no título). Deixe vazio para usar a média.</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {sc.marcas.map((b) => (
                      <label key={b} className="text-xs">
                        <span className="text-ink-soft">{b}</span>
                        <input inputMode="decimal" value={marcas[b] ?? ""} onChange={(e) => { setMarcas((o) => ({ ...o, [b]: e.target.value })); setDirty(true); }}
                          className="mt-0.5 w-full rounded-md border border-line px-2 py-1 text-sm" aria-label={`Margem ${b}`} placeholder="média" />
                      </label>
                    ))}
                  </div>
                  <p className="mt-3 text-xs text-ink-soft">
                    Margem por anúncio: baixe o modelo de custos, preencha custo ou margem dos produtos que souber e envie pelo botão “Enviar arquivo”.
                  </p>
                  <div className="mt-2"><DownloadButton name="custos">Baixar modelo de custos</DownloadButton></div>
                </div>
              )}
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
