# Treinamento sobre a base e evolução

> **Estado:** definição proposta ([ADR 0031](adr/0031-treinamento-sobre-a-base-e-evolucao.md)). A seção 3 descreve o que
> já existe; o resto é o que falta construir, em fases (seção 9).

## 1. Em três frases

- **Treinar** é estimar os parâmetros de um modelo estatístico com o histórico publicado de um perfil, numa janela
  declarada, e medir o erro em dias que o modelo não viu antes de usá-lo.
- **Evoluir** é cobrar cada previsão emitida pelo que aconteceu depois, e só confiar no modelo enquanto ele errar menos
  que o método ingênuo.
- **O modelo de linguagem**, se for usado, não é treinado com a base: só interpreta a pergunta e redige a resposta. Ele
  roda na própria máquina ou na própria rede, sem custo, ou numa API externa, só com autorização e teto de gasto. Os
  números vêm sempre do app.

## 2. Vocabulário

| Termo | O que é neste app | O que não é |
|---|---|---|
| Treino | Ajuste de um modelo estatístico numa janela declarada, com validação de origem móvel e registro do resultado | Ajuste de um modelo de linguagem; "decorar" números |
| Janela de treino | Dias usados no ajuste, do primeiro ao último dia **completo** | O período escolhido no topo da tela |
| Backtest | Erro do modelo dentro da janela, prevendo cada dia só com os anteriores | Prova de que a próxima previsão vai acertar |
| Avaliação | Previsão emitida × realizado, depois que os dias previstos fecharam | Backtest |
| Referência | Estatística descritiva recalculada a cada publicação (faixa dos mesmos dias da semana na rotina, mesmo mês do ano anterior) | Modelo: não tem parâmetro ajustado nem promoção |
| Indexação | Trechos de catálogos, contratos e análises salvas guardados para a busca (`backend/app/analytics/knowledge_service.py`) | Treino: nenhum parâmetro muda |
| Memória do copiloto | Registro append-only de perguntas e respostas (`backend/app/intelligence/memory.py`) | Aprendizado: não altera cálculo |
| Fórmula e premissa | Definidas no catálogo (`metrics/metric_catalog.yml`) ou informadas pelo vendedor, com versão | Algo que um modelo aprende |

## 3. O que já existe

- **Previsão diária** (`backend/app/analytics/forecast.py` sobre `backend/app/analytics/statistics.py`) de unidades
  vendidas, receita líquida e gasto de Ads, por conta ou por SKU.
  - Candidatos: ingênuo (repete o último valor), média móvel de 3, tendência linear de 6 e Holt com tendência
    amortecida (ajustado por mínimos quadrados).
  - Janela: até 120 dias terminando no último dia observado; exige 10 dias observados e densidade de 50%.
  - Backtest com origem móvel a partir de 6 pontos; vence o menor erro absoluto médio (MAE) um passo à frente.
  - `skill = 1 − MAE do modelo ÷ MAE do ingênuo`. O modelo só "bate o ingênuo" com skill acima de 0,05. A faixa de 80%
    sai do erro histórico.
  - O treino roda a cada pedido. O resultado vai para `analysis_runs` quando alguém abre a previsão ou roda um template
    preditivo, com janela, último dia observado, modelo, backtest e pontos previstos.
- **Referências:** a rotina compara o dia com os 4 mesmos dias da semana anteriores e as janelas de 4, 9 e 13 semanas com
  as anteriores; a Evolução da conta compara meses; a Inteligência comercial põe cada mês fechado ao lado do mesmo mês
  do ano anterior ([ADR 0030](adr/0030-relatorios-de-periodo-longo-e-ano-anterior.md)).

## 4. Por que ainda não há evolução

1. **Nenhuma previsão é cobrada.** Nada compara o que foi previsto com o que aconteceu.
2. **O treino não tem identidade estável.** O `fingerprint` da previsão inclui `LocalStore.data_fingerprint()`, que conta
   as linhas de `analysis_runs`: gravar a própria previsão muda o fingerprint. Cada abertura da tela grava uma execução
   nova e invalida o cache de análises de todas as telas. O registro também não diz com que lotes foi treinado
   (`LocalStore.data_version` existe e não é gravado).
