import type { CSSProperties } from 'react'
import { cx } from './cx'
import { C } from '../lib/chartTheme'

export type RailItem = {
  id: string
  /** Rótulo curto em mono (ex.: tipo do evento); a cor vem do `tone`. */
  label: string
  title: string
  meta?: string
  tone?: 'mint' | 'accent' | 'neutral'
  /** Texto já formatado pelo chamador; o ISO vai para o `<time dateTime>`. */
  timeLabel?: string
  timeIso?: string
}

const TONE_DOT: Record<NonNullable<RailItem['tone']>, string> = {
  get mint() { return C.green },
  get accent() { return C.amber },
  get neutral() { return C.n300 },
}

const TONE_LABEL: Record<NonNullable<RailItem['tone']>, string> = {
  mint: 'text-positive',
  accent: 'text-warning',
  neutral: 'text-faint',
}

/**
 * Trilho de eventos recentes (padrão Pulse): lista com entrada deslizante da
 * direita, escalonada em 60ms. É só apresentação — os itens vêm prontos da API
 * (o chamador formata datas e rótulos); aqui nada é buscado nem calculado.
 * Em `prefers-reduced-motion`, as linhas nascem no estado final (CSS).
 */
export function EventRail({
  title,
  items,
  emptyText,
  className,
}: {
  title: string
  items: RailItem[]
  emptyText: string
  className?: string
}) {
  return (
    <section
      aria-label={title}
      className={cx('rounded-xl border border-line bg-surface p-4', className)}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-base font-bold text-ink">{title}</h3>
        {items.length > 0 && (
          <span className="font-mono text-[12px] text-faint tabular-nums">
            {items.length} {items.length === 1 ? 'item' : 'itens'}
          </span>
        )}
      </div>

      {items.length === 0 ? (
        <p className="m-0 mt-2 text-sm leading-relaxed text-faint">{emptyText}</p>
      ) : (
        <ol className="m-0 mt-3 flex list-none flex-col gap-1 p-0">
          {items.map((item, i) => {
            const tone = item.tone ?? 'neutral'
            return (
              <li
                key={item.id}
                className="rail-enter flex gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-surface-subtle"
                style={{ animationDelay: `${Math.min(i, 10) * 60}ms` } as CSSProperties}
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                  style={{ background: TONE_DOT[tone] }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={cx(
                        'font-mono text-[12px] font-semibold tracking-wider uppercase',
                        TONE_LABEL[tone],
                      )}
                    >
                      {item.label}
                    </span>
                    {item.timeLabel && (
                      <time
                        dateTime={item.timeIso}
                        className="shrink-0 font-mono text-[12px] text-faint tabular-nums"
                      >
                        {item.timeLabel}
                      </time>
                    )}
                  </div>
                  <p className="m-0 mt-0.5 line-clamp-2 text-sm leading-snug font-medium text-ink">
                    {item.title}
                  </p>
                  {item.meta && <p className="m-0 mt-0.5 text-xs text-faint">{item.meta}</p>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
