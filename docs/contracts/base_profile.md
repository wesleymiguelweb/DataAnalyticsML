# Contrato do perfil da base (`perfil_base/v3`)

Cada arquivo anexado em **Dados › Importar** passa por um perfil antes de ser publicado: o equivalente ao `info()` e ao
`describe()` do pandas. Código: `backend/app/imports/base_profile.py`. Tela: `src/features/import/BaseProfile.tsx`
("Raio-X da base", na prévia).

## Sobre o que roda

O perfil roda sobre as **linhas já tratadas pelo leitor** do relatório, não sobre o texto cru do arquivo. No arquivo do
Mercado Livre, "R$ 1.646", "9,9%" e "24-ago-2026" são texto, e um `describe()` ali só contaria valores. Depois do
leitor, o conteúdo já está normalizado:
- dinheiro e contagem são `Decimal`;
- data é data;
- percentual está em pontos;
- totais, quarentena e linhas repetidas já foram tratados.

O perfil descreve exatamente o que vai ser publicado.

Pandas não é usado: o projeto usa Polars e DuckDB. As estatísticas são calculadas em `Decimal`, sem float. Os quartis
usam o mesmo método do pandas e do numpy (interpolação linear).

Analisadores genéricos de Excel e extratores externos (xberg) não são dependência do projeto: eles operam sobre texto
cru com `float` e, no caso do xberg, trariam um segundo motor (ONNX/OCR) incompatível com a regra de não introduzir
segunda stack. PDF tabular futuro usa `pdfplumber` com prévia e validação humana, sem OCR automático — nunca como
fonte silenciosa de número financeiro.

Métodos de skills externas entram só como método adaptado, nunca como dependência: a auditoria de ausência
(padrões de campos faltando juntos, sem imputação) vem da skill `exploratory-data-analysis`; o bloco “Vendas por
status” do painel (`backend/app/analytics/dashboard.py`, do Relatório de Vendas importado) usa a semântica de
status da skill `mercado-livre` (receita só de pagos/enviados/entregues; aqui, pela regra já existente do DRE,
canceladas/devolvidas fora da receita reconhecida) **sem nenhuma conexão com a conta** — nenhum endpoint da API
do Mercado Livre é chamado e nenhum roteiro da skill é executado.

## Onde aparece

- **Prévia** (`POST /api/v1/ml-reports/preview`): campo `profile`, em todos os oito relatórios lidos.
- **Manifesto do lote** (`import_batches.manifest.profile`): o mesmo perfil, gravado na publicação para auditoria.

## Formato

| Campo | O que é |
|---|---|
| `rows.read`, `rows.valid`, `rows.quarantined`, `rows.merged` | Linhas lidas, prontas, em quarentena e juntadas a outra de mesma chave |
| `columns_in_file`, `columns_read` | Colunas no arquivo e colunas que o leitor usa |
| `columns_ignored[]` | `{name, reason}`: colunas do arquivo que o app não usa e, quando conhecido, o motivo |
| `parts[]` | Uma parte por grão; o relatório de evolução do negócio tem mês, faixa de preço e tipo de comprador |
| `parts[].columns[]` | Uma entrada por campo (detalhe abaixo) |
| `parts[].correlations[]` | `{a, a_label, b, b_label, n, r}`: Pearson em Decimal entre campos numéricos/percentuais (máx. 12 campos, mín. 8 pares completos), as 10 maiores em módulo; constante não correlaciona, ausente fica fora do par e taxas recalculadas (CPC/CTR/CVR/ACOS/ROAS) ficam fora por serem razão das próprias variáveis |
| `parts[].complete_rows` | Linhas sem nenhum campo ausente na parte |
| `parts[].missing_patterns[]` | `{fields, labels, rows, pct}`: os 5 conjuntos de campos que faltam juntos na mesma linha (auditoria de ausência sem imputação, método da skill `exploratory-data-analysis` adaptado ao Decimal e às linhas tratadas; nenhum valor é preenchido) |
| `parts[].checks[]` | `{level: erro|aviso|info, code, message}` |
| `issues` | Contagem de checagens por nível |

**Campos de cada coluna:**
- **Comuns:**
  - `label`: nome da coluna no arquivo ou, se o campo é calculado, um nome curto;
  - `from_file`;
  - `kind`: `numero`, `percentual`, `data`, `texto`, `id`, `sim_nao`, `vazia` ou `misto`;
  - `n`, `missing`, `missing_pct` e `distinct`.
