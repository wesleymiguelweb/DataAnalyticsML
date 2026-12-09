import { formatInteger, formatMoney, formatPercent } from '../../lib/format'

export type Category = 'Diagnóstico' | 'Operação' | 'Pesquisa'

export type Skill = {
  id: string
  name: string
  category: Category
  description: string
  available: boolean
  reason?: string
  endpoint?: string
  source: string
}

export type Finding = { label: string; value: string }

export type ResultStatus = 'complete' | 'partial' | 'unavailable' | 'demo'

export type SkillResult = {
  status: ResultStatus
  warnings: string[]
  summary: string
  findings: Finding[]
  actions: string[]
  source: string
}

export const SKILLS: Skill[] = [
  {
    id: 'sales-drop',
    name: 'Quedas e anúncios parados',
    category: 'Diagnóstico',
    description: 'Investiga quedas nas vendas e anúncios parados a partir dos desvios publicados.',
    available: true,
    endpoint: '/api/v1/analytics/deviations?dimension=sku',
    source: 'vendas publicadas · fatos de Ads',
  },
  {
    id: 'market',
    name: 'Concorrência e preços de mercado',
    category: 'Pesquisa',
    description: 'Avalia nichos, concorrentes e preços para orientar onde vender mais.',
    available: false,
    reason: 'as planilhas não trazem concorrência, Buy Box nem preço de mercado.',
    source: 'sem fonte',
  },
  {
    id: 'seo',
    name: 'Revisão de títulos, fichas e descrições',
    category: 'Pesquisa',
    description: 'Revisa título, ficha e descrição com foco em busca.',
    available: false,
    reason: 'termos de busca e texto dos anúncios não foram importados; não dá para afirmar ganho de busca.',
    source: 'sem fonte',
  },
  {
    id: 'full-stock',
    name: 'Full e reposição de estoque',
    category: 'Operação',
    description: 'Planeja reposição no Full com base em cobertura e ritmo de vendas.',
    available: false,
    reason: 'nenhuma foto de estoque foi importada, então a cobertura em dias não pode ser calculada.',
    source: 'sem fonte',
  },
  {
    id: 'bundles',
    name: 'Oportunidades de kits e combos',
    category: 'Operação',
    description: 'Identifica anúncios que podem virar kit ou combo com base nas vendas.',
    available: false,
    reason: 'não há histórico de produtos comprados juntos no mesmo pedido com chave estável.',
    source: 'sem fonte',
  },
  {
    id: 'coupons',
    name: 'Cupons e afiliados',
    category: 'Operação',
    description: 'Avalia quais ofertas e afiliados merecem prioridade.',
    available: false,
    reason: 'nenhuma base de cupons e comissões foi importada.',
    source: 'sem fonte',
  },
  {
    id: 'growth',
    name: 'Plano de crescimento',
    category: 'Diagnóstico',
    description: 'Monta um plano a partir dos destaques do cockpit e das sugestões de alocação.',
    available: true,
    endpoint: '/api/v1/analytics/cockpit',
    source: 'Ads + vendas publicadas + perfil da empresa',
  },
  {
    id: 'coordination',
    name: 'Prioridades da operação',
    category: 'Diagnóstico',
    description: 'Ordena o que precisa de atenção primeiro pelo score de saúde da conta.',
    available: true,
    endpoint: '/api/v1/analytics/account-health?workspace_id=ws_principal&profile_id=loja_oficial',
    source: 'pedidos publicados',
  },
]

type Json = Record<string, unknown>

const obj = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(obj) : [])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

