import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx'

type Variant = 'primary' | 'secondary' | 'ghost'
type Size = 'sm' | 'md'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: Size
}

// Primário em lima com texto grafite (10:1 de contraste): é o mesmo desenho do legado `.primary-button`, então
// os dois nunca aparecem lado a lado em estilos diferentes. Trocar a identidade é mexer em `--ds-lime*`.
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-lime text-lime-ink border-lime-border shadow-sm hover:bg-lime-strong',
  secondary: 'bg-surface text-ink border-line-strong hover:bg-surface-subtle',
  ghost: 'bg-transparent text-text border-transparent hover:bg-surface-subtle',
}

const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-9 px-4 text-sm',
}

/** Botão único do produto. `type="button"` por padrão: nenhum clique envia formulário sem querer. */
export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-sm border font-sans font-semibold whitespace-nowrap',
        'transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        'disabled:cursor-not-allowed disabled:opacity-50',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  )
}
