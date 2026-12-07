"""Mapeamento e normalização determinística de colunas e tipos.

Suporta aliases PT-BR e EN, preserva o valor bruto original e
converte valores para tipos exatos (Decimal, int, date, str)
sem converter nulos em zero silenciosamente.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

CANONICAL_ALIASES: dict[str, list[str]] = {
    # Publicidade
    "date": ["data", "date", "dia", "periodo", "data_do_relatorio"],
    "report_row_type": ["report_row_type", "tipo_linha", "tipo_de_linha", "linha_tipo"],
    "impressions": ["impressoes", "impressions", "prints", "visualizacoes"],
    "clicks": ["cliques", "clicks", "toques"],
    "spend": ["custo_fonte", "custo", "gasto", "spend", "investimento", "cost", "valor_investido"],
    "attributed_revenue": [
        "vendas_totais_valor", "receita_atribuida", "attributed_revenue",
        "receita_ads", "faturamento_ads", "total_revenue"
    ],
    "attributed_orders": [
        "vendas_totais_qtd", "pedidos_atribuidos", "attributed_orders",
        "vendas_totais_quantidade", "unidades_totais_qtd"
    ],
    "direct_attributed_revenue": ["vendas_diretas_valor", "receita_direta", "direct_revenue"],
    "direct_attributed_orders": ["vendas_diretas_qtd", "pedidos_diretos", "direct_orders"],
    "indirect_attributed_revenue": ["vendas_indiretas_valor", "receita_indireta", "indirect_revenue"],
    "indirect_attributed_orders": ["vendas_indiretas_qtd", "pedidos_indiretos", "indirect_orders"],
    "campaign_id": ["campaign_id", "id_campanha", "campanha_id", "id_da_campanha"],
    "campaign_name": ["campanha", "campaign_name", "nome_campanha", "nome_da_campanha"],
    "ad_group_id": ["ad_group_id", "id_grupo", "grupo_id", "id_do_grupo"],
    "ad_group_name": ["grupo_de_anuncios", "ad_group_name", "nome_grupo"],
    "ad_id": ["ad_id", "id_anuncio", "anuncio_id", "external_item_id", "item_id", "id_publicacao"],
    "listing_title": ["titulo_anuncio", "ad_title", "titulo", "publicacao"],
    
    # Produtos e Pedidos
    "sku": ["sku", "seller_sku", "codigo_sku", "sku_vendedor", "referencia"],
    "product_name": ["produto", "nome_produto", "product_name", "descricao_produto"],
    "listing_id": ["listing_id", "mlb", "listing", "codigo_listing", "id_mlb"],
    "category_name": ["categoria", "category", "categoria_produto", "categoria_do_produto", "category_name"],
    "listing_type": ["tipo_anuncio", "tipo_de_anuncio", "listing_type", "tipo_publicacao", "plano_anuncio"],
    "order_id": ["order_id", "pedido", "id_pedido", "numero_pedido", "codigo_pedido"],
    "order_date": ["data_pedido", "data_da_venda", "order_date", "data_hora_pedido"],
    "order_item_id": ["order_item_id", "id_item_pedido", "item_pedido_id", "id_item"],
    "order_status": ["status", "situacao", "status_pedido", "order_status"],
    "currency_code": ["currency_code", "currency", "moeda", "codigo_moeda"],
    "quantity": ["quantidade", "qtd", "quantity", "unidades"],
    "unit_price": ["preco_unitario", "unit_price", "valor_unitario", "preco"],
    "total_amount": ["total", "valor_total", "total_amount", "gross_total", "line_amount"],
    "cogs": ["cogs", "custo_produto", "custo_aquisicao", "custo_unitario", "unit_cogs"],
    "valid_from": ["valid_from", "vigente_desde", "data_inicio_vigencia", "inicio_vigencia"],
    # Componentes financeiros do relatório de vendas (todos opcionais).
    "sale_fee": [
        "sale_fee", "tarifa", "tarifa_venda", "tarifa_de_venda", "taxa_venda",
        "taxa_de_venda", "comissao", "comissao_venda", "marketplace_fee",
        "custo_venda_marketplace",
    ],
    "shipping_cost": [
        "shipping_cost", "custo_frete", "frete_vendedor", "frete_do_vendedor",
        "custo_envio", "custo_de_envio", "frete", "envio",
    ],
    "tax_amount": [
        "tax_amount", "imposto", "impostos", "valor_imposto", "valor_dos_impostos",
        "taxa_imposto", "icms", "iss",
    ],
    "discount_amount": [
        "discount_amount", "desconto", "descontos", "valor_desconto",
        "valor_dos_descontos", "discount",
    ],
    "refund_amount": [
        "refund_amount", "reembolso", "reembolsos", "valor_reembolso",
        "devolucao", "devolucoes", "valor_devolucao", "refund",
    ],
}


def _clean_header_name(name: str) -> str:
    cleaned = re.sub(r"[\s\-_]+", "_", name.strip().lower())
    cleaned = re.sub(r"[^\w]", "", cleaned)
    return cleaned


class ColumnMapper:
    """Mapeia nomes de colunas de arquivos para campos canônicos."""

    def __init__(self, custom_mapping: dict[str, str] | None = None) -> None:
        self.custom_mapping = custom_mapping or {}

    def suggest_mapping(self, source_columns: list[str]) -> dict[str, str]:
        """Sugere mapeamento automático baseado em aliases conhecidos."""
        mapping: dict[str, str] = {}
        for src_col in source_columns:
            cleaned_src = _clean_header_name(src_col)
            # 1. Custom overrides
            if src_col in self.custom_mapping:
                mapping[src_col] = self.custom_mapping[src_col]
                continue
            # 2. Match standard aliases
            matched = False
            for canonical, aliases in CANONICAL_ALIASES.items():
                if cleaned_src in aliases or cleaned_src == canonical:
                    mapping[src_col] = canonical
                    matched = True
                    break
            if not matched:
                mapping[src_col] = src_col  # preserva original
        return mapping


_PT_BR_GROUPED = re.compile(r"[+-]?\d{1,3}(\.\d{3})+(,\d+)?")
_EN_US_GROUPED = re.compile(r"[+-]?\d{1,3}(,\d{3})+(\.\d+)?")
_MESES_PT = {
    "janeiro": 1, "fevereiro": 2, "março": 3, "marco": 3, "abril": 4, "maio": 5, "junho": 6,
    "julho": 7, "agosto": 8, "setembro": 9, "outubro": 10, "novembro": 11, "dezembro": 12,
}
_DATA_POR_EXTENSO = re.compile(r"(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(\d{4})", re.IGNORECASE)


class ValueNormalizer:
    """Normaliza valores textuais para tipos Decimal, int, date estritos."""

    @staticmethod
    def parse_decimal(raw: Any, number_format: str = "auto") -> Decimal | None:
        if raw is None or raw == "":
            return None
        if isinstance(raw, (int, Decimal)):
            return Decimal(raw)
        if isinstance(raw, float):
            return Decimal(str(raw))
        text = str(raw).strip()
        if not text or text.lower() in ("null", "none", "-", "n/a", "nan"):
            return None
        # Remove símbolos de moeda
        text = re.sub(r"[R$\s€£]", "", text)
        # Remove símbolo de %
        text = text.replace("%", "").strip()

        if number_format == "pt-BR":
            # Ponto só é milhar quando separa grupos de três dígitos ("1.234,56"). "50.28" não é um
            # número brasileiro válido: recusar evita ler R$ 50,28 como R$ 5.028 sem aviso.
            if "." in text and not _PT_BR_GROUPED.fullmatch(text):
                return None
            text = text.replace(".", "").replace(",", ".")
        elif number_format == "en-US":
            if "," in text and not _EN_US_GROUPED.fullmatch(text):
                return None
            text = text.replace(",", "")
        elif "," in text and "." in text:
            # Auto mode is retained for existing callers; imports should select a locale explicitly.
            if text.rfind(",") > text.rfind("."):
                text = text.replace(".", "").replace(",", ".")
            else:
                text = text.replace(",", "")
        elif "," in text:
            text = text.replace(",", ".")
        elif "." in text:
            if text.count(".") > 1:
                text = text.replace(".", "")

        try:
            return Decimal(text)
        except InvalidOperation:
            return None

    @staticmethod
    def parse_integer(raw: Any, number_format: str = "auto") -> int | None:
        if raw is None or raw == "":
            return None
        if isinstance(raw, int):
            return raw
        dec = ValueNormalizer.parse_decimal(raw, number_format)
        return int(dec) if dec is not None else None

    @staticmethod
    def parse_date(raw: Any) -> date | None:
        if raw is None or raw == "":
            return None
        if isinstance(raw, date) and not isinstance(raw, datetime):
            return raw
        if isinstance(raw, datetime):
            return raw.date()
        text = str(raw).strip()
        if not text:
            return None

        for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y", "%Y/%m/%d"):
            try:
                return datetime.strptime(text, fmt).date()
            except ValueError:
                continue
        # Data com hora ("03/12/2026 13:47", "2026-12-03T13:47:00") e data por extenso, como sai do
        # relatório de vendas do Mercado Livre ("3 de dezembro de 2026 13:47 hs.").
        head = re.split(r"[ T]", text, maxsplit=1)[0]
        if head != text:
            for fmt in ("%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%y"):
                try:
                    return datetime.strptime(head, fmt).date()
                except ValueError:
                    continue
        match = _DATA_POR_EXTENSO.search(text)
        if match:
            month = _MESES_PT.get(match.group(2).lower())
            if month:
                try:
                    return date(int(match.group(3)), month, int(match.group(1)))
                except ValueError:
                    return None
        return None
