import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // CSS some dos testes (sem estilo, sem custo), com uma exceção: `?raw` dos tokens, que `chartTheme.test.ts` lê
    // como texto para provar que as cores dos gráficos (canvas, sem variável CSS) espelham o design system.
    css: { include: [/design-system\/tokens\.css\?raw$/] },
    // Telas grandes (painel de Ads com tabela de ~150 linhas) levam alguns segundos no jsdom; o padrão de 5 s fazia o
    // resultado depender da carga da máquina, e o mesmo arquivo falhava até no commit sem alterações.
    testTimeout: 20_000,
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
  },
})
