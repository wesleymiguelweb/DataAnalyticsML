"""Leitura do relatório de Vendas do Mercado Livre ("Vendas BR …xlsx") como ele sai do Seller Center.

O arquivo é lido em modo somente leitura e em fluxo (openpyxl ``read_only``), sem limite prático de
linhas: só as colunas de venda, anúncio e dinheiro são lidas. As colunas de comprador (nome,
documento, endereço, rastreio) nunca são lidas nem gravadas.

Particularidades do arquivo, tratadas aqui sem preparo manual:

- o cabeçalho fica na 6ª ou 7ª linha, abaixo de um título;
- a data vem por extenso ("3 de dezembro de 2026 13:47 hs.");
- um pacote com vários produtos vem numa linha de pacote ("Pacote de 3 produtos"), que traz o
  dinheiro, seguida de uma linha por produto, que traz unidades, SKU e anúncio, mas não o dinheiro.
  O dinheiro do pacote é repartido entre os produtos pelo preço × unidades e a linha fica marcada
  como ``allocated_from_pack`` (valor estimado por rateio, não informado pela origem);
- tarifas e fretes vêm negativos (saída) e viram custos positivos; cancelamentos e reembolsos
  viram ``refund_amount`` positivo;
- o status vem em texto livre ("Cancelada pelo comprador", "Devolução em preparação"); ele é
  preservado em ``order_status_original`` e classificado em ``order_status`` (cancelada,
  devolvida ou o texto original) para as regras de DRE.

Linha que não dá para ler vai para quarentena com o motivo; as demais podem ser publicadas.
Nenhum valor ausente vira zero.
"""

from __future__ import annotations

import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from backend.app.imports import base_profile, xlsx_tables
from backend.app.pipeline.mapping import ValueNormalizer

MAX_BYTES = 60 * 1024 * 1024
MAX_ROWS = 500_000
CENT = Decimal("0.01")
SOURCE_VERSION = "ml_vendas_br/v3"  # v3: venda por publicidade e acréscimo no preço lidos; pacote fecha no centavo


class MlSalesReportError(ValueError):
    """Arquivo que não é o relatório de vendas ou que não pode ser lido."""


def _key(value: Any) -> str:
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9#]+", " ", text.lower()).strip()


# coluna canônica → prefixos aceitos (normalizados). A primeira coluna que casa vence: o arquivo repete
# "Unidades" e "Forma de entrega" no bloco de envio e devolução.
COLUMNS: dict[str, tuple[str, ...]] = {
    "order_number": ("n o de venda", "n de venda", "no de venda", "numero de venda"),
    "order_date": ("data de venda",),
    "status": ("estado",),
    "status_detail": ("descricao do status",),
    "pack": ("pacote de diversos produtos",),
    "kit": ("pertence a um kit",),
    "units": ("unidades",),
    "product_revenue": ("receita por produtos",),
    "price_increase": ("receita por acrescimo no preco",),
    "installment_fee": ("taxa de parcelamento equivalente",),
    "sale_fee": ("tarifa de venda e impostos",),
    "shipping_revenue": ("receita por envio",),
    "shipping_fee": ("tarifas de envio",),
    "shipping_declared": ("custo de envio com base nas medidas",),
    "shipping_diff": ("custo por diferencas nas medidas",),
    "discounts_bonus": ("descontos e bonus",),
    "refunds": ("cancelamentos e reembolsos",),
    "total": ("total",),
    "ad_sale": ("venda por publicidade",),
    "sku": ("sku",),
    "listing_id": ("# de anuncio",),
    "title": ("titulo do anuncio",),
    "variation": ("variacao",),
    "unit_price": ("preco unitario de venda do anuncio",),
    "listing_type": ("tipo de anuncio",),
    "delivery": ("forma de entrega",),
}
REQUIRED = ("order_number", "order_date", "units", "product_revenue")
# Colunas de comprador e envio que este leitor nunca lê, mesmo se o layout mudar de posição.
_NEVER_READ = (
    "comprador", "cpf", "documento", "endereco", "cep", "cidade", "inscricao", "contribuinte",
    "rastreamento", "url de acompanhamento", "identificador do envio", "dados pessoais", "negocio",
)
_MONEY = ("product_revenue", "price_increase", "installment_fee", "sale_fee", "shipping_revenue",
          "shipping_fee", "shipping_declared", "shipping_diff", "discounts_bonus", "refunds", "total")
# Campos de dinheiro gravados por linha (já com o sinal de custo/receita do domínio).
_RECORD_MONEY = ("line_amount", "sale_fee", "shipping_cost", "refund_amount", "bonus_amount", "ml_total")
ZERO = Decimal(0)


