import { BarChart3, Boxes, Database, LayoutDashboard, Megaphone } from 'lucide-react'

export type NavTab = { view: string; label: string; path: string }

export type NavArea = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  tabs: NavTab[]
}

/**
 * Fonte única da navegação: o menu lateral, as abas, o breadcrumb e o roteador leem daqui.
 * As áreas respondem às perguntas de quem toca a loja (como estou, o que vender, onde investir, quanto sobra);
 * o endereço de cada tela não depende da área, então mudar uma aba de lugar não quebra favorito nem F5.
 * Cada aba tem um id de tela (`view`, usado pelos atalhos `onNavigate`) e um endereço (`path`),
 * então voltar/avançar do navegador, favoritos e F5 mantêm a tela aberta.
 */
export const navAreas: NavArea[] = [
  { id: 'month', label: 'Como estou', icon: LayoutDashboard, tabs: [
    { view: 'story', label: 'História do mês', path: '/historia' },
    { view: 'month', label: 'Resumo', path: '/resumo' },
    { view: 'projection', label: 'Projeção e meta', path: '/projecao' },
    { view: 'account-trend', label: 'Evolução da conta', path: '/conta/evolucao' },
    { view: 'routine', label: 'Rotina de análise', path: '/rotina' },
    { view: 'overview', label: 'Painel completo', path: '/painel' },
    { view: 'indicators', label: 'Indicadores semanais', path: '/ferramentas/tendencias' },
    { view: 'skills', label: 'Estratégias', path: '/ferramentas/estrategias' },
  ] },
  { id: 'sales', label: 'O que vender', icon: Boxes, tabs: [
    { view: 'sales-products', label: 'Produtos e SKUs', path: '/vendas/produtos' },
    { view: 'sales-listings', label: 'Funil por anúncio', path: '/vendas/funil-anuncios' },
    { view: 'analysis', label: 'Análise de produtos', path: '/ferramentas/analise' },
    { view: 'skus', label: 'Produtos cadastrados', path: '/ferramentas/produtos' },
    { view: 'promotions', label: 'Promoções', path: '/ferramentas/promocoes' },
    { view: 'sales-period', label: 'Por mês', path: '/vendas/mes' },
    { view: 'sales-cancel', label: 'Cancelamentos', path: '/vendas/cancelamentos' },
  ] },
  { id: 'ads', label: 'Onde investir', icon: Megaphone, tabs: [
    { view: 'ads-diagnosis', label: 'Diagnóstico', path: '/ads/diagnostico' },
    { view: 'ads-budget', label: 'Teto por campanha', path: '/ads/verba' },
    { view: 'ads-brand', label: 'Verba por marca', path: '/ads/marcas' },
    { view: 'ads-cpc', label: 'CPC e ROAS objetivo', path: '/ads/cpc' },
    { view: 'ads-campaigns', label: 'Campanhas', path: '/ads/campanhas' },
    { view: 'ads-listings', label: 'Anúncios', path: '/ads/anuncios' },
    { view: 'cockpit', label: 'Funil', path: '/ads/funil' },
    { view: 'advertising', label: 'Publicidade (detalhe)', path: '/ads/publicidade' },
  ] },
  { id: 'result', label: 'Quanto sobra', icon: BarChart3, tabs: [
    { view: 'dre-monthly', label: 'DRE do mês', path: '/resultado/dre-mes' },
    { view: 'dre', label: 'Por pedido e SKU', path: '/resultado/pedido-sku' },
    { view: 'cashflow', label: 'Fluxo de caixa', path: '/resultado/fluxo-de-caixa' },
    { view: 'company-dre', label: 'DRE da empresa', path: '/resultado/dre-empresa' },
    { view: 'calculator', label: 'Calculadora de preço', path: '/ferramentas/calculadora' },
  ] },
  { id: 'data', label: 'Dados', icon: Database, tabs: [
    { view: 'import', label: 'Importar planilhas', path: '/dados/importar' },
    { view: 'planning', label: 'Custos e despesas', path: '/dados/custos' },
    { view: 'settings', label: 'Configurações', path: '/dados/configuracoes' },
    { view: 'query', label: 'Consulta livre', path: '/vendas/consulta' },
    { view: 'lab', label: 'Laboratório SQL', path: '/dados/laboratorio' },
    { view: 'tools', label: 'Todas as ferramentas', path: '/ferramentas/outras' },
    { view: 'indicators-legacy', label: 'Tendências (antigo)', path: '/ferramentas/tendencias-antigo' },
    { view: 'budget', label: 'Envelopes (avançado)', path: '/ferramentas/envelopes' },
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
