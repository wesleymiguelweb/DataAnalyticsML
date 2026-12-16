import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ALL_HISTORY, getPeriod, setPeriod } from '../../lib/period'
import { DatePanel } from './DatePanel'
import { dayLabel } from './dateRange'

const wrap = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {node}
  </QueryClientProvider>
)

/** Catálogo com vendas em novembro/2026: ao abrir, o calendário parte de novembro. */
const CATALOG = {
  data_range: {
    vendas: { from: '2026-11-01', to: '2026-11-30' },
    ads: [],
  },
}

const stubCatalog = () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(CATALOG), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })))
}

beforeEach(() => {
  localStorage.clear()
  setPeriod(ALL_HISTORY)
  stubCatalog()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setPeriod(ALL_HISTORY)
})

const openPanel = async () => {
  const user = userEvent.setup()
  render(wrap(<DatePanel />))
  const trigger = await screen.findByRole('button', { name: /Trocar período/u })
  await user.click(trigger)
  return { user, trigger }
}

describe('DatePanel', () => {
  it('monta o recorte clicando no primeiro e no último dia do calendário', async () => {
    const { user } = await openPanel()
    await user.click(await screen.findByRole('button', { name: dayLabel('2026-11-10') }))
    await user.click(screen.getByRole('button', { name: dayLabel('2026-11-20') }))

    expect(screen.getByLabelText('Data inicial')).toHaveValue('2026-11-10')
    expect(screen.getByLabelText('Data final')).toHaveValue('2026-11-20')

    await user.click(screen.getByRole('button', { name: 'Aplicar' }))
    expect(getPeriod()).toEqual({ from: '2026-11-10', to: '2026-11-20', label: 'Personalizado' })
    expect(screen.getByRole('button', { name: /Trocar período/u })).toHaveAccessibleName(/Personalizado/u)
  })

  it('recorte invertido mostra o erro no campo e não aplica nada', async () => {
    await openPanel()
    fireEvent.change(screen.getByLabelText('Data inicial'), { target: { value: '2026-11-20' } })
    fireEvent.change(screen.getByLabelText('Data final'), { target: { value: '2026-11-01' } })

    expect(await screen.findByRole('alert')).toHaveTextContent('posterior')
    expect(screen.getByRole('button', { name: 'Aplicar' })).toBeDisabled()
    expect(getPeriod()).toEqual(ALL_HISTORY)
  })

  it('atalho "Todo o histórico" aplica e fecha o painel', async () => {
    setPeriod({ from: '2026-11-01', to: '2026-11-30', label: 'Personalizado' })
    const { user, trigger } = await openPanel()
    await user.click(await screen.findByRole('button', { name: /Todo o histórico/u }))
    expect(getPeriod()).toEqual(ALL_HISTORY)
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
  })

  it('Esc fecha o painel sem aplicar o rascunho', async () => {
    const { user, trigger } = await openPanel()
    await user.click(await screen.findByRole('button', { name: dayLabel('2026-11-05') }))
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'))
    expect(getPeriod()).toEqual(ALL_HISTORY)
  })

  it('abre como diálogo modal, trava a página atrás e devolve o foco ao fechar', async () => {
    const { user, trigger } = await openPanel()
    const dialog = screen.getByRole('dialog', { name: 'Escolher período' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveFocus()
    expect(document.body.style.overflow).toBe('hidden')

    await user.click(screen.getByRole('button', { name: 'Fechar seletor de período' }))
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(document.body.style.overflow).toBe('')
  })
})
