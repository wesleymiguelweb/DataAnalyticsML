import { useMemo, useState } from "react";
import { putCadastro } from "../api";
import { fmt } from "../format";
import { parseNumero } from "../numero";
import type { BaseCustoAnuncio, BaseCustoProduto } from "../types";
import DownloadButton from "./DownloadButton";

/** Base de custos: baixar a planilha pré-preenchida, ou informar aqui mesmo o custo dos produtos e a composição dos anúncios. */
const inp = "w-full rounded-md border border-line bg-panel px-2 py-1 text-sm text-ink";
const txt = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
const N = 25;

export default function BaseCustosForm({ d, onSaved }: { d: { anuncios: BaseCustoAnuncio[]; produtos: BaseCustoProduto[] }; onSaved: () => void }) {
  const [aba, setAba] = useState<"produtos" | "anuncios">("produtos");
  const [busca, setBusca] = useState("");
  const [soSem, setSoSem] = useState(true);
  const [mais, setMais] = useState(1);
  const [edP, setEdP] = useState<Record<string, string>>({});
  const [edA, setEdA] = useState<Record<string, { comp: string; custo: string; emb: string }>>({});
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  const q = busca.trim().toLowerCase();
  const produtos = useMemo(() => d.produtos.filter((p) => (!soSem || p.custo === null || p.custo_inf !== null)
    && (!q || p.ean.includes(q) || p.descricao.toLowerCase().includes(q) || p.marca.toLowerCase().includes(q))), [d.produtos, soSem, q]);
  const anuncios = useMemo(() => d.anuncios.filter((a) => (!soSem || a.custo === null || a.comp_inf || a.custo_inf !== null)
    && (!q || a.idn.includes(q.replace(/\D/g, "") || "§") || a.titulo.toLowerCase().includes(q) || a.comp.includes(q))), [d.anuncios, soSem, q]);
  const nEd = Object.keys(edP).length + Object.keys(edA).length;

  async function salvar() {
    const prod: Record<string, unknown>[] = [];
    const anun: Record<string, Record<string, unknown>> = {};
    for (const [ean, v] of Object.entries(edP)) {
      const n = parseNumero(v);
      if (Number.isNaN(n) || (n !== null && n < 0)) { setMsg({ ok: false, t: `Custo de ${ean}: “${v}” não é um valor válido.` }); return; }
      prod.push({ ean, custo_unitario: n });
    }
    for (const [idn, v] of Object.entries(edA)) {
      const a = d.anuncios.find((x) => x.idn === idn);
      const c = parseNumero(v.custo), e = parseNumero(v.emb);
      if (Number.isNaN(c) || Number.isNaN(e)) { setMsg({ ok: false, t: `Anúncio ${idn}: valor inválido.` }); return; }
      anun[idn] = { comp: v.comp, custo_unit: c, embalagem_venda: e, obs: a?.obs ?? "" };
    }
    setSalvando(true); setMsg(null);
    try {
      await putCadastro({ ...(prod.length ? { produtos_parcial: prod } : {}), ...(Object.keys(anun).length ? { anuncios_parcial: anun } : {}) });
      setEdP({}); setEdA({});
      setMsg({ ok: true, t: `Salvo: ${prod.length ? `${prod.length} ${prod.length === 1 ? "produto" : "produtos"}` : ""}${prod.length && Object.keys(anun).length ? " e " : ""}${Object.keys(anun).length ? `${Object.keys(anun).length} ${Object.keys(anun).length === 1 ? "anúncio" : "anúncios"}` : ""}. As telas foram recalculadas.` });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, t: (err as Error).message });
    } finally { setSalvando(false); }
  }

  const lista = aba === "produtos" ? produtos : anuncios;
  return (
    <div className="mt-3 rounded-lg border border-line bg-panel p-4" data-testid="base-custos">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">Preencher os custos</h3>
          <p className="mt-0.5 max-w-3xl text-sm text-ink-soft">
            Para muitos produtos, baixe a planilha: ela traz cada produto e cada anúncio com o que o app já sabe, e as colunas amarelas para você preencher.
            Envie de volta pelo botão “Enviar arquivo” acima. Para poucos, preencha aqui.
          </p>
        </div>
        <DownloadButton name="base_custos" primary>Baixar base de custos (Excel)</DownloadButton>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <div className="flex overflow-hidden rounded-md border border-line text-sm" role="group" aria-label="O que editar">
          {([["produtos", `Produtos (${produtos.length})`], ["anuncios", `Anúncios (${anuncios.length})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => { setAba(k); setMais(1); }} aria-pressed={aba === k} className={`px-3 py-1.5 ${aba === k ? "bg-ink text-onfill" : "bg-panel text-ink-soft hover:bg-surface"}`}>{l}</button>
          ))}
        </div>
        <input value={busca} onChange={(e) => { setBusca(e.target.value); setMais(1); }} placeholder={aba === "produtos" ? "Buscar EAN, descrição ou marca" : "Buscar número, título ou EAN"}
          className="min-w-[16rem] flex-1 rounded-md border border-line bg-panel px-2.5 py-1.5 text-sm" aria-label="Buscar" />
        <label className="flex items-center gap-1.5 text-sm text-ink-soft"><input type="checkbox" checked={soSem} onChange={(e) => setSoSem(e.target.checked)} /> Só os sem custo</label>
      </div>
      <div className="mt-2 overflow-x-auto">
        {aba === "produtos" ? (
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-ink-mute">
              <th className="py-1.5 pr-2 font-medium">Produto</th><th className="pr-2 font-medium">Marca</th>
              <th className="pr-2 text-right font-medium">Faturamento sem custo</th><th className="pr-2 font-medium">Custo hoje</th><th className="w-36 font-medium">Custo unitário (R$)</th>
            </tr></thead>
            <tbody>
              {produtos.slice(0, N * mais).map((p) => (
                <tr key={p.ean} className="border-b border-line/60 align-top">
                  <td className="py-1.5 pr-2"><div className="line-clamp-1">{p.descricao || "(sem descrição)"}</div><div className="tabnum text-xs text-ink-mute">{p.ean}</div></td>
                  <td className="pr-2 text-xs">{p.marca}</td>
                  <td className="tabnum pr-2 text-right">{fmt(p.rec_sem, "brl")}</td>
                  <td className="pr-2 text-xs text-ink-soft">{p.custo !== null ? `${fmt(p.custo, "brl")} · ${p.fonte}` : "sem custo"}{p.sugestao !== null && p.custo === null ? ` · tabela: ${fmt(p.sugestao, "brl")}` : ""}</td>
                  <td><input className={inp} inputMode="decimal" aria-label={`Custo unitário de ${p.ean}`} placeholder={p.custo_inf === null ? "R$" : ""}
                    value={edP[p.ean] ?? txt(p.custo_inf)} onChange={(e) => setEdP((o) => ({ ...o, [p.ean]: e.target.value }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full min-w-[860px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-ink-mute">
              <th className="py-1.5 pr-2 font-medium">Anúncio</th><th className="pr-2 font-medium">Composição encontrada</th><th className="pr-2 font-medium">Custo hoje</th>
              <th className="w-56 pr-2 font-medium">Composição (EAN x quantidade)</th><th className="w-28 pr-2 font-medium">Custo por unidade</th><th className="w-24 font-medium">Embalagem</th>
            </tr></thead>
            <tbody>
              {anuncios.slice(0, N * mais).map((a) => {
                const e = edA[a.idn] ?? { comp: a.comp_inf, custo: txt(a.custo_inf), emb: txt(a.emb_inf) };
                const set = (k: "comp" | "custo" | "emb", v: string) => setEdA((o) => ({ ...o, [a.idn]: { ...e, [k]: v } }));
                return (
                  <tr key={a.idn} className="border-b border-line/60 align-top">
                    <td className="py-1.5 pr-2"><div className="line-clamp-1">{a.titulo}</div><div className="tabnum text-xs text-ink-mute">{a.idn} · {fmt(a.rec, "brl")}</div></td>
                    <td className="pr-2 text-xs"><div className="tabnum">{a.comp || "—"}</div><div className="text-ink-mute">{a.comp_fonte}</div></td>
                    <td className="pr-2 text-xs text-ink-soft">{a.custo !== null ? `${fmt(a.custo, "brl")} · ${a.fonte}` : "sem custo"}</td>
                    <td className="pr-2"><input className={inp} aria-label={`Composição de ${a.idn}`} placeholder="só se a encontrada estiver errada" value={e.comp} onChange={(ev) => set("comp", ev.target.value)} /></td>
                    <td className="pr-2"><input className={inp} inputMode="decimal" aria-label={`Custo por unidade de ${a.idn}`} placeholder="R$" value={e.custo} onChange={(ev) => set("custo", ev.target.value)} /></td>
                    <td><input className={inp} inputMode="decimal" aria-label={`Embalagem de ${a.idn}`} placeholder="R$" value={e.emb} onChange={(ev) => set("emb", ev.target.value)} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!lista.length && <p className="py-4 text-center text-sm text-ink-mute">Nada para mostrar com este filtro.</p>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {lista.length > N * mais && <button className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-surface" onClick={() => setMais((m) => m + 1)}>Mostrar mais {Math.min(N, lista.length - N * mais)}</button>}
        <span className="text-xs text-ink-mute">{Math.min(lista.length, N * mais)} de {lista.length}</span>
        <button className="ml-auto rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-onfill hover:bg-brand-dark disabled:opacity-50" disabled={!nEd || salvando} onClick={() => void salvar()}>
          {salvando ? "Salvando…" : nEd ? `Salvar ${nEd} ${nEd === 1 ? "alteração" : "alterações"}` : "Salvar"}
        </button>
        {msg && <span className={`w-full text-sm ${msg.ok ? "text-good" : "text-bad"}`} role="status">{msg.t}</span>}
      </div>
    </div>
  );
}
