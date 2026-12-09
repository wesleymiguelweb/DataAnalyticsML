import { upload } from '../../lib/api'

/** Reverte um lote publicado. A rota lê formulário (multipart), não JSON; o motivo é obrigatório. */
export function rollbackBatch(batchId: string, reason: string): Promise<unknown> {
  const form = new FormData()
  form.append('reason', reason.trim() || 'lote incorreto')
  return upload<unknown>(`/api/v1/datasets/batches/${encodeURIComponent(batchId)}/rollback`, form)
}
