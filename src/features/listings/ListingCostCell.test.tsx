import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ListingCostCell, type CostInfo, type CostInputs } from './ListingCostCell'
import { parseCostInput } from './costInput'

const empty = (over: Partial<CostInfo> = {}): CostInfo => ({
  value: null, source: null, valid_from: null, editable: true, locked_reason: null, included: false, ...over,
})
const inputs = (over: Partial<CostInputs> = {}): CostInputs => ({
  unit_cost: empty({ shared_with: 1 }), fee_rate: empty(), fixed_fee: empty(), ...over,
})

type Sent = { url: string; method: string; body: Record<string, unknown> }

/** Servidor falso: registra cada PUT e responde com o status escolhido. */
const fakeServer = (reply: () => Response = () => new Response('{}', { headers: { 'Content-Type': 'application/json' } })) => {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? '{}')) })
    return reply()
  }))
  return sent
}

const renderCell = (value: CostInputs = inputs(), variation: string | null = null) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return render(
    <ListingCostCell listingId="1001" variation={variation} period="2026-10-31_2026-11-30" inputs={value} label="Tapete Sala" />,
    { wrapper },
  )
}

const field = (name: RegExp) => screen.getByRole('textbox', { name })
const COST = /Custo do produto/
const FEE = /Tarifa de venda/
const FIXED = /Taxa fixa/

afterEach(() => vi.unstubAllGlobals())

describe('parseCostInput', () => {
  it.each([
    ['12,50', 'unit_cost', '12.50'],
    ['12.5', 'unit_cost', '12.5'],
    ['R$ 1.234,56', 'unit_cost', '1234.56'],
    ['1.234', 'unit_cost', '1234'],          // em reais, ponto seguido de 3 dígitos é milhar
    ['1.234', 'fee_rate', '1.234'],          // na tarifa o ponto é decimal (até 4 casas)
    ['14,5%', 'fee_rate', '14.5'],
    ['6,25', 'fixed_fee', '6.25'],
    ['0', 'unit_cost', '0'],
  ] as const)('%s em %s vira %s', (text, name, expected) => {
    expect(parseCostInput(text, name)).toBe(expected)
  })

  it('vazio é null e o que não é número positivo é inválido', () => {
    expect(parseCostInput('  ', 'unit_cost')).toBeNull()
    for (const bad of ['abc', '-3', '1,2,3', '12,50,', '1e3', '12,12345', '1234567890']) expect(parseCostInput(bad, 'unit_cost')).toBe('invalid')
  })
})

