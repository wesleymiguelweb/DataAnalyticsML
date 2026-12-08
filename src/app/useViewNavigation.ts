import { useCallback } from 'react'
import { useNavigate } from 'react-router'
import { pathOf } from './navigation'

/**
 * Navegação pelo id da tela (`onNavigate('import')`), o contrato que as views já usam. Traduz para o
 * endereço real, então cada atalho vira uma entrada do histórico do navegador.
 */
export function useViewNavigation(): (view: string) => void {
  const navigate = useNavigate()
  return useCallback((view: string) => navigate(pathOf(view)), [navigate])
}