3. **A janela pode terminar num dia parcial.** O último dia de uma planilha de Vendas é o dia da exportação, com vendas
   só até a hora do arquivo. A previsão o trata como completo, e o ingênuo repete esse valor baixo.
4. **A emissão é esporádica:** só existe previsão registrada nos dias em que alguém abriu a tela.
5. **A fonte revisa o passado.** O Mercado Livre muda valores de meses já fechados entre uma exportação e outra (visto
   em dezembro de 2026). Sem a versão dos dados, uma avaliação antiga não se reproduz.
6. **Só há série diária:** a série mensal da conta não tem previsão nem modelo sazonal.

## 5. Registro de um treino

Cada treino gera um registro imutável. Treino novo é registro novo; nada é editado.

| Campo | Conteúdo |
|---|---|
| Série | métrica, grão, workspace, perfil, SKU (quando houver), grão de Ads, moeda |
| Janela | primeiro e último dia usados; o último é o último dia **completo** |
| Versão dos dados | `data_version` do perfil no momento do treino (conjunto de lotes ativos) |
| Candidatos | MAE, RMSE, MAPE, skill e número de testes de cada um |
| Escolha | modelo escolhido e o motivo |
| Previsão | datas, valor e faixa de 80% do modelo escolhido **e do ingênuo**, no mesmo horizonte |
| Contexto | emitido em, versão do catálogo, versão do código do modelo |

Identidade: série + versão dos dados + versão do código. Dois treinos com a mesma identidade dão o mesmo resultado, e o
segundo não é gravado.

## 6. Ciclo de evolução

1. **Gatilho.** Uma publicação que muda a versão dos dados de um perfil agenda o treino de cada série elegível, em
   segundo plano, nunca dentro de uma requisição de tela. No uso local, o treino roda junto com o ciclo da pasta de
   entrada.
2. **Treino e registro** (seção 5). Sem histórico suficiente, o registro diz `insufficient_history` e não emite
   previsão.
3. **Avaliação.** Cada dia previsto que fecha na base, pelas regras de completude da fonte (vendas:
   [ADR 0015](adr/0015-completude-das-vendas.md) e ADR 0030), gera o erro da previsão emitida e o do ingênuo, por passo
   do horizonte, com a versão dos dados do realizado.
4. **Revisão da fonte.** Se uma reexportação muda o realizado, a avaliação é refeita e a anterior continua registrada.
5. **Decisão.**
   - A escolha do modelo em cada treino continua sendo pelo backtest.
   - O histórico de avaliações verifica a escolha. Se, nas últimas 14 previsões vencidas de uma série, o modelo
     escolhido não errar ao menos 5% menos que o ingênuo, o app apresenta o ingênuo como cenário principal e diz por
     quê, até o modelo voltar a ganhar. Os valores 14 e 5% são iniciais; 5% é o mesmo limiar de `skill` usado hoje.
   - Um candidato novo (o mesmo dia da semana anterior, para série diária; o mesmo mês do ano anterior, para série
     mensal com 13 meses) entra pelo mesmo caminho: só é escolhido se ganhar no backtest e só continua se não perder na
     avaliação.
6. **Visibilidade.** A Preditiva e a Central de Operação mostram, por série: modelo em uso, idade do treino, erro das
   previsões vencidas, se ainda bate o ingênuo e o motivo de qualquer rebaixamento.

Não entram no treino nem na avaliação: dia ou mês parcial, dia fora dos lotes, linha em quarentena e moedas misturadas.

## 7. Evolução do copiloto, sem treinar modelo

- Um conjunto de perguntas de referência, sintéticas e versionadas em `tests/`, diz para cada pergunta a fonte ou a
  ferramenta esperada.
- Pergunta respondida com `insufficient_context`, ou marcada como inútil, vira candidata a caso novo. Ela fica só na
  memória local do perfil e entra em `tests/` reescrita, sem dado real.
