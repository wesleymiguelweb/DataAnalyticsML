/** Junta classes ignorando valores falsos. Sem dependência externa: só concatenação. */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}