def _components(money: dict[str, Decimal | None]) -> dict[str, Decimal | None]:
    """Converte as colunas do relatório (saída negativa, entrada positiva) nos componentes da DRE.

    - tarifa = tarifa de venda + taxa de parcelamento − acréscimo pago pelo comprador (o acréscimo
      existe para cobrir a taxa de parcelamento; os dois se anulam quando presentes);
    - frete = tarifas de envio + ajustes por medidas − receita por envio paga pelo comprador
      (pode ficar negativo: o comprador pagou mais frete do que o custo);
    - reembolso = cancelamentos e reembolsos;
    - bônus = descontos e bônus creditados pelo Mercado Livre (entrada; campo próprio).
    Quando a linha traz o Total, coluna em branco significa que aquele valor não existiu na venda: o
    Total do relatório fecha com as colunas preenchidas (conferido linha a linha em ``_gap``). Sem o
    Total, componente sem nenhuma coluna preenchida fica ``None`` (indisponível), nunca zero.
    """

    def net_cost(*names: str) -> Decimal | None:
        values: list[Decimal] = [value for n in names if (value := money.get(n)) is not None]
        return None if not values else -sum(values, ZERO)

    out = {
        "line_amount": money["product_revenue"],
        "sale_fee": net_cost("sale_fee", "installment_fee", "price_increase"),
        "shipping_cost": net_cost("shipping_fee", "shipping_declared", "shipping_diff", "shipping_revenue"),
        "refund_amount": None if money["refunds"] is None else -money["refunds"],
        "bonus_amount": money["discounts_bonus"],
        "ml_total": money["total"],
    }
    if out["ml_total"] is not None and out["line_amount"] is not None:
        for name in ("sale_fee", "shipping_cost", "refund_amount", "bonus_amount"):
            if out[name] is None:
                out[name] = ZERO
    return out


def _split(value: Decimal | None, weights: list[Decimal]) -> list[Decimal | None]:
    """Reparte ``value`` pelos pesos em centavos, com a soma das partes igual ao valor (maior resto).

    Arredondar cada parte isoladamente faz a soma dos produtos do pacote errar alguns centavos em
    relação ao pacote; aqui os centavos que sobram vão para as partes com maior fração.
    """
    if value is None:
        return [None] * len(weights)
    total = sum(weights, ZERO)
    cents = int((value / CENT).to_integral_value(rounding=ROUND_HALF_UP))
    raw = [Decimal(cents) * w / total for w in weights]
    sign = -1 if cents < 0 else 1
    base = [int(abs(r)) * sign for r in raw]
    rest = cents - sum(base)
    order = sorted(range(len(raw)), key=lambda i: abs(raw[i]) - abs(base[i]), reverse=True)
    for i in order[: abs(rest)]:
        base[i] += sign
    return [Decimal(b) * CENT for b in base]


def _gap(c: dict[str, Decimal | None]) -> Decimal | None:
    """Diferença entre o Total do relatório e a soma dos componentes lidos (None se não há Total)."""
    if c["ml_total"] is None or c["line_amount"] is None:
        return None
    rebuilt = c["line_amount"] - (c["sale_fee"] or ZERO) - (c["shipping_cost"] or ZERO) - (c["refund_amount"] or ZERO) + (c["bonus_amount"] or ZERO)
    return c["ml_total"] - rebuilt


def _is_personal(key: str) -> bool:
    return any(re.search(rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])", key) for term in _NEVER_READ)


def _match_columns(header: list[Any]) -> dict[str, int]:
    keys = [_key(h) for h in header]
    out: dict[str, int] = {}
    for canonical, prefixes in COLUMNS.items():
        for index, key in enumerate(keys):
            # Bloqueio por palavra inteira: "cidade" não pode barrar "Venda por publicidade". Colunas de
            # dinheiro nunca são dado pessoal ("Receita por acréscimo no preço (pago pelo comprador)").
            if canonical not in _MONEY and _is_personal(key):
                continue
            if canonical == "total" and not key.startswith("total"):
                continue
            if canonical == "units" and key != "unidades":
                continue
            if any(key.startswith(p) for p in prefixes):
                out.setdefault(canonical, index)
                break
    return out


def _currency(header: list[Any], index: int | None) -> str | None:
    if index is None:
        return None
    match = re.search(r"\(([A-Z]{3})\)", str(header[index] or ""))
    return match.group(1) if match else None


def _money(raw: Any) -> Decimal | None:
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, (int, float, Decimal)):
        return Decimal(str(raw))
    return ValueNormalizer.parse_decimal(raw, "pt-BR") or ValueNormalizer.parse_decimal(raw, "en-US")


