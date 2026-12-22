import test from 'node:test'
import assert from 'node:assert/strict'
import { classifySaleStatus, parseMlReport, type ParsedReport } from './mlParsers'
import { MlStore } from './mlStore'

// Dados sintéticos no layout do "Ventas BR" (Seller Center em espanhol): CSV Windows-1252, título acima do cabeçalho.
const HEADER = [
  '# de venta', 'Fecha de venta', 'Estado', 'Descripción del estado', 'Paquete de varios productos', 'Unidades',
  'Ingresos por productos (BRL)', 'Ingreso por el interés en el precio (pagado por el comprador)',
  'Cargo por financiación equivalente al interés', 'Cargo por venta e impuestos (BRL)', 'Ingresos por envío (BRL)',
  'Costos de envío (BRL)', 'Costo de envío por cambio de producto', 'Costo de envío basado en medidas y peso declarados',
  'Cargo por diferencias en medidas y peso del paquete', 'Descuentos y bonificaciones', 'Anulaciones y reembolsos (BRL)',
  'Total (BRL)', 'Venta por publicidad', 'SKU', '# de publicación', 'Título de la publicación', 'Tipo de publicación',
  'Precio unitario de venta de la publicación (BRL)', 'Comprador', 'DNI', 'Domicilio', 'Estado2', 'Forma de entrega',
]
type Row = Record<string, string>
const line = (r: Row) => HEADER.map((h) => r[h] ?? ' ').join(';')
const item = (id: string, date: string, status: string, extra: Row = {}): Row => ({
  '# de venta': id, 'Fecha de venta': date, Estado: status, 'Paquete de varios productos': 'No', Unidades: '1',
  SKU: `SKU-${id}`, '# de publicación': `MLB${id}`, 'Título de la publicación': 'Bailarina', 'Tipo de publicación': 'Premium',
  'Precio unitario de venta de la publicación (BRL)': '100', Comprador: 'Fulano Sintetico', DNI: '00000000000',
  Domicilio: 'Calle Falsa 123', Estado2: 'São Paulo', 'Forma de entrega': 'Colecta de Mercado Envíos', ...extra,
})
const money = (rev: string, fee: string, ship: string, total: string, refund = ' '): Row => ({
  'Ingresos por productos (BRL)': rev, 'Cargo por venta e impuestos (BRL)': fee, 'Costos de envío (BRL)': ship,
  'Total (BRL)': total, 'Anulaciones y reembolsos (BRL)': refund,
})
const file = (rows: Row[]) =>
  Buffer.from(
    [
      ';;;', '"Ventas\n Estado de tus ventas al 22 de diciembre de 2026 a las 09:34 hs.";;', 'Ventas;;Publicidad',
      HEADER.join(';'), ...rows.map(line),
    ].join('\r\n'),
    'latin1',
  )
const parse = async (rows: Row[]) => {
  const res = await parseMlReport(file(rows), 'Ventas_BR.CSV')
  assert.equal(res.detected, 'ml_sales')
  return res as ParsedReport
}

test('Ventas BR (ES, Windows-1252): lê todos os meses e nunca lê dados do comprador', async () => {
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  const res = await parse(
    months.map((m, i) => item(`90${10 + i}`, `2 de ${m} de 2026 10:00 hs.`, 'Entregado', money('100', '-16,5', '-10', '73,5'))),
  )
  assert.equal(res.rows_quarantined, 0)
  assert.deepEqual(res.sales_lines?.map((l) => l.order_month), months.map((_, i) => `2026-${String(i + 1).padStart(2, '0')}`))
  const dump = JSON.stringify(res.sales_lines)
  for (const pii of ['Fulano', '00000000000', 'Calle Falsa', 'São Paulo']) assert.ok(!dump.includes(pii), pii)
})

test('Campo entre aspas com quebra de linha e ponto e vírgula não parte a venda em duas', async () => {
  const res = await parse([
    item('1', '1 de mayo de 2026 10:00 hs.', 'Entregado', { ...money('100', '-10', '-5', '85'), 'Título de la publicación': '"Bandeja 8""; oro\nrosa"' }),
  ])
  assert.equal(res.rows_read, 1)
  assert.equal(res.sales_lines?.[0].title, 'Bandeja 8"; oro\nrosa')
  assert.equal(res.sales_lines?.[0].ml_total, 85)
})

