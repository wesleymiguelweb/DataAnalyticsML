# Relatórios de publicidade para baixar (`GET /api/v1/data/ads-exports`)

O Mercado Ads limita cada exportação a 90 dias. Código: `server/adsExports.ts`. Tela: Dados › Qualidade dos dados.

- Histórico buscado: até 365 dias antes de ontem, sem passar do início da base de vendas.
- `windows`: dias que faltam, da mais nova para a mais velha, até 90 dias cada, sem repetir dia importado. Menos de 14 dias novos esperam a próxima exportação.
- `recent`: a janela termina dentro dos últimos 90 dias. As outras dependem de o Mercado Ads aceitar datas antigas, o que o app não tem como saber.
- `export_by`: último dia importado + 83. Se só os últimos 90 dias estiverem disponíveis, depois de mais 7 dias começa a perda.
- Detalhe: Campanhas e Campanhas por espaço por dia; Anúncios patrocinados por mês (cada mês é um teste em [`brand_allocation.md`](brand_allocation.md)).
- Junção dos arquivos e sobreposição: [`ads_periods.md`](ads_periods.md).
