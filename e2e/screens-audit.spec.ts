import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { navAreas } from '../src/app/navigation'

/**
 * Auditoria de todas as telas do aplicativo, num navegador real, com a base sintética de e2e/fixtures
 * (Ads por campanha, Ads por anúncio e Vendas). Para cada aba de src/app/navigation.ts:
 *
 * - abre o endereço, espera a tela assentar e confere a navegação (aba ativa, trilha, menu);
 * - falha com erro de JavaScript, resposta 4xx/5xx da API, alerta de erro visível (`role="alert"`), texto quebrado
 *   ("undefined", "NaN", "[object Object]"…), tela sem conteúdo, gráfico em branco ou sem descrição acessível,
 *   botão ou campo sem nome acessível e página que rola na horizontal;
 * - registra como achado (não falha) só o que é preferência de qualidade: gráfico sem título visível.
 *
 * O que NENHUM detector mecânico decide: se um "R$ 0,00" é zero verdadeiro ou ausência disfarçada. Isso se
 * confere lendo a tela contra a base (ex.: sem Relatório de Vendas, faturamento tem de ser "—", não R$ 0,00).
 *
 * Variáveis opcionais:
 * - AUDIT_CLICKS=1       também clica nos botões/abas/seletores de cada tela (passe "macaco", sem ações
 *                        destrutivas) e confere a tela depois de cada clique;
 * - E2E_BASE_URL         usa um servidor já de pé (ex.: base real descartável) e não importa as fixtures;
 * - AUDIT_SHOTS_DIR      grava um screenshot de cada tela nesta pasta;
 * - AUDIT_REPORT         acrescenta achados, cliques e defeitos neste arquivo, um JSON por linha (JSON Lines).
 *                        Apague o arquivo antes de uma nova rodada.
 */

const EXTERNAL = Boolean(process.env.E2E_BASE_URL)
const WITH_CLICKS = process.env.AUDIT_CLICKS === '1'
const SHOTS_DIR = process.env.AUDIT_SHOTS_DIR
const REPORT_FILE = process.env.AUDIT_REPORT
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const FIXTURES = ['ads-por-campanha.xlsx', 'ads-por-anuncio.xlsx', 'vendas.xlsx']

type Note = { screen: string; kind: string; detail: string }
const notes: Note[] = []

/** Texto que nunca deve aparecer numa tela que carregou bem. */
const BAD_TEXT: Array<[RegExp, string]> = [
  [/\bundefined\b/, 'texto "undefined"'],
  [/\bNaN\b/, 'texto "NaN"'],
  [/\[object Object\]/, 'texto "[object Object]"'],
  [/\bInfinity\b/, 'texto "Infinity"'],
  [/Invalid Date/, 'data inválida'],
  [/Não foi possível/, 'mensagem de erro "Não foi possível…"'],
  [/Esta tela falhou ao abrir/, 'erro de rota'],
  [/Tela não encontrada/, 'rota inexistente'],
  [/em formato inesperado/, 'resposta da API fora do contrato'],
  [/Falha na requisição/, 'falha de requisição'],
]

/** Controles que o passe "macaco" nunca aciona: apagam, restauram, saem ou mexem em pastas do servidor. */
const NEVER_CLICK = /exclu|apag|remov|revert|restaur|sair|deslog|delet|descart|zerar|sincroniz|baixar|download/i

/** JSON Lines: o Playwright reinicia o worker depois de uma falha, e um array em memória se perderia. */
function appendReport(entries: Note[]): void {
  if (!REPORT_FILE || entries.length === 0) return
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true })
  fs.appendFileSync(REPORT_FILE, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf-8')
}

function watch(page: Page) {
  const consoleErrors: string[] = []
  const apiFailures: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().replace(/\s+/g, ' ').slice(0, 240))
  })
  page.on('pageerror', (error) => consoleErrors.push(`erro não tratado: ${error.message.slice(0, 240)}`))
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/') && response.status() >= 400) {
      apiFailures.push(`${response.status()} ${response.request().method()} ${url.pathname}`)
    }
  })
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? ''
    if (!failure.includes('ERR_ABORTED')) apiFailures.push(`FALHOU ${request.method()} ${new URL(request.url()).pathname} ${failure}`)
  })
  return { consoleErrors, apiFailures }
}

/** Espera a tela parar de mudar: sem carregamento em curso e com o mesmo conteúdo por ~750 ms. */
async function settle(page: Page, maxMs = 20_000): Promise<void> {
  const started = Date.now()
  let previous = ''
  let stable = 0
  while (Date.now() - started < maxMs) {
    const state = await page.evaluate(() => ({
      busy: document.querySelectorAll('[aria-busy="true"], [role="progressbar"]').length,
      signature: `${document.body.innerText.length}:${document.querySelectorAll('canvas').length}`,
    }))
    if (state.busy === 0 && state.signature === previous) {
      stable += 1
      if (stable >= 3) return
    } else {
      stable = 0
    }
    previous = state.signature
    await page.waitForTimeout(250)
  }
}

