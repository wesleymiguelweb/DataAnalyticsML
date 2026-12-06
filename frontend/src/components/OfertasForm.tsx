import { useEffect, useMemo, useState } from "react";
import { getOfertas, putOfertas } from "../api";
import { fmt } from "../format";
import type { Oferta, OfertasResp } from "../types";

/** Registro das ofertas do Mercado Ads (campanha sugerida com bônus). O cálculo e o plano ficam na tela, abaixo; aqui só entram os dados do aviso. */
const hoje = () => new Date().toLocaleDateString("sv-SE");
const maisDias = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toLocaleDateString("sv-SE"); };
const nova = (): Oferta => ({
  nome: "", nome_ml: "", marca: "", anuncios: [], inicio: hoje(), fim: maisDias(hoje(), 10), roas_sugerido: "", orcamento_dia: "", bonus: "",
  roas_alvo: "", roas_usado: "", custo_pct: "", bonus_regra: "nao_sei", status: "avaliando", devolvido: false,
});
const STATUS: Record<Oferta["status"], string> = { avaliando: "Avaliando", ativa: "Ativa", encerrada: "Encerrada", recusada: "Recusada" };
const txt = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function Campo({ label, ajuda, children }: { label: string; ajuda?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-ink-soft">
      <span className="font-medium text-ink">{label}</span>
      {children}
      {ajuda && <span className="text-[11px] leading-snug text-ink-mute">{ajuda}</span>}
    </label>
  );
}
const inp = "rounded-md border border-line bg-panel px-2 py-1.5 text-sm text-ink";

