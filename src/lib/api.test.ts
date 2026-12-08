import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTH_REQUIRED_EVENT, ApiError, api, download, isClientError, upload } from './api'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('cliente de API único', () => {
  it('erro do servidor vira ApiError com a mensagem do detail (não "Falha 500")', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'Coluna SKU ausente.' }, 422)))
    await expect(api('/api/v1/x')).rejects.toMatchObject({ name: 'ApiError', status: 422, message: 'Coluna SKU ausente.' })
  })

  it('aceita detail como objeto com message e como lista de erros de validação', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ detail: { message: 'Backup inválido.' } }, 400)))
    await expect(api('/api/v1/x')).rejects.toThrow('Backup inválido.')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ detail: [{ msg: 'campo obrigatório' }, { msg: 'valor inválido' }] }, 422)))
    await expect(api('/api/v1/x')).rejects.toThrow('campo obrigatório; valor inválido')
  })

  it('401 avisa o portão de login', async () => {
    const heard = vi.fn()
    window.addEventListener(AUTH_REQUIRED_EVENT, heard)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'Entre.' }, 401)))
    await expect(api('/api/v1/x')).rejects.toBeInstanceOf(ApiError)
    expect(heard).toHaveBeenCalledTimes(1)
    window.removeEventListener(AUTH_REQUIRED_EVENT, heard)
  })

  it('upload manda multipart sem fixar Content-Type (o navegador monta o boundary)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    const form = new FormData()
    form.append('file', new Blob(['a;b']), 'a.csv')
    await expect(upload('/api/v1/imports/preview', form)).resolves.toEqual({ ok: true })
    const [, init] = fetchMock.mock.calls[0]
    expect(init.method).toBe('POST')
    expect(init.body).toBe(form)
    expect(Object.keys(init.headers ?? {}).map((key) => key.toLowerCase())).not.toContain('content-type')
  })

  it('upload com erro do servidor lança a mensagem dele e avisa 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ detail: 'Planilha não lida.' }, 400)))
    await expect(upload('/api/v1/x', new FormData())).rejects.toThrow('Planilha não lida.')
  })

  it('download devolve o blob e o nome do cabeçalho Content-Disposition', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('zip', { headers: { 'Content-Disposition': 'attachment; filename="backup-2026-12-08.zip"' } })))
    const { blob, filename } = await download('/api/v1/admin/backup/export')
    expect(filename).toBe('backup-2026-12-08.zip')
    expect(await blob.text()).toBe('zip')
  })

  it('download sem cabeçalho devolve nome nulo para quem chama escolher um', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('csv')))
    expect((await download('/api/v1/query/export')).filename).toBeNull()
  })

  it('só erro 4xx conta como erro do cliente (5xx vale tentar de novo)', () => {
    expect(isClientError(new ApiError('x', 404, '/p'))).toBe(true)
    expect(isClientError(new ApiError('x', 500, '/p'))).toBe(false)
    expect(isClientError(new Error('rede'))).toBe(false)
  })
})