describe('Custo, tarifa e taxa do anúncio', () => {
  it('sem dado na planilha os três campos aceitam digitação, vazios', () => {
    renderCell()
    for (const name of [COST, FEE, FIXED]) {
      expect(field(name)).toBeEnabled()
      expect(field(name)).toHaveValue('')
    }
  })

  it('digitar o custo com vírgula e sair do campo envia o valor com ponto, o período e a variação', async () => {
    const sent = fakeServer()
    renderCell(inputs(), 'Preto')
    await userEvent.type(field(COST), '12,50')
    await userEvent.tab()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      method: 'PUT',
      body: { listing_id: '1001', variation: 'Preto', period: '2026-10-31_2026-11-30', field: 'unit_cost', value: '12.50' },
    })
    expect(sent[0].url).toContain('/api/v1/listings/inputs')
    expect(await screen.findByText('Salvo')).toBeInTheDocument()
  })

  it('Enter também salva, e cada campo grava o seu próprio field', async () => {
    const sent = fakeServer()
    renderCell()
    await userEvent.type(field(FEE), '14,5{Enter}')
    await waitFor(() => expect(sent).toHaveLength(1))
    await userEvent.type(field(FIXED), '6,25{Enter}')
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent.map((call) => [call.body.field, call.body.value])).toEqual([['fee_rate', '14.5'], ['fixed_fee', '6.25']])
  })

  it('não envia nada quando o valor não mudou', async () => {
    const sent = fakeServer()
    renderCell(inputs({ unit_cost: empty({ value: '10.0000', source: 'manual', valid_from: '2026-10-31', shared_with: 1 }) }))
    expect(field(COST)).toHaveValue('10,00')
    await userEvent.clear(field(COST))
    await userEvent.type(field(COST), '10')
    await userEvent.tab()
    expect(sent).toHaveLength(0)
  })

  it('valor salvo não se apaga: apagar o campo avisa e não envia', async () => {
    const sent = fakeServer()
    renderCell(inputs({ unit_cost: empty({ value: '10', source: 'manual', valid_from: '2026-10-31', shared_with: 1 }) }))
    await userEvent.clear(field(COST))
    await userEvent.tab()
    expect(sent).toHaveLength(0)
    expect(await screen.findByRole('alert')).toHaveTextContent(/não dá para apagar/)
  })

  it('texto que não é número avisa e não envia', async () => {
    const sent = fakeServer()
    renderCell()
    await userEvent.type(field(COST), 'doze')
    await userEvent.tab()
    expect(sent).toHaveLength(0)
    expect(await screen.findByRole('alert')).toHaveTextContent(/use um número/)
  })

  it('mostra a recusa do servidor com o texto que ele mandou', async () => {
    fakeServer(() => new Response(JSON.stringify({ detail: 'A planilha de vendas já traz a tarifa deste anúncio.' }), {
      status: 409, headers: { 'Content-Type': 'application/json' },
    }))
    renderCell()
    await userEvent.type(field(FEE), '9{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('A planilha de vendas já traz a tarifa deste anúncio.')
  })

  it('o que a planilha traz fica travado, com a origem, e a taxa já somada na tarifa aparece como tal', () => {
    renderCell(inputs({
      unit_cost: empty({ value: '8.40', source: 'planilha', editable: false, locked_reason: 'A planilha de custos já traz este custo.', shared_with: 1 }),
      fee_rate: empty({ value: '12.50', source: 'planilha', editable: false, locked_reason: 'A planilha de vendas já traz a tarifa.' }),
      fixed_fee: empty({ source: 'planilha', editable: false, included: true, locked_reason: 'Já incluída na tarifa.' }),
    }))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByText('8,40')).toBeInTheDocument()
    expect(screen.getByText('12,50')).toBeInTheDocument()
    expect(screen.getByText('na tarifa')).toBeInTheDocument()
    expect(screen.getAllByText('planilha')).toHaveLength(2)
  })

  it('só o campo que a planilha não traz fica aberto', () => {
    renderCell(inputs({
      fee_rate: empty({ value: '12.50', source: 'planilha', editable: false, locked_reason: 'A planilha de vendas já traz a tarifa.' }),
      fixed_fee: empty({ source: 'planilha', editable: false, included: true }),
    }))
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(field(COST)).toBeEnabled()
  })

  it('anúncio sem SKU: o custo fica travado com o motivo, e tarifa e taxa seguem abertas', () => {
    const reason = 'Anúncio sem SKU: o custo é por SKU. Informe o SKU no Mercado Livre e exporte de novo.'
    renderCell(inputs({ unit_cost: empty({ editable: false, locked_reason: reason, shared_with: 0 }) }))
    expect(screen.getByText('sem SKU')).toBeInTheDocument()
    expect(screen.getByText('sem SKU').closest('[title]')).toHaveAttribute('title', reason)
    expect(screen.queryByRole('textbox', { name: COST })).not.toBeInTheDocument()
    expect(field(FEE)).toBeEnabled()
    expect(field(FIXED)).toBeEnabled()
  })

  it('custo compartilhado: avisa que vale para todos os anúncios do mesmo SKU', () => {
    renderCell(inputs({ unit_cost: empty({ shared_with: 3 }) }))
    expect(screen.getByText('×3')).toBeInTheDocument()
    expect(field(COST).closest('label')).toHaveAttribute('title', expect.stringContaining('vale para os 3 anúncios'))
  })

  it('modo privado: o custo aparece oculto e travado, sem campo para digitar às cegas', () => {
    renderCell(inputs({ unit_cost: empty({ value: '••••••', editable: false, masked: true, locked_reason: 'Custos ocultos.', shared_with: 1 }) }))
    expect(screen.getByText('••••••')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: COST })).not.toBeInTheDocument()
    expect(field(FEE)).toBeEnabled()
  })
})
