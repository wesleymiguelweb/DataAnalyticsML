import type { ReactNode } from 'react'

/**
 * Título-frase das telas de leitura (o padrão das telas de referência): em vez de um nome seco,
 * a frase já traz o número principal — "Gasto de R$ 1.000,00 em Ads com retorno 8,0x".
 *
 * `lead` é o trecho forte; `rest` completa a frase no mesmo peso menor. Nada é calculado aqui: quem
 * chama monta a frase a partir dos valores já formatados da API.
 */
export function Headline({
  eyebrow,
  lead,
  rest,
  description,
}: {
  eyebrow?: string
  lead: ReactNode
  rest?: ReactNode
  description?: ReactNode
}) {
  return (
    <div className="min-w-0">
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <h2 className="tabular mt-1 text-xl font-bold tracking-tight text-ink">
        {lead}
        {rest && (
          <>
            {' '}
            <span className="font-semibold text-text">{rest}</span>
          </>
        )}
      </h2>
      {description && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{description}</p>}
    </div>
  )
}
