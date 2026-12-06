import { useState } from 'react'
import { api } from '../../lib/api'
import { Callout, EmptyState, SectionHeading, StatusPill } from '../../design-system/primitives'
import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import './Skills.css'

type Category = 'Diagnóstico' | 'Operação' | 'Pesquisa'

type Skill = {
  id: string
  name: string
  category: Category
  description: string
  available: boolean
  reason?: string
  endpoint?: string
  source: string
}

const SKILLS: Skill[] = [
  {
    id: 'sales-drop',
    name: 'Análise Diária — quedas e anúncios parados',
    category: 'Diagnóstico',
    description: 'Investiga quedas nas vendas e anúncios parados a partir dos desvios publicados.',
    available: true,
    endpoint: '/api/v1/analytics/deviations?dimension=sku',
    source: 'vendas publicadas · fatos de Ads',
  },
  {
    id: 'market',
    name: 'Analista de Mercado — concorrência e preços',
    category: 'Pesquisa',
    description: 'Avalia nichos, concorrentes e preços para orientar onde vender mais.',
    available: false,
    reason: 'Planilhas não contêm concorrência, Buy Box nem preço de mercado. Sem fonte, a resposta é indisponível.',
    source: 'sem fonte',
  },
  {
    id: 'seo',
    name: 'Revisão de títulos, fichas e descrições',
    category: 'Pesquisa',
    description: 'Revisa título, ficha e descrição com foco em SEO/AEO.',
    available: false,
    reason: 'Sem visitas, termos de busca ou texto do anúncio importados; não é possível afirmar ganho de busca.',
    source: 'sem fonte',
  },
  {
    id: 'full-stock',
    name: 'Análise de Full e reposição de estoque',
    category: 'Operação',
    description: 'Planeja reposição de estoque no Full com base em cobertura e ritmo de vendas.',
    available: false,
    reason: 'Nenhum snapshot de estoque foi importado; cobertura em dias fica unavailable.',
    source: 'sem fonte',
  },
  {
    id: 'bundles',
    name: 'Oportunidades de kits e combos',
    category: 'Operação',
    description: 'Identifica anúncios que podem virar kit ou combo com base nas vendas.',
    available: false,
    reason: 'Ainda não há histórico de combinação de SKUs no mesmo pedido com chave estável.',
    source: 'sem fonte',
  },
  {
    id: 'coupons',
    name: 'Cupons e afiliados',
    category: 'Operação',
    description: 'Avalia diariamente quais ofertas e afiliados merecem prioridade.',
    available: false,
    reason: 'Sem base de cupons e comissões publicada.',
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
    name: 'Coordenação e prioridades da operação',
    category: 'Diagnóstico',
    description: 'Ordena o que precisa de atenção primeiro pelo score de saúde da conta.',
    available: true,
    endpoint: '/api/v1/analytics/account-health?workspace_id=ws_principal&profile_id=loja_oficial',
    source: 'pedidos publicados',
  },
]

type Finding = { label: string; value: string; note?: string }

type SkillResult = {
  title: string
  summary: string
  findings: Finding[]
  actions: string[]
  source: string
}

function summarize(skill: Skill, payload: unknown): SkillResult {
  const data = payload && typeof payload === 'object' ? (payload as Record<string, any>) : {}
  if (skill.id === 'sales-drop') {
    const deviations = Array.isArray(data.deviations) ? data.deviations : []
    return {
      title: 'Quedas e desvios encontrados',
      summary: String(data.interpretation ?? 'Leitura dos desvios publicados.'),
      findings: [
        { label: 'Grupos analisados', value: formatInteger(Number(data.coverage?.groups ?? 0)) },
        { label: 'Desvios apontados', value: formatInteger(deviations.length) },
        { label: 'Frete / receita', value: formatPercent(data.metrics?.freight_share_percent?.value ?? null) },
        { label: 'Devoluções / receita', value: formatPercent(data.metrics?.returns_share_percent?.value ?? null) },
      ],
      actions: deviations.slice(0, 4).map((item: any) => `${item.title}: ${item.decision_support}`),
      source: 'vendas publicadas · razões entre somas · sem causalidade automática',
    }
  }
  if (skill.id === 'growth') {
    const highlights = Array.isArray(data.highlights) ? data.highlights : []
    const recommendations = Array.isArray(data.campaign_tree?.allocation_recommendations)
      ? data.campaign_tree.allocation_recommendations
      : []
    return {
      title: 'Prioridades do plano de crescimento',
      summary: 'Ordenação baseada em resultados apurados; nenhuma ação é aplicada automaticamente.',
      findings: [
        { label: 'Receita via Ads', value: formatMoney(data.kpis?.attributed_revenue ?? null, data.currency_code ?? 'BRL') },
        { label: 'ACOS', value: formatPercent(data.kpis?.acos_percent ?? null) },
        { label: 'TACOS', value: formatPercent(data.kpis?.tacos_percent ?? null) },
        { label: 'Lucro depois da mídia', value: formatMoney(data.profit?.last ?? null, data.currency_code ?? 'BRL') },
      ],
      actions: [
        ...highlights.slice(0, 3).map((item: any) => `${item.title}: ${item.decision_support}`),
        ...recommendations.slice(0, 2).map((item: any) => `${item.label} em ${item.ad_id}`),
      ],
      source: 'cockpit · Ads e vendas publicadas · perfil da empresa',
    }
  }
  const cancellation = data.cancellation_rate_percent ?? null
  const returns = data.return_rate_percent ?? null
  return {
    title: 'Prioridades da operação',
    summary: String(data.label ?? 'Score de saúde apurado com os pedidos publicados.'),
    findings: [
      { label: 'Score', value: String(data.score ?? 'Indisponível') },
      { label: 'Pedidos', value: formatInteger(Number(data.total_orders ?? 0)) },
      { label: 'Cancelamentos', value: formatPercent(cancellation) },
      { label: 'Devoluções', value: formatPercent(returns) },
    ],
    actions: [
      'Cancelamentos altos: revisar estoque, descrição e prazo de envio.',
      'Devoluções altas: revisar qualidade do produto e fidelidade do anúncio.',
      'Mediação, atrasos e reclamações não estão em planilhas e ficam indisponíveis.',
    ],
    source: 'pedidos publicados · status preservados',
  }
}

