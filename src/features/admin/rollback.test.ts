import { describe, expect, it, vi } from 'vitest'
import { rollbackBatch } from './rollback'

const uploadMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ upload: uploadMock }))

describe('rollbackBatch', () => {
  it('envia o motivo como formulário, que é o que a rota de rollback lê', async () => {
    uploadMock.mockResolvedValue({ status: 'rolled_back' })
    await rollbackBatch('batch-abc', '  período errado  ')
    const [path, form] = uploadMock.mock.calls[0] as [string, FormData]
    expect(path).toBe('/api/v1/datasets/batches/batch-abc/rollback')
    expect(form).toBeInstanceOf(FormData)
    expect(form.get('reason')).toBe('período errado')
    await rollbackBatch('batch/x?y', '')
    const [path2, form2] = uploadMock.mock.calls[1] as [string, FormData]
    expect(path2).toBe('/api/v1/datasets/batches/batch%2Fx%3Fy/rollback')
    expect(form2.get('reason')).toBe('lote incorreto')  // sem motivo digitado, o padrão; nunca vazio (a rota exige)
  })
})
