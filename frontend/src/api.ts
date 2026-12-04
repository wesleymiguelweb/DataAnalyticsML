import type { AcaoStatus, Ajuste, AnuncioBusca, AppState, Aviso, OfertasResp, Oferta, CadastroEnvio, CadastroResp, CustoBusca, OrcamentoEnvio, OrcamentoResp, CustoResultado, InvSimulacao, Kpi, LancamentosResp, PrecoResult, PremSchema, ScenarioResponse, TabResponse } from "./types";
import { call, limparRelatorios, salvarArquivo, salvarEstado, salvarRelatorio } from "./web/runtime";

/** Versão web (Pyodide no navegador) ou servidor local (FastAPI). Mesmas operações, mesmo Python. */
export const WEB = import.meta.env.VITE_WEB === "1";

async function check<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = `Erro ${r.status}`;
    try { const j = await r.json(); if (j?.detail) msg = String(j.detail); } catch { /* corpo não é JSON */ }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export interface Params { de: string; ate: string; semana?: string }

export function getTab(tab: string, p: Params, signal?: AbortSignal): Promise<TabResponse> {
  if (WEB) return call<TabResponse>("tab", { tab, de: p.de || null, ate: p.ate || null, semana: p.semana || null });
  const q = new URLSearchParams();
  if (p.de) q.set("de", p.de);
  if (p.ate) q.set("ate", p.ate);
  if (p.semana) q.set("semana", p.semana);
  return fetch(`/api/tab/${tab}?${q}`, { signal }).then((r) => check<TabResponse>(r));
}

export function getCockpit(): Promise<{ instrumentos: Kpi[] }> {
  if (WEB) return call<{ instrumentos: Kpi[] }>("cockpit");
  return fetch("/api/cockpit").then((r) => check<{ instrumentos: Kpi[] }>(r));
}

export function precoCalc(p: Record<string, unknown>): Promise<PrecoResult> {
  if (WEB) return call<PrecoResult>("preco_calc", p);
  return fetch("/api/precificacao", json("POST", p)).then((r) => check<PrecoResult>(r));
}

export function precoBusca(q: string): Promise<AnuncioBusca[]> {
  if (WEB) return call<AnuncioBusca[]>("preco_busca", { q });
  return fetch(`/api/precificacao/anuncios?q=${encodeURIComponent(q)}`).then((r) => check<AnuncioBusca[]>(r));
}

/** Custo e equilíbrio de Ads de um item: pelo código da tabela ou com preço e percentuais digitados. */
export function custoCalc(p: Record<string, unknown>): Promise<CustoResultado> {
  if (WEB) return call<CustoResultado>("custo_calc", p);
  return fetch("/api/custos/calcular", json("POST", p)).then((r) => check<CustoResultado>(r));
}

export function custoBusca(q: string): Promise<CustoBusca[]> {
  if (WEB) return call<CustoBusca[]>("custo_busca", { q });
  return fetch(`/api/custos/busca?q=${encodeURIComponent(q)}`).then((r) => check<CustoBusca[]>(r));
}

/** Liga um anúncio a um item da tabela (EAN), recusa a ligação ("-") ou desfaz ("" ). */
export function setElo(id: string, ean: string): Promise<Record<string, string>> {
  if (WEB) return call<Record<string, string>>("elo_set", { id, ean });
  return fetch("/api/custos/elos", json("PUT", { id, ean })).then((r) => check<Record<string, string>>(r));
}

/** Efeito, com intervalo, de mudar o gasto por campanha: `deltas` é a mudança em fração (0,2 = +20%). */
export function investSim(deltas: Record<string, number>, signal?: AbortSignal): Promise<InvSimulacao> {
  if (WEB) return call<InvSimulacao>("invest_sim", { deltas });
  return fetch("/api/investimento/simular", { ...json("POST", { deltas }), signal }).then((r) => check<InvSimulacao>(r));
}

export function getState(): Promise<AppState> {
  if (WEB) return call<AppState>("state");
  return fetch("/api/state").then((r) => check<AppState>(r));
}

export interface UploadResult { ok: boolean; type: string; label: string; rows: number; de: string | null; ate: string | null; file: string; merged: boolean; state: AppState; salvo?: boolean; mensagem?: string }

export async function upload(file: File, mode: "replace" | "merge"): Promise<UploadResult> {
  if (WEB) {
    const r = await call<UploadResult & { dataset_json: string }>("upload", { filename: file.name, mode }, await file.arrayBuffer());
    const { dataset_json, ...rest } = r;
    const salvo = r.type === "base_custos" ? await salvarEstado("cadastro") : await salvarRelatorio(r.type, dataset_json, r.file, r.rows);
    return { ...rest, salvo };
  }
  const fd = new FormData();
  fd.append("file", file);
  fd.append("mode", mode);
  return fetch("/api/upload", { method: "POST", body: fd }).then((r) => check<UploadResult>(r));
}

export async function resetData(type?: string): Promise<AppState> {
  if (WEB) {
    await limparRelatorios();
    return call<AppState>("reset", { type: type ?? null });
  }
  return fetch("/api/reset" + (type ? `?type=${type}` : ""), { method: "POST" }).then((r) => check<AppState>(r));
}