async function textProblems(page: Page): Promise<string[]> {
  const text = await page.locator('main').innerText()
  const problems: string[] = []
  for (const [pattern, label] of BAD_TEXT) {
    const match = pattern.exec(text)
    if (match) {
      const around = text.slice(Math.max(0, match.index - 40), match.index + 70).replace(/\s+/g, ' ')
      problems.push(`${label}: «…${around}…»`)
    }
  }
  // `role="alert"` é a marca de erro neste código (login, importação, projeção…). O tom negativo do Callout NÃO
  // serve: ele também é usado em insights ("gasto em anúncios que não venderam"), que não são erro.
  for (const alert of await page.locator('[role="alert"]:visible').allInnerTexts()) {
    problems.push(`alerta de erro visível: ${alert.replace(/\s+/g, ' ').slice(0, 160)}`)
  }
  return problems
}

type ChartInfo = { w: number; h: number; painted: number; labeled: boolean; titled: boolean }

async function chartsOf(page: Page): Promise<ChartInfo[]> {
  // Canvas decorativo (aria-hidden, ex.: grade de fundo do cabeçalho) não é gráfico: não entra na auditoria.
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('main canvas:not([aria-hidden="true"])'))
      .map((node) => {
        const canvas = node as HTMLCanvasElement
        const rect = canvas.getBoundingClientRect()
        let painted = 0
        try {
          const context = canvas.getContext('2d')
          if (context && canvas.width > 0 && canvas.height > 0) {
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data
            let count = 0
            for (let index = 3; index < data.length; index += 4) if (data[index] !== 0) count += 1
            painted = count / (canvas.width * canvas.height)
          }
        } catch {
          painted = -1
        }
        const card = canvas.closest('section, article, .panel, .mv-card, .ds-card, .calc-card, .chart-panel')
        return {
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          painted: Number(painted.toFixed(4)),
          labeled: Boolean(canvas.closest('[role="img"][aria-label], [aria-label]')),
          titled: Boolean(card?.querySelector('h1, h2, h3, h4, h5')),
        }
      })
      .filter((chart) => chart.w > 0 && chart.h > 0),
  )
}

async function accessibilityOf(page: Page) {
  return page.evaluate(() => {
    // Nome acessível: aria-label, title ou texto. Elemento em painel oculto (visibility:hidden) não está na
    // árvore de acessibilidade e `innerText` vem vazio nele: não conta como controle sem nome.
    const label = (element: Element) =>
      (element.getAttribute('aria-label') || element.getAttribute('title') || (element as HTMLElement).innerText || element.textContent || '').trim()
    const visible = (element: Element) =>
      (element as HTMLElement).offsetParent !== null && getComputedStyle(element).visibility !== 'hidden'
    const buttons = Array.from(document.querySelectorAll('main button')).filter((b) => visible(b) && !label(b))
    const fields = Array.from(document.querySelectorAll('main input:not([type="hidden"]), main select, main textarea')).filter(
      (field) =>
        visible(field) &&
        !(field.getAttribute('aria-label') || field.getAttribute('aria-labelledby') || field.getAttribute('title') || (field as HTMLInputElement).labels?.length),
    )
    return {
      buttonsWithoutName: buttons.length,
      fieldsWithoutLabel: fields.length,
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    }
  })
}

