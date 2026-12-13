import { execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

// Banco descartável por execução: nunca o banco real (data/sqlite/app.db). Nome único por
// carregamento do config: o worker recarrega este arquivo e um rmSync num nome fixo apagaria
// o banco que o servidor já inicializou (a próxima conexão criaria um arquivo vazio, sem tabelas).
const dbPath = path.join(os.tmpdir(), `dash-analytics-e2e-${Date.now()}.db`)
// Pasta de entrada descartável: o servidor local lê `data/entrada` por padrão e o botão "Sincronizar"
// moveria planilhas reais do vendedor para dentro do banco de teste.
const inboxDir = path.join(os.tmpdir(), `dash-analytics-e2e-entrada-${Date.now()}`)
// Limpeza só de execuções antigas (>1h): este config também é carregado no worker, já com o
// servidor de pé — apagar arquivo recente aqui derrubaria o banco em uso.
for (const name of fs.readdirSync(os.tmpdir())) {
  if (!name.startsWith('dash-analytics-e2e-')) continue
  try {
    const full = path.join(os.tmpdir(), name)
    if (Date.now() - fs.statSync(full).mtimeMs > 3_600_000) fs.rmSync(full, { force: true, recursive: true })
  } catch { /* em uso por outra execução */ }
}

let python = 'python'
try {
  execSync('python --version', { stdio: 'ignore' })
} catch {
  python = 'python3'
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
        // Build próprio + backend servindo dist/ nesta origem (LOCAL_DB_PATH aponta p/ o banco temporário).
        command: `npm run build && ${python} -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8011`,
        url: 'http://127.0.0.1:8011/health',
        reuseExistingServer: false,
        timeout: 300_000,
        env: {
          LOCAL_DB_PATH: dbPath,
          DASH_INBOX_DIR: inboxDir,
          DASH_INBOX_INTERVAL_MINUTES: '0',
          DASH_BACKUP_DIR: '',
        },
      },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
