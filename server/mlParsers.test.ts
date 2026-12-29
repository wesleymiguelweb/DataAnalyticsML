import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import {
  MAX_COLUMNS,
  assertSafeReportBuffer,
  hasZipSignature,
  inspectZipEntries,
  parseMlDate,
  parseMlNumber,
  parseMlReport,
  parsePercentPoints,
} from './mlParsers'

const SAMPLES_DIR = path.resolve(process.cwd(), 'legacy', 'sample_data')

async function loadSample(name: string): Promise<Buffer> {
  return fs.readFile(path.join(SAMPLES_DIR, name))
}

test('parseMlNumber handles PT-BR, EN, $, R$, US$, BRL, ARS and negative formats', () => {
  assert.equal(parseMlNumber('R$ 1.234,56'), 1234.56)
  assert.equal(parseMlNumber('$ 1.234,56'), 1234.56)
  assert.equal(parseMlNumber('US$ 99.90'), 99.9)
  assert.equal(parseMlNumber('-$ 50,00'), -50)
  assert.equal(parseMlNumber('-R$ 120,35'), -120.35)
  assert.equal(parseMlNumber('($ 45,10)'), -45.1)
  assert.equal(parseMlNumber('BRL 12.345,67'), 12345.67)
  assert.equal(parseMlNumber('R$ 4.287'), 4287)
  assert.equal(parseMlNumber('1.374'), 1374)
  assert.equal(parseMlNumber('ARS 999.50'), 999.5)
  assert.equal(parseMlNumber('3,22%'), 3.22)
  assert.equal(parseMlNumber('-'), null)
  assert.equal(parseMlNumber('—'), null)
  assert.equal(parseMlNumber('#DIV/0!'), null)
  assert.equal(parseMlNumber({ formula: 'SUM(A1:A5)', sharedFormula: 'A1' }), null)
  assert.equal(parseMlNumber({ formula: '10+5', result: 15 }), 15)
  assert.equal(parseMlNumber({ richText: [{ text: 'R$ 250,00' }] }), 250)
})

test('parsePercentPoints converts Excel 0..1 percent-formatted cells and keeps string points', () => {
  assert.equal(parsePercentPoints('3,22%'), 3.22)
  assert.equal(parsePercentPoints('12.5%', false), 12.5)
  assert.equal(parsePercentPoints(0.0322, true), 3.22)
  assert.equal(parsePercentPoints(0.03, true), 3)
  assert.equal(parsePercentPoints(0.654, true), 65.4)
  assert.equal(parsePercentPoints(12.5, false), 12.5)
})

test('parseMlDate parses ISO, DD/MM/YYYY, PT-BR short/extended dates and Excel serials', () => {
  assert.equal(parseMlDate('2026-11-24T13:47:00.000Z'), '2026-11-24')
  assert.equal(parseMlDate('24/11/2026'), '2026-11-24')
  assert.equal(parseMlDate('24-ago-2026'), '2026-08-24')
  assert.equal(parseMlDate('3 de dezembro de 2026 13:47 hs.'), '2026-12-03')
  // Excel serial 46350 = 2026-11-24
  assert.equal(parseMlDate(46350), '2026-11-24')
  assert.equal(parseMlDate('invalido'), null)
})

test('Real ML sample: ads_por_anuncio.xlsx parses with 100% numeric reconciliation', async () => {
  const buf = await loadSample('ads_por_anuncio.xlsx')
  const res = await parseMlReport(buf, 'ads_por_anuncio.xlsx')
  assert.equal(res.detected, 'ml_ads')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_read, 4611)
  assert.equal(res.rows_valid, 2148)
  assert.equal(res.preview_stats.spend, '7210.43')
  assert.equal(res.preview_stats.attributed_revenue, '113898.63')
  assert.deepEqual(res.period, { from: '2026-11-01', to: '2026-11-30' })
})

test('Real ML sample: campanhas_por_espaco.xlsx merges without false quarantines and exact sums', async () => {
  const buf = await loadSample('campanhas_por_espaco.xlsx')
  const res = await parseMlReport(buf, 'campanhas_por_espaco.xlsx')
  assert.equal(res.detected, 'ml_campaigns')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_read, 671)
  assert.equal(res.rows_valid, 661)
  assert.equal(res.preview_stats.spend, '14861.43')
  assert.equal(res.preview_stats.attributed_revenue, '297570.95')
})