- Mudança de corpus, sinônimos, instruções ou modelo de linguagem só entra se o conjunto não piorar.

### 7.1 Quando o chat está "100%"

Parte se garante por construção e parte se mede.

| Item | Meta | Como se confere |
|---|---|---|
| Números | todos vêm de evidência de ferramenta | hoje, por construção: o texto é montado das ferramentas; com modelo de linguagem, pelo verificador da seção 8.2 |
| Recusa | sem dado ou período coberto, a resposta diz que está indisponível e o que exportar | perguntas de referência sem dado |
| Período novo | um período novo de relatório já conhecido aparece na pergunta seguinte, sem configurar nada | `tests/test_base_inventory.py` |
| Isolamento | nenhum documento ou número de outro workspace ou perfil | `tests/test_base_inventory.py` |
| Interpretação | ferramenta e período certos; meta inicial de 95% do conjunto | conjunto de perguntas (C1) |
| Busca de texto | trecho certo entre os 3 primeiros; meta inicial de 90% do conjunto | conjunto de perguntas (C1) |

As quatro primeiras linhas valem 100% porque não dependem de o modelo entender a pergunta. As duas últimas dependem
disso, e por isso são metas medidas, não promessas.

## 8. Motor de conversa (opcional)

O app separa duas peças:

- o **motor de números**: ferramentas, catálogo e evidências. Fica sempre no app e é dele que vem a precisão;
- o **motor de conversa**: o modelo de linguagem que interpreta a pergunta e redige. Pode rodar em lugares diferentes
  sem mudar nenhum número.

**Papel do modelo:** escolher ferramenta e argumentos das listas fechadas e redigir a resposta com marcadores de
evidência; o app preenche os valores. Nunca calcula, nunca escreve SQL e nunca é treinado com a base. A conversa "de alto
nível" vem das ferramentas de análise (decomposição, diagnóstico, comparação com o ano anterior), não do modelo.

### 8.1 Onde o modelo pode rodar

| Motor | Quando usar | Custo | O que sai da máquina |
|---|---|---|---|
| Local | o computador do app roda o modelo | zero | nada |
| Rede própria | o computador do app não aguenta, mas outro da mesma rede, ou um servidor próprio, aguenta | zero | nada sai da sua rede |
| API externa | nenhum computador próprio aguenta | por uso, com teto | a pergunta e resultados agregados, com nomes trocados por apelidos |
| Sem modelo | sempre disponível | zero | nada |

Responde o primeiro motor habilitado. Se ele falhar, demorar ou atingir o teto, responde o raciocinador determinístico
atual (`backend/app/intelligence/react.py`). Cada resposta diz qual motor respondeu.

**Um adaptador só.** O formato de mensagens da API do Claude serve aos três motores com modelo: o Ollama, local ou na
rede, tem um endpoint compatível (`/v1/messages`, com ferramentas). Trocar de motor é trocar endereço, modelo e chave,
não código.

### 8.2 O que garante a precisão em qualquer motor

1. Os números só vêm do motor de números: o modelo escreve marcadores (ex.: `{e3}`) e o app os preenche com o valor da
   evidência, formatado pelo próprio app.
2. Resposta com número que não venha de marcador nem da própria pergunta é recusada e trocada pela resposta
   determinística.
3. As ferramentas e os argumentos vêm de listas fechadas, validadas pelo registro de ferramentas, e o papel limita quais
   ferramentas podem ser usadas.
4. Toda resposta traz fonte, período, `data_as_of` e cobertura das evidências.
5. Motor e modelo só são habilitados depois de passar no conjunto de perguntas de referência (seção 7). Nome, versão e
   digest do modelo vão no registro de cada resposta.

### 8.3 Travas de custo e privacidade

