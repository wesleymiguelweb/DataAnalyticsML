/**
 * Copia texto para a área de transferência sem derrubar a tela. A API moderna só existe em contexto seguro
 * (https ou localhost): no modo de rede local (`http://192.168…`) ela nem existe, e em qualquer contexto ela
 * rejeita sem permissão. Cai no plano B (`execCommand`) e devolve `false` quando nada funciona, para a tela
 * dizer isso em vez de deixar a rejeição escapar como erro não tratado.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // sem permissão ou contexto inseguro: tenta o plano B
  }
  try {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    field.style.position = 'fixed'
    field.style.opacity = '0'
    document.body.appendChild(field)
    field.select()
    const copied = document.execCommand('copy')
    field.remove()
    return copied
  } catch {
    return false
  }
}
