# ADR 0006 — Fronteira única de interface e controle no servidor

**Status:** Aceito em 25/11/2026
**Contexto:** auditoria de melhorias (`docs/IMPROVEMENT_CHECKLIST.md`, itens B1, S1, S2, S4, M4).

## Contexto

O projeto passou a ter duas interfaces: o app React em `frontend/` e um HTML embutido no backend, servido em `/`, que calculava valores monetários com `parseFloat`, convertia campos ausentes em zero e aplicava fórmulas próprias. Ao mesmo tempo, o mascaramento de custos dependia de um cabeçalho enviado pelo cliente e do papel lido desse mesmo cabeçalho, e rotas de SKU/Empresa liam análises de todos os workspaces.

## Decisão

1. **Uma única interface de produto.** A rota `/` do backend deixa de servir HTML; ela passa a devolver apenas uma mensagem com as URL do app React e da documentação. O HTML legado é removido.
2. **Mascaramento decidido no servidor.** O papel do operador vem do `Principal` autenticado. Cabeçalho/query do cliente só podem *ativar* a máscara por preferência de privacidade; nunca a desativam para `analyst`/`viewer`. As rotas analíticas aplicam `mask_payload` antes de responder.
3. **Isolamento por workspace nas rotas de leitura.** SKU e Empresa exigem `workspace_id`, chamam `authorize_workspace` e filtram o repositório por esse workspace. IDs de outro tenant retornam 404/403 conforme o caso.
4. **Metadados de cálculo obrigatórios.** `calculated_at` é preenchido com timestamp UTC pelo backend nos payloads centrais; nenhum contrato analítico deve devolver `null` para esse campo.

## Consequências

- Positivo: uma fonte de verdade visual e financeira; nenhum cálculo monetário no servidor com `float`; operador com papel restrito não consegue ver custos omitindo cabeçalho; leitura por workspace consistente com o restante da API.
- Negativo: quem usava diretamente o HTML legado em `/` precisa migrar para o app React. Clientes que passavam `workspace_id` diferente do padrão precisam declará-lo explicitamente.
- Adiado com registro: a chave composta `(workspace_id, profile_id)` do perfil da empresa/ledger e o filtro por workspace no barramento SSE continuam em aberto (itens S3/S4 do checklist) porque exigem mudança de schema e de contrato de eventos.

## Alternativas consideradas

- Manter o HTML legado com aviso de depreciação — rejeitado: duplicava fórmulas financeiras e a superfície de ataques.
- Confiar no cabeçalho `x-local-role` — rejeitado: é controlado pelo cliente.
- Aplicar mascaramento só no React — rejeitado: viola a regra de mascarar no payload.