/** Passe "macaco": aciona controles visíveis e confere a tela depois de cada um. */
async function exercise(page: Page, defects: string[]): Promise<number> {
  const startPath = new URL(page.url()).pathname
  const done = new Set<string>()
  let clicks = 0
  for (let round = 0; round < 14; round += 1) {
    const candidates = page.locator('main button:not([disabled]):visible, main [role="tab"]:visible, main summary:visible, main [role="switch"]:visible')
    const total = await candidates.count()
    let picked: { index: number; name: string } | null = null
    for (let index = 0; index < total; index += 1) {
      const element = candidates.nth(index)
      const name = ((await element.getAttribute('aria-label')) ?? (await element.innerText().catch(() => '')) ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60)
      if (!name || NEVER_CLICK.test(name) || done.has(name)) continue
      picked = { index, name }
      break
    }
    if (!picked) break
    done.add(picked.name)
    try {
      await candidates.nth(picked.index).click({ timeout: 4000 })
      clicks += 1
    } catch {
      continue
    }
    await settle(page, 6000)
    await page.keyboard.press('Escape')
    if (new URL(page.url()).pathname !== startPath) {
      await page.goto(startPath)
      await settle(page, 10_000)
    }
    for (const problem of await textProblems(page)) defects.push(`após clicar em «${picked.name}»: ${problem}`)
  }
  const selects = page.locator('main select:visible')
  const selectCount = Math.min(await selects.count(), 6)
  for (let index = 0; index < selectCount; index += 1) {
    const options = await selects.nth(index).locator('option').count()
    if (options < 2) continue
    try {
      await selects.nth(index).selectOption({ index: 1 }, { timeout: 3000 })
      clicks += 1
    } catch {
      continue
    }
    await settle(page, 6000)
    for (const problem of await textProblems(page)) defects.push(`após mudar o seletor ${index + 1}: ${problem}`)
  }
  return clicks
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return
  fs.mkdirSync(SHOTS_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

function slug(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

async function auditPath(page: Page, testInfo: TestInfo, screen: string, route: string, expectedTab?: string): Promise<void> {
  const { consoleErrors, apiFailures } = watch(page)
  const defects: string[] = []

  const response = await page.goto(route)
  expect(response?.status(), `GET ${route}`).toBeLessThan(400)
  await settle(page)

  await expect(page.locator('nav[aria-label="Áreas"]')).toBeVisible()
  if (expectedTab) {
    await expect(page.getByRole('navigation', { name: 'Trilha de navegação' }).locator('[aria-current="page"]')).toHaveText(expectedTab)
  }

  const contentLength = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim().length
  if (contentLength < 120) defects.push(`tela praticamente vazia (${contentLength} caracteres)`)

  defects.push(...(await textProblems(page)))
  for (const failure of apiFailures) defects.push(`API: ${failure}`)
  for (const error of consoleErrors) defects.push(`console: ${error}`)

  const charts = await chartsOf(page)
  charts.forEach((chart, index) => {
    if (chart.painted === 0) defects.push(`gráfico ${index + 1} (${chart.w}×${chart.h}) em branco`)
  })
  const unlabeled = charts.filter((chart) => !chart.labeled).length
  const untitled = charts.filter((chart) => !chart.titled).length
  // Descrição acessível, nome de controle e largura da página são regras, não preferências: falham o teste.
  if (unlabeled) defects.push(`${unlabeled} de ${charts.length} gráfico(s) sem descrição acessível (role="img" + aria-label): use <Chart label="…">`)
  if (untitled) notes.push({ screen, kind: 'grafico_sem_titulo', detail: `${untitled} de ${charts.length} gráfico(s) sem título no cartão` })

  const accessibility = await accessibilityOf(page)
  if (accessibility.buttonsWithoutName) defects.push(`${accessibility.buttonsWithoutName} botão(ões) sem nome acessível`)
  if (accessibility.fieldsWithoutLabel) defects.push(`${accessibility.fieldsWithoutLabel} campo(s) sem rótulo acessível (placeholder não é rótulo)`)
  if (accessibility.horizontalOverflow) defects.push('a página rola na horizontal (conteúdo mais largo que a janela): envolva tabelas largas em .table-wrap')

  await shoot(page, slug(screen))
  notes.push({ screen, kind: 'graficos', detail: `${charts.length} gráfico(s), ${charts.length - unlabeled} com descrição` })
  appendReport(notes.filter((note) => note.screen === screen))

  if (WITH_CLICKS) {
    const clicks = await exercise(page, defects)
    const clickNote: Note = { screen, kind: 'cliques', detail: `${clicks} controle(s) acionado(s)` }
    notes.push(clickNote)
    appendReport([clickNote])
    for (const failure of apiFailures) {
      const entry = `API: ${failure}`
      // 4xx de validação ao acionar botão sem preencher o formulário é esperado; 5xx e quedas não são.
      if (/^API: (5\d\d|FALHOU)/.test(entry) && !defects.includes(entry)) defects.push(entry)
    }
    for (const error of consoleErrors) {
      const entry = `console: ${error}`
      if (!defects.includes(entry) && !/status of 4\d\d/.test(error)) defects.push(entry)
    }
  }

  // Os defeitos também vão para o relatório: o resumo do Playwright trunca mensagens longas e some quando o worker reinicia.
  appendReport(defects.map((detail) => ({ screen, kind: 'defeito', detail })))
  await testInfo.attach('achados', { body: JSON.stringify({ defects, notes: notes.filter((n) => n.screen === screen) }, null, 2), contentType: 'application/json' })
  expect(defects.join('\n'), `defeitos em ${screen}`).toBe('')
}

test.setTimeout(WITH_CLICKS ? 180_000 : 60_000)

test('prepara a base sintética (Ads por campanha, Ads por anúncio e Vendas)', async ({ request }) => {
  test.skip(EXTERNAL, 'servidor externo: a base já está carregada')
  for (const name of FIXTURES) {
    const response = await request.post('/api/v1/ml-reports/commit', {
      multipart: {
        file: { name, mimeType: XLSX, buffer: fs.readFileSync(path.join('e2e', 'fixtures', name)) },
        confirm: 'true',
      },
    })
    expect([200, 201], `importar ${name}: ${await response.text()}`).toContain(response.status())
  }
})

for (const area of navAreas) {
  for (const tab of area.tabs) {
    test(`tela › ${area.label} › ${tab.label}`, async ({ page }, testInfo) => {
      await auditPath(page, testInfo, `${area.label} › ${tab.label}`, tab.path, tab.label)
    })
  }
}

// Seções de Configurações (rota com parâmetro opcional): cada uma abre sem erro.
for (const section of ['margem', 'ads', 'sistema']) {
  test(`tela › Dados › Configurações › ${section}`, async ({ page }, testInfo) => {
    await auditPath(page, testInfo, `Dados › Configurações › ${section}`, `/dados/configuracoes/${section}`)
  })
}

test('controle negativo: o detector reprova texto quebrado, alerta de erro e gráfico em branco', async ({ page }) => {
  // Sem este teste, "todas as telas passaram" poderia significar apenas "o detector não detecta nada".
  await page.goto('/historia')
  await settle(page)
  await page.evaluate(() => {
    const main = document.querySelector('main')
    const alert = document.createElement('div')
    alert.setAttribute('role', 'alert')
    alert.textContent = 'Não foi possível montar o painel: valor undefined, NaN e [object Object]'
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 120
    main?.append(alert, canvas)
  })
  const problems = (await textProblems(page)).join(' | ')
  for (const expected of ['"undefined"', '"NaN"', 'object Object', 'Não foi possível', 'alerta de erro visível']) {
    expect(problems, `o detector deveria acusar ${expected}`).toContain(expected)
  }
  expect((await chartsOf(page)).some((chart) => chart.painted === 0), 'gráfico em branco deveria ser acusado').toBe(true)
})

test('navegação: menu, abas, trilha, voltar/avançar e recarregar mantêm a tela', async ({ page }) => {
  // 36 abas em sequência, cada uma esperando a tela assentar: longo por natureza. Com a máquina carregada passava dos
  // 60 s do padrão (estourava dentro do `settle`, sem nenhuma tela quebrada).
  test.slow()
  const { consoleErrors } = watch(page)
  await page.goto('/historia')
  await settle(page)

  const menu = page.locator('nav[aria-label="Áreas"]')
  for (const area of navAreas) {
    await menu.getByRole('link', { name: area.label }).click()
    await settle(page, 8000)
    await expect(page.getByRole('navigation', { name: 'Trilha de navegação' }).locator('li').first()).toHaveText(area.label)
    const labels = await page.locator(`nav[aria-label="Abas de ${area.label}"] a`).allInnerTexts()
    if (area.tabs.length > 1) expect(labels, `abas de ${area.label}`).toEqual(area.tabs.map((tab) => tab.label))

    for (const tab of area.tabs) {
      if (area.tabs.length > 1) await page.locator(`nav[aria-label="Abas de ${area.label}"]`).getByRole('link', { name: tab.label, exact: true }).click()
      else await page.goto(tab.path)
      await settle(page, 8000)
      await expect(page).toHaveURL(new RegExp(`${tab.path}$`))
      await expect(page.getByRole('navigation', { name: 'Trilha de navegação' }).locator('[aria-current="page"]')).toHaveText(tab.label)
      if (area.tabs.length > 1) {
        await expect(page.locator(`nav[aria-label="Abas de ${area.label}"] a[aria-current="page"]`)).toHaveText(tab.label)
      }
    }
  }

  // Voltar/avançar do navegador e F5 mantêm a tela aberta.
  await page.goto('/ads/campanhas')
  await settle(page, 8000)
  await page.goto('/resultado/dre-mes')
  await settle(page, 8000)
  await page.goBack()
  await expect(page).toHaveURL(/\/ads\/campanhas$/)
  await page.goForward()
  await expect(page).toHaveURL(/\/resultado\/dre-mes$/)
  await page.reload()
  await settle(page, 8000)
  await expect(page).toHaveURL(/\/resultado\/dre-mes$/)
  await expect(page.getByRole('navigation', { name: 'Trilha de navegação' }).locator('[aria-current="page"]')).toHaveText('DRE do mês')

  // Endereço inexistente: aviso claro e o menu continua de pé.
  await page.goto('/rota-que-nao-existe')
  await expect(page.getByText('Tela não encontrada')).toBeVisible()
  await expect(menu).toBeVisible()
  expect(consoleErrors.filter((error) => !/status of 4\d\d/.test(error))).toEqual([])
})

test.afterAll(() => {
  const byKind = new Map<string, number>()
  for (const note of notes) byKind.set(note.kind, (byKind.get(note.kind) ?? 0) + 1)
  // eslint-disable-next-line no-console
  console.log(`achados de qualidade: ${JSON.stringify(Object.fromEntries(byKind))}`)
})
