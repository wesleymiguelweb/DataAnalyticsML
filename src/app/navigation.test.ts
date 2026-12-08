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
})
