# Guia de decisão — métricas e indicadores (Dash Analytics)

Este guia traduz cada métrica/indicador em **pergunta de negócio, leitura e ação**. Serve para dashboards, exportações, MCP e revisão manual. As definições canônicas (fórmula, grão, agregação, política de nulos) vivem em `metrics/metric_catalog.yml`; este guia não substitui o catálogo, apenas o torna acionável.

## 1. Princípios de leitura (obrigatórios)

1. **Nulo ≠ zero.** `Indisponível` significa que a origem não forneceu o componente; `0` significa valor zero confirmado. Nunca interpretar ausência como zero.
2. **Razão de somas.** ACOS = Σgasto/Σreceita, CPC = Σgasto/Σcliques, CTR = Σcliques/Σimpressões. Nunca tirar média simples de percentuais diários.
3. **Percentuais em pontos percentuais.** `7.2` = 7,2%. Não multiplicar novamente ao exibir.
4. **Moeda, período e grão.** Toda decisão exige a mesma moeda, período e grão. Misturar campanha com anúncio ou dias diferentes gera dupla contagem.
5. **Estado de cobertura.** `complete_actual` (tudo presente), `partial_actual` (lacunas), `estimated` (rateio), `unavailable` (sem dado). Só `complete_actual` sustenta decisão financeira.
6. **Ads é investimento, não custo de produto.** Não incluir gasto de Ads no preço do produto; avaliar via contribuição e TACOS.
7. **Imposto da empresa substitui o do canal.** A visão Empresa usa a alíquota efetiva da empresa sobre a mesma receita líquida.

## 2. Resultado financeiro

### Receita líquida de vendas (`net_sales`)
- **Pergunta:** quanto de receita comercial, após descontos/cancelamentos/devoluções reconhecidos, a operação gerou?
- **Fórmula:** Σ `net_sales_amount` (receita bruta − descontos − devoluções reconhecidas).
- **Leitura:** base de toda análise de margem. Não equivale a recebimento/liquidação.
- **Ação:** se cair vs. período anterior, decompor por SKU/canal/status antes de reagir.
- **Alerta:** `unavailable` se faltar cobertura de vendas/ajustes.

### CMV — Custo dos produtos vendidos (`cogs`)
- **Pergunta:** quanto custou o produto vendido?
- **Fórmula:** Σ `cogs_amount` (custo unitário × quantidade), com fonte explícita (origem ou manual aprovado) e vigência.
- **Leitura:** sem CMV, nenhuma margem é confiável.
- **Ação:** se ausente, cadastrar custo por SKU com vigência (Completar dados). Não assumir custo zero.
- **Alerta:** cobertura parcial invalida contribuição.

### Contribuição antes de Ads (`contribution_before_ads`)
- **Pergunta:** quanto sobrou após COGS, tarifa, frete, imposto e descontos, **antes** de Ads?
- **Fórmula:** receita líquida − CMV − tarifa − frete − imposto − descontos − reembolsos.
- **Leitura:** margem real da operação comercial. Base do break-even de Ads.
- **Ação:** se positiva e estável, há espaço para investir em Ads. Se negativa, corrigir preço/custo antes de anunciar.
- **Alerta:** `unavailable` se faltar qualquer componente.

### Margem de contribuição antes de Ads (`contribution_margin_before_ads`)
- **Pergunta:** qual percentual da receita líquida vira contribuição?
- **Fórmula:** contribuição antes de Ads / receita líquida × 100.
- **Leitura:** saúde estrutural da operação. Independente de Ads.
- **Ação:** abaixo do guardrail configurado (Empresa), revisar preço/CMV/tarifa.
- **Alerta:** não comparar entre sites/categorias sem ajuste.

### Tarifas do canal (`sales_fees`)
- **Pergunta:** quanto o canal cobrou de tarifa sobre as vendas?
- **Leitura:** componente de custo variável; depende de faixa de preço/modalidade.
- **Ação:** se a tarifa efetiva subiu, revisar faixa de preço e modalidade (Clássico/Premium).

