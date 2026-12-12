# ADR 0018 — Bases tratadas como Tabela do Excel, datas pedidas em vez de adivinhadas, glossário único de nomes

- Status: aceito
- Data: 2026-12-10

## Contexto

O vendedor vai alimentar o sistema com as cinco bases do Mercado Livre **tratadas e formatadas como Tabela do Excel**
(Inserir › Tabela). São elas: vendas, Ads por anúncio, desempenho dos produtos, desempenho das publicações e planilha
de preços.

Para medir o efeito, aplicamos aos arquivos reais os tratamentos que um vendedor costuma fazer:
- apagar o título;
- formatar como Tabela, com ou sem a linha de totais;
- ligar o filtro;
- deixar o Excel renomear cabeçalhos repetidos;
- digitar uma linha "Total" fora da Tabela;
- trocar o percentual escrito por número com formato `%`.

Só agregados foram comparados: nenhum dado de comprador foi copiado para teste, fixture ou documento.

Antes desta decisão, a leitura das bases tratadas falhava assim:

| Base | Tratamento | Resultado antes |
|---|---|---|
| Desempenho das publicações | linha de totais da Tabela | **vendas brutas dobradas em silêncio** (25.666,94 → 51.474,88) |
| Ads por anúncio | linha de totais | o arquivo inteiro era recusado |
| Desempenho dos produtos, publicações, preços | título apagado | arquivo recusado ("não reconhecido") |
| Vendas, desempenho dos produtos | linha de totais | o total ia para a quarentena como linha inválida |
| Preços | percentual como número | lido em fração (0,0416 em vez de 4,16) |

Os nomes na tela também não ajudavam a ler:
- **A mesma medida tinha nomes diferentes:** "Vendas (contagem do ML)", "Vendas" e "Quantidade de vendas".
- **O mesmo nome cobria fórmulas diferentes:**
  - "Ticket médio" era vendas brutas ÷ vendas do ML na Evolução da conta, e faturamento da planilha ÷ pedidos na
    História do mês e no motor de consultas.
  - "Faturamento bruto" era a planilha de vendas numa tela e a soma do relatório de publicações em outra.
- **Uma contagem aparecia ao lado de dinheiro com nome quase igual:** "Vendas" (210) junto de "Vendas brutas"
  (R$ 3,1 mi).

## Decisão

### 1. Tabela do Excel é lida pela definição da própria Tabela

- **De onde vem a Tabela:** `backend/app/imports/xlsx_tables.py` lê `xl/tables/*.xml`, encontrado pelas relações da
  aba (`/table`).
  - O XML da aba não é aberto: o da base de publicações passa de 2 MB.
  - O `openpyxl` em modo `read_only` não carrega Tabelas, por isso a leitura é própria.
- **Totais:** a linha de totais (`totalsRowCount`) fica fora dos dados, com aviso. Total é conferência, não dado.
- **Filtro:** filtro ligado não esconde dado. O arquivo guarda todas as linhas, todas são lidas, e o aviso diz isso.
- **Percentual:** célula numérica com formato `%` de verdade é lida em pontos percentuais (0,0416 → 4,16).
  - `%` entre aspas ou escapado no formato é texto, não percentual.
  - O número sai sem zeros à direita e sem notação científica.
- **Total digitado fora da Tabela:** "Total", "Totais", "Subtotal", "Soma" e "Grand total" só são reconhecidos na
  coluna de identificador:
  - publicações: ID do anúncio;
  - vendas: número da venda;
  - desempenho dos produtos: primeira coluna.

  No Ads, a linha só é total quando o ID do anúncio está vazio. Uma campanha chamada "Total Ofertas" continua sendo
  dado.
- **Título e cabeçalho:** o cabeçalho é encontrado sem depender do título apagado:
  - publicações e desempenho dos produtos: pelas colunas;
  - preços: pelos códigos da primeira linha ou pelos rótulos em português, inclusive com o sufixo numérico que o
    Excel põe em cabeçalhos repetidos ("Preço de atacado2").

