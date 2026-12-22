/**
 * Calculadora de rentabilidade por unidade. Mesmo contrato e fórmulas de
 * `backend/app/analytics/product_calculator.py`: componente não informado fica indisponível, nunca zero, e o
 * resultado só fecha quando todos os componentes do cenário foram declarados.
 */
type Num = number | null

const LABELS: Record<string, string> = {
  sale_price: 'Preço de venda',
  product_cost: 'Custo do produto',
  platform_fee_percent: 'Comissão do anúncio',
  tax_rate_percent: 'Alíquota de imposto',
  marketplace_shipping_cost: 'Frete Mercado Livre',
  storage_cost: 'Armazenagem (30d)',
  collection_cost: 'Coleta/entrega',
  packaging_cost: 'Embalagem',
  roas_target: 'ROAS alvo',
  ads_sales_share_percent: 'Vendas vindas de Ads',
  monthly_visits: 'Visitas por mês',
  visit_to_sale_percent: 'Conversão',
  flex_bonus_amount: 'Bônus do Flex',
  shipping_subsidy_amount: 'Subsídio/bônus do frete',
  fixed_fee_amount: 'Custo fixo do Flex',
}
const PERCENTS = new Set(['platform_fee_percent', 'tax_rate_percent', 'ads_sales_share_percent', 'visit_to_sale_percent'])

export class InvalidCalculatorInput extends Error {}

/** Meio centavo sobe, com o resíduo binário removido antes (1,005 é 1,01). */
const dec = (n: Num): string | null => {
  if (n === null || !Number.isFinite(n)) return null
  const cents = Math.round(Number((Math.abs(n) * 100).toFixed(6)))
  return `${n < 0 && cents > 0 ? '-' : ''}${(cents / 100).toFixed(2)}`
}

function read(body: Record<string, unknown>, name: string): Num {
  const raw = body[name]
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(String(raw).replace(',', '.'))
  if (!Number.isFinite(n)) throw new InvalidCalculatorInput(`${LABELS[name] ?? name}: valor inválido.`)
  if (n < 0) throw new InvalidCalculatorInput(`${LABELS[name] ?? name} não pode ser negativo.`)
  if (PERCENTS.has(name) && n > 100) throw new InvalidCalculatorInput(`${LABELS[name] ?? name} não pode passar de 100%.`)
  return n
}

/** Premissa de referência 2026 do custo fixo do Flex por faixa de preço (docs/references/ml-category-fees.md). */
function flexFixedFee(price: Num): Num {
  if (price === null) return null
  return price < 19 ? 6.25 : price < 49 ? 6.65 : price < 79 ? 7.75 : 0
}

const sumAll = (values: Num[]): Num => values.reduce<Num>((acc, v) => (acc === null || v === null ? null : acc + v), 0)

