import { useQuery } from '@tanstack/react-query'
import { cockpitSchema } from '../../../frontend/contracts/analytics.schema'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { SectionHeading } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { periodKey } from '../../lib/period'
import { usePeriodStory } from '../management/periodStoryQuery'
import { periodText, usePeriod } from '../period/usePeriod'
import { DatePanel } from './DatePanel'
import { KpiCards } from './KpiCards'
import { PanelFooter } from './PanelFooter'
import { PanelHeader } from './PanelHeader'
import { StrategicAnalyses } from './StrategicAnalyses'

/**
 * Painel estratégico premium: uma tela só para as leituras que a base processada sustenta —
 * indicadores de Ads do cockpit, as leituras da história do período e o período global no
 * centro. A tela só apresenta: os dois payloads já vêm agregados e carimbados do servidor
 * (e agora do cache analítico), com `null` no lugar do que a base não tem.
 */
export function PremiumPanelView({ onNavigate }: { onNavigate: (view: string) => void }) {
  const period = usePeriod()
  const cockpitQuery = useQuery({
    queryKey: ['premium-cockpit'],
    queryFn: () => api<unknown>('/api/v1/analytics/cockpit?granularity=month').then((payload) => cockpitSchema.parse(payload)),
  })
  const storyQuery = usePeriodStory()

  const rangeText = periodText(period)
  const periodLabel = rangeText !== period.label ? `${period.label} · ${rangeText}` : period.label

  return (
    <div className="flex flex-col gap-6">
      <PanelHeader periodLabel={periodLabel} />

      <section aria-label="Indicadores de Ads">
        <SectionHeading
          eyebrow="Ads no período"
          title="Indicadores"
          description="Gasto, receita atribuída e as razões entre eles, no recorte escolhido."
          actions={<DatePanel />}
        />
        <QueryBoundary
          query={cockpitQuery}
          lines={5}
          isEmpty={(cockpit) => cockpit.status === 'unavailable'}
          empty={{
            title: 'Nenhum Ads publicado neste recorte',
            description: 'Importe o relatório de Ads (Mercado Ads › Anúncios patrocinados) para ver gasto, receita atribuída, ACOS e ROAS aqui.',
          }}
        >
          {(cockpit) => <KpiCards cockpit={cockpit} periodKey={periodKey(period)} />}
        </QueryBoundary>
      </section>

      <section aria-label="Leituras estratégicas">
        <SectionHeading
          eyebrow="História do período"
          title="Leituras estratégicas"
          description="O que aconteceu, onde o dinheiro se concentrou e o que a base permite julgar — cada leitura abre a análise completa."
        />
        <QueryBoundary
          query={storyQuery}
          lines={6}
          isEmpty={(story) => story.chapters.length === 0}
          empty={{
            title: 'Nenhuma leitura neste recorte',
            description: 'Com os relatórios publicados até aqui, a história do período não tem capítulo para contar.',
          }}
        >
          {(story) => (
            <div className="flex flex-col gap-4">
              <p className="max-w-3xl text-base leading-relaxed text-text">
                <strong className="font-semibold text-ink">{story.headline.title}</strong>{' '}
                <span className="text-muted">{story.headline.subtitle}</span>
              </p>
              <StrategicAnalyses chapters={story.chapters} onNavigate={onNavigate} />
            </div>
          )}
        </QueryBoundary>
      </section>

      {cockpitQuery.data && <PanelFooter cockpit={cockpitQuery.data} />}
    </div>
  )
}
