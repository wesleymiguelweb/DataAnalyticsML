# ADR 0012 — Arquitetura do frontend: rotas por endereço, consultas com estado completo e paginação no servidor

**Status:** Aceito.  
**Data:** 2026-12-08.  
**Relacionado:** ADR 0006 (fronteira única e controle no servidor), ADR 0011 (publicação web), `AGENTS.md` (processamento no servidor para dados grandes), `frontend/STACK.md`.

## Contexto

O `App.tsx` reunia navegação por estado local, todas as telas importadas de uma vez, o editor de análise e a ligação de eventos em um arquivo só. Consequências medidas:

- nenhuma tela tinha endereço próprio: F5 voltava à primeira aba, o botão voltar do navegador saía do app e não havia link direto;
- o carregamento inicial baixava o código de todas as 29 telas;
- um erro de renderização em qualquer tela derrubava o app inteiro;
- seis telas consultavam a API sem tratar falha (Trilha de auditoria e Lotes de Configurações, Planejamento, Custos gerais, Custo por SKU, Marcas e Agrupamento de marcas): a Trilha ficava em esqueleto para sempre e mostrava "0 evento(s)" quando a API não respondia, e os demais painéis ficavam em branco;
- 11 pontos usavam `fetch` cru para enviar/baixar arquivo, cada um com sua própria leitura de erro (e sem tratar sessão expirada ou mascaramento de custos);
- `/admin/audit` cortava em 500 eventos e `/datasets/batches` em 200 lotes, sem aviso: depois de 200 importações os lotes antigos sumiam e não podiam mais ser revertidos;
- o DRE de pedidos enviava os 1.115 SKUs (≈600 KB) para a tela mostrar 50.

A `docs/SPEC.md` listava React Router como "alvo". A ADR 0002 o excluía da entrega local por simplicidade; com 29 telas e uso diário pela web (ADR 0011), o custo de não ter endereços passou a superar o de ter o roteador.

## Decisão

1. **Uma fonte para navegação** (`src/app/navigation.ts`): áreas, abas, rótulos e endereços. O menu, o roteador e os testes leem dela. `src/app/screens.tsx` liga cada tela ao seu módulo por import dinâmico (código dividido por rota).
2. **React Router** (`createBrowserRouter`): cada aba tem endereço (`/ads/cpc`, `/dados/configuracoes/sistema`); atalhos antigos (`company`, `admin`) apontam para as seções de Configurações; endereço inválido mostra "Tela não encontrada" sem perder o menu. O layout (`AppShell`) fica acima de um `errorElement`: erro numa tela não derruba o menu.
3. **Consultas com os quatro estados em um lugar** (`QueryBoundary`): carregando, falhou (com "Tentar de novo"), vazio e dado — inclusive dado antigo quando a atualização falha. Falhas de consulta e de mutação também geram aviso global (`QueryCache`/`MutationCache` + `sonner`); erros 4xx não são repetidos automaticamente.
4. **Cliente de API único** (`src/lib/api.ts`): `api`, `upload` e `download`. Todos tratam 401 (volta ao login), mascaramento de custos e a mensagem de erro do servidor do mesmo jeito. Não se cria `fetch` novo em componente.
5. **Paginação no servidor com um contrato só** (`backend/app/api/pagination.py`): `page` (≥1), `page_size` (≤200) e envelope `{items, page, page_size, total, filtered_total, has_more, sort, tie_breaker}`. Toda ordenação paginada tem desempate (`created_at DESC, audit_id DESC`), senão linhas de mesmo valor trocam de página entre consultas. No front: `usePagedQuery` (mantém a página anterior na tela enquanto a próxima chega e volta para a última página que existe se a lista encolher) e `DataTable` sobre TanStack Table v9, em dois modos — navegador (listas pequenas; ordena e pagina local) e servidor (recebe só a página; não oferece ordenação local, porque ordenar uma página mentiria sobre o conjunto).
6. **Detalhe de tela é cortado no servidor, totais não:** `trim_for_screen` mantém os pedidos mais recentes e os SKUs de maior receita, e informa `orders_total`/`skus_total`; os totais (`metrics`) continuam calculados sobre tudo.
7. **Testes do front** com Vitest + Testing Library (`npm test`): navegação (endereços únicos, toda aba tem tela e vice-versa), `QueryBoundary`, `DataTable`, `usePagedQuery` e `lib/api`.

## Consequências

- Links diretos, F5 e voltar/avançar funcionam; o carregamento inicial caiu de 2,2 MB para 523 KB (643 KB para 151 KB comprimido, −77%); as demais telas baixam sob demanda.
- Código dividido por rota exige que cada tela declare os CSS que usa: `scripts/check_css_deps.py` falha se uma tela usar classe cujo CSS só outra tela carrega.
- `/admin/audit` e `/datasets/batches` mudaram de `{items}` para o envelope paginado (a chave `items` permanece). Quem chamava sem parâmetros recebe a primeira página (50), não mais 100/200. `list_audit` e `list_import_batches` continuam existindo com o corte antigo para uso interno; as telas usam `page_audit`/`page_import_batches`.
- Web Components não foram adotados: o app é React, e o componente React já é a unidade de reuso; elementos customizados só fariam sentido para publicar widgets fora do app.

## Alternativas rejeitadas

- **Manter navegação por estado:** sem endereço, sem link, sem voltar; o custo cresce a cada tela nova.
- **Roteamento por arquivos (framework full-stack):** troca o servidor por um modelo (SSR/Node) que o app não usa; a API FastAPI já é a fronteira (ADR 0006).
- **Paginação por cursor:** a trilha e os lotes têm ordenação total estável (data + id) e o usuário precisa saltar para uma página; deslocamento com desempate basta nesse volume.
- **Ordenar cada página no navegador em modo servidor:** ordem diferente da do servidor entre páginas.