test('Real ML sample: desempenho_produtos_diario.xlsx & mensal.xlsx reconcile 100% with 0 quarantines', async () => {
  const dailyBuf = await loadSample('desempenho_produtos_diario.xlsx')
  const daily = await parseMlReport(dailyBuf, 'desempenho_produtos_diario.xlsx')
  assert.equal(daily.detected, 'ml_traffic')
  assert.equal(daily.traffic_grain, 'day')
  assert.equal(daily.rows_quarantined, 0)
  assert.equal(daily.rows_valid, 16)
  assert.equal(daily.preview_stats.visits_unique, '35853')
  assert.equal(daily.preview_stats.sales_count, '967')
  assert.equal(daily.preview_stats.gross, '132149.27')

  const monthlyBuf = await loadSample('desempenho_produtos_mensal.xlsx')
  const monthly = await parseMlReport(monthlyBuf, 'desempenho_produtos_mensal.xlsx')
  assert.equal(monthly.detected, 'ml_traffic')
  assert.equal(monthly.traffic_grain, 'month')
  assert.equal(monthly.rows_quarantined, 0)
  assert.equal(monthly.rows_valid, 11)
  assert.equal(monthly.preview_stats.gross, '3187514.43')
})

test('Real ML sample: desempenho_publicacoes.xlsx & ano.xlsx reconcile 100% and scale % cells properly', async () => {
  const buf = await loadSample('desempenho_publicacoes.xlsx')
  const res = await parseMlReport(buf, 'desempenho_publicacoes.xlsx')
  assert.equal(res.detected, 'ml_listing_performance')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_valid, 5111)
  assert.equal(res.preview_stats.visits_unique, '76097')
  assert.equal(res.preview_stats.sales_count, '1942')
  assert.equal(res.preview_stats.gross, '248979.00')
  const nonNullConv = (res.listing_perf_rows ?? []).filter((r) => (r.conversion_sales_pct ?? 0) > 0)
  assert.ok(nonNullConv.length > 0)
  const maxConv = Math.max(...nonNullConv.map((r) => r.conversion_sales_pct ?? 0))
  assert.ok(maxConv >= 1, `Expected percentage points >= 1, got max ${maxConv}`)

  const yrBuf = await loadSample('desempenho_publicacoes_ano.xlsx')
  const yr = await parseMlReport(yrBuf, 'desempenho_publicacoes_ano.xlsx')
  assert.equal(yr.detected, 'ml_listing_performance')
  assert.equal(yr.rows_quarantined, 0)
  assert.equal(yr.rows_valid, 8120)
  // A coluna soma 944.169, mas repete a visita do anúncio em cada variação; por anúncio são 886.353.
  assert.equal(yr.preview_stats.visits_unique, '886353')
  // Soma da coluna do arquivo, linha a linha (variações sem nome também contam).
  assert.equal(yr.preview_stats.sales_count, '26306')
  assert.equal(yr.preview_stats.gross, '3109916.00')
})

test('Real ML sample: evolucao_negocio.xlsx parses all 3 sheets accurately, excludes SUBTOTAL formula, scales % rates', async () => {
  const buf = await loadSample('evolucao_negocio.xlsx')
  const res = await parseMlReport(buf, 'evolucao_negocio.xlsx')
  assert.equal(res.detected, 'ml_business_evolution')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.preview_stats.months, 11)
  assert.equal(res.preview_stats.price_bands, 4) // 4 real bands, SUBTOTAL excluded!
  assert.equal(res.preview_stats.buyer_types, 2)

  const bizRows = res.business_rows ?? []
  const months = bizRows.filter((r) => r.row_kind === 'month')
  const bands = bizRows.filter((r) => r.row_kind === 'price_band')
  const buyerTypes = bizRows.filter((r) => r.row_kind === 'buyer_type')

  assert.equal(months.length, 11)
  assert.equal(bands.length, 4)
  assert.equal(buyerTypes.length, 2)

  for (const r of bizRows) {
    assert.ok(!r.label.includes('[object Object]'), `Invalid label found: ${r.label}`)
  }

  const totalGross = months.reduce((s, m) => s + (m.gross ?? 0), 0)
  assert.equal(totalGross, 3187613)
  // Sample evolucao_negocio.xlsx omits cancellations and returns across all months (silent 0s nullified)
  assert.ok(months.every((m) => m.canceled_value === null && m.returned_value === null))

  const nov = months.find((m) => m.label === '2026-11')
  assert.ok(nov)
  assert.equal(nov.gross, 244576)
  assert.ok((nov.conversion_pct ?? 0) > 1 && (nov.conversion_pct ?? 0) < 25)
  const btSum = buyerTypes.reduce((s, b) => s + (b.sales_share_pct ?? 0), 0)
  assert.ok(Math.abs(btSum - 100) <= 1, `Expected buyer type share sum ~100%, got ${btSum}`)
})

