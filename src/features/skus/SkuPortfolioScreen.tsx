import { useAnalysisEditor } from '../analysis/useAnalysisEditor'
import { SkuPortfolioView } from './SkuPortfolioView'

export function SkuPortfolioScreen({ onNavigate }: { onNavigate: (view: string) => void }) {
  const editor = useAnalysisEditor()
  return <SkuPortfolioView openCreate={editor.openCreate} onOpenAnalysis={editor.openById} onNavigate={onNavigate} />
}
