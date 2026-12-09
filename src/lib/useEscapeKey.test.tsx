import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEscapeKey } from './useEscapeKey'

afterEach(cleanup)

describe('useEscapeKey', () => {
  it('fecha com Esc só enquanto está ativo', async () => {
    const onEscape = vi.fn()
    const { rerender, unmount } = renderHook(({ active }) => useEscapeKey(active, onEscape), { initialProps: { active: false } })
    await userEvent.keyboard('{Escape}')
    expect(onEscape).not.toHaveBeenCalled()
    rerender({ active: true })
    await userEvent.keyboard('{Enter}')
    expect(onEscape).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(onEscape).toHaveBeenCalledTimes(1)
    unmount()
    await userEvent.keyboard('{Escape}')
    expect(onEscape).toHaveBeenCalledTimes(1)  // sem ouvinte esquecido depois de fechar
  })
})
