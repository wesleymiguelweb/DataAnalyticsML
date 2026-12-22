import assert from 'node:assert/strict'
import test from 'node:test'
import { CatalogStore } from './catalogStore'
import { parseErpCatalogFile } from './catalogParser'
import { normalizeListingTier, normalizeLogisticType, type SalesLine } from './mlParsers'
import { YoYStore } from './yoyStore'
import { computeYoYComparison } from './yoyAnalytics'

test('parseErpCatalogFile ignores non-ML marketplace columns and preserves signed negative ERP stock', async () => {
  const csv = [
    'Código;EAN;NCM;Marca;Descrição;Preço Varejo;Estoque;Meli Full;Amazon Full;Shopee Full',
    '26_FT300T;7908167304111;7013.49.00;SILVERCHEF;Bailarina Vidro;92,00;-1;1;73;0',
    '26_OUTRO;0750668011176;7013.49.00;ROFER;Prato Giratório;120,50;5;0;12;4',
  ].join('\n')

  const { preview, rows } = await parseErpCatalogFile(Buffer.from(csv, 'utf8'), 'erp_export.csv')
  assert.equal(preview.canCommit, true)
  assert.equal(rows.length, 2)
  assert.deepEqual(preview.ignoredMarketplaceColumns.sort(), ['Amazon Full', 'Shopee Full'])
  assert.equal(rows[0].internalSku, '26_FT300T')
  assert.equal(rows[0].ean, '7908167304111')
  assert.equal(rows[0].ncm, '7013.49.00')
  assert.equal(rows[0].brand, 'SILVERCHEF')
  assert.equal(rows[0].retailPriceCents, 9200)
  assert.equal(rows[0].erpStock, -1)
  assert.equal(rows[0].meliFullStock, 1)
  assert.equal(rows[1].ean, '0750668011176')
})

test('CatalogStore resolves internal SKU, EAN (with leading-zero tolerance), and MLB fallback without fuzzy title match', () => {
  const store = new CatalogStore({ persistPath: null })
  store.upsertErpProducts({
    fileName: 'erp.csv',
    capturedAt: '2026-12-22',
    rows: [
      {
        internalSku: '26_FT300T',
        ean: '7908167304111',
        ncm: '7013.49.00',
        brand: 'SILVERCHEF',
        description: 'Bailarina Vidro',
        retailPriceCents: 9200,
        erpStock: -1,
        meliFullStock: 1,
      },
      {
        internalSku: '26_ZERO',
        ean: '0750668011176',
        ncm: null,
        brand: 'ROFER',
        description: 'Item Zero',
        retailPriceCents: 5000,
        erpStock: 2,
        meliFullStock: 0,
      },
    ],
    ignoredMarketplaceColumns: ['Amazon Full'],
  })

  // Exact internal SKU
  const bySku = store.resolveIdentifier({ sku: '26_ft300t' })
  assert.equal(bySku.internalSku, '26_FT300T')
  assert.equal(bySku.matchStatus, 'matched_sku')
  assert.equal(bySku.erpStock, -1)
  assert.equal(bySku.meliFullStock, 1)

  // Marketplace SKU carrying EAN
  const byEan = store.resolveIdentifier({ sku: '7908167304111', listingId: 'MLB123456789' })
  assert.equal(byEan.internalSku, '26_FT300T')
  assert.equal(byEan.matchStatus, 'matched_ean')
  assert.equal(byEan.isLinked, true)

  // Leading-zero tolerance
  const byTrimmed = store.resolveIdentifier({ sku: '750668011176' })
  assert.equal(byTrimmed.internalSku, '26_ZERO')
  assert.equal(byTrimmed.matchStatus, 'matched_ean')

  // Unlinked MLB fallback
  const unlinked = store.resolveIdentifier({ sku: '', listingId: 'MLB-99887766' })
  assert.equal(unlinked.key, 'MLB99887766')
  assert.equal(unlinked.internalSku, null)
  assert.equal(unlinked.matchStatus, 'unlinked_mlb')
  assert.equal(unlinked.matchLabel, 'Sem vínculo interno')
  assert.equal(unlinked.isLinked, false)
})

