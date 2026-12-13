"""Perfil da base na importação: o ``info()`` e o ``describe()`` de cada arquivo, sobre os dados já tratados.

Roda sobre as linhas que o leitor do relatório produziu, não sobre o texto cru do arquivo. No arquivo, "R$ 1.646",
"9,9%" e "24-ago-2026" são texto, e um describe ali só contaria valores. Depois do leitor, dinheiro e contagem são
``Decimal``, data é data e percentual está em pontos. O perfil mostra o que vai ser publicado e usado nas análises.

Para cada coluna, o perfil traz:
- tipo e linhas preenchidas;
- valores distintos;
- para números: mínimo, quartis, mediana, média, máximo, zeros, negativos e valores fora do padrão (regra do IQR);
- padrões de ausência: quais campos faltam juntos na mesma linha (top 5) e quantas linhas estão completas;
- correlações de Pearson entre campos numéricos mais fortes (só pares completos, mínimo de 8);
- para datas: primeiro e último dia e dias sem linha;
- para texto com poucas categorias: os valores mais comuns.

As estatísticas são exatas em ``Decimal``, sem float. Ausente fica fora da conta e é contado como ausente, nunca como
zero.

Fica de fora o que identifica pessoa: os leitores não leem colunas de comprador, e por defesa nenhum campo com nome
de dado pessoal mostra valores. Coluna de ID mostra só preenchimento, distintos e repetições.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable, Mapping
from datetime import date
from decimal import Decimal, InvalidOperation
from itertools import combinations, pairwise
from typing import Any

PROFILE_VERSION = "perfil_base/v3"
TOP_VALUES = 5
CATEGORICAL_MAX = 12  # até 12 valores distintos o texto é tratado como categoria e mostra os mais comuns
OUTLIER_MIN_ROWS = 8
CORRELATION_MIN_PAIRS = 8
CORRELATION_MAX_FIELDS = 12
CORRELATION_TOP = 10
MISSING_PATTERN_TOP = 5
MISSING_WARN_PCT = Decimal(20)
FOUR_PLACES = Decimal("0.0001")

# Campos internos do leitor: identidade, linhagem e versão. Não são colunas da base.
INTERNAL = {"source_row", "natural_key", "source_version", "merged_rows", "import_batch_id", "data_source_id",
            "mapping_version", "mapped_fields", "grain"}
# Campos que o leitor calcula ou padroniza (não são uma coluna do arquivo tal como está). O nome da coluna lida vem do
# próprio arquivo; estes precisam de um nome curto para a tela.
DERIVED_LABELS = {
    "order_item_id": "Item da venda", "currency_code": "Moeda", "order_status": "Status padronizado",
    "status_group": "Grupo do status", "sale_fee": "Tarifa (venda + parcelamento − acréscimo)",
    "shipping_cost": "Frete (custos − receita de envio)", "tax_amount": "Imposto", "discount_amount": "Desconto",
    "cogs": "Custo do produto", "category_name": "Categoria", "reconciliation_gap": "Diferença para o Total do ML",
    "allocated_from_pack": "Valor repartido do pacote", "pack_id": "Pacote",
    "listing_key": "Número do anúncio", "period_start": "Início do período", "period_end": "Fim do período",
    "days_in_period": "Dias no período", "period_days": "Dias no período", "days_covered": "Dias cobertos",
    "week_days": "Dias da semana", "partial": "Incompleto", "partial_week": "Semana incompleta",
    "active": "Anúncio ativo", "duplicate_rows": "Linhas repetidas juntadas", "sold_only_export": "Só anúncios vendidos",
    "reviews_total": "Avaliações", "reviews_bad": "Avaliações negativas", "reviews_good": "Avaliações positivas",
    "paid_price": "Preço pago", "on_sale": "Em promoção", "channel_gap_pct": "Diferença para outros canais",
    "above_channel": "Acima de outros canais", "captured_at": "Dia da captura", "captured_source": "Origem do dia",
    "shares_available": "Participação disponível", "shares_note": "Motivo sem participação",
}
# Taxas que o arquivo traz prontas e o app recalcula das somas: ausência nelas não tira nada das análises.
_RATE_FIELD = re.compile(r"^(cpc|roas)$|^(ctr|cvr|acos)_percent$")
_RATE_HEADER = re.compile(r"^(cpc|ctr|cvr|acos|roas|conversao|conversão|taxa de conversao)\b", re.IGNORECASE)
_ID = re.compile(r"(^|_)(id|ids|key|sku|ean|gtin)$")
_PERSONAL = re.compile(r"buyer_name|comprador|cpf|cnpj|document|email|phone|telefone|address|endereco|cep|zip")
_PERCENT = re.compile(r"(_pct|_percent|_rate)$|^share")
# Contagens e gastos que não podem ser negativos em nenhuma base do Mercado Livre.
_NON_NEGATIVE = re.compile(r"(^|_)(impressions|clicks|visits|visits_unique|units|buyers|sales_count|orders|spend|"
                           r"quantity|intent_visitors)$")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}")

GRAIN_LABEL = {"day": "Por dia", "month": "Por mês", "price_band": "Por faixa de preço",
               "buyer_type": "Por tipo de comprador"}
KIND_LABEL = {"numero": "número", "percentual": "percentual (pontos)", "data": "data", "texto": "texto",
              "id": "identificador", "sim_nao": "sim/não", "vazia": "vazia", "misto": "tipos misturados"}


def file_columns(header: Iterable[Any], read: Mapping[str, int]) -> tuple[dict[str, str], list[str]]:
    """Do cabeçalho do arquivo e do mapa campo → índice do leitor: (campo → nome no arquivo, todas as colunas)."""
    names = [" ".join(str(h).split()) if h is not None else "" for h in header]
    columns_read = {name: names[index] for name, index in read.items() if 0 <= index < len(names) and names[index]}
    return columns_read, [n for n in names if n]


def _plain(number: Decimal) -> str:
    """Sem notação científica e sem zeros à direita: 4.1600 → "4.16", 1E+1 → "10"."""
    number = number.normalize()
    if number.as_tuple().exponent > 0:  # type: ignore[operator]
        number = number.quantize(Decimal(1))
    return format(number, "f")


def _short(number: Decimal) -> str:
    return _plain(number.quantize(FOUR_PLACES)) if number.as_tuple().exponent < -4 else _plain(number)  # type: ignore[operator]


def _quantile(ordered: list[Decimal], q: Decimal) -> Decimal:
    """Quantil com interpolação linear entre vizinhos (o mesmo método padrão do pandas/numpy), exato em Decimal."""
    position = (len(ordered) - 1) * q
    low = int(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def _as_number(value: Any) -> Decimal | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, Decimal)):
        return Decimal(value)
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, str) and value.strip():
        try:
            number = Decimal(value.strip())
        except InvalidOperation:
            return None
        return number if number.is_finite() else None
    return None


def _as_day(value: Any) -> date | None:
    if isinstance(value, date):
        return value
    if isinstance(value, str) and _DATE.match(value):
        try:
            return date.fromisoformat(value[:10])
        except ValueError:
            return None
    return None


def _value_kind(field: str, value: Any) -> str:
    if isinstance(value, bool):
        return "sim_nao"
    if _ID.search(field):
        return "id"
    if _as_day(value) is not None:
        return "data"
    if _as_number(value) is not None:
        return "percentual" if _PERCENT.search(field) else "numero"
    return "texto"


def _kind_of(kinds: Counter[str]) -> str:
    """Um tipo por coluna. Texto que parece número ("11.11" como nome de campanha) é texto: havendo texto, a coluna
    é de texto. "Misto" fica para o que não se resolve assim (número com data, sim/não com número)."""
    if not kinds:
        return "vazia"
    if len(kinds) == 1:
        return next(iter(kinds))
    if "texto" in kinds and not kinds.keys() - {"texto", "numero", "percentual", "data"}:
        return "texto"
    return "misto"


def _column(field: str, values: list[Any], total: int, label: str | None) -> dict[str, Any]:
    present = [v for v in values if v is not None and v != ""]
    kinds = Counter(_value_kind(field, v) for v in present)
    kind = _kind_of(kinds)
    missing = total - len(present)
    out: dict[str, Any] = {
        "field": field,
        "label": label or DERIVED_LABELS.get(field, field),
        "from_file": label is not None,
        "kind": kind,
        "kind_label": KIND_LABEL[kind],
        "n": len(present),
        "missing": missing,
        "missing_pct": _plain((Decimal(missing) * 100 / total).quantize(Decimal("0.1"))) if total else "0",
        "distinct": len({str(v) for v in present}),
    }
    if kind == "misto":
        out["kinds"] = {KIND_LABEL[k]: c for k, c in kinds.most_common()}
    if kind in ("numero", "percentual"):
        out["numbers"] = _numbers([n for n in (_as_number(v) for v in present) if n is not None])
    elif kind == "data":
        out["dates"] = _dates([d for d in (_as_day(v) for v in present) if d is not None])
    elif kind == "sim_nao":
        out["yes"] = sum(1 for v in present if v is True)
        out["no"] = sum(1 for v in present if v is False)
    elif kind == "texto" and out["distinct"] <= CATEGORICAL_MAX and not _PERSONAL.search(field):
        out["top"] = [{"value": str(value), "count": count}
                      for value, count in Counter(str(v) for v in present).most_common(TOP_VALUES)]
    elif kind == "id":
        out["repeated"] = len(present) - out["distinct"]
    return out


def _numbers(numbers: list[Decimal]) -> dict[str, Any]:
    ordered = sorted(numbers)
    n = len(ordered)
    q1, median, q3 = (_quantile(ordered, Decimal(q)) for q in ("0.25", "0.5", "0.75"))
    out: dict[str, Any] = {
        "min": _plain(ordered[0]), "p25": _short(q1), "median": _short(median), "p75": _short(q3),
        "max": _plain(ordered[-1]), "mean": _short(sum(ordered, Decimal(0)) / n),
        "zeros": sum(1 for v in ordered if v == 0), "negatives": sum(1 for v in ordered if v < 0),
    }
    if n >= OUTLIER_MIN_ROWS:
        spread = q3 - q1
        low, high = q1 - spread * Decimal("1.5"), q3 + spread * Decimal("1.5")
        out["outliers"] = {"low": sum(1 for v in ordered if v < low), "high": sum(1 for v in ordered if v > high),
                           "lower_fence": _short(low), "upper_fence": _short(high)}
    return out


_STEP_NAME = {1: "dia", 7: "semana"}


def _dates(days: list[date]) -> dict[str, Any]:
    """Primeiro e último dia e, se a série anda de dia em dia ou de semana em semana, quantos passos faltam.

    O passo é o intervalo mais comum entre datas seguidas. Semana com início a cada 7 dias não tem "6 dias sem
    linha"; mês e período avulso não têm passo fixo e ficam sem essa conta.
    """
    distinct = sorted(set(days))
    gaps = Counter((b - a).days for a, b in pairwise(distinct))
    step = gaps.most_common(1)[0][0] if gaps else None
    missing = None
    if step in _STEP_NAME:
        missing = sum(gap // step - 1 for gap in gaps.elements() if gap % step == 0 and gap > step)
    return {"first": distinct[0].isoformat(), "last": distinct[-1].isoformat(), "distinct_days": len(distinct),
            "step": _STEP_NAME.get(step) if step is not None else None, "missing_steps": missing}


def _key_of(row: Mapping[str, Any]) -> str | None:
    key = row.get("natural_key")
    if key is None and row.get("order_id") is not None and row.get("order_item_id") is not None:
        key = f"{row['order_id']}|{row['order_item_id']}"
    return None if key is None else str(key)


def _checks(rows: list[Mapping[str, Any]], columns: list[dict[str, Any]]) -> list[dict[str, str]]:
    checks: list[dict[str, str]] = []
    keys = Counter(k for k in (_key_of(r) for r in rows) if k is not None)
    repeated = sum(c - 1 for c in keys.values() if c > 1)
    if repeated:
        checks.append({"level": "erro", "code": "chave_repetida",
                       "message": f"{repeated} linha(s) repetem a chave de outra linha do arquivo. Só uma delas seria "
                                  "usada nas análises."})
    sparse: dict[tuple[int, str], list[str]] = {}
    absent: list[str] = []
    for column in columns:
        label = column["label"]
        if column["kind"] == "vazia":
            if column["from_file"]:
                checks.append({"level": "aviso", "code": "coluna_vazia",
                               "message": f"A coluna \"{label}\" veio vazia. O que depende dela fica indisponível, "
                                          "não zero."})
            else:
                absent.append(label)
            continue
        if column["kind"] == "misto":
            checks.append({"level": "aviso", "code": "tipos_misturados",
                           "message": f"A coluna \"{label}\" mistura tipos: "
                                      + ", ".join(f"{k} ({c})" for k, c in column["kinds"].items()) + "."})
        if (column["from_file"] and Decimal(column["missing_pct"]) >= MISSING_WARN_PCT
                and not _RATE_FIELD.match(column["field"])):
            sparse.setdefault((column["missing"], column["missing_pct"]), []).append(label)
        numbers = column.get("numbers")
        if numbers and numbers["negatives"] and _NON_NEGATIVE.search(column["field"]):
            checks.append({"level": "aviso", "code": "negativo",
                           "message": f"\"{label}\": {numbers['negatives']} valor(es) negativo(s) numa medida que não "
                                      "pode ser negativa."})
        if numbers and column["field"].startswith("share") and Decimal(numbers["max"]) > 100:
            checks.append({"level": "aviso", "code": "acima_de_100",
                           "message": f"\"{label}\": há participação acima de 100%."})
    if absent:
        checks.append({"level": "info", "code": "nao_vem_no_arquivo",
                       "message": "Não vêm neste arquivo: " + ", ".join(absent) + ". Ficam indisponíveis (não zero) "
                                  "até virem de outra base ou serem informados."})
    for (missing, pct), labels in sparse.items():
        names = ", ".join(f"\"{name}\"" for name in labels)
        checks.append({"level": "info", "code": "ausentes",
                       "message": f"{names}: sem valor em {missing} linha(s) ({pct.replace('.', ',')}%). O que falta "
                                  "fica faltando: nunca vira zero."})
    return checks


def _pearson(pairs: list[tuple[Decimal, Decimal]]) -> Decimal | None:
    """Pearson exato em Decimal sobre pares completos; variância zero (constante) não tem correlação."""
    n = Decimal(len(pairs))
    mean_x = sum((x for x, _ in pairs), Decimal(0)) / n
    mean_y = sum((y for _, y in pairs), Decimal(0)) / n
    numerator = sum(((x - mean_x) * (y - mean_y) for x, y in pairs), Decimal(0))
    var_x = sum(((x - mean_x) * (x - mean_x) for x, _ in pairs), Decimal(0))
    var_y = sum(((y - mean_y) * (y - mean_y) for _, y in pairs), Decimal(0))
    denominator = (var_x * var_y).sqrt()
    return None if denominator == 0 else numerator / denominator


def _correlations(rows: list[Mapping[str, Any]], columns: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Correlações de Pearson mais fortes entre campos numéricos, só com pares completos (ausente fora da conta)."""
    # Taxas que o app recalcula (CPC, CTR, CVR, ACOS, ROAS) ficam fora: correlação com a própria
    # razão das variáveis seria mecânica, não descoberta.
    numeric = [c for c in columns
               if c["kind"] in ("numero", "percentual") and not _RATE_FIELD.match(c["field"])][:CORRELATION_MAX_FIELDS]
    if len(numeric) < 2:
        return []
    series = {c["field"]: [_as_number(row.get(c["field"])) for row in rows] for c in numeric}
    labels = {c["field"]: c["label"] for c in numeric}
    scored: list[tuple[Decimal, dict[str, Any]]] = []
    for first, second in combinations((c["field"] for c in numeric), 2):
        pairs = [(x, y) for x, y in zip(series[first], series[second], strict=True)
                 if x is not None and y is not None]
        if len(pairs) < CORRELATION_MIN_PAIRS:
            continue
        value = _pearson(pairs)
        if value is None:
            continue
        scored.append((abs(value), {
            "a": first, "a_label": labels[first], "b": second, "b_label": labels[second],
            "n": len(pairs), "r": _short(value),
        }))
    scored.sort(key=lambda item: -item[0])
    return [item for _, item in scored[:CORRELATION_TOP]]


