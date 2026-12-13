import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider, hashKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { isClientError } from './lib/api'
import { periodKey } from './lib/period'
// Fonte empacotada (sem CDN): o mesmo desenho de letra em qualquer computador. Só o subconjunto usado é baixado.
import '@fontsource-variable/inter/wght.css'
// O tailwind.css vem primeiro: ele declara a ordem das camadas (theme, base, legacy, components, utilities).
import './styles/tailwind.css'
import './design-system/tokens.css'
import './design-system/primitives.css'
import './index.css'
import App from './App.tsx'
import { AuthGate } from './features/auth/AuthGate'
import { initTheme } from './lib/theme'

// Tema antes do primeiro render: evita a tela aparecer clara e piscar para o escuro.
initTheme()

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Falha inesperada.')

const queryClient = new QueryClient({
  // Erro de consulta que já tinha dado na tela: a tela segue com o dado antigo, então avisamos por
  // aqui. Sem dado, a própria tela mostra o erro (QueryBoundary) com botão de tentar de novo.
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (query.state.data !== undefined) toast.error(`Não foi possível atualizar: ${messageOf(error)}`)
    },
  }),
  // Mutação cuja tela não trata o erro (sem onError próprio) nunca falha em silêncio.
  mutationCache: new MutationCache({
    onError: (error, _variables, _result, mutation) => {
      if (!mutation.options.onError) toast.error(messageOf(error))
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failures, error) => !isClientError(error) && failures < 2,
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
