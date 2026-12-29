/**
 * ROAS objetivo × real (docs/contracts/roas_goal.md). Um só cálculo para Plano de ajustes, CPC, Campanhas e diagnóstico.
 * Desvio = (real ÷ objetivo − 1) × 100. Na conta, o objetivo é ponderado pelo gasto: é o ROAS que sairia se cada campanha
 * entregasse exatamente a própria meta com o gasto que teve.
 */
export type RoasPart = { spend: number; revenue: number; target: number | null }
export type GapStatus = 'acima' | 'perto' | 'abaixo' | 'sem_objetivo' | 'sem_dado'
/** Até 10% abaixo ainda é "na meta": a mesma tolerância que o Plano de ajustes usa para não recomendar mudança. */
export const NEAR_GOAL_PCT = 10
/** Pedidos mínimos para dizer de quanto a conversão ou o valor por pedido teria de mudar. */
export const MIN_LEVER_ORDERS = 10

const m2 = (n: number | null) => (n === null || !Number.isFinite(n) ? null : n.toFixed(2))

export function gapPct(real: number | null, objective: number | null): number | null {
  return real === null || objective === null || objective <= 0 ? null : (real / objective - 1) * 100
}
export function gapStatus(gap: number | null, objective: number | null): GapStatus {
  if (objective === null || objective <= 0) return 'sem_objetivo'
  if (gap === null) return 'sem_dado'
  return gap >= 0 ? 'acima' : gap >= -NEAR_GOAL_PCT ? 'perto' : 'abaixo'
}

export function roasGoal(parts: readonly RoasPart[]) {
  const spent = parts.filter((p) => p.spend > 0)
  const own = spent.filter((p) => p.target !== null && p.target > 0)
  const sum = (list: readonly RoasPart[], f: (p: RoasPart) => number) => list.reduce((t, p) => t + f(p), 0)
  const spend = sum(own, (p) => p.spend)
  const revenue = sum(own, (p) => p.revenue)
  const expected = sum(own, (p) => p.spend * p.target!)
  const objective = spend > 0 ? expected / spend : null
  const real = spend > 0 ? revenue / spend : null
  const gap = gapPct(real, objective)
  const below = own.filter((p) => p.revenue < p.spend * p.target!)
  const allSpend = sum(spent, (p) => p.spend)
  return {
    objective: m2(objective), real: m2(real), gap_pct: m2(gap), status: gapStatus(gap, own.length > 0 ? objective : null),
    spend: m2(spend), revenue: m2(revenue),
    /** Receita que faltou para o objetivo; negativa quando passou dele. */
    missing_revenue: spend > 0 ? m2(expected - revenue) : null,
    /** Só as que ficaram abaixo: uma campanha acima da meta não paga a falta da outra. */
    below: { campaigns: below.length, missing_revenue: m2(sum(below, (p) => p.spend * p.target! - p.revenue)) },
    campaigns: own.length,
    /** Parte do gasto em campanhas com objetivo no relatório; o resto fica fora da conta. */
    spend_covered_pct: allSpend > 0 ? m2((spend / allSpend) * 100) : null,
  }
}
export type RoasGoal = ReturnType<typeof roasGoal>

export type LeverInput = RoasPart & { clicks: number; orders: number | null }
/** ROAS = conversão × valor por pedido ÷ CPC: quanto cada fator teria de mudar, sozinho, para o real chegar ao objetivo. */
export function roasLevers(w: LeverInput) {
  if (w.target === null || w.target <= 0 || w.spend <= 0 || w.clicks <= 0 || w.revenue <= 0 || w.orders === null || w.orders < MIN_LEVER_ORDERS) return null
  const need = w.target / (w.revenue / w.spend)
  if (need <= 1) return null
  const item = (id: string, label: string, unit: 'percent' | 'money', current: number, factor: number, how: string) => ({
    id, label, unit, current: m2(current)!, needed: m2(current * factor)!, change_pct: m2((factor - 1) * 100)!, how,
  })
  return [
    item('conversao', 'Conversão', 'percent', (w.orders / w.clicks) * 100, need, 'Preço, prazo, foto e avaliações dos anúncios que mais gastam; tire da campanha os que recebem clique e não vendem.'),
    item('ticket', 'Valor por pedido', 'money', w.revenue / w.orders, need, 'Kit, quantidade mínima ou produto de valor maior na campanha.'),
    item('cpc', 'Custo por clique', 'money', w.spend / w.clicks, 1 / need, 'O CPC não se digita no Product Ads: ele cai quando a meta de ROAS sobe, e a campanha perde alcance.'),
  ]
}

/** Alvo inicial de campanha nova: de 12,5% a 25% acima do equilíbrio (equilíbrio 4, alvo de 4,5 a 5). */
export const START_TARGET = { low: 1.125, high: 1.25 }
/** Menor ROAS objetivo que ainda deixa lucro: acima do equilíbrio e da margem mínima. Nulo sem custo; infinito sem margem. */
export const lowestTarget = (floor: number | null, safe: number | null): number | null => (floor === null && safe === null ? null : Math.max(safe ?? 0, (floor ?? 0) * START_TARGET.low))
export function startTarget(floor: number | null, safe: number | null): { from: number; to: number } | null {
  const from = lowestTarget(floor, safe)
  return floor === null || from === null || from === Infinity ? null : { from, to: Math.max(floor * START_TARGET.high, from) }
}

/** Bater a meta não quer dizer lucro: compara o objetivo com o ROAS em que a venda por Ads empata e com o que ainda paga a margem mínima. */
export function goalVersusMargin(target: number | null, floor: number | null, safe: number | null): { code: 'sem_custo' | 'sem_objetivo' | 'prejuizo' | 'sem_reserva' | 'cobre'; text: string } {
  const x = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`
  if (target === null || target <= 0) return { code: 'sem_objetivo', text: 'Sem ROAS objetivo no relatório.' }
  if (floor === null) return { code: 'sem_custo', text: 'Sem custo do produto não dá para saber se bater esta meta dá lucro.' }
  if (floor === Infinity) return { code: 'prejuizo', text: 'Os produtos vendidos não deixam margem nem antes dos Ads: nenhuma meta de ROAS dá lucro.' }
  if (target < floor) return { code: 'prejuizo', text: `Bater a meta de ${x(target)} ainda dá prejuízo: o equilíbrio é ${x(floor)}.` }
  if (safe !== null && target < safe) return { code: 'sem_reserva', text: safe === Infinity ? 'A meta empata, mas a margem não chega ao mínimo que você quer preservar.' : `A meta empata (equilíbrio ${x(floor)}), mas a margem mínima pede ${x(safe)}.` }
  return { code: 'cobre', text: `A meta cobre o equilíbrio de ${x(floor)}${safe !== null && safe > floor ? ` e a margem mínima (${x(safe)})` : ''}.` }
}
