import { useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { api } from '../../lib/api'
import type { Analysis } from '../overview/types'
import { AnalysisModal } from './AnalysisModal'
import { EditorContext, type AnalysisEditor } from './useAnalysisEditor'

/**
 * Dono do modal de criar/editar análise. Antes o estado vivia no App e descia por props até três
 * telas; agora qualquer tela pede `useAnalysisEditor()` e não conhece o modal.
 */
export function AnalysisEditorProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<Analysis | null>(null)
  const [open, setOpen] = useState(false)

  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      editing
        ? api<Analysis>(`/api/v1/analyses/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) })
        : api<Analysis>('/api/v1/analyses', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      for (const key of ['analyses', 'diagnostics-summary', 'skus']) queryClient.invalidateQueries({ queryKey: [key] }, { cancelRefetch: false })
      setOpen(false)
      setEditing(null)
    },
  })

  const editor = useMemo<AnalysisEditor>(() => ({
    openCreate: () => { setEditing(null); setOpen(true) },
    openEdit: (item) => { setEditing(item); setOpen(true) },
    openById: (id) => {
      api<Analysis>(`/api/v1/analyses/${id}`)
        .then((item) => { setEditing(item); setOpen(true) })
        .catch(() => toast.error('Não foi possível abrir esta análise. Atualize a página e tente novamente.'))
    },
  }), [])

  return (
    <EditorContext.Provider value={editor}>
      {children}
      {open && (
        <AnalysisModal
          item={editing}
          close={() => { setOpen(false); setEditing(null) }}
          submit={(payload) => save.mutate(payload)}
          loading={save.isPending}
        />
      )}
    </EditorContext.Provider>
  )
}
