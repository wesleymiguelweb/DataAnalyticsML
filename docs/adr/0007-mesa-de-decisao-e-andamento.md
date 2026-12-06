# ADR 0007 — Mesa de decisão derivada e andamento persistido

**Status:** Aceito em 06/12/2026
**Contexto:** tela Hoje, `GET /api/v1/analytics/admin-overview` e fluxo operacional por competência.

## Contexto

A tela inicial precisava responder "o que merece atenção, quanto está em jogo e qual dado falta" sem duplicar cálculos já existentes na DRE por pedido e no cockpit. Era necessário separar três coisas que costumam se misturar:

1. o **fato** apurado (receita, CMV, tarifa, frete, imposto, Ads);
2. a **decisão** sugerida a partir da lacuna ou do desvio;
3. o **andamento** dessa decisão (aberta, concluída ou ignorada) ao longo do período.

Persistir decisões como fatos financeiros criaria uma segunda fonte de verdade e permitiria que uma sugestão antiga sobrevivesse a uma correção de custo. Não persistir andamento nenhum faria o administrador revisar a mesma pendência todos os dias.

## Decisão

1. **A fila é derivada, não persistida.** `admin_overview.py` recebe a DRE por pedido e o cockpit já calculados e emite decisões com `id` estável, severidade, evidência, ação e impacto. O impacto é sempre uma **base declarada** (receita exposta, gasto acima do teto ou contribuição), nunca promessa de ganho.
2. **Só o andamento é persistido.** A tabela `decision_status` guarda `(workspace_id, profile_id, period_key, decision_id)` com `open`, `done` ou `ignored`, nota opcional, autor e timestamp. O período é derivado dos fatos exibidos; a mesma decisão em outro período começa aberta.
3. **Resolver não apaga a decisão.** Concluídas e ignoradas saem da contagem de pendências abertas, ficam registradas com data e podem ser reabertas. A decisão continua sendo recalculada se os fatos mudarem.
4. **A mesa não escreve no marketplace.** Nenhuma ação altera campanha, preço, estoque ou orçamento. O botão leva ao módulo onde o dado é corrigido; a escrita externa continua fora do escopo.
5. **Caixa realizado exige liquidação.** Sem `payment_release_date` e `payment_net_amount` ligados ao pedido, o bloco de caixa permanece `unavailable`. O fluxo exibido é operacional por competência e está rotulado como tal.
6. **A interface não recalcula.** O React filtra a fila por status, apresenta o impacto e envia a mudança de andamento; os valores continuam vindo do backend, em string decimal.

## Consequências

- Positivo: uma única fonte para os números; o andamento sobrevive à recarga sem fingir que a pendência foi resolvida; decisões novas podem ser adicionadas sem migração de dados; o histórico de conclusão ajuda a comparar semanas.
- Negativo: uma decisão marcada como concluída não some do payload; a interface precisa filtrar. O andamento é local ao perfil/período e não sincroniza entre dispositivos sem a futura persistência hospedada.
- Adiado com registro: o **diário semanal de ajustes** (notas por campanha, presente no vídeo de referência) continua no checklist como D4. A fila de decisões não o substitui.

## Alternativas consideradas

- Persistir a decisão inteira e só atualizar por recálculo — rejeitado: cria uma segunda fonte de verdade e permite decisão órfã.
- Guardar o andamento sem período — rejeitado: uma pendência resolvida em outubro não deve aparecer resolvida em dezembro.
- Calcular a fila no React — rejeitado: duplicaria regras financeiras e ignoraria o catálogo semântico.
- Estimar o caixa pela data do pedido — rejeitado: transformaria competência em disponibilidade de dinheiro.
