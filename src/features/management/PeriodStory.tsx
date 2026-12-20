import { ArrowRight } from 'lucide-react'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { Reveal } from '../../design-system/Reveal'
import { usePeriodStory, type StoryChapter } from './periodStoryQuery'

const STATUS_LABEL: Record<string, { label: string; tone: Tone }> = {
  partial: { label: 'Parcial', tone: 'warning' },
  unavailable: { label: 'Indisponível', tone: 'neutral' },
}

/** Um capítulo: título, selo de cobertura, texto e as evidências que o servidor já formatou. */
function StoryChapterBlock({ chapter }: { chapter: StoryChapter }) {
  const badge = STATUS_LABEL[chapter.status]
  return (
    <div className="mv-story-chapter">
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
}

/**
 * A história do período: capítulos narrados pelo servidor a partir do processamento já feito. A tela só apresenta.
 *
 * A narrativa cobre toda análise que a base pode sustentar, então uma base parcial traz vários capítulos
 * indisponíveis. Eles não somem — ficam recolhidos atrás de um resumo contável, para a história que existe
 * ser lida de ponta a ponta sem um paredão de "Indisponível" no meio.
 */
export function PeriodStory({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = usePeriodStory()
  const data = query.data
  const chapters = data?.chapters ?? []
  const told = chapters.filter((chapter) => chapter.status !== 'unavailable')
  const absent = chapters.filter((chapter) => chapter.status === 'unavailable')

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
            {data.headline?.title && <p className="mv-story-headline">{data.headline.title}</p>}
            {data.headline?.subtitle && <p className="mv-muted">{data.headline.subtitle}</p>}
            {told.map((chapter) => <StoryChapterBlock key={chapter.id} chapter={chapter} />)}
            {absent.length > 0 && (
              <details className="mv-story-absent">
                <summary>
                  {absent.length === 1
                    ? '1 capítulo sem fonte nesta base'
                    : `${absent.length} capítulos sem fonte nesta base`}
                  <span className="mv-muted"> — o motivo de cada um</span>
                </summary>
                {absent.map((chapter) => <StoryChapterBlock key={chapter.id} chapter={chapter} />)}
              </details>
            )}
            {(data.next_steps ?? []).length > 0 && (
              <div className="mv-story-steps">
                <h4>Por onde começar</h4>
                <ul>
                  {(data.next_steps ?? []).map((step) => (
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
