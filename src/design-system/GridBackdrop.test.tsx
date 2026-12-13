import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { GridBackdrop } from './GridBackdrop'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('GridBackdrop (grade de fundo)', () => {
  it('renderiza canvas decorativo oculto de leitores de tela', () => {
    const { container } = render(
      <div className="relative">
        <GridBackdrop />
        <p>conteúdo</p>
      </div>,
    )
    const canvas = container.querySelector('canvas')
    expect(canvas).not.toBeNull()
    expect(canvas?.getAttribute('aria-hidden')).toBe('true')
    expect(canvas?.className).toContain('pointer-events-none')
  })
})
