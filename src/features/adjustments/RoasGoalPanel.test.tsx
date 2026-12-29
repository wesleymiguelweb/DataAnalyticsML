import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import type { PlanCampaign } from './adjustmentModel'
import { GoalGapDetail, RoasGoalPanel } from './RoasGoalPanel'
import { gapText, type RoasGoal } from './roasGoalModel'

vi.mock('../../design-system/Chart', () => ({ Chart: ({ label, option }: { label: string; option: { yAxis: { data: string[] } } }) => <div role="img" aria-label={label}>{option.yAxis.data.join(',')}</div> }))
const goal = (patch: Partial<RoasGoal>): RoasGoal => ({ objective: '20.00', real: '15.00', gap_pct: '-25.00', status: 'abaixo', spend: '100.00', missing_revenue: '500.00', below: { campaigns: 2, missing_revenue: '700.00' }, campaigns: 3, spend_covered_pct: '100.00', ...patch })
const campaign = (name: string, gap: string | null) => ({ campaign: name, goal_gap: { current: goal({ gap_pct: gap }), previous: goal({}) } }) as unknown as PlanCampaign

it('mostra desvio, real, objetivo e a receita que faltou, com as campanhas da pior para a melhor', () => {
  render(<RoasGoalPanel goal={{ current: goal({}), previous: goal({ gap_pct: '-10.00' }) }} campaigns={[campaign('Meio', '-5.00'), campaign('Pior', '-60.00'), campaign('Sem meta', null), campaign('Melhor', '12.00')]} cycle={{ from: '2026-11-15', to: '2026-11-28' }} />)
  expect(screen.getByText('-25,0%')).toBeInTheDocument()
  expect(screen.getByText('R$ 500,00')).toBeInTheDocument()
  expect(screen.getByText(/2 abaixo da meta somam R\$ 700,00/)).toBeInTheDocument()
  expect(screen.getByText('Abaixo do objetivo')).toBeInTheDocument()
  // O eixo de categorias do gráfico começa embaixo: a última é a que aparece no topo.
  expect(screen.getByRole('img')).toHaveTextContent('Melhor,Meio,Pior')
})

it('sem objetivo no relatório não desenha nada', () => {
  const { container } = render(<RoasGoalPanel goal={{ current: goal({ objective: null }), previous: goal({}) }} campaigns={[]} cycle={{ from: '2026-11-15', to: '2026-11-28' }} />)
  expect(container).toBeEmptyDOMElement()
})

it('explica o que fecharia o desvio e se bater a meta dá lucro', async () => {
  const item = { ...campaign('A', '-25.00'), objective_check: { code: 'prejuizo', text: 'Bater a meta ainda dá prejuízo.' }, levers: [{ id: 'cpc', label: 'Custo por clique', unit: 'money', current: '0.40', needed: '0.30', change_pct: '-25.00', how: 'Cai quando a meta sobe.' }] } as unknown as PlanCampaign
  render(<GoalGapDetail item={item} />)
  expect(screen.getByText('25,0% abaixo do objetivo.')).toBeInTheDocument()
  expect(screen.getByText('Bater a meta ainda dá prejuízo.')).toBeInTheDocument()
  await userEvent.click(screen.getByText('O que fecharia o desvio'))
  expect(screen.getByText(/R\$ 0,40 para R\$ 0,30/)).toBeInTheDocument()
})

it('diz o lado em palavra', () => {
  expect([gapText('-20.31', 1), gapText('4.00'), gapText(null)]).toEqual(['20,3% abaixo do objetivo', '4% acima do objetivo', '—'])
})