export default function OfertasForm({ onSaved }: { onSaved: () => void }) {
  const [dados, setDados] = useState<OfertasResp | null>(null);
  const [ed, setEd] = useState<Oferta | null>(null);
  const [busca, setBusca] = useState("");
  const [colar, setColar] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => { getOfertas().then(setDados).catch((e: Error) => setMsg({ ok: false, t: e.message })); }, []);

  const achados = useMemo(() => {
    if (!dados || !ed) return [];
    const q = busca.trim().toLowerCase();
    if (q.length < 2) return [];
    return dados.anuncios.filter((a) => a.idn.includes(q.replace(/\D/g, "") || "§") || a.titulo.toLowerCase().includes(q)).slice(0, 60);
  }, [dados, ed, busca]);

  if (!dados) return msg ? <p className="text-sm text-bad">{msg.t}</p> : null;

  const set = <K extends keyof Oferta>(k: K, v: Oferta[K]) => setEd((o) => (o ? { ...o, [k]: v } : o));
  const alterna = (id: string) => setEd((o) => (o ? { ...o, anuncios: o.anuncios.includes(id) ? o.anuncios.filter((x) => x !== id) : [...o.anuncios, id] } : o));
  const porId = new Map(dados.anuncios.map((a) => [a.idn, a]));

  async function salvar(lista: Oferta[], texto: string) {
    setSalvando(true); setMsg(null);
    try {
      const r = await putOfertas(lista);
      setDados(r); setEd(null); setBusca(""); setColar("");
      setMsg({ ok: true, t: texto });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, t: (e as Error).message });
    } finally { setSalvando(false); }
  }
  const gravar = () => {
    if (!ed) return;
    const outras = dados.ofertas.filter((o) => !ed.id || o.id !== ed.id);
    void salvar([...outras, ed], "Oferta salva. A avaliação e o plano estão logo abaixo.");
  };
  const excluir = (id?: string) => { if (id && window.confirm("Excluir esta oferta? O plano e os avisos dela somem.")) void salvar(dados.ofertas.filter((o) => o.id !== id), "Oferta excluída."); };
  const addColados = () => {
    const ids = [...new Set((colar.match(/\d{8,}/g) ?? []))];
    setEd((o) => (o ? { ...o, anuncios: [...new Set([...o.anuncios, ...ids])] } : o));
    setColar("");
  };

  return (
    <section className="rounded-lg border border-line bg-panel p-4" data-testid="ofertas-form">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold tracking-tight">Ofertas registradas</h2>
          <p className="text-xs text-ink-soft">
            Copie os dados do aviso do Mercado Ads. Na sua conta, o ROAS real fica em média em {fmt(dados.razao.med, "pct0")} do objetivo
            ({dados.razao.n} campanhas ativas, últimas 4 semanas): é essa conta que o app usa para dizer qual objetivo pedir.
          </p>
        </div>
        {!ed && <button type="button" onClick={() => { setEd(nova()); setMsg(null); }} className="rounded-md bg-brand px-3 py-2 text-sm font-semibold text-onfill hover:opacity-90">Nova oferta</button>}
      </div>

      {!ed && dados.ofertas.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-md border border-line">
          {dados.ofertas.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="font-medium">{o.nome}</span>
                <span className="block text-xs text-ink-soft">{STATUS[o.status]} · {o.anuncios.length} anúncios · até {o.fim.split("-").reverse().slice(0, 2).join("/")}{o.status === "ativa" && o.devolvido ? " · anúncios devolvidos" : ""}</span></span>
              <button type="button" onClick={() => { setEd({ ...o, roas_usado: txt(o.roas_usado), custo_pct: txt(o.custo_pct) }); setMsg(null); }} className="rounded-md border border-line px-2.5 py-1 text-xs hover:border-brand">Editar</button>
              <button type="button" onClick={() => excluir(o.id)} className="rounded-md px-2 py-1 text-xs text-ink-soft underline hover:text-bad">Excluir</button>
            </li>
          ))}
        </ul>
      )}

      {ed && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Campo label="Nome da oferta aqui no app" ajuda="Ex.: Sugerida Polaroid, bônus R$ 177">
              <input className={inp} value={ed.nome} onChange={(e) => set("nome", e.target.value)} /></Campo>
            <Campo label="Nome da campanha no Mercado Ads" ajuda="Igual ao do painel. É por ele que o app acha a campanha no relatório semanal e diz se está no alvo.">
              <input className={inp} value={ed.nome_ml} onChange={(e) => set("nome_ml", e.target.value)} /></Campo>
            <Campo label="Marca" ajuda="Para o ROAS de empate e a verba. Vazio: a marca da maioria dos anúncios.">
              <select className={inp} value={ed.marca} onChange={(e) => set("marca", e.target.value)}>
                <option value="">(pela maioria dos anúncios)</option>{dados.marcas.map((m) => <option key={m}>{m}</option>)}</select></Campo>
            <Campo label="Início" ajuda="Dia em que você ativa (ou ativaria) a campanha."><input type="date" className={inp} value={ed.inicio} onChange={(e) => set("inicio", e.target.value)} /></Campo>
            <Campo label="Término do bônus" ajuda="A “data de término” do aviso."><input type="date" className={inp} value={ed.fim} onChange={(e) => set("fim", e.target.value)} /></Campo>
            <Campo label="ROAS sugerido pelo Mercado Ads" ajuda="O ROAS do aviso (ex.: 10)."><input inputMode="decimal" className={inp} value={txt(ed.roas_sugerido)} onChange={(e) => set("roas_sugerido", e.target.value)} /></Campo>
            <Campo label="Orçamento diário (R$)"><input inputMode="decimal" className={inp} value={txt(ed.orcamento_dia)} onChange={(e) => set("orcamento_dia", e.target.value)} /></Campo>
            <Campo label="Bônus (R$)"><input inputMode="decimal" className={inp} value={txt(ed.bonus)} onChange={(e) => set("bonus", e.target.value)} /></Campo>
            <Campo label="ROAS real que você quer" ajuda="Resultado, não objetivo. O app calcula qual objetivo pedir para chegar nele.">
              <input inputMode="decimal" className={inp} value={txt(ed.roas_alvo)} onChange={(e) => set("roas_alvo", e.target.value)} /></Campo>
            <Campo label="Custo do produto (% do preço)" ajuda="Opcional. Sem ele, o app mostra o empate para vários custos. Vazio usa o custo da marca no Orçamento.">
              <input inputMode="decimal" className={inp} value={txt(ed.custo_pct)} onChange={(e) => set("custo_pct", e.target.value)} /></Campo>
          </div>

          <fieldset className="rounded-md border border-line p-3">
            <legend className="px-1 text-xs font-medium">O bônus continua se você mudar o ROAS objetivo?</legend>
            <p className="mb-2 text-[11px] text-ink-mute">Está nas condições do aviso. É o que decide se dá para aceitar com o seu ROAS ou só com o do Mercado Ads.</p>
            <div className="flex flex-wrap gap-4 text-sm">
              {([["pode", "Sim, posso mudar"], ["nao_pode", "Não, perco o bônus"], ["nao_sei", "Ainda não li"]] as const).map(([v, t]) => (
                <label key={v} className="flex items-center gap-1.5"><input type="radio" name="regra" checked={ed.bonus_regra === v} onChange={() => set("bonus_regra", v)} />{t}</label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-3">
            <Campo label="Situação" ajuda="Mude para Ativa quando ativar no Mercado Ads: aí começam os avisos de acompanhamento e de devolução.">
              <select className={inp} value={ed.status} onChange={(e) => set("status", e.target.value as Oferta["status"])}>
                {Object.entries(STATUS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Campo>
            {ed.status !== "avaliando" && ed.status !== "recusada" && (
              <Campo label="ROAS objetivo que você colocou" ajuda="O valor que está hoje na campanha. Atualize quando mudar.">
                <input inputMode="decimal" className={inp} value={txt(ed.roas_usado)} onChange={(e) => set("roas_usado", e.target.value)} /></Campo>
            )}
            {ed.status !== "avaliando" && ed.status !== "recusada" && (
              <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={ed.devolvido} onChange={(e) => set("devolvido", e.target.checked)} />
                Anúncios devolvidos às campanhas de antes</label>
            )}
          </div>

          <div className="rounded-md border border-line p-3">
            <div className="mb-2 flex flex-wrap items-baseline gap-2">
              <span className="text-sm font-medium">Anúncios da oferta: {ed.anuncios.length}</span>
              <span className="text-[11px] text-ink-mute">Procure pelo nome do produto ou cole os números dos anúncios (MLB). A campanha de onde cada um sai é guardada ao salvar.</span>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <div>
                <input className={`${inp} w-full`} placeholder="Procurar: polaroid, impressora, 5396853894…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Procurar anúncios" />
                {achados.length > 0 && (
                  <ul className="mt-2 max-h-64 overflow-y-auto rounded-md border border-line text-xs">
                    {achados.map((a) => (
                      <li key={a.idn} className="border-b border-line last:border-0">
                        <label className="flex cursor-pointer items-start gap-2 px-2 py-1.5 hover:bg-surface">
                          <input type="checkbox" className="mt-0.5" checked={ed.anuncios.includes(a.idn)} onChange={() => alterna(a.idn)} />
                          <span className="min-w-0"><span className="block truncate">{a.titulo}</span>
                            <span className="text-ink-mute">{a.idn} · {a.campanha || "sem campanha"} · {a.gasto ? `${fmt(a.gasto, "brl")} de Ads, ROAS ${fmt(a.roas, "x")}` : "sem Ads no último relatório"}</span></span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 flex gap-2">
                  <textarea className={`${inp} h-16 flex-1 text-xs`} placeholder="Ou cole aqui os números dos anúncios, um por linha" value={colar} onChange={(e) => setColar(e.target.value)} />
                  <button type="button" onClick={addColados} disabled={!colar.trim()} className="self-start rounded-md border border-line px-2.5 py-1.5 text-xs hover:border-brand disabled:opacity-40">Adicionar</button>
                </div>
              </div>
              <ul className="max-h-[22rem] overflow-y-auto rounded-md border border-line text-xs">
                {ed.anuncios.length === 0 && <li className="px-2 py-3 text-center text-ink-mute">Nenhum anúncio escolhido.</li>}
                {ed.anuncios.map((id) => { const a = porId.get(id); return (
                  <li key={id} className="flex items-start gap-2 border-b border-line px-2 py-1.5 last:border-0">
                    <span className="min-w-0 flex-1"><span className="block truncate">{a?.titulo ?? "(não está nos relatórios enviados)"}</span>
                      <span className="text-ink-mute">{id} · sai de {ed.origem?.[id] || a?.campanha || "sem campanha"}</span></span>
                    <button type="button" onClick={() => alterna(id)} className="text-ink-soft underline hover:text-bad">tirar</button>
                  </li>); })}
              </ul>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={gravar} disabled={salvando} className="rounded-md bg-brand px-4 py-2 text-sm font-semibold text-onfill hover:opacity-90 disabled:opacity-50">{salvando ? "Salvando…" : "Salvar e avaliar"}</button>
            <button type="button" onClick={() => setEd(null)} className="rounded-md border border-line px-3 py-2 text-sm hover:border-brand">Cancelar</button>
          </div>
        </div>
      )}
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-good" : "text-bad"}`}>{msg.t}</p>}
    </section>
  );
}