### Frete suportado pelo vendedor (`seller_shipping_cost`)
- **Pergunta:** quanto o vendedor pagou de frete?
- **Leitura:** custo variável sensível a peso/dimensão/modalidade.
- **Ação:** se crescer, revisar embalagem, modalidade Full e política de frete.

### Imposto do canal (`sales_taxes`)
- **Pergunta:** quanto de imposto foi declarado no relatório de vendas?
- **Leitura:** informativo. A visão Empresa substitui pelo imposto efetivo da empresa.
- **Ação:** usar apenas como controle; não somar com o imposto da empresa.

### Descontos concedidos (`sales_discounts`)
- **Pergunta:** quanto foi descontado nas vendas?
- **Leitura:** reduz receita líquida; pode ser promocional ou cupom.
- **Ação:** se alto, revisar política de desconto e impacto na margem.

### Valor bruto das linhas (`gross_item_sales`)
- **Pergunta:** quanto a origem declarou, antes de inferir descontos/cancelamentos?
- **Leitura:** controle de reconciliação; não é "vendas" do Seller Center.
- **Ação:** comparar com receita líquida para entender ajustes.

## 3. Publicidade (Ads)

### ACOS (`acos`)
- **Pergunta:** quantos centavos de cada real de receita atribuída foram gastos em Ads?
- **Fórmula:** Σgasto / Σreceita_atribuída.
- **Leitura:** eficiência da mídia paga. Menor é melhor, mas abaixo do break-even ACOS pode significar subinvestimento.
- **Ação:** se ACOS > break-even ACOS, a campanha destrói contribuição → reduzir/pausar. Se ACOS < break-even, há espaço para escalar.
- **Alerta:** não comparar entre campanhas com janelas/regras de atribuição diferentes.

### TACOS da operação (`tacos`)
- **Pergunta:** quanto do faturamento total da operação é consumido por Ads?
- **Fórmula:** Σgasto_Ads / receita_total_do_mesmo_perfil_período_moeda.
- **Leitura:** saúde da dependência de mídia. TACOS alto = operação muito dependente de Ads.
- **Ação:** se TACOS subir enquanto a receita orgânica não cresce, revisar SEO/listing e preço.
- **Alerta:** TACOS é exclusivo do perfil; nunca chamar gasto/campanha ÷ venda total de "TACOS da campanha".

### ROAS (`roas`)
- **Pergunta:** quantos reais de receita atribuída por real gasto?
- **Fórmula:** Σreceita_atribuída / Σgasto.
- **Leitura:** retorno bruto de mídia. Não é lucro (não considera COGS/tarifa/frete/imposto).
- **Ação:** usar junto com ACOS e contribuição, nunca isolado.

### CPC (`cpc`)
- **Pergunta:** custo por clique.
- **Leitura:** pressão de leilão/categoria. CPC alto com CTR baixo = anúncio pouco atrativo.
- **Ação:** revisar título/imagem/preço se CPC sobe e conversão cai.

### CTR (`ctr`)
- **Pergunta:** percentual de impressões que viraram clique.
- **Leitura:** atratividade do anúncio (título, imagem, preço).
- **Ação:** CTR baixo → testar criativo/preço; CTR alto com conversão baixa → revisar página do produto.

### ACOS de equilíbrio (`break_even_acos`)
- **Pergunta:** ACOS máximo para não destruir contribuição?
- **Fórmula:** contribuição pré-Ads atribuível / receita atribuída a Ads.
- **Leitura:** linha vermelha da mídia. ACOS real acima = prejuízo.
- **Ação:** pausar/reduzir campanhas acima do break-even; escalar as abaixo.
- **Alerta:** indisponível se faltar mapeamento de custo por SKU.

### Gasto de Ads mapeado (`allocated_ads_spend`)
- **Pergunta:** quanto do gasto de Ads está explicitamente associado a SKUs (verificado)?
- **Leitura:** cobertura do mapeamento. Resíduo não alocado permanece visível (nunca copiar custo de campanha para SKU).
- **Ação:** se cobertura incompleta, TACOS por SKU fica `estimated` ou `unavailable`.