test('Real ML sample: vendas_por_publicidade.xlsx parses with 0 quarantines and exact revenue', async () => {
  const buf = await loadSample('vendas_por_publicidade.xlsx')
  const res = await parseMlReport(buf, 'vendas_por_publicidade.xlsx')
  assert.equal(res.detected, 'ml_ads_sales')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_valid, 241)
  assert.equal(res.preview_stats.attributed_revenue, '69013.43')
})

test('Real ML samples: modelo_promocoes_rentabilidade.xlsx & topVendas parse cleanly', async () => {
  const promoBuf = await loadSample('modelo_promocoes_rentabilidade.xlsx')
  const promo = await parseMlReport(promoBuf, 'modelo_promocoes_rentabilidade.xlsx')
  assert.equal(promo.detected, 'ml_promo_recommendations')
  assert.equal(promo.rows_quarantined, 0)
  assert.ok(promo.rows_valid > 0)
  assert.ok((promo.promo_rec_rows ?? []).every((r) => r.item_id.startsWith('MLB')))

  const erpBuf = await loadSample('topVendas-30-11-2026-17-22.xlsx')
  const erp = await parseMlReport(erpBuf, 'topVendas-30-11-2026-17-22.xlsx')
  assert.equal(erp.detected, 'ml_top_sales')
  assert.equal(erp.rows_quarantined, 0)
  assert.ok(erp.rows_valid > 0)
  assert.equal(erp.period?.from, '2026-11-30')
  assert.ok((erp.top_sales_rows ?? []).length > 0)
})

