import { useMemo, useState } from 'react'
import { EmptyState, SectionHeading, StatusPill } from '../../design-system/primitives'
import './Tools.css'

type Module = {
  code: string
  category: 'Dinheiro' | 'Vendas' | 'Anúncios' | 'Pesquisa'
  name: string
  description: string
  available: boolean
  reason?: string
  view?: string
}

const MODULES: Module[] = [
  { code: 'PRC-01', category: 'Dinheiro', name: 'Precificador', description: 'O preço por canal que ainda deixa margem depois de comissão, frete e imposto.', available: true, view: 'company' },
  { code: 'DRE-02', category: 'Dinheiro', name: 'DRE Mensal', description: 'O mês fechado em uma tela: quanto entrou, quanto saiu e quanto sobrou de verdade.', available: true, view: 'dre-monthly' },
  { code: 'CXA-03', category: 'Dinheiro', name: 'Fluxo de Caixa', description: 'Entradas, saídas, CMV e o que falta para o caixa realizado — sem inventar liquidação.', available: true, view: 'cashflow' },
  { code: 'FIN-06', category: 'Dinheiro', name: 'Conciliação Mercado Pago', description: 'Confere o que o Mercado Pago desconta e mostra quando cada real cai na sua conta.', available: false, reason: 'Exige extrato do Mercado Pago; integração OAuth não está implementada.' },

  { code: 'VND-01', category: 'Vendas', name: 'Análise Diária', description: 'Relatórios da conta para você saber o que precisa ser feito para tomar a decisão correta.', available: true, view: 'analysis' },
  { code: 'VND-02', category: 'Vendas', name: 'Análise de Sortimento', description: 'Avalia quais anúncios estão performando bem e o que pode ser otimizado.', available: true, view: 'skus' },
  { code: 'VND-03', category: 'Vendas', name: 'Curva ABC', description: 'Concentração de faturamento e margem por SKU para priorizar estoque e mídia.', available: true, view: 'skus' },
  { code: 'VND-04', category: 'Vendas', name: 'Análise de Full', description: 'Analisa suas vendas e cria envios automáticos para o Full com base nas vendas.', available: false, reason: 'Sem base de estoque Full e movimentos publicada.' },
  { code: 'VND-05', category: 'Vendas', name: 'Análise de Combos e Kits', description: 'Avalia mensalmente quais anúncios podem se tornar kit ou com base nas vendas.', available: false, reason: 'Sem histórico de combinação de SKUs no período.' },
  { code: 'VND-06', category: 'Vendas', name: 'Cancelamentos e Devoluções', description: 'Saúde da operação por pedido, com score e motivos declarados.', available: true, view: 'dre' },

  { code: 'ANU-01', category: 'Anúncios', name: 'Anúncios', description: 'Audita cada anúncio, melhora título e imagens com base em palavras mais pesquisadas.', available: true, view: 'skus' },
  { code: 'ANU-02', category: 'Anúncios', name: 'Funil de conversão', description: 'Impressões, cliques, vendas atribuídas e receita com perda em cada etapa.', available: true, view: 'cockpit' },
  { code: 'ANU-03', category: 'Anúncios', name: 'Campanhas', description: 'Desdobra campanha, grupo e anúncio com ACOS, break-even e contribuição pós-Ads.', available: true, view: 'cockpit' },
  { code: 'ANU-04', category: 'Anúncios', name: 'Publicidade e verba', description: 'Envelope, plano, alocação, gasto efetivo e ledger com reconciliação.', available: true, view: 'advertising' },

  { code: 'PES-01', category: 'Pesquisa', name: 'Analista de Mercado', description: 'Avalia quais nichos você vende e o que deve fazer para vender mais em cada nicho.', available: false, reason: 'Planilhas não fornecem concorrência, Buy Box ou mercado; sem fonte, a resposta é indisponível.' },
  { code: 'PES-02', category: 'Pesquisa', name: 'Central de Promoção', description: 'Avalia diariamente quais ofertas devem ser priorizadas com base na sua contribuição.', available: false, reason: 'Sem base de cupons/afiliados importada ou energia de dados declarada.' },
]

