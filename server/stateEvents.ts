import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Aviso único de "algo foi gravado". Toda gravação em `data/` passa por `stateChanged()`:
 * - a resposta da requisição que gravou sai com o cabeçalho `X-State-Changed`, e a aba que gravou recalcula tudo;
 * - as outras abas recebem `state.changed` pelo `/api/v1/events/stream`, com o id da aba de origem.
 * Assim nenhuma tela precisa manter a lista de quem depende dela.
 */
export type StateEvent = { type: 'state.changed'; client: string | null }

type RequestInfo = { client: string | null; onChange: () => void }
const requests = new AsyncLocalStorage<RequestInfo>()
const listeners = new Set<(event: StateEvent) => void>()

export function duringRequest(client: string | null, onChange: () => void, run: () => void): void {
  requests.run({ client, onChange }, run)
}

export function subscribeState(listener: (event: StateEvent) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Uma operação pode gravar mais de um arquivo: as outras abas recebem um aviso só por aba de origem. */
const pending = new Map<string | null, NodeJS.Timeout>()

export function stateChanged(): void {
  const request = requests.getStore()
  request?.onChange()
  const client = request?.client ?? null
  if (listeners.size === 0 || pending.has(client)) return
  const timer = setTimeout(() => {
    pending.delete(client)
    for (const listener of listeners) listener({ type: 'state.changed', client })
  }, 50)
  timer.unref()
  pending.set(client, timer)
}