test('Synthetic Vendas BR (.xlsx): reconciles Bruto ML, Canceladas, Devolvidas, Líquido, packs to the cent & ignores PII', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Vendas BR')
  ws.addRow(['Exportação de vendas'])
  ws.addRow([])
  ws.addRow([
    'N.º de venda',
    'Data de venda',
    'Estado',
    'Descrição do status',
    'Pacote de diversos produtos',
    'Unidades',
    'Receita por produtos (BRL)',
    'Receita por acréscimo no preço (taxa de parcelamento)',
    'Taxa de parcelamento equivalente',
    'Tarifa de venda e impostos (BRL)',
    'Receita por envio (BRL)',
    'Tarifas de envio (BRL)',
    'Custo de envio com base nas medidas e peso declarados',
    'Custo por diferenças nas medidas e peso do pacote',
    'Descontos e bônus',
    'Cancelamentos e reembolsos (BRL)',
    'Total (BRL)',
    'Venda por publicidade',
    'SKU',
    '# de anúncio',
    'Título do anúncio',
    'Variação',
    'Preço unitário de venda do anúncio (BRL)',
    'Tipo de anúncio',
    // PII columns that must NEVER be read
    'Comprador',
    'CPF/CNPJ',
    'Endereço',
    'Código de rastreamento',
  ])

  // 1. Delivered single order with $ string formatting
  ws.addRow([
    '200001001', '10 de novembro de 2026 10:15 hs.', 'Entregue', 'Entregue', '',
    2, 'R$ 200,00', null, null, '-R$ 32,00', null, '-R$ 18,50', null, null, null, null, 'R$ 149,50',
    'Sim', 'SKU-A', 'MLB1001', 'Produto A', 'Preto', '$ 100,00', 'Premium',
    'João da Silva', '123.456.789-00', 'Rua Teste 10', 'BR123456',
  ])

  // 2. Cancelled order
  ws.addRow([
    '200001002', '11/11/2026', 'Cancelada', 'Cancelada pelo comprador', '',
    1, 'R$ 150,00', null, null, null, null, null, null, null, null, '-$ 150,00', 'R$ 0,00',
    'Não', 'SKU-B', 'MLB1002', 'Produto B', 'Branco', 'R$ 150,00', 'Clássico',
    'Maria Oliveira', '999.888.777-66', 'Av Brasil 20', 'BR999999',
  ])

  // 3. Returned order
  ws.addRow([
    '200001003', '12/11/2026', 'Devolvida', 'Devolução concluída', '',
    1, '$ 80,00', null, null, '-$ 12,80', null, '-$ 14,20', null, null, null, '-$ 80,00', '-$ 27,00',
    'Não', 'SKU-C', 'MLB1003', 'Produto C', '', '$ 80,00', 'Clássico',
    'Pedro Souza', '111.222.333-44', 'Rua C 30', 'BR777777',
  ])

  // 4. Multi-product pack of 3 items with non-divisible total 100.00 to verify exact-cent reconciliation
  ws.addRow([
    '200001004', '15/11/2026', 'Entregue', 'Pacote de 3 produtos', 'Pacote de diversos produtos',
    3, 'R$ 100,00', null, null, '-R$ 16,00', null, '-R$ 15,00', null, null, null, null, 'R$ 69,00',
    'Sim', '', '', '', '', '', '',
    'Ana Lima', '222.333.444-55', 'Rua D 40', 'BR555555',
  ])
  ws.addRow([
    '200001004', '15/11/2026', 'Entregue', 'Entregue', 'Pacote de diversos produtos',
    1, null, null, null, null, null, null, null, null, null, null, null,
    'Sim', 'SKU-P1', 'MLB2001', 'Item Pack 1', '', 'R$ 33,33', 'Premium',
    'Ana Lima', '222.333.444-55', 'Rua D 40', 'BR555555',
  ])
  ws.addRow([
    '200001004', '15/11/2026', 'Entregue', 'Entregue', 'Pacote de diversos produtos',
    1, null, null, null, null, null, null, null, null, null, null, null,
    'Sim', 'SKU-P2', 'MLB2002', 'Item Pack 2', '', 'R$ 33,33', 'Premium',
    'Ana Lima', '222.333.444-55', 'Rua D 40', 'BR555555',
  ])
  ws.addRow([
    '200001004', '15/11/2026', 'Entregue', 'Entregue', 'Pacote de diversos produtos',
    1, null, null, null, null, null, null, null, null, null, null, null,
    'Sim', 'SKU-P3', 'MLB2003', 'Item Pack 3', '', 'R$ 33,33', 'Premium',
    'Ana Lima', '222.333.444-55', 'Rua D 40', 'BR555555',
  ])

  const buffer = Buffer.from(await wb.xlsx.writeBuffer())
  const res = await parseMlReport(buffer, '20261115_Vendas_BR.xlsx')
  assert.equal(res.detected, 'ml_sales')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_valid, 6) // 3 single orders + 3 pack children

  const lines = res.sales_lines ?? []
  const delivered = lines.filter((l) => l.status_norm === 'entregue')
  const cancelled = lines.filter((l) => l.status_norm === 'cancelada')
  const returned = lines.filter((l) => l.status_norm === 'devolvida')
  const packChildren = lines.filter((l) => l.order_number === '200001004')

  assert.equal(delivered.length, 4)
  assert.equal(cancelled.length, 1)
  assert.equal(returned.length, 1)
  assert.equal(packChildren.length, 3)

  // Pack cent-exact reconciliation
  const packAmtSum = Math.round(packChildren.reduce((s, l) => s + (l.line_amount ?? 0), 0) * 100) / 100
  const packTotalSum = Math.round(packChildren.reduce((s, l) => s + (l.ml_total ?? 0), 0) * 100) / 100
  assert.equal(packAmtSum, 100)
  assert.equal(packTotalSum, 69)

  // Overall gross = 200 + 150 + 80 + 100 = 530.00
  assert.equal(res.preview_stats.gross_revenue, '530.00')
  assert.equal(res.preview_stats.orders, 4)
  assert.equal(res.preview_stats.packs, 1)
  assert.equal(res.preview_stats.pack_items, 3)

  // Verify zero PII leaked onto any SalesLine
  const serialized = JSON.stringify(lines)
  assert.ok(!serialized.includes('João da Silva'))
  assert.ok(!serialized.includes('123.456.789-00'))
  assert.ok(!serialized.includes('BR123456'))
})

