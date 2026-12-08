import { createContext, useContext } from 'react'
import type { Analysis } from '../overview/types'

export type AnalysisEditor = {
  openCreate: () => void
  openEdit: (item: Analysis) => void
  openById: (id: string) => void
}

export const EditorContext = createContext<AnalysisEditor | null>(null)

export function useAnalysisEditor(): AnalysisEditor {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('useAnalysisEditor precisa estar dentro de AnalysisEditorProvider.')
  return editor
}
