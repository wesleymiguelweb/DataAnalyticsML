import { z } from 'zod'

/**
 * Contrato da inteligência de anúncios (GET /api/v1/management/ads-intelligence). Dinheiro e razões chegam como texto
 * decimal; estatísticas (intervalos, p-valores) chegam como número. A tela só apresenta o que o servidor calculou.
 */
const decimal = z.string()
const interval = z.tuple([z.number(), z.number()]).nullable()

export const periodSchema = z.object({
  from: z.string().nullable(), to: z.string().nullable(), days: z.number().nullable(),
  /** 'todos' = soma dos períodos do arquivo; 'periodo' = um relatório escolhido no seletor. */
  scope: z.enum(['todos', 'periodo']).optional(),
})

export const totalsSchema = z.object({
  ads: z.number(), rows: z.number(), campaigns: z.number(), impressions: z.number(), clicks: z.number(),
  orders: z.number().nullable(), spend: decimal, revenue: decimal, roas: decimal.nullable(), acos_percent: decimal.nullable(),
  cpc: decimal.nullable(), ctr_percent: decimal.nullable(), cvr_percent: decimal.nullable(), ticket: decimal.nullable(),
  orders_known: z.boolean(),
})

const gapSchema = z.object({ ads: decimal, campaigns: decimal, gap: decimal, gap_pct: decimal.nullable() })

/** Os totais do relatório por anúncio contra os do relatório de campanha do mesmo período. */
export const reconciliationSchema = z.object({
  status: z.enum(['confere', 'diverge', 'sem_base']),
  message: z.string(),
  campaigns_compared: z.number(),
  campaigns_matching: z.number(),
  spend: gapSchema.optional(),
  revenue: gapSchema.optional(),
  campaigns_only_in_ads: z.array(z.string()).optional(),
  campaigns_only_in_campaign_report: z.array(z.string()).optional(),
  largest_gaps: z.array(z.object({ campaign: z.string(), spend_gap: decimal, revenue_gap: decimal, revenue_gap_pct: decimal.nullable() })).optional(),
})
export type Reconciliation = z.infer<typeof reconciliationSchema>

export const concentrationSchema = z.object({
  status: z.enum(['ok', 'indisponivel']), ads: z.number(), reason: z.string().optional(),
  ads_for_80_percent_revenue: z.number().nullable().optional(),
  ads_for_80_percent_revenue_share_pct: decimal.nullable().optional(),
  top10_revenue_share_pct: decimal.nullable().optional(), top10_spend_share_pct: decimal.nullable().optional(),
  ads_without_revenue: z.number().optional(), spend_without_revenue: decimal.optional(),
  spend_without_revenue_share_pct: decimal.nullable().optional(),
  curve: z.array(z.object({ ads_pct: z.number(), revenue_pct: z.number(), spend_pct: z.number() })).optional(),
})

export const statusRowSchema = z.object({
  status: z.string(), label: z.string(), rows: z.number(), spend: decimal, spend_share_pct: decimal.nullable(),
  revenue: decimal, roas: decimal.nullable(),
})

export const factorsSchema = z.object({
  log_effects: z.object({ cvr: z.number(), ticket: z.number(), cpc: z.number() }),
  effects_percent: z.object({ cvr: z.number(), ticket: z.number(), cpc: z.number() }),
  total_log: z.number(), roas_gap_percent: z.number(), main_driver: z.enum(['cvr', 'ticket', 'cpc']),
  main_driver_label: z.string(), text: z.string(),
})

export const SIGNALS = ['acima', 'abaixo', 'indistinguivel', 'indisponivel'] as const
export type Signal = (typeof SIGNALS)[number]

export const campaignSchema = z.object({
  campaign: z.string(), ads: z.number(), rows: z.number(), impressions: z.number(), clicks: z.number(),
  orders: z.number().nullable(), spend: decimal, revenue: decimal, roas: decimal.nullable(), acos_percent: decimal.nullable(),
  cpc: decimal.nullable(), ctr_percent: decimal.nullable(), cvr_percent: decimal.nullable(), ticket: decimal.nullable(),
  spend_share_pct: decimal.nullable(), revenue_share_pct: decimal.nullable(),
  roas_ci: interval, cvr_ci_percent: interval, roas_vs_account: z.enum(SIGNALS), factors: factorsSchema.nullable(),
})

export const adRowSchema = z.object({
  key: z.string(), campaign: z.string(), ad_id: z.string(), title: z.string().nullable(), status: z.string().nullable(),
  status_group: z.string(), impressions: z.number(), clicks: z.number(), orders: z.number().nullable(),
  spend: decimal, revenue: decimal, roas: decimal.nullable(), roas_shrunk: z.number().nullable(),
  cvr_percent: decimal.nullable(), cpc: decimal.nullable(), ticket: decimal.nullable(),
  expected_orders: z.number().nullable(), campaign_cvr_percent: z.number().nullable(),
  p_value_low: z.number().nullable(), p_value_high: z.number().nullable(),
  verdict: z.string(), verdict_label: z.string(), action: z.string(), evidence: z.string(),
  clicks_to_conclude: z.number().nullable(), clicks_missing: z.number().nullable(), stop_loss_spend: decimal.nullable(),
  highlight: z.boolean(), cluster: z.number().nullable(),
})
export type AdRow = z.infer<typeof adRowSchema>

