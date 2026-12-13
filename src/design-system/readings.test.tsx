import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ActiveFilters } from './ActiveFilters'
import { Headline } from './Headline'
import { Sparkline } from './Sparkline'
import { Variation } from './Variation'
import { variationTenths } from './variationMath'

describe('Variation (variação contra o período anterior)', () => {
  it('calcula a variação relativa sobre somas, em décimos exatos', () => {
    expect(variationTenths('240.00', '70.00', 'relative')).toBe(2429)
    expect(variationTenths('100.00', '100.00', 'relative')).toBe(0)
    expect(variationTenths('50.00', '100.00', 'relative')).toBe(-500)
    expect(variationTenths('2.49', '2.50', 'relative')).toBe(-4)
  })

  it('calcula pontos percentuais sem multiplicar por cem de novo', () => {
    expect(variationTenths('5.00', '4.00', 'points')).toBe(10)
    expect(variationTenths('4.50', '6.64', 'points')).toBe(-21)
  })

  it('sem base de comparação não inventa variação', () => {
    expect(variationTenths('240.00', null, 'relative')).toBeNull()
    expect(variationTenths('240.00', '0.00', 'relative')).toBeNull()
    expect(variationTenths(null, '70.00', 'points')).toBeNull()
    expect(variationTenths('abc', '70.00', 'relative')).toBeNull()
  })

  it('mostra seta, magnitude e referência; cor inverte para gasto', async () => {
    const { rerender } = render(<Variation current="240.00" previous="70.00" suffix="nov/2026" />)
    expect(screen.getByText(/242,9%/)).toBeTruthy()
    expect(screen.getByText(/vs nov\/2026/)).toBeTruthy()

    rerender(<Variation current="240.00" previous="70.00" inverse suffix="nov/2026" />)
    expect(screen.getByText(/242,9%/).className).toContain('text-negative')
  })

  it('sem comparação, não renderiza nada', () => {
    const { container } = render(<Variation current="240.00" previous={null} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('Sparkline', () => {
  it('desenha a linha com os pontos e quebra onde há nulo', () => {
    const { container } = render(<Sparkline points={[10, 20, null, 5, 15]} />)
    const paths = container.querySelectorAll('svg path')
    expect(paths.length).toBe(2)
    expect(paths[0].getAttribute('d')).toContain('M')
    // entrada desenhada (padrão Pulse): linha com pathLength normalizado e classe de animação
    expect(paths[1].getAttribute('pathLength')).toBe('1')
    expect(paths[1].classList.contains('spark-draw')).toBe(true)
    expect(paths[0].classList.contains('spark-fade')).toBe(true)
  })

  it('com animated=false, desenha sem animação de entrada', () => {
    const { container } = render(<Sparkline points={[3, 9, 6]} animated={false} />)
    const line = container.querySelectorAll('svg path')[1]
    expect(line.getAttribute('pathLength')).toBeNull()
    expect(line.classList.contains('spark-draw')).toBe(false)
  })

  it('com menos de dois pontos válidos não inventa desenho', () => {
    const { container } = render(<Sparkline points={[null, 10, null]} />)
    expect(container.querySelector('svg')).toBeNull()
  })
})

describe('Headline', () => {
  it('monta a frase com o trecho forte e o complemento', () => {
    render(<Headline eyebrow="Painel do vendedor" lead="Gasto de R$ 240,00 em Ads" rest=" com retorno 6,13x" />)
    expect(screen.getByRole('heading', { name: /Gasto de R\$ 240,00 em Ads com retorno 6,13x/ })).toBeTruthy()
    expect(screen.getByText('Painel do vendedor')).toBeTruthy()
  })
})

describe('ActiveFilters', () => {
  it('mostra cada filtro como chip removível e limpar tudo', async () => {
    const onClearBrand = vi.fn()
    const onClearAll = vi.fn()
    render(
      <ActiveFilters
        items={[{ id: 'brand', label: 'Marca: Toyng', onClear: onClearBrand }]}
        onClearAll={onClearAll}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remover filtro Marca: Toyng' }))
    expect(onClearBrand).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }))
    expect(onClearAll).toHaveBeenCalledTimes(1)
  })

  it('sem filtro ativo não ocupa espaço', () => {
    const { container } = render(<ActiveFilters items={[]} />)
    expect(container.firstChild).toBeNull()
  })
})
