/**
 * Diagnóstico das quedas do Comparativo Anual: uma leitura por contexto
 * (conta, mês, canal, marca e produto), sempre sobre as linhas já conciliadas
 * por `computeYoYComparison`. Descreve onde a diferença está; não afirma causa.
 */

export type YoYDiagnosisProduct = {
  sku: string
  ean: string
  description: string
  brand: string
  priorRevenue: number
  currentRevenue: number
  deltaRevenue: number
  deltaPct: number | null
  priorUnits: number
  currentUnits: number
  /** Parte desta perda na soma de todas as perdas de produto (não no saldo líquido). */
  shareOfLossPct: number
  volumeEffect: number | null
  priceEffect: number | null
  driver: 'sem_venda' | 'volume' | 'preco'
}

export type YoYDiagnosisGroup = {
  key: string
  label: string
  priorRevenue: number
  currentRevenue: number
  deltaRevenue: number
  deltaPct: number | null
  /** Mês ainda sem todos os dias no ano atual, comparado com o mês inteiro do ano anterior. */
  incomplete?: boolean
}

export type YoYDiagnosisStatement = {
  context: 'conta' | 'cancelamento' | 'mes' | 'canal' | 'marca' | 'produto' | 'confiabilidade'
  title: string
  detail: string
}

export type YoYDiagnosisScenario = {
  id: string
  label: string
  priorRevenue: number
  currentRevenue: number
  deltaRevenue: number
  deltaPct: number | null
}

export type YoYDiagnosisPending = {
  id: string
  title: string
  impact: string
  request: string
}

export type YoYDiagnosis = {
  statements: YoYDiagnosisStatement[]
  scenarios: YoYDiagnosisScenario[]
  baseIncludesCancelled: boolean
  priorYearIsComplete: boolean
  products: {
    byValue: YoYDiagnosisProduct[]
    byPct: YoYDiagnosisProduct[]
    stopped: YoYDiagnosisProduct[]
    pctMinPriorRevenue: number
    totalLoss: number
    totalGain: number
    decliningCount: number
    countForHalfLoss: number
  }
  brands: YoYDiagnosisGroup[]
  channels: YoYDiagnosisGroup[]
  months: YoYDiagnosisGroup[]
  unlinkedCurrentRevenue: number
  unlinkedCurrentSharePct: number
  pending: YoYDiagnosisPending[]
}

type ProductInput = {
  sku: string
  ean: string
  description: string
  brand: string
  priorRevenue: number
  priorUnits: number
  currentRevenue: number
  currentUnits: number
}

export type YoYDiagnosisInput = {
  priorYear: number
  currentYear: number
  from: string
  to: string
  priorRevenue: number
  priorUnits: number
  currentRevenue: number
  currentUnits: number
  /** Receita anterior até o mesmo dia, quando `priorRevenue` é o ano inteiro e o atual está em curso. */
  samePeriodPriorRevenue: number | null
  /** A base anterior inclui cancelados; se sim, `currentRevenue` também inclui. */
  baseIncludesCancelled: boolean
  /** Valor das vendas canceladas/devolvidas do período atual. */
  cancelledCurrentRevenue: number
  /** Receita anterior da conta 02 quando ela está no recorte e não há origem atual para ela. */
  accountWithoutCurrentRevenue: number
  unlinkedCurrentRevenue: number
  products: ProductInput[]
  channels: Array<{ key: string; label: string; priorRevenue: number; currentRevenue: number | null }>
  months: Array<{ key: string; label: string; priorRevenue: number; currentRevenue: number }>
  hasCosts: boolean
  hasCurrentAds: boolean
}

const LIST_LIMIT = 20
export const UNKNOWN_BRAND = 'Sem marca (atual)'