/** Número inteiro de contagem; ausente continua ausente (nunca vira zero). */
export function count(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/** Decimal para os formatadores: string como veio, número convertido sem arredondar. */
export function decimal(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

const line = (item: Json): string | null => {
  const title = text(item.title)
  const support = text(item.decision_support)
  if (!title) return null
  return support ? `${title}: ${support}` : title
}

const DEMO_PATTERN = /demonstrativ/i

/** Estado do resultado a partir do envelope da API. Demonstração nunca é apresentada como dado real. */
export function resultMeta(data: Json): { status: ResultStatus; warnings: string[] } {
  const warnings = (Array.isArray(data.warnings) ? data.warnings : []).filter(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  )
  if (warnings.some((item) => DEMO_PATTERN.test(item))) return { status: 'demo', warnings }
  const raw = text(data.status) ?? text(data.coverage_status)
  if (raw === 'unavailable') return { status: 'unavailable', warnings }
  if (raw === 'complete_actual' || raw === 'complete') return { status: 'complete', warnings }
  return { status: 'partial', warnings }
}

export function summarize(skill: Skill, payload: unknown): SkillResult {
  const data = obj(payload)
  const meta = resultMeta(data)
  const currency = text(data.currency_code) ?? 'BRL'

  if (skill.id === 'sales-drop') {
    const deviations = list(data.deviations)
    const metrics = obj(data.metrics)
    return {
      ...meta,
      summary: text(data.interpretation) ?? 'Desvios apurados sobre as vendas publicadas.',
      findings: [
        { label: 'Grupos analisados', value: formatInteger(count(obj(data.coverage).groups)) },
        { label: 'Desvios apontados', value: formatInteger(Array.isArray(data.deviations) ? deviations.length : null) },
        { label: 'Frete / receita', value: formatPercent(decimal(obj(metrics.freight_share_percent).value)) },
        { label: 'Devoluções / receita', value: formatPercent(decimal(obj(metrics.returns_share_percent).value)) },
      ],
      actions: deviations.slice(0, 4).map(line).filter((item): item is string => item !== null),
      source: 'vendas publicadas · razões entre somas · sem causalidade automática',
    }
  }

  if (skill.id === 'growth') {
    const kpis = obj(data.kpis)
    const highlights = list(data.highlights)
    const recommendations = list(obj(data.campaign_tree).allocation_recommendations)
    return {
      ...meta,
      summary: 'Prioridades ordenadas pelos resultados apurados. Nenhuma ação é aplicada automaticamente.',
      findings: [
        { label: 'Receita via Ads', value: formatMoney(decimal(kpis.attributed_revenue), currency) },
        { label: 'ACOS', value: formatPercent(decimal(kpis.acos_percent)) },
        { label: 'TACOS', value: formatPercent(decimal(kpis.tacos_percent)) },
        { label: 'Lucro depois da mídia', value: formatMoney(decimal(obj(data.profit).last), currency) },
      ],
      actions: [
        ...highlights.slice(0, 3).map(line),
        ...recommendations.slice(0, 2).map((item) => {
          const label = text(item.label)
          const adId = text(item.ad_id)
          return label && adId ? `${label} em ${adId}` : label
        }),
      ].filter((item): item is string => item !== null),
      source: 'cockpit · Ads e vendas publicadas · perfil da empresa',
    }
  }

  return {
    ...meta,
    summary: meta.status === 'unavailable'
      ? 'Nenhum pedido publicado: o score de saúde não pode ser calculado.'
      : text(data.label) ?? 'Score de saúde apurado com os pedidos publicados.',
    findings: [
      { label: 'Score', value: formatInteger(count(data.score)) },
      // Sem pedidos publicados a API devolve 0; aqui isso é ausência de base, não zero pedidos.
      { label: 'Pedidos', value: formatInteger(meta.status === 'unavailable' ? null : count(data.total_orders)) },
      { label: 'Cancelamentos', value: formatPercent(decimal(data.cancellation_rate_percent)) },
      { label: 'Devoluções', value: formatPercent(decimal(data.return_rate_percent)) },
    ],
    actions: meta.status === 'unavailable' ? [] : [
      'Cancelamentos altos: revisar estoque, descrição e prazo de envio.',
      'Devoluções altas: revisar qualidade do produto e fidelidade do anúncio.',
      'Mediação, atrasos e reclamações não vêm nas planilhas e ficam de fora.',
    ],
    source: 'pedidos publicados · status preservados',
  }
}