- **Números:** `numbers {min, p25, median, p75, max, mean, zeros, negatives, outliers}`. `outliers` usa a regra do IQR
  (1,5 × IQR) e só existe com 8 ou mais valores.
- **Datas:** `dates {first, last, distinct_days, step, missing_steps}`. `step` é `dia` ou `semana` quando a série anda
  nesse passo, e só então `missing_steps` conta os passos que faltam. Semana a cada 7 dias não vira "6 dias sem linha".
- **Texto com até 12 valores distintos:** `top` (os 5 mais comuns).
- **Identificador:** só preenchimento, distintos e `repeated`. Nunca estatística de número.
- **Sim/não:** `yes` e `no`.

## Regras

- **Ausente não vira zero.** Fica fora das estatísticas e é contado em `missing`.
- **Texto que parece número continua texto.** Uma campanha chamada "11.11" não transforma a coluna Nome em número.
- **Dado pessoal não aparece:**
  - Os leitores não leem colunas de comprador.
  - A planilha de vendas lista essas colunas em `columns_ignored` só pelo nome, com o motivo "dado do comprador: nunca é
    lido".
  - Por defesa, campo com nome de dado pessoal nunca mostra valores.
- **Taxas prontas do arquivo:**
  - CPC, CTR, CVR, ACOS, ROAS e conversão não entram nas análises, porque o app recalcula essas taxas a partir das
    somas.
  - Quando o leitor não as lê, aparecem como não usadas, com esse motivo.
  - Quando as lê, a falta de valor nelas não gera aviso.

## Checagens

| Código | Nível | Quando |
|---|---|---|
| `chave_repetida` | erro | Duas linhas do lote com a mesma chave (`natural_key` ou venda + item). O leitor deveria ter juntado ou recusado. |
| `coluna_vazia` | aviso | Coluna lida do arquivo sem nenhum valor |
| `tipos_misturados` | aviso | Coluna com número e data misturados (texto com números não conta) |
| `negativo` | aviso | Negativo em impressões, cliques, visitas, unidades, compradores, vendas, gasto ou quantidade |
| `acima_de_100` | aviso | Participação de impressões acima de 100% |
| `nao_vem_no_arquivo` | info | Campos que a base deveria ter e este arquivo não traz (imposto, desconto, custo do produto, categoria, avaliações…). Ficam indisponíveis, não zero. |
| `ausentes` | info | Coluna do arquivo com 20% ou mais das linhas sem valor. Colunas com as mesmas linhas vazias viram uma nota só. |

Nenhuma checagem bloqueia a publicação. O que bloqueia continua sendo:
- a sobreposição de Ads, para não contar gasto em dobro;
- a falta de uma data que só o vendedor sabe.

## Bases reais (dez/2026, só estrutura)

| Base | Linhas lidas → prontas | Colunas no arquivo / lidas | O que o perfil mostrou |
|---|---|---|---|
| Campanhas por espaço | 671 → 661 (10 juntadas) | 17 / 13 | CPC, CTR, CVR e ACOS não usados: o app recalcula |
| Resumo de campanhas | 110 → 110 | 25 / 25 | Participação de impressões vazia em 23 de 110 linhas: 12 sem impressões, 11 sem participação informada |
| Vendas | 40 → 38 | 57 / 26 | 31 não usadas. 13 são do comprador ou do rastreio do envio (só o nome aparece). As outras 18 incluem "Dinheiro liberado", "Data de entrega", "Reclamação aberta/encerrada", "Resultado" e "Em mediação". Imposto, desconto, custo do produto e categoria não vêm no arquivo |
| Publicações (formato out/2026) | 6.222 → 6.211 (11 juntadas) | 18 / 18 | Variação vazia em 35% das linhas (anúncio sem variação) |
| Publicações (formato dez/2026) | 199 → 193 (6 juntadas) | 13 / 13 | Avaliações não vêm neste formato |
| Ads por anúncio | 4.611 → 4.611 | 20 / 20 | CPC vazio em 71% das linhas (sem clique), sem aviso: o app recalcula |
| Preços | 315 → 315 | 22 / 21 | RESALE não usada; preço promocional em 2 de 315 |
| Desempenho dos produtos | 12 → 11 (1 em quarentena) | 14 / 12 | As duas conversões do arquivo não são usadas (recalculadas) |
