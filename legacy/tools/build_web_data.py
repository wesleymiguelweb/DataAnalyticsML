"""Gera os relatórios de exemplo já processados (JSON) para a versão web, que assim não precisa ler xlsx ao abrir."""
import shutil
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE))
from app.store import Store, ds_to_json  # noqa: E402

out = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / "web_samples"
tmp = Path("/tmp/_web_state")
shutil.rmtree(tmp, ignore_errors=True)
out.mkdir(parents=True, exist_ok=True)
s = Store(tmp, BASE / "sample_data")
for t, ds in s.datasets.items():
    (out / f"{t}.json").write_text(ds_to_json(ds), "utf-8")
    print(t, len(ds.df))
