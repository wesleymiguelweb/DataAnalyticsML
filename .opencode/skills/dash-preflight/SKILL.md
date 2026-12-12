---
name: dash-preflight
description: Executa o protocolo obrigatório do Dash Analytics antes de qualquer alteração de código (leitura da spec, inspeção do repo/Git, plano curto, Context7 para bibliotecas e escopo mínimo). Use no início de toda tarefa neste projeto, antes de editar arquivos.
---

# Dash Preflight

Protocolo de abertura de tarefa neste repositório. Complementa o `AGENTS.md` §2 — em caso de conflito, pare e proponha ADR em vez de inventar regra.

## Antes de editar

1. **Leia, nesta ordem** (o que existir): `README.md`, `docs/SPEC.md`, `AGENTS.md`, `docs/MCP.md`, `docs/TECHNICAL_RESOURCES.md`. Para dataset/tela, leia também `docs/contracts/<dataset>.md` correspondente.
2. **Inspecione o estado real**: `git status --short`, `git log --oneline -5`, dependências/scripts (`pyproject.toml`, `package.json`), testes e migrations afetados. Não reverta trabalho não commitado do usuário sem entender.
3. **Biblioteca/framework novo ou API incerta**: consulte o Context7 (`resolve-library-id` → `query-docs`, um tópico por vez) e a documentação oficial. Para o Mercado Livre, a fonte é a documentação oficial atual — nunca memória.
4. **Apresente um plano curto**: arquivos afetados, comportamento esperado e testes. Tarefa pequena pode ter plano de uma frase, mas a inspeção não é opcional.

## Limites que valem desde o minuto zero

- Entregas **pequenas e verificáveis**; nada de “sistema completo” de uma vez nem refatoração não relacionada no mesmo diff.
- Modo sem vínculo é obrigatório: planilhas funcionam sem OAuth, seller ID ou credenciais. Nunca chamar a API do Mercado Livre a partir de tela/rota nem escrever na conta externa.
- Dinheiro é `Decimal`/`NUMERIC`, nunca `float`; ausente é `null`/`unavailable`, nunca zero disfarçado.
- Nunca leia, imprima ou copie `.env` real, tokens ou dados do vendedor sem necessidade estrita. Arquivos do vendedor ficam fora do Git; fixtures de teste são sintéticas/anonimizadas. Apague cópias scratch de dados reais ao terminar de verificá-las.
- Commit é **local** e só quando pedido; push sempre exige confirmação explícita do usuário.
- Não afirme que testou algo que não executou. Se um comando falhar por motivo pré-existente, diga qual e onde.

## Ao concluir

Use a skill `dash-verification` para a suíte proporcional à mudança e relate: o que foi feito, arquivos alterados, comandos executados com resultado e limitações abertas.
