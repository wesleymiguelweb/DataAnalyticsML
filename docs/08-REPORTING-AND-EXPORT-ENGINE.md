# 08 — Motor de exportação: Excel multi-abas e HTML autocontido

**Status:** especificação-alvo; hoje há CSV, pacote ZIP para prévias e impressão/PDF pelo navegador. Exportação XLSX/HTML autocontida com manifesto e assinatura ainda não está implementada; os comandos de teste citados neste documento são alvo e podem não existir no repositório.  
**Pré-requisitos:** `00`–`07`.  
**Objetivo:** relatório compartilhável com filtros, segmentação, dados precisos e manifesto de auditoria — sem depender do servidor aberto.

---

## 1. Contrato de exportação

Toda exportação nasce de uma **execução analytical já persistida** (`analysis_runs`) ou de uma consulta semântica autorizada. O gerador não recalcula métrica de negócio: ele serializa o que a API já produziu.

```python
@dataclass(frozen=True)
class ExportRequest:
    workspace_id: str
    profile_id: str
    format: Literal["xlsx", "html"]
    analysis_run_id: str | None
    query: dict[str, Any]           # filtros validados por allowlist
    sections: list[str]             # quais abas/blocos incluir
    currency_code: str
    timezone: str
    principal: str
    mask_sensitive_costs: bool = False   # combina com a permissão do principal no servidor
```

Registros `manual_entry` são identificados no manifesto por `data_source_id`/`source_type`, com `origin='manual_entry'`; nunca são apresentados como sincronizados pela API.

Manifesto obrigatório incluído no arquivo:

```json
{
  "generated_at": "...",
  "filters": {},
  "period": {},
  "currency": "BRL",
  "timezone": "America/Sao_Paulo",
  "sources": [{"data_source_id": "...", "batch_ids": ["..."]}],
  "metric_catalog_version": "1.4.0",
  "data_as_of": "...",
  "calculated_at": "...",
  "coverage": {},
  "reliability": {},
  "grain": "sku_daily",
  "formulas": {"acos_percent": "SUM(spend)/SUM(attributed_revenue)*100"},
  "lineage": "workspace → profile → data_source → batch → silver → gold"
}
```

---

## 2. Exportação Excel (`.xlsx`) com XlsxWriter

### 2.1 Abas obrigatórias

| Aba | Conteúdo |
|---|---|
| `Resumo_Executivo_DRE` | DRE em cascata com fórmulas nativas do Excel, cenários simuláveis |
| `Performance_SKUs_Ads` | Tabela completa com AutoFilter, freeze panes e formatação condicional |
| `Plano_de_Acao_Ads` | Recomendações priorizadas (pausar, aumentar verba por LISB, ajustar lance por LISAR) |
| `Auditoria_e_Quarentena` | Filtros ativos, índice de confiabilidade, linhas em quarentena e manifesto |
| `Series_Temporais` | Séries diárias/semanais já agregadas (quando solicitado) |
| `Promocoes` | Tipo de promoção, desconto vendedor, subsídio ML, margem sem/com Ads |

### 2.2 Formatação

```python
worksheet.set_column("A:A", 18)
worksheet.freeze_panes(1, 2)
worksheet.autofilter(0, 0, last_row, last_col)

money_fmt = workbook.add_format({"num_format": 'R$ #,##0.00;[Red]-R$ #,##0.00'})
pct_fmt   = workbook.add_format({"num_format": '0.00"%;[Red]-0.00"%"'})  # pontos percentuais
decimal_fmt = workbook.add_format({"num_format": "#,##0.00"})
```

Percentual chega em pontos percentuais (`7.2`). O formato usa sufixo literal `%`; **não** usar formato percentual do Excel (que multiplicaria por 100).

### 2.3 Fórmulas nativas

```python
worksheet.write_formula("B10", "=SUM(B5:B9)", money_fmt, cached_value)
worksheet.write_formula("C10", "=IFERROR(SUM(C5:C9)/SUM(B5:B9)*100,\"\")", pct_fmt, cached_value)
```

- Toda fórmula recebe `cached_value` calculado no backend para que leitores sem motor de fórmula vejam o número correto.
- Nenhuma fórmula externa, link, macro, VBA ou dado obtido por `WEBSERVICE`.
- Totais e subtotais são controles de reconciliação; nunca são exportados como linhas diárias.

### 2.4 Formatação condicional

