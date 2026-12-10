"""Glossário: nomes simples, únicos e com explicação; a tela usa esses nomes e a dívida de nomes antigos só cai."""

from __future__ import annotations

import json
from copy import deepcopy

import pytest
import yaml

from backend.app.analytics import routine
from backend.app.imports import report_catalog
from backend.app.semantic import glossary
from scripts import build_glossary


def payload() -> dict:
    return yaml.safe_load(glossary.GLOSSARY_PATH.read_text(encoding="utf-8"))


def metric_ids() -> frozenset[str]:
    return glossary._metric_ids()


def test_glossary_follows_the_rules_and_frontend_copy_is_in_sync() -> None:
    assert glossary.problems(payload(), metric_ids()) == []
    assert build_glossary.main(["--check"]) == 0


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        (lambda p: p["medidas"]["visitas"].update(nome="Visitas únicas (soma dos anúncios em todos os dias)"), "mais de 32"),
        (lambda p: p["medidas"]["visitas"].update(nome="Visitas (soma)"), "parênteses"),
        (lambda p: p["medidas"]["visitas"].update(descricao=""), "falta descrição"),
        (lambda p: p["medidas"]["visitas"].update(nome="Pedidos"), "nome repetido"),
        (lambda p: p["medidas"]["acos"].update(metric_id="acos_inventado"), "não existe no catálogo"),
        (lambda p: p["medidas"]["acos"].update(unidade="reais"), "unidade deve ser"),
        (lambda p: p["fontes"]["vendas"].pop("onde_exportar"), "kind e onde_exportar"),
        (lambda p: p["fontes"]["precos"].update(kind="ml_sales"), "repetido"),
        (lambda p: p["medidas"]["acos"].update(evitar=["Pedidos"]), "nome de outro termo"),
        (lambda p: p["medidas"]["acos"].update(evitar=["Receita atribuída"]), "já é evitado"),
    ],
)
def test_rules_reject_names_that_would_confuse_the_reader(change, expected: str) -> None:
    broken = deepcopy(payload())
    change(broken)
    errors = glossary.problems(broken, metric_ids())
    assert any(expected in error for error in errors), errors
    with pytest.raises(glossary.GlossaryError):
        glossary.parse(broken, metric_ids())


def test_measures_that_look_alike_have_names_that_say_the_difference() -> None:
    data = glossary.load()
    names = {key: term.nome for key, term in data.medidas.items()}
    # mesmo conceito, fontes diferentes: o nome diz de onde vem
    assert names["vendas_brutas"] == "Vendas brutas"
    assert names["faturamento_bruto"] == "Vendas brutas da planilha"
    assert names["vendas_brutas_anuncios"] == "Vendas brutas dos anúncios"
    # contagem não pode parecer dinheiro
    assert names["vendas_ml"] == "Quantidade de vendas"
    # duas fórmulas de ticket, dois nomes
    assert names["ticket_venda"] != names["ticket_pedido"]


def test_routine_and_import_speak_with_glossary_names() -> None:
    data = glossary.load()
    measure_names = {term.nome for term in data.medidas.values()}
    for ident, _lane, term, *_ in routine.READINGS:
        assert data.medidas[term].nome in measure_names, ident
    by_kind = {item["kind"]: item for item in report_catalog.SUPPORTED}
    for term in data.fontes.values():
        assert by_kind[term.kind]["name"] == term.nome
        assert by_kind[term.kind]["export_path"] == term.onde_exportar


def test_legacy_names_only_go_down() -> None:
    """Nomes antigos (``evitar`` no glossário) ainda abertos na tela não podem aumentar nem aparecer em arquivo novo.

    Ao trocar um nome antigo pelo do glossário, rode ``python -m scripts.build_glossary --debt`` para baixar a linha
    de base. Nunca suba a linha de base para fazer este teste passar.
    """
    baseline = json.loads(build_glossary.DEBT.read_text(encoding="utf-8"))
    current = glossary.legacy_uses()
    grown = []
    for path, uses in current.items():
        for name, count in uses.items():
            allowed = baseline.get(path, {}).get(name, 0)
            if count > allowed:
                grown.append(f"{path}: {name!r} {count} (linha de base {allowed})")
    assert not grown, "Nome fora do glossário em texto de tela:\n" + "\n".join(grown)


def test_legacy_scanner_counts_label_starts_only() -> None:
    data = glossary.load()
    assert "Receita atribuída" in {item for term in data.medidas.values() for item in term.evitar}
    pattern_hits = glossary.legacy_uses(data)
    # este próprio teste não é varrido; o glossário gerado também não carrega os nomes evitados
    assert not any(path.startswith("tests/") for path in pattern_hits)
    assert "evitar" not in build_glossary.TARGET.read_text(encoding="utf-8")