const verdictSummary = z.object({
  code: z.string(), label: z.string(), rows: z.number(), spend: decimal, spend_share_pct: decimal.nullable(),
  spend_still_running: decimal, rows_still_running: z.number(),
})

export const wasteSchema = z.object({
  zero_order_rows: z.number(), zero_order_spend: decimal, zero_order_spend_share_pct: decimal.nullable(),
  by_verdict: z.array(verdictSummary),
  running_with_evidence: z.object({ rows: z.number(), spend: decimal, spend_share_pct: decimal.nullable() }),
  already_out_of_air: z.object({ rows: z.number(), spend: decimal }),
  still_inconclusive: z.object({ rows: z.number(), spend: decimal, clicks_missing: z.number(), cost_to_conclude: decimal }),
  without_baseline: z.object({ rows: z.number(), spend: decimal }),
  tested_rows: z.number(), text: z.string(),
})

export const verdictRowSchema = z.object({
  code: z.string(), label: z.string(), meaning: z.string(), rows: z.number(), spend: decimal,
  spend_share_pct: decimal.nullable(), rows_still_running: z.number(),
})
export type VerdictRow = z.infer<typeof verdictRowSchema>

/** Achado do período, na ordem de leitura. `section` diz onde ele se explica; `cut` é o recorte da tabela que lista os casos. */
export const storySchema = z.object({
  id: z.string(), tone: z.enum(['positive', 'info', 'warning', 'negative', 'neutral']), title: z.string(), text: z.string(),
  section: z.string(), cut: z.string().nullable(),
})
export type StoryItem = z.infer<typeof storySchema>

export const profilesSchema = z.object({
  status: z.enum(['ok', 'poucos_dados']), rows: z.number(), reason: z.string().optional(), k: z.number().optional(),
  silhouette: z.number().optional(), structure: z.enum(['clara', 'fraca']).optional(), note: z.string().optional(),
  selection: z.array(z.object({ k: z.number(), silhouette: z.number(), inertia: z.number() })).optional(),
  groups: z.array(z.object({
    cluster: z.number(), label: z.string(), rows: z.number(), spend: decimal, spend_share_pct: z.string(),
    revenue: decimal, revenue_share_pct: z.string().nullable(), roas: decimal.nullable(), median_spend: z.string(),
    median_cpc: z.string(), median_cvr_percent: z.string(),
  })).optional(),
  points: z.array(z.object({
    key: z.string(), ad_id: z.string(), campaign: z.string(), title: z.string().nullable(), spend: z.number(),
    roas: z.number().nullable(), clicks: z.number(), cluster: z.number().nullable(),
  })).optional(),
  sampled: z.boolean().optional(),
})
export type Profiles = z.infer<typeof profilesSchema>

export const termsSchema = z.object({
  status: z.enum(['ok', 'indisponivel']), reason: z.string().optional(), note: z.string().optional(),
  min_ads: z.number().optional(), min_spend: decimal.optional(),
  items: z.array(z.object({
    term: z.string(), ads: z.number(), spend: decimal, revenue: decimal, roas: decimal.nullable(), roas_ci: interval,
    signal: z.enum(SIGNALS),
  })),
})

export const coverageSchema = z.array(z.object({
  type: z.string(), label: z.string(), status: z.enum(['disponivel', 'parcial', 'indisponivel']), where: z.string(), note: z.string(),
}))

export const intelligenceSchema = z.object({
  status: z.enum(['ok', 'sem_dados']),
  version: z.string(),
  period: periodSchema.optional(),
  periods: z.array(z.object({ from: z.string().nullable(), to: z.string().nullable(), rows: z.number() })),
  totals: totalsSchema.optional(),
  reconciliation: reconciliationSchema.optional(),
  concentration: concentrationSchema.optional(),
  by_status: z.array(statusRowSchema).optional(),
  campaigns: z.array(campaignSchema).optional(),
  waste: wasteSchema.optional(),
  verdicts: z.array(verdictRowSchema).optional(),
  story: z.array(storySchema).optional(),
  highlights: z.object({ rows: z.number(), spend: decimal, top: z.array(adRowSchema), rule: z.string() }).optional(),
  profiles: profilesSchema.optional(),
  terms: termsSchema.optional(),
  coverage: coverageSchema,
  how_to_read: z.array(z.string()),
  ads_total: z.number().optional(),
  data_as_of: z.string().nullable().optional(),
  calculated_at: z.string().optional(),
  source: z.string().optional(),
})
export type Intelligence = z.infer<typeof intelligenceSchema>
/** Painel com dado: os blocos opcionais do estado vazio existem. */
export type Panel = Intelligence & {
  period: NonNullable<Intelligence['period']>
  totals: NonNullable<Intelligence['totals']>
  reconciliation: NonNullable<Intelligence['reconciliation']>
  concentration: NonNullable<Intelligence['concentration']>
  by_status: NonNullable<Intelligence['by_status']>
  campaigns: NonNullable<Intelligence['campaigns']>
  waste: NonNullable<Intelligence['waste']>
  verdicts: NonNullable<Intelligence['verdicts']>
  story: NonNullable<Intelligence['story']>
  highlights: NonNullable<Intelligence['highlights']>
  profiles: NonNullable<Intelligence['profiles']>
  terms: NonNullable<Intelligence['terms']>
}

