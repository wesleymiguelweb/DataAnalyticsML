import { BarChart3, Boxes, Database, FlaskConical, LayoutDashboard, Megaphone } from 'lucide-react'

export type NavTab = { view: string; label: string; path: string }

export type NavArea = {
  id: string
  label: string
  icon: typeof LayoutDashboard
  tabs: NavTab[]
}

/**
 * Fonte única da navegação: o menu lateral, as abas, o breadcrumb e o roteador leem daqui.
 * As áreas dizem de qual assunto a tela trata (a loja como um todo, os produtos, a publicidade, o financeiro,
 * as análises e os dados); o endereço de cada tela não depende da área, então mudar uma aba de
 * lugar não quebra favorito nem F5.
 */
export const navAreas: NavArea[] = [
  { id: 'month', label: 'Visão geral', icon: LayoutDashboard, tabs: [
    { view: 'story', label: 'Mês atual', path: '/historia' },
    { view: 'month', label: 'Resumo', path: '/resumo' },
    { view: 'projection', label: 'Projeção e meta', path: '/projecao' },
    { view: 'account-trend', label: 'Evolução da conta', path: '/conta/evolucao' },
    { view: 'routine', label: 'Rotina semanal', path: '/rotina' },
    { view: 'overview', label: 'Painel da loja', path: '/painel' },
    { view: 'indicators', label: 'Indicadores por período', path: '/ferramentas/tendencias' },
    { view: 'skills', label: 'Estratégias', path: '/ferramentas/estrategias' },
  ] },
  { id: 'sales', label: 'Produtos', icon: Boxes, tabs: [
    { view: 'sales-products', label: 'Produtos e SKUs', path: '/vendas/produtos' },
    { view: 'stock', label: 'Estoque e ruptura', path: '/vendas/estoque' },
    { view: 'sales-origin', label: 'Origem das vendas', path: '/vendas/origem' },
    { view: 'sales-listings', label: 'Funil por anúncio', path: '/vendas/funil-anuncios' },
    { view: 'promotions', label: 'Promoções', path: '/ferramentas/promocoes' },
    { view: 'sales-period', label: 'Vendas por mês', path: '/vendas/mes' },
    { view: 'sales-cancel', label: 'Cancelamentos', path: '/vendas/cancelamentos' },
    { view: 'query', label: 'Consulta livre', path: '/vendas/consulta' },
  ] },
  { id: 'ads', label: 'Publicidade', icon: Megaphone, tabs: [
    { view: 'ads-diagnosis', label: 'Plano de ajustes', path: '/ads/diagnostico' },
    { view: 'ads-budget', label: 'Limite por campanha', path: '/ads/verba' },
    { view: 'ads-brand', label: 'Verba por marca', path: '/ads/marcas' },
    { view: 'ads-cpc', label: 'CPC e ROAS objetivo', path: '/ads/cpc' },
    { view: 'ads-campaigns', label: 'Campanhas', path: '/ads/campanhas' },
    { view: 'ads-listings', label: 'Anúncios', path: '/ads/anuncios' },
    { view: 'ads-ready', label: 'Prontos para Ads', path: '/ads/prontos' },
    { view: 'cockpit', label: 'Funil de Ads', path: '/ads/funil' },
  ] },
  { id: 'result', label: 'Financeiro', icon: BarChart3, tabs: [
    { view: 'intelligence', label: 'Inteligência comercial', path: '/inteligencia' },
    { view: 'costs', label: 'Custos e impacto', path: '/resultado/custos' },
    { view: 'net-result', label: 'Resultado líquido', path: '/resultado/liquido' },
    { view: 'dre-monthly', label: 'DRE do mês', path: '/resultado/dre-mes' },
    { view: 'dre', label: 'DRE por pedido e SKU', path: '/resultado/pedido-sku' },
    { view: 'cashflow', label: 'Fluxo de caixa', path: '/resultado/fluxo-de-caixa' },
    { view: 'company-dre', label: 'DRE da empresa', path: '/resultado/dre-empresa' },
    { view: 'calculator', label: 'Calculadora de preço', path: '/ferramentas/calculadora' },
  ] },
  { id: 'analyses', label: 'Análises', icon: FlaskConical, tabs: [
    { view: 'premium-panel', label: 'Painel estratégico', path: '/analises/painel' },
    { view: 'analysis', label: 'Bancada analítica', path: '/ferramentas/analise' },
    { view: 'growth', label: 'Ações de Growth', path: '/analises/growth' },
    { view: 'yoy', label: 'Comparativo Anual', path: '/comparativo-anual' },
  ] },
  { id: 'data', label: 'Dados', icon: Database, tabs: [
    { view: 'import', label: 'Importar planilhas', path: '/dados/importar' },
    { view: 'catalog', label: 'Catálogo ERP', path: '/dados/catalogo' },
    { view: 'planning', label: 'Metas e histórico', path: '/dados/planejamento' },
    { view: 'settings', label: 'Configurações', path: '/dados/configuracoes' },
    { view: 'data-quality', label: 'Qualidade dos dados', path: '/dados/qualidade' },
    { view: 'source-check', label: 'Conferência de fontes', path: '/dados/conferencia' },
    { view: 'lab', label: 'Laboratório SQL', path: '/dados/laboratorio' },
    { view: 'budget', label: 'Envelopes (avançado)', path: '/ferramentas/envelopes' },
  ] },
]

export const DEFAULT_PATH = '/historia'

/** Ids antigos e atalhos consolidados: redirecionam com segurança sem perder links internos. */
export const LEGACY_VIEW_PATHS: Record<string, string> = {
  company: '/dados/configuracoes/margem',
  admin: '/dados/configuracoes/sistema',
  advertising: '/ads/diagnostico',
  'analysis-exploratory': '/ferramentas/analise',
  'analysis-diagnostic': '/ferramentas/analise',
  'analysis-predictive': '/ferramentas/analise',
  tools: '/dados/importar',
  'indicators-legacy': '/ferramentas/tendencias',
  skus: '/vendas/produtos',
}

export const LEGACY_URL_REDIRECTS: Array<{ from: string; to: string }> = [
  { from: 'dados/custos', to: '/resultado/custos' },
  { from: 'ads/publicidade', to: '/ads/diagnostico' },
  { from: 'analises/exploratoria', to: '/ferramentas/analise' },
  { from: 'analises/diagnostica', to: '/ferramentas/analise' },
  { from: 'analises/preditiva', to: '/ferramentas/analise' },
  { from: 'ferramentas/outras', to: '/dados/importar' },
  { from: 'ferramentas/tendencias-antigo', to: '/ferramentas/tendencias' },
  { from: 'ferramentas/produtos', to: '/vendas/produtos' },
]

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
