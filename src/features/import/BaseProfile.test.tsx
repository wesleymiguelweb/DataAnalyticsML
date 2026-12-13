import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BaseProfile, type BaseProfileData } from './BaseProfile'

const PROFILE: BaseProfileData = {
  version: 'perfil_base/v3',
  rows: { read: 671, valid: 661, quarantined: 0, merged: 10 },
  columns_in_file: 17,
  columns_read: 13,
  columns_ignored: [
    { name: 'CPC (Custo por clique)', reason: 'taxa pronta do arquivo: o app recalcula a partir das somas' },
    { name: 'Observação', reason: null },
  ],
  parts: [{
    label: null,
    rows: 661,
    columns: [
      {
        field: 'spend', label: 'Investimento (Moeda local)', from_file: true, kind: 'numero', kind_label: 'número',
        n: 661, missing: 0, missing_pct: '0', distinct: 420,
        numbers: { min: '0', p25: '1.5', median: '7.25', p75: '20', max: '167.33', mean: '22.4825', zeros: 120, negatives: 0,
          outliers: { low: 0, high: 31, lower_fence: '-25.75', upper_fence: '47.25' } },
      },
      {
        field: 'revenue', label: 'Receita (Moeda local)', from_file: true, kind: 'numero', kind_label: 'número',
        n: 600, missing: 61, missing_pct: '9.2', distinct: 300,
        numbers: { min: '0', p25: '0', median: '50', p75: '120', max: '900', mean: '95', zeros: 200, negatives: 0 },
      },
      {
        field: 'partial_week', label: 'Semana incompleta', from_file: false, kind: 'sim_nao', kind_label: 'sim/não',
        n: 661, missing: 0, missing_pct: '0', distinct: 2, yes: 40, no: 621,
      },
    ],
    correlations: [
      { a: 'spend', a_label: 'Investimento (Moeda local)', b: 'revenue', b_label: 'Receita (Moeda local)', n: 600, r: '0.98' },
    ],
    complete_rows: 597,
    missing_patterns: [
      { fields: ['revenue'], labels: ['Receita (Moeda local)'], rows: 61, pct: '9.2' },
      { fields: ['revenue', 'spend'], labels: ['Receita (Moeda local)', 'Investimento (Moeda local)'], rows: 3, pct: '0.5' },
    ],
    checks: [
      { level: 'info', code: 'ausentes', message: '"Receita (Moeda local)": sem valor em 61 linha(s) (9,2%). O que falta fica faltando: nunca vira zero.' },
      { level: 'aviso', code: 'negativo', message: '"Cliques": 1 valor(es) negativo(s) numa medida que não pode ser negativa.' },
    ],
  }],
  issues: { erro: 0, aviso: 1, info: 1 },
}

afterEach(cleanup)

describe('BaseProfile — Raio-X da base', () => {
  it('resume linhas e colunas e lista as checagens, aviso antes de nota', () => {
    render(<BaseProfile profile={PROFILE} />)
    const section = screen.getByRole('region', { name: 'Raio-X da base' })
    expect(within(section).getByText('1 aviso')).toBeInTheDocument()
    expect(within(section).getByText('1 nota')).toBeInTheDocument()
    expect(section).toHaveTextContent('671 linhas lidas → 661 prontas para publicar · 10 juntadas a outra linha')
    expect(section).toHaveTextContent('17 colunas no arquivo: 13 lidas, 2 não usadas.')
    const items = within(screen.getByRole('list', { name: 'Checagens da base' })).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('negativo')
    expect(items[1]).toHaveTextContent('nunca vira zero')
  })

  it('abre a tabela por coluna com mínimo, mediana, máximo e o que está fora do padrão', async () => {
    render(<BaseProfile profile={PROFILE} />)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ver as 3 colunas' }))
    const table = screen.getByRole('table')
    const spend = within(table).getByText('Investimento (Moeda local)').closest('tr')!
    expect(spend).toHaveTextContent('167,33')
    expect(spend).toHaveTextContent('7,25')
    expect(spend).toHaveTextContent('31 acima de 47,25 (fora do padrão)')
    expect(within(table).getByText('Receita (Moeda local)').closest('tr')).toHaveTextContent('600 de 661 (9,2% vazias)')
    expect(within(table).getByText(/· calculada/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Correlações da base' })).toHaveTextContent('Investimento (Moeda local) × Receita (Moeda local): r 0,98 (600 pares)')
    expect(screen.getByRole('list', { name: 'Padrões de ausência da base' })).toHaveTextContent('Faltam Receita (Moeda local) em 61 linha(s) (9,2%)')
    expect(screen.getByRole('region', { name: 'Raio-X da base' })).toHaveTextContent('597 de 661 linhas completas')
    const unused = screen.getByRole('list', { name: 'Colunas não usadas' })
    expect(unused).toHaveTextContent('CPC (Custo por clique) — taxa pronta do arquivo')
    expect(unused).toHaveTextContent('Observação')
  })

  it('sem erro nem aviso diz isso, em vez de ficar em silêncio', () => {
    render(<BaseProfile profile={{ ...PROFILE, issues: { erro: 0, aviso: 0, info: 0 }, parts: [{ ...PROFILE.parts[0], checks: [] }] }} />)
    expect(screen.getByText('Sem erro nem aviso')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Checagens da base' })).not.toBeInTheDocument()
  })
})
