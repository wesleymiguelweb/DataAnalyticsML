/**
 * Uma gravação atualiza todas as telas. O servidor marca com `X-State-Changed` a resposta de quem gravou e avisa as
 * outras abas pelo stream de eventos, com o id da aba de origem. Assim nenhuma tela mantém a lista de quem depende dela.
 */
export const CLIENT_ID = `aba-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

type Listener = () => unknown
const listeners = new Set<Listener>()

export function onStateChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function announceStateChange(response: Pick<Response, 'headers'>): void {
  if (response.headers?.get?.('X-State-Changed') === '1') listeners.forEach((listener) => { listener() })
}

/** Evento vindo do stream: o da própria aba já foi tratado pela resposta. */
export function isOwnChange(type: string, payload: unknown): boolean {
  return type === 'state.changed' && typeof payload === 'object' && payload !== null && (payload as { client?: unknown }).client === CLIENT_ID
}
