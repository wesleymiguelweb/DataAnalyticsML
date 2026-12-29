/** Ouve eventos locais da aplicação e devolve um unsubscribe. */
export function subscribeEvents(onEvent: (type: string, payload: unknown) => void): () => void {
  const source = new EventSource('/api/v1/events/stream')
  const types = [
    'import.committed',
    'import.rolled_back',
    'analysis.run.finished',
    'analyses.updated',
    'budget.updated',
    'job.finished',
    'state.changed',
  ]
  const handler = (event: MessageEvent<string>) => {
    try {
      onEvent(event.type, JSON.parse(event.data))
    } catch {
      /* payload inválido é ignorado; nenhum dado é inferido */
    }
  }
  types.forEach((type) => source.addEventListener(type, handler as EventListener))
  return () => {
    types.forEach((type) => source.removeEventListener(type, handler as EventListener))
    source.close()
  }
}