test('CatalogStore.syncFromHistorical2025 never overwrites confirmed ERP entries', () => {
  const store = new CatalogStore({ persistPath: null })
  store.upsertErpProducts({
    fileName: 'erp.csv',
    capturedAt: '2026-12-22',
    rows: [
      {
        internalSku: '26_FT300T',
        ean: '7908167304111',
        ncm: '7013.49.00',
        brand: 'SILVERCHEF ERP',
        description: 'Desc ERP',
        retailPriceCents: 9200,
        erpStock: -1,
        meliFullStock: 1,
      },
    ],
    ignoredMarketplaceColumns: [],
  })

  store.syncFromHistorical2025([
    { sku: '26_FT300T', ean: '9999999999999', brand: 'OLD BRAND', description: 'Old Desc', date: '2025-11-10' },
    { sku: '26_HIST', ean: '7891234567890', brand: 'HIST BRAND', description: 'Hist Desc', date: '2025-10-05' },
  ])

  const erpProd = store.getProduct('26_FT300T')
  assert.ok(erpProd)
  assert.equal(erpProd.origin, 'erp_import')
  assert.equal(erpProd.ean, '7908167304111')
  assert.equal(erpProd.brand, 'SILVERCHEF ERP')
  assert.equal(erpProd.erpStock, -1)

  const histProd = store.getProduct('26_HIST')
  assert.ok(histProd)
  assert.equal(histProd.origin, 'historical_2025')
  assert.equal(histProd.ean, '7891234567890')
})

test('mlParsers normalizes listing tier and logistic type accurately', () => {
  assert.equal(normalizeListingTier('Clássico'), 'classic')
  assert.equal(normalizeListingTier('gold_special'), 'classic')
  assert.equal(normalizeListingTier('Premium'), 'premium')
  assert.equal(normalizeListingTier('gold_pro'), 'premium')
  assert.equal(normalizeListingTier(''), 'unknown')

  assert.equal(normalizeLogisticType('Full'), 'full')
  assert.equal(normalizeLogisticType('Mercado Envios Full'), 'full')
  assert.equal(normalizeLogisticType('fulfillment'), 'full')
  assert.equal(normalizeLogisticType('Agência Mercado Livre'), 'non_full')
  assert.equal(normalizeLogisticType('Coleta'), 'non_full')
  assert.equal(normalizeLogisticType('Flex'), 'non_full')
  assert.equal(normalizeLogisticType(''), 'unknown')
})

