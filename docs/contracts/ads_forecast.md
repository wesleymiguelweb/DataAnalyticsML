# ROAS provável no próximo ciclo

`GET /api/v1/management/ads-forecast` (`server/adsForecast.ts`). Tela: Projeção e meta. Grão: campanha, 14 dias.
Fonte: relatório de Campanhas por dia.

- Três métodos simples: repetir o último ciclo, média de dois ciclos, meio caminho entre a campanha e a conta. Vale o que menos errou.
- **Teste com origem móvel, sem sobreposição:** cada previsão usa só o passado e é comparada com o ciclo seguinte inteiro. Ciclo que
  terminou sem venda entra como tombo de 95%, em vez de sumir do erro.
- Menos de 20 testes: `insufficient_history`. Campanha com menos de 10 pedidos no ciclo: `poucos_pedidos`, sem previsão.
- `low`/`high`: faixa que cobriu 8 em cada 10 resultados. `expected`: centro dos erros, não o último ROAS.
- `goal_chance_pct`: parte dos testes em que o erro levaria ao objetivo, com (k + 1) ÷ (n + 2): nunca 0% nem 100%.
- `profit_chance_pct`: o mesmo contra o ROAS de equilíbrio; nulo sem custo ou imposto.
- `warning`: data comercial em um dos ciclos e não no outro. A previsão **não** corrige isso.

Receita da conta em 14 dias não é prevista aqui: no teste com dados reais o erro passou de 45%.