def _text(raw: Any) -> str:
    return str(raw).strip() if raw is not None else ""


def _status(raw: str) -> str:
    """Status para as regras de DRE: cancelada e devolvida são reconhecidas; o resto fica como veio."""
    group = status_group(raw)
    if group in ("cancelada", "devolvida"):
        return group
    return raw or "nao_informado"


def status_group(raw: Any) -> str:
    """Agrupa o texto livre do status do Mercado Livre em poucos grupos para filtro e consulta."""
    k = _key(raw)
    if not k:
        return "nao_informado"
    if "cancel" in k:
        return "cancelada"
    if "devol" in k or "reembols" in k:
        return "devolvida"
    if "nao entregue" in k:
        return "nao_entregue"
    if "entregue" in k or "entregamos" in k:
        return "entregue"
    if "mediac" in k or "reclamac" in k:
        return "em_reclamacao"
    return "em_andamento"


def _listing_type(raw: str) -> str | None:
    k = _key(raw)
    if "premium" in k:
        return "premium"
    if "classico" in k or "classic" in k:
        return "classic"
    return k or None


@dataclass
class MlSalesReport:
    file_name: str
    file_hash: str
    sheet: str
    header_row: int
    currency: str
    records: list[dict[str, Any]] = field(default_factory=list)
    quarantine: list[dict[str, Any]] = field(default_factory=list)
    rows_read: int = 0
    packs: int = 0
    pack_items: int = 0
    warnings: list[str] = field(default_factory=list)
    #: Perfil da base: campo → nome da coluna no arquivo, e todas as colunas do arquivo (base_profile).
    columns_read: dict[str, str] = field(default_factory=dict)
    file_columns: list[str] = field(default_factory=list)
    #: Colunas de comprador e envio presentes no arquivo e nunca lidas (só o nome da coluna, nenhum valor).
    personal_columns: list[str] = field(default_factory=list)
    #: Colunas lidas que entram numa conta em vez de virar um campo sozinhas (tarifa, frete, pacote).
    columns_used: list[str] = field(default_factory=list)

    @property
    def period(self) -> tuple[date, date] | None:
        dates = [date.fromisoformat(r["order_date"]) for r in self.records]
        return (min(dates), max(dates)) if dates else None


def detect(content: bytes, file_name: str) -> bool:
    """O arquivo tem a cara do relatório de vendas (cabeçalho com número e data de venda)?"""
    if not file_name.lower().endswith((".xlsx", ".xlsm")):
        return False
    try:
        workbook, sheet, _, _ = _open(content)
    except Exception:  # noqa: BLE001 - arquivo de outro tipo não é o relatório; quem chama segue o fluxo comum
        return False
    workbook.close()
    return sheet is not None


def _open(content: bytes) -> tuple[Any, Any, int, list[Any]]:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    for sheet in workbook.worksheets:
        for number, row in enumerate(sheet.iter_rows(min_row=1, max_row=25, values_only=True), start=1):
            keys = {_key(v) for v in row if v is not None}
            if any(k.startswith(("n o de venda", "n de venda")) for k in keys) and "data de venda" in keys:
                return workbook, sheet, number, list(row)
    return workbook, None, 0, []


def parse(content: bytes, file_name: str) -> MlSalesReport:
    if len(content) > MAX_BYTES:
        raise MlSalesReportError(f"O arquivo passa de {MAX_BYTES // (1024 * 1024)} MB.")
    workbook, sheet, header_row, header = _open(content)
    try:
        if sheet is None:
            raise MlSalesReportError(
                "Não é o relatório de vendas do Mercado Livre: falta o cabeçalho com N.º de venda e Data de venda."
            )
        return _parse_rows(sheet, header_row, header, file_name, content)
    finally:
        workbook.close()