def _missing_patterns(
    rows: list[Mapping[str, Any]], columns: list[dict[str, Any]]
) -> tuple[int, list[dict[str, Any]]]:
    """Quais campos faltam juntos: contagem dos conjuntos de ausência por linha (top 5) e linhas completas.

    Ausência é o mesmo critério das colunas (``None`` ou texto vazio). O padrão
    completo (nenhum campo faltando) sai da lista e vira ``complete_rows``.
    """
    total = len(rows)
    counts: Counter[tuple[str, ...]] = Counter()
    complete = 0
    for row in rows:
        missing = tuple(
            c["field"] for c in columns if row.get(c["field"]) is None or row.get(c["field"]) == ""
        )
        if missing:
            counts[missing] += 1
        else:
            complete += 1
    label_of = {c["field"]: c["label"] for c in columns}
    patterns = [
        {
            "fields": list(fields),
            "labels": [label_of[f] for f in fields],
            "rows": count,
            "pct": _plain((Decimal(count) * 100 / total).quantize(Decimal("0.1"))) if total else "0",
        }
        for fields, count in sorted(counts.items(), key=lambda item: (-item[1], ",".join(item[0])))[:MISSING_PATTERN_TOP]
    ]
    return complete, patterns


def _part(rows: list[Mapping[str, Any]], labels: Mapping[str, str], label: str | None) -> dict[str, Any]:
    fields: list[str] = []
    for row in rows:
        for name, value in row.items():
            if name in INTERNAL or name in fields or isinstance(value, (list, dict, tuple, set)):
                continue
            fields.append(name)
    total = len(rows)
    columns = [_column(name, [row.get(name) for row in rows], total, labels.get(name)) for name in fields]
    columns.sort(key=lambda c: (not c["from_file"], fields.index(c["field"])))
    complete_rows, missing_patterns = _missing_patterns(rows, columns)
    return {"label": label, "rows": total, "columns": columns, "checks": _checks(rows, columns),
            "correlations": _correlations(rows, columns),
            "complete_rows": complete_rows, "missing_patterns": missing_patterns}


