import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { EventRail, type RailItem } from './EventRail'

const ITEMS: RailItem[] = [
  {
    id: 'run-1',
    label: 'Analista',
    title: 'Qual é a cobertura dos dados?',
    meta: 'Parcial',
    tone: 'accent',
    timeLabel: '13/12/2026, 12:00',
    timeIso: '2026-12-13T12:00:00Z',
  },
  { id: 'run-2', label: 'Diagnóstico de Ads', title: 'Quais anúncios estão em prejuízo?', tone: 'mint' },
]

describe('EventRail (trilho de eventos)', () => {
  it('renderiza itens com rótulo, título, meta e hora como <time>', () => {
    render(<EventRail title="Perguntas recentes" items={ITEMS} emptyText="nada" />)
    expect(screen.getByRole('heading', { name: 'Perguntas recentes' })).toBeInTheDocument()
    expect(screen.getByText('Qual é a cobertura dos dados?')).toBeInTheDocument()
    const time = document.querySelector('time')
    expect(time?.getAttribute('dateTime')).toBe('2026-12-13T12:00:00Z')
    expect(time?.textContent).toBe('13/12/2026, 12:00')
    expect(screen.getByText('2 itens')).toBeInTheDocument()
  })

  it('escalona a entrada das linhas em passos de 60ms', () => {
    const { container } = render(
      <EventRail title="Perguntas recentes" items={ITEMS} emptyText="nada" />,
    )
    const rows = container.querySelectorAll('li.rail-enter')
    expect(rows.length).toBe(2)
    expect((rows[0] as HTMLElement).style.animationDelay).toBe('0ms')
    expect((rows[1] as HTMLElement).style.animationDelay).toBe('60ms')
  })

  it('sem itens, mostra o texto de vazio em vez de lista vazia', () => {
    render(<EventRail title="Perguntas recentes" items={[]} emptyText="Nenhuma pergunta ainda." />)
    expect(screen.getByText('Nenhuma pergunta ainda.')).toBeInTheDocument()
    expect(document.querySelector('ol')).toBeNull()
  })
})
