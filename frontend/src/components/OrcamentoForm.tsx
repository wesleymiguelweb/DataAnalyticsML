import { Fragment, useEffect, useState } from "react";
import { getOrcamento, putOrcamento } from "../api";
import { brl } from "../format";
import { parseNumero } from "../numero";
import type { OrcGrade, OrcamentoResp } from "../types";

type Cell = { media: string; orc: string; gasto: string; rec: string };
type MarcaD = { orig: string; nome: string; forn: string; custo: string; cells: Record<string, Cell> };

const txt = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v).replace(".", ","));

function paraMarcas(r: OrcamentoResp): MarcaD[] {
  const m = r.meses[r.mes] ?? { orcamento: {}, gasto: {}, receita_ads: {} };
  const ra = m.receita_ads ?? {};
  return r.marcas.map((x) => ({
    orig: x.nome, nome: x.nome, forn: x.fornecedores.join(", "), custo: txt(r.custo_pct?.[x.nome]),
    cells: Object.fromEntries(r.canais.map((c) => [c, {
      media: txt(r.media_informada[x.nome]?.[c]), orc: txt(m.orcamento[x.nome]?.[c]), gasto: txt(m.gasto[x.nome]?.[c]), rec: txt(ra[x.nome]?.[c]),
    }])),
  }));
}

function mesAnterior(m: string): string {
  const [a, n] = m.split("-").map(Number);
  return n === 1 ? `${a - 1}-12` : `${a}-${String(n - 1).padStart(2, "0")}`;
}

/**
 * Grade do orçamento de Ads por marca × canal. Orçamento e gasto real valem para o mês escolhido; a média 3m informada vale para
 * qualquer mês e só é usada quando não há gasto lançado nos 3 meses anteriores. Vazio não vira zero.
 */
