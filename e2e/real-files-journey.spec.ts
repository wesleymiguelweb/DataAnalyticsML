import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

/**
 * Jornada completa com as planilhas REAIS do vendedor: da tela vazia à administração dos dados.
 *
 * Não roda sozinha: precisa da pasta com os .xlsx exportados do Mercado Livre (Vendas, Mercado Ads, Métricas):
 *
 *   $env:E2E_REAL_FILES_DIR = "D:\Download"        # PowerShell  (bash: export E2E_REAL_FILES_DIR=~/Downloads)
 *   npm run test:e2e -- e2e/real-files-journey.spec.ts
 *
 * Segurança: o config sobe o servidor com um banco e uma pasta de entrada DESCARTÁVEIS (ver playwright.config.ts);
 * as planilhas são só lidas (enviadas por upload, nunca movidas nem alteradas) e nenhum número delas fica no repositório:
 * o teste calcula os totais direto do XLSX na hora (`e2e/support/source_totals.py`) e exige que o app reproduza.
 * Com `E2E_BASE_URL` (servidor externo) o teste grava no banco desse servidor: aponte só para uma instância descartável.
 *
 * Passo a passo explicado em docs/PASSO_A_PASSO_JORNADA_REAL.md.
 */

const REAL_DIR = process.env.E2E_REAL_FILES_DIR
const FILES = REAL_DIR && fs.existsSync(REAL_DIR)
  ? fs.readdirSync(REAL_DIR)
    .filter((name) => /\.xlsx$/i.test(name) && !name.startsWith('~$'))
    .sort()
    .map((name) => path.join(REAL_DIR, name))
  : []

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const BAD_TEXT = [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/]
const rows = (page: Page) => page.locator('table.ml-import__table tbody tr')

let python = 'python'
try {
  execFileSync('python', ['--version'], { stdio: 'ignore' })
} catch {
  python = 'python3'
}

const upload = (file: string) => ({ name: path.basename(file), mimeType: XLSX, buffer: fs.readFileSync(file) })

async function waitReadingDone(page: Page, expected: number) {
  await expect(rows(page)).toHaveCount(expected, { timeout: 120_000 })
  await expect(page.locator('.ml-import').getByText('Lendo…')).toHaveCount(0, { timeout: 240_000 })
}

async function batchSnapshot(request: APIRequestContext): Promise<string[]> {
  const body = await (await request.get('/api/v1/datasets/batches')).json()
  const items: Array<{ dataset_type: string; status: string; rows_valid: number }> = body.items ?? body
  return items.map((b) => `${b.dataset_type}|${b.status}|${b.rows_valid}`).sort()
}

