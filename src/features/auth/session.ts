import { createContext, useContext } from 'react'

export type SessionPrincipal = {
  operator_id: string
  name: string
  role: string
}

export type Session = {
  /** Login ativo no servidor. Falso no uso local sem senha. */
  enabled: boolean
  principal: SessionPrincipal | null
  logout: () => Promise<void>
}

export const SessionContext = createContext<Session>({
  enabled: false,
  principal: null,
  logout: async () => {},
})

export function useSession(): Session {
  return useContext(SessionContext)
}
