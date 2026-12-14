import { ArrowRight } from 'lucide-react'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { Reveal } from '../../design-system/Reveal'
import { usePeriodStory } from './periodStoryQuery'

const STATUS_LABEL: Record<string, { label: string; tone: Tone }> = {
  partial: { label: 'Parcial', tone: 'warning' },
  unavailable: { label: 'Indisponível', tone: 'neutral' },
}

/** A história do período: capítulos narrados pelo servidor a partir do processamento já feito. A tela só apresenta. */
export function PeriodStory({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = usePeriodStory()
  const data = query.data

  return (
    <Reveal>
      <section className="mv-card" aria-label="A história do período">
        <h3>A história do período</h3>
        {query.isLoading && <Skeleton lines={4} />}
        {query.isError && (
          <Callout tone="negative" title="Não foi possível montar a história do período">
            {(query.error as Error).message}{' '}
            <button type="button" className="link-button" onClick={() => void query.refetch()}>Tentar de novo</button>
          </Callout>
        )}
        {data && (
          <>
            <p className="mv-story-headline">{data.headline.title}</p>
            <p className="mv-muted">{data.headline.subtitle}</p>
            {data.chapters.map((chapter) => {
              const badge = STATUS_LABEL[chapter.status]
              return (
                <div key={chapter.id} className="mv-story-chapter">
                  <h4>
                    {chapter.title}
                    {badge && <> <StatusPill tone={badge.tone}>{badge.label}</StatusPill></>}
                  </h4>
                  <p>{chapter.text}</p>
                  {chapter.evidence.length > 0 && (
                    <dl className="mv-story-evidence">
                      {chapter.evidence.map((item) => (
                        <div key={item.label}>
                          <dt>{item.label}</dt>
                          <dd>{item.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              )
            })}
            {data.next_steps.length > 0 && (
              <div className="mv-story-steps">
                <h4>Por onde começar</h4>
                <ul>
                  {data.next_steps.map((step) => (
                    <li key={step.id}>
                      <strong>{step.title}.</strong> {step.detail}{' '}
                      {onNavigate && (
                        <button type="button" className="link-button" onClick={() => onNavigate(step.view)}>
                          Abrir <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>
    </Reveal>
  )
}
