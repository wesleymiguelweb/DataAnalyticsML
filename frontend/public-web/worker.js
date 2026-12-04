/* Roda o Python do app no navegador (Pyodide), com o mesmo código do servidor.
   Mensagens: {id, op, args, blob} → {id, ok, text} ou {id, ok:false, error}. Progresso: {type:"progress", msg}.
   Pacotes compactados (.whl/.zip) ficam como assets do artefato; pyodide/arquivos.json diz onde está cada um. */
const base = new URL("./", self.location.href).href;
const ML_TABS = new Set(["preditiva", "coorte"]);
let py = null;
let web = null;
let booting = null;
let mlLoaded = null;
let chain = Promise.resolve();

function progress(msg) { postMessage({ type: "progress", msg }); }

async function redirecionarArquivos() {
  let mapa = {};
  try {
    const r = await fetch(base + "pyodide/arquivos.json", { cache: "no-cache" });
    if (r.ok) mapa = await r.json();
  } catch (e) { /* sem mapa: tudo vem da pasta pyodide/ */ }
  const original = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const url = typeof input === "string" ? input : (input && input.url) || String(input);
    const nome = url.split("?")[0].split("/").pop();
    if (mapa[nome]) return original(new URL(mapa[nome], self.location.href).href, init);
    return original(input, init);
  };
}

async function boot() {
  progress("Carregando o motor Python…");
  await redirecionarArquivos();
  importScripts(base + "pyodide/pyodide.js");
  py = await loadPyodide({ indexURL: base + "pyodide/" });
  progress("Carregando pandas e scipy…");
  await py.loadPackage(["numpy", "pandas", "scipy"], { messageCallback: () => {} });
  progress("Carregando o app e os relatórios…");
  const app = await (await fetch(base + "py/app.json")).json();
  for (const [rel, texto] of Object.entries(app.files)) {
    const caminho = "/home/pyodide/ml/" + rel;
    py.FS.mkdirTree(caminho.slice(0, caminho.lastIndexOf("/")));
    py.FS.writeFile(caminho, texto);
  }
  py.runPython("import sys; sys.path.insert(0, '/home/pyodide/ml')");
  web = py.pyimport("app.web");
  const st = web.init("/tmp/state", "/home/pyodide/ml/web_samples");
  mlLoaded = py.loadPackage(["scikit-learn"], { messageCallback: () => {} });
  return st;
}

async function run(m) {
  try {
    if (m.op === "boot") {
      booting = booting || boot();
      const st = await booting;
      postMessage({ id: m.id, ok: true, text: JSON.stringify({ status: 200, json: JSON.parse(st) }) });
      return;
    }
    await booting;
    if (m.op === "tab" && m.args && ML_TABS.has(m.args.tab)) {
      progress("Carregando scikit-learn…");
      await mlLoaded;
    }
    let blob = m.blob;
    if (blob instanceof ArrayBuffer) blob = new Uint8Array(blob);
    const text = web.rpc(m.op, JSON.stringify(m.args || {}), blob === undefined ? null : blob);
    postMessage({ id: m.id, ok: true, text });
  } catch (err) {
    postMessage({ id: m.id, ok: false, error: String((err && err.message) || err) });
  }
}

onmessage = (e) => { chain = chain.then(() => run(e.data)); };
