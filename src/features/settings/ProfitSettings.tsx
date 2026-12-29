import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save, SlidersHorizontal } from 'lucide-react'
import { api } from '../../lib/api'
import { companyProfileSchema, type CompanyProfile, type TaxRegime } from '../company/schema'

const REGIMES: Array<{ id: TaxRegime; label: string; hint: string }> = [
  { id: 'not_declared', label: 'Não declarado', hint: '' },
  { id: 'mei', label: 'MEI', hint: 'imposto fixo mensal: use 0% e lance o DAS em Custos gerais' },
  { id: 'simples_nacional', label: 'Simples Nacional', hint: 'use a alíquota efetiva do último DAS' },
  { id: 'lucro_presumido', label: 'Lucro Presumido', hint: 'some PIS, COFINS, ICMS, IRPJ e CSLL sobre a venda' },
  { id: 'lucro_real', label: 'Lucro Real', hint: 'use a carga média sobre a venda dos últimos meses' },
]

const toInput = (value: string | null | undefined) => (value == null ? '' : value.replace('.', ','))
const toApi = (value: string) => {
  // "1.234,56" e "6,5" (formato brasileiro) ou "6.5": com vírgula, o ponto é separador de milhar.
  let cleaned = value.replace(/R\$/gi, '').replace(/%/g, '').replace(/\s/g, '')
  if (cleaned.includes(',')) cleaned = cleaned.replace(/\./g, '').replace(',', '.')
  return cleaned === '' ? null : cleaned
}

function Form({ profile, compact, onSaved }: { profile: CompanyProfile; compact: boolean; onSaved?: () => void }) {
  const queryClient = useQueryClient()
  const [regime, setRegime] = useState<TaxRegime>(profile.tax_regime)
  const [taxRate, setTaxRate] = useState(toInput(profile.effective_tax_rate_percent))
  const [margin, setMargin] = useState(toInput(profile.min_margin_guardrail_percent))
  const [packaging, setPackaging] = useState(toInput(profile.packaging_cost))
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const save = useMutation({
    mutationFn: (event: FormEvent) => {
      event.preventDefault()
      return api<unknown>('/api/v1/company/profile', {
        method: 'PUT',
        body: JSON.stringify({
          tax_regime: regime,
          effective_tax_rate_percent: toApi(taxRate),
          min_margin_guardrail_percent: toApi(margin),
          packaging_cost: toApi(packaging),
        }),
      })
    },
    onSuccess: async () => {
      setMessage({ ok: true, text: 'Salvo. Sugestão de ACOS, DRE e história do mês já usam os novos valores.' })
      await queryClient.invalidateQueries(undefined, { cancelRefetch: false })
      onSaved?.()
    },
    onError: (error: Error) => setMessage({ ok: false, text: error.message }),
  })

  const hint = REGIMES.find((r) => r.id === regime)?.hint
  return (
    <form
      // Colunas por espaço do CONTÊINER, não da janela: a regra antiga (`min-[900px]:grid-cols-4`) espremia 4 colunas numa área
      // de ~630 px (Configurações tem menu lateral) e os campos se sobrepunham. Cada coluna tem no mínimo 13rem (15rem no modo compacto).
      className={`grid items-start gap-x-4 gap-y-3 ${compact ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))]' : 'grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]'}`}
      onSubmit={(event) => save.mutate(event)}
    >
      <label className="grid min-w-0 gap-1">
        <span className="text-xs font-bold tracking-wide text-muted uppercase">Regime tributário</span>
        <select className="h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink" value={regime} onChange={(event) => setRegime(event.target.value as TaxRegime)}>
          {REGIMES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        {hint && <small className="text-xs leading-normal text-faint">{hint}</small>}
      </label>
      <label className="grid min-w-0 gap-1">
        <span className="text-xs font-bold tracking-wide text-muted uppercase">Imposto sobre a venda (%)</span>
        <input className="h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink" inputMode="decimal" placeholder="ex.: 6" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} />
        <small className="text-xs leading-normal text-faint">Alíquota efetiva sobre o faturamento reconhecido.</small>
      </label>
      <label className="grid min-w-0 gap-1">
        <span className="text-xs font-bold tracking-wide text-muted uppercase">Margem mínima (%)</span>
        <input className="h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink" inputMode="decimal" placeholder="ex.: 10" value={margin} onChange={(event) => setMargin(event.target.value)} />
        <small className="text-xs leading-normal text-faint">O quanto cada venda por Ads precisa deixar depois de pagar o anúncio. Sem ela, o ACOS máximo é o de lucro zero.</small>
      </label>
      <label className="grid min-w-0 gap-1">
        <span className="text-xs font-bold tracking-wide text-muted uppercase">Embalagem por unidade (R$)</span>
        <input className="h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink" inputMode="decimal" placeholder="ex.: 1,20" value={packaging} onChange={(event) => setPackaging(event.target.value)} />
        <small className="text-xs leading-normal text-faint">Opcional. Entra na margem de cada venda.</small>
      </label>
      <div className="col-span-full flex flex-wrap items-center gap-3">
        <button type="submit" className="primary-button" disabled={save.isPending}><Save size={14} /> {save.isPending ? 'Salvando…' : 'Salvar'}</button>
        {message && <span className={message.ok ? 'text-xs font-semibold text-positive' : 'text-xs font-semibold text-negative'} role="status">{message.text}</span>}
      </div>
    </form>
  )
}

/**
 * Premissas de lucro em um lugar só: regime, imposto sobre a venda, margem mínima e embalagem. São as mesmas do
 * perfil da empresa (Empresa e impostos) e alimentam a margem, o ACOS sugerido, a DRE e a história do mês.
 */
export function ProfitSettings({ compact = false, title = true, onSaved }: { compact?: boolean; title?: boolean; onSaved?: () => void }) {
  const profile = useQuery({
    queryKey: ['company-profile'],
    queryFn: async () => companyProfileSchema.parse(await api<unknown>('/api/v1/company/profile')),
  })
  return (
    <section className="grid gap-3 rounded-lg border border-line bg-surface px-4 py-3.5" aria-labelledby="profit-settings-title">
      {title && (
        <header className="flex items-start gap-2.5 text-muted">
          <SlidersHorizontal size={16} aria-hidden />
          <div>
            <h3 id="profit-settings-title" className="m-0 text-base font-bold text-ink">Imposto e margem</h3>
            <p className="m-0 mt-0.5 text-xs leading-normal text-muted">Usados no lucro, no ACOS sugerido e na história do mês. O que você salvar aqui vale para todo o histórico; se o imposto ou a embalagem mudou numa data, informe em Financeiro › Custos e impacto.</p>
          </div>
        </header>
      )}
      {profile.isLoading && <p className="m-0 text-xs text-faint">Carregando…</p>}
      {profile.data && <Form key={profile.data.updated_at ?? 'novo'} profile={profile.data} compact={compact} onSaved={onSaved} />}
      {profile.isError && <p className="m-0 text-xs text-faint">Não foi possível ler as configurações.</p>}
    </section>
  )
}