def _parse_rows(sheet: Any, header_row: int, header: list[Any], file_name: str, content: bytes) -> MlSalesReport:
    cols = _match_columns(header)
    missing = [c for c in REQUIRED if c not in cols]
    if missing:
        raise MlSalesReportError("Colunas obrigatórias ausentes no relatório de vendas: " + ", ".join(missing) + ".")
    currency = _currency(header, cols.get("product_revenue")) or "BRL"
    report = MlSalesReport(file_name=file_name, file_hash=hashlib.sha256(content).hexdigest(), sheet=sheet.title,
                           header_row=header_row, currency=currency)
    # Coluna que vira um campo sozinha leva o nome do arquivo; as que entram numa conta (tarifa, frete) contam como lidas.
    one_to_one = {"order_number": "order_id", "order_date": "order_date", "sku": "sku", "listing_id": "listing_id",
                  "title": "product_name", "variation": "variation", "units": "quantity", "unit_price": "unit_price",
                  "status": "order_status_original", "listing_type": "listing_type", "ad_sale": "ad_sale",
                  "delivery": "delivery", "product_revenue": "line_amount", "refunds": "refund_amount",
                  "discounts_bonus": "bonus_amount", "total": "ml_total"}
    report.columns_read, report.file_columns = base_profile.file_columns(
        header, {one_to_one[name]: index for name, index in cols.items() if name in one_to_one})
    report.columns_used = [" ".join(str(header[index]).split()) for index in cols.values()
                           if index < len(header) and header[index] is not None]
    report.personal_columns = [str(h).strip() for h in header if h is not None and _is_personal(_key(h))]
    if "listing_id" not in cols:
        report.warnings.append("O arquivo não traz o número do anúncio: o cruzamento com Ads por anúncio fica indisponível.")

    def get(row: tuple[Any, ...], name: str) -> Any:
        index = cols.get(name)
        return row[index] if index is not None and index < len(row) else None

    pack: dict[str, Any] | None = None
    children: list[dict[str, Any]] = []
    table = xlsx_tables.reader(content, sheet, header_row)  # base tratada como Tabela: a linha de totais fica fora
    typed_totals = 0

    def close_pack() -> None:
        nonlocal pack, children
        if pack is None:
            return
        total_weight = sum((c["_weight"] for c in children), ZERO)
        if not children or total_weight <= 0:
            report.quarantine.append({"source_row": pack["source_row"], "reason_code": "pack_without_items",
                                      "message": "Pacote sem produtos com preço para repartir o valor."})
        else:
            report.packs += 1
            weights = [c["_weight"] for c in children]
            split = {name: _split(pack["money"].get(name), weights) for name in _RECORD_MONEY}
            gaps = _split(pack["gap"], weights)
            for index, child in enumerate(children):
                for name in _RECORD_MONEY:
                    child[name] = split[name][index]
                child["reconciliation_gap"] = gaps[index]
                child["allocated_from_pack"] = True
                child["pack_id"] = pack["order_number"]
                report.records.append(child)
        pack, children = None, []

    for number, row in enumerate(table.rows(header_row + 1), start=header_row + 1):
        if report.rows_read >= MAX_ROWS:
            report.warnings.append(f"Leitura parada em {MAX_ROWS:,} linhas.".replace(",", "."))
            break
        order_number = _text(get(row, "order_number"))
        if not order_number:
            continue
        if xlsx_tables.is_total_label(order_number):
            typed_totals += 1  # "Total" digitado abaixo das vendas: conferência, não venda
            continue
        report.rows_read += 1
        units_raw = get(row, "units")
        try:
            order_date = ValueNormalizer.parse_date(get(row, "order_date"))
            if order_date is None:
                raise ValueError("data de venda ilegível")
            money = _components({name: _money(get(row, name)) for name in _MONEY})
            no_item = units_raw in (None, "") and not _text(get(row, "sku")) and not _text(get(row, "listing_id"))
            if no_item and money["line_amount"] is not None:
                # Linha de pacote: traz o dinheiro do pacote; os produtos vêm nas linhas seguintes.
                close_pack()
                pack = {"source_row": number, "order_number": order_number, "money": money, "gap": _gap(money)}
                continue
            quantity = Decimal(str(units_raw)) if isinstance(units_raw, (int, float)) else ValueNormalizer.parse_decimal(units_raw, "pt-BR")
            if quantity is None or quantity <= 0:
                raise ValueError("unidades ausentes ou zeradas")
            unit_price = _money(get(row, "unit_price"))
            status_raw = _text(get(row, "status"))
            record: dict[str, Any] = {
                "source_row": number,
                "order_id": order_number,
                "order_item_id": order_number,
                "order_date": order_date.isoformat(),
                "sku": _text(get(row, "sku")) or None,
                "listing_id": _text(get(row, "listing_id")) or None,
                "product_name": _text(get(row, "title")) or None,
                "variation": _text(get(row, "variation")) or None,
                "quantity": quantity,
                "unit_price": unit_price,
                "currency_code": currency,
                "order_status": _status(status_raw),
                "order_status_original": status_raw or None,
                "status_group": status_group(status_raw),
                "listing_type": _listing_type(_text(get(row, "listing_type"))),
                "ad_sale": _key(get(row, "ad_sale")) == "sim",
                "delivery": _text(get(row, "delivery")) or None,
                "tax_amount": None, "discount_amount": None, "cogs": None, "category_name": None,
                "mapped_fields": ["sale_fee", "shipping_cost", "refund_amount"],
                "source_version": SOURCE_VERSION,
            }
            if pack is not None and money["line_amount"] is None:
                record["order_id"] = pack["order_number"]
                record["_weight"] = (unit_price or ZERO) * quantity
                children.append(record)
                report.pack_items += 1
                continue
            close_pack()
            if money["line_amount"] is None:
                raise ValueError("receita por produtos ausente e a linha não pertence a um pacote")
            record.update(money)
            record["reconciliation_gap"] = _gap(money)
            record["allocated_from_pack"] = False
            report.records.append(record)
        except (ValueError, InvalidOperation) as error:
            close_pack()
            report.quarantine.append({"source_row": number, "reason_code": "unreadable_row", "message": str(error)})
    close_pack()
    for record in report.records:
        record.pop("_weight", None)
        for name in (*_RECORD_MONEY, "reconciliation_gap", "quantity", "unit_price"):
            value = record.get(name)
            if isinstance(value, Decimal):
                record[name] = str(value)
        gap = record.get("reconciliation_gap")
        if gap is not None and abs(Decimal(gap)) < CENT:
            record["reconciliation_gap"] = None
    if report.packs:
        report.warnings.append(
            f"{report.packs} pacotes com vários produtos: o valor de cada pacote foi repartido entre os "
            f"{report.pack_items} produtos pelo preço × unidades (estimado por rateio)."
        )
    report.warnings.extend(table.notes())
    if typed_totals:
        report.warnings.append(xlsx_tables.total_rows_note(typed_totals))
    report.warnings.append("Nome, documento, endereço e rastreio do comprador não foram lidos.")
    return report


