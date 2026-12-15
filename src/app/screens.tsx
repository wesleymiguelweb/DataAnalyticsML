import { createElement, type ComponentType } from 'react'
import { usePeriod } from '../features/period/usePeriod'
import { useViewNavigation } from './useViewNavigation'

type Screen = { Component: ComponentType }
export type ScreenLoader = () => Promise<Screen>

/**
 * Cada tela é um módulo carregado só quando o endereço dela é aberto (code splitting por rota).
 * O adaptador entrega `onNavigate` à view e assina o período global: sem a assinatura a tela não
 * renderizaria de novo ao trocar o período, e a chave de cache (que inclui o período) ficaria velha.
 */
function adapt(
  View: ComponentType<never>,
  extra: Record<string, unknown> = {},
  withNavigate = true,
  padded = false,
): Screen {
  function ScreenAdapter() {
    usePeriod()
    const onNavigate = useViewNavigation()
    const element = createElement(View as ComponentType<Record<string, unknown>>, withNavigate ? { ...extra, onNavigate } : extra)
    // Telas que também são embutidas em outras (ou que não têm o próprio contêiner) recebem a
    // margem da página aqui, e não dentro do componente, para não duplicar o espaçamento.
    return padded ? createElement('div', { className: 'content' }, element) : element
  }
  return { Component: ScreenAdapter }
}

const nav = (View: ComponentType<never>, extra?: Record<string, unknown>) => adapt(View, extra, true)
/** Como `nav`, com a margem padrão da página: para telas cujo componente não tem `.content`. */
const navPadded = (View: ComponentType<never>, extra?: Record<string, unknown>) => adapt(View, extra, true, true)
const plainPadded = (View: ComponentType<never>) => adapt(View, {}, false, true)
const plain = (View: ComponentType<never>) => adapt(View, {}, false)

/** id da tela (navigation.ts) -> carregador. O teste de navegação garante que nenhuma aba fica sem tela. */
export const screens: Record<string, ScreenLoader> = {
  story: () => import('../features/story/StoryView').then((m) => nav(m.StoryView)),
  intelligence: () => import('../features/intelligence/BusinessIntelligenceView').then((m) => navPadded(m.BusinessIntelligenceView)),
  'source-check': () => import('../features/intelligence/SourceCheckView').then((m) => navPadded(m.SourceCheckView)),
  month: () => import('../features/management/ManagementView').then((m) => nav(m.ManagementView)),
  projection: () => import('../features/management/ProjectionView').then((m) => nav(m.ProjectionView)),
  'account-trend': () => import('../features/trend/AccountTrendView').then((m) => navPadded(m.AccountTrendView)),
  routine: () => import('../features/routine/RoutineView').then((m) => navPadded(m.RoutineView)),
  overview: () => import('../features/overview/OverviewScreen').then((m) => nav(m.OverviewScreen)),
  'sales-products': () => import('../features/query/QueryView').then((m) => nav(m.QueryView, { fixed: true, initialPreset: 'sku' })),
  'sales-listings': () => import('../features/listings/ListingPerformanceView').then((m) => nav(m.ListingPerformanceView)),
  'sales-period': () => import('../features/query/QueryView').then((m) => nav(m.QueryView, { fixed: true, initialPreset: 'mes' })),
  'sales-cancel': () => import('../features/query/QueryView').then((m) => nav(m.QueryView, { fixed: true, initialPreset: 'status' })),
  query: () => import('../features/query/QueryView').then((m) => nav(m.QueryView)),
  lab: () => import('../features/lab/LabView').then((m) => plain(m.LabView)),
  'ads-diagnosis': () => import('../features/management/CampaignDiagnosisView').then((m) => nav(m.CampaignDiagnosisView)),
  'ads-brand': () => import('../features/management/BrandBudgetView').then((m) => nav(m.BrandBudgetView)),
  'ads-budget': () => import('../features/management/AdsBudgetView').then((m) => nav(m.AdsBudgetView)),
  'ads-cpc': () => import('../features/management/CpcControlView').then((m) => nav(m.CpcControlView)),
  'ads-listings': () => import('../features/adsintel/AdsIntelligenceView').then((m) => nav(m.AdsIntelligenceView)),
  'ads-campaigns': () => import('../features/management/CampaignsView').then((m) => nav(m.CampaignsView)),
  advertising: () => import('../features/ads/AdvertisingScreen').then((m) => nav(m.AdvertisingScreen)),
  cockpit: () => import('../features/cockpit/CockpitView').then((m) => navPadded(m.CockpitView)),
  'dre-monthly': () => import('../features/tools/PeriodDreView').then((m) => navPadded(m.PeriodDreView)),
  dre: () => import('../features/dre/OrderDreView').then((m) => navPadded(m.OrderDreView)),
  cashflow: () => import('../features/cashflow/CashFlowView').then((m) => navPadded(m.CashFlowView)),
  'company-dre': () => import('../features/company/CompanyProfileView').then((m) => nav(m.CompanyProfileView)),
  import: () => import('../features/import/ImportView').then((m) => nav(m.ImportView)),
  planning: () => import('../features/planning/PlanningView').then((m) => plain(m.PlanningView)),
  settings: () => import('../features/settings/SettingsScreen').then((m) => nav(m.SettingsScreen)),
  calculator: () => import('../features/calculator/CalculatorView').then((m) => plain(m.CalculatorView)),
  promotions: () => import('../features/promotions/Promotions').then((m) => plain(m.Promotions)),
  skills: () => import('../features/skills/SkillsView').then((m) => plain(m.SkillsView)),
  indicators: () => import('../features/management/WeeklyIndicatorsView').then((m) => nav(m.WeeklyIndicatorsView)),
  'indicators-legacy': () => import('../features/indicators/IndicatorsView').then((m) => plainPadded(m.IndicatorsView)),
  analysis: () => import('../features/analysis/AnalysisWorkbench').then((m) => adapt(m.AnalysisWorkbench, { initialType: 'descriptive' }, false)),
  'premium-panel': () => import('../features/premium/PremiumPanelView').then((m) => navPadded(m.PremiumPanelView)),
  'analysis-exploratory': () => import('../features/analysis/AnalysisWorkbench').then((m) => adapt(m.AnalysisWorkbench, { initialType: 'exploratory' }, false)),
  'analysis-diagnostic': () => import('../features/analysis/AnalysisWorkbench').then((m) => adapt(m.AnalysisWorkbench, { initialType: 'diagnostic' }, false)),
  'analysis-predictive': () => import('../features/analysis/AnalysisWorkbench').then((m) => adapt(m.AnalysisWorkbench, { initialType: 'predictive' }, false)),
  skus: () => import('../features/skus/SkuPortfolioScreen').then((m) => nav(m.SkuPortfolioScreen)),
  budget: () => import('../features/budget/BudgetScreen').then((m) => plain(m.BudgetScreen)),
  tools: () => import('../features/tools/ToolsView').then((m) => navPadded(m.ToolsView)),
}
