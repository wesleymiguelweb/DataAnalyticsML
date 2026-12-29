import { describe, expect, it } from 'vitest'
import { DEFAULT_PATH, LEGACY_URL_REDIRECTS, areaOf, navAreas, pathOf, viewOfPath } from './navigation'
import { screens } from './screens'

const tabs = navAreas.flatMap((area) => area.tabs)

describe('navegação: uma fonte só para menu, rotas e telas', () => {
  it('cada aba tem um endereço único (duas abas no mesmo endereço escondem uma tela)', () => {
    const paths = tabs.map((tab) => tab.path)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('cada aba do menu tem a tela correspondente registrada (aba sem tela abriria em branco)', () => {
    const missing = tabs.filter((tab) => !(tab.view in screens)).map((tab) => tab.view)
    expect(missing).toEqual([])
  })

  it('toda tela registrada aparece no menu (tela sem aba é código morto)', () => {
    const views = new Set(tabs.map((tab) => tab.view))
    const orphan = Object.keys(screens).filter((view) => !views.has(view))
    expect(orphan).toEqual([])
  })

  it('o endereço inicial pertence a uma aba', () => {
    expect(tabs.some((tab) => tab.path === DEFAULT_PATH)).toBe(true)
  })

  it('tela -> endereço -> tela volta para a mesma tela', () => {
    for (const tab of tabs) expect(viewOfPath(pathOf(tab.view))).toBe(tab.view)
  })

  it('cada aba pertence a exatamente uma área', () => {
    for (const tab of tabs) {
      const owners = navAreas.filter((area) => area.tabs.some((item) => item.view === tab.view))
      expect(owners).toHaveLength(1)
      expect(areaOf(tab.view)?.tabs.some((item) => item.view === tab.view)).toBe(true)
    }
  })

  it('endereços antigos de Empresa, Sistema e abas enxugadas continuam redirecionando com segurança', () => {
    expect(pathOf('company')).toBe('/dados/configuracoes/margem')
    expect(pathOf('admin')).toBe('/dados/configuracoes/sistema')
    expect(pathOf('advertising')).toBe('/ads/diagnostico')
    expect(pathOf('analysis-exploratory')).toBe('/ferramentas/analise')
    expect(pathOf('analysis-diagnostic')).toBe('/ferramentas/analise')
    expect(pathOf('analysis-predictive')).toBe('/ferramentas/analise')
    expect(pathOf('tools')).toBe('/dados/importar')
    expect(pathOf('indicators-legacy')).toBe('/ferramentas/tendencias')
    expect(pathOf('skus')).toBe('/vendas/produtos')
    expect(LEGACY_URL_REDIRECTS.some((r) => r.from === 'ferramentas/produtos' && r.to === '/vendas/produtos')).toBe(true)
    expect(LEGACY_URL_REDIRECTS.length).toBeGreaterThanOrEqual(7)
  })

  it('subcaminho de Configurações ainda é a tela de Configurações; endereço desconhecido não é tela', () => {
    expect(viewOfPath('/dados/configuracoes/sistema')).toBe('settings')
    expect(viewOfPath('/dados/configuracoes/sistema/')).toBe('settings')
    expect(viewOfPath('/nao-existe')).toBeNull()
  })

  it('o menu segue os assuntos da loja, em 6 áreas nomeadas pelo que a tela faz', () => {
    expect(navAreas.map((area) => area.label)).toEqual(['Visão geral', 'Produtos', 'Publicidade', 'Financeiro', 'Análises', 'Dados'])
    expect(navAreas.map((area) => area.id)).toEqual(['month', 'sales', 'ads', 'result', 'analyses', 'data'])
  })

  it('Análises abre pelo painel estratégico e reúne a bancada analítica, Ações de Growth e Comparativo Anual', () => {
    const analyses = navAreas.find((area) => area.id === 'analyses')!
    expect(analyses.tabs.map((tab) => tab.view)).toEqual(['premium-panel', 'analysis', 'growth', 'yoy'])
    expect(pathOf('premium-panel')).toBe('/analises/painel')
    expect(viewOfPath('/analises/painel')).toBe('premium-panel')
    expect(areaOf('premium-panel').id).toBe('analyses')
    expect(pathOf('analysis')).toBe('/ferramentas/analise')
    expect(areaOf('analysis').id).toBe('analyses')
    expect(pathOf('growth')).toBe('/analises/growth')
    expect(viewOfPath('/analises/growth')).toBe('growth')
    expect(areaOf('growth').id).toBe('analyses')
    expect(pathOf('yoy')).toBe('/comparativo-anual')
    expect(viewOfPath('/comparativo-anual')).toBe('yoy')
    expect(areaOf('yoy').id).toBe('analyses')
  })

  it('as telas principais mantêm seus endereços (favoritos e F5 continuam valendo)', () => {
    const core: Record<string, string> = {
      story: '/historia', month: '/resumo', overview: '/painel',
      'sales-products': '/vendas/produtos', 'sales-listings': '/vendas/funil-anuncios', 'sales-period': '/vendas/mes',
      'sales-cancel': '/vendas/cancelamentos', query: '/vendas/consulta',
      'ads-brand': '/ads/marcas', 'ads-budget': '/ads/verba', 'ads-cpc': '/ads/cpc', 'ads-listings': '/ads/anuncios',
      'ads-campaigns': '/ads/campanhas', cockpit: '/ads/funil',
      'dre-monthly': '/resultado/dre-mes', dre: '/resultado/pedido-sku', cashflow: '/resultado/fluxo-de-caixa',
      'company-dre': '/resultado/dre-empresa',
      import: '/dados/importar', costs: '/resultado/custos', planning: '/dados/planejamento', settings: '/dados/configuracoes',
      calculator: '/ferramentas/calculadora', promotions: '/ferramentas/promocoes', skills: '/ferramentas/estrategias',
      indicators: '/ferramentas/tendencias', analysis: '/ferramentas/analise',
      budget: '/ferramentas/envelopes',
    }
    for (const [view, path] of Object.entries(core)) {
      expect(tabs.some((tab) => tab.view === view), `tela ${view} sumiu do menu`).toBe(true)
      expect(pathOf(view), `endereço de ${view} mudou`).toBe(path)
    }
  })

  it('previsão, estratégias e tendências ficam em "Visão geral", a um clique', () => {
    for (const view of ['skills', 'indicators']) expect(areaOf(view).id).toBe('month')
  })

  it('projeção e meta ficam em "Visão geral", logo depois do resumo', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs.map((tab) => tab.view).slice(0, 3)).toEqual(['story', 'month', 'projection'])
    expect(month.tabs[2]).toMatchObject({ label: 'Projeção e meta', path: '/projecao' })
  })

  it('a evolução da conta e a rotina ficam em "Visão geral"', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs[3]).toMatchObject({ view: 'account-trend', label: 'Evolução da conta', path: '/conta/evolucao' })
    expect(month.tabs[4]).toMatchObject({ view: 'routine', label: 'Rotina semanal', path: '/rotina' })
  })

  it('cada área tem no máximo 8 abas (navegação enxuta)', () => {
    for (const area of navAreas) expect(area.tabs.length, area.label).toBeLessThanOrEqual(8)
  })
})