export default function OrcamentoForm({ mes, onMes, onSaved }: { mes: string; onMes: (m: string) => void; onSaved: () => void }) {
  const [resp, setResp] = useState<OrcamentoResp | null>(null);
  const [marcas, setMarcas] = useState<MarcaD[]>([]);
  const [dirty, setDirty] = useState(false);
  const [mmin, setMmin] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  useEffect(() => {
    let vivo = true;
    getOrcamento(mes || undefined)
      .then((r) => { if (!vivo) return; setResp(r); setMarcas(paraMarcas(r)); setMmin(txt(r.margem_min_pct)); setDirty(false); if (!mes) onMes(r.mes); })
      .catch((e: Error) => vivo && setMsg({ ok: false, t: e.message }));
    return () => { vivo = false; };
  }, [mes]);

  if (!resp) return msg ? <div className="rounded-lg border border-bad/30 bg-bad-soft p-3 text-sm">{msg.t}</div> : null;
  const R = resp;  // fixo daqui em diante: as funções abaixo leem esta versão
  const canais = R.canais;
  const mudar = (i: number, f: (m: MarcaD) => MarcaD) => { setMarcas((o) => o.map((m, j) => (j === i ? f(m) : m))); setDirty(true); };
  const setCell = (i: number, c: string, k: keyof Cell, v: string) => mudar(i, (m) => ({ ...m, cells: { ...m.cells, [c]: { ...m.cells[c], [k]: v } } }));
  const total = (m: MarcaD, k: keyof Cell) => canais.reduce((s, c) => s + (parseNumero(m.cells[c]?.[k] ?? "") ?? 0), 0);
  const totalGeral = marcas.reduce((s, m) => s + total(m, "orc"), 0);

  const copiarAnterior = () => {
    const ant = R.meses[mesAnterior(R.mes)]?.orcamento ?? {};
    setMarcas((o) => o.map((m) => ({ ...m, cells: Object.fromEntries(canais.map((c) => [c, { ...m.cells[c], orc: txt(ant[m.orig]?.[c]) }])) })));
    setDirty(true);
  };

  async function salvar() {
    setBusy(true); setMsg(null);
    try {
      const num = (s: string, onde: string) => {
        if (s.trim() === "") return null;
        const n = parseNumero(s);
        if (n === null || Number.isNaN(n)) throw new Error(`${onde}: “${s}” não é um número.`);
        return n;
      };
      const renome: Record<string, string> = Object.fromEntries(marcas.filter((m) => m.orig && m.orig !== m.nome.trim()).map((m) => [m.orig, m.nome.trim()]));
      const ren = (g: OrcGrade): OrcGrade => Object.fromEntries(Object.entries(g).map(([k, v]) => [renome[k] ?? k, v]));
      const meses: OrcamentoResp["meses"] = {};
      for (const [k, v] of Object.entries(R.meses)) if (k !== R.mes) meses[k] = { orcamento: ren(v.orcamento), gasto: ren(v.gasto), receita_ads: ren(v.receita_ads ?? {}) };
      const orc: OrcGrade = {}, gasto: OrcGrade = {}, media: OrcGrade = {}, recAds: OrcGrade = {};
      for (const m of marcas) {
        const nome = m.nome.trim();
        for (const c of canais) {
          const cel = m.cells[c];
          const o = num(cel.orc, `${nome} · ${c} · orçamento`), g = num(cel.gasto, `${nome} · ${c} · gasto`), md = num(cel.media, `${nome} · ${c} · média`);
          const rc = num(cel.rec, `${nome} · ${c} · receita de Ads`);
          if (rc !== null) (recAds[nome] ??= {})[c] = rc;
          if (o !== null) (orc[nome] ??= {})[c] = o;
          if (g !== null) (gasto[nome] ??= {})[c] = g;
          if (md !== null) (media[nome] ??= {})[c] = md;
        }
      }
      meses[R.mes] = { orcamento: orc, gasto, receita_ads: recAds };
      const custo_pct: Record<string, number> = {};
      for (const m of marcas) { const v = num(m.custo, `${m.nome.trim()} · custo`); if (v !== null) custo_pct[m.nome.trim()] = v; }
      const r = await putOrcamento({
        mes: R.mes, canais, meses, media_informada: media, custo_pct, margem_min_pct: num(mmin, "margem mínima"),
        marcas: marcas.map((m) => ({ nome: m.nome.trim(), fornecedores: m.forn.split(",").map((f) => f.trim()).filter(Boolean) })),
      });
      setResp(r); setMarcas(paraMarcas(r)); setMmin(txt(r.margem_min_pct)); setDirty(false);
      setMsg({ ok: true, t: "Orçamento salvo. A análise abaixo foi recalculada." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, t: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const campo = "w-full rounded-md border border-line bg-panel px-2 py-1.5 text-right text-sm tabnum";
  return (
    <section className="rounded-lg border border-line bg-panel p-4" data-testid="orcamento-grade">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight">Grade do orçamento</h2>
          <p className="text-xs text-ink-mute">Valores em R$/mês. Orçamento, gasto real e receita de Ads são do mês escolhido. Shopee e Amazon só entram por aqui; no Mercado Livre, gasto e receita vêm do relatório de Ads. A média 3m informada só vale onde não há gasto lançado nos 3 meses anteriores.</p>
        </div>
        <label className="ml-auto text-xs text-ink-soft" title="Lucro que você quer manter depois do Ads. Vazio: o teto de Ads é o ponto de lucro zero.">Margem mínima (% do preço)
          <input inputMode="decimal" value={mmin} onChange={(e) => { setMmin(e.target.value); setDirty(true); }} placeholder="ex.: 10"
            aria-label="Margem mínima" className="mt-1 block w-28 rounded-md border border-line px-2 py-1.5 text-right text-sm" />
        </label>
        <label className="text-xs text-ink-soft">Mês
          <input type="month" value={resp.mes} onChange={(e) => e.target.value && onMes(e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Mês do orçamento" />
        </label>
        <button onClick={copiarAnterior} className="rounded-md border border-line px-3 py-2 text-sm text-ink-soft hover:bg-surface">Copiar orçamento do mês anterior</button>
      </div>
      {resp.exemplo && <p className="mt-2 rounded-md bg-warn-soft px-3 py-1.5 text-xs">Começou com os valores da sua imagem de 03/12 (dezembro/2026). Salve para que passem a ser seus.</p>}

      <div className="mt-3 overflow-x-auto rounded-md border border-line">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-deck text-left text-xs text-deck-ink">
            <tr>
              <th className="px-3 py-2">Marca · canal</th>
              <th className="px-3 py-2 text-right">Média 3m informada</th>
              <th className="px-3 py-2 text-right">Orçamento</th>
              <th className="px-3 py-2 text-right" title="No Mercado Livre o gasto vem do relatório de Ads; preencha só se o relatório do mês faltar.">Gasto real</th>
              <th className="px-3 py-2 text-right" title="Vendas que o canal atribui aos anúncios no mês (painel de Ads da Shopee ou da Amazon). Com ela saem ACOS e ROAS.">Receita de Ads</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {marcas.map((m, i) => (
              <Fragment key={`b-${i}`}>
                <tr className="border-t border-line bg-surface">
                  <td className="px-3 py-1.5" colSpan={2}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input value={m.nome} onChange={(e) => mudar(i, (x) => ({ ...x, nome: e.target.value }))} aria-label={`Nome da marca ${i + 1}`}
                        className="w-36 rounded-md border border-line bg-panel px-2 py-1 font-semibold" />
                      <input value={m.forn} onChange={(e) => mudar(i, (x) => ({ ...x, forn: e.target.value }))} placeholder="fornecedores no ERP, separados por vírgula"
                        aria-label={`Fornecedores da marca ${m.nome}`} className="min-w-[14rem] flex-1 rounded-md border border-line bg-panel px-2 py-1 text-xs" />
                      <label className="flex items-center gap-1 text-xs text-ink-soft" title="Custo médio do produto da marca, em % do preço de venda. Com ele sai o teto de Ads.">
                        custo
                        <input inputMode="decimal" value={m.custo} onChange={(e) => mudar(i, (x) => ({ ...x, custo: e.target.value }))} placeholder="%"
                          aria-label={`Custo da marca ${m.nome}`} className="w-16 rounded-md border border-line bg-panel px-2 py-1 text-right" />
                        % do preço
                      </label>
                    </div>
                  </td>
                  <td className="px-3 py-1.5 text-right font-semibold tabnum">{brl(total(m, "orc"))}</td>
                  <td className="px-3 py-1.5 text-right text-ink-soft tabnum">{total(m, "gasto") ? brl(total(m, "gasto")) : "—"}</td>
                  <td className="px-3 py-1.5 text-right text-ink-soft tabnum">{total(m, "rec") ? brl(total(m, "rec")) : "—"}</td>
                  <td className="px-3 py-1.5 text-right">
                    <button onClick={() => { setMarcas((o) => o.filter((_, j) => j !== i)); setDirty(true); }} className="text-xs text-ink-mute hover:text-bad">remover</button>
                  </td>
                </tr>
                {canais.map((c) => (
                  <tr key={`c-${i}-${c}`} className="border-t border-line/60">
                    <td className="py-1 pl-8 pr-3 text-ink-soft">{c}</td>
                    {(["media", "orc", "gasto", "rec"] as const).map((k) => (
                      <td key={k} className="px-3 py-1">
                        <input inputMode="decimal" value={m.cells[c]?.[k] ?? ""} onChange={(e) => setCell(i, c, k, e.target.value)}
                          placeholder={c === "Mercado Livre" && (k === "gasto" || k === "rec") ? "do relatório" : "—"}
                          aria-label={`${m.nome} ${c} ${k}`} className={campo} />
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              </Fragment>
            ))}
            <tr className="border-t-2 border-line bg-surface font-semibold">
              <td className="px-3 py-2" colSpan={2}>Total distribuído</td>
              <td className="px-3 py-2 text-right tabnum">{brl(totalGeral)}</td>
              <td colSpan={3} />
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={() => { setMarcas((o) => [...o, { orig: "", nome: `Marca ${o.length + 1}`, forn: "", custo: "", cells: Object.fromEntries(canais.map((c) => [c, { media: "", orc: "", gasto: "", rec: "" }])) }]); setDirty(true); }}
          className="rounded-md border border-line px-3 py-2 text-sm text-ink-soft hover:bg-surface">+ Marca</button>
        <button disabled={busy || !dirty} onClick={() => void salvar()}
          className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50">
          {busy ? "Salvando…" : dirty ? "Salvar e recalcular" : "Salvo"}
        </button>
        {msg && <span className={`text-sm ${msg.ok ? "text-good" : "text-bad"}`}>{msg.t}</span>}
      </div>
    </section>
  );
}
