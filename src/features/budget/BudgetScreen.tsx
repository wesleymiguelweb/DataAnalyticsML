import { useAnalyses, useCompanyProfile } from '../../api/queries'
import { BudgetManagementView } from '../BudgetManagementView'
import type { Analysis } from '../overview/types'

const NO_ANALYSES: Analysis[] = []

export function BudgetScreen() {
  const analyses = useAnalyses(null).data ?? NO_ANALYSES
  const company = useCompanyProfile().data
  return <BudgetManagementView analyses={analyses} company={company} />
}