- **Local e rede própria:**
  1. o adaptador só aceita `localhost`, `127.0.0.1` ou um endereço de rede privada cadastrado;
  2. o Ollama roda em modo só local (`OLLAMA_NO_CLOUD=1`), porque também oferece modelos de nuvem (sufixo `:cloud`),
     cobrados em dólar;
  3. o app recusa nome de modelo com `:cloud`.
- **API externa** (desligada por padrão; só com autorização explícita por workspace):
  1. aviso visível no chat de que a conversa usa um serviço externo;
  2. envio mínimo: a pergunta, a descrição das ferramentas e os resultados agregados que a resposta usa. Os custos vão
     mascarados, e os nomes de campanha e anúncio são trocados por apelidos (também na pergunta) e devolvidos pelo app
     ao mostrar. Nunca vão planilha, linha, nome de arquivo, ID da conta ou chave;
  3. teto mensal de gasto; ao atingir, responde o motor seguinte;
  4. a mesma pergunta, com a mesma versão dos dados, reaproveita a resposta sem nova chamada;
  5. registro local de cada chamada (motor, modelo, tokens, ferramentas e evidências enviadas), visível na Central de
     Operação;
  6. só plano pago cujos termos não usem os dados para treinar modelos. Plano gratuito em que o provedor usa o conteúdo
     não é aceito. Exemplo: pelos termos da API Gemini vigentes desde 23/03/2026, o conteúdo enviado no plano gratuito é
     usado para melhorar os produtos do Google e pode ser lido por revisores humanos, e o próprio termo pede para não
     enviar informação confidencial.
- **Hardware do motor local:** sem GPU NVIDIA ou AMD, a inferência é na CPU (a documentação do Ollama para Windows só
  cita aceleração dessas duas). Um modelo de 3 a 4 bilhões de parâmetros quantizado costuma caber em 16 GB de RAM.

### 8.4 Conversa fora do app (MCP)

O mesmo motor de números pode virar um servidor MCP somente leitura (contrato em `docs/MCP.md`), para conversar pelo
cliente de IA que o vendedor já usa (OpenCode, Claude Desktop). O app entrega números conferidos e frases prontas para
citar, sempre com evidência. O texto final, porém, é do cliente, e o app não consegue conferi-lo. Por isso o MCP
complementa o chat do app; não o substitui.

## 9. Fases

| Fase | Entrega | Depende de |
|---|---|---|
| T1 | Registro imutável do treino com identidade própria, corte no último dia completo e avaliação previsão × realizado; treino fora da requisição de tela | — |
| T2 | Rebaixamento ao ingênuo e leitura na Preditiva e na Central de Operação | T1 |
| T3 | Série mensal da conta, com o mesmo mês do ano anterior como candidato | 13 meses na base |
| C1 | Conjunto de perguntas de referência, correção da busca e ferramentas do copiloto para as análises que ele ainda não alcança (Evolução da conta, Inteligência comercial, Conferência de fontes, completude das vendas) | — |
| C2 | Adaptador único e motores local e de rede própria, desligados por padrão | C1 e Ollama instalado em algum computador próprio |
| C3 | Motor de API externa: autorização, apelidos, teto e registro de chamadas | C2 e autorização do vendedor |
| C4 | Servidor MCP somente leitura sobre o mesmo motor de números | C1 |

**Prioridade (17/12/2026):** o chat primeiro — C1, C2, C4 (MCP quando houver cliente para ele) e C3 só se nenhum
computador próprio aguentar o modelo; depois T1 e T2.

**Andamento:** C1 começou pelo inventário da base (`backend/app/analytics/base_inventory.py`, ferramenta
`base_inventory`): o copiloto responde, relatório por relatório, o que está publicado, de que períodos, as lacunas e o
que falta exportar, e cada período novo entra na resposta seguinte.

## 10. O que não se promete

- Previsão é cenário, não garantia; bater o ingênuo não é causalidade.
- Trocar de motor de conversa pode mudar o texto da resposta, nunca os números.
- O copiloto não sabe da loja nada além do que as ferramentas e o índice mostram.
- Sem dados suficientes, a resposta é `insufficient_history` ou `unavailable`, nunca um número.