```python
worksheet.conditional_format("H2:H1000", {
    "type": "cell", "criteria": "<", "value": guardrail_min,
    "format": workbook.add_format({"bg_color": "#fee2e2", "font_color": "#991b1b"}),
})
```

Aplicar a: margem abaixo do guardrail, ACOS acima do break-even, gasto acima da capacidade, cobertura abaixo do lead time.

### 2.5 Segurança da exportação

- Neutralizar formula injection: prefixar com `'` qualquer célula de texto que comece com `=`, `+`, `-`, `@`, TAB ou CR.
- Nunca incluir dados pessoais de compradores (e-mail, telefone, endereço).
- Never escrever tokens, segredos ou caminhos absolutos do sistema.
- Arquivo temporário com permissão restrita, removido após download.

### 2.6 Gráficos nativos no Excel

Gráficos de coluna (DRE), linha (séries) e dispersão (matriz) usam `workbook.add_chart`, sempre a partir de intervalos já agregados da própria planilha. Nenhum gráfico depende de fonte externa.

---

## 3. Exportação HTML autocontida

### 3.1 Estrutura

Gerada com Jinja2 em um único `.html`:

```text
<head>  CSS inline + ECharts standalone embutido (sem CDN)  </head>
<body>
  <header> período, moeda, origem, cobertura, data_as_of, versão </header>
  <nav> filtros: categoria, curva ABC, logística, status de margem, canal </nav>
  <section> KPIs </section>
  <section> gráficos (mesmos 12 do documento 07) </section>
  <section> tabela pesquisável e ordenável </section>
  <footer> manifesto + limitações </footer>
  <script> dados serializados como JSON + filtros em JS puro </script>
</body>
```

- **Sem internet:** ECharts é embutido como script inline; nenhuma fonte remota.
- Filtros em JavaScript puro recomputam apenas o que foi serialization anteriormente agregado; o HTML não contém o dataset bruto completo.
- Tabela com busca e ordenação locais sobre as linhas exportadas, com paginação.
- `escapeHtml` em todo texto; nenhum `innerHTML` com dado não sanitizado.

### 3.2 Segmentação

Filtros disponíveis no HTML: `Categoria`, `Curva ABC`, `Logística`, `Status de Margem`, `Canal (orgânico/pago)`, `Tipo de Promoção`. Cada filtro itera sobre o mesmo array de dados e atualiza KPIs, gráficos e tabela — sem recalcular fórmula financeira.

### 3.3 Limitações exibidas

O rodapé declara: período não conciliado com fonte externa, dados em quarentena, uso de estimativa quando houver rateio, e que o arquivo é um retrato de `data_as_of`, não dado em tempo real.

---

## 4. Rotas e ciclo de vida

```text
POST /api/v1/exports/xlsx   → 202 { export_id, status: "queued" }
POST /api/v1/exports/html   → 202 { export_id, status: "queued" }
GET  /api/v1/exports/{id}   → { status: "ready", url_temporaria, expires_at }
```

- Geração em background com evento `export.completed` via SSE.
- Assinatura do arquivo (SHA-256) gravada no manifesto e no `audit_log`.
- Download temporário; expiração configurável. Sem persistência indefinida de dados do vendedor.

---

## 5. Validação e paridade

### 5.1 Testes obrigatórios

1. Mesma fixture → mesmo valor em API, SQL Gold, Python, XLSX e HTML.
2. Fórmulas do Excel possuem `cached_value` igual ao valor da API.
3. Formato percentual não multiplica por 100 (`7.2` aparece como `7,20%`).
4. Dinheiro negativo aparece como `-R$ 57,88`, nunca `R$ -57,88`.
5. Célula `=1+1` em campo de texto é exportada como `'=1+1`.
6. HTML abre sem rede (teste com permissão de rede bloqueada no browser).
7. Manifesto contém filtros, versões, cobertura, `data_as_of`, `calculated_at` e lineage.
8. Quarentena aparece com contagem e motivos na aba `Auditoria_e_Quarentena`.
9. SKU cadastrado manualmente gera os mesmos valores `unit` e `total` no simulador, na API e no Excel, com `origin='manual_entry'`.
10. `mask_sensitive_costs=true` remove CMV, margem R$ e lucro consolidado do XLSX e do HTML, não apenas da tela.

### 5.2 Comandos

```powershell
npm run build
python -m scripts.validate_reference_fixture
```

Critério final: o relatório é **reproduzível** — mesmo `analysis_run_id`, filtros e versões geram bytes idênticos (ou diff justificado por `generated_at`).
