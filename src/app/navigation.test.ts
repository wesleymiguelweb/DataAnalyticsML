import { describe, expect, it } from 'vitest'
import { DEFAULT_PATH, areaOf, navAreas, pathOf, viewOfPath } from './navigation'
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

  it('endereços antigos de Empresa e Sistema levam às seções de Configurações', () => {
    expect(pathOf('company')).toBe('/dados/configuracoes/margem')
    expect(pathOf('admin')).toBe('/dados/configuracoes/sistema')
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

  it('Análises abre pelo painel estratégico e mantém uma aba por tipo, com a descritiva no endereço antigo da bancada', () => {
    const analyses = navAreas.find((area) => area.id === 'analyses')!
    expect(analyses.tabs.map((tab) => tab.label)).toEqual(['Painel estratégico', 'Descritiva', 'Exploratória', 'Diagnóstica', 'Preditiva'])
    expect(analyses.tabs.map((tab) => tab.view)).toEqual(['premium-panel', 'analysis', 'analysis-exploratory', 'analysis-diagnostic', 'analysis-predictive'])
    expect(pathOf('premium-panel')).toBe('/analises/painel')
    expect(viewOfPath('/analises/painel')).toBe('premium-panel')
    expect(areaOf('premium-panel').id).toBe('analyses')
    expect(pathOf('analysis')).toBe('/ferramentas/analise')
    expect(viewOfPath('/analises/preditiva')).toBe('analysis-predictive')
    expect(areaOf('analysis').id).toBe('analyses')
  })

  it('nenhuma das telas anteriores à reorganização sumiu, e nenhum endereço mudou (favoritos e F5 continuam valendo)', () => {
    const before: Record<string, string> = {
      story: '/historia', month: '/resumo', overview: '/painel',
      'sales-products': '/vendas/produtos', 'sales-listings': '/vendas/funil-anuncios', 'sales-period': '/vendas/mes',
      'sales-cancel': '/vendas/cancelamentos', query: '/vendas/consulta',
      'ads-brand': '/ads/marcas', 'ads-budget': '/ads/verba', 'ads-cpc': '/ads/cpc', 'ads-listings': '/ads/anuncios',
      'ads-campaigns': '/ads/campanhas', advertising: '/ads/publicidade', cockpit: '/ads/funil',
      'dre-monthly': '/resultado/dre-mes', dre: '/resultado/pedido-sku', cashflow: '/resultado/fluxo-de-caixa',
      'company-dre': '/resultado/dre-empresa',
      import: '/dados/importar', planning: '/dados/custos', settings: '/dados/configuracoes',
      calculator: '/ferramentas/calculadora', promotions: '/ferramentas/promocoes', skills: '/ferramentas/estrategias',
      indicators: '/ferramentas/tendencias', analysis: '/ferramentas/analise', skus: '/ferramentas/produtos',
      budget: '/ferramentas/envelopes', tools: '/ferramentas/outras',
    }
    for (const [view, path] of Object.entries(before)) {
      expect(tabs.some((tab) => tab.view === view), `tela ${view} sumiu do menu`).toBe(true)
      expect(pathOf(view), `endereço de ${view} mudou`).toBe(path)
    }
  })

  it('previsão, estratégias e tendências ficam em "Visão geral", a um clique, e não 3 níveis abaixo de "Ferramentas"', () => {
    for (const view of ['skills', 'indicators']) expect(areaOf(view).id).toBe('month')
  })

  it('projeção e meta ficam em "Visão geral", logo depois do resumo', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs.map((tab) => tab.view).slice(0, 3)).toEqual(['story', 'month', 'projection'])
    expect(month.tabs[2]).toMatchObject({ label: 'Projeção e meta', path: '/projecao' })
  })

  it('a evolução da conta fica em "Visão geral", depois da projeção, com endereço próprio', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs[3]).toMatchObject({ view: 'account-trend', label: 'Evolução da conta', path: '/conta/evolucao' })
    expect(viewOfPath('/conta/evolucao')).toBe('account-trend')
  })

  it('a rotina (diário, semanal, 30/60/90) fica em "Visão geral", depois da evolução da conta', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs[4]).toMatchObject({ view: 'routine', label: 'Rotina semanal', path: '/rotina' })
    expect(viewOfPath('/rotina')).toBe('routine')
  })

  it('os indicadores por período usam os dados importados; a tela antiga de tendências fica em "Dados"', () => {
    const month = navAreas.find((area) => area.id === 'month')!
    expect(month.tabs.find((tab) => tab.view === 'indicators')).toMatchObject({ label: 'Indicadores por período', path: '/ferramentas/tendencias' })
    expect(areaOf('indicators-legacy').id).toBe('data')
    expect(pathOf('indicators-legacy')).toBe('/ferramentas/tendencias-antigo')
  })

  it('o controle por envelope não é a porta de entrada de nenhuma área e fica fora do caminho principal', () => {
    expect(navAreas.every((area) => area.tabs[0].view !== 'budget')).toBe(true)
    expect(areaOf('budget').id).toBe('data')
    expect(tabs.find((tab) => tab.view === 'budget')?.label).toMatch(/avançado/i)
  })

  it('"Publicidade" abre pelo diagnóstico das campanhas, não por uma tabela de verba para digitar', () => {
    const ads = navAreas.find((area) => area.id === 'ads')!
    expect(ads.tabs[0]).toMatchObject({ view: 'ads-diagnosis', label: 'Diagnóstico', path: '/ads/diagnostico' })
    expect(ads.tabs.map((tab) => tab.view)).toContain('ads-budget')
  })

  it('a verba por marca fica em "Publicidade" no mesmo endereço de antes, com o plano dentro da página', () => {
    const ads = navAreas.find((area) => area.id === 'ads')!
    expect(ads.tabs.find((tab) => tab.view === 'ads-brand')).toMatchObject({ label: 'Verba por marca', path: '/ads/marcas' })
    expect(pathOf('ads-brand')).toBe('/ads/marcas')
  })

  it('o Laboratório SQL fica em "Dados", num endereço próprio', () => {
    expect(areaOf('lab').id).toBe('data')
    expect(pathOf('lab')).toBe('/dados/laboratorio')
    expect(viewOfPath('/dados/laboratorio')).toBe('lab')
    expect(tabs.find((tab) => tab.view === 'lab')?.label).toBe('Laboratório SQL')
  })

  it('a inteligência comercial abre o "Financeiro": é a única leitura de resultado que as planilhas sustentam sozinhas', () => {
    const result = navAreas.find((area) => area.id === 'result')!
    expect(result.tabs[0]).toMatchObject({ view: 'intelligence', label: 'Inteligência comercial', path: '/inteligencia' })
    expect(viewOfPath('/inteligencia')).toBe('intelligence')
    expect(result.tabs.map((tab) => tab.view)).toContain('dre-monthly')
  })

  it('a conferência de fontes fica em "Dados": é checagem de origem, não leitura de negócio', () => {
    expect(areaOf('source-check').id).toBe('data')
    expect(pathOf('source-check')).toBe('/dados/conferencia')
    expect(viewOfPath('/dados/conferencia')).toBe('source-check')
  })

  it('as quatro telas que são a mesma consulta (presets e livre) ficam juntas em "Produtos"', () => {
    for (const view of ['sales-products', 'sales-period', 'sales-cancel', 'query']) {
      expect(areaOf(view).id, view).toBe('sales')
    }
    expect(pathOf('query')).toBe('/vendas/consulta')
  })

  it('cada área tem no máximo 8 abas (33 abas em 6 áreas era o problema)', () => {
    for (const area of navAreas) expect(area.tabs.length, area.label).toBeLessThanOrEqual(8)
  })
})
