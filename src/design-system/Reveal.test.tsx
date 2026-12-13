import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { Reveal } from './Reveal'

type ObserverCallback = (entries: Array<{ isIntersecting: boolean }>) => void

class FakeObserver {
  static instances: FakeObserver[] = []
  callback: ObserverCallback
  disconnected = false
  constructor(callback: ObserverCallback) {
    this.callback = callback
    FakeObserver.instances.push(this)
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true
  }
  trigger(isIntersecting: boolean) {
    this.callback([{ isIntersecting }])
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  FakeObserver.instances = []
})

describe('Reveal (entrada em movimento)', () => {
  it('nasce escondido, revela uma vez quando entra na viewport e desconecta', () => {
    FakeObserver.instances = []
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    render(
      <Reveal delay={120}>
        <p>conteúdo</p>
      </Reveal>,
    )
    const box = screen.getByText('conteúdo').closest('[data-reveal]') as HTMLElement
    expect(box.dataset.reveal).toBe('out')
    expect(box.style.transitionDelay).toBe('120ms')

    act(() => FakeObserver.instances[0].trigger(false))
    expect(box.dataset.reveal).toBe('out')

    act(() => FakeObserver.instances[0].trigger(true))
    expect(box.dataset.reveal).toBe('in')
    expect(FakeObserver.instances[0].disconnected).toBe(true)
  })

  it('sem IntersectionObserver (ou com reduced-motion), já nasce visível', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    render(
      <Reveal>
        <p>direto</p>
      </Reveal>,
    )
    const box = screen.getByText('direto').closest('[data-reveal]') as HTMLElement
    expect(box.dataset.reveal).toBe('in')
  })
})
