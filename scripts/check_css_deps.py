"""Falha (exit 1) se uma tela usa classes cujo CSS ela não carrega. Uso: python scripts/check_css_deps.py
Para cada tela (módulo lazy), compara as classes CSS que o código usa com o CSS que o bundle da tela carrega."""
import re, pathlib, sys, json
ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
GLOBAL = {SRC/'App.css', SRC/'index.css', SRC/'design-system/tokens.css', SRC/'design-system/primitives.css', SRC/'features/auth/AuthGate.css'}
css_classes = {}                       # classe -> {arquivos css}
CLS = re.compile(r'\.(-?[_a-zA-Z][\w-]*)')
for f in SRC.rglob('*.css'):
    txt = re.sub(r'/\*.*?\*/', '', f.read_text(), flags=re.S)
    txt = re.sub(r'\{[^{}]*\}', '{}', txt)  # remove corpos de regra; sobra o seletor
    for sel in re.findall(r'([^{}]+)\{', txt):
        if sel.strip().startswith('@'): continue
        for c in CLS.findall(sel): css_classes.setdefault(c, set()).add(f)
IMP = re.compile(r"""^\s*import\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]""", re.M)
def resolve(base, spec):
    if not spec.startswith('.'): return None
    p = (base.parent / spec).resolve()
    for cand in (p, p.with_suffix('.ts'), p.with_suffix('.tsx'), p / 'index.ts', p / 'index.tsx', pathlib.Path(str(p) + '.ts'), pathlib.Path(str(p) + '.tsx')):
        if cand.is_file(): return cand
    return None
def closure(entry):
    seen, stack, css = set(), [entry], set()
    while stack:
        f = stack.pop()
        if f in seen: continue
        seen.add(f)
        for spec in IMP.findall(f.read_text()):
            r = resolve(f, spec)
            if r is None: continue
            if r.suffix == '.css': css.add(r)
            elif r.suffix in ('.ts', '.tsx'): stack.append(r)
    return seen, css
STR = re.compile(r"""(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)""")
def used_classes(f):
    out = set()
    for m in STR.finditer(f.read_text()):
        s = next(g for g in m.groups() if g is not None)
        for tok in re.split(r'[\s]+', s):
            if tok in css_classes: out.add(tok)
    return out
entries = {}
for spec in re.findall(r"import\('([^']+)'\)", (SRC/'app/screens.tsx').read_text()):
    r = resolve(SRC/'app/screens.tsx', spec)
    if r: entries[r.stem] = r
report = {}
for name, entry in sorted(entries.items()):
    files, css = closure(entry)
    avail = GLOBAL | css
    miss = {}
    for f in files:
        if f.name == 'navigation.ts': continue  # ids de tela ('story') não são classes
        for c in used_classes(f):
            if not (css_classes[c] & avail):
                miss.setdefault(c, (f.relative_to(SRC).as_posix(), sorted(x.relative_to(SRC).as_posix() for x in css_classes[c])))
    if miss: report[name] = miss
print(f"telas com classes sem CSS carregado: {len(report)} de {len(entries)}")
for name, miss in report.items():
    defs = sorted({d for _, ds in miss.values() for d in ds})
    print(f"\n{name}: {len(miss)} classes -> falta importar {defs}")
    for c, (f, ds) in list(miss.items())[:4]: print(f"   .{c}  (usada em {f})")
sys.exit(1 if report else 0)
