import { Sparkles } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { cockpitSchema } from '../../../frontend/contracts/analytics.schema'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { periodKey } from '../../lib/period'
import { usePeriodStory } from '../management/periodStoryQuery'
import { usePeriod } from '../period/usePeriod'
import { KpiCards } from './KpiCards'
import { MonthlyPerformance } from './MonthlyPerformance'
import { PanelFooter } from './PanelFooter'
import { PanelHeader } from './PanelHeader'
import { StrategicAnalyses } from './StrategicAnalyses'

/**
 * Título de seção do painel: sobretítulo no acento azul (o sobretítulo global é lima) e o
 * mesmo par título/descrição das outras telas.
 */
function SectionTitle({ eyebrow, title, description }: { eyebrow: string; title: string; description: string }) {
  return (
    <div className="mb-3">
      <p className="text-xs font-semibold tracking-[0.12em] uppercase text-panel-accent-text">{eyebrow}</p>
      <h2 className="mt-1 text-xl font-bold tracking-tight text-ink">{title}</h2>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{description}</p>
    </div>
  )
}

/**
 * Painel estratégico premium: uma tela só para as leituras que a base processada sustenta —
 * indicadores de Ads do cockpit, as leituras da história do período e o período global no topo.
 * A tela só apresenta: os dois payloads já vêm agregados e carimbados do servidor (e agora do
 * cache analítico), com `null` no lugar do que a base não tem. O desenho é a ilha de vidro da
 * referência: fundo azul com aurora, cartões translúcidos e acento azul→ciano.
 */
export function PremiumPanelView({ onNavigate }: { onNavigate: (view: string) => void }) {
  const period = usePeriod()
  const cockpitQuery = useQuery({
    queryKey: ['premium-cockpit'],
    queryFn: () => api<unknown>('/api/v1/analytics/cockpit?granularity=month').then((payload) => cockpitSchema.parse(payload)),
  })
  const storyQuery = usePeriodStory()

  return (
    <div className="panel-canvas relative rounded-xl border border-panel-line p-4 shadow-md sm:p-6 lg:p-8">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-0.5 rounded-t-xl bg-linear-to-r from-panel-accent via-panel-accent-2 to-panel-accent"
      />

      <div className="relative flex flex-col gap-6 lg:gap-8">
        <PanelHeader />

        <section aria-label="Indicadores de Ads">
          <SectionTitle
            eyebrow="Ads no período"
            title="Indicadores"
            description="Acompanhe a evolução de Ads e consulte os valores que compõem cada leitura."
          />
          <QueryBoundary
            query={cockpitQuery}
            lines={5}
            isEmpty={(cockpit) => cockpit.status === 'unavailable'}
            empty={{
              title: 'Nenhum Ads publicado neste recorte',
              description: 'Importe o relatório de Ads (Mercado Ads › Anúncios patrocinados) para ver gasto, receita de Ads, ACOS e ROAS aqui.',
            }}
          >
            {(cockpit) => (
              <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
                <MonthlyPerformance cockpit={cockpit} />
                <div className="min-w-0 [&>section]:grid-cols-[repeat(auto-fit,minmax(min(100%,160px),1fr))]">
                  <KpiCards cockpit={cockpit} periodKey={periodKey(period)} />
                </div>
              </div>
            )}
          </QueryBoundary>
        </section>

        <section aria-label="Leituras estratégicas">
          <SectionTitle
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
                <div className="panel-card flex items-start gap-3 p-4 backdrop-blur-xl backdrop-saturate-150">
                  <span className="panel-chip grid size-9 shrink-0 place-items-center rounded-lg" aria-hidden="true">
                    <Sparkles size={17} />
                  </span>
                  <p className="text-sm leading-relaxed text-text">
                    <strong className="block text-base font-semibold text-ink">{story.headline.title}</strong>
                    {story.headline.subtitle}
                  </p>
                </div>
                <StrategicAnalyses chapters={story.chapters} onNavigate={onNavigate} />
              </div>
            )}
          </QueryBoundary>
        </section>

        {cockpitQuery.data && <PanelFooter cockpit={cockpitQuery.data} />}
      </div>
    </div>
  )
}
