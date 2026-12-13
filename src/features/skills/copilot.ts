import { z } from 'zod'

/**
 * Contrato do copiloto analítico (`/api/v1/intelligence/*`): playbooks carregados do backend e resposta
 * com evidências. Espelha `backend/app/intelligence/contracts.py` + `agents.py` + `skills/*.md`.
 *
 * As "skills" daqui são os **playbooks do produto** (runtime, read-only, sobre fatos importados) — não
 * confundir com as rotinas rápidas da tela Estratégias nem com as skills de desenvolvimento do agente
 * (`.opencode/skills/`). Ver `docs/SKILLS.md`.
 */

export const copilotRoleSchema = z.enum(['analista', 'diagnostico_ads', 'qualidade_dados', 'previsao'])
export type CopilotRole = z.infer<typeof copilotRoleSchema>

/** Nomes dos papéis em `backend/app/intelligence/agents.py` (fonte da allowlist de ferramentas). */
export const ROLE_LABELS: Record<CopilotRole, string> = {
  analista: 'Analista de vendas e rentabilidade',
  diagnostico_ads: 'Diagnóstico de Product Ads',
  qualidade_dados: 'Auditor de cobertura e lacunas',
  previsao: 'Analista de previsão',
}

export const playbookSchema = z.object({
  skill_id: z.string(),
  name: z.string(),
  roles: z.array(z.string()),
  tools: z.array(z.string()),
  instructions: z.string(),
})
export type Playbook = z.infer<typeof playbookSchema>

export const playbooksResponseSchema = z.object({ skills: z.array(playbookSchema) })

export const evidenceSchema = z.object({
  evidence_id: z.string(),
  tool: z.string(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  summary: z.string(),
  source: z.string(),
  data: z.record(z.string(), z.unknown()).optional(),
})
export type Evidence = z.infer<typeof evidenceSchema>

export const traceStepSchema = z.object({
  index: z.number(),
  rationale: z.string(),
  tool: z.string().nullable().optional(),
  observation_status: z.enum(['ok', 'partial', 'unavailable']).nullable().optional(),
  observation_summary: z.string().nullable().optional(),
})

export const agentAnswerSchema = z.object({
  run_id: z.string(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  role: copilotRoleSchema,
  question: z.string(),
  answer: z.string(),
  workspace_id: z.string(),
  profile_id: z.string(),
  evidence: z.array(evidenceSchema),
  trace: z.array(traceStepSchema).optional(),
  warnings: z.array(z.string()).optional(),
  coverage: z.string().optional(),
  data_as_of: z.string().nullable().optional(),
  calculated_at: z.string(),
  metric_catalog_version: z.string().optional(),
  memory_ref: z.string().nullable().optional(),
})
export type AgentAnswer = z.infer<typeof agentAnswerSchema>

/** Entrada da memória append-only do copiloto (`GET /intelligence/memory`): só o que o trilho exibe. */
export const memoryEntrySchema = z.object({
  run_id: z.string(),
  question: z.string(),
  role: z.string(),
  status: z.enum(['ok', 'partial', 'unavailable']),
  coverage: z.string().optional(),
  created_at: z.string(),
})
export type MemoryEntry = z.infer<typeof memoryEntrySchema>

export const memoryResponseSchema = z.object({ entries: z.array(memoryEntrySchema) })

/**
 * Playbook → papel + pergunta-modelo. As perguntas foram escritas para cair na intenção certa do
 * `detect_intent` (backend): cobertura antes de ads; previsão antes de cobertura; ads por último.
 */
export const PLAYBOOK_PRESETS: Record<string, { role: CopilotRole; typeLabel: string; question: string }> = {
  cockpit_review: {
    role: 'analista',
    typeLabel: 'Descritiva',
    question: 'Como estão as vendas no período?',
  },
  ads_diagnosis: {
    role: 'diagnostico_ads',
    typeLabel: 'Diagnóstica',
    question: 'Quais anúncios de Ads estão em prejuízo ou indeterminados?',
  },
  forecast_review: {
    role: 'previsao',
    typeLabel: 'Preditiva',
    question: 'Qual é a previsão de gasto de Ads para os próximos dias?',
  },
  data_quality: {
    role: 'qualidade_dados',
    typeLabel: 'Qualidade da base',
    question: 'Qual é a cobertura dos dados importados e o que está faltando?',
  },
}

/** Objetivo do playbook: primeiro parágrafo depois de "# Objetivo", sem marcações Markdown. */
export function playbookObjective(instructions: string): string {
  const marker = instructions.indexOf('# Objetivo')
  const body = marker >= 0 ? instructions.slice(marker + '# Objetivo'.length) : instructions
  const paragraph = body
    .split(/\n\s*\n/)
    .map((chunk) => chunk.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim())
    .find((chunk) => chunk.length > 0)
  return paragraph ?? ''
}
