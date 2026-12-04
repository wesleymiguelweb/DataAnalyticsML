import { useState } from "react";
import { setVinculo } from "../api";
import { fmt } from "../format";
import type { TabExtra } from "../types";

export default function VinculoTools({ extra, onChange }: { extra: TabExtra; onChange: () => void }) {
  const pend = extra.pendentes ?? [];
  const prods = extra.produtos ?? [];
  const vinc = extra.vinculos ?? {};
  const [sel, setSel] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const desc = (c: string) => prods.find((p) => p.codigo === c || p.codigos.split(", ").includes(c))?.desc ?? c;
  const salvar = async (id: string, codigo: string) => { setBusy(id); try { await setVinculo(id, codigo); onChange(); } finally { setBusy(null); } };
  const total = pend.reduce((s, p) => s + p.rec, 0);
  if (!pend.length && !Object.keys(vinc).length) return null;

  return (
    <div className="rounded-lg border border-warn/40 bg-panel" data-testid="vinculos">
      <button className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left" onClick={() => setAberto(!aberto)}>
        <span className="text-sm">
          <b>{pend.length} anúncios do ML sem produto confirmado no ERP</b>
          <span className="text-ink-soft"> · {fmt(total, "brl")} de receita no período ficam fora da análise de estoque até você confirmar.</span>
        </span>
        <span className="rounded-md bg-warn-soft px-3 py-1 text-xs font-medium">{aberto ? "Fechar" : "Revisar vínculos"}</span>
      </button>
      {aberto && (
        <div className="border-t border-line">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="bg-surface text-left text-xs text-ink-soft"><th className="px-3 py-2 font-medium">Anúncio no ML</th><th className="px-3 py-2 text-right font-medium">Receita</th><th className="px-3 py-2 font-medium">Produto no ERP</th><th className="px-3 py-2" /></tr></thead>
              <tbody>
                {pend.map((p) => {
                  const v = sel[p.id] ?? "";
                  return (
                    <tr key={p.id} className="border-b border-line/60">
                      <td className="px-3 py-2"><div>{p.titulo}</div><div className="text-xs text-ink-mute">ID {p.id}</div></td>
                      <td className="tabnum whitespace-nowrap px-3 py-2 text-right">{fmt(p.rec, "brl")}</td>
                      <td className="px-3 py-2">
                        <select value={v} onChange={(e) => setSel((o) => ({ ...o, [p.id]: e.target.value }))} className="w-full max-w-md rounded-md border border-line px-2 py-1 text-sm" aria-label={`Produto para ${p.id}`}>
                          <option value="">Escolha o produto…</option>
                          {p.sug && <option value={p.sug}>Sugestão do app: {p.sug_desc}</option>}
                          {prods.map((x) => <option key={x.codigos} value={x.codigo}>{x.desc} ({x.codigos})</option>)}
                        </select>
                        {p.sug && <div className="mt-0.5 text-xs text-ink-mute">Sugestão: {p.sug_desc} (nota {fmt(p.nota, "num2")}; abaixo de 0,67 o app não casa sozinho). Confira antes de confirmar.</div>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <button disabled={!v || busy === p.id} onClick={() => void salvar(p.id, v)} className="rounded-md bg-brand px-2.5 py-1 text-xs font-medium text-onfill disabled:opacity-40">Confirmar</button>
                        <button disabled={busy === p.id} onClick={() => void salvar(p.id, "-")} className="ml-1.5 rounded-md border border-line px-2.5 py-1 text-xs text-ink-soft hover:bg-surface">Não é do ERP</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {Object.keys(vinc).length > 0 && (
            <div className="flex flex-wrap gap-2 border-t border-line px-3 py-2 text-xs">
              <span className="text-ink-soft">Vínculos feitos:</span>
              {Object.entries(vinc).map(([id, c]) => (
                <span key={id} className="rounded border border-line bg-surface px-2 py-0.5">
                  {id} → {c === "-" ? "não é do ERP" : desc(c)}
                  <button className="ml-1 text-bad" aria-label={`Desfazer vínculo ${id}`} onClick={() => void salvar(id, "")}>×</button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