test('computeYoYComparison bridges 2025 EAN to 2026 ML SKU and computes real Full share', () => {
  const yoy = new YoYStore({ persistPath: null })
  yoy.commitBatch(
    {
      batch: {
        batchId: 'b-2025',
        fileName: 'hist_2025.xlsx',
        fileHash: 'abc',
        sheetName: 'Base',
        year: 2025,
        importedAt: '2026-12-22T00:00:00Z',
        dateFrom: '2025-11-01',
        dateTo: '2025-11-10',
        rowsRead: 1,
        rowsValidMl: 1,
        otherChannelsSkipped: 0,
        duplicateOrderSkuChannelKeys: 0,
        uniqueOrders: 10,
        uniqueSkus: 1,
        totalUnits: 10,
        totalGrossRevenueCents: 100000,
        byChannel: {
          ml_classic: { rows: 0, orders: 0, units: 0, revenueCents: 0 },
          ml_full: { rows: 1, orders: 10, units: 10, revenueCents: 100000 },
          ml_02: { rows: 0, orders: 0, units: 0, revenueCents: 0 },
        },
      },
      facts: [
        {
          date: '2025-11-05',
          month: '2025-11',
          channel: 'ml_full',
          sku: '26_FT300T',
          ean: '7908167304111',
          brand: 'SILVERCHEF',
          description: 'Bailarina Vidro',
          units: 10,
          revenueCents: 100000,
          ordersCount: 10,
        },
      ],
      dailyOrdersByChannel: { '2025-11-05': { all: 10, ml_full: 10 } },
      monthlyOrdersByChannel: { '2025-11': { all: 10, ml_full: 10 } },
      channelOrdersTotal: { all: 10, ml_full: 10 },
    },
    true,
  )

  const catalog = new CatalogStore({ persistPath: null })
  catalog.upsertErpProducts({
    fileName: 'erp.csv',
    capturedAt: '2026-12-22',
    rows: [
      {
        internalSku: '26_FT300T',
        ean: '7908167304111',
        ncm: '7013.49.00',
        brand: 'SILVERCHEF',
        description: 'Bailarina Vidro ERP',
        retailPriceCents: 9200,
        erpStock: -1,
        meliFullStock: 1,
      },
    ],
    ignoredMarketplaceColumns: [],
  })

  const salesLines: SalesLine[] = [
    {
      batch_id: 's1',
      order_number: 'ORD-1',
      order_date: '2026-11-05',
      status_norm: 'concluida',
      status_raw: 'Entregue',
      sku: '7908167304111', // ML stores EAN in SKU column
      listing_id: 'MLB123456789',
      title: 'Bailarina Vidro',
      units: 8,
      unit_price: 100,
      line_amount: 800,
      gross_revenue: 800,
      ml_fee: 100,
      shipping_cost: 50,
      cancel_refund: 0,
      net_after_ml: 650,
      listing_type_raw: 'Premium',
      listing_tier: 'premium',
      logistic_type: 'full',
      logistic_label: 'Full',
    },
    {
      batch_id: 's1',
      order_number: 'ORD-2',
      order_date: '2026-11-06',
      status_norm: 'concluida',
      status_raw: 'Entregue',
      sku: '',
      listing_id: 'MLB999000111',
      title: 'Item Sem EAN',
      units: 1,
      unit_price: 200,
      line_amount: 200,
      gross_revenue: 200,
      ml_fee: 30,
      shipping_cost: 15,
      cancel_refund: 0,
      net_after_ml: 155,
      listing_type_raw: 'Clássico',
      listing_tier: 'classic',
      logistic_type: 'non_full',
      logistic_label: 'Não-Full',
    },
  ]

  const result = computeYoYComparison({
    yoyStore: yoy,
    catalogStore: catalog,
    salesLines,
    skuCostsMap: new Map(),
    mode: 'quarterly_seasonal',
    priorYear: 2025,
  })

  assert.equal(result.currentChannelSplitAvailable, true)
  assert.equal(result.modalityCoverage.hasListingTier, true)
  assert.equal(result.modalityCoverage.hasLogisticType, true)
  assert.equal(result.modalityCoverage.unlinkedCurrentRows, 1)
  assert.equal(result.modalityCoverage.unlinkedCurrentRevenue, 200)

  const bridged = result.skus.find((s) => s.sku === '26_FT300T')
  assert.ok(bridged)
  assert.equal(bridged.matchStatus, 'matched_ean')
  assert.equal(bridged.internalSku, '26_FT300T')
  assert.equal(bridged.ean, '7908167304111')
  assert.equal(bridged.erpStock, -1)
  assert.equal(bridged.meliFullStock, 1)
  assert.equal(bridged.fullSharePct, 100)
  assert.equal(bridged.premiumSharePct, 100)

  const unlinked = result.skus.find((s) => s.sku === 'MLB999000111')
  assert.ok(unlinked)
  assert.equal(unlinked.matchStatus, 'unlinked_mlb')
  assert.equal(unlinked.matchLabel, 'Sem vínculo interno')
  assert.equal(unlinked.isLinked, false)

  const fullKpi = result.kpis.find((k) => k.id === 'full_share')
  assert.equal(fullKpi?.currentValue, 80) // 800 / (800 + 200) = 80%
})
