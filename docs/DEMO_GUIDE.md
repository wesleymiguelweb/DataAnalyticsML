# Roteiro de demonstração individual — Dash Analytics

**Duração:** 10–12 minutos · **Formato:** apresentação ao vivo (tela dividida: aplicação + pontos de fala)
**Público:** avaliação do projeto (produto, técnica e uso de IA)
**Versão:** 1.0 · **Revisão:** 25/11/2026

---

## 0. Preparação (5 minutos antes)

```powershell
# terminal 1 — backend
python -m uvicorn backend.app.main:app --reload --port 8000
# terminal 2 — frontend
npm run dev
```

- Abrir `http://localhost:5173` e conferir a faixa de contexto (período, moeda, origem, `data_as_of`, cobertura) no topo.
- Ter em mãos: um CSV de itens de pedidos e um de Product Ads (fixtures do projeto) para o fluxo de importação.
- Conferir que a base de demonstração carrega na Visão geral (origem `demo_seed`).

## 1. Roteiro por bloco

### Bloco 1 — Contexto e problema (1:30)
**Mostrar:** Visão geral com dados de demonstração.
**Fala:**
- "Vendedor do Mercado Livre decide com dados espalhados em planilhas. Este sistema mostra como uma aplicação web pode exibir informações e consultas a partir de diversas bases de dados **de modo inteligente** — cada número diz de onde veio."
- Apontar a faixa de contexto: período, moeda, origem, data de captura, cobertura.
- Mostrar um KPI com tooltip: "Receita líquida — soma declarada, não é receita conciliada" (linguagem honesta).

### Bloco 2 — Importar dados sem conexão com a conta (2:30)
**Mostrar:** tela **Importar dados** → seleção de CSV → mapeamento → validação → publicação.
**Fala:**
- "Modo sem vínculo: nenhuma chamada à API do Mercado Livre, o arquivo original nunca é alterado."
- Destacar: preview com colunas pessoais redigidas, erros por linha, reconciliação de totais, hash + manifesto no lote publicado, opção de rollback.
- "Dado publicado é separado de análise manual — não se somam fontes diferentes."

### Bloco 3 — Orçamento e Ads: do envelope ao gasto (2:30)
**Mostrar:** tela **Orçamento** → criar envelope → plano → alocação campanha → subalocação anúncio → registrar gasto → ledger.
**Fala:**
- "Alocação não é despesa: só o gasto efetivo registra consumo."
- Mostrar invariantes: tentar alocar acima do envelope → recusa (409) com explicação; transferência de verba já gasta → bloqueada.
- Abrir o ledger: append-only, com autor e chave idempotente.
- Mostrar reconciliação: gasto interno × gasto nativo comparados, nunca somados; resíduo não alocado visível.

### Bloco 4 — Central de SKUs e margem (2:00)
**Mostrar:** **Central de SKUs** → busca → detalhe de um SKU.
**Fala:**
- Ponte de contribuição: receita líquida → COGS → embalagem → tarifas → frete → impostos → contribuição pré-Ads → gasto em Ads → contribuição pós-Ads.
- `break_even_spend`: quanto a mídia pode gastar antes de consumir a contribuição.
- "Custo ausente fica ausente — não vira zero." (demonstrar com um SKU sem COGS, se houver.)

### Bloco 5 — Análises e diagnóstico (1:30)
**Mostrar:** **Análises** → executar análise → desvios/Pareto (frete, devoluções, Ads, concentração).
**Fala:**
- Quatro tipos: descritiva, exploratória, diagnóstica, preditiva — com fingerprint para reproduzir a execução.
- Preditiva com base insuficiente devolve "histórico insuficiente" em vez de número inventado.

### Bloco 6 — Empresa, DRE e precificação (1:00)
**Mostrar:** **Empresa** → perfil (regime, alíquota, custo fixo) → DRE → simulador de preço.
**Fala:**
- "O imposto efetivo da empresa substitui o imposto do canal — nunca os dois somados."
- Markup e preço simulado com premissas visíveis; simulação é cenário, não realizado.