### Contribuição após Ads (`contribution_after_ads`)
- **Pergunta:** quanto sobrou depois de subtrair Ads da contribuição?
- **Leitura:** resultado real da mídia. Só confiável com atribuição Ads↔SKU explícita e mesma janela.
- **Ação:** se negativa, a mídia está destruindo valor; revisar targeting/criativo/preço.

## 4. Estoque

### Cobertura de estoque em dias (`inventory_coverage_days`)
- **Pergunta:** em quantos dias o estoque vendável se esgota na média atual?
- **Fórmula:** estoque vendável / média diária de vendas (janela declarada).
- **Leitura:** risco de ruptura (baixo) ou capital parado (alto).
- **Ação:** abaixo do mínimo → repor; acima do máximo → promoção/liquidar; sem histórico → `insufficient_history`.
- **Alerta:** snapshot não é soma; usar último snapshot válido.

## 5. Precificação

### Preço mínimo (lucro zero)
- **Pergunta:** qual o menor preço que não gera prejuízo?
- **Fórmula:** (CMV + frete + embalagem + custo fixo alocado) / (1 − imposto − tarifa%) − tarifa fixa.
- **Leitura:** piso absoluto. Vender abaixo = prejuízo certo.
- **Ação:** nunca precificar abaixo do mínimo; usar o preço-alvo para margem desejada.

### Preço-alvo
- **Pergunta:** qual preço entrega a margem desejada?
- **Leitura:** cenário, não realizado. Não altera anúncios no MVP.
- **Ação:** comparar com concorrência (fora do escopo aqui) e ajustar manualmente.

### Markup
- **Pergunta:** multiplicador de preço sobre o custo de caixa.
- **Leitura:** diferente de margem. Markup = 1/(1 − despesas% − lucro%).
- **Ação:** usar para precificar; validar com a DRE real.

## 6. Saúde da conta (inspirado no Metrify)

### Score de saúde (`account-health`)

> **Proveniência:** `GET /api/v1/analytics/account-health`. O score é apurado no backend com cancelamento e devolução publicados; ainda não possui `metric_id` próprio no catálogo semântico. Estoque e giro aparecem como `unavailable` no cockpit até haver base importada.
- **Pergunta:** quão saudável está a operação?
- **Fórmula:** 100 − 1,5×taxa_cancelamento − 2×taxa_devolução (0–100).
- **Leitura:** Saudável (≥80), Atenção (50–79), Crítico (<50).
- **Ação:** se Crítico, revisar qualidade de anúncio, prazo de envio e atendimento.
- **Alerta:** mediação, atrasos e reclamações não estão em planilhas → score parcial.

### Taxa de cancelamento / devolução
- **Pergunta:** percentual de pedidos cancelados/devolvidos.
- **Leitura:** qualidade da operação e do anúncio.
- **Ação:** alto cancelamento → revisar estoque/descrição/prazo; alta devolução → revisar qualidade do produto.

## 7. Curva ABC

### Curva ABC por faturamento e margem
- **Pergunta:** quais SKUs concentram receita/margem?
- **Fórmula:** corte configurável (padrão 80/15/5) sobre somas no período.
- **Leitura:** classe A = prioridade de estoque/Ads; classe C = candidato a descontinuação.
- **Ação:** alocar Ads e estoque nos A; revisar C.

## 8. Quando não decidir

- Métrica `unavailable` → não decidir; completar dados.
- `partial_actual` → decidir com ressalva e expor a lacuna.
- `estimated` (rateio) → tratar como estimativa, não como fato.
- Moedas/períodos/grãos diferentes → não comparar nem somar.
- Sem histórico suficiente → `insufficient_history`, não inventar cobertura.

## 9. Checklist de decisão por tela

1. Verificar `data_as_of`, `calculated_at`, cobertura e moeda.
2. Confirmar que a métrica está `complete_actual`.
3. Comparar com período anterior e com guardrail configurado.
4. Identificar o componente que mais contribui para a variação.
5. Registrar a ação e reprocessar após a mudança.
