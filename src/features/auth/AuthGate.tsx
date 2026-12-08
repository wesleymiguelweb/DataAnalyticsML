import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogIn, RefreshCw, ServerCrash } from 'lucide-react'
import { AUTH_REQUIRED_EVENT } from '../../lib/api'
import { SessionContext, type SessionPrincipal } from './session'
import './AuthGate.css'

type AuthStatus = {
  enabled: boolean
  authenticated: boolean
  operators: number
  production?: boolean
  admin_missing?: boolean
  principal: SessionPrincipal
}

const STATUS_KEY = ['auth-status']

async function readJson<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: T | null }> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  const body = (await response.json().catch(() => null)) as T | null
  return { ok: response.ok, status: response.status, body }
}

function detailOf(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail?: unknown }).detail
    if (typeof detail === 'string') return detail
  }
  return fallback
}

/**
 * Portão de sessão: com login ativo no servidor, nada do app é montado (nem consultas,
 * nem o stream de eventos) antes de o operador entrar. No uso local sem senha, é transparente.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: STATUS_KEY,
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => {
      const result = await readJson<AuthStatus>('/api/v1/auth/status')
      if (!result.ok || !result.body) throw new Error(`status ${result.status}`)
      return result.body
    },
  })

  useEffect(() => {
    const onRequired = () => { void queryClient.invalidateQueries({ queryKey: STATUS_KEY }) }
    window.addEventListener(AUTH_REQUIRED_EVENT, onRequired)
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onRequired)
  }, [queryClient])

  const resetData = async () => {
    // Dados de outra sessão não podem reaparecer: descarta tudo menos o status de login.
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== STATUS_KEY[0] })
    await queryClient.invalidateQueries({ queryKey: STATUS_KEY })
  }

  const logout = async () => {
    await readJson('/api/v1/auth/logout', { method: 'POST' })
    await resetData()
  }

  if (status.isPending) {
    return <div className="auth-screen" aria-busy="true"><div className="auth-card auth-card--loading">Carregando…</div></div>
  }
  if (status.isError || !status.data) {
    return (
      <div className="auth-screen">
        <div className="auth-card" role="alert">
          <ServerCrash size={22} />
          <h1>Servidor indisponível</h1>
          <p>Não foi possível falar com o servidor do Dash Analytics. Ele pode estar reiniciando.</p>
          <button type="button" className="primary-button" onClick={() => void status.refetch()}>
            <RefreshCw size={14} /> Tentar de novo
          </button>
        </div>
      </div>
    )
  }

  const data = status.data
  if (data.enabled && !data.authenticated) {
    return data.admin_missing ? <AdminMissing /> : <LoginScreen onLoggedIn={resetData} />
  }

  return (
    <SessionContext.Provider value={{
      enabled: data.enabled,
      principal: data.authenticated ? data.principal : null,
      logout,
    }}>
      {children}
    </SessionContext.Provider>
  )
}

function LoginScreen({ onLoggedIn }: { onLoggedIn: () => Promise<void> }) {
  const [operatorId, setOperatorId] = useState(() => localStorageGet('dash:last-operator') ?? '')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const login = useMutation({
    mutationFn: async () => {
      const result = await readJson<{ operator_id: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ operator_id: operatorId.trim(), password }),
      })
      if (!result.ok) throw new Error(detailOf(result.body, 'Não foi possível entrar.'))
      return result.body
    },
    onSuccess: async () => {
      localStorageSet('dash:last-operator', operatorId.trim())
      setPassword('')
      await onLoggedIn()
    },
    onError: (failure: Error) => {
      setPassword('')
      setError(failure.message)
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (!operatorId.trim() || !password) {
      setError('Informe o operador e a senha.')
      return
    }
    login.mutate()
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit} aria-labelledby="auth-title">
        <KeyRound size={22} />
        <h1 id="auth-title">Entrar no Dash Analytics</h1>
        <p>Acesso restrito aos operadores cadastrados pela administração.</p>
        <label>
          <span>Operador</span>
          <input
            name="username"
            autoComplete="username"
            value={operatorId}
            onChange={(event) => setOperatorId(event.target.value)}
            autoFocus={!operatorId}
          />
        </label>
        <label>
          <span>Senha</span>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus={Boolean(operatorId)}
          />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="primary-button full" disabled={login.isPending}>
          <LogIn size={14} /> {login.isPending ? 'Entrando…' : 'Entrar'}
        </button>
        <small>A sessão expira sozinha depois de algumas horas. Esqueceu a senha? Peça ao administrador para redefinir.</small>
      </form>
    </div>
  )
}

function AdminMissing() {
  return (
    <div className="auth-screen">
      <div className="auth-card" role="alert">
        <KeyRound size={22} />
        <h1>Administrador não configurado</h1>
        <p>
          Este servidor exige login, mas ainda não tem nenhum operador. Defina a variável
          {' '}<code>DASH_ADMIN_PASSWORD</code> no servidor e reinicie: o usuário <code>admin</code> é criado
          com essa senha. Depois do primeiro acesso, remova a variável e troque a senha em Administração.
        </p>
      </div>
    </div>
  )
}

function localStorageGet(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}

function localStorageSet(key: string, value: string): void {
  try { window.localStorage.setItem(key, value) } catch { /* navegação privada: ignora */ }
}