def summary(report: MlSalesReport) -> dict[str, Any]:
    """Resumo para a tela de confirmação: o que foi reconhecido, período, totais e o que ficou de fora."""
    revenue = sum((Decimal(r["line_amount"]) for r in report.records if r.get("line_amount")), Decimal(0))
    units = sum((Decimal(r["quantity"]) for r in report.records), Decimal(0))
    orders = len({r["order_id"] for r in report.records})
    cancelled = sum(1 for r in report.records if r["order_status"] in ("cancelada", "devolvida"))
    reasons: dict[str, int] = {}
    for q in report.quarantine:
        reasons[q["message"]] = reasons.get(q["message"], 0) + 1
    gaps = [Decimal(r["reconciliation_gap"]) for r in report.records if r.get("reconciliation_gap")]
    bonus = sum((Decimal(r["bonus_amount"]) for r in report.records if r.get("bonus_amount")), Decimal(0))
    allocated = sum(1 for r in report.records if r.get("allocated_from_pack"))
    period = report.period
    return {
        "detected": "ml_sales",
        "label": "Vendas do Mercado Livre",
        "file_name": report.file_name,
        "file_hash": report.file_hash,
        "sheet": report.sheet,
        "header_row": report.header_row,
        "currency_code": report.currency,
        "period": {"from": period[0].isoformat(), "to": period[1].isoformat()} if period else None,
        "rows_read": report.rows_read,
        "rows_valid": len(report.records),
        "rows_quarantined": len(report.quarantine),
        "quarantine_reasons": [{"message": m, "rows": n} for m, n in sorted(reasons.items(), key=lambda x: -x[1])],
        "quarantine_rows_sample": [q["source_row"] for q in report.quarantine[:10]],
        "orders": orders,
        "units": str(units),
        "gross_revenue": str(revenue.quantize(CENT)),
        "cancelled_or_returned_lines": cancelled,
        "packs": report.packs,
        "pack_items": report.pack_items,
        "allocated_lines": allocated,
        "bonus_amount": str(bonus.quantize(CENT)),
        "reconciliation": {
            "lines_with_gap": len(gaps),
            "gap_total": str(sum(gaps, Decimal(0)).quantize(CENT)),
            "note": (
                "Linhas em que o Total do relatório difere da soma das colunas lidas; a diferença fica "
                "registrada por linha e não é atribuída a nenhum componente."
            ),
        },
        "mapping": {
            "N.º de venda": "pedido", "Data de venda": "data", "Unidades": "quantidade",
            "Receita por produtos": "faturamento bruto",
            "Tarifa de venda + parcelamento − acréscimo": "tarifa",
            "Tarifas de envio + ajustes de medida − Receita por envio": "frete líquido",
            "Cancelamentos e reembolsos": "reembolso", "Descontos e bônus": "bônus do Mercado Livre",
            "SKU": "SKU", "# de anúncio": "anúncio (MLB)", "Estado": "status",
        },
        "warnings": report.warnings,
    }
