import { expect, test, type Page } from '@playwright/test'
import { navAreas } from '../src/app/navigation'

/**
 * Frontend e roteador reais em Chromium; respostas de API são simuladas e não há banco/conta real.
 * O foco desta spec é o que jsdom não prova: top layer, inert, Tab/Shift+Tab e geometria em mobile.
 * A saúde dos dados/telas continua sendo responsabilidade de screens-audit.spec.ts.
 */
const tabs = navAreas.flatMap((area) => area.tabs)
const period = { from: '2025-04-01', to: '2025-06-30', label: 'Trimestre de teste' }

async function fixture(page: Page, authenticated: boolean | null = null) {
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/v1/events/stream') {
      await route.fulfill({ contentType: 'text/event-stream', body: ': teste de navegação\n\n' })
      return
    }
    const responses: Record<string, unknown> = {
      '/api/v1/auth/status': {
        enabled: authenticated !== null, authenticated: authenticated === true, operators: 1,
        principal: authenticated ? { operator_id: 'viewer', name: 'Leitura de teste', role: 'viewer' } : null,
      },
      '/api/v1/company/profile': { tax_regime_label: 'Não declarado' },
      '/api/v1/query/catalog': { data_range: { vendas: null, ads: [] } },
      '/api/v1/management/story': { status: 'empty', message: 'Base sintética vazia para testar navegação.' },
    }
    if (!(pathname in responses)) {
      await route.fulfill({ status: 501, json: { detail: `Fora do escopo desta fixture: ${pathname}` } })
      return
    }
    await route.fulfill({ json: responses[pathname] })
  })
  await page.addInitScript((value) => localStorage.setItem('dash.periodo', JSON.stringify(value)), period)
  // A rota inexistente evita depender de dados de uma tela. A busca deve continuar disponível no shell.
  await page.goto('/rota-inexistente-para-teste')
}

test('diálogo nativo prende o foco, preserva consulta/período e abre a rota real', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await fixture(page, true)
  const trigger = page.getByRole('button', { name: 'Buscar telas', exact: true })
  await expect(trigger).toBeVisible()
  const origin = page.getByRole('button', { name: /^Usar tema (claro|escuro)$/ })
  await origin.focus()
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Ir para uma tela' })
  const input = dialog.getByRole('combobox', { name: 'Buscar uma tela' })
  await expect(input).toBeFocused()
  await expect(dialog.getByRole('option')).toHaveCount(tabs.length)
  await expect(dialog).toHaveJSProperty('open', true)
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
  for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  }
  await dialog.getByRole('button', { name: 'Fechar busca' }).focus()
  await page.keyboard.press('Control+k')
  await expect(input).toBeFocused()
  await input.fill('sem correspondencia xyz')
  await expect(dialog.getByRole('status')).toHaveText('0 telas encontradas')
  await expect(input).not.toHaveAttribute('aria-activedescendant')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/rota-inexistente-para-teste$/)
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(origin).toBeFocused()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')

  await trigger.click()
  await expect(input).toHaveValue('')
  await input.fill('MES ATUAL')
  await expect(dialog.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/historia$/)
  await expect(page.getByRole('heading', { name: 'História do mês', exact: true })).toBeVisible()
  await expect(trigger).toBeFocused()
  await expect(page.getByRole('button', { name: 'Sair da sessão' })).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('dash.periodo') ?? 'null'))).toEqual(period)
  expect(errors).toEqual([])
})

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 300 }]) {
  test(`mobile ${viewport.width}×${viewport.height}: busca, último resultado e fechar permanecem alcançáveis`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await fixture(page)
    const trigger = page.getByRole('button', { name: 'Buscar telas', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Ir para uma tela' })
    const input = dialog.getByRole('combobox')
    await expect(input).toBeFocused()
    await page.keyboard.press('ArrowUp')
    const last = dialog.getByRole('option').last()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    await expect(last).toBeInViewport()
    const box = await dialog.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await input.fill('zzzz inexistente')
    await expect(dialog.getByText('Nenhuma tela encontrada. Tente outro nome ou área.')).toBeInViewport()
    await dialog.getByRole('button', { name: 'Fechar busca' }).click()
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
  })
}

test('com login obrigatório, a busca e o atalho não contornam o AuthGate', async ({ page }) => {
  await fixture(page, false)
  await expect(page.getByRole('heading', { name: 'Entrar no Dash Analytics' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Buscar telas' })).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
