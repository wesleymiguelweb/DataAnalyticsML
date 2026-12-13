import type { ZodType } from 'zod'

/**
 * Valida o que a API devolveu antes de a tela usar. Se o formato divergir (aplicativo e servidor em versões
 * diferentes), a tela mostra uma frase que o vendedor entende e diz qual campo falhou — em vez do despejo
 * cru de erros do Zod, que é o que `schema.parse` joga na cara do usuário.
 */
export function parseContract<T>(schema: ZodType<T>, data: unknown, what: string): T {
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const where = issue?.path.length ? ` (campo ${issue.path.join('.')}: ${issue.message})` : ''
  throw new Error(
    `O servidor devolveu ${what} em formato inesperado${where}. Atualize a página; se continuar, o aplicativo e o servidor estão em versões diferentes.`,
  )
}
