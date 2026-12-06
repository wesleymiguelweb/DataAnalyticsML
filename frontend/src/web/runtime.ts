/* Versão web: o cálculo roda num Web Worker com Pyodide. Premissas, diário, decisões e vínculos ficam no banco do artefato (db);
   os relatórios enviados ficam como arquivos do artefato (assets) e voltam a cada abertura. Sem essas capacidades, tudo vale só na sessão. */

type Pending = { res: (v: { text: string }) => void; rej: (e: Error) => void };
type Ns = Record<string, any> | null;

let worker: Worker | null = null;
let seq = 0;
const pend = new Map<number, Pending>();
let progressFn: (m: string) => void = () => {};
export function onProgress(fn: (m: string) => void) { progressFn = fn; }

export type Persist = { modo: "nuvem" | "sessao"; msg: string };
export let persist: Persist = { modo: "sessao", msg: "Carregando…" };
let persistFn: (p: Persist) => void = () => {};
export function onPersist(fn: (p: Persist) => void) { persistFn = fn; fn(persist); }
function setPersist(p: Persist) { persist = p; persistFn(p); }

let db: Ns = null;
let assets: Ns = null;

function hojeLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function use(name: string): Promise<Ns> {
  const c = (window as any).claude;
  if (!c || typeof c.use !== "function") return Promise.resolve(null);
  return Promise.race([c.use(name).catch(() => null), new Promise<Ns>((r) => setTimeout(() => r(null), 12000))]);
}

function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("tempo esgotado")), ms))]);
}

function raw(op: string, args: Record<string, unknown> = {}, blob?: ArrayBuffer | string): Promise<{ text: string }> {
  if (!worker) return Promise.reject(new Error("Motor não iniciado"));
  const id = ++seq;
  return new Promise((res, rej) => {
    pend.set(id, { res, rej });
    const msg = { id, op, args: { ...args, _hoje: hojeLocal() }, blob };
    if (blob instanceof ArrayBuffer) worker!.postMessage(msg, [blob]);
    else worker!.postMessage(msg);
  });
}

export async function call<T>(op: string, args: Record<string, unknown> = {}, blob?: ArrayBuffer | string): Promise<T> {
  await ready;
  const r = JSON.parse((await raw(op, args, blob)).text) as { status: number; json: any };
  if (r.status >= 400) throw new Error(r.json?.detail ?? `Erro ${r.status}`);
  await depois(op);
  return r.json as T;
}

// ---------------------------------------------------------------- persistência
const DOC_DE: Record<string, string> = { premissas_put: "premissas", acao_set: "acoes", vinculo_set: "vinculos", elo_set: "elos", ajuste_add: "ajustes", ajuste_del: "ajustes",
  cadastro_put: "cadastro", orcamento_put: "orcamento", ofertas_put: "ofertas", lancamentos_put: "lancamentos" };
let fila: Promise<unknown> = Promise.resolve();
function enfileirar(fn: () => Promise<unknown>) { fila = fila.then(fn).catch((e) => falhou(e)); return fila; }
function falhou(e: unknown) {
  setPersist({ modo: "sessao", msg: `Não consegui salvar (${(e as Error)?.message ?? e}). As alterações valem só nesta sessão.` });
}

async function depois(op: string) {
  if (!db) return;
  const chave = DOC_DE[op];
  if (chave) {
    const est = JSON.parse((await raw("estado_json")).text).json;
    const valor = est[chave];
    await enfileirar(() => db!.doc(`app/${chave}`).set({ v: valor }));
  }
}

/** Salva um documento de estado fora do navegador (ex.: o cadastro depois de enviar a base de custos preenchida). */
export async function salvarEstado(chave: string) {
  if (!db) return false;
  const est = JSON.parse((await raw("estado_json")).text).json;
  await enfileirar(() => db!.doc(`app/${chave}`).set({ v: est[chave] }));
  return persist.modo === "nuvem";
}

