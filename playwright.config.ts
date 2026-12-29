import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

// Servidor Node (server.ts) com estado JSON temporário e único por execução:
// nunca toca em data/*.json real do vendedor (relatórios persistidos, growth-actions,
// planning/budget/cpc). Nome único por carregamento: o worker recarrega este arquivo
// já com o servidor de pé — apagar arquivo recente derrubaria o estado em uso.
const stamp = Date.now()
const stateDir = path.join(os.tmpdir(), `dash-analytics-e2e-${stamp}`)
const stateFile = (name: string) => path.join(stateDir, name)
// Limpeza só de execuções antigas (>1h).
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!name.startsWith('dash-analytics-e2e-')) continue
  try {
    const full = path.join(os.tmpdir(), name)
    if (Date.now() - fs.statSync(full).mtimeMs > 3_600_000) fs.rmSync(full, { force: true, recursive: true })
  } catch { /* em uso por outra execução */ }
}

// E2E_BASE_URL aponta para um servidor já de pé (ex.: auditoria com uma base real descartável): o
// config não sobe servidor próprio nem toca em banco algum.
const external = process.env.E2E_BASE_URL

export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: external ?? 'http://127.0.0.1:8011',
    trace: 'retain-on-failure',
  },
  webServer: external
    ? undefined
    : {
        // Build próprio + backend Node em produção servindo dist/ na 8011, com estado temporário.
        // (Modo dev do Vite briga pela porta do HMR e suja o console de todas as telas.)
        command: `npm run build && npx tsx server.ts`,
        url: 'http://127.0.0.1:8011/health',
        reuseExistingServer: false,
        timeout: 300_000,
        env: {
          NODE_ENV: 'production',
          PORT: '8011',
          ML_REPORTS_STATE_FILE: stateFile('ml-reports-state.json'),
          PLANNING_STATE_FILE: stateFile('planning-state.json'),
          BUDGET_STATE_FILE: stateFile('budget-state.json'),
          CPC_CONFIG_FILE: stateFile('cpc-config.json'),
          GROWTH_ACTIONS_FILE: stateFile('growth-actions.json'),
          STOCK_FILE: stateFile('stock.json'),
          ACTION_QUEUE_FILE: stateFile('action-queue.json'),
          ADS_ADJUSTMENTS_FILE: stateFile('ads-adjustments.json'),
        },
      },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
