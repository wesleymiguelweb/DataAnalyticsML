import { useCallback, useEffect, useRef, useState } from "react";
import { getCockpit, getTab, WEB } from "./api";
import { onPersist, type Persist } from "./web/runtime";
import { fmt } from "./format";
import ActionQueue from "./components/ActionQueue";
import CentralView, { DecidirPorArea } from "./components/CentralView";
import CustoView from "./components/CustoView";
import CampaignsView from "./components/CampaignsView";
import Glossario from "./components/Glossario";
import HorizonPanel from "./components/Horizonte";
import InvestmentView from "./components/InvestmentView";
import ProductsView from "./components/ProductsView";
import ResultView from "./components/ResultView";
import Deck, { DeckSlim } from "./components/Deck";
import Icon from "./components/Icon";
import LancamentosForm from "./components/LancamentosForm";
import CadastroForm from "./components/CadastroForm";
import OrcamentoForm from "./components/OrcamentoForm";
import MesSelect from "./components/MesSelect";
import Avisos from "./components/Avisos";
import OfertasForm from "./components/OfertasForm";
import BaseCustosForm from "./components/BaseCustosForm";
import PremissasForm from "./components/PremissasForm";
import PricingCalc from "./components/PricingCalc";
import PromoTools from "./components/PromoTools";
import Sections from "./components/Sections";
import ScenarioPanel from "./components/ScenarioPanel";
import SemanalTools from "./components/SemanalTools";
import UploadBar from "./components/UploadBar";
import VinculoTools from "./components/VinculoTools";
import type { AppState, Horizonte, Kpi, Section, TabExtra } from "./types";

const ALL = ["campanhas", "ads_anuncio", "vendas_pub", "publicacoes", "publicacoes_hist", "conta_mes", "conta_dia", "negocio", "canais", "pedidos", "promo_modelo", "custos", "tabela_preco"];
const RELEVANT: Record<string, string[]> = {
  inicio: ["conta_mes", "conta_dia", "campanhas", "ads_anuncio", "canais"],
  c_ads: ["ads_anuncio", "vendas_pub", "campanhas", "conta_mes"],
  c_preco: ["tabela_preco", "ads_anuncio", "custos", "promo_modelo", "publicacoes"],
  c_estoque: ["canais", "publicacoes_hist", "publicacoes"],
  c_resultado: ["conta_mes", "negocio", "custos"],
  investimento: ["ads_anuncio", "vendas_pub", "campanhas", "publicacoes"],
  resultado: ["conta_mes", "negocio", "campanhas"],
  produtos: ["publicacoes", "publicacoes_hist"],
  oportunidades: ["canais", "publicacoes_hist", "publicacoes", "campanhas", "custos"],
  semanal: ["campanhas", "conta_dia"],
  campanhas: ["campanhas", "conta_mes", "conta_dia"],
  promocoes: ["promo_modelo", "publicacoes", "publicacoes_hist", "custos"],
  precificacao: ["custos", "publicacoes", "campanhas"],
  custos: ["tabela_preco", "ads_anuncio", "publicacoes", "campanhas"],
  descritiva: ["conta_mes", "conta_dia", "negocio", "publicacoes", "campanhas"],
  diagnostica: ["conta_mes", "conta_dia", "publicacoes", "publicacoes_hist", "campanhas"],
  preditiva: ["conta_mes", "campanhas", "publicacoes"],
  prescritiva: ["campanhas", "publicacoes", "publicacoes_hist", "conta_mes", "conta_dia"],
  exploratoria: ["publicacoes", "campanhas", "conta_mes"],
  coorte: ["negocio", "campanhas", "conta_mes", "publicacoes"],
  texto: ["publicacoes"],
  cruzamento: ALL,
  premissas: ["custos"],
  auditoria: ALL,
  orcamento: ["pedidos", "ads_anuncio", "publicacoes"],
  ads_base: ["ads_anuncio", "campanhas", "conta_mes", "conta_dia", "vendas_ml", "pedidos", "publicacoes"],
  ofertas_ads: ["ads_anuncio", "campanhas", "vendas_ml", "publicacoes"],
  estoque: ["pedidos", "publicacoes", "publicacoes_hist"],
  abc: ["publicacoes", "ads_anuncio", "pedidos"],
  guia: ALL,
  plano: ["conta_mes", "campanhas", "ads_anuncio", "publicacoes", "pedidos", "vendas_ml"],
  base_custos: ["publicacoes", "publicacoes_hist", "pedidos", "vendas_ml", "tabela_preco", "ads_anuncio"],
};
const USES_CAMPAIGN_PERIOD = new Set(["campanhas", "descritiva", "diagnostica", "preditiva", "prescritiva", "exploratoria", "coorte", "cruzamento"]);
const NO_MARGIN_BANNER = new Set(["plano", "base_custos", "guia", "orcamento", "ads_base", "ofertas_ads", "estoque", "c_ads", "c_preco", "c_estoque", "c_resultado", "investimento", "premissas", "controle", "dados", "texto", "auditoria", "coorte", "exploratoria", "inicio", "precificacao", "resultado", "produtos", "custos"]);

