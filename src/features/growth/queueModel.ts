type Value = string | null
export type ActionItem = {
  key: string; kind: string; kind_label: string; title: string; label: string; value: Value; bound: 'ate' | 'perto' | 'pelo_menos'; basis: 'margem' | 'media' | 'repasse' | null; value_note: string
  proof: string[]; how: string[]; caution: Value; measured_by: string; screen: string; can_register: boolean; bar_pct: number | null; rules: string[]
  change: { kind: 'orcamento' | 'roas'; label: string; from: string; to: string } | null
  previous: { day: string; message: string } | null
}
export type DoneAction = { id: string; source: 'fila' | 'plano'; title: string; day: string; note: Value; expected: Value; verdict: string; message: string; ready_on: Value; gain: Value }
export type RuleCheck = {
  id: string; label: string; campaign: Value; checked: number
  fired: Array<{ campaign: string; value: string; few_orders: boolean; advice: Value }>
  history: { cycles: number; checks: number; fired: number }
}
/** Resposta de /growth/queue (docs/contracts/action_queue.md). */
export type ActionQueue = { status: 'unavailable'; reason: string } | {
  status: 'ok'; headline: string; data_as_of: string; basis: 'margem' | 'repasse'; basis_note: string
  kinds: Array<{ id: string; label: string; count: number }>; items: ActionItem[]; page: number; page_size: number; filtered_total: number; total: number; small: number
  gaps: Array<{ id: string; text: string; screen: string }>; done: DoneAction[]; measured_gain: Value; dismissed: Array<{ id: string; title: string; day: string; note: Value; back_on: string }>
  rules: RuleCheck[]; rule_metrics: Array<{ id: string; label: string; unit: string }>; campaigns: string[]
}
export type QueueOk = Extract<ActionQueue, { status: 'ok' }>

export const BOUND = { ate: 'até', perto: 'cerca de', pelo_menos: 'pelo menos' } as const
export const SCREEN: Record<string, string> = {
  stock: 'Estoque e ruptura', 'sales-listings': 'Funil por anúncio', 'ads-diagnosis': 'Plano de ajustes', 'ads-ready': 'Prontos para Ads', calculator: 'Calculadora de preço', 'sales-cancel': 'Cancelamentos', 'ads-brand': 'Verba por marca', costs: 'Custos e impacto', import: 'Importar planilhas',
}
export const VERDICT: Record<string, { label: string; tone: 'positive' | 'negative' | 'warning' | 'neutral' | 'info' }> = {
  valeu: { label: 'Valeu', tone: 'positive' }, nao_valeu: { label: 'Não valeu', tone: 'negative' }, inconclusivo: { label: 'Sem conclusão', tone: 'neutral' }, aguardando: { label: 'Medindo', tone: 'info' },
  sem_medida: { label: 'Sem medição', tone: 'neutral' }, sem_dados: { label: 'Faltam dados', tone: 'warning' }, sem_margem: { label: 'Falta o custo', tone: 'warning' },
}