### Bloco 7 — Segurança, privacidade e rastreabilidade (1:00)
**Mostrar:** **Administração** (auditoria, backup/restore, quarentena) + modo privacidade.
**Fala:**
- "Nada sai da máquina no modo sem vínculo; dados sensíveis são mascarados no servidor; toda mutação tem autor e horário."
- Exportações carregam manifesto de filtros, versões, cobertura e fórmulas.

### Bloco 8 — Evidências de IA e como o projeto foi produzido (1:00)
**Mostrar:** `docs/AI_USAGE_EVIDENCE.md` + `PRD_SPEC.md`/`TECH_SPEC.md`/`TASKS_SPEC.md`.
**Fala:**
- Produção assistida por IA com método spec-first: regras fixas do agente (`AGENTS.md`), especificação canônica (`docs/00`–`08`), decisões em ADRs, catálogos semânticos como fonte única e portões de verificação.
- Números (12/12/2026): 1.035 testes de backend e 228 de frontend, build OK, 4 validadores de catálogo — todos com comando executado e registrado.

## 2. Perguntas prováveis e respostas

| Pergunta | Resposta |
|---|---|
| "É tempo real / conecta na conta?" | Hoje é modo sem vínculo: você importa planilhas. OAuth é opcional e futuro, somente leitura. |
| "Meus dados saem da máquina?" | Não no modo sem vínculo. Backend local, SQLite local, nenhuma chamada externa no fluxo de importação. |
| "Por que esse número e não outro?" | Toda leitura declara fórmula, fonte, período e cobertura; tooltip e exportação mostram a composição. |
| "E se faltar dado?" | Vira "Indisponível/Parcial" com motivo — nunca zero. Ex.: TACOS fica indisponível sem receita total da conta. |
| "Dá lucro?" | O sistema mostra contribuição gerencial e limites declarados; não é lucro contábil nem apuração fiscal. |
| "Por que não soma imposto do canal e o da empresa?" | Regra de domínio: o imposto efetivo da empresa substitui o do canal (evita dupla contagem). |
| "Como sei que posso confiar no cálculo?" | Catálogo semântico versionado + 1.035 testes de backend e 228 de frontend + validação de paridade **parcial** (API/Python na fixture de referência) e prova de fidelidade CSV/XLSX; SQL/DAX são alvo, não executados. |
| "Qual o próximo passo?" | `TASKS_SPEC.md`: P0 praticidade de consulta → P1/P2 pipeline e Ads → P3 auditoria → P4 OAuth → P5/P6 visualizações e MCP. |

## 3. Guardrails de fala (não afirmar)

- ❌ "Sincroniza em tempo real com o Mercado Livre" → ✅ "Importação local com data de captura declarada."
- ❌ "Mostra o lucro do negócio" → ✅ "Mostra contribuição gerencial com componentes declarados."
- ❌ "Previsão de demanda precisa" → ✅ "Previsão com validação temporal e aviso de histórico insuficiente."
- ❌ "Dados completos" → ✅ "Cobertura declarada: o que está confirmado, parcial, estimado ou ausente."
- ❌ "Rateia o gasto da campanha nos anúncios" → ✅ "Rateio só quando explícito, versionado e marcado como estimativa."

## 4. Checklist de saída da demo

- [ ] As 5 perguntas da rotina respondidas em ≤ 3 cliques (FR-UX-1).
- [ ] Nenhum número exibido sem origem/cobertura na tela.
- [ ] Nenhum ausente convertido em zero durante a apresentação.
- [ ] `python -m pytest -q` e `npm run build` limpos na máquina de demonstração.
- [ ] `docs/AI_USAGE_EVIDENCE.md` aberto para a parte de evidências de IA.
