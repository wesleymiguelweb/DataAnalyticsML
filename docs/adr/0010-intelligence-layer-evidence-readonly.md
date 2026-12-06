# ADR 0010 — Camada de inteligência read-only com evidências

## Estado

Aceito. v0 determinística implementada; sem LLM externo, sem escrita e sem conexão com o Mercado Livre.

## Contexto

O projeto já possui motores determinísticos para cockpit, DRE, rentabilidade de Ads, previsão, catálogo semântico e cobertura. A direção de produto pede uma inteligência que converse sobre esses dados, inspirada em arquiteturas de agentes (memória, ReAct, ferramentas, Skills e subagentes).

O risco principal é uma IA responder com números inventados, misturar moedas/grãos ou tratar ausência como zero. Também não é aceitável dar ao agente SQL livre, acesso direto ao banco com credencial ampla ou ferramentas de escrita no marketplace.

## Decisão

1. Criar `backend/app/intelligence/` como camada de orquestração, não como novo motor de cálculo.
2. Toda resposta passa por ferramentas read-only que envolvem serviços existentes.
3. O raciocinador padrão é determinístico e offline. Um adaptador de LLM futuro só poderá emitir chamadas de ferramenta allowlisted e citar evidências; não poderá calcular nem inventar valores.
4. A resposta contém `Evidence` (ferramenta, status, origem, dados) e `TraceStep` (racional curto, argumentos, observação).
5. A memória é append-only, em JSONL + Markdown, isolada por workspace/perfil e fora do banco financeiro. Não guarda segredos, payload bruto de pedidos ou PII de compradores.
6. Quatro papéis (`analista`, `diagnostico_ads`, `qualidade_dados`, `previsao`) restringem ferramentas e Skills.
7. A API reutiliza autenticação e autorização existentes; não cria um segundo modelo de permissão.
8. Nenhuma ferramenta altera preço, estoque, anúncio, campanha, orçamento, pedido ou conta externa.
9. `null` continua ausente; `unavailable`/`indeterminate`/`insufficient_history` são respostas válidas.

## Consequências

- A v0 não conversa livremente: responde intenções suportadas e recusa o resto com honestidade.
- Não há custo de LLM nem envio de dados a terceiros.
- A camada é testável com `MockTransport`/store em memória e não depende de rede.
- A exposição como MCP, o painel React e o adaptador de LLM ficam para etapas seguintes, sem quebrar o contrato de evidência.
- A memória local precisa de política de retenção e exclusão antes de uso multiusuário hospedado.

## Guardrails

- Proibido SQL, shell, URL, caminho de arquivo ou nome de tabela como argumento.
- Proibido escrever no Mercado Livre ou em dados financeiros a partir do agente.
- Proibido apresentar valor sem evidência ou calcular razão na composição da resposta.
- Proibido misturar workspaces, moedas ou grãos incompatíveis.
- Proibido chamar endpoint legado de Product Ads.
