import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cx } from './cx'

/**
 * Entrada em movimento (padrão Pulse): fade-up de 500ms com easing do tema,
 * disparado uma única vez pelo IntersectionObserver quando o bloco entra na
 * viewport. Sem margem: com ela, um gráfico já à vista na parte de baixo da tela ficava em branco. O `delay` escalona irmãos em passos de
 * 60ms. Só anima transform/opacity; em `prefers-reduced-motion` ou sem
 * IntersectionObserver, o conteúdo já nasce visível.
 *
 * É apresentação pura: nunca envolve cálculo — o filho já vem pronto do servidor.
 */
export function Reveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode
  /** Atraso da transição em ms (passos de 60ms entre irmãos). */
  delay?: number
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  // Reduced-motion ou sem IntersectionObserver: já nasce visível (sem loop nem espera).
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true
    if (typeof IntersectionObserver === 'undefined') return true
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  })

  useEffect(() => {
    const el = ref.current
    if (!el || visible || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true)
          io.disconnect()
        }
      },
      { threshold: 0 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [visible])

  return (
    <div
      ref={ref}
      data-reveal={visible ? 'in' : 'out'}
      className={cx(
        'transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0',
        className,
      )}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  )
}
