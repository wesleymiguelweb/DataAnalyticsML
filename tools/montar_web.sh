#!/usr/bin/env bash
# Monta a versão web:
#   frontend/dist-web/     arquivos servidos pela página (interface, worker, núcleo do Pyodide, código Python em JSON)
#   frontend/dist-assets/  pacotes compactados (.whl/.zip) que sobem como assets do artefato
# Requer a distribuição do Pyodide 0.27.7 descompactada em $PYODIDE_DIR (padrão /tmp/pyo/ex/pyodide).
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$RAIZ/frontend/dist-web"
ASS="$RAIZ/frontend/dist-assets"
PYO="${PYODIDE_DIR:-/tmp/pyo/ex/pyodide}"
rm -rf "$ASS"; mkdir -p "$OUT/pyodide" "$OUT/py" "$ASS"
for f in pyodide.js pyodide.asm.js pyodide.asm.wasm pyodide-lock.json; do cp "$PYO/$f" "$OUT/pyodide/"; done
cp "$PYO/python_stdlib.zip" "$ASS/"
python3 - "$PYO" "$ASS" <<'PY'
import json, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
pk = json.load(open(f"{src}/pyodide-lock.json"))["packages"]
need = set()
def add(n):
    n = n.lower()
    if n in need: return
    need.add(n)
    for d in pk[n].get("depends", []): add(d)
for n in ["numpy", "pandas", "scipy", "scikit-learn"]: add(n)
for n in sorted(need):
    shutil.copy(f"{src}/{pk[n]['file_name']}", dst)
print("pacotes:", ", ".join(sorted(need)))
PY
[ -f "$OUT/pyodide/arquivos.json" ] || echo '{}' > "$OUT/pyodide/arquivos.json"
# código Python do app + openpyxl/et_xmlfile (puros) + relatórios de exemplo já processados → um JSON de arquivos de texto
TMP="$(mktemp -d)"
cp -r "$RAIZ/backend/app" "$TMP/app"
find "$TMP" -name __pycache__ -prune -exec rm -rf {} +
python3 "$RAIZ/backend/tools/build_web_data.py" "$TMP/web_samples" > /dev/null
pip download --no-deps -q -d "$TMP/whl" openpyxl==3.1.5 et_xmlfile==2.0.0
for w in "$TMP"/whl/*.whl; do (cd "$TMP" && python3 -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); [z.extract(n) for n in z.namelist() if not n.split('/')[0].endswith('.dist-info')]" "$w"); done
rm -rf "$TMP/whl"
python3 - "$TMP" "$OUT/py/app.json" <<'PY'
import json, os, sys
raiz, out = sys.argv[1], sys.argv[2]
files = {}
for d, _, fs in os.walk(raiz):
    for f in fs:
        p = os.path.join(d, f)
        files[os.path.relpath(p, raiz)] = open(p, encoding="utf-8").read()
json.dump({"files": files}, open(out, "w"), ensure_ascii=False)
print("app.json:", len(files), "arquivos")
PY
rm -rf "$TMP" "$OUT/py/app.zip"
du -sh "$OUT" "$ASS"