export function calculateProductScenario(body: Record<string, unknown>): Record<string, unknown> {
  const price = read(body, 'sale_price')
  const cost = read(body, 'product_cost')
  const fee = read(body, 'platform_fee_percent')
  const tax = read(body, 'tax_rate_percent')
  const freight = read(body, 'marketplace_shipping_cost')
  const storage = read(body, 'storage_cost')
  const collection = read(body, 'collection_cost')
  const packaging = read(body, 'packaging_cost')
  const roas = read(body, 'roas_target')
  const share = read(body, 'ads_sales_share_percent')
  const visits = read(body, 'monthly_visits')
  const conversion = read(body, 'visit_to_sale_percent')
  const flexBonusIn = read(body, 'flex_bonus_amount')
  const subsidyIn = read(body, 'shipping_subsidy_amount')
  const fixedFeeIn = read(body, 'fixed_fee_amount')
  const listing = String(body.listing_type ?? 'classic')
  const mode = String(body.shipping_mode ?? 'full')
  const free = body.free_fast_shipping === true
  const currency = String(body.currency_code ?? 'BRL').toUpperCase()
  if (!['classic', 'premium'].includes(listing)) throw new InvalidCalculatorInput("Tipo de anúncio deve ser 'classic' ou 'premium'.")
  if (!['full', 'flex', 'coleta'].includes(mode)) throw new InvalidCalculatorInput("Envio deve ser 'full', 'flex' ou 'coleta'.")

  const missing = new Set<string>()
  const need = (name: string, value: Num) => { if (value === null) missing.add(name) }
  if (price === null || price <= 0) missing.add('sale_price')
  need('product_cost', cost)
  need('platform_fee_percent', fee)
  need('tax_rate_percent', tax)
  need('packaging_cost', packaging)

  let shipping: Num
  let fixedFee: Num = null
  let flexBonus: Num = null
  let subsidy: Num = null
  let fixedFeeSource: string | null = null
  if (mode === 'full') {
    need('marketplace_shipping_cost', freight)
    need('storage_cost', storage)
    need('collection_cost', collection)
    shipping = sumAll([freight, storage, collection])
  } else if (mode === 'flex') {
    fixedFee = fixedFeeIn ?? flexFixedFee(price)
    fixedFeeSource = fixedFeeIn !== null ? 'informado pelo usuário' : 'premissa de referência 2026 por faixa de preço (editável)'
    flexBonus = free ? 0 : flexBonusIn
    need('fixed_fee_amount', fixedFee)
    need('flex_bonus_amount', flexBonus)
    shipping = fixedFee !== null && flexBonus !== null ? fixedFee - flexBonus : null
  } else {
    subsidy = free ? 0 : subsidyIn
    need('marketplace_shipping_cost', freight)
    need('collection_cost', collection)
    need('shipping_subsidy_amount', subsidy)
    shipping = freight !== null && collection !== null && subsidy !== null ? freight + collection - subsidy : null
  }

  const commission = price !== null && fee !== null ? (price * fee) / 100 : null
  const taxAmount = price !== null && tax !== null ? (price * tax) / 100 : null
  const fixed = sumAll([cost, packaging, shipping])
  const totalPre = sumAll([fixed, commission, taxAmount])
  const profitPre = price !== null && totalPre !== null ? price - totalPre : null
  const share100 = (value: Num, base: Num): Num => (value !== null && base ? (value / base) * 100 : null)
  const marginPre = share100(profitPre, price)

  const adsOff = roas === 0
  let acos: Num = null
  let tacos: Num = null
  let adsCost: Num = adsOff ? 0 : null
  if (roas === null) missing.add('roas_target')
  else if (!adsOff && share === null) missing.add('ads_sales_share_percent')
  else if (!adsOff && share !== null && price !== null) {
    acos = 100 / roas
    tacos = (acos * share) / 100
    adsCost = (price * tacos) / 100
  }
  const profitPost = profitPre !== null && adsCost !== null ? profitPre - adsCost : null

  const minPrice = (extraPct: Num): Num => {
    if (fixed === null || fee === null || tax === null || extraPct === null) return null
    const rate = 1 - (fee + tax + extraPct) / 100
    return rate > 0 ? fixed / rate : null
  }
  let minRoas: Num = null
  let minRoasStatus = 'unavailable'
  if (profitPre !== null && price !== null && share !== null) {
    if (profitPre <= 0) minRoasStatus = 'no_space'
    else if (share > 0) {
      minRoas = (price * share) / 100 / profitPre
      minRoasStatus = 'ok'
    }
  }
  const units = visits !== null && conversion !== null ? (visits * conversion) / 100 : null

  const missingIds = [...missing].sort()
  const status = missing.has('sale_price') || missing.has('product_cost') ? 'unavailable' : missingIds.length ? 'partial' : 'estimated'
  const verdict = profitPost !== null
    ? profitPost >= 0 ? 'profit_after_ads' : 'loss_after_ads'
    : profitPre !== null
      ? profitPre >= 0 ? 'profit_before_ads' : 'loss_before_ads'
      : 'unavailable'

  const line = (id: string, label: string, amount: Num, direction: 'debit' | 'credit' = 'debit') => ({
    id, label, amount: dec(amount), direction, status: amount !== null ? 'available' : 'unavailable',
  })
  const shippingLines = mode === 'full'
    ? [line('marketplace_shipping', 'Frete Mercado Livre (custo dos Envios)', freight), line('storage', 'Armazenagem (30d)', storage), line('collection', 'Coleta do Full', collection)]
    : mode === 'flex'
      ? [line('flex_bonus', `Bônus Flex${free ? ' (zerado pelo frete rápido grátis)' : ''}`, flexBonus, 'credit'), line('fixed_fee', `Custo fixo Flex (${fixedFeeSource})`, fixedFee)]
      : [line('marketplace_shipping', 'Custo de envio (Coleta)', freight), line('collection', 'Coleta', collection), line('shipping_subsidy', `Subsídio/bônus do frete${free ? ' (frete rápido grátis marcado)' : ''}`, subsidy, 'credit')]

  return {
    status,
    coverage_status: status === 'partial' ? 'partial_actual' : status,
    value_origin: 'scenario_user_declared',
    currency_code: currency,
    calculated_at: new Date().toISOString(),
    inputs: body,
    breakdown: [
      line('commission', `Comissão Meli (${dec(fee) ?? '—'}%)`, commission),
      ...shippingLines,
      line('tax', `Impostos (${dec(tax) ?? '—'}%)`, taxAmount),
      line('product_cost', 'Custo do produto', cost),
      line('packaging', 'Embalagem', packaging),
      ...(shipping !== null
        ? [line('shipping_effect', mode === 'flex' ? 'Efeito do envio (bônus − fixo)' : 'Efeito do envio (líquido)', Math.abs(shipping), shipping >= 0 ? 'debit' : 'credit')]
        : []),
      ...(adsCost !== null && !adsOff ? [line('advertising', `Publicidade (TACOS ${dec(tacos) ?? '—'}%)`, adsCost)] : []),
    ],
    totals: {
      shipping_effect: dec(shipping),
      total_costs_pre_ads: dec(totalPre),
      advertising_cost_per_unit: dec(adsCost),
      total_costs_post_ads: dec(sumAll([totalPre, adsCost])),
    },
    results: {
      profit_before_ads: dec(profitPre),
      margin_before_ads_percent: dec(marginPre),
      profit_after_ads: dec(profitPost),
      margin_after_ads_percent: dec(share100(profitPost, price)),
      roi_on_product_cost_percent: dec(share100(profitPre, cost)),
      roi_after_ads_on_product_cost_percent: dec(share100(profitPost, cost)),
      minimum_price_before_ads: dec(minPrice(0)),
      minimum_price_after_ads: dec(minPrice(tacos)),
      acos_target_percent: dec(acos),
      tacos_percent: dec(tacos),
      break_even_tacos_percent: marginPre !== null && marginPre > 0 ? dec(marginPre) : null,
      minimum_roas: dec(minRoas),
      minimum_roas_status: minRoasStatus,
      estimated_units_from_visits: dec(units),
      estimated_profit_after_ads: profitPost !== null && units !== null ? dec(profitPost * units) : null,
    },
    verdict,
    unavailable_components: missingIds,
    missing_labels: missingIds.map((id) => LABELS[id]),
    warnings: [
      'Cenário com valores declarados pelo usuário; comissão, imposto, frete, armazenagem e coleta não são confirmados pelo Mercado Livre nesta tela.',
      'O preço mínimo mantém constantes os custos fixos informados para o preço atual; ao mudar o preço, o frete pode mudar.',
      'ROAS alvo e participação de Ads são estimativas do cenário, não o resultado apurado da conta.',
      ...(minRoasStatus === 'no_space' ? ['Sem lucro antes do Ads não há espaço para investir: ROAS mínimo indisponível.'] : []),
    ],
  }
}
