import path from 'node:path'
import { expect, test } from '@playwright/test'

const fixtures = [
  path.join('e2e', 'fixtures', 'ads-por-anuncio.xlsx'),
  path.join('e2e', 'fixtures', 'ads-por-campanha.xlsx'),
]

/**
 * Caminho de ouro da rotina: importar planilhas → a base alimenta as telas → definir a verba
 * da marca → simular e salvar o plano → registrar a ação aplicada. Banco descartável por
 * execução (ver playwright.config.ts); fixtures sintéticas geradas por generate_fixtures.py.
 */
test('importar bases alimenta o sistema até o plano de verba salvo', async ({ page }) => {
  // 1) Importar as duas planilhas pela tela de importação do Mercado Livre.
  await page.goto('/dados/importar')
  await expect(page.getByRole('heading', { name: /Relatórios do Mercado Livre/ })).toBeVisible()
  await page.locator('input[type="file"][accept=".xlsx,.xlsm"]').setInputFiles(fixtures)
  await expect(page.getByText('Pronto para publicar').first()).toBeVisible({ timeout: 60_000 })

  const publish = page.getByRole('button', { name: /Publicar 2 reconhecidos/ })
  await expect(publish).toBeEnabled({ timeout: 60_000 })
  await publish.click()

  await expect(page.getByText('Publicado').first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/6 linhas de campanha por período/)).toBeVisible({ timeout: 60_000 })

  // 2) A tela inicial lê a base publicada sem erro.
  await page.goto('/historia')
  await expect(page.getByText('Mês atual', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/Não foi possível/i)).toHaveCount(0)

  // 2b) Painel do vendedor no Painel completo: KPIs e barras das campanhas importadas.
  await page.goto('/painel')
  await expect(page.getByRole('heading', { name: 'Painel do vendedor' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('Gasto × receita por campanha')).toBeVisible({ timeout: 60_000 })
  // Exato: a nota de conciliação do Painel (marcas × KPIs vêm de relatórios diferentes) também cita este valor no texto.
  await expect(page.getByText('R$ 1.470,00', { exact: true })).toBeVisible({ timeout: 60_000 })

  // 3) Verba por marca: definir o limite mensal da Toyng pela aba Regras.
  await page.goto('/ads/marcas')
  await expect(page.getByRole('heading', { name: /Verba por marca — dezembro de 2026/ })).toBeVisible({ timeout: 60_000 })
  await page.getByLabel('Limite de Toyng').fill('1.000,00')
  await page.getByRole('button', { name: /Salvar regras/ }).click()
  await expect(page.getByText(/Regras salvas/)).toBeVisible({ timeout: 60_000 })

  // 4) Plano do mês: simular com ACOS alvo, ver a distribuição e salvar a versão 1.
  await page.getByRole('button', { name: 'Plano do mês' }).click()
  await expect(page.getByRole('heading', { name: /Plano de verba por marca — dezembro de 2026/ })).toBeVisible()
  await page.getByLabel('ACOS alvo em percentual').fill('25')
  await page.getByRole('button', { name: 'Simular plano' }).click()
  await expect(page.getByRole('heading', { name: 'Onde aplicar' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('Toyng [A]').first()).toBeVisible()
  await page.getByRole('button', { name: 'Salvar plano' }).click()
  await expect(page.getByText(/Plano v1 salvo/)).toBeVisible({ timeout: 60_000 })

  // 5) Diário de ações: registrar o que foi aplicado e ver na lista.
  await page.getByLabel('Valor da ação').fill('180,00')
  await page.getByRole('button', { name: 'Registrar ação' }).click()
  await expect(page.getByText(/Ação registrada/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText('R$ 180,00').first()).toBeVisible()
})