test('Synthetic ml_campaign_summary (.xlsx with Excel % numFmt) scales impression shares accurately', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Campanhas')
  ws.addRow([
    'Nome', 'Status', 'Orçamento diário', 'ROAS objetivo', 'Desde', 'Até',
    'Impressões', '% de impressões ganhas', '% de impressões perdidas por orçamento',
    '% de impressões perdidas por classificação', '% de impressões ganhas nos primeiros resultados',
    'Cliques', 'Receita', 'Investimento', 'Vendas atribuídas',
  ])
  const r2 = ws.addRow([
    'Campanha Alpha', 'Ativa', 'R$ 150,00', 12.5, '2026-11-01', '2026-11-07',
    10000, 0.55, 0.25, 0.20, 0.30, 400, '$ 5.000,00', '$ 250,00', 25,
  ])
  for (const colIdx of [8, 9, 10, 11]) {
    r2.getCell(colIdx).numFmt = '0.0%'
  }
  const buffer = Buffer.from(await wb.xlsx.writeBuffer())
  const res = await parseMlReport(buffer, 'report-campaign_summary.xlsx')
  assert.equal(res.detected, 'ml_campaign_summary')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_valid, 1)
  const row = res.campaign_summary_rows?.[0]
  assert.ok(row)
  assert.equal(row.daily_budget, 150)
  assert.equal(row.revenue, 5000)
  assert.equal(row.spend, 250)
  assert.equal(row.share_won, 55)
  assert.equal(row.share_lost_budget, 25)
  assert.equal(row.share_lost_rank, 20)
  assert.equal(row.share_top_search, 30)
})

test('Semicolon-delimited PT-BR CSV ml_sales parses currency & statuses accurately', async () => {
  const csv = [
    '\uFEFFN.º de venda;Data de venda;Estado;Unidades;Receita por produtos (BRL);Tarifa de venda e impostos (BRL);Total (BRL);SKU;# de anúncio;Título do anúncio',
    '9001;10/11/2026;Entregue;2;"R$ 1.250,00";"-R$ 200,00";"R$ 1.050,00";SKU-CSV-1;MLB9001;Item CSV 1',
    '9002;11/11/2026;Cancelada;1;"$ 300,00";"R$ 0,00";"R$ 0,00";SKU-CSV-2;MLB9002;Item CSV 2',
    '9003;12/11/2026;Devolvida;1;"R$ 150,00";"-R$ 24,00";"-R$ 24,00";SKU-CSV-3;MLB9003;Item CSV 3',
  ].join('\n')
  const res = await parseMlReport(Buffer.from(csv, 'utf-8'), 'vendas_novembro.csv')
  assert.equal(res.detected, 'ml_sales')
  assert.equal(res.rows_quarantined, 0)
  assert.equal(res.rows_valid, 3)
  assert.equal(res.preview_stats.gross_revenue, '1700.00')
  assert.equal(res.sales_lines?.[0]?.line_amount, 1250)
  assert.equal(res.sales_lines?.[0]?.sale_fee, 200)
  assert.equal(res.sales_lines?.[1]?.status_norm, 'cancelada')
  assert.equal(res.sales_lines?.[2]?.status_norm, 'devolvida')
})

test('Synthetic ml_business_evolution captures non-zero cancellations & returns cleanly', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Negócio')
  ws.addRow(['Métricas de negócio de 1 de outubro de 2026 até 30 de novembro de 2026.'])
  ws.addRow([
    'Mês', 'Visitas', 'Compradores únicos', 'Novos compradores', 'Compradores existentes',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão',
    'Valor médio por venda', 'Quantidade de vendas canceladas', 'Valor de vendas canceladas',
    'Quantidade de vendas devolvidas', 'Valor de vendas devolvidas',
  ])
  const oct = ws.addRow(['Outubro', 10000, 300, 270, 30, 320, 400, '$ 32.000,00', 0.032, '$ 100,00', 12, '$ 1.200,00', 5, '$ 500,00'])
  oct.getCell(9).numFmt = '0.00%'
  const nov = ws.addRow(['Novembro', 12000, 360, 320, 40, 390, 480, '$ 39.000,00', 0.0325, '$ 100,00', 15, '$ 1.500,00', 8, '$ 800,00'])
  nov.getCell(9).numFmt = '0.00%'
  const res = await parseMlReport(Buffer.from(await wb.xlsx.writeBuffer()), 'evolucao.xlsx')
  assert.equal(res.detected, 'ml_business_evolution')
  const months = (res.business_rows ?? []).filter((r) => r.row_kind === 'month')
  assert.equal(months.length, 2)
  assert.equal(months[0].canceled_count, 12)
  assert.equal(months[0].canceled_value, 1200)
  assert.equal(months[0].returned_count, 5)
  assert.equal(months[0].returned_value, 500)
  assert.equal(months[0].conversion_pct, 3.2)
  assert.equal(months[1].canceled_value, 1500)
  assert.equal(months[1].returned_value, 800)
  assert.equal(months[1].conversion_pct, 3.25)
})

