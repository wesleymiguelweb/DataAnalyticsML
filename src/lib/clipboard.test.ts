import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('copyText', () => {
  it('usa a área de transferência quando há permissão', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    expect(await copyText('C:\\dados\\entrada')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('C:\\dados\\entrada')
  })

  it('devolve false, sem lançar, quando a permissão é negada e não há plano B', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new DOMException('Write permission denied.', 'NotAllowedError')) } })
    Object.defineProperty(document, 'execCommand', { value: undefined, configurable: true })

    await expect(copyText('x')).resolves.toBe(false)
  })

  it('cai no plano B (execCommand) quando a API moderna não existe, como no modo de rede http', async () => {
    vi.stubGlobal('navigator', {})
    const execCommand = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })

    expect(await copyText('http://192.168.0.10:8000')).toBe(true)
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })
})
