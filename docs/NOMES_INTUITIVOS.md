# Nomes intuitivos e história do período

Mapa dos nomes que a tela usava para conceitos diferentes com a mesma palavra — com o
nome novo, onde ele aparece e o que ficou interno de propósito — e como a narrativa do
período é montada a partir do processamento que já existe.

## O problema: “teto” era quatro coisas

| Nome antigo na tela | Conceito real | Nome novo | Onde aparece agora |
|---|---|---|---|
| Teto por campanha / Teto do mês / Sem teto | Valor máximo que o usuário digita para gastar no mês numa campanha. É plano, não despesa | **Limite de gasto por campanha** / Limite do mês / Sem limite | Aba em Publicidade, tela de limites, Diagnóstico de campanhas, cartão no Resumo |
| Teto (R$) da marca / Passou do teto / Vai passar do teto | Mesmo conceito, por marca: valor máximo aprovado no mês | **Limite mensal (R$)** / Passou do limite / Vai passar do limite | Verba por marca (Regras), Painel da loja, plano de verba |
| Teto de equilíbrio / ACOS / Teto | ACOS máximo em que a venda ainda se paga, calculado da contribuição antes da mídia da própria conta | **ACOS de equilíbrio** (o máximo sem perder margem) | Painel da loja, Resumo, Configurações, decisões da mesa e textos de análise |
| Teto otimista | Limite superior otimista do cenário de Ads: supõe a mesma eficiência observada; não é previsão | **Melhor cenário estimado** | Projeção e meta, premissas do cenário |

Regra que fica: **um conceito, um nome** (glossário). Os três termos novos entraram antes
nas telas, em `metrics/glossary.yml` (`limite_mensal`, `acos_equilibrio` com
`metric_id: break_even_acos`, `cenario_otimista`), e a cópia do frontend foi regenerada
com `python -m scripts.build_glossary`. Os nomes antigos entraram em `evitar` de cada
termo; depois da troca, a dívida foi regravada com `--debt` (só desce).

O que **não** mudou, de propósito: códigos internos invisíveis — status
`passou_do_teto`/`vai_passar_do_teto`, o `kind: teto_otimista` do cenário, a chave
`rules_help.teto` do payload e os campos `cap_amount`. Renomear isso quebraria contrato de
API e histórico sem melhorar nada para quem usa.

## Outros termos mapeados

Estes foram levantados no mesmo passe. Só entraram na troca os que colidiam com outro
conceito; os demais já vêm explicados no lugar onde aparecem e ficam como estão:

| Termo | Conceitos que mistura | Decisão |
|---|---|---|
| Verba | (1) envelope aprovado e dividido entre campanhas; (2) tela de regras por marca; (3) “marca de verba” = marca de orçamento à qual uma marca de origem conta | (3) renomeado para **marca do orçamento** nesta fatia. (1) e (2) ficam: são a tela “Verba por marca” e o envelope, sempre com a explicação do que é plano e do que é gasto ao lado |
| Piso | Mínimo a investir por marca (% do faturamento e/ou R$ mínimo) | Fica **piso**, explicado na introdução da tela (“mínimo em R$ que tem de ser investido”) e no cabeçalho. Candidato a “Mínimo a investir” numa fatia própria, porque o código do status (`abaixo_do_piso`) e as frases do servidor andam juntos |
| Envelope | Pool aprovado (orçamento) do qual saem as alocações | Fica, restrito à tela avançada (“Envelopes (avançado)”), que já é assumidamente técnica |
| Ritmo | Gasto proporcional esperado até hoje dentro do mês | Fica: os rótulos “No ritmo / Acima do ritmo / Abaixo do ritmo” dizem o que é |
| Repasse do ML, sobra | Total repassado pela plataforma; o que resta do faturamento depois dos descontos | Ficam, com a definição no `title`/dica do cartão onde aparecem |

## História do período (data storytelling)

A “História do mês” (`story.py`, tela Mês atual) já narrava o mês, mas exige a planilha
de vendas publicada. A **história do período** é a narrativa equivalente para quem só tem
os relatórios processados que o sistema já publica — evolução da conta, inteligência
comercial e conferência de fontes — sem depender dessa planilha.

- **Onde**: seção “A história do período” no topo do Resumo, inclusive quando o Resumo
  está vazio por falta da planilha de vendas. Fonte: `GET /api/v1/analytics/period-story`
  (`period_story` em `backend/app/analytics/story.py`); a tela só apresenta.
- **Capítulos**, nesta ordem: *O que aconteceu* (somas só de meses fechados, conversão
  sobre as somas) → *O que compôs a mudança* (a decomposição contábil LMDI que a evolução
  da conta já calcula, vertida em frase) → *Como o Ads participou* (resultado possível e
  vazamentos já medidos) → *Onde o dinheiro se concentrou* → *O que falta para contar o
  resto* (meses incompletos, componentes ausentes, vereditos da conferência de fontes).
  Fecha com “Por onde começar”, cada passo levando à tela correspondente.
- **Regras da narrativa**: nenhum número é calculado na tela; toda frase é um molde sobre
  valor já agregado, com a evidência (rótulo → valor) logo abaixo; mês incompleto fica
  fora de soma, comparação, TACOS e decomposição; decomposição separa as contas e
  **não afirma causa**; receita de Ads é atribuição, não venda incremental; capítulo sem
  fonte aparece como *Indisponível/Parcial* com o motivo em vez de desaparecer ou virar
  zero. Sem nenhum relatório, a seção diz o que importar e o botão leva a Importar.
- **Testes**: `tests/test_period_story.py` (sem relatórios, só tráfego, tráfego + Ads +
  negócio, mês parcial fora das somas, função × rota) e
  `src/features/management/PeriodStory.test.tsx` (capítulos com evidência, indisponível,
  erro com nova tentativa).