export function isPanel(data: Intelligence): data is Panel {
  return data.status === 'ok' && Boolean(data.totals && data.period && data.reconciliation && data.concentration && data.by_status && data.campaigns
    && data.waste && data.verdicts && data.story && data.highlights && data.profiles && data.terms)
}

/** Página da tabela de anúncios (envelope de paginação do servidor + proveniência). */
export const adsPageSchema = z.object({
  items: z.array(adRowSchema), page: z.number(), page_size: z.number(), total: z.number(), filtered_total: z.number(),
  has_more: z.boolean(), sort: z.string(), tie_breaker: z.string(),
  period: periodSchema.nullable().optional(), data_as_of: z.string().nullable().optional(),
  calculated_at: z.string().optional(), source: z.string().optional(), status: z.string().optional(),
})
export type AdsPage = z.infer<typeof adsPageSchema>

/**
 * Valida a resposta do servidor antes de a tela usar. Se o formato mudar, a tela diz isso em vez de mostrar número errado
 * ou quebrar no meio do desenho.
 */
export function parseWith<T>(schema: z.ZodType<T>, data: unknown, what: string): T {
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const where = issue?.path.length ? ` (campo ${issue.path.join('.')}: ${issue.message})` : ''
  throw new Error(`O servidor devolveu ${what} em formato inesperado${where}. Atualize a página; se continuar, o aplicativo e o servidor estão em versões diferentes.`)
}

export const SIGNAL_LABEL: Record<Signal, string> = {
  acima: 'Acima da conta', abaixo: 'Abaixo da conta', indistinguivel: 'Sem diferença relevante', indisponivel: 'Indisponível',
}

/** Resultado do cenário de ROAS mínimo por venda atribuída (POST ads-minimum-roas): dinheiro e razões como texto decimal. */
export const minimumRoasResultSchema = z.object({
  status: z.string(),
  minimum_roas_status: z.string(),
  verdict_vs_actual: z.string(),
  value_origin: z.string(),
  currency_code: z.string(),
  calculated_at: z.string(),
  inputs: z.object({
    sale_price: decimal.nullable(), product_cost: decimal.nullable(), platform_fee_percent: decimal.nullable(),
    freight_cost: decimal.nullable(), tax_rate_percent: decimal.nullable(), other_costs: decimal.nullable(),
    actual_roas: decimal.nullable(),
  }),
  breakdown: z.array(z.object({
    id: z.string(), label: z.string(), amount: decimal.nullable(), direction: z.string(), status: z.string(),
  })),
  results: z.object({
    total_costs_before_ads: decimal.nullable(), contribution_before_ads: decimal.nullable(),
    margin_before_ads_percent: decimal.nullable(), minimum_roas: decimal.nullable(),
    break_even_acos_percent: decimal.nullable(), max_spend_per_sale: decimal.nullable(), actual_roas: decimal.nullable(),
  }),
  target: z.object({
    desired_profit_percent: decimal.nullable(), acos_percent: decimal.nullable(), roas: decimal.nullable(),
    start_roas: z.object({ from: decimal, to: decimal }).nullable().optional(),
    status: z.enum(['ok', 'target_above_margin', 'unavailable']), situation: z.enum(['loss', 'limit', 'profit', 'unavailable']),
    actual_acos_percent: decimal.nullable(), result_per_sale: decimal.nullable(),
  }).optional(),
  unavailable_components: z.array(z.string()),
  missing_labels: z.array(z.string()),
  warnings: z.array(z.string()),
  formula: z.record(z.string(), z.string()),
})
export type MinimumRoasResult = z.infer<typeof minimumRoasResultSchema>

export const VERDICT_TONE: Record<string, 'negative' | 'warning' | 'neutral' | 'positive' | 'info'> = {
  sem_venda_forte: 'negative', sem_venda_provavel: 'warning', sem_venda_aguardar: 'neutral', abaixo_do_esperado: 'warning',
  acima_do_esperado: 'positive', dentro_do_esperado: 'neutral', sem_cliques: 'neutral', sem_base: 'neutral',
}
