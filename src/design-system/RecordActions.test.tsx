import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { RecordActions } from './RecordActions'

const show = (onDone = vi.fn()) => {
  render(<QueryClientProvider client={new QueryClient()}><RecordActions path="/api/v1/planning/targets/t1" field="target_value" value="1000.50" name="meta de vendas" onDone={onDone} /></QueryClientProvider>)
  return onDone
}
const respond = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
afterEach(() => { vi.unstubAllGlobals() })

it('corrige o valor na linha, com vírgula na tela e ponto no envio', async () => {
  const fetchMock = respond(200, {})
  vi.stubGlobal('fetch', fetchMock)
  const done = show()
  fireEvent.click(screen.getByRole('button', { name: 'Editar meta de vendas' }))
  const input = screen.getByLabelText('Novo valor da meta de vendas')
  expect(input).toHaveValue('1000,50')
  fireEvent.change(input, { target: { value: '1500,25' } })
  fireEvent.click(screen.getByRole('button', { name: 'Salvar meta de vendas' }))
  await waitFor(() => expect(done).toHaveBeenCalled())
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PUT', body: '{"target_value":"1500.25"}' })
})

it('arquivar pede confirmação e mostra o motivo quando o servidor recusa', async () => {
  const fetchMock = respond(422, { detail: 'Reduza o plano antes.' })
  vi.stubGlobal('fetch', fetchMock)
  const done = show()
  fireEvent.click(screen.getByRole('button', { name: 'Arquivar meta de vendas' }))
  expect(fetchMock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Arquivar meta de vendas?' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Reduza o plano antes.')
  expect(done).not.toHaveBeenCalled()
})
