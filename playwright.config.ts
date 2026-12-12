import { execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

// Banco descartável por execução: nunca o banco real (data/sqlite/app.db). Nome único por
// carregamento do config: o worker recarrega este arquivo e um rmSync num nome fixo apagaria
// o banco que o servidor já inicializou (a próxima conexão criaria um arquivo vazio, sem tabelas).
const dbPath = path.join(os.tmpdir(), `dash-analytics-e2e-${Date.now()}.db`)
// Limpeza só de execuções antigas (>1h): este config também é carregado no worker, já com o
// servidor de pé — apagar arquivo recente aqui derrubaria o banco em uso.
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!name.startsWith('dash-analytics-e2e-') || !name.endsWith('.db')) continue
  try {
    const full = path.join(os.tmpdir(), name)
    if (Date.now() - fs.statSync(full).mtimeMs > 3_600_000) fs.rmSync(full, { force: true })
  } catch { /* em uso por outra execução */ }
}

let python = 'python'
try {
  execSync('python --version', { stdio: 'ignore' })
} catch {
  python = 'python3'
}

export default defineConfig({
  testDir: './e2e',
  timeout: 240_000,
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:8011',
    trace: 'retain-on-failure',
  },
  webServer: {
    // Build próprio + backend servindo dist/ nesta origem (LOCAL_DB_PATH aponta p/ o banco temporário).
    command: `npm run build && ${python} -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8011`,
    url: 'http://127.0.0.1:8011/health',
    reuseExistingServer: false,
    timeout: 300_000,
    env: { LOCAL_DB_PATH: dbPath },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
