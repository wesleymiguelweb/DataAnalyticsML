# ADR 0031 — Treinamento sobre a base e evolução: modelos estatísticos cobrados pelo realizado, e motor de conversa plugável sem treino com a base

- **Status:** aceita em 2026-12-18, sem os motores local e de rede própria (decisão do vendedor na aprovação; ver
  decisões 6 e 7)
- **Data:** 2026-12-17
- **Contexto:** definição completa em [docs/TREINAMENTO_E_EVOLUCAO.md](../TREINAMENTO_E_EVOLUCAO.md).
  Código citado: `backend/app/analytics/statistics.py`, `backend/app/analytics/forecast.py`,
  `backend/app/core/local_db.py`, `backend/app/intelligence/react.py`, `backend/app/analytics/knowledge_service.py`.
  Complementa a ADR 0010 (camada de inteligência) e a ADR 0028 (cache de análises).

## Problema

"Treinar com a base" e "evoluir com o treino" não tinham definição. Sem ela, três leituras erradas eram possíveis:

1. ajustar um modelo de linguagem com as planilhas — exige hardware que o uso local não tem, não ensina conta e envelhece
   a cada exportação, porque a fonte revisa o passado;
2. chamar de treino a indexação da busca ou a memória do copiloto, que não ajustam parâmetro nenhum;
3. achar que a previsão atual evolui: ela é refeita a cada pedido, mas nenhuma previsão é comparada com o que aconteceu.

A inspeção do código achou ainda três problemas que impedem qualquer ciclo de evolução:

- o `fingerprint` da previsão inclui `LocalStore.data_fingerprint()`, que conta `analysis_runs`, então ele muda a cada
  execução gravada, inclusive a da própria previsão;
- como a chave do cache de análises usa o mesmo fingerprint, abrir a previsão invalida o cache de todas as telas;
- a janela de treino termina no último dia observado, que pode ser o dia da exportação, ainda parcial.

O uso será local, e o modelo de linguagem deve ter custo zero sempre que possível. Mas há aparelhos que não rodam
modelo nenhum, e neles a conversa precisa continuar possível sem perder a precisão dos números.

## Decisão

1. **Treino** é o ajuste de um modelo estatístico com o histórico publicado de um perfil, numa janela declarada que
   termina no último dia completo, com backtest de origem móvel. O resultado vai para um registro imutável com série,
   janela, versão dos dados, candidatos e erros, escolha, previsão do escolhido e do ingênuo, e versões de catálogo e
   código.
2. **Não são treino:** ajuste de modelo de linguagem com a base (não se faz), indexação da busca, memória do copiloto,
   fórmulas do catálogo e premissas informadas pelo vendedor.
3. **Identidade do treino:** série + `data_version` do perfil + versão do código. O `fingerprint` atual da previsão não
   serve para isso.
4. **Evolução:**
   - cada previsão emitida é avaliada contra o realizado quando os dias previstos fecham;
   - uma revisão da fonte refaz a avaliação sem apagar a anterior;
   - a escolha do modelo por backtest continua;
   - o histórico de avaliações rebaixa ao ingênuo a série cujo modelo não erra ao menos 5% menos que ele nas últimas 14
     previsões vencidas (valores iniciais);
   - candidatos novos seguem o mesmo caminho.
5. **Copiloto:** evolui por um conjunto de perguntas de referência versionado. Mudança de corpus, sinônimo, instrução ou
   modelo só entra se o conjunto não piorar.
6. **Motor de conversa plugável, sem treino com a base.** Os números vêm sempre do motor de números do app
   (ferramentas, catálogo e evidências). O modelo de linguagem é opcional, interpreta a pergunta e redige com
   marcadores de evidência; nunca calcula, nunca escreve SQL e nunca é treinado com a base. Na aprovação, o vendedor
   descartou o modelo local e o de rede própria: nenhum modelo é instalado nesta máquina nem em outra da rede. O motor
   padrão é o raciocinador determinístico, que também é a reserva; o único modelo possível é o da API externa, nas
   condições abaixo, por um adaptador no formato de mensagens da API do Claude.
   - **Precisão:** o app preenche os marcadores; número fora de marcador e fora da pergunta recusa a resposta; um motor
     só é habilitado depois de passar no conjunto de perguntas de referência.
   - **Local e rede própria:** descartados na aprovação. As travas previstas para eles (endereço cadastrado,
     `OLLAMA_NO_CLOUD=1`, recusa de modelo `:cloud`) só voltam se a decisão for revista.
   - **API externa:** desligada por padrão e ligada só com provedor e teto mensal definidos pelo vendedor, autorização
     explícita por workspace e aviso visível. Envia o
     mínimo, com custos mascarados e nomes trocados por apelidos. Tem teto mensal, reaproveita a resposta para a mesma
     pergunta e a mesma versão dos dados, e registra localmente cada chamada. Só plano pago cujos termos não usem os
     dados para treinar modelos.
   - **MCP:** canal complementar para o cliente de IA do vendedor; o app entrega números conferidos, mas não confere o
     texto final.
