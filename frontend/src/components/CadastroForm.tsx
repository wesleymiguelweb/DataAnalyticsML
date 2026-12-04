import { useEffect, useMemo, useState } from "react";
import { getCadastro, putCadastro } from "../api";
import { brl } from "../format";
import { parseNumero } from "../numero";
import type { CadastroAnuncio, CadastroEnvio, CadastroProduto, CadastroResp } from "../types";

/** Cada campo guarda o texto digitado; a conversão para número acontece só ao salvar. */
type Linha = {
  ean: string; titulo: string; rec: number; vendas: number; anuncios: number; codigo_base: string;
  tipo: string; codigo_erp: string; custo_unitario: string; frete_venda: string; embalagem_venda: string;
  marca: string; marca_app: string; marca_origem: string;
};
type Anuncio = CadastroAnuncio;

const MOSTRAR = 200;

function paraLinha(p: CadastroProduto): Linha {
  const txt = (v: number | null) => (v === null || v === undefined ? "" : String(v).replace(".", ","));
  return {
    ean: p.ean, titulo: p.titulo, rec: p.rec, vendas: p.vendas, anuncios: p.anuncios, codigo_base: p.codigo_erp_base ?? "",
    tipo: p.tipo ?? "", codigo_erp: p.codigo_erp ?? "",
    custo_unitario: txt(p.custo_unitario), frete_venda: txt(p.frete_venda), embalagem_venda: txt(p.embalagem_venda),
    marca: p.marca ?? "", marca_app: p.marca_app ?? "", marca_origem: p.marca_origem ?? "",
  };
}

function numero(raw: string, rotulo: string, ean: string): number | null {
  const t = raw.trim();
  if (t === "") return null;
  const n = parseNumero(t);
  if (n === null || Number.isNaN(n)) throw new Error(`${ean}: “${rotulo}” não é um número (“${t}”).`);
  return n;
}

/**
 * Cadastro de produtos (EAN): custo unitário, tipo Clássico ou Premium, frete e embalagem por venda, código no ERP.
 * Vazio não vira zero: o produto sem custo não recebe decisão de Ads, e o campo de frete ou embalagem usa a premissa geral.
 */
