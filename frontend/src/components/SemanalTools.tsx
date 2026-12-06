import { useState } from "react";
import { addAjuste, delAjuste } from "../api";
import type { TabExtra } from "../types";
import DownloadButton from "./DownloadButton";

const ACOES = ["Subir ROAS objetivo", "Baixar ROAS objetivo", "Aumentar orçamento", "Reduzir orçamento", "Pausar", "Reativar", "Trocar anúncios da campanha", "Ajustar preço", "Outro"];

export default function SemanalTools({ extra, semana, onSemana, onChange }: { extra: TabExtra; semana: string; onSemana: (s: string) => void; onChange: () => void }) {
  const d0 = new Date();
  const today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, "0")}-${String(d0.getDate()).padStart(2, "0")}`;
  const [f, setF] = useState({ data: today, camp: "", acao: ACOES[0], detalhe: "", nota: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sel = semana || extra.semana || "";

  async function add() {
    if (!f.camp) { setErr("Escolha a campanha."); return; }
    setBusy(true); setErr(null);
    try { await addAjuste(f); setF((o) => ({ ...o, detalhe: "", nota: "" })); onChange(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-panel p-3 text-sm">
        <label className="flex flex-col gap-0.5 text-xs"><span className="font-medium text-ink-soft">Semana analisada</span>
          <select value={sel} onChange={(e) => onSemana(e.target.value)} className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Semana analisada">
            {(extra.semanas ?? []).slice().reverse().map((w) => <option key={w.de} value={w.de}>Semana de {w.label}</option>)}
          </select>
        </label>
        <DownloadButton name="semanal" semana={sel || undefined}>Baixar plano da semana (Excel)</DownloadButton>
        <span className="text-xs text-ink-mute">Para analisar uma semana nova, envie o relatório de campanhas com “Somar ao histórico”.</span>
      </div>
      <div className="rounded-lg border border-line bg-panel p-3">
        <div className="mb-2 text-sm font-semibold">Registrar ajuste feito</div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[150px_1fr_1fr_1fr_auto]">
          <input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Data do ajuste" />
          <select value={f.camp} onChange={(e) => setF({ ...f, camp: e.target.value })} className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Campanha">
            <option value="">Campanha…</option>
            {(extra.campanhas ?? []).map((c) => <option key={c}>{c}</option>)}
          </select>
          <select value={f.acao} onChange={(e) => setF({ ...f, acao: e.target.value })} className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Ajuste">
            {ACOES.map((a) => <option key={a}>{a}</option>)}
          </select>
          <input value={f.detalhe} onChange={(e) => setF({ ...f, detalhe: e.target.value })} placeholder="Detalhe (ex.: 12x → 10,8x)" className="rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Detalhe" />
          <button className="rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50" disabled={busy} onClick={() => void add()}>Registrar</button>
        </div>
        {err && <div className="mt-1 text-xs text-bad">{err}</div>}
        {(extra.ajustes ?? []).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {(extra.ajustes ?? []).map((a) => (
              <span key={a.id} className="flex items-center gap-1 rounded border border-line bg-surface px-2 py-1">
                {a.data} · {a.camp} · {a.acao}{a.detalhe ? ` (${a.detalhe})` : ""}
                <button className="ml-1 text-bad hover:underline" aria-label={`Apagar ajuste ${a.camp}`} onClick={async () => { await delAjuste(a.id); onChange(); }}>×</button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