export function SkillsView() {
  const [category, setCategory] = useState<'Todas' | Category>('Todas')
  const [showUnavailable, setShowUnavailable] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, SkillResult>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  const visible = SKILLS.filter((skill) =>
    (category === 'Todas' || skill.category === category) && (skill.available || showUnavailable),
  )
  const available = SKILLS.filter((skill) => skill.available).length
  const unavailable = SKILLS.length - available

  const run = async (skill: Skill) => {
    if (!skill.endpoint) return
    setRunning(skill.id)
    setErrors((current) => ({ ...current, [skill.id]: '' }))
    try {
      const payload = await api<unknown>(skill.endpoint)
      setResults((current) => ({ ...current, [skill.id]: summarize(skill, payload) }))
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [skill.id]: error instanceof Error ? error.message : 'Falha ao executar a skill.',
      }))
    } finally {
      setRunning(null)
    }
  }

  return (
    <div className="skills-view">
      <SectionHeading
        eyebrow="Operação"
        title="Rotinas sob demanda"
        description={`${available} rotinas prontas para executar na hora. As ${unavailable} sem fonte ficam escondidas — e nunca devolvem zero.`}
        actions={
          <div className="skills-toolbar">
            <div className="skills-chips" role="group" aria-label="Categoria">
              {(['Todas', 'Diagnóstico', 'Operação', 'Pesquisa'] as const).map((item) => (
                <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>
                  {item}
                </button>
              ))}
            </div>
            <button className="skills-toggle" aria-pressed={showUnavailable} onClick={() => setShowUnavailable((value) => !value)}>
              {showUnavailable ? `Ocultar ${unavailable} indisponíveis` : `Mostrar ${unavailable} indisponíveis`}
            </button>
          </div>
        }
      />

      <Callout tone="info" title="Execução manual">
        Cada rotina usa somente fatos publicados e aprovados. Clique em **Executar** para apurar na hora; não há
        agendamento, escrita externa nem promessa de tempo real.
      </Callout>

      <div className="skills-grid">
        {visible.map((skill) => {
          const result = results[skill.id]
          const error = errors[skill.id]
          return (
            <article key={skill.id} className={`skills-card ${skill.available ? '' : 'skills-card--unavailable'}`}>
              <div className="skills-card__head">
                <span className="skills-card__category">{skill.category}</span>
                <StatusPill tone={skill.available ? 'positive' : 'neutral'}>
                  {skill.available ? 'Pronta' : 'Indisponível'}
                </StatusPill>
              </div>
              <h3>{skill.name}</h3>
              <p>{skill.description}</p>
              {!skill.available && <p className="skills-card__reason">{skill.reason}</p>}
              <div className="skills-card__footer">
                <span>{skill.source}</span>
                {skill.available && (
                  <button className="ds-button ds-button--primary" disabled={running === skill.id} onClick={() => run(skill)}>
                    {running === skill.id ? 'Executando…' : 'Executar'}
                  </button>
                )}
              </div>
              {error && <Callout tone="negative" title="Falha na execução">{error}</Callout>}
              {result && (
                <div className="skills-result">
                  <strong>{result.title}</strong>
                  <p>{result.summary}</p>
                  <div className="skills-findings">
                    {result.findings.map((finding) => (
                      <div key={finding.label}><span>{finding.label}</span><b>{finding.value}</b></div>
                    ))}
                  </div>
                  {result.actions.length > 0 && (
                    <ul>{result.actions.map((action, index) => <li key={`${action}-${index}`}>{action}</li>)}</ul>
                  )}
                  <small>Fonte: {result.source}</small>
                </div>
              )}
            </article>
          )
        })}
      </div>

      {visible.length === 0 && (
        <EmptyState
          title="Nenhuma rotina nesta categoria"
          description={showUnavailable ? 'Escolha outra categoria.' : 'Talvez ela esteja entre as indisponíveis. Use o botão acima para mostrá-las.'}
        />
      )}
    </div>
  )
}
