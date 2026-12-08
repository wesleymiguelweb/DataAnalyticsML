import { BarChart3, Boxes, Database, LayoutDashboard, Megaphone, Wrench } from 'lucide-react'

export type NavTab = { view: string; label: string; path: string }

export type NavArea = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  tabs: NavTab[]
}

/**
 * Fonte única da navegação: o menu lateral, as abas, o breadcrumb e o roteador leem daqui.
 * Cada aba tem um id de tela (`view`, usado pelos atalhos `onNavigate`) e um endereço (`path`),
 * então voltar/avançar do navegador, favoritos e F5 mantêm a tela aberta.
 */
export const navAreas: NavArea[] = [
  { id: 'month', label: 'Visão do mês', icon: LayoutDashboard, tabs: [
    { view: 'story', label: 'História do mês', path: '/historia' },
    { view: 'month', label: 'Resumo', path: '/resumo' },
    { view: 'overview', label: 'Painel completo', path: '/painel' },
  ] },
  { id: 'sales', label: 'Vendas', icon: Boxes, tabs: [
    { view: 'sales-products', label: 'Produtos e SKUs', path: '/vendas/produtos' },
    { view: 'sales-listings', label: 'Funil por anúncio', path: '/vendas/funil-anuncios' },
    { view: 'sales-period', label: 'Por mês', path: '/vendas/mes' },
    { view: 'sales-cancel', label: 'Cancelamentos', path: '/vendas/cancelamentos' },
    { view: 'query', label: 'Consulta livre', path: '/vendas/consulta' },
  ] },
  { id: 'ads', label: 'Ads', icon: Megaphone, tabs: [
    { view: 'ads-brand', label: 'Verba por marca', path: '/ads/marcas' },
    { view: 'ads-budget', label: 'Verba por campanha', path: '/ads/verba' },
    { view: 'ads-cpc', label: 'CPC e ROAS objetivo', path: '/ads/cpc' },
    { view: 'ads-listings', label: 'Anúncios', path: '/ads/anuncios' },
    { view: 'ads-campaigns', label: 'Campanhas', path: '/ads/campanhas' },
    { view: 'advertising', label: 'Publicidade (detalhe)', path: '/ads/publicidade' },
    { view: 'cockpit', label: 'Funil', path: '/ads/funil' },
  ] },
  { id: 'result', label: 'Resultado', icon: BarChart3, tabs: [
    { view: 'dre-monthly', label: 'DRE do mês', path: '/resultado/dre-mes' },
    { view: 'dre', label: 'Por pedido e SKU', path: '/resultado/pedido-sku' },
    { view: 'cashflow', label: 'Fluxo de caixa', path: '/resultado/fluxo-de-caixa' },
    { view: 'company-dre', label: 'DRE da empresa', path: '/resultado/dre-empresa' },
  ] },
  { id: 'data', label: 'Custos e dados', icon: Database, tabs: [
    { view: 'import', label: 'Importar planilhas', path: '/dados/importar' },
    { view: 'planning', label: 'Custos e despesas', path: '/dados/custos' },
    { view: 'settings', label: 'Configurações', path: '/dados/configuracoes' },
  ] },
  { id: 'tools', label: 'Ferramentas', icon: Wrench, tabs: [
    { view: 'calculator', label: 'Calculadora', path: '/ferramentas/calculadora' },
    { view: 'promotions', label: 'Promoções', path: '/ferramentas/promocoes' },
    { view: 'skills', label: 'Estratégias', path: '/ferramentas/estrategias' },
    { view: 'indicators', label: 'Tendências', path: '/ferramentas/tendencias' },
    { view: 'analysis', label: 'Análise de produtos', path: '/ferramentas/analise' },
    { view: 'skus', label: 'Produtos cadastrados', path: '/ferramentas/produtos' },
    { view: 'budget', label: 'Envelopes de verba', path: '/ferramentas/envelopes' },
    { view: 'tools', label: 'Outras', path: '/ferramentas/outras' },
  ] },
]

export const DEFAULT_PATH = '/historia'

/** Ids antigos de tela que viraram seções de outra: os atalhos `onNavigate('company')` continuam valendo. */
const LEGACY_VIEW_PATHS: Record<string, string> = {
  company: '/dados/configuracoes/margem',
  admin: '/dados/configuracoes/sistema',
}

const tabs = navAreas.flatMap((area) => area.tabs)

export function areaOf(view: string): NavArea {
  return navAreas.find((area) => area.tabs.some((tab) => tab.view === view)) ?? navAreas[0]
}

/** Endereço da tela (ou da seção, nos ids antigos). Id desconhecido cai na tela inicial. */
export function pathOf(view: string): string {
  return LEGACY_VIEW_PATHS[view] ?? tabs.find((tab) => tab.view === view)?.path ?? DEFAULT_PATH
}

/** Tela que corresponde a um endereço; aceita subcaminhos (ex.: /dados/configuracoes/sistema). */
export function viewOfPath(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '') || '/'
  const exact = tabs.find((tab) => tab.path === clean)
  if (exact) return exact.view
  return tabs.find((tab) => clean.startsWith(`${tab.path}/`))?.view ?? null
}
