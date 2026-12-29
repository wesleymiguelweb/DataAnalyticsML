import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAnalyses, useCompanyProfile } from '../../api/queries'
import { useAnalysisEditor } from '../analysis/useAnalysisEditor'
import { buildMarginChart } from '../overview/charts'
import { useThemeMode } from '../../lib/theme'
import type { Analysis } from '../overview/types'
import { useConversionFunnel, useFunnelRange } from '../overview/useFunnel'
import { AdvertisingView } from './AdvertisingView'

const NO_ANALYSES: Analysis[] = []

/** Controlador da Publicidade (detalhe): reúne os dados e as ações; a view só desenha. */
export function AdvertisingScreen({ onNavigate }: { onNavigate: (view: string) => void }) {
  const queryClient = useQueryClient()
  const themeMode = useThemeMode()
  const editor = useAnalysisEditor()
  const analyses = useAnalyses(null).data ?? NO_ANALYSES
  const company = useCompanyProfile().data
  const { range, setRange, reset } = useFunnelRange()
  const funnel = useConversionFunnel(range)
  const marginChart = useMemo(() => {
    void themeMode
    return buildMarginChart(analyses)
  }, [analyses, themeMode])

  return (
    <AdvertisingView
      analyses={analyses}
      company={company}
      marginChart={marginChart}
      openEdit={editor.openEdit}
      funnel={funnel.data}
      funnelLoading={funnel.isLoading}
      funnelError={funnel.isError}
      funnelRange={range}
      setFunnelRange={setRange}
      openImports={() => { reset(); onNavigate('import') }}
      onOpenCalculator={() => onNavigate('calculator')}
      onRefresh={() => queryClient.invalidateQueries(undefined, { cancelRefetch: false })}
    />
  )
}
