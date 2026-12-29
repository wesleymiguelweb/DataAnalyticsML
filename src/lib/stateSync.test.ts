import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'
import { CLIENT_ID, isOwnChange, onStateChanged } from './stateSync'

const reply = (headers: Record<string, string>) => new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json', ...headers } })
afterEach(() => { vi.unstubAllGlobals() })

describe('uma gravação atualiza todas as telas', () => {
  it('manda o id da aba e avisa antes de a resposta chegar a quem gravou', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply({ 'X-State-Changed': '1' }))
    vi.stubGlobal('fetch', fetchMock)
    const order: string[] = []
    const stop = onStateChanged(() => { order.push('telas') })
    await api('/api/v1/x', { method: 'PUT', body: '{}' }).then(() => order.push('resposta'))
    stop()
    expect(order).toEqual(['telas', 'resposta'])
    expect(fetchMock.mock.calls[0][1].headers['X-Client-Id']).toBe(CLIENT_ID)
  })

  it('leitura comum não invalida nada', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({})))
    const listener = vi.fn()
    const stop = onStateChanged(listener)
    await api('/api/v1/x')
    stop()
    expect(listener).not.toHaveBeenCalled()
  })

  it('ignora só o evento da própria aba', () => {
    expect(isOwnChange('state.changed', { client: CLIENT_ID })).toBe(true)
    expect(isOwnChange('state.changed', { client: 'outra' })).toBe(false)
    expect(isOwnChange('state.changed', { client: null })).toBe(false)
    expect(isOwnChange('import.committed', { client: CLIENT_ID })).toBe(false)
  })
})
