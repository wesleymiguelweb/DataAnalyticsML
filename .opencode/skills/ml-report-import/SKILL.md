---
name: ml-report-import
description: Importa e corrige relatórios do Mercado Livre (planilhas do Seller Center/Mercado Ads) no modo sem vínculo: contrato antes do parser, multiperíodo, quarentena, preview/commit e reconciliação. Use para novo relatório, cabeçalho/alias novo, bug de importação, período sobreposto ou linha associada errada.
---

# ML Report Import

Fluxo de importação offline de exportações do Mercado Livre. Regras completas: `AGENTS.md` §5–§6 e §17.

## Antes do parser

1. Leia `samples/README.md` e o contrato em `docs/contracts/<dataset>.md`. Se o dataset é novo, **registre o contrato antes de codar**: grão, chave natural, aliases PT-BR/EN, moeda, política de nulos, linhas de total/controle e reconciliação esperada.
2. Nunca invente nome de coluna. Confira o cabeçalho real na amostra (privada, fora do Git) ou monte XLSX sintético com o mesmo layout. Arquivos do vendedor não são versionados nem enviados a serviços externos.
3. Declare o grão e a chave antes de agregar. Sem chave estável, não deduplique por título nem aproxime: use append e avise, ou exija chave composta configurada.

## Ao implementar

- Parsers em `backend/app/imports/` (um por relatório), normalizando para o mesmo domínio dos demais. Dinheiro em `Decimal`; percentuais em pontos percentuais; guarde `period_start`/`period_end` por linha, `source_row`, `import_batch_id`, `data_source_id` e hash do arquivo no manifesto.
- **Vários períodos por arquivo** (Ads por anúncio e Vendas por publicidade): cada bloco com seu período; blocos que se sobrepõem no mesmo arquivo recusam o arquivo inteiro. Na publicação, períodos não sobrepostos são acrescentados (`append_periodos_nao_sobrepostos`); idêntico bloqueia arquivo novo; mesmo mês em andamento mais longo substitui o mais curto. Nunca conte o mesmo gasto/receita duas vezes.
- Linha de total/controle é conferência, nunca fato. Divergência de reconciliação vira quarentena com motivo por linha/campo — não publique linha não validada direto no modelo final.
- Tolerâncias só onde documentadas (ex.: split direta+indireta do Ads por anúncio: gap ≤ R$ 1,00 preserva o total e deixa o rateio `null`, com nota).
- Arquivo original é somente-leitura: nunca modifique, renomeie ou devolva alterações. Sem macros/fórmulas externas; fórmula sem valor em cache é sinalizada.

## Testes e docs

- Testes sintéticos espelhando o layout real: `tests/test_ml_<relatorio>.py` (parser) + caso de API em `tests/test_ml_*_api.py` quando houver rota. Cubra: BOM/delimitador/decimal brasileiro (CSV), múltiplas abas/Tabela nomeada, cabeçalho deslocado, campos ausentes, duplicidade/idempotência, sobreposição e ausência total de chamadas à API ML no modo sem vínculo.
- Rode a jornada sobre arquivos reais só em cópia scratch (banco temporário em `%TEMP%`/`C:\Users\wesle\AppData\Local\Temp\opencode`), via prévia + commit, e **apague a cópia** ao terminar.
- Atualize `docs/GUIA_PLANILHAS.md` (o que exportar, período, regra de aceite) e o índice `docs/contracts/README.md`. Fonte nova entra no glossário (`metrics/glossary.yml`) antes da tela — ver skill `dash-docs-decisions`.
