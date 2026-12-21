import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DataFundamentalsGuide } from './DataFundamentalsGuide'

afterEach(() => {
  cleanup()
})

describe('DataFundamentalsGuide (SQL • Pandas • DAX)', () => {
  it('abre em SQL com os comandos do cheat-sheet e o aviso de nulos', () => {
    render(<DataFundamentalsGuide />)

    expect(screen.getByText('SQL — consultar e relacionar')).toBeTruthy()
    expect(screen.getByText('SELECT + FROM')).toBeTruthy()
    expect(screen.getByText('INNER JOIN e LEFT JOIN')).toBeTruthy()
    expect(screen.getByText(/Antes de tratar nulos/)).toBeTruthy()
    expect(screen.getByText(/nunca zero disfarçado/)).toBeTruthy()
  })

  it('troca para Pandas explicando fillna/dropna com a regra do negócio', async () => {
    render(<DataFundamentalsGuide />)

    await userEvent.click(screen.getByRole('button', { name: 'Pandas' }))
    expect(screen.getByText('Pandas — explorar e tratar')).toBeTruthy()
    expect(screen.getByText('pd.read_csv()')).toBeTruthy()
    expect(screen.getByText('df.fillna() e df.dropna()')).toBeTruthy()
    expect(screen.queryByText('SELECT + FROM')).toBeNull()
  })

  it('troca para DAX com DIVIDE e VALUES', async () => {
    render(<DataFundamentalsGuide />)

    await userEvent.click(screen.getByRole('button', { name: 'DAX' }))
    expect(screen.getByText('DAX — cálculos no Power BI')).toBeTruthy()
    expect(screen.getByText('CALCULATE')).toBeTruthy()
    expect(screen.getByText('DIVIDE')).toBeTruthy()
    expect(screen.getByText('VALUES')).toBeTruthy()
    expect(screen.getByText(/branco adicional não é categoria financeira/)).toBeTruthy()
  })
})
