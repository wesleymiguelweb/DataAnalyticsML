import { useEffect, useRef } from 'react'
import { alpha } from '../lib/chartTheme'

const SPACING = 40 // px entre linhas (padrão Pulse)
const SPEED = 18 // 0,3px/frame a 60fps ≈ 18px/s, subindo
const DPR_CAP = 1.75

/**
 * Grade animada de fundo em Canvas 2D (padrão Pulse), para faixas de cabeçalho.
 *
 * - Linhas de 1px a cada 40px subindo em loop contínuo, com fade até a base.
 * - A cor vem do token `--ds-n-300` resolvido em runtime (claro/escuro), com a
 *   transparência pelo `alpha()` do tema — nenhum hex/rgba literal neste arquivo.
 * - Pausa fora da tela (IntersectionObserver) e com a aba oculta; em
 *   `prefers-reduced-motion` desenha um quadro estático; abaixo de 768px nem desenha.
 * - `aria-hidden`: é textura, não informação. O pai deve prover `relative` (+ `overflow-hidden`).
 */
export function GridBackdrop({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const small = window.matchMedia('(max-width: 767px)').matches
    let width = 0
    let height = 0
    let raf = 0
    let running = false
    let intersecting = false
    let offset = 0
    let last = 0
    let lineColor = ''
    let fadeHex = ''

    const resolveColors = () => {
      const styles = getComputedStyle(document.documentElement)
      const line = styles.getPropertyValue('--ds-n-300').trim()
      const dark = styles.getPropertyValue('--ds-n-900').trim()
      lineColor = line ? alpha(line, 0.5) : ''
      fadeHex = dark
    }

    const draw = () => {
      if (!lineColor || width === 0 || height === 0) return
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = lineColor
      for (let x = SPACING / 2; x < width; x += SPACING) ctx.fillRect(x, 0, 1, height)
      const startY = SPACING / 2 - (offset % SPACING)
      for (let y = startY; y < height; y += SPACING) ctx.fillRect(0, y, width, 1)
      if (fadeHex) {
        ctx.save()
        ctx.globalCompositeOperation = 'destination-in'
        const grad = ctx.createLinearGradient(0, 0, 0, height)
        grad.addColorStop(0, alpha(fadeHex, 1))
        grad.addColorStop(1, alpha(fadeHex, 0))
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, width, height)
        ctx.restore()
      }
    }

    const resize = () => {
      const parent = canvas.parentElement
      if (!parent) return
      const rect = parent.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP)
      width = rect.width
      height = rect.height
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      resolveColors()
      draw()
    }

    const frame = (now: number) => {
      if (!running) return
      offset += ((now - last) / 1000) * SPEED
      last = now
      draw()
      raf = requestAnimationFrame(frame)
    }
    const start = () => {
      if (running || reduced || small) return
      running = true
      last = performance.now()
      raf = requestAnimationFrame(frame)
    }
    const stop = () => {
      running = false
      cancelAnimationFrame(raf)
    }

    const io = new IntersectionObserver(
      (entries) => {
        intersecting = !!entries[0]?.isIntersecting
        if (intersecting && !document.hidden) start()
        else stop()
      },
      { threshold: 0.02 },
    )
    io.observe(canvas)

    const onVisibility = () => {
      if (document.hidden) stop()
      else if (intersecting) start()
    }
    const themeObserver = new MutationObserver(() => {
      resolveColors()
      draw()
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    const ro = new ResizeObserver(resize)
    if (canvas.parentElement) ro.observe(canvas.parentElement)
    resize()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stop()
      io.disconnect()
      ro.disconnect()
      themeObserver.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${className ?? ''}`.trim()}
    />
  )
}