const r2 = (v: number) => Math.round(v * 100) / 100
const r1 = (v: number) => Math.round(v * 10) / 10
const pct = (cur: number, prior: number) => (prior > 0 ? r1(((cur - prior) / prior) * 100) : null)
const brl = (v: number) =>
  `R$ ${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
const pctText = (v: number | null) =>
  v === null ? 'sem base' : `${v < 0 ? '−' : '+'}${Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
const plainPct = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

function group(key: string, label: string, prior: number, cur: number): YoYDiagnosisGroup {
  return {
    key,
    label,
    priorRevenue: r2(prior),
    currentRevenue: r2(cur),
    deltaRevenue: r2(cur - prior),
    deltaPct: pct(cur, prior),
  }
}

export function buildYoYDiagnosis(input: YoYDiagnosisInput): YoYDiagnosis {
  const delta = r2(input.currentRevenue - input.priorRevenue)
  const totalLoss = r2(-input.products.reduce((a, p) => a + Math.min(0, p.currentRevenue - p.priorRevenue), 0))
  const totalGain = r2(input.products.reduce((a, p) => a + Math.max(0, p.currentRevenue - p.priorRevenue), 0))

  const declining: YoYDiagnosisProduct[] = input.products
    .filter((p) => p.priorRevenue > 0 && r2(p.currentRevenue - p.priorRevenue) < 0)
    .map((p) => {
      const d = r2(p.currentRevenue - p.priorRevenue)
      const comparable = p.priorUnits > 0 && p.currentUnits > 0
      const volumeEffect = comparable ? r2((p.currentUnits - p.priorUnits) * (p.priorRevenue / p.priorUnits)) : null
      const priceEffect = volumeEffect === null ? null : r2(d - volumeEffect)
      return {
        sku: p.sku,
        ean: p.ean,
        description: p.description,
        brand: p.brand,
        priorUnits: p.priorUnits,
        currentUnits: p.currentUnits,
        priorRevenue: r2(p.priorRevenue),
        currentRevenue: r2(p.currentRevenue),
        deltaRevenue: d,
        deltaPct: pct(p.currentRevenue, p.priorRevenue),
        shareOfLossPct: totalLoss > 0 ? r1((-d / totalLoss) * 100) : 0,
        volumeEffect,
        priceEffect,
        driver:
          volumeEffect === null || priceEffect === null
            ? ('sem_venda' as const)
            : priceEffect < volumeEffect
              ? ('preco' as const)
              : ('volume' as const),
      }
    })
    .sort((a, b) => a.deltaRevenue - b.deltaRevenue || a.sku.localeCompare(b.sku))

  let acc = 0
  let countForHalfLoss = 0
  for (const p of declining) {
    if (acc >= totalLoss / 2) break
    acc -= p.deltaRevenue
    countForHalfLoss++
  }

  // Sem um piso, a lista percentual vira itens de poucos reais que "caíram 95%".
  const pctMinPriorRevenue = r2(Math.max(1000, input.priorRevenue * 0.001))
  const byPct = declining
    .filter((p) => p.driver !== 'sem_venda' && p.priorRevenue >= pctMinPriorRevenue)
    .sort((a, b) => (a.deltaPct ?? 0) - (b.deltaPct ?? 0) || a.deltaRevenue - b.deltaRevenue)
  const stopped = declining.filter((p) => p.driver === 'sem_venda')

  const brandMap = new Map<string, { prior: number; cur: number }>()
  for (const p of input.products) {
    const b = brandMap.get(p.brand) ?? { prior: 0, cur: 0 }
    b.prior += p.priorRevenue
    b.cur += p.currentRevenue
    brandMap.set(p.brand, b)
  }
  const byLoss = (a: YoYDiagnosisGroup, b: YoYDiagnosisGroup) => a.deltaRevenue - b.deltaRevenue
  const brands = [...brandMap.entries()]
    .filter(([name]) => name !== UNKNOWN_BRAND)
    .map(([name, v]) => group(name, name, v.prior, v.cur))
    .filter((b) => b.deltaRevenue < 0)
    .sort(byLoss)
  const channels = input.channels
    .filter((c): c is typeof c & { currentRevenue: number } => c.currentRevenue !== null)
    .map((c) => group(c.key, c.label, c.priorRevenue, c.currentRevenue))
    .sort(byLoss)
  const partialYear = input.samePeriodPriorRevenue !== null
  const lastMonth = input.to.slice(5, 7)
  const months = input.months.map((m) => {
    const incomplete = partialYear && m.key >= lastMonth
    const label = !incomplete ? m.label : m.key === lastMonth ? `${m.label} (até dia ${input.to.slice(8, 10)})` : `${m.label} (não iniciado)`
    return { ...group(m.key, label, m.priorRevenue, m.currentRevenue), incomplete }
  })

  const unlinkedShare = input.currentRevenue > 0 ? r1((input.unlinkedCurrentRevenue / input.currentRevenue) * 100) : 0

  // --- Faixa de leitura: cada cenário muda uma premissa que a base não responde ---
  const scenario = (id: string, label: string, prior: number, cur: number): YoYDiagnosisScenario => ({
    ...group(id, label, prior, cur),
    id,
  })
  const scenarios = [scenario('padrao', partialYear ? `${input.priorYear} inteiro contra ${input.currentYear} até ${dayMonth(input.to)}` : 'Leitura padrão', input.priorRevenue, input.currentRevenue)]
  if (input.samePeriodPriorRevenue !== null) {
    scenarios.push(
      scenario('mesmo_periodo', `Mesmo período: até ${dayMonth(input.to)} nos dois anos`, input.samePeriodPriorRevenue, input.currentRevenue),
    )
  }
  const hasAccount = input.accountWithoutCurrentRevenue > 0
  const priorNoAccount = input.priorRevenue - input.accountWithoutCurrentRevenue
  if (hasAccount) {
    scenarios.push(scenario('sem_conta_02', `Sem a conta 02 em ${input.priorYear}`, priorNoAccount, input.currentRevenue))
  }

  // --- Leitura em frases ---
  const statements: YoYDiagnosisStatement[] = []
  const window = partialYear ? `01/01 a 31/12 em ${input.priorYear} e até ${dayMonth(input.to)} em ${input.currentYear}` : `${dayMonth(input.from)} a ${dayMonth(input.to)}`
  const totalPct = pct(input.currentRevenue, input.priorRevenue)
  if (input.priorRevenue > 0) {
    const verb = delta < 0 ? 'caíram' : delta > 0 ? 'subiram' : 'ficaram iguais:'
    const priorPrice = input.priorUnits > 0 ? input.priorRevenue / input.priorUnits : null
    const curPrice = input.currentUnits > 0 ? input.currentRevenue / input.currentUnits : null
    statements.push({
      context: 'conta',
      title: partialYear
        ? `${input.currentYear} até ${dayMonth(input.to)} está ${brl(delta)} ${delta < 0 ? 'abaixo' : 'acima'} de ${input.priorYear} inteiro (${pctText(totalPct)})`
        : `As vendas ${verb} ${brl(delta)} (${pctText(totalPct)}) de ${window}`,
      detail:
        priorPrice !== null && curPrice !== null
          ? `${partialYear ? `No mesmo período: ${pctText(pct(input.currentRevenue, input.samePeriodPriorRevenue ?? 0))}. ` : ''}Unidades: ${pctText(pct(input.currentUnits, input.priorUnits))}. Valor médio por unidade: ${pctText(pct(curPrice, priorPrice))}.`
          : 'Sem unidades nos dois períodos para separar volume e preço.',
    })
  }
  if (input.cancelledCurrentRevenue > 0) {
    const gross = input.currentRevenue + (input.baseIncludesCancelled ? 0 : input.cancelledCurrentRevenue)
    statements.push({
      context: 'cancelamento',
      title: `${brl(input.cancelledCurrentRevenue)} de ${input.currentYear} foram cancelados ou devolvidos (${plainPct(r1((input.cancelledCurrentRevenue / gross) * 100))})`,
      detail: input.baseIncludesCancelled
        ? `Estão somados na comparação, porque a base de ${input.priorYear} também os inclui. Sem eles, ${input.currentYear} fica em ${brl(input.currentRevenue - input.cancelledCurrentRevenue)}; ${input.priorYear} não permite o mesmo desconto.`
        : `Ficaram fora da comparação, como na base de ${input.priorYear}.`,
    })
  }
  // Mês em aberto contra mês inteiro sempre parece queda: não disputa o posto de pior mês.
  const closedMonths = months.filter((m) => !m.incomplete)
  const lossMonths = closedMonths.filter((m) => m.deltaRevenue < 0)
  if (months.length > 1 && lossMonths.length > 0) {
    const worst = [...lossMonths].sort(byLoss)[0]
    const worstPct = [...lossMonths].sort((a, b) => (a.deltaPct ?? 0) - (b.deltaPct ?? 0))[0]
    statements.push({
      context: 'mes',
      title: `${worst.label} teve a maior perda: ${brl(worst.deltaRevenue)} (${pctText(worst.deltaPct)})`,
      detail: `Houve queda em ${lossMonths.length} de ${closedMonths.length} meses${partialYear ? ' completos' : ''}.${
        worstPct.key !== worst.key ? ` Em percentual, o pior foi ${worstPct.label} (${pctText(worstPct.deltaPct)}).` : ''
      }`,
    })
  }
  if (channels.length > 1 && channels[0].deltaRevenue < 0) {
    const rest = channels.slice(1).map((c) => `${c.label}: ${c.deltaRevenue < 0 ? '−' : '+'}${brl(c.deltaRevenue)} (${pctText(c.deltaPct)})`)
    statements.push({
      context: 'canal',
      title: `${channels[0].label} perdeu ${brl(channels[0].deltaRevenue)} (${pctText(channels[0].deltaPct)})`,
      detail: `${rest.join('. ')}.`,
    })
  }
  if (brands.length > 1) {
    const top = brands.slice(0, 3)
    statements.push({
      context: 'marca',
      title: `${top[0].label} é a marca com maior perda: ${brl(top[0].deltaRevenue)} (${pctText(top[0].deltaPct)})`,
      detail: `Em seguida: ${top.slice(1).map((b) => `${b.label}, ${brl(b.deltaRevenue)} (${pctText(b.deltaPct)})`).join('; ')}.`,
    })
  }
  if (declining.length > 0) {
    const first = declining[0]
    statements.push({
      context: 'produto',
      title: `${countForHalfLoss} de ${declining.length.toLocaleString('pt-BR')} produtos em queda somam metade da perda`,
      detail: `O maior é ${first.sku}: ${brl(first.deltaRevenue)} a menos (${pctText(first.deltaPct)}), ${plainPct(first.shareOfLossPct)} de toda a perda.`,
    })
  }
  if (input.unlinkedCurrentRevenue > 0) {
    statements.push({
      context: 'confiabilidade',
      title: `${plainPct(unlinkedShare)} da venda de ${input.currentYear} não tem par em ${input.priorYear}`,
      detail: `São ${brl(input.unlinkedCurrentRevenue)} em códigos ausentes da base anterior. Se parte for produto que só trocou de código, a queda por produto e por marca está exagerada; o total da conta não muda.`,
    })
  }

  const pending: YoYDiagnosisPending[] = []
  if (input.unlinkedCurrentRevenue > 0) {
    pending.push({
      id: 'de_para',
      title: 'Relação de códigos (SKU interno × EAN)',
      impact: `Separa produto novo de produto recodificado em ${brl(input.unlinkedCurrentRevenue)} de venda.`,
      request: 'Exporte do ERP o cadastro de produtos com SKU interno, todos os EANs e marca.',
    })
  }
  if (hasAccount) {
    pending.push({
      id: 'conta_02',
      title: `Vendas ${input.currentYear} da conta Mercado Livre 02`,
      impact: `A conta vendeu ${brl(input.accountWithoutCurrentRevenue)} em ${input.priorYear} e não aparece separada em ${input.currentYear}.`,
      request: 'Informe se a conta foi encerrada ou envie o relatório de vendas dela.',
    })
  }
  pending.push({
    id: 'ads',
    title: `Relatórios de publicidade de ${input.priorYear}${input.hasCurrentAds ? '' : ` e ${input.currentYear}`}`,
    impact: 'Sem eles não dá para saber se a queda acompanhou corte de verba ou perda de retorno.',
    request: `Exporte campanhas e anúncios de ${window}, com investimento, cliques, impressões e vendas, nos dois anos.`,
  })
  pending.push({
    id: 'visitas',
    title: 'Desempenho das publicações nos dois anos',
    impact: 'Separa queda por menos visitas de queda por menos conversão.',
    request: `Exporte visitas e conversão por anúncio de ${window}, nos dois anos.`,
  })
  if (!input.hasCosts) {
    pending.push({
      id: 'custos',
      title: 'Custo por SKU',
      impact: 'Mostra se a venda perdida dava lucro; hoje só a receita é comparada.',
      request: 'Envie a planilha com SKU, custo unitário e data de vigência.',
    })
  }

  return {
    statements,
    scenarios,
    baseIncludesCancelled: input.baseIncludesCancelled,
    priorYearIsComplete: partialYear,
    products: {
      byValue: declining.slice(0, LIST_LIMIT),
      byPct: byPct.slice(0, LIST_LIMIT),
      stopped: stopped.slice(0, LIST_LIMIT),
      pctMinPriorRevenue,
      totalLoss,
      totalGain,
      decliningCount: declining.length,
      countForHalfLoss,
    },
    brands: brands.slice(0, LIST_LIMIT),
    channels,
    months,
    unlinkedCurrentRevenue: r2(input.unlinkedCurrentRevenue),
    unlinkedCurrentSharePct: unlinkedShare,
    pending,
  }
}