test('Frete por medidas é detalhamento da tarifa, juros do comprador compensam o parcelamento e a sobra fica registrada', async () => {
  const res = await parse([
    item('1', '1 de mayo de 2026 10:00 hs.', 'Entregado', {
      ...money('119,99', '-20,4', '-16,45', '83,14'),
      'Costo de envío basado en medidas y peso declarados': '-15,45', 'Cargo por diferencias en medidas y peso del paquete': '-1',
    }),
    item('2', '1 de mayo de 2026 10:00 hs.', 'Entregado', {
      ...money('34,36', '-3,61', '-6,85', '20,9'),
      'Ingreso por el interés en el precio (pagado por el comprador)': '5,97', 'Cargo por financiación equivalente al interés': '-5,97',
    }),
    item('3', '1 de mayo de 2026 10:00 hs.', 'Entregado', {
      ...money('103,99', '-17,16', '-18,35', '51,02'), 'Costo de envío por cambio de producto': '-17,46', 'Venta por publicidad': 'Sí',
    }),
  ])
  const [measures, interest, exchange] = res.sales_lines ?? []
  assert.equal(measures.shipping_cost, 16.45)
  assert.equal(measures.undetailed_deduction, 0)
  assert.equal(interest.sale_fee?.toFixed(2), '3.61')
  assert.equal(interest.undetailed_deduction, 3)
  assert.equal(exchange.shipping_cost?.toFixed(2), '35.81')
  assert.equal(exchange.undetailed_deduction, 0)
  assert.deepEqual([measures.ad_sale, exchange.ad_sale], [false, true])
  assert.equal(res.preview_stats.undetailed_deduction, '3.00')
})

test('Pacote: dinheiro da linha-mãe é rateado no centavo e o envio é herdado, inclusive em troca', async () => {
  const child = (id: string, price: string) =>
    item(id, '1 de mayo de 2026 10:00 hs.', 'Entregado', { 'Paquete de varios productos': 'Sí', 'Precio unitario de venta de la publicación (BRL)': price, 'Forma de entrega': ' ' })
  const parent = (id: string, status: string): Row => ({
    '# de venta': id, 'Fecha de venta': '1 de mayo de 2026 10:00 hs.', Estado: status, ...money('100', '-16', '-15', '69'), 'Forma de entrega': 'Mercado Envíos Full',
  })
  const res = await parse([
    parent('10', 'Paquete de 3 productos'), child('11', '33,33'), child('12', '33,33'), child('13', '33,33'),
    parent('20', 'Venta con solicitud de cambio'), child('21', '60'), child('22', '40'),
  ])
  const lines = res.sales_lines ?? []
  assert.equal(lines.length, 5)
  assert.equal(res.preview_stats.packs, 2)
  assert.equal(res.preview_stats.gross_revenue, '200.00')
  assert.equal(lines.reduce((s, l) => s + (l.ml_total ?? 0), 0).toFixed(2), '138.00')
  assert.ok(lines.every((l) => l.allocated_from_pack && l.logistic_type === 'full'))
})

test('Situação da venda usa o texto e confere com o dinheiro', () => {
  const paid = { refund: null, total: 70 }
  const refunded = { refund: -70, total: 0 }
  const cases: Array<[string, { refund: number | null; total: number | null }, string]> = [
    ['Entregado', paid, 'entregue'],
    ['Venda entregue', paid, 'entregue'],
    ['Para entregar a la colecta mañana', paid, 'outro'],
    ['Paquete no entregado', paid, 'outro'],
    ['No entregado', refunded, 'devolvida'],
    ['Cancelada por el comprador', refunded, 'cancelada'],
    ['Devuelto el 3 de julio', refunded, 'devolvida'],
    ['Le reembolsamos el dinero al comprador', refunded, 'devolvida'],
    ['Reclamação encerrada. Devolvemos o dinheiro', paid, 'outro'],
    ['Mediación finalizada. Te dimos el dinero', paid, 'outro'],
    ['Te dimos el dinero del producto que te devolvieron', refunded, 'devolvida'],
    ['Reclamação encerrada com reembolso parcial', { refund: -2, total: 27 }, 'outro'],
    ['', refunded, 'devolvida'],
  ]
  for (const [text, m, expected] of cases) assert.equal(classifySaleStatus(text, m), expected, text)
})

test('Reexportação com outro hash atualiza as vendas em vez de duplicar', async () => {
  const store = new MlStore({ stateFile: null })
  const sale = (status: string, m: Row) => file([item('1', '1 de mayo de 2026 10:00 hs.', status, m)])
  await store.commitReport(sale('En camino', money('100', '-16', '-10', '74')), 'a.csv')
  await store.commitReport(sale('Cancelada por el comprador', money('100', '-16', '-10', '0', '-74')), 'b.csv')
  assert.deepEqual(store.getRawSalesLines().map((l) => l.status_norm), ['cancelada'])
})
