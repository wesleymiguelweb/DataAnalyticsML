import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { WEB } from "./api";
import { onProgress, ready } from "./web/runtime";
import "@fontsource/red-hat-text/400.css";
import "@fontsource/red-hat-text/500.css";
import "@fontsource/red-hat-text/600.css";
import "@fontsource/red-hat-text/700.css";
import "@fontsource/red-hat-display/700.css";
import "./index.css";

function Boot() {
  const [ok, setOk] = useState(!WEB);
  const [msg, setMsg] = useState("Preparando…");
  const [err, setErr] = useState<string | null>(null);
  const [t0] = useState(Date.now());
  const [seg, setSeg] = useState(0);
  useEffect(() => {
    if (!WEB) return;
    onProgress(setMsg);
    const iv = setInterval(() => setSeg(Math.round((Date.now() - t0) / 1000)), 1000);
    ready.then(() => setOk(true)).catch((e: Error) => setErr(e.message)).finally(() => clearInterval(iv));
    return () => clearInterval(iv);
  }, [t0]);
  if (ok) return <App />;
  return (
    <div className="deck flex min-h-screen items-center justify-center bg-deck p-6">
      <div className="w-full max-w-md">
        <div className="font-display text-3xl font-bold leading-tight tracking-[-0.02em] text-deck-ink">Crescimento ML</div>
        <div className="text-sm text-deck-soft">cockpit da conta no Mercado Livre</div>
        {err ? (
          <p className="mt-6 rounded-md border border-deck-bad/50 px-3 py-2 text-sm text-deck-ink" role="alert">Não consegui iniciar o motor de cálculo: {err}. Recarregue a página; se persistir, abra pelo navegador do computador.</p>
        ) : (
          <>
            <div className="mt-8 h-1 w-full overflow-hidden rounded bg-deck-tile"><div className="h-full w-1/3 animate-pulse rounded bg-accent" /></div>
            <p className="mt-3 text-sm text-deck-ink" data-testid="boot-msg">{msg}</p>
            <p className="mt-1 text-xs text-deck-soft">{seg}s · na primeira abertura o navegador baixa o motor Python (cerca de 50 MB); depois fica guardado.</p>
          </>
        )}
      </div>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Boot />
  </React.StrictMode>,
);
