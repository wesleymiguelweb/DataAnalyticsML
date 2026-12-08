import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DataTable, type DataColumn } from './DataTable'

type Row = { id: string; name: string; units: number }
const rows: Row[] = [
  { id: '1', name: 'Cadeira', units: 30 },
  { id: '2', name: 'Mesa', units: 5 },
  { id: '3', name: 'Banco', units: 12 },
  { id: '4', name: 'Armário', units: 8 },
  { id: '5', name: 'Estante', units: 21 },
]
const columns: DataColumn<Row>[] = [
  { id: 'name', header: 'Produto', cell: (row) => row.name, sortValue: (row) => row.name },
  { id: 'units', header: 'Unidades', align: 'right', cell: (row) => row.units, sortValue: (row) => row.units },
]
const bodyNames = () => within(screen.getAllByRole('rowgroup')[1]).getAllByRole('row').map((tr) => tr.querySelector('td')?.textContent)

describe('DataTable no navegador', () => {
  it('pagina: só a primeira página aparece e "Próxima" avança', async () => {
    render(<DataTable rows={rows} columns={columns} getRowId={(row) => row.id} pageSize={2} />)
    expect(bodyNames()).toEqual(['Cadeira', 'Mesa'])
    expect(screen.getByText('1–2 de 5')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    expect(bodyNames()).toEqual(['Banco', 'Armário'])
    expect(screen.getByText('3–4 de 5')).toBeInTheDocument()
  })

  it('não oferece paginação quando tudo cabe em uma página', () => {
    render(<DataTable rows={rows.slice(0, 2)} columns={columns} getRowId={(row) => row.id} pageSize={25} />)
    expect(screen.queryByRole('navigation', { name: 'Paginação' })).not.toBeInTheDocument()
  })

  it('ordena pelo cabeçalho: número começa do maior (o que mais importa primeiro), texto de A a Z', async () => {
    render(<DataTable rows={rows} columns={columns} getRowId={(row) => row.id} pageSize={10} />)
    await userEvent.click(screen.getByRole('button', { name: /Unidades/ }))
    expect(bodyNames()).toEqual(['Cadeira', 'Estante', 'Banco', 'Armário', 'Mesa'])
    expect(screen.getByRole('columnheader', { name: /Unidades/ })).toHaveAttribute('aria-sort', 'descending')
    await userEvent.click(screen.getByRole('button', { name: /Unidades/ }))
    expect(bodyNames()).toEqual(['Mesa', 'Armário', 'Banco', 'Estante', 'Cadeira'])
    expect(screen.getByRole('columnheader', { name: /Unidades/ })).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.click(screen.getByRole('button', { name: /Produto/ }))
    expect(bodyNames()).toEqual(['Armário', 'Banco', 'Cadeira', 'Estante', 'Mesa'])
  })

  it('sem linhas: mostra o texto de vazio informado', () => {
    render(<DataTable rows={[]} columns={columns} getRowId={(row) => row.id} empty={{ title: 'Sem produtos', description: 'Importe uma planilha.' }} />)
    expect(screen.getByText('Sem produtos')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })
})

describe('DataTable paginada no servidor', () => {
  const server = (over: Partial<Parameters<typeof DataTable<Row>>[0]['server'] & object> = {}) => ({
    page: 2, pageSize: 2, total: 5, onPageChange: vi.fn(), ...over,
  })

  it('mostra só as linhas recebidas (a página atual) e a faixa vem do total do servidor', () => {
    render(<DataTable rows={rows.slice(2, 4)} columns={columns} getRowId={(row) => row.id} server={server()} />)
    expect(bodyNames()).toEqual(['Banco', 'Armário'])
    expect(screen.getByText('3–4 de 5')).toBeInTheDocument()
    expect(screen.getByText('Página 2 de 3')).toBeInTheDocument()
  })

  it('pedir a próxima página chama o servidor com o número da página, sem fatiar localmente', async () => {
    const onPageChange = vi.fn()
    render(<DataTable rows={rows.slice(2, 4)} columns={columns} getRowId={(row) => row.id} server={server({ onPageChange })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Próxima página' }))
    expect(onPageChange).toHaveBeenCalledWith(3)
    await userEvent.click(screen.getByRole('button', { name: 'Página anterior' }))
    expect(onPageChange).toHaveBeenCalledWith(1)
  })

  it('na última página a próxima fica desabilitada; ocupada, os dois botões esperam', () => {
    const { rerender } = render(<DataTable rows={rows.slice(4)} columns={columns} getRowId={(row) => row.id} server={server({ page: 3 })} />)
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeDisabled()
    rerender(<DataTable rows={rows.slice(2, 4)} columns={columns} getRowId={(row) => row.id} server={server({ busy: true })} />)
    expect(screen.getByRole('button', { name: 'Próxima página' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled()
  })

  it('não oferece ordenação no navegador: a ordem é do servidor (ordenar uma página mentiria sobre o conjunto)', () => {
    render(<DataTable rows={rows.slice(0, 2)} columns={columns} getRowId={(row) => row.id} server={server({ page: 1 })} />)
    expect(screen.queryByRole('button', { name: /Unidades/ })).not.toBeInTheDocument()
  })

  it('troca de tamanho de página avisa o servidor', async () => {
    const onPageSizeChange = vi.fn()
    render(<DataTable rows={rows.slice(0, 2)} columns={columns} getRowId={(row) => row.id} server={server({ page: 1, onPageSizeChange })} />)
    await userEvent.selectOptions(screen.getByLabelText('Por página'), '50')
    expect(onPageSizeChange).toHaveBeenCalledWith(50)
  })

  it('ordenação no servidor: só colunas "sortable" viram botão e o clique pede ao servidor, sem reordenar a página', async () => {
    const onSortChange = vi.fn()
    const sortable: DataColumn<Row>[] = [
      { id: 'name', header: 'Produto', cell: (row) => row.name, sortable: true, firstSort: 'asc' },
      { id: 'units', header: 'Unidades', align: 'right', cell: (row) => row.units, sortable: true },
      { id: 'id', header: 'Código', cell: (row) => row.id },
    ]
    const page = rows.slice(0, 2)
    const { rerender } = render(<DataTable rows={page} columns={sortable} getRowId={(row) => row.id}
      server={server({ page: 1, onSortChange, sort: { id: 'units', direction: 'desc' } })} />)
    expect(screen.queryByRole('button', { name: /Código/ })).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: /Unidades/ })).toHaveAttribute('aria-sort', 'descending')
    expect(bodyNames()).toEqual(['Cadeira', 'Mesa'])  // a ordem mostrada é a que o servidor mandou
    await userEvent.click(screen.getByRole('button', { name: /Unidades/ }))
    expect(onSortChange).toHaveBeenLastCalledWith('units', 'asc')  // já estava decrescente: inverte
    await userEvent.click(screen.getByRole('button', { name: /Produto/ }))
    expect(onSortChange).toHaveBeenLastCalledWith('name', 'asc')  // texto começa de A a Z
    rerender(<DataTable rows={page} columns={sortable} getRowId={(row) => row.id}
      server={server({ page: 1, onSortChange, sort: { id: 'name', direction: 'asc' } })} />)
    expect(screen.getByRole('columnheader', { name: /Produto/ })).toHaveAttribute('aria-sort', 'ascending')
    expect(screen.getByRole('columnheader', { name: /Unidades/ })).not.toHaveAttribute('aria-sort')
    await userEvent.click(screen.getByRole('button', { name: /Unidades/ }))
    expect(onSortChange).toHaveBeenLastCalledWith('units', 'desc')  // número começa do maior
  })
})
