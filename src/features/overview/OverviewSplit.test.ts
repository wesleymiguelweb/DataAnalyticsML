import { describe, expect, it } from 'vitest'
import { unallocatedRevenueTile } from './OverviewView'

/**
 * O total de receita atribuída é a verdade da fonte; quando ela não separa direta de indireta, a
 * parcela solta precisa aparecer — antes ela sumia e o rateio parecia completo.
 */
describe('unallocatedRevenueTile', () => {
  it('mostra a parcela sem rateio quando o relatório separou só parte da receita', () => {
    const tile = unallocatedRevenueTile({
      revenue_split_status: 'partial',
      unallocated_attributed_revenue: '2500.00',
      currency_code: 'BRL',
    })
    expect(tile?.label).toBe('Receita Ads sem rateio')
    expect(tile?.value).toBe('R$ 2.500,00')
  })

  it('não inventa tile com divisão completa', () => {
    expect(unallocatedRevenueTile({
      revenue_split_status: 'complete',
      unallocated_attributed_revenue: '0.00',
      currency_code: 'BRL',
    })).toBeNull()
  })

  it('não mostra zero nem sem moeda: zero não é problema a procurar', () => {
    expect(unallocatedRevenueTile({
      revenue_split_status: 'partial',
      unallocated_attributed_revenue: '0.00',
      currency_code: 'BRL',
    })).toBeNull()
    expect(unallocatedRevenueTile({
      revenue_split_status: 'partial',
      unallocated_attributed_revenue: '50.00',
      currency_code: null,
    })).toBeNull()
    expect(unallocatedRevenueTile(undefined)).toBeNull()
  })
})