export default function CadastroForm({ onSaved }: { onSaved: () => void }) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [anuncios, setAnuncios] = useState<Anuncio[]>([]);
  const [meta, setMeta] = useState<Pick<CadastroResp, "total" | "com_custo" | "com_tipo" | "sem_ean_n" | "tipo_padrao" | "com_venda" | "com_custo_venda" | "rec_custo_pct" | "sem_marca" | "marcas_orcamento"> | null>(null);
  const [filtro, setFiltro] = useState("");
  const [soSemCusto, setSoSemCusto] = useState(false);
  const [soSemMarca, setSoSemMarca] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);

  const carregar = () =>
    getCadastro()
      .then((r) => {
        setLinhas(r.produtos.map(paraLinha));
        setAnuncios(r.sem_ean);
        setMeta(r);
        setDirty(false);
      })
      .catch((e: Error) => setMsg({ ok: false, t: e.message }));

  useEffect(() => { void carregar(); }, []);

  const visiveis = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return linhas.filter((l) => (!soSemCusto || l.custo_unitario.trim() === "") && (!soSemMarca || (l.marca.trim() === "" && l.marca_app === "Pendente" && l.rec > 0))
      && (q === "" || l.ean.includes(q) || l.titulo.toLowerCase().includes(q)));
  }, [linhas, filtro, soSemCusto, soSemMarca]);

  const setProduto = (ean: string, k: keyof Linha, v: string) => {
    setLinhas((o) => o.map((l) => (l.ean === ean ? { ...l, [k]: v } : l)));
    setDirty(true);
  };
  const setAnuncio = (idn: string, v: string) => {
    setAnuncios((o) => o.map((a) => (a.idn === idn ? { ...a, ean_informado: v } : a)));
    setDirty(true);
  };

  async function salvar() {
    setBusy(true);
    setMsg(null);
    try {
      const produtos: Record<string, unknown>[] = linhas.map((l) => ({
        ean: l.ean,
        tipo: l.tipo,
        codigo_erp: l.codigo_erp.trim(),
        custo_unitario: numero(l.custo_unitario, "Custo unitário", l.ean),
        frete_venda: numero(l.frete_venda, "Frete por venda", l.ean),
        embalagem_venda: numero(l.embalagem_venda, "Embalagem por venda", l.ean),
        marca: l.marca.trim(),
      }));
      const anuncios_ean: Record<string, string> = {};
      for (const a of anuncios) {
        const e = a.ean_informado.trim();
        if (e !== "") anuncios_ean[a.idn] = e;
      }
      const envio: CadastroEnvio = { produtos, anuncios_ean };
      const r = await putCadastro(envio);
      setLinhas(r.produtos.map(paraLinha));
      setAnuncios(r.sem_ean);
      setMeta(r);
      setDirty(false);
      setMsg({ ok: true, t: "Cadastro salvo. As análises por produto foram recalculadas." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, t: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const semCusto = meta ? meta.total - meta.com_custo : 0;

  return (
    <details id="cadastro" className="mb-6 rounded-lg border border-line bg-surface p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Cadastro de produtos · {meta ? `${meta.com_custo_venda} de ${meta.com_venda} produtos que venderam têm custo (${meta.rec_custo_pct === null ? "—" : Math.round(meta.rec_custo_pct * 100) + "%"} do faturamento)` : "carregando"} · {meta ? `${meta.sem_ean_n} anúncio(s) sem EAN` : ""}
      </summary>
      <p className="mt-2 text-xs text-ink-mute">
        Informe o que os relatórios não trazem, conforme a realidade atual. O produto é identificado pelo EAN. Sem custo unitário, o produto não recebe
        decisão de Ads. Marca vazia usa a que o app achou (em cinza); “Pendente” fica fora do Ads e do faturamento por marca até você informar. Tipo vazio usa o padrão das Premissas ({meta?.tipo_padrao ?? "Premium"}). Frete e embalagem vazios usam a premissa geral.
        Pode digitar 12,50 ou 12.50.
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-xs text-ink-soft">
          Buscar por EAN ou nome
          <input value={filtro} onChange={(e) => setFiltro(e.target.value)} className="mt-1 block w-64 rounded-md border border-line px-2 py-1.5 text-sm" aria-label="Buscar produto" />
        </label>
        <label className="flex items-center gap-2 pb-2 text-xs text-ink-soft">
          <input type="checkbox" checked={soSemCusto} onChange={(e) => setSoSemCusto(e.target.checked)} />
          Só os que ainda não têm custo ({semCusto})
        </label>
        <label className="flex items-center gap-2 pb-2 text-xs text-ink-soft">
          <input type="checkbox" checked={soSemMarca} onChange={(e) => setSoSemMarca(e.target.checked)} />
          Só os sem marca ({meta?.sem_marca ?? 0} com venda)
        </label>
        <span className="pb-2 text-xs text-ink-mute">
          mostrando {Math.min(visiveis.length, MOSTRAR)} de {visiveis.length} · ordenados pelo faturamento bruto
        </span>
      </div>

      <datalist id="marcas-orcamento">{(meta?.marcas_orcamento ?? []).map((m) => <option key={m} value={m} />)}</datalist>
      <div className="mt-3 max-h-[28rem] overflow-auto rounded-md border border-line">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-surface text-left text-ink-soft">
            <tr>
              <th className="px-2 py-2">Produto (EAN)</th>
              <th className="px-2 py-2 text-right">Faturamento bruto</th>
              <th className="px-2 py-2">Tipo</th>
              <th className="px-2 py-2" title="Vazio: a marca vem do fornecedor no ERP, do nome da campanha ou do pedido casado. O que o app achou aparece em cinza.">Marca</th>
              <th className="px-2 py-2">Código no ERP</th>
              <th className="px-2 py-2">Custo unitário (R$) *</th>
              <th className="px-2 py-2">Frete por venda (R$)</th>
              <th className="px-2 py-2">Embalagem por venda (R$)</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.slice(0, MOSTRAR).map((l) => (
              <tr key={l.ean} className="border-t border-line">
                <td className="px-2 py-1.5">
                  <div className="max-w-[22rem] truncate" title={l.titulo}>{l.titulo || "(sem nome)"}</div>
                  <div className="font-mono text-[11px] text-ink-mute">{l.ean}</div>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{l.rec ? brl(l.rec) : "—"}</td>
                <td className="px-2 py-1.5">
                  <select value={l.tipo} onChange={(e) => setProduto(l.ean, "tipo", e.target.value)} aria-label={`Tipo do ${l.ean}`} className="rounded-md border border-line px-1.5 py-1">
                    <option value="">padrão</option>
                    <option value="Clássico">Clássico</option>
                    <option value="Premium">Premium</option>
                  </select>
                </td>
                <td className="px-2 py-1.5">
                  <input value={l.marca} onChange={(e) => setProduto(l.ean, "marca", e.target.value)} list="marcas-orcamento"
                    placeholder={l.marca_app && l.marca_app !== "Pendente" ? l.marca_app : "Pendente"}
                    title={l.marca_app ? `${l.marca_app === "Pendente" ? "Sem marca" : "Achada: " + l.marca_app}${l.marca_origem ? " (" + l.marca_origem + ")" : ""}. Preencha só para trocar.` : undefined}
                    aria-label={`Marca do ${l.ean}`} className={`w-28 rounded-md border px-1.5 py-1 ${l.marca === "" && l.marca_app === "Pendente" && l.rec > 0 ? "border-warn" : "border-line"}`} />
                </td>
                <td className="px-2 py-1.5">
                  <input value={l.codigo_erp} onChange={(e) => setProduto(l.ean, "codigo_erp", e.target.value)} placeholder={l.codigo_base || ""}
                    title={l.codigo_base ? `Da base de pedidos: ${l.codigo_base}. Preencha só para trocar.` : undefined}
                    aria-label={`Código ERP do ${l.ean}`} className="w-28 rounded-md border border-line px-1.5 py-1" />
                </td>
                {(["custo_unitario", "frete_venda", "embalagem_venda"] as const).map((k) => (
                  <td key={k} className="px-2 py-1.5">
                    <input
                      inputMode="decimal"
                      value={l[k]}
                      onChange={(e) => setProduto(l.ean, k, e.target.value)}
                      placeholder={k === "custo_unitario" ? "obrigatório p/ margem" : "vazio = premissa"}
                      aria-label={`${k} do ${l.ean}`}
                      className="w-32 rounded-md border border-line px-1.5 py-1"
                    />
                  </td>
                ))}
              </tr>
            ))}
            {visiveis.length === 0 && (
              <tr><td colSpan={8} className="px-2 py-4 text-center text-ink-soft">Nenhum produto com esse filtro.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {anuncios.length > 0 && (
        <div className="mt-5">
          <div className="text-sm font-semibold">Anúncios vendidos sem EAN · {anuncios.length}</div>
          <p className="mt-1 text-xs text-ink-mute">
            Esse faturamento não entra em nenhum produto até você informar o EAN do anúncio. Use o EAN de 13 dígitos do produto vendido.
          </p>
          <div className="mt-2 max-h-72 overflow-auto rounded-md border border-line">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-surface text-left text-ink-soft">
                <tr>
                  <th className="px-2 py-2">Anúncio</th>
                  <th className="px-2 py-2 text-right">Faturamento bruto</th>
                  <th className="px-2 py-2">Motivo</th>
                  <th className="px-2 py-2">EAN do produto</th>
                </tr>
              </thead>
              <tbody>
                {anuncios.map((a) => (
                  <tr key={a.idn} className="border-t border-line">
                    <td className="px-2 py-1.5">
                      <div className="max-w-[22rem] truncate" title={a.titulo}>{a.titulo || "(sem nome)"}</div>
                      <div className="font-mono text-[11px] text-ink-mute">{a.idn}</div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{a.rec ? brl(a.rec) : "—"}</td>
                    <td className="px-2 py-1.5 text-ink-soft">{a.situacao}</td>
                    <td className="px-2 py-1.5">
                      <input value={a.ean_informado} onChange={(e) => setAnuncio(a.idn, e.target.value)} aria-label={`EAN do anúncio ${a.idn}`} className="w-40 rounded-md border border-line px-1.5 py-1 font-mono" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button onClick={() => void carregar()} className="rounded-md border border-line px-3 py-2 text-sm text-ink-soft hover:bg-surface">Recarregar</button>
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
