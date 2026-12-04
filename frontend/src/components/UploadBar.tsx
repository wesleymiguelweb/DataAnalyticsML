import { useRef, useState } from "react";
import { resetData, upload } from "../api";
import { fmtDate } from "../format";
import type { AppState } from "../types";

interface Props {
  state: AppState | null;
  relevant: string[];
  onState: (s: AppState) => void;
  compact?: boolean;
}

export default function UploadBar({ state, relevant, onState, compact = false }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"replace" | "merge">("replace");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState(false);

  async function send(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setMsg(null);
    const done: string[] = [];
    try {
      for (const f of Array.from(files)) {
        const r = await upload(f, mode);
        onState(r.state);
        if (r.mensagem) { done.push(r.mensagem + (r.salvo === false ? " (vale só nesta sessão)" : "")); continue; }
        done.push(`${r.label}: ${r.rows.toLocaleString("pt-BR")} linhas${r.de || r.ate ? `, ${fmtDate(r.de)} a ${fmtDate(r.ate)}` : ""}${r.merged ? " (somado ao histórico)" : ""}${r.salvo === false ? " (vale só nesta sessão)" : ""}`);
      }
      setMsg({ ok: true, text: "Atualizado. " + done.join(" · ") });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const shown = state?.datasets.filter((d) => relevant.includes(d.type)) ?? [];
  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void send(e.dataTransfer.files); }}>
        <span className="font-medium text-ink-soft">Fontes:</span>
        {shown.map((d) => (
          <span key={d.type} title={d.file ?? ""} className={`flex items-center gap-1 rounded-full border px-2 py-0.5 ${!d.loaded ? "border-warn/40 bg-warn-soft" : "border-line bg-panel"}`}>
            <i className={`inline-block h-1.5 w-1.5 rounded-full ${!d.loaded ? "bg-bad" : d.origem === "amostra" ? "bg-warn" : "bg-good"}`} />
            {d.label}{d.loaded && d.ate ? ` · até ${fmtDate(d.ate)}` : !d.loaded ? " · falta" : ""}
          </span>
        ))}
        <input ref={input} type="file" multiple accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => void send(e.target.files)} data-testid="file-input" />
        <button className="rounded-full border border-brand px-2.5 py-0.5 font-medium text-brand hover:bg-brand-soft disabled:opacity-50" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Processando…" : "Enviar arquivo"}</button>
        <a href="#dados" className="text-ink-soft underline">gerenciar dados</a>
        {msg && <span className={msg.ok ? "text-good" : "text-bad"} role="status">{msg.text}</span>}
      </div>
    );
  }
  return (
    <div
      className={`rounded-lg border bg-panel p-3 ${drag ? "border-brand bg-brand-soft" : "border-line"}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void send(e.dataTransfer.files); }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <input ref={input} type="file" multiple accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => void send(e.target.files)} data-testid="file-input" />
        <button className="rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Processando…" : "Enviar relatório"}
        </button>
        <div className="flex overflow-hidden rounded-md border border-line text-xs" role="group" aria-label="Modo de atualização">
          {([["replace", "Substituir"], ["merge", "Somar ao histórico"]] as const).map(([k, l]) => (
            <button key={k} className={`px-2.5 py-1.5 ${mode === k ? "bg-ink text-onfill" : "bg-panel text-ink-soft hover:bg-surface"}`} onClick={() => setMode(k)}>{l}</button>
          ))}
        </div>
        <span className="text-xs text-ink-mute">Arraste arquivos .xlsx ou .csv aqui. O tipo do relatório é reconhecido pelo conteúdo.</span>
        <button className="ml-auto text-xs text-ink-soft underline hover:text-ink" onClick={async () => onState(await resetData())}>Voltar aos arquivos de exemplo</button>
      </div>
      {shown.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-2 text-xs">
          {shown.map((d) => (
            <span key={d.type} className={`rounded border px-2 py-1 ${d.loaded ? "border-line bg-surface" : "border-warn/40 bg-warn-soft"}`}>
              <b className="font-semibold">{d.label}</b>
              {d.loaded ? `${d.de || d.ate ? ` · ${fmtDate(d.de)} a ${fmtDate(d.ate)}` : ""} · ${d.rows.toLocaleString("pt-BR")} linhas · ` : " · sem arquivo"}
              {d.loaded && <span className={d.origem === "amostra" ? "text-warn" : "text-good"}>{d.origem === "amostra" ? "exemplo" : "enviado"}</span>}
            </span>
          ))}
        </div>
      )}
      {msg && <div className={`mt-2 text-xs ${msg.ok ? "text-good" : "text-bad"}`} role="status">{msg.text}</div>}
    </div>
  );
}
