"""Lançamentos do período: os números que os relatórios do Mercado Livre não trazem (tarifas, fretes, Full, devoluções,
gasto de Ads do período, impostos e custo dos produtos vendidos quando você tem o valor real).

Um lançamento vale para um período exato (início e fim). A aba Controle usa o lançamento do período escolhido na tela.

Regra de precisão: campo obrigatório vazio é erro, não zero. Campo opcional vazio não vira número: o resultado que depende
dele usa a premissa correspondente (alíquota ou custo %) e a tela diz isso."""
from __future__ import annotations

from datetime import date

# chave, rótulo, obrigatório, ajuda
CAMPOS: list[tuple[str, str, bool, str]] = [
    ("vendas", "Vendas concluídas (R$)", True, "Valor bruto vendido no período, como no relatório de vendas concluídas."),
    ("tarifas", "Tarifas do Mercado Livre (R$)", True, "Comissões cobradas pelo marketplace no período. Use 0 se não houver."),
    ("fretes", "Fretes pagos por você (R$)", True, "Fretes que você pagou, não os que o comprador pagou. Use 0 se não houver."),
    ("full", "Full: armazenagem e envio (R$)", False, "Custos do Full no período. Vazio conta como 0."),
    ("devolucoes", "Devoluções (R$)", False, "Valor devolvido aos compradores. Vazio conta como 0."),
    ("outras", "Outras taxas do marketplace (R$)", False, "Demais cobranças do período. Vazio conta como 0."),
    ("ads_gasto", "Investimento em Ads (R$)", True, "Gasto de publicidade no período, conforme o painel do Mercado Ads."),
    ("ads_receita", "Receita atribuída a Ads (R$)", False, "Receita que o painel atribui aos anúncios. Opcional."),
    ("imposto", "Impostos pagos no período (R$)", False, "Valor real pago. Vazio: o app usa a alíquota das Premissas sobre as vendas."),
    ("custo_produto", "Custo dos produtos vendidos (R$)", False, "Custo de compra do que foi vendido. Vazio: o app usa o custo % das Premissas sobre as vendas."),
]
OBRIGATORIOS = {k for k, _, o, _ in CAMPOS if o}
ROTULOS = {k: r for k, r, _, _ in CAMPOS}


def _num(v, rotulo: str) -> float | None:
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if isinstance(v, bool):
        raise ValueError(f"{rotulo}: valor inválido")
    if isinstance(v, str):
        s = v.strip().replace("R$", "").replace(" ", "").replace(" ", "")
        if "," in s:  # formato brasileiro: 1.234,56
            s = s.replace(".", "").replace(",", ".")
        elif s.count(".") and all(len(p) == 3 for p in s.split(".")[1:]) and s.split(".")[0].lstrip("-").isdigit():
            # “7.499” ou “1.234.567” sem vírgula: em reais, ponto seguido de três dígitos é milhar, não decimal
            s = s.replace(".", "")
        try:
            x = float(s)
        except ValueError:
            raise ValueError(f"{rotulo}: valor inválido ({v!r})") from None
    else:
        try:
            x = float(v)
        except (TypeError, ValueError):
            raise ValueError(f"{rotulo}: valor inválido ({v!r})") from None
    if x != x or x in (float("inf"), float("-inf")):
        raise ValueError(f"{rotulo}: valor inválido")
    if x < 0:
        raise ValueError(f"{rotulo}: não pode ser negativo")
    return round(x, 2)


def normaliza(item: dict) -> dict:
    """Valida e limpa um lançamento. Levanta ValueError com a mensagem para o analista."""
    try:
        d0 = date.fromisoformat(str(item.get("de")))
        d1 = date.fromisoformat(str(item.get("ate")))
    except ValueError:
        raise ValueError("Período: informe início e fim (AAAA-MM-DD)") from None
    if d1 < d0:
        raise ValueError("Período: o fim é anterior ao início")
    out: dict = dict(nome=str(item.get("nome") or "").strip() or f"{d0:%d/%m} a {d1:%d/%m}", de=d0.isoformat(), ate=d1.isoformat())
    faltam = []
    for k, rotulo, obrig, _ in CAMPOS:
        x = _num(item.get(k), rotulo)
        if x is None and obrig:
            faltam.append(rotulo)
        out[k] = x
    if faltam:
        raise ValueError("preencha: " + ", ".join(faltam))
    return out


def normaliza_lista(itens: list | None) -> list[dict]:
    out: list[dict] = []
    vistos: set[tuple[str, str]] = set()
    for i, it in enumerate(itens or []):
        try:
            n = normaliza(it if isinstance(it, dict) else {})
        except ValueError as e:
            raise ValueError(f"Lançamento {i + 1}: {e}") from None
        chave = (n["de"], n["ate"])
        if chave in vistos:
            raise ValueError(f"Lançamento {i + 1}: o período {n['de']} a {n['ate']} aparece mais de uma vez")
        vistos.add(chave)
        out.append(n)
    return sorted(out, key=lambda n: (n["de"], n["ate"]))


def achar(itens: list | None, de: str | None, ate: str | None) -> dict | None:
    """Lançamento do período exato; None quando não há (nada é inventado)."""
    if not de or not ate:
        return None
    for it in itens or []:
        if it.get("de") == de and it.get("ate") == ate:
            return it
    return None