export async function salvarRelatorio(type: string, datasetJson: string, file: string, rows: number) {
  if (!db || !assets) return false;
  await enfileirar(async () => {
    const a = await assets!.upload(new Blob([datasetJson], { type: "application/json" }));
    const ref = db!.doc("app/relatorios");
    const snap = await ref.get();
    const cur = { ...((snap.exists && snap.data()?.v) || {}) } as Record<string, any>;
    const antigo = cur[type]?.id;
    cur[type] = { id: a.id, em: new Date().toISOString(), file, rows };
    await ref.set({ v: cur });
    if (antigo) assets!.delete(antigo).catch(() => {});
  });
  return persist.modo === "nuvem";
}

export async function limparRelatorios() {
  if (!db) return;
  await enfileirar(async () => {
    const ref = db!.doc("app/relatorios");
    const snap = await ref.get();
    const cur = (snap.exists && snap.data()?.v) || {};
    await ref.set({ v: {} });
    if (assets) for (const r of Object.values(cur) as any[]) assets.delete(r.id).catch(() => {});
  });
}

async function restaurar() {
  db = await use("db");
  assets = await use("assets");
  if (!db) {
    setPersist({ modo: "sessao", msg: "Esta visualização não salva: premissas, decisões e relatórios enviados valem só até fechar a página." });
    return;
  }
  try {
    progressFn("Recuperando premissas e decisões salvas…");
    const estado: Record<string, unknown> = {};
    for (const k of ["premissas", "ajustes", "acoes", "vinculos", "elos", "cadastro", "orcamento", "ofertas", "lancamentos"]) {
      const s = await timeout(db.doc(`app/${k}`).get(), 12000) as any;
      if (s.exists && s.data()?.v !== undefined) estado[k] = s.data().v;
    }
    if (Object.keys(estado).length) await raw("estado_restaurar", estado);
    const rel = await timeout(db.doc("app/relatorios").get(), 12000) as any;
    const lista = (rel.exists && rel.data()?.v) || {};
    for (const [t, r] of Object.entries(lista) as [string, any][]) {
      progressFn(`Recuperando relatório salvo: ${t}…`);
      const resp = await fetch("/_blob/" + r.id);
      if (!resp.ok) continue;
      await raw("dataset_restaurar", { em: r.em }, await resp.text());
    }
    setPersist({
      modo: "nuvem",
      msg: assets ? "Premissas, decisões e relatórios enviados ficam salvos neste app." : "Premissas e decisões ficam salvas; relatórios enviados valem só nesta sessão (só editores salvam relatórios).",
    });
  } catch (e) {
    setPersist({ modo: "sessao", msg: `Não consegui ler o que estava salvo (${(e as Error).message}). Esta sessão começa com os relatórios de exemplo.` });
  }
}

// ---------------------------------------------------------------- downloads
export async function salvarArquivo(name: string, b64: string) {
  const dl = await use("downloads");
  if (!dl) throw new Error("Esta visualização não permite baixar arquivos. Abra o app no claude.ai, no navegador do computador.");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  try {
    await dl.save({ filename: name, data: new Blob([bytes]) });
  } catch (e: any) {
    if (e?.code === "declined") return;
    throw new Error(e?.message ?? "Não foi possível salvar o arquivo");
  }
}

// ---------------------------------------------------------------- partida
async function iniciar() {
  worker = new Worker("worker.js");
  worker.onmessage = (e: MessageEvent) => {
    const d = e.data;
    if (d.type === "progress") { progressFn(d.msg); return; }
    const p = pend.get(d.id);
    if (!p) return;
    pend.delete(d.id);
    if (d.ok) p.res({ text: d.text });
    else p.rej(new Error(d.error));
  };
  worker.onerror = (e) => { for (const p of pend.values()) p.rej(new Error(e.message || "Falha no motor Python")); pend.clear(); };
  await raw("boot");
  await restaurar();
}

export const ready: Promise<void> = (import.meta.env.VITE_WEB === "1" ? iniciar() : Promise.resolve());