def profile(
    rows: Iterable[Mapping[str, Any]], *, columns_read: Mapping[str, str] | None = None,
    file_columns: Iterable[str] | None = None, rows_read: int | None = None, rows_quarantined: int = 0,
    rows_merged: int = 0, ignore_reason: Mapping[str, str] | None = None,
    columns_used: Iterable[str] | None = None,
) -> dict[str, Any]:
    """Perfil das linhas tratadas de um arquivo.

    ``columns_read`` liga cada campo ao nome da coluna no arquivo. Campo sem nome no arquivo é calculado pelo leitor.
    ``file_columns`` são todas as colunas do arquivo; as que o leitor não usa aparecem em ``columns_ignored``.
    ``columns_used`` são colunas lidas que não viram um campo sozinhas (a tarifa soma três colunas, por exemplo).
    Linhas com vários grãos (campo ``grain``) são perfiladas em partes separadas: somar mês com faixa de preço não
    descreve nada.
    """
    rows = list(rows)
    labels = dict(columns_read or {})
    grains = list(dict.fromkeys(str(r.get("grain")) for r in rows if r.get("grain") is not None))
    if len(grains) > 1:
        parts = [_part([r for r in rows if str(r.get("grain")) == g], labels, GRAIN_LABEL.get(g, g)) for g in grains]
    else:
        parts = [_part(rows, labels, None)]
    used = set(labels.values()) | set(columns_used or [])
    every = list(dict.fromkeys(file_columns or []))
    ignored = [name for name in every if name not in used]
    reasons = {name: "taxa pronta do arquivo: o app recalcula a partir das somas"
               for name in ignored if _RATE_HEADER.match(name)}
    reasons.update(ignore_reason or {})
    checks = [c for part in parts for c in part["checks"]]
    return {
        "version": PROFILE_VERSION,
        "rows": {"read": rows_read if rows_read is not None else len(rows) + rows_quarantined + rows_merged,
                 "valid": len(rows), "quarantined": rows_quarantined, "merged": rows_merged},
        "columns_in_file": len(every) if every else None,
        "columns_read": len(used),
        "columns_ignored": [{"name": name, "reason": reasons.get(name)} for name in ignored],
        "parts": parts,
        "issues": {level: sum(1 for c in checks if c["level"] == level) for level in ("erro", "aviso", "info")},
    }

