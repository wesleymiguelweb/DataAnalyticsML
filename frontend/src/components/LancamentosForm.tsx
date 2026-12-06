import { useEffect, useState } from "react";
import { getLancamentos, putLancamentos } from "../api";
import { parseNumero } from "../numero";
import type { Lancamento, LancamentoCampo } from "../types";

/** Cada linha guarda o texto digitado; a conversão para número acontece só ao salvar. */
type Linha = Record<string, string>;

function paraLinha(l: Lancamento, campos: LancamentoCampo[]): Linha {
  const r: Linha = { nome: l.nome ?? "", de: l.de ?? "", ate: l.ate ?? "" };
  for (const c of campos) {
    const v = (l as unknown as Record<string, unknown>)[c.key];
    r[c.key] = v === null || v === undefined ? "" : String(v).replace(".", ",");
  }
  return r;
}

/**
 * Lançamentos do período: tarifas, fretes, Full, devoluções, Ads e, quando você tiver, impostos e custo dos produtos.
 * Abre sozinho quando o período escolhido na tela ainda não foi cadastrado.
 */
export default function LancamentosForm({ de, ate, onSaved }: { de: string; ate: string; onSaved: () => void }) {
  const [campos, setCampos] = useState<LancamentoCampo[]>([]);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  useEffect(() => {
    getLancamentos()
      .then((r) => { setCampos(r.campos); setLinhas(r.itens.map((l) => paraLinha(l, r.campos))); setDirty(false); })
      .catch((e: Error) => setMsg({ ok: false, t: e.message }));
  }, []);

  const cadastrado = linhas.some((l) => l.de === de && l.ate === ate);

  const set = (i: number, k: string, v: string) => {
    setLinhas((o) => o.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
    setDirty(true);
  };
  const adicionar = () => {
    setLinhas((o) => [...o, { nome: "", de, ate }]);
    setDirty(true);
  };
  const remover = (i: number) => {
    setLinhas((o) => o.filter((_, j) => j !== i));
    setDirty(true);
  };

  async function salvar() {
    setBusy(true);
    setMsg(null);
    try {
      const itens = linhas.map((l, i) => {
        const o: Record<string, unknown> = { nome: l.nome, de: l.de, ate: l.ate };
        for (const c of campos) {
          const raw = (l[c.key] ?? "").trim();
          const n = parseNumero(raw);
          if (n !== null && Number.isNaN(n)) throw new Error(`Período ${i + 1}: “${c.label}” não é um número (“${raw}”).`);
          o[c.key] = n;
        }
        return o;
      });
      const r = await putLancamentos(itens);
      setCampos(r.campos);
      setLinhas(r.itens.map((l) => paraLinha(l, r.campos)));
      setDirty(false);
      setMsg({ ok: true, t: "Lançamentos salvos. O controle foi recalculado." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, t: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details open={!cadastrado} className="mb-6 rounded-lg border border-line bg-surface p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Lançamentos do período · {linhas.length} cadastrado(s) · {cadastrado ? "o período da tela está cadastrado" : "o período da tela ainda não está cadastrado"}
      </summary>
      <p className="mt-2 text-xs text-ink-mute">
        Informe o que os relatórios não trazem. Um período por bloco, com início e fim exatos. Campo marcado com * é obrigatório:
        vazio, ele impede salvar. Campo opcional vazio não vira zero: impostos e custo dos produtos usam a premissa das Premissas.
        Pode digitar 7.499 ou 7499,00.
      </p>

      {linhas.length === 0 && <p className="mt-3 text-sm text-ink-soft">Nenhum período cadastrado. Use “+ Período”.</p>}

      {linhas.map((l, i) => (
        <div key={i} className="mt-3 rounded-md border border-line p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-ink-soft">
              Nome
              <input value={l.nome} onChange={(e) => set(i, "nome", e.target.value)} className="mt-1 block w-44 rounded-md border border-line px-2 py-1.5 text-sm" aria-label={`Nome do período ${i + 1}`} />
            </label>
            <label className="text-xs text-ink-soft">
              Início *
              <input type="date" value={l.de} onChange={(e) => set(i, "de", e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-1.5 text-sm" aria-label={`Início do período ${i + 1}`} />
            </label>
            <label className="text-xs text-ink-soft">
              Fim *
              <input type="date" value={l.ate} onChange={(e) => set(i, "ate", e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-1.5 text-sm" aria-label={`Fim do período ${i + 1}`} />
            </label>
            <button onClick={() => remover(i)} className="ml-auto rounded-md border border-line px-3 py-1.5 text-xs text-ink-soft hover:bg-surface">Remover</button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {campos.map((c) => (
              <label key={c.key} className="text-xs text-ink-soft" title={c.ajuda}>
                {c.label}{c.obrigatorio && <span className="text-bad"> *</span>}
                <input
                  inputMode="decimal"
                  value={l[c.key] ?? ""}
                  onChange={(e) => set(i, c.key, e.target.value)}
                  placeholder={c.obrigatorio ? "obrigatório" : "vazio = premissa"}
                  className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm"
                  aria-label={`${c.label} — período ${i + 1}`}
                />
              </label>
            ))}
          </div>
        </div>
      ))}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={adicionar} className="rounded-md border border-line px-3 py-2 text-sm text-ink-soft hover:bg-surface">+ Período</button>
        <button
          disabled={busy || !dirty}
          onClick={() => void salvar()}
          className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50"
        >
          {busy ? "Salvando…" : dirty ? "Salvar e recalcular" : "Salvo"}
        </button>
        {msg && <span className={`text-sm ${msg.ok ? "text-good" : "text-bad"}`}>{msg.t}</span>}
      </div>
    </details>
  );
}
