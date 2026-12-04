import { useState } from "react";
import { baixar } from "../api";

export default function DownloadButton({ name, semana, children, primary = false, disabled = false }: { name: string; semana?: string; children: React.ReactNode; primary?: boolean; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <button type="button" disabled={busy || disabled}
        className={primary ? "rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50" : "rounded-md border border-line px-3 py-2 text-sm hover:bg-surface disabled:opacity-50"}
        onClick={async () => { setBusy(true); setErr(null); try { await baixar(name, semana); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>
        {busy ? "Gerando…" : children}
      </button>
      {err && <span className="mt-1 max-w-xs text-xs text-bad" role="alert">{err}</span>}
    </span>
  );
}
