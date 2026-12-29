/**
 * Por que o ROAS mudou ou é diferente (docs/contracts/ads_funnel.md). ROAS = conversão × valor por pedido ÷ CPC: em logaritmo as
 * três partes somam a variação inteira. Separa contas, não prova causa.
 */
export type RoasSum = { spend: number; revenue: number; clicks: number; orders: number | null }
export type RoasPart = { id: string; label: string; change_pct: number; weight: number }

/** 80% de confiança; o valor do pedido varia, então o ruído do ROAS é maior que o da contagem de pedidos. */
export const NOISE = 1.28 * 1.4
export const noiseOf = (a: number, b: number): number => NOISE * Math.sqrt(1 / a + 1 / b)

export function whyRoasMoved(prev: RoasSum, cur: RoasSum): { change_pct: number; parts: RoasPart[]; main: string; noisy: boolean } | null {
  if (!prev.orders || !cur.orders || prev.revenue <= 0 || cur.revenue <= 0 || prev.clicks <= 0 || cur.clicks <= 0 || prev.spend <= 0 || cur.spend <= 0) return null
  const parts = [
    { id: 'conversao', label: 'conversão', r: cur.orders / cur.clicks / (prev.orders / prev.clicks), s: 1 },
    { id: 'ticket', label: 'valor por pedido', r: cur.revenue / cur.orders / (prev.revenue / prev.orders), s: 1 },
    { id: 'cpc', label: 'custo por clique', r: cur.spend / cur.clicks / (prev.spend / prev.clicks), s: -1 },
  ].map((p) => ({ id: p.id, label: p.label, change_pct: (p.r - 1) * 100, weight: p.s * Math.log(p.r) }))
  const all = parts.reduce((t, p) => t + p.weight, 0)
  const main = [...parts].sort((a, b) => (all < 0 ? a.weight - b.weight : b.weight - a.weight))[0]
  return { change_pct: (Math.exp(all) - 1) * 100, parts, main: main.id, noisy: Math.abs(all) < noiseOf(prev.orders, cur.orders) }
}

export type BridgePartId = 'conversao' | 'ticket' | 'cpc' | 'peso' | 'sem_pedido'
export const BRIDGE_LABEL: Record<BridgePartId, string> = {
  conversao: 'Conversão', ticket: 'Valor por pedido', cpc: 'Custo por clique', peso: 'Para onde foi o gasto', sem_pedido: 'Campanhas com ciclo sem pedido',
}
export type BridgeCampaign = {
  campaign: string; points: number; main: BridgePartId; parts: Record<BridgePartId, number>
  roas: { previous: number | null; current: number | null }; share: { previous: number; current: number }
}
export type RoasBridge = { previous: number; current: number; change_pct: number; noisy: boolean; parts: Array<{ id: BridgePartId; label: string; points: number }>; campaigns: BridgeCampaign[] }

/**
 * Variação do ROAS da conta em pontos: dentro de cada campanha (conversão, valor por pedido, CPC) e no peso delas no gasto.
 * ROAS da conta = Σ parte do gasto × ROAS da campanha; pelo ponto médio dos dois ciclos as parcelas somam a variação exata.
 */
export function roasBridge(prev: ReadonlyMap<string, RoasSum>, cur: ReadonlyMap<string, RoasSum>): RoasBridge | null {
  const total = (m: ReadonlyMap<string, RoasSum>) => [...m.values()].reduce((t, r) => ({ spend: t.spend + r.spend, revenue: t.revenue + r.revenue, orders: t.orders + (r.orders ?? 0) }), { spend: 0, revenue: 0, orders: 0 })
  const a = total(prev)
  const b = total(cur)
  if (a.spend <= 0 || b.spend <= 0 || a.revenue <= 0 || b.revenue <= 0) return null
  const r0 = a.revenue / a.spend
  const r1 = b.revenue / b.spend
  const middle = (r0 + r1) / 2
  const campaigns: BridgeCampaign[] = []
  for (const campaign of new Set([...prev.keys(), ...cur.keys()])) {
    const p = prev.get(campaign)
    const c = cur.get(campaign)
    const ps = p && p.spend > 0 ? p.revenue / p.spend : null
    const cs = c && c.spend > 0 ? c.revenue / c.spend : null
    // Receita sem gasto no ciclo (venda de clique anterior) não tem ROAS; entra só no total e aparece em `sem_pedido`.
    const share = { previous: (p?.spend ?? 0) / a.spend, current: (c?.spend ?? 0) / b.spend }
    const parts: BridgeCampaign['parts'] = { conversao: 0, ticket: 0, cpc: 0, peso: 0, sem_pedido: 0 }
    if (ps === null && cs === null) {
      parts.sem_pedido = (c?.revenue ?? 0) / b.spend - (p?.revenue ?? 0) / a.spend
    } else {
      // Campanha que só gastou em um dos ciclos não mudou de ROAS: mudou de peso.
      const from = ps ?? cs!
      const to = cs ?? ps!
      parts.peso = ((from + to) / 2 - middle) * (share.current - share.previous)
      const within = ((share.previous + share.current) / 2) * (to - from)
      const why = p && c && ps !== null && cs !== null ? whyRoasMoved(p, c) : null
      const logs = why ? why.parts.reduce((t, x) => t + x.weight, 0) : 0
      if (why && Math.abs(logs) > 1e-12) for (const x of why.parts) parts[x.id as 'conversao' | 'ticket' | 'cpc'] = (within * x.weight) / logs
      else parts.sem_pedido = within
      if (ps === null && p) parts.sem_pedido -= p.revenue / a.spend
      if (cs === null && c) parts.sem_pedido += c.revenue / b.spend
    }
    const points = Object.values(parts).reduce((t, v) => t + v, 0)
    const main = (Object.entries(parts) as Array<[BridgePartId, number]>).sort((x, y) => (points < 0 ? x[1] - y[1] : y[1] - x[1]))[0][0]
    campaigns.push({ campaign, points, main, parts, roas: { previous: ps, current: cs }, share })
  }
  const ids = Object.keys(BRIDGE_LABEL) as BridgePartId[]
  return {
    previous: r0, current: r1, change_pct: (r1 / r0 - 1) * 100,
    noisy: a.orders === 0 || b.orders === 0 || Math.abs(Math.log(r1 / r0)) < noiseOf(a.orders, b.orders),
    parts: ids.map((id) => ({ id, label: BRIDGE_LABEL[id], points: campaigns.reduce((t, c) => t + c.parts[id], 0) })).filter((p) => p.id !== 'sem_pedido' || Math.abs(p.points) >= 0.005),
    campaigns: campaigns.sort((x, y) => Math.abs(y.points) - Math.abs(x.points)),
  }
}
