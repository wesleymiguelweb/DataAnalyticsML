import { useEffect, useRef } from 'react'

/** Fecha diálogos, painéis e menus com Esc enquanto `active` for verdadeiro (padrão WAI-ARIA para diálogos). */
export function useEscapeKey(active: boolean, onEscape: () => void): void {
  const callback = useRef(onEscape)
  useEffect(() => { callback.current = onEscape })
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') callback.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active])
}
