import type { SortDirection } from '../../design-system/DataTable'
import type { Panel } from './schema'

/** Ordenações que o servidor aceita na tabela de anúncios (ads_intelligence_service.SORTS). */
export type SortId =
  | 'spend' | 'revenue' | 'roas' | 'roas_shrunk' | 'clicks' | 'orders' | 'cvr_percent' | 'cpc' | 'expected_orders'
  | 'p_value_low' | 'clicks_missing' | 'stop_loss_spend' | 'campaign' | 'title'

export type CutId = 'all' | 'waste' | 'stop' | 'wait' | 'below' | 'highlight' | 'gone' | `verdict:${string}`

/** Um recorte da tabela de anúncios: o que ele mostra, que filtro o servidor recebe e quantos casos o painel diz que há. */
export type Cut = {
  id: CutId
  label: string
  /** O que este recorte mostra e o que ele não prova. */
  hint: string
  /** Filtros que o servidor entende (ads_intelligence_service.ads_page). */
  params: Record<string, string>
  sort: { id: SortId; direction: SortDirection }
  /** Quantos anúncios o painel diz que existem neste recorte: a tabela filtrada tem que dar o mesmo número. */
  count: (panel: Panel) => number
}

const OUT_OF_AIR = ['pausado', 'desativado', 'movido']

/** Os recortes fixos, na ordem em que uma rotina de revisão os percorre: do que mais pede decisão para o que só se confere. */
export const CUTS: Record<Exclude<CutId, `verdict:${string}`>, Cut> = {
  all: {
    id: 'all', label: 'Todos', hint: 'Todos os anúncios do relatório, do maior gasto para o menor.',
    params: {}, sort: { id: 'spend', direction: 'desc' }, count: (panel) => panel.ads_total ?? panel.totals.rows,
  },
  waste: {
    id: 'waste', label: 'Gastaram e não venderam',
    hint: 'Gasto e nenhum pedido no período, com ou sem evidência. Poucos cliques sem venda é compatível com acaso: a coluna Leitura diz o quanto.',
    params: { verdict: 'waste' }, sort: { id: 'spend', direction: 'desc' }, count: (panel) => panel.waste.zero_order_rows,
  },
  stop: {
    id: 'stop', label: 'Sem venda, com evidência',
    hint: 'No ar, sem venda, e a chance de ser acaso é pequena mesmo corrigindo pelos muitos anúncios testados. São hipóteses a revisar: nada é pausado por aqui.',
    params: { verdict: 'evidence', status_group: 'no_ar' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.waste.running_with_evidence.rows,
  },
  wait: {
    id: 'wait', label: 'Faltam cliques para decidir',
    hint: 'No ar e sem venda, mas com poucos cliques para concluir. Do mais perto de decidir para o mais longe; o limite de gasto sem venda vale como regra de parada.',
    params: { verdict: 'sem_venda_aguardar', status_group: 'no_ar' }, sort: { id: 'clicks_missing', direction: 'asc' },
    count: (panel) => panel.waste.still_inconclusive.rows,
  },
  below: {
    id: 'below', label: 'Vendem abaixo da campanha',
    hint: 'Vendem, mas bem menos pedidos por clique que os outros anúncios da mesma campanha, mesmo corrigindo pelos muitos testes. Confira o ROAS: ticket maior pode compensar. Hipótese a revisar: título, foto, preço, ficha.',
    params: { verdict: 'abaixo_do_esperado', status_group: 'no_ar' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.verdicts.find((v) => v.code === 'abaixo_do_esperado')?.rows_still_running ?? 0,
  },
  highlight: {
    id: 'highlight', label: 'Candidatos a mais espaço',
    hint: 'ROAS ajustado bem acima da campanha, com volume de cliques e pedidos, e anúncio no ar. Retorno alto com poucos pedidos pode ser ticket alto: confira antes de aumentar verba.',
    params: { highlight: 'true' }, sort: { id: 'roas_shrunk', direction: 'desc' }, count: (panel) => panel.highlights.rows,
  },
  gone: {
    id: 'gone', label: 'Já fora do ar',
    hint: 'Linhas pausadas, desativadas ou movidas para outra campanha. O gasto delas já passou: serve de lição, não de economia.',
    params: { status_group: 'fora' }, sort: { id: 'spend', direction: 'desc' },
    count: (panel) => panel.by_status.filter((s) => OUT_OF_AIR.includes(s.status)).reduce((sum, s) => sum + s.rows, 0),
  },
}

/** Ordem em que os recortes fixos aparecem como botões. */
export const CUT_ORDER = Object.keys(CUTS) as Array<keyof typeof CUTS>

/** Recorte pelo código de uma leitura (veredito): vem da tabela de leituras do painel. */
export function cutOf(id: CutId, panel: Panel): Cut {
  if (id.startsWith('verdict:')) {
    const code = id.slice('verdict:'.length)
    const verdict = panel.verdicts.find((v) => v.code === code)
    return {
      id, label: verdict?.label ?? code, hint: verdict?.meaning ?? '', params: { verdict: code },
      sort: { id: 'spend', direction: 'desc' }, count: () => verdict?.rows ?? 0,
    }
  }
  return CUTS[id as keyof typeof CUTS] ?? CUTS.all
}

export function isCutId(value: string | null | undefined): value is CutId {
  if (!value) return false
  return value in CUTS || value.startsWith('verdict:')
}
