import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryBoundary } from './QueryBoundary'

type Q = Parameters<typeof QueryBoundary<string[]>>[0]['query']

const query = (over: Partial<Q>): Q => ({
  data: undefined,
  error: null,
  isError: false,
  isPending: false,
  fetchStatus: 'idle',
  refetch: vi.fn(),
  ...over,
} as Q)

const show = (data: string[]) => <ul>{data.map((item) => <li key={item}>{item}</li>)}</ul>

describe('QueryBoundary: os quatro estados de uma consulta', () => {
  it('carregando: mostra o esqueleto marcado como ocupado', () => {
    const { container } = render(<QueryBoundary query={query({ isPending: true, fetchStatus: 'fetching' })}>{show}</QueryBoundary>)
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
  })

  it('falhou sem dado: mostra a mensagem do servidor e "Tentar de novo" que refaz a consulta', async () => {
    const refetch = vi.fn()
    render(<QueryBoundary query={query({ isError: true, error: new Error('banco indisponível'), refetch })}>{show}</QueryBoundary>)
    expect(screen.getByText('banco indisponível')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('falhou sem dado: nunca fica em esqueleto (era o defeito da trilha de auditoria)', () => {
    const { container } = render(<QueryBoundary query={query({ isError: true, error: new Error('x') })}>{show}</QueryBoundary>)
    expect(container.querySelector('[aria-busy="true"]')).not.toBeInTheDocument()
  })

  it('consulta desligada e sem dado: mostra o conteúdo ocioso, não "carregando"', () => {
    const { container } = render(
      <QueryBoundary query={query({ isPending: true, fetchStatus: 'idle' })} idle={<p>Entre para ver.</p>}>{show}</QueryBoundary>,
    )
    expect(screen.getByText('Entre para ver.')).toBeInTheDocument()
    expect(container.querySelector('[aria-busy="true"]')).not.toBeInTheDocument()
  })

  it('vazio: mostra o texto de vazio em vez de uma tabela sem linhas', () => {
    render(
      <QueryBoundary
        query={query({ data: [] })}
        isEmpty={(data) => data.length === 0}
        empty={{ title: 'Nada registrado', description: 'Ainda não há eventos.' }}
      >{show}</QueryBoundary>,
    )
    expect(screen.getByText('Nada registrado')).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('com dado: entrega o dado ao conteúdo', () => {
    render(<QueryBoundary query={query({ data: ['a', 'b'] })}>{show}</QueryBoundary>)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  it('atualização falhou mas há dado antigo: mantém o dado e avisa que está desatualizado', () => {
    render(<QueryBoundary query={query({ data: ['a'], isError: true, error: new Error('timeout') })}>{show}</QueryBoundary>)
    expect(screen.getByText('Mostrando dados desatualizados')).toBeInTheDocument()
    expect(screen.getByText('a')).toBeInTheDocument()
  })
})
