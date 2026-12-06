# ADR 0008 — Diário semanal de ajustes append-only

**Status:** Aceito em 06/12/2026
**Contexto:** tela Hoje, `GET/POST /api/v1/analytics/weekly-notes` e mesa de decisão (ADR 0007).

## Contexto

O administrador precisa lembrar **o que mudou** na operação e **por quê** — ROAS objetivo, verba, preço, custo — para comparar o efeito nas semanas seguintes. A fila de decisões registra apenas o andamento de pendências derivadas dos fatos; ela não guarda a justificativa de um ajuste já executado, nem permite reconstruir a sequência de mudanças.

Se o diário fosse modelado como fato financeiro, uma anotação antiga poderia ser confundida com um valor apurado. Se fosse editável, o histórico perderia a capacidade de explicar por que o número mudou.

## Decisão

1. **Nota é declaração, não fato.** `weekly_note` guarda `workspace_id`, `profile_id`, `week_start`, `week_end`, `campaign` (opcional), `note`, `author` e `created_at`. Nenhuma nota altera receita, custo, margem ou orçamento.
2. **Append-only.** Não existe `PATCH`/`DELETE`: cada envio cria uma nova linha. Corrigir uma nota significa registrar outra, preservando a anterior.
3. **Semana ISO normalizada no servidor.** A API recebe uma data de referência e normaliza para segunda-feira; a semana termina no domingo. O cliente não define os limites por conta própria.
4. **Escopo por workspace e perfil.** A leitura filtra os dois e a rota autoriza o workspace do principal. Outro workspace/perfil não vê a nota.
5. **Sem edição retroativa silenciosa.** A interface permite navegar por semanas anteriores e registrar uma nota na semana exibida; o `created_at` mostra quando ela foi escrita. A semana em andamento é indicada como tal.
6. **A interface não calcula nada financeiro.** O formulário envia texto e campanha; listagem, semana e contagem vêm do backend.

## Consequências

- Positivo: o histórico de ajustes sobrevive à recarga e ao recálculo dos fatos; o administrador consegue explicar mudanças de número; o diário não contamina o resultado financeiro.
- Negativo: a nota é local ao perfil e não sincroniza entre dispositivos sem a futura persistência hospedada. Texto livre não é estruturado o suficiente para análise automática — permanece material de leitura.
- Adiado com registro: vincular a nota a um `analysis_run`/decisão específica e comparar automaticamente o antes/depois do indicador. O diário atual é a base factual para essa evolução, não a substitui.

## Alternativas consideradas

- Guardar o diário no `decision_status` — rejeitado: mistura andamento de pendência com justificativa de ajuste e impede mais de uma nota por semana.
- Salvar no navegador (`localStorage`) — rejeitado: não respeita workspace/perfil, desaparece com o cache e não tem autor.
- Sobrescrever a nota da semana — rejeitado: apaga a explicação original de uma mudança já feita.
