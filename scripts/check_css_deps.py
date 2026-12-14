"""Falha (exit 1) se uma tela usa classes cujo CSS ela não carrega. Uso: python scripts/check_css_deps.py
Para cada tela (módulo lazy), compara as classes CSS que o código usa com o CSS que o bundle da tela carrega."""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = ROOT / 'src'
# Globais = o que `main.tsx` importa, mais o que esses arquivos importam em cadeia: `styles/tailwind.css`
# puxa `styles/premium.css` (camada components). Sem os dois aqui, uma classe definida só no premium.css
# era contada como "sem CSS" em toda tela que a usa.
GLOBAL = {
    SRC/'App.css', SRC/'index.css', SRC/'design-system/tokens.css', SRC/'design-system/primitives.css',
    SRC/'features/auth/AuthGate.css', SRC/'styles/tailwind.css', SRC/'styles/premium.css',
}
css_classes: dict[str, set[pathlib.Path]] = {}  # classe -> {arquivos css}
CLS = re.compile(r'\.(-?[_a-zA-Z][\w-]*)')


def read(path: pathlib.Path) -> str:
    """O repositório é UTF-8; fixar o encoding mantém o resultado igual em Windows e no CI."""
    return path.read_text(encoding='utf-8')


for f in SRC.rglob('*.css'):
    txt = re.sub(r'/\*.*?\*/', '', read(f), flags=re.S)
    txt = re.sub(r'\{[^{}]*\}', '{}', txt)  # remove corpos de regra; sobra o seletor
    for sel in re.findall(r'([^{}]+)\{', txt):
        if sel.strip().startswith('@'):
            continue
        for c in CLS.findall(sel):
            css_classes.setdefault(c, set()).add(f)

IMP = re.compile(r"""^\s*import\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]""", re.M)


def resolve(base: pathlib.Path, spec: str) -> pathlib.Path | None:
    if not spec.startswith('.'):
        return None
    p = (base.parent / spec).resolve()
    for cand in (p, p.with_suffix('.ts'), p.with_suffix('.tsx'), p / 'index.ts', p / 'index.tsx',
                 pathlib.Path(str(p) + '.ts'), pathlib.Path(str(p) + '.tsx')):
        if cand.is_file():
            return cand
    return None


def closure(entry: pathlib.Path) -> tuple[set[pathlib.Path], set[pathlib.Path]]:
    seen: set[pathlib.Path] = set()
    stack = [entry]
    css: set[pathlib.Path] = set()
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        for spec in IMP.findall(read(f)):
            r = resolve(f, spec)
            if r is None:
                continue
            if r.suffix == '.css':
                css.add(r)
            elif r.suffix in ('.ts', '.tsx'):
                stack.append(r)
    return seen, css


STR = re.compile(r"""(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)""")


def used_classes(f: pathlib.Path) -> set[str]:
    out: set[str] = set()
    for m in STR.finditer(read(f)):
        s = next(g for g in m.groups() if g is not None)
        for tok in re.split(r'[\s]+', s):
            if tok in css_classes:
                out.add(tok)
    return out


entries: dict[str, pathlib.Path] = {}
for spec in re.findall(r"import\('([^']+)'\)", read(SRC/'app/screens.tsx')):
    r = resolve(SRC/'app/screens.tsx', spec)
    if r:
        entries[r.stem] = r

report: dict[str, dict[str, tuple[str, list[str]]]] = {}
for name, entry in sorted(entries.items()):
    files, css = closure(entry)
    avail = GLOBAL | css
    miss: dict[str, tuple[str, list[str]]] = {}
    for f in files:
        if f.name == 'navigation.ts':
            continue  # ids de tela ('story') não são classes
        for c in used_classes(f):
            if not (css_classes[c] & avail):
                miss.setdefault(c, (f.relative_to(SRC).as_posix(),
                                    sorted(x.relative_to(SRC).as_posix() for x in css_classes[c])))
    if miss:
        report[name] = miss

print(f"telas com classes sem CSS carregado: {len(report)} de {len(entries)}")
for name, miss in report.items():
    defs = sorted({d for _, ds in miss.values() for d in ds})
    print(f"\n{name}: {len(miss)} classes -> falta importar {defs}")
    for c, (used_in, _ds) in list(miss.items())[:4]:
        print(f"   .{c}  (usada em {used_in})")
sys.exit(1 if report else 0)