function readHz(): Horizonte {
  try { const v = window.localStorage.getItem("hz"); if (v === "dia" || v === "semana" || v === "mes") return v; } catch { /* sem armazenamento: usa o padrão */ }
  return "dia";
}

function readHash(): string {
  return window.location.hash.replace("#", "").split("/")[0] || "inicio";
}

/** `#investimento/inv-simulador` abre a aba e rola até o bloco. */
function readAncora(): string {
  return window.location.hash.replace("#", "").split("/")[1] ?? "";
}

/** Primeiros passos: aparece no Início enquanto falta algo que muda os números. */
function Passos({ inst, go }: { inst: Kpi[] | null; go: (t: string) => void }) {
  if (!inst) return null;
  const res = inst.find((k) => k.label.startsWith("Resultado") || k.label.startsWith("Margem"));
  const dados = inst.find((k) => k.label.startsWith("Dados"));
  const roas = inst.find((k) => k.label.startsWith("ROAS"));
  const pelaTabela = res?.value === "sem margem real";             // a margem real nunca será conhecida: a tabela de preço é a base do equilíbrio
  const provisorio = pelaTabela && !!res?.note?.includes("provisório");
  const passos = [
    pelaTabela
      ? { ok: !provisorio, t: "Custos pela tabela de preço", d: provisorio ? "o equilíbrio de Ads já usa a tabela; informe tipo de anúncio, comissão e frete do ML em Premissas para ele deixar de ser provisório" : "o equilíbrio de Ads usa a tabela de preço; a margem real fica fora da conta", tab: "premissas" }
      : { ok: !!res && res.value !== "falta custo", t: "Informe seus custos", d: "comissão, impostos, frete e custo dos produtos: sem eles não há lucro nem equilíbrio", tab: "resultado" },
    { ok: !!dados && dados.tone === "ok", t: "Atualize os relatórios", d: dados?.note ?? "envie os relatórios mais recentes", tab: "dados" },
    { ok: !!roas && (roas.tone === "ok" || !!roas.note?.includes("painel")), t: "Confira o Ads com o painel", d: roas?.note?.includes("painel") ? roas.note : "informe investimento e receita do painel do Mercado Ads em Premissas › Conferência", tab: "premissas" },
  ];
  if (passos.every((p) => p.ok)) return null;
  return (
    <section className="rounded-lg border border-line bg-panel p-4" data-testid="passos">
      <h2 className="font-display text-lg font-bold tracking-tight">Para os números ficarem certos</h2>
      <ol className="mt-2 grid gap-2 md:grid-cols-3">
        {passos.map((p, i) => (
          <li key={p.t}>
            <button type="button" onClick={() => go(p.tab)} className={`flex h-full w-full gap-3 rounded-md border p-3 text-left ${p.ok ? "border-line bg-surface/60" : "border-warn/40 bg-warn-soft hover:border-warn"}`}>
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${p.ok ? "bg-good text-onfill" : "bg-warn text-onfill"}`}>{p.ok ? "✓" : i + 1}</span>
              <span className="min-w-0"><span className={`block text-sm font-semibold ${p.ok ? "text-ink-soft line-through" : ""}`}>{p.t}</span><span className="block text-xs text-ink-soft">{p.d}</span></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Toc({ sections }: { sections: Section[] }) {
  if (sections.length < 3) return null;
  return (
    <nav className="flex flex-wrap gap-1.5 text-xs" aria-label="Nesta página">
      <span className="py-1 font-medium text-ink-mute">Nesta página</span>
      {sections.map((s) => (
        <button key={s.id} onClick={() => document.getElementById(`sec-${s.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="rounded-full border border-line bg-panel px-2.5 py-1 text-ink-soft hover:border-brand hover:text-brand">{s.title}</button>
      ))}
    </nav>
  );
}

/** Índice da página: na tela de custos a calculadora e a ligação de anúncios entram nas posições em que aparecem. */
function tocSecs(tab: string, sections: Section[], extra: TabExtra): Section[] {
  if (tab !== "custos" || !extra.custos) return sections;
  const rest = sections.filter((s) => s.id !== "relacoes");
  return [{ id: "calculadora", title: "Calculadora", blocks: [] }, ...rest, ...(extra.custos.tem_tabela ? [{ id: "ligar", title: "Ligar anúncios", blocks: [] }] : []), ...sections.filter((s) => s.id === "relacoes")];
}

const deckField = "rounded-md border border-deck-line bg-deck-tile px-2 py-1.5 text-xs text-deck-ink [color-scheme:dark]";

export default function App() {
  const [tab, setTab] = useState(readHash());
  const [anc, setAnc] = useState(readAncora());
  const [state, setState] = useState<AppState | null>(null);
  const [sections, setSections] = useState<Section[] | null>(null);
  const [extra, setExtra] = useState<TabExtra>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [semana, setSemana] = useState("");
  const [mes, setMes] = useState("");
  const [janInv, setJanInv] = useState("");
  const [hz, setHzState] = useState<Horizonte>(readHz());
  const setHz = (h: Horizonte) => { setHzState(h); try { window.localStorage.setItem("hz", h); } catch { /* só nesta sessão */ } };
  const [mesOrc, setMesOrc] = useState("");
  const [tick, setTick] = useState(0);
  const [pers, setPers] = useState<Persist | null>(null);
  const [inst, setInst] = useState<Kpi[] | null>(null);
  const [slim, setSlim] = useState(false);
  const deckRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (WEB) onPersist(setPers); }, []);
  const acRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const on = () => { setTab(readHash()); setAnc(readAncora()); if (!readAncora()) window.scrollTo({ top: 0 }); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => { setSections(null); setError(null); setExtra({}); }, [tab]);
  useEffect(() => {
    if (!anc || loading || !sections) return;
    const t = window.setTimeout(() => { document.getElementById(anc)?.scrollIntoView({ behavior: "smooth", block: "start" }); setAnc(""); }, 80);
    return () => window.clearTimeout(t);
  }, [anc, loading, sections]);
  useEffect(() => {
    const el = deckRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSlim(!e.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const load = useCallback(() => {
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    getTab(tab, { de, ate, semana: tab === "semanal" || tab === "inicio" ? semana : tab === "resultado" ? mes : tab === "investimento" ? janInv : tab === "orcamento" || tab === "ads_base" ? mesOrc : "" }, ac.signal)
      .then((r) => { setSections(r.sections); setState(r.state); setExtra(r.extra ?? {}); setError(null); setLoading(false); })
      .catch((e: Error) => { if (e.name === "AbortError") return; setError(e.message); setLoading(false); });
  }, [tab, de, ate, semana, mes, janInv, mesOrc, tick]);
  useEffect(() => { load(); return () => acRef.current?.abort(); }, [load]);

  const ver = `${state?.version ?? -1}.${state?.premissas.version ?? -1}.${tick}`;
  useEffect(() => {
    let vivo = true;
    getCockpit().then((r) => { if (vivo) setInst(r.instrumentos); }).catch(() => { if (vivo) setInst([]); });
    return () => { vivo = false; };
  }, [ver]);

  const refresh = () => setTick((t) => t + 1);
  const onState = (s: AppState) => { setState(s); refresh(); };
  const tabs = state?.tabs ?? [];
  const modulos = state?.modulos ?? [];
  const modAtivo = modulos.find((m) => m.filhos.includes(tab));
  const current = tabs.find((t) => t.id === tab);
  const pm = state?.premissas;
  const go = (id: string) => { if (id === tab) window.scrollTo({ top: 0, behavior: "smooth" }); window.location.hash = id; };

  const centrais = state?.centrais ?? [];
  const paiDe = (id: string) => centrais.find((c) => c.filhos.includes(id))?.id;
  const isCentral = centrais.some((c) => c.id === tab);
  const link = (t: { id: string; label: string }) => (
    <a href={`#${t.id}`} aria-current={t.id === tab ? "page" : undefined}
      className={`flex items-center rounded-md py-[6px] pl-10 pr-3 text-[13px] transition-colors ${t.id === tab ? "bg-deck-line font-semibold text-deck-ink" : "text-deck-soft hover:bg-deck-tile hover:text-deck-ink"}`}>
      {t.label}
    </a>
  );

  const nav = (
    <nav aria-label="Módulos" className="space-y-1">
      {modulos.map((m) => {
        const ativo = modAtivo?.id === m.id;
        return (
          <div key={m.id}>
            <a href={`#${m.filhos[0]}`} aria-current={ativo ? "true" : undefined} title={m.sub}
              className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors ${ativo ? "bg-deck-tile font-semibold text-deck-ink" : "text-deck-soft hover:bg-deck-tile hover:text-deck-ink"}`}>
              <Icon name={m.id} />{m.label}
            </a>
            {ativo && (
              <ul className="mb-2 mt-0.5 space-y-0.5" aria-label={`Telas de ${m.label}`}>
                {m.filhos.map((f) => tabs.find((x) => x.id === f)).filter((x): x is NonNullable<typeof x> => !!x).map((f) => <li key={f.id}>{link(f)}</li>)}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-ground">
      <aside className="deck sticky top-0 hidden h-screen w-60 shrink-0 flex-col overflow-y-auto border-r border-deck-line bg-deck px-3 pb-4 pt-5 lg:flex">
        <a href="#inicio" className="mb-6 block px-3">
          <div className="font-display text-lg font-bold leading-tight text-deck-ink">Crescimento ML</div>
          <div className="text-xs text-deck-soft">gestão da conta por planilhas</div>
        </a>
        {nav}
        <div className="mt-auto space-y-2 px-3 pt-6 text-xs text-deck-soft">
          {pers && (
            <div title={pers.msg} data-testid="persist" className="flex items-center gap-2">
              <span className={`inline-block h-2 w-2 rounded-full ${pers.modo === "nuvem" ? "bg-deck-good" : "bg-deck-warn"}`} aria-hidden="true" />
              {pers.modo === "nuvem" ? "Salvando no app" : "Só nesta sessão"}
            </div>
          )}
          <div>Cálculo em Python, conferido na Auditoria.</div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className={`deck fixed left-0 right-0 top-0 z-30 border-b border-deck-line bg-deck shadow-sm transition-transform lg:left-60 ${slim ? "translate-y-0" : "-translate-y-full"}`} aria-hidden={!slim}>
          <DeckSlim items={inst} title={current?.label ?? ""} onGo={go} />
        </div>

        <header className="deck bg-deck px-4 pb-4 pt-3 lg:px-6 lg:pt-4">
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <div className="flex w-full items-center gap-2 lg:hidden">
              <label className="sr-only" htmlFor="ir-para">Ir para</label>
              <select id="ir-para" className={`${deckField} flex-1 py-2 text-sm`} value={tab} onChange={(e) => go(e.target.value)}>
                {modulos.map((m) => <optgroup key={m.id} label={m.label}>{m.filhos.map((f) => tabs.find((t) => t.id === f)).filter((t): t is NonNullable<typeof t> => !!t).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</optgroup>)}
              </select>
              <a href="#dados" className="shrink-0 rounded-md bg-deck-ink px-3 py-2 text-xs font-semibold text-deck hover:bg-deck-soft">Atualizar dados</a>
            </div>
            <div className="min-w-0">
              {paiDe(tab) && (() => { const pai = tabs.find((t) => t.id === paiDe(tab)); return pai ? (
                <a href={`#${pai.id}`} data-testid="migalha" className="mb-1 inline-block text-xs text-deck-soft hover:text-deck-ink">← {pai.label}: voltar às quatro etapas</a>) : null; })()}
              <h1 className="font-display text-[clamp(1.6rem,2.6vw,2.15rem)] font-bold leading-[1.05] tracking-[-0.02em] text-deck-ink">{current?.label ?? "Carregando"}</h1>
              {current && <p className="mt-1 text-sm text-deck-soft">{current.sub}</p>}
              {modAtivo && modAtivo.filhos.length > 1 && (
                <nav aria-label={`Telas de ${modAtivo.label}`} className="mt-3 flex flex-wrap gap-1.5" data-testid="abas-modulo">
                  {modAtivo.filhos.map((f) => tabs.find((t) => t.id === f)).filter((t): t is NonNullable<typeof t> => !!t).map((t) => (
                    <a key={t.id} href={`#${t.id}`} aria-current={t.id === tab ? "page" : undefined}
                      className={`rounded-full border px-3 py-1 text-xs ${t.id === tab ? "border-deck-ink bg-deck-ink font-semibold text-deck" : "border-deck-line text-deck-soft hover:border-deck-soft hover:text-deck-ink"}`}>{t.label}</a>
                  ))}
                </nav>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-end gap-2 text-xs">
              {USES_CAMPAIGN_PERIOD.has(tab) && (
                <div className="flex items-end gap-1.5">
                  <label className="flex flex-col gap-1 text-deck-soft" htmlFor="camp-de">Campanhas de
                    <input id="camp-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} className={deckField} /></label>
                  <label className="flex flex-col gap-1 text-deck-soft" htmlFor="camp-ate">até
                    <input id="camp-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} className={deckField} /></label>
                  {(de || ate) && <button className="pb-1.5 text-deck-soft underline hover:text-deck-ink" onClick={() => { setDe(""); setAte(""); }}>limpar</button>}
                </div>
              )}
              {pm && (
                <button onClick={() => go("premissas")} data-testid="premissas-chip"
                  className={`hidden rounded-md border px-2.5 py-1.5 text-left md:block ${pm.margem === null ? "border-deck-warn/60 bg-deck-warn/10" : "border-deck-line bg-deck-tile hover:border-deck-soft/50"}`}>
                  <span className="block text-deck-soft">Premissas</span>
                  <span className="tabnum font-medium text-deck-ink">{pm.margem === null ? "margem não definida" : `margem ${fmt(pm.margem, "pct")}`} · increm. {fmt(pm.incr, "pct0")}</span>
                </button>
              )}
              {pers && (
                <span title={pers.msg} className={`hidden rounded-md border px-2.5 py-[9px] md:inline lg:hidden ${pers.modo === "nuvem" ? "border-deck-good/40 text-deck-good" : "border-deck-warn/50 text-deck-warn"}`}>
                  {pers.modo === "nuvem" ? "Salvando no app" : "Só nesta sessão"}
                </span>
              )}
              <Avisos versao={tick} go={go} />
              <Glossario />
              <a href="#dados" className="hidden rounded-md bg-deck-ink px-3 py-[9px] font-semibold text-deck hover:bg-deck-soft lg:inline-block">Atualizar dados</a>
            </div>
          </div>
          <div ref={deckRef} className={tab === "inicio" ? "mt-4" : "mt-3"}>
            <Deck items={inst} onGo={go} current={tab} compact={tab !== "inicio"} />
          </div>
        </header>

        <main className="mx-auto max-w-[1400px] space-y-4 px-4 py-5 lg:px-6">
          {tab === "dados" ? <UploadBar state={state} relevant={ALL} onState={onState} /> : <UploadBar state={state} relevant={RELEVANT[tab] ?? ALL} onState={onState} compact />}
          {pers && pers.modo === "sessao" && (tab === "dados" || tab === "premissas") && (
            <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-2 text-sm">{pers.msg}</div>
          )}
          {pm && pm.margem === null && !NO_MARGIN_BANNER.has(tab) && (
            <div className="rounded-lg border border-warn/30 bg-warn-soft px-4 py-2 text-sm">
              Sem custos informados, esta tela mostra receita e retorno, mas não lucro nem ponto de equilíbrio. <button className="font-semibold underline" onClick={() => {
                if (tab === "sku") { const d = document.getElementById("cadastro") as HTMLDetailsElement | null; if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); } }
                else go("resultado");
              }}>{tab === "sku" ? "Informar custo por produto" : "Informar custos"}</button>
            </div>
          )}
          {tab === "premissas" && <PremissasForm onSaved={refresh} />}
          {tab === "controle" && <LancamentosForm de={de} ate={ate} onSaved={refresh} />}
          {tab === "sku" && <CadastroForm onSaved={refresh} />}
          {tab === "orcamento" && <OrcamentoForm mes={mesOrc} onMes={setMesOrc} onSaved={refresh} />}
          {tab === "ofertas_ads" && <OfertasForm onSaved={refresh} />}
          {tab === "base_custos" && extra.base && <BaseCustosForm d={extra.base} onSaved={refresh} />}
          {tab === "ads_base" && extra.mes && <MesSelect mes={mesOrc || extra.mes} meses={extra.meses ?? []} onMes={setMesOrc}
            nota="Gasto e faturamento sempre nos mesmos dias. Shopee e Amazon: gasto e receita de Ads entram pela grade do Orçamento por marca." />}
          {tab === "semanal" && sections && <SemanalTools extra={extra} semana={semana} onSemana={setSemana} onChange={refresh} />}
          {tab === "promocoes" && sections && <PromoTools extra={extra} onPremissas={() => go("premissas")} />}
          {tab === "oportunidades" && sections && <VinculoTools extra={extra} onChange={refresh} />}
          {tab === "custos" && extra.custos && sections && <Toc sections={tocSecs(tab, sections, extra)} />}
          {tab === "custos" && extra.custos && sections && <CustoView d={extra.custos} sections={sections} ver={ver} loading={loading} onChange={refresh} onPremissas={() => go("premissas")} go={go} />}
          {tab === "precificacao" && extra.defaults && <PricingCalc defaults={extra.defaults} onPremissas={() => go("premissas")} />}
          {tab === "resultado" && extra.resultado && <div className={loading ? "opacity-60 transition-opacity" : ""}><ResultView d={extra.resultado} onMes={setMes} onSaved={refresh} /></div>}
          {isCentral && extra.central && sections && <div className={loading ? "opacity-60 transition-opacity" : ""}><CentralView sections={sections} d={extra.central} onChange={refresh} go={go} /></div>}
          {tab === "investimento" && extra.inv_dados && sections && <InvestmentView d={extra.inv_dados} sections={sections} loading={loading} onJanela={setJanInv} />}
          {tab === "produtos" && extra.prod_dados && <ProductsView d={extra.prod_dados} />}
          {tab === "campanhas" && extra.camp_dados && <div className={loading ? "opacity-60 transition-opacity" : ""}><CampaignsView d={extra.camp_dados} onJanela={(a, b) => { setDe(a); setAte(b); }} /></div>}
          {error && <div className="rounded-lg border border-bad/30 bg-bad-soft p-4 text-sm" role="alert">{error}</div>}
          {loading && !sections && <div className="py-16 text-center text-sm text-ink-mute">Calculando…</div>}
          {sections && (
            <div className={`space-y-4 ${loading ? "opacity-50 transition-opacity" : ""}`}>
              {tab !== "inicio" && !isCentral && tab !== "custos" && <Toc sections={sections} />}
              {tab === "inicio" ? (
                <div className="space-y-8">
                  <Passos inst={inst} go={go} />
                  <DecidirPorArea itens={extra.centrais ?? []} />
                  <HorizonPanel sections={sections} extra={extra} hz={hz} onHz={setHz} semana={semana} onSemana={setSemana} />
                  <section id="sec-fila">
                    <div className="mb-3"><h2 className="font-display text-xl font-bold tracking-tight">{sections.find((s) => s.id === "fila")?.title}</h2>
                      <p className="text-sm text-ink-soft">{sections.find((s) => s.id === "fila")?.subtitle}</p></div>
                    <ActionQueue acoes={extra.acoes ?? []} onChange={refresh} hz={hz} />
                  </section>
                  <Sections sections={sections.filter((s) => s.id !== "conta" && s.id !== "fila" && !s.id.startsWith("hz_"))} />
                </div>
              ) : tab === "plano" ? (
                <div className="space-y-4">
                  <Sections sections={sections.filter((s) => s.id !== "lista")} />
                  <section id="sec-lista"><ActionQueue acoes={extra.acoes ?? []} onChange={refresh} plano /></section>
                </div>
              ) : (isCentral && extra.central) || (tab === "investimento" && extra.inv_dados) || (tab === "custos" && extra.custos) ? null : (
                <Sections sections={sections} />
              )}
              {tab === "prescritiva" && <div className="mt-8"><ScenarioPanel params={{ de, ate }} version={(state?.version ?? 0) * 1000 + (pm?.version ?? 0)} incr={pm?.incr ?? 1} /></div>}
            </div>
          )}
        </main>
        <footer className="mx-auto max-w-[1400px] px-4 pb-8 text-xs text-ink-mute lg:px-6">Cálculo em Python, conferido na Auditoria. Previsões, tetos e simulações são estimativas e trazem as premissas ao lado.</footer>
      </div>
    </div>
  );
}
