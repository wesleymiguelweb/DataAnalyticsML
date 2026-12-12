import { useMemo, useState } from 'react'
import { Megaphone, ShoppingBag, Wallet, type LucideIcon } from 'lucide-react'
import { EmptyState, SectionHeading } from '../../design-system/primitives'
import './Tools.css'

type Module = {
  code: string
  category: 'Dinheiro' | 'Vendas' | 'Anúncios'
  name: string
  description: string
  view?: string
}

const CATEGORY_ICONS: Record<Module['category'], LucideIcon> = {
  Dinheiro: Wallet,
  Vendas: ShoppingBag,
  Anúncios: Megaphone,
}

// Só módulos que abrem e leem base importada entram no catálogo. Os que dependem de fonte
// que ainda não existe (conciliação Mercado Pago, Full/estoque, combos, mercado, promoções)
// estão listados como roadmap em docs/PRODUCT_VALUE_PLAN.md — fora da tela, sem card morto.
const MODULES: Module[] = [
  { code: 'PRC-01', category: 'Dinheiro', name: 'Precificador', description: 'O preço por canal que ainda deixa margem depois de comissão, frete e imposto.', view: 'company' },
  { code: 'DRE-02', category: 'Dinheiro', name: 'DRE Mensal', description: 'O mês fechado em uma tela: quanto entrou, quanto saiu e quanto sobrou de verdade.', view: 'dre-monthly' },
  { code: 'CXA-03', category: 'Dinheiro', name: 'Fluxo de Caixa', description: 'Entradas, saídas, CMV e o que falta para o caixa realizado — sem inventar liquidação.', view: 'cashflow' },

  { code: 'VND-01', category: 'Vendas', name: 'Análise Diária', description: 'Relatórios da conta para você saber o que precisa ser feito para tomar a decisão correta.', view: 'analysis' },
  { code: 'VND-02', category: 'Vendas', name: 'Análise de Sortimento', description: 'Avalia quais anúncios estão performando bem e o que pode ser otimizado.', view: 'skus' },
  { code: 'VND-03', category: 'Vendas', name: 'Curva ABC', description: 'Concentração de faturamento e margem por SKU para priorizar estoque e mídia.', view: 'skus' },
  { code: 'VND-06', category: 'Vendas', name: 'Cancelamentos e Devoluções', description: 'Saúde da operação por pedido, com score e motivos declarados.', view: 'dre' },

  { code: 'ANU-01', category: 'Anúncios', name: 'Anúncios', description: 'Audita cada anúncio, melhora título e imagens com base em palavras mais pesquisadas.', view: 'skus' },
  { code: 'ANU-02', category: 'Anúncios', name: 'Funil de conversão', description: 'Impressões, cliques, vendas atribuídas e receita com perda em cada etapa.', view: 'cockpit' },
  { code: 'ANU-03', category: 'Anúncios', name: 'Campanhas', description: 'Desdobra campanha, grupo e anúncio com ACOS, break-even e contribuição pós-Ads.', view: 'cockpit' },
  { code: 'ANU-04', category: 'Anúncios', name: 'Publicidade e verba', description: 'Envelope, plano, alocação, gasto efetivo e ledger com reconciliação.', view: 'advertising' },
]

const CATEGORIES = ['Todas', 'Dinheiro', 'Vendas', 'Anúncios'] as const

type Props = { onNavigate: (view: string) => void }

export function ToolsView({ onNavigate }: Props) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Todas')
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return MODULES.filter((module) => {
      const matchesCategory = category === 'Todas' || module.category === category
      const matchesTerm = !term || `${module.name} ${module.code} ${module.description}`.toLowerCase().includes(term)
      return matchesCategory && matchesTerm
    })
  }, [category, search])

  if (MODULES.length === 0) {
    return <EmptyState title="Nenhum módulo" description="O catálogo de ferramentas está vazio." />
  }

  return (
    <div className="tools-view">
      <SectionHeading
        eyebrow="Operação"
        title="Ferramentas"
        description={`${MODULES.length} módulos prontos para ler seus números, alimentados pelas bases importadas.`}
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
          description="Tente outro nome, código ou categoria."
        />
      ) : (
        <div className="tools-grid">
          {filtered.map((module) => {
            const ModuleIcon = CATEGORY_ICONS[module.category]
            return (
              <article key={module.code} className="tools-card">
                <div className="tools-card__top">
                  <span className="tools-card__icon"><ModuleIcon size={16} aria-hidden="true" /></span>
                  <span className="tools-card__category">{module.category}</span>
                </div>
                <h3>{module.name}</h3>
                <p>{module.description}</p>
                <div className="tools-card__footer">
                  <span className="tools-card__code">{module.code}</span>
                  <button className="tools-card__link" onClick={() => module.view && onNavigate(module.view)}>
                    Abrir <span aria-hidden="true">→</span>
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
