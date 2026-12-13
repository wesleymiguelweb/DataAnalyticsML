import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx'

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** Nome do botão: vira `aria-label` e `title` (leitor de tela e dica ao passar o mouse). */
  label: string
}

/** Botão só de ícone. O ícone entra como filho; o nome acessível é obrigatório. */
export function IconButton({ label, className, type = 'button', ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'grid size-9 shrink-0 cursor-pointer place-items-center rounded-md border border-line-strong bg-surface text-muted',
        'transition-colors hover:border-ink hover:bg-surface-subtle hover:text-ink',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}
