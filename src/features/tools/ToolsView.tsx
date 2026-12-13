import { useMemo, useState } from 'react'
import { Megaphone, ShoppingBag, Wallet, type LucideIcon } from 'lucide-react'
import { EmptyState, SectionHeading, SegmentedControl } from '../../design-system/primitives'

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
    <div className="flex flex-col gap-4 font-sans">
      <SectionHeading
        eyebrow="Operação"
        title="Ferramentas"
        description={`${MODULES.length} módulos prontos para ler seus números, alimentados pelas bases importadas.`}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<(typeof CATEGORIES)[number]>
          value={category}
          onChange={setCategory}
          ariaLabel="Categoria"
          options={CATEGORIES.map((item) => ({
            value: item,
            label: `${item} ${item === 'Todas' ? MODULES.length : MODULES.filter((module) => module.category === item).length}`,
          }))}
        />
        <label className="flex min-w-56 flex-col gap-1">
          <span className="text-xs text-muted">Buscar por nome ou código…</span>
          <input
            className="h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-brand"
            value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Ex.: DRE-02"
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Nenhum módulo encontrado"
          description="Tente outro nome, código ou categoria."
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {filtered.map((module) => {
            const ModuleIcon = CATEGORY_ICONS[module.category]
            return (
              <article key={module.code} className="flex min-h-44 flex-col rounded-lg border border-line bg-surface p-4 transition hover:shadow-md">
                <div className="mb-3 flex items-center justify-between">
                  <span className="grid size-8 place-items-center rounded-md bg-brand-soft text-brand-ink"><ModuleIcon size={16} aria-hidden="true" /></span>
                  <span className="text-xs font-semibold tracking-wide text-faint uppercase">{module.category}</span>
                </div>
                <h3 className="m-0 mb-1.5 text-sm font-bold text-ink">{module.name}</h3>
                <p className="m-0 flex-1 text-xs leading-normal text-muted">{module.description}</p>
                <div className="mt-3.5 flex items-center justify-between border-t border-line pt-2.5">
                  <span className="text-xs tracking-wide text-faint">{module.code}</span>
                  <button type="button" className="cursor-pointer border-0 bg-transparent text-xs font-semibold text-brand-ink hover:underline" onClick={() => module.view && onNavigate(module.view)}>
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
