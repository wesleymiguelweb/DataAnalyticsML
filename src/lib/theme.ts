/**
 * Tema da interface (claro/escuro), em um lugar só.
 *
 * O tema é um atributo no `<html>` (`data-theme`), lido por `tokens.css`; nenhuma tela precisa saber qual tema
 * está ligado. Os gráficos desenham em canvas e não leem CSS, então a troca também avisa a paleta de
 * `lib/chartTheme.ts`. A escolha fica no navegador (`localStorage`); sem escolha, vale a do sistema operacional.
 */

import { useSyncExternalStore } from 'react'
import { setChartPalette, type ThemeMode } from './chartTheme'

export type { ThemeMode }

const STORAGE_KEY = 'dash.theme'
const listeners = new Set<() => void>()

function systemMode(): ThemeMode {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
}

function stored(): ThemeMode | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY)
    return value === 'dark' || value === 'light' ? value : null
  } catch {
    return null // modo privado/armazenamento bloqueado: segue o sistema
  }
}

let current: ThemeMode = 'light'

/** Aplica o tema no documento e na paleta dos gráficos. */
function apply(mode: ThemeMode): void {
  current = mode
  setChartPalette(mode)
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = mode
  for (const listener of listeners) listener()
}

/** Chamado uma vez na inicialização (antes do primeiro render), em `main.tsx`. */
export function initTheme(): ThemeMode {
  apply(stored() ?? systemMode())
  return current
}

export function themeMode(): ThemeMode {
  return current
}

export function setThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    /* sem armazenamento: vale só para esta sessão */
  }
  apply(mode)
}

export function toggleThemeMode(): ThemeMode {
  const next: ThemeMode = current === 'dark' ? 'light' : 'dark'
  setThemeMode(next)
  return next
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tema atual, reativo: o componente volta a renderizar quando o tema muda. */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribe, themeMode, () => 'light' as ThemeMode)
}
