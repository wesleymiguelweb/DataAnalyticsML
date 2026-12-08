import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, hashKey } from '@tanstack/react-query'
import { periodKey } from './lib/period'
import './design-system/tokens.css'
import './design-system/primitives.css'
import './index.css'
import App from './App.tsx'
import { AuthGate } from './features/auth/AuthGate'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // O período global entra no cache de toda consulta: trocar de período nunca reaproveita
      // números de outro recorte, e voltar a um período já visto é imediato.
      queryKeyHashFn: (queryKey) => hashKey([...queryKey, { periodo: periodKey() }]),
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthGate>
        <App />
      </AuthGate>
    </QueryClientProvider>
  </StrictMode>,
)
