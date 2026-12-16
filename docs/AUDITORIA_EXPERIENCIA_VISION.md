# Auditoria de experiência — navegação, temas e leitura de indicadores

**Escopo:** aplicação Dash Analytics existente, a partir de `9131a15`. A revisão não muda as regras de negócio, a API, o modelo de dados nem as permissões. As referências Vision orientam a organização em painéis e o uso de transparência, não o conteúdo financeiro.

## O que mudou

| Achado | Correção e como conferir |
| --- | --- |
| A linguagem de vidro estava concentrada no Painel estratégico. | Navegação e superfícies compartilhadas passam a usar o mesmo entorno nos temas claro e escuro. No desktop há barra lateral recolhível; no celular, seis destinos identificados na barra inferior. |
| Encontrar uma leitura exigia conhecer sua área e aba. | **Buscar telas** ou `Ctrl/⌘ K` pesquisa os 42 destinos do catálogo por nome, área e endereço. Setas selecionam, Enter abre e Esc fecha. A navegação preserva o período e a sessão. |
| No Painel estratégico, totais não mostravam a trajetória mensal. | Em **Análises → Painel estratégico**, compare receita de Ads e investimento, isole uma série ou leia a tabela do mesmo período. Valor ausente continua ausente; moedas incompatíveis não dividem um eixo. |
| Alguns gráficos exigiam o ponteiro para consultar dados exatos e podiam reaparecer vazios após uma troca de tema. | Em **Projeção e meta**, **Indicadores por período** e **Evolução da conta**, alterne Gráfico/Tabela pelo teclado. A tabela usa a resposta do servidor, não o valor arredondado do desenho. Troque o tema com a tabela aberta e volte ao gráfico. |
| Em 390 px, as tabelas de DRE por pedido e Fluxo de caixa, e o editor do Laboratório, podiam alargar a página. | A rolagem de tabelas fica no painel; as colunas e o editor podem encolher. Na nova passagem pelas 42 rotas, nenhuma excedeu a largura da página. |

## O que foi exercitado

- **42 rotas** em Chromium, em 390 px no tema claro e 1440 px no escuro, com planilhas sintéticas de vendas e publicidade importadas pelo backend. Conferência de largura, alertas de erro e exceções da página. As três seções de Configurações também integram a suíte de navegação.
- **397 testes de interface** e **1.193 testes Python** passaram. A compilação de produção, os contratos de métricas, análises e DAX, o glossário e as regras de estilo passaram.
- **59 testes de navegador passaram**, incluindo a jornada cadastro de verba → simulação → plano salvo após importação. Os casos isolados de busca e de interação nos gráficos usam respostas sintéticas controladas; a jornada de importação e a auditoria de telas usam o servidor real com banco descartável.
- A verificação estática do frontend terminou sem erros, com 14 avisos. A compilação ainda avisa sobre o tamanho dos pacotes de gráficos.

## Limites

Os **seis testes que exigem planilhas reais do vendedor não foram executados**. Não foi feito deploy, escrita no marketplace ou alteração de uma base de produção. A abertura das 42 rotas não é uma certificação de todas as combinações de filtros, ações administrativas ou dispositivos. Safari, Firefox e uma avaliação manual com leitor de tela permanecem fora desta rodada.