### 2. Data que falta é pedida, não adivinhada

**Período** (desempenho das publicações e desempenho dos produtos). A precedência é:
1. escrito no arquivo;
2. informado pelo vendedor;
3. nome do arquivo gerado pelo ML, com aviso para conferir;
4. só no desempenho dos produtos por dia: as datas das linhas, com aviso.

Sem nenhum deles, a prévia responde `needs: ["period"]` e a tela pede as duas datas. O arquivo não é recusado.

**Dia da captura** (planilha de preços). A precedência é:
1. informado;
2. nome `Anuncios-AAAA_MM_DD-HH_MM`.

Sem nenhum dos dois, a prévia responde `needs: ["captured_on"]`.

**A data de gravação do xlsx (`docProps.modified`) deixa de ser usada como captura.** No arquivo real ela era 04/12
20:25, para uma captura de 03/12 16:29: abrir e salvar muda a data. Ela aparece só como pista na mensagem ("a captura
é desse dia ou de antes").

**Regras sobre o valor informado:**
- O informado vence o nome do arquivo, para que um arquivo renomeado possa ser corrigido.
- O informado **não** vence o período escrito no arquivo. Ele é ignorado, com aviso.
- Ele é validado: formato ISO, início ≤ fim, até 400 dias, sem data futura. Entrada inválida é `422`.
- Ele entra na identidade do lote (`hash do arquivo | informado=…`). Corrigir a data cria um lote novo em vez de cair
  na idempotência do lote anterior.
- O manifesto guarda `period_source` / `captured_source` (`file`, `informed`, `file_name`, `data`), e a tela mostra a
  origem ao lado do período.

**Caixa de entrada:** a importação automática não pode perguntar. O arquivo vai para "falhou", com a instrução de
publicá-lo pela tela Importar relatórios.

### 3. Um glossário é a fonte única dos nomes

- **Onde ficam os nomes:**
  - `metrics/glossary.yml` define o nome curto e a explicação de cada fonte (com onde exportar no ML), dimensão e
    medida.
  - Quando existe métrica no catálogo semântico, aponta para o `metric_id`. Fórmula e política de nulos continuam no
    catálogo de métricas.
- **Regras validadas em teste:**
  - nome com até 32 caracteres, sem parênteses (a explicação vai na descrição) e único na seção;
  - descrição obrigatória;
  - `metric_id` existente;
  - fonte com `kind` e `onde_exportar`.
- **Quem usa:**
  - o backend usa `backend/app/semantic/glossary.py` para rotular a rotina, a prévia da importação, a lista de relatórios
    aceitos, a Evolução da conta e a História do mês;
  - o frontend usa a cópia gerada `frontend/contracts/glossary.ts` (`python -m scripts.build_glossary`; o `--check`
    falha se a cópia estiver desatualizada).
- **Explicação na tela:** o componente `Term` do design system mostra o nome e põe a explicação no `title` (dica ao
  passar o mouse). Sem explicação, não sublinha.

**Nomes escolhidos para separar o que parecia igual:**

| Chave | Nome | Por quê |
|---|---|---|
| `vendas_brutas` | Vendas brutas | O número da conta no ML, o mais usado: fica com o nome sem qualificador |
| `faturamento_bruto` | Vendas brutas da planilha | Mesmo conceito, outra fonte; o nome diz que os dois devem bater |
| `vendas_brutas_anuncios` | Vendas brutas dos anúncios | Soma do relatório de publicações: arredondada e sem anúncios fora do relatório |
| `vendas_ml` | Quantidade de vendas | Contagem, com o nome da coluna do ML; não se confunde com dinheiro |
| `ticket_venda` | Ticket por venda | Vendas brutas ÷ quantidade de vendas (conta) |
| `ticket_pedido` | Ticket por pedido | Vendas brutas da planilha ÷ pedidos |
| `gasto_ads` | Gasto em Ads | No ML a coluna é "Investimento"; "gasto" diz que é custo efetivo, não verba nem ativo (§7.6) |
| `tacos_bruto` / `tacos` | TACOS bruto / TACOS | Sobre vendas brutas da conta / sobre receita líquida do perfil |

**Dívida de nomes:**
- Cada termo pode listar `evitar` (nomes antigos).
- `glossary.legacy_uses()` conta quantas vezes um nome evitado ainda abre um texto de tela (depois de aspas, crase ou
  `>`) em `src/` e `backend/app/`.
- A linha de base fica em `metrics/glossary_debt.json`. O teste `tests/test_glossary.py` falha se qualquer contagem
  subir ou se um arquivo novo usar nome evitado.
- Ao reduzir a dívida, regrave a linha de base com `--debt`. Nunca a suba para o teste passar.

## Consequências

- **Paridade nos arquivos reais:** as cinco bases dão os mesmos números em quatro versões. São elas: o arquivo cru; a
  Tabela com linha de totais; a Tabela sem o título; e a Tabela sem o título com o texto convertido em número
  (percentual como fração com formato `%`). Na planilha de preços, essa última versão usa os rótulos em português como
  cabeçalho. Os números:

  | Base | Números |
  |---|---|
  | Preços | 315 linhas, 234 anúncios, 309 acima de outros canais, mediana 25,00 |
  | Vendas | 38 itens; 6.941,69 em linhas, 5.166,93 em total |
  | Desempenho dos produtos | 11 dias, vendas brutas 3.187.181,58, 892.856 visitas |
  | Ads | 4.611 linhas, gasto 7.210,43, receita 113.898,63 |
  | Publicações | 193 linhas, vendas brutas 25.666,94, 4.420 visitas |

  A prova versionada é `tests/test_treated_tables.py`, com arquivos sintéticos por base e tratamento, inclusive filtro
  ligado, cabeçalho renomeado pelo Excel e total digitado fora da Tabela. Os arquivos reais não entram no repositório.
- **Defeito antigo corrigido:** a planilha de preços gravava a quantidade mínima do atacado como "1E+1" e "2E+1". O
  valor numérico era certo, mas o texto era errado para exibição. Agora é "10" e "20".
- **Dívida de nomes:** a tela da importação, a rotina, a Evolução da conta, a História do mês, o desempenho das
  publicações, a gestão de vendas e o cockpit usam o glossário. Ficam 99 usos de nomes antigos em 37 arquivos, quase
  todos nas abas do backend (`tab_*.py`, `central.py`, `painel.py`): "Receita atribuída", "Investimento em Ads",
  "Faturamento bruto". Cada troca exige conferir o significado. Em `tab_sku.py`, por exemplo, "Faturamento bruto" é a
  soma das publicações (vendas brutas dos anúncios), não a planilha de vendas. Por isso não foi feita troca em massa.

## Limitações conhecidas

- ~~**Lote antigo não é revertido.**~~ Resolvido pela ADR 0019: o mesmo arquivo publicado de novo aposenta o lote
  anterior inteiro, e os fatos do período errado saem do banco.
- **Fração sem formato de percentual:** em geral, a leitura não tem como distinguir 0,0416 com formato "Geral" de um
  valor que é mesmo 0,0416. Nenhum indicador depende disso, porque taxas são recalculadas dos componentes. Nos
  percentuais guardados do desempenho das publicações, a escala é decidida pela própria linha (ADR 0019). Se nada a
  comprova, o valor é descartado com aviso.
- **Excel em pt-BR:** o Excel pode converter "23.9" em data ao reabrir um CSV. Isso não afeta xlsx exportado pelo ML,
  mas afeta quem tratar a base a partir de CSV.
- **A varredura de nomes só pega o que está listado:** um nome inventado que não esteja em `evitar` passa sem aviso.
- **Dica só no mouse:** a explicação via `title` não aparece no toque nem no foco do teclado. Um popover acessível fica
  para quando o design system tiver um.