test('Synthetic ml_business_evolution nullifies only zeroed months in a mixed workbook', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Negócio')
  ws.addRow(['Métricas de negócio de 1 de outubro de 2026 até 30 de novembro de 2026.'])
  ws.addRow([
    'Mês', 'Visitas', 'Compradores únicos', 'Novos compradores', 'Compradores existentes',
    'Quantidade de vendas', 'Unidades vendidas', 'Vendas brutas', 'Conversão',
    'Valor médio por venda', 'Quantidade de vendas canceladas', 'Valor de vendas canceladas',
    'Quantidade de vendas devolvidas', 'Valor de vendas devolvidas',
  ])
  const oct = ws.addRow(['Outubro', 10000, 300, 270, 30, 320, 400, '$ 32.000,00', 0.032, '$ 100,00', 12, '$ 1.200,00', 5, '$ 500,00'])
  oct.getCell(9).numFmt = '0.00%'
  const nov = ws.addRow(['Novembro', 12000, 360, 320, 40, 390, 480, '$ 39.000,00', 0.0325, '$ 100,00', 0, '$ 0,00', 0, '$ 0,00'])
  nov.getCell(9).numFmt = '0.00%'
  const res = await parseMlReport(Buffer.from(await wb.xlsx.writeBuffer()), 'evolucao-mista.xlsx')
  assert.equal(res.detected, 'ml_business_evolution')
  const months = (res.business_rows ?? []).filter((r) => r.row_kind === 'month')
  assert.equal(months.length, 2)
  assert.equal(months[0].canceled_count, 12)
  assert.equal(months[0].canceled_value, 1200)
  assert.equal(months[0].returned_count, 5)
  assert.equal(months[0].returned_value, 500)
  assert.equal(months[1].canceled_count, null)
  assert.equal(months[1].canceled_value, null)
  assert.equal(months[1].returned_count, null)
  assert.equal(months[1].returned_value, null)
})

test('entrada: conteúdo decide o formato (magic bytes, macros e CSV binário)', async () => {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('S').addRow(['a', 'b'])
  const xlsx = Buffer.from(await wb.xlsx.writeBuffer())
  assert.equal(hasZipSignature(xlsx), true)
  assert.equal(hasZipSignature(Buffer.from('Nº de venda;Data\n1;2026-11-01')), false)
  assert.doesNotThrow(() => assertSafeReportBuffer(xlsx, 'ok.xlsx'))
  assert.throws(() => assertSafeReportBuffer(Buffer.from('texto puro'), 'falso.xlsx'), /não é uma planilha XLSX válida/)
  assert.throws(() => assertSafeReportBuffer(xlsx, 'planilha.csv'), /não um CSV/)
  assert.throws(() => assertSafeReportBuffer(Buffer.from([0x61, 0x00, 0x62]), 'binario.csv'), /bytes binários/)

  const zipped = inspectZipEntries(xlsx)
  assert.equal(zipped.hasMacros, false)
  assert.ok(zipped.entries.length > 0)

  // ZIP mínimo com entrada vbaProject.bin declara macro sem descompactar.
  const name = Buffer.from('xl/vbaProject.bin')
  const local = Buffer.alloc(30 + name.length + 4)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(name.length, 26)
  local.writeUInt32LE(4, 18)
  local.writeUInt32LE(4, 22)
  name.copy(local, 30)
  assert.throws(() => assertSafeReportBuffer(local, 'com-macro.xlsm'), /macros\/VBA/)
  assert.equal(MAX_COLUMNS, 256)
})