export function scenario(body: Record<string, unknown>, signal?: AbortSignal): Promise<ScenarioResponse> {
  if (WEB) return call<ScenarioResponse>("scenario", body);
  return fetch("/api/scenario", { ...json("POST", body), signal }).then((r) => check<ScenarioResponse>(r));
}

export function getPremissas(): Promise<PremSchema> {
  if (WEB) return call<PremSchema>("premissas_get");
  return fetch("/api/premissas").then((r) => check<PremSchema>(r));
}

export function getLancamentos(): Promise<LancamentosResp> {
  if (WEB) return call<LancamentosResp>("lancamentos_get");
  return fetch("/api/lancamentos").then((r) => check<LancamentosResp>(r));
}

export function putLancamentos(itens: Record<string, unknown>[]): Promise<LancamentosResp> {
  if (WEB) return call<LancamentosResp>("lancamentos_put", { itens });
  return fetch("/api/lancamentos", json("PUT", { itens })).then((r) => check<LancamentosResp>(r));
}

export function getOrcamento(mes?: string): Promise<OrcamentoResp> {
  if (WEB) return call<OrcamentoResp>("orcamento_get", { mes: mes ?? null });
  return fetch(`/api/orcamento${mes ? `?mes=${encodeURIComponent(mes)}` : ""}`).then((r) => check<OrcamentoResp>(r));
}

export function putOrcamento(dados: OrcamentoEnvio): Promise<OrcamentoResp> {
  if (WEB) return call<OrcamentoResp>("orcamento_put", { dados });
  return fetch("/api/orcamento", json("PUT", dados)).then((r) => check<OrcamentoResp>(r));
}

export function getOfertas(): Promise<OfertasResp> {
  if (WEB) return call<OfertasResp>("ofertas_get");
  return fetch("/api/ofertas").then((r) => check<OfertasResp>(r));
}

export function putOfertas(ofertas: Oferta[]): Promise<OfertasResp> {
  if (WEB) return call<OfertasResp>("ofertas_put", { dados: { ofertas } });
  return fetch("/api/ofertas", json("PUT", { ofertas })).then((r) => check<OfertasResp>(r));
}

export function getAvisos(): Promise<Aviso[]> {
  if (WEB) return call<Aviso[]>("avisos");
  return fetch("/api/avisos").then((r) => check<Aviso[]>(r));
}

export function getCadastro(): Promise<CadastroResp> {
  if (WEB) return call<CadastroResp>("cadastro_get");
  return fetch("/api/cadastro").then((r) => check<CadastroResp>(r));
}

export function putCadastro(dados: CadastroEnvio): Promise<CadastroResp> {
  if (WEB) return call<CadastroResp>("cadastro_put", { dados });
  return fetch("/api/cadastro", json("PUT", dados)).then((r) => check<CadastroResp>(r));
}

export function putPremissas(values: Record<string, unknown>, marcas: Record<string, unknown>, replace = false): Promise<PremSchema> {
  if (WEB) return call<PremSchema>("premissas_put", { values, marcas, replace });
  return fetch("/api/premissas", json("PUT", { values, marcas, replace })).then((r) => check<PremSchema>(r));
}

export function addAjuste(a: Omit<Ajuste, "id">): Promise<Ajuste[]> {
  if (WEB) return call<Ajuste[]>("ajuste_add", a as Record<string, unknown>);
  return fetch("/api/ajustes", json("POST", a)).then((r) => check<Ajuste[]>(r));
}

export function delAjuste(id: string): Promise<Ajuste[]> {
  if (WEB) return call<Ajuste[]>("ajuste_del", { id });
  return fetch(`/api/ajustes/${id}`, { method: "DELETE" }).then((r) => check<Ajuste[]>(r));
}

export function setAcao(id: string, status: AcaoStatus, nota?: string): Promise<unknown> {
  const body = nota === undefined ? { status } : { status, nota };
  if (WEB) return call("acao_set", { id, ...body });
  return fetch(`/api/acoes/${encodeURIComponent(id)}`, json("PUT", body)).then((r) => check<unknown>(r));
}

export function setVinculo(id: string, codigo: string): Promise<Record<string, string>> {
  if (WEB) return call<Record<string, string>>("vinculo_set", { id, codigo });
  return fetch("/api/vinculos", json("PUT", { id, codigo })).then((r) => check<Record<string, string>>(r));
}

const URLS: Record<string, string> = {
  promocoes: "/api/export/promocoes.xlsx", "promocoes-conferencia": "/api/export/promocoes-conferencia.xlsx",
  custos: "/api/modelo/custos.xlsx", semanal: "/api/export/semanal.xlsx", base_custos: "/api/export/base-custos.xlsx",
};

/** Gera e entrega um arquivo .xlsx. Na versão web passa pelo download do artefato (o visitante confirma). */
export async function baixar(name: string, semana?: string): Promise<void> {
  if (WEB) {
    const r = await call<{ name: string; b64: string }>("export", { name, semana: semana ?? null });
    await salvarArquivo(r.name, r.b64);
    return;
  }
  const resp = await fetch(URLS[name] + (semana ? `?semana=${semana}` : ""));
  if (!resp.ok) await check(resp);
  const blob = await resp.blob();
  const cd = resp.headers.get("Content-Disposition") ?? "";
  const nome = /filename="([^"]+)"/.exec(cd)?.[1] ?? `${name}.xlsx`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
