import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ActionQueueView } from './ActionQueueView'

const apiMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', () => ({ api: apiMock }))
vi.mock('./ManualActions', () => ({ ManualActions: () => <div>manual</div> }))
afterEach(() => { cleanup(); apiMock.mockReset() })

// Ações inventadas para o teste.
const item = (key: string, v: Record<string, unknown> = {}) => ({ key, kind: 'estoque', kind_label: 'Estoque', title: `Repor ${key}`, label: key, value: '280.00', bound: 'ate', basis: 'margem', value_note: `Nota de ${key}.`, proof: [`Prova de ${key}.`], how: ['Compre 10 unidades.'], caution: null, measured_by: 'venda depois.', screen: 'stock', can_register: true, change: null, bar_pct: 100, rules: [], previous: null, ...v })
const QUEUE = {
  status: 'ok', headline: 'A primeira da fila vale até R$ 280,00 em 14 dias.', data_as_of: '2027-06-30', basis: 'margem', basis_note: 'Valores em resultado.', kinds: [{ id: 'estoque', label: 'Estoque', count: 1 }, { id: 'campanha', label: 'Campanha', count: 1 }],
  items: [item('Vaso'), item('Louças', { kind: 'campanha', kind_label: 'Campanha', title: 'Reduzir a meta de ROAS: Louças', value: null, bar_pct: null, screen: 'ads-diagnosis', change: { kind: 'roas', label: 'ROAS objetivo', from: '10.00', to: '8.50' }, rules: ['ROAS abaixo de 5,00x'] })],
  page: 1, page_size: 10, filtered_total: 2, total: 2, small: 1, gaps: [{ id: 'estoque', text: 'Só 40% da venda tem estoque informado.', screen: 'stock' }], measured_gain: '120.00',
  done: [{ id: 'f1', source: 'fila', title: 'Repor Prato', day: '2027-06-01', note: null, expected: '100.00', verdict: 'valeu', message: '10 unidades antes e 20 depois.', ready_on: '2027-06-15', gain: '120.00' }], dismissed: [],
  rules: [{ id: 'r1', label: 'ROAS abaixo de 5,00x', campaign: null, checked: 2, fired: [{ campaign: 'Louças', value: '4,10x', few_orders: true, advice: 'Reduzir a meta de ROAS' }], history: { cycles: 5, checks: 10, fired: 8 } }],
  rule_metrics: [{ id: 'roas_min', label: 'ROAS abaixo de', unit: 'x' }, { id: 'spend_max', label: 'Gasto em 14 dias acima de', unit: 'R$' }], campaigns: ['Louças'],
}
const go = vi.fn()
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ActionQueueView onNavigate={go} /></QueryClientProvider>)
const sent = (path: string, method = 'POST') => apiMock.mock.calls.filter(([p, o]) => p === path && o?.method === method).map(([, o]) => (o.body ? JSON.parse(o.body) : null))

it('abre a primeira ação com prova e registra o que foi feito', async () => {
  apiMock.mockResolvedValue(QUEUE)
  mount()
  expect(await screen.findByRole('heading', { name: /A primeira da fila vale até/ })).toBeInTheDocument()
  expect(screen.getByText('Prova de Vaso.')).toBeInTheDocument()
  expect(screen.queryByText('Prova de Louças.')).not.toBeInTheDocument()
  expect(screen.getByText('sem valor estimado')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Já fiz' }))
  const form = screen.getByRole('form', { name: 'Registrar como feita' })
  fireEvent.change(within(form).getByLabelText('Feito em'), { target: { value: '2026-06-20' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Registrar' }))
  await waitFor(() => expect(sent('/api/v1/growth/queue/decisions')).toEqual([{ key: 'Vaso', state: 'feita', note: '', day: '2026-06-20' }]))
})

it('campanha pede o valor aplicado, já com o sugerido, e mostra a regra que disparou', async () => {
  apiMock.mockResolvedValue(QUEUE)
  mount()
  const title = await screen.findByRole('button', { name: /Reduzir a meta de ROAS: Louças/ })
  expect(title).toHaveTextContent('Sua regra: ROAS abaixo de 5,00x')
  fireEvent.click(title)
  fireEvent.click(screen.getByRole('button', { name: 'Já fiz' }))
  const field = screen.getByLabelText('ROAS objetivo ficou em')
  expect(field).toHaveValue('8,50')
  fireEvent.change(field, { target: { value: '9,2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Registrar' }))
  await waitFor(() => expect(sent('/api/v1/growth/queue/decisions')[0]).toMatchObject({ key: 'Louças', to: '9.2' }))
})

it('dispensa com motivo, desfaz registro e leva à tela do dado que falta', async () => {
  apiMock.mockResolvedValue(QUEUE)
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'Não vou fazer' }))
  fireEvent.change(screen.getByLabelText('Por que não fazer (opcional)'), { target: { value: 'fora de linha' } })
  fireEvent.click(screen.getByRole('button', { name: 'Dispensar por 28 dias' }))
  await waitFor(() => expect(sent('/api/v1/growth/queue/decisions')).toEqual([{ key: 'Vaso', state: 'dispensada', note: 'fora de linha' }]))
  fireEvent.click(screen.getByRole('button', { name: 'Desfazer registro' }))
  await waitFor(() => expect(sent('/api/v1/growth/queue/decisions/f1', 'DELETE')).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: 'Estoque e ruptura' }))
  expect(go).toHaveBeenCalledWith('stock')
})

it('regra: mostra onde disparou, avisa quando dispara demais e cria outra', async () => {
  apiMock.mockResolvedValue(QUEUE)
  mount()
  expect(await screen.findByText('Disparou em 1 de 2')).toBeInTheDocument()
  expect(screen.getByText(/menos de 10 pedidos: pode ser acaso/)).toBeInTheDocument()
  expect(screen.getByText(/Dispara demais para servir de alerta/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Avisar quando'), { target: { value: 'spend_max' } })
  fireEvent.change(screen.getByLabelText('Limite (R$)'), { target: { value: '500' } })
  fireEvent.click(screen.getByRole('button', { name: 'Criar regra' }))
  await waitFor(() => expect(sent('/api/v1/growth/rules')).toEqual([{ metric: 'spend_max', limit: '500', campaign: null }]))
})