test.describe('jornada com as planilhas reais do vendedor', () => {
  test.skip(
    FILES.length < 2,
    'Defina E2E_REAL_FILES_DIR com a pasta que tem as planilhas .xlsx (pelo menos duas). Veja docs/PASSO_A_PASSO_JORNADA_REAL.md.',
  )
  test.describe.configure({ mode: 'serial' })
  test.slow()

  let ready = 0

  test('1. tela de importação começa vazia e lê todos os arquivos de uma vez, sem erro', async ({ page }) => {
    await page.goto('/dados/importar')
    await expect(page.getByRole('heading', { name: /Relatórios do Mercado Livre/ })).toBeVisible()
    await page.locator('input[type="file"][accept=".xlsx,.xlsm"]').setInputFiles(FILES)
    await waitReadingDone(page, FILES.length)

    const table = rows(page)
    await expect(table.filter({ hasText: 'Erro' })).toHaveCount(0)
    await expect(table.filter({ hasText: 'Bloqueado' })).toHaveCount(0)
    ready = await table.filter({ hasText: 'Pronto para publicar' }).count()
    expect(ready, 'nenhum arquivo foi reconhecido como relatório do Mercado Livre').toBeGreaterThan(0)
    await expect(page.getByRole('button', { name: new RegExp(`Publicar ${ready} reconhecido`) })).toBeEnabled()
  })

  test('2. publica os reconhecidos e mostra o motivo de qualquer linha em quarentena', async ({ page }) => {
    await page.goto('/dados/importar')
    await page.locator('input[type="file"][accept=".xlsx,.xlsm"]').setInputFiles(FILES)
    await waitReadingDone(page, FILES.length)
    await page.getByRole('button', { name: /Publicar \d+ reconhecido/ }).click()
    await expect(page.locator('.ml-import').getByText('Publicando…')).toHaveCount(0, { timeout: 240_000 })

    await expect(rows(page).filter({ hasText: 'Publicado' })).toHaveCount(ready)
    await expect(rows(page).filter({ hasText: 'Erro' })).toHaveCount(0)

    // Quarentena nunca é silenciosa: toda linha deixada de fora vem com o motivo escrito na tabela.
    const notes = await rows(page).locator('small').allInnerTexts()
    for (const note of notes.filter((text) => /em quarentena/.test(text))) {
      expect(note, 'linha em quarentena sem motivo').toMatch(/em quarentena, fora dos totais: .{12,}/)
    }
  })

  test('3. escolher os mesmos arquivos de novo depois de "Limpar" relê, e o reenvio não duplica', async ({ page }) => {
    await page.goto('/dados/importar')
    const input = page.locator('input[type="file"][accept=".xlsx,.xlsm"]')
    await input.setInputFiles(FILES)
    await waitReadingDone(page, FILES.length)
    await page.getByRole('button', { name: /Publicar \d+ reconhecido/ }).click()
    await expect(page.locator('.ml-import').getByText('Publicando…')).toHaveCount(0, { timeout: 240_000 })
    await expect(rows(page).filter({ hasText: 'Já estava publicado' })).toHaveCount(ready)

    // O defeito que a jornada achou: o campo guardava a seleção e o navegador não disparava `change` ao repetir os mesmos arquivos.
    await page.getByRole('button', { name: 'Limpar' }).click()
    await expect(rows(page)).toHaveCount(0)
    await input.setInputFiles(FILES)
    await waitReadingDone(page, FILES.length)
    await expect(rows(page).filter({ hasText: 'Pronto para publicar' })).toHaveCount(ready)
  })

  test('4. o que o app leu bate com a soma independente de cada planilha de Ads', async ({ request }) => {
    const independent = JSON.parse(
      execFileSync(python, ['-I', path.join('e2e', 'support', 'source_totals.py'), ...FILES], { encoding: 'utf8', maxBuffer: 20_000_000 }),
    ) as Record<string, Record<string, string>>
    const previewField: Record<string, string> = {
      spend: 'spend', revenue: 'attributed_revenue', clicks: 'clicks', impressions: 'impressions', orders: 'orders',
    }

    let compared = 0
    for (const file of FILES) {
      const expected = independent[path.basename(file)]
      if (!expected || Object.keys(expected).length === 0) continue
      const preview = await (await request.post('/api/v1/ml-reports/preview', { multipart: { file: upload(file) } })).json()
      for (const [field, total] of Object.entries(expected)) {
        const shown = preview[previewField[field]]
        if (shown === undefined || shown === null) continue // o resumo desse relatório não expõe este campo
        expect(Math.abs(Number(shown) - Number(total)), `${path.basename(file)}: ${field} do app (${shown}) × planilha (${total})`)
          .toBeLessThan(0.005)
        compared += 1
      }
    }
    expect(compared, 'nenhum total de Ads foi comparado: a pasta não tem relatórios de Mercado Ads?').toBeGreaterThan(0)
  })

  test('5. as telas principais abrem com a base importada, sem erro e sem texto quebrado', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`erro não tratado: ${error.message.slice(0, 200)}`))
    page.on('response', (response) => {
      if (response.url().includes('/api/') && response.status() >= 500) errors.push(`HTTP ${response.status()} em ${response.url()}`)
    })
    const routes = ['/painel', '/ads/marcas', '/ads/campanhas', '/ads/anuncios', '/ads/funil', '/ads/diagnostico', '/conta/evolucao', '/dados/importar']
    for (const route of routes) {
      await page.goto(route)
      await expect(page.locator('nav[aria-label="Áreas"]')).toBeVisible()
      await page.waitForLoadState('networkidle')
      const text = await page.locator('main').innerText()
      expect(text.length, `${route}: tela sem conteúdo`).toBeGreaterThan(80)
      for (const bad of BAD_TEXT) expect(text, `${route}: texto quebrado ${bad}`).not.toMatch(bad)
    }
    expect(errors).toEqual([])
  })

  test('6. administração: auditoria, reversão de lote, reimportação, backup e restauração', async ({ request }) => {
    const before = await batchSnapshot(request)
    expect(before.length).toBeGreaterThan(0)

    // Auditoria: toda publicação está registrada.
    const audit = await (await request.get('/api/v1/admin/audit', { params: { page_size: 200 } })).json()
    const actions: string[] = audit.items.map((item: { action: string }) => item.action)
    expect(actions.filter((action) => action === 'import.commit').length).toBeGreaterThanOrEqual(ready)

    // Backup antes de mexer.
    const exported = await request.post('/api/v1/admin/backup/export')
    expect(exported.status()).toBe(200)
    const zip = await exported.body()
    expect(zip.subarray(0, 2).toString('latin1')).toBe('PK')

    // Reverte um lote: ele sai das telas, vira "rolled_back" e a auditoria registra o motivo.
    const batches = (await (await request.get('/api/v1/datasets/batches')).json()).items as Array<{
      batch_id: string; dataset_type: string; status: string; rows_valid: number
    }>
    const target = batches.find((batch) => batch.status === 'active')
    expect(target, 'nenhum lote ativo para reverter').toBeTruthy()
    const rolled = await request.post(`/api/v1/datasets/batches/${target!.batch_id}/rollback`, { form: { reason: 'jornada real: reverter e reimportar' } })
    expect(rolled.status()).toBe(200)
    expect((await batchSnapshot(request)).some((line) => line.includes('|rolled_back|'))).toBe(true)
    const audit2 = await (await request.get('/api/v1/admin/audit', { params: { page_size: 200 } })).json()
    expect(audit2.items.some((item: { action: string }) => item.action === 'import.rollback')).toBe(true)

    // Reimportar tudo: só o arquivo do lote revertido vira lote novo; os demais já estavam publicados.
    let fresh = 0
    for (const file of FILES) {
      const body = await (await request.post('/api/v1/ml-reports/commit', { multipart: { file: upload(file), confirm: 'true' } })).json()
      if (body.idempotent === false) {
        fresh += 1
        expect(body.rows_valid).toBe(target!.rows_valid)
      }
    }
    expect(fresh, 'exatamente um arquivo deve recriar o lote revertido').toBe(1)

    // Restaurar o backup devolve o estado de antes de tudo isto. Confirmação errada não faz nada.
    const wrong = await request.post('/api/v1/admin/backup/restore', { multipart: { file: { name: 'b.zip', mimeType: 'application/zip', buffer: zip }, confirm: 'restore' } })
    expect(wrong.status()).toBe(422)
    const restored = await request.post('/api/v1/admin/backup/restore', { multipart: { file: { name: 'b.zip', mimeType: 'application/zip', buffer: zip }, confirm: 'RESTORE' } })
    expect(restored.status()).toBe(200)
    expect((await restored.json()).restored).toBe(true)
    expect(await batchSnapshot(request)).toEqual(before)
  })
})