7. **Ordem das fases** (prioridade definida em 17/12/2026 e revista na aprovação: o chat primeiro):
   - C1: perguntas de referência e ferramentas do copiloto para as análises novas (começou pelo inventário da base);
   - C2: descartada na aprovação (sem IA local);
   - C4: servidor MCP, quando houver cliente para ele;
   - C3: adaptador e motor de API externa, só quando o vendedor definir provedor e teto e autorizar;
   - T1: registro e avaliação, com o treino fora da requisição de tela;
   - T2: rebaixamento e leitura;
   - T3 (série mensal) entra quando a base tiver 13 meses.

## Consequências

- "O app aprendeu a loja" passa a significar três coisas verificáveis:
  - modelos retreinados a cada publicação e cobrados pelo realizado;
  - índice da busca atualizado com a base;
  - um conjunto de perguntas que cresce com o uso.
- Sem modelo local, a conversa padrão é a do raciocinador determinístico: nada sai da máquina e nada é cobrado. A API
  externa é a única forma de ter um modelo de linguagem, e só com autorização, envio mínimo e teto.
- Trocar de motor de conversa muda o texto da resposta, não os números.
- T1 precisa de armazenamento próprio para registros e avaliações: mudança de schema local, com versão e teste de
  migração.
- Com o treino fora da requisição de tela (T1), abrir a previsão deixa de gravar execução e de invalidar o cache das
  outras telas.
- A qualidade de um motor com modelo é medida pelo conjunto de perguntas, não presumida.

## Alternativas descartadas

- **Ajuste fino (fine-tuning, LoRA) de modelo de linguagem com as planilhas:** não ensina aritmética, envelhece a cada
  exportação, exige hardware dedicado e tira o número da trilha auditável.
- **API externa como motor padrão:** cobraria por toda pergunta e mandaria dados para fora (AGENTS.md §11) mesmo quando
  o raciocinador determinístico basta.
- **Motor local ou de rede própria (Ollama):** proposto como C2 e descartado pelo vendedor na aprovação (18/12/2026).
- **Plano gratuito de API:** há provedor que usa o conteúdo enviado no plano gratuito para melhorar os próprios produtos.
  Os termos da API Gemini vigentes desde 23/03/2026 dizem isso e pedem para não enviar informação confidencial.
- **AutoML:** rejeitado em `docs/references/icd-bi-guide.md`.
- **Promover modelo só pelo backtest:** o backtest mede o erro dentro da janela. Só a avaliação das previsões vencidas
  mostra se a previsão acerta depois.
- **Embeddings antes do conjunto de perguntas:** sem medir, não há como saber se melhoram a busca.

## Testes que travam cada fase

- **C1 (inventário da base, entregue):** `tests/test_base_inventory.py` — período novo do mesmo relatório aparece na
  resposta seguinte; lacuna entre arquivos é nomeada; o mesmo período em dois lotes não soma; nada de outro perfil ou
  workspace; nome de arquivo e dados de comprador nunca entram.
- **T1:**
  - série sintética com previsão emitida, dias fechando e erro calculado;
  - dia da exportação fora da janela;
  - revisão do realizado gera avaliação nova e preserva a anterior;
  - a mesma identidade não grava duas vezes;
  - abrir a previsão não muda o `data_fingerprint()`.
- **T2:** rebaixamento depois de 14 previsões vencidas sem ganho de 5%, e volta quando o modelo ganha de novo.
- **C2:** descartada na aprovação.
- **C3:**
  - sem autorização, a API não é chamada;
  - resposta com número fora de marcador é recusada e trocada pela determinística;
  - ao atingir o teto, responde o raciocinador determinístico;
  - nome real de campanha ou anúncio não aparece no que é enviado;
  - cada chamada fica registrada.
- **C4:** ferramenta MCP recusa argumento fora da lista, e workspace fora do escopo do principal é recusado.
