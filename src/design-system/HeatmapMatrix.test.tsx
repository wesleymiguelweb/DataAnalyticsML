import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HeatmapMatrix, type HeatmapCellData } from './HeatmapMatrix'

const CELLS: HeatmapCellData[][] = [
  [
    {
      valueLabel: 'R$ 100',
      intensity: 0.5,
      ariaLabel: 'Campanha Alfa em jan/26: gasto R$ 100',
      detailTitle: 'Campanha Alfa · jan/26',
      detailRows: [
        { label: 'Gasto no mês', value: 'R$ 100' },
        { label: 'Participação', value: '25,0%' },
      ],
    },
    {
      valueLabel: '—',
      intensity: 0,
      empty: true,
      ariaLabel: 'Campanha Alfa em fev/26: sem gasto registrado',
      detailTitle: 'Campanha Alfa · fev/26',
      detailRows: [],
    },
  ],
]

afterEach(() => cleanup())

describe('HeatmapMatrix', () => {
  it('renderiza linhas, colunas e célula vazia desabilitada', () => {
    render(
      <HeatmapMatrix
        caption="Gasto por campanha e mês"
        rowHeaderLabel="Campanha"
        rows={['Campanha Alfa']}
        columns={['jan/26', 'fev/26']}
        cells={CELLS}
      />,
    )
    expect(screen.getByRole('button', { name: 'Campanha Alfa em jan/26: gasto R$ 100' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Campanha Alfa em fev/26: sem gasto registrado' })).toBeNull()
    expect(screen.getByText('Campanha Alfa')).toBeTruthy()
    expect(screen.getByText('fev/26')).toBeTruthy()
  })

  it('abrir célula mostra o detalhe em diálogo e Esc fecha devolvendo o foco', () => {
    render(
      <HeatmapMatrix
        caption="Gasto por campanha e mês"
        rows={['Campanha Alfa']}
        columns={['jan/26', 'fev/26']}
        cells={CELLS}
      />,
    )
    const cell = screen.getByRole('button', { name: 'Campanha Alfa em jan/26: gasto R$ 100' })
    fireEvent.click(cell)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeTruthy()
    expect(screen.getByText('Campanha Alfa · jan/26')).toBeTruthy()
    expect(screen.getByText('25,0%')).toBeTruthy()

    fireEvent.keyDown(document.querySelector('[role="presentation"]') as HTMLElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(cell)
  })
})