const CATEGORIES = ['Todas', 'Dinheiro', 'Vendas', 'Anúncios', 'Pesquisa'] as const

type Props = { onNavigate: (view: string) => void }

export function ToolsView({ onNavigate }: Props) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Todas')
  const [search, setSearch] = useState('')
  const [showUnavailable, setShowUnavailable] = useState(false)

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return MODULES.filter((module) => {
      const matchesCategory = category === 'Todas' || module.category === category
      const matchesTerm = !term || `${module.name} ${module.code} ${module.description}`.toLowerCase().includes(term)
      return matchesCategory && matchesTerm && (module.available || showUnavailable)
    })
  }, [category, search, showUnavailable])

  const available = MODULES.filter((module) => module.available).length
  const unavailable = MODULES.length - available
  if (MODULES.length === 0) {
    return <EmptyState title="Nenhum módulo" description="O catálogo de ferramentas está vazio." />
  }

  return (
    <div className="tools-view">
      <SectionHeading
        eyebrow="Operação"
        title="Ferramentas"
        description={`${available} módulos prontos para ler seus números. Os ${unavailable} sem fonte ficam escondidos por padrão — nunca mostram zero no lugar de dado ausente.`}
        actions={
          <button className="tools-toggle" aria-pressed={showUnavailable} onClick={() => setShowUnavailable((value) => !value)}>
            {showUnavailable ? `Ocultar ${unavailable} indisponíveis` : `Mostrar ${unavailable} indisponíveis`}
          </button>
        }
      />

      <div className="tools-filters">
        <div className="tools-chips" role="group" aria-label="Categoria">
          {CATEGORIES.map((item) => {
            const count = item === 'Todas' ? MODULES.length : MODULES.filter((module) => module.category === item).length
            return (
              <button key={item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>
                {item === 'Todas' ? 'Todas' : item} <span>{count}</span>
              </button>
            )
          })}
        </div>
        <label className="tools-search">
          <span>Buscar por nome ou código…</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ex.: DRE-02" />
        </label>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Nenhum módulo encontrado"
          description={showUnavailable ? 'Tente outro nome, código ou categoria.' : 'Talvez ele esteja entre os indisponíveis. Use o botão acima para mostrá-los.'}
        />
      ) : (
        <div className="tools-grid">
          {filtered.map((module) => (
            <article key={module.code} className={`tools-card ${module.available ? '' : 'tools-card--unavailable'}`}>
              <div className="tools-card__top">
                <span className="tools-card__icon">{module.category === 'Dinheiro' ? 'R$' : module.category === 'Anúncios' ? 'AD' : module.category === 'Pesquisa' ? 'PX' : 'V'}</span>
                <span className="tools-card__category">{module.category}</span>
              </div>
              <h3>{module.name}</h3>
              <p>{module.description}</p>
              {!module.available && <p className="tools-card__reason">{module.reason}</p>}
              <div className="tools-card__footer">
                <span className="tools-card__code">{module.code}</span>
                {module.available ? (
                  <button className="tools-card__link" onClick={() => module.view && onNavigate(module.view)}>
                    Abrir <span aria-hidden="true">→</span>
                  </button>
                ) : (
                  <StatusPill tone="neutral" title={module.reason}>Indisponível</StatusPill>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <details className="tools-panel tools-warnings">
        <summary>Por que alguns módulos não abrem</summary>
        <p>
          O modo sem vínculo não chama a API do Mercado Livre. Módulos que dependem de concorrência,
          Buy Box, visitas em tempo real, caixa ou Mercado Pago precisam de uma fonte declarada e
          aprovada. Enquanto não há base, o módulo informa o motivo em vez de inventar números.
        </p>
      </details>
    </div>
  )
}
