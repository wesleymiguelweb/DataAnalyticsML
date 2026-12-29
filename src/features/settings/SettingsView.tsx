import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Check, FolderInput, Megaphone, Percent, Receipt, ShieldCheck, Truck, Warehouse } from 'lucide-react'
import { Callout, Skeleton } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { AdminView } from '../admin/AdminView'
import { companyProfileSchema, type CompanyProfile, type TaxRegime } from '../company/schema'
import { InboxPanel } from '../import/InboxPanel'
import './SettingsView.css'

/*
 * Configurações no formato da Cargoos: um menu lateral por assunto e, em cada seção, linhas com o nome do ajuste,
 * uma frase dizendo o que ele muda e o controle à direita. Cada campo salva sozinho (ao sair do campo ou ao ligar
 * um interruptor) e mostra "Salvo"; não há botão Salvar no fim de um formulário comprido.
 */

export type SettingsSection = 'margem' | 'custos' | 'ads' | 'full' | 'flex' | 'importacao' | 'empresa' | 'sistema'

const MENU: Array<{ group: string; items: Array<{ id: SettingsSection; label: string; icon: ReactNode }> }> = [
  {
    group: 'Configurações gerais',
    items: [
      { id: 'margem', label: 'Imposto e margem', icon: <Percent size={15} /> },
      { id: 'custos', label: 'Custos gerais', icon: <Receipt size={15} /> },
      { id: 'empresa', label: 'Empresa', icon: <Building2 size={15} /> },
    ],
  },
  {
    group: 'Mercado Livre',
    items: [
      { id: 'ads', label: 'Ads', icon: <Megaphone size={15} /> },
      { id: 'full', label: 'Envio Full', icon: <Warehouse size={15} /> },
      { id: 'flex', label: 'Envio Flex', icon: <Truck size={15} /> },
      { id: 'importacao', label: 'Importação', icon: <FolderInput size={15} /> },
    ],
  },
  {
    group: 'Sistema',
    items: [{ id: 'sistema', label: 'Acesso, backup e lotes', icon: <ShieldCheck size={15} /> }],
  },
]

const REGIMES: Array<{ id: TaxRegime; label: string }> = [
  { id: 'not_declared', label: 'Não informado' },
  { id: 'mei', label: 'MEI' },
  { id: 'simples_nacional', label: 'Simples Nacional' },
  { id: 'lucro_presumido', label: 'Lucro Presumido' },
  { id: 'lucro_real', label: 'Lucro Real' },
]
const REGIME_HINT: Record<TaxRegime, string> = {
  not_declared: 'Sem regime, o imposto fica fora do cálculo e o lucro aparece como indisponível.',
  mei: 'Imposto fixo por mês: deixe a alíquota em 0 e lance o DAS como custo fixo mensal.',
  simples_nacional: 'Use a alíquota efetiva do último DAS (imposto pago ÷ faturamento do mês).',
  lucro_presumido: 'Some PIS, COFINS, ICMS, IRPJ e CSLL sobre a venda.',
  lucro_real: 'Use a carga média sobre a venda dos últimos meses.',
}

const toInput = (value: string | null | undefined) => (value == null ? '' : value.replace('.', ','))
/** "1.234,56", "6,5" ou "6.5" → "1234.56"; vazio → "" (apaga o valor); inválido → null. */
function toApi(value: string): string | null {
  let cleaned = value.replace(/R\$/gi, '').replace(/%/g, '').replace(/\s/g, '')
  if (cleaned.includes(',')) cleaned = cleaned.replace(/\./g, '').replace(',', '.')
  if (cleaned === '') return ''
  return /^\d+(\.\d+)?$/.test(cleaned) ? cleaned : null
}

type ProfilePatch = Partial<Record<keyof CompanyProfile, string | boolean>>

function useProfile() {
  return useQuery({
    queryKey: ['company-profile'],
    queryFn: async () => companyProfileSchema.parse(await api<unknown>('/api/v1/company/profile')),
  })
}

function useSaveProfile() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: ProfilePatch) => api<unknown>('/api/v1/company/profile', { method: 'PUT', body: JSON.stringify(patch) }),
    // Imposto, margem e custos mudam a história, o CPC sugerido e a DRE: tudo é recalculado.
    onSuccess: () => queryClient.invalidateQueries(undefined, { cancelRefetch: false }),
  })
}

function Row({ label, help, children, state }: { label: string; help: ReactNode; children: ReactNode; state?: 'saving' | 'saved' | string | null }) {
  return (
    <div className="st-row">
      <div className="st-row__text">
        <strong>{label}</strong>
        <p>{help}</p>
      </div>
      <div className="st-row__control">
        {children}
        {state === 'saving' && <small className="st-row__state">Salvando…</small>}
        {state === 'saved' && <small className="st-row__state is-ok"><Check size={12} /> Salvo</small>}
        {state && state !== 'saving' && state !== 'saved' && <small className="st-row__state is-error">{state}</small>}
      </div>
    </div>
  )
}

function useFieldState() {
  const [state, setState] = useState<'saving' | 'saved' | string | null>(null)
  useEffect(() => {
    if (state !== 'saved') return
    const timer = window.setTimeout(() => setState(null), 2500)
    return () => window.clearTimeout(timer)
  }, [state])
  return [state, setState] as const
}

function NumberField({ profile, field, label, help, suffix, placeholder }: {
  profile: CompanyProfile; field: keyof CompanyProfile; label: string; help: ReactNode; suffix: string; placeholder: string
}) {
  const save = useSaveProfile()
  const initial = toInput(profile[field] as string | null)
  const [value, setValue] = useState(initial)
  const [state, setState] = useFieldState()
  useEffect(() => setValue(initial), [initial])
  const commit = () => {
    if (value === initial) return
    const parsed = toApi(value)
    if (parsed === null) {
      setState('Número inválido. Ex.: 6,5')
      return
    }
    setState('saving')
    save.mutate({ [field]: parsed }, {
      onSuccess: () => setState('saved'),
      onError: (error) => setState(error instanceof Error ? error.message : 'Não salvou.'),
    })
  }
  return (
    <Row label={label} help={help} state={state}>
      <span className={`st-input ${suffix === 'R$' ? 'is-prefix' : ''}`}>
        {suffix === 'R$' && <em>R$</em>}
        <input inputMode="decimal" value={value} placeholder={placeholder} aria-label={label}
          onChange={(event) => setValue(event.target.value)} onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} />
        {suffix !== 'R$' && <em>{suffix}</em>}
      </span>
    </Row>
  )
}

function ToggleField({ profile, field, label, help }: { profile: CompanyProfile; field: keyof CompanyProfile; label: string; help: ReactNode }) {
  const save = useSaveProfile()
  const checked = Boolean(profile[field])
  const [state, setState] = useFieldState()
  return (
    <Row label={label} help={help} state={state}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`st-switch ${checked ? 'is-on' : ''}`}
        disabled={save.isPending}
        onClick={() => {
          setState('saving')
          save.mutate({ [field]: !checked }, {
            onSuccess: () => setState('saved'),
            onError: (error) => setState(error instanceof Error ? error.message : 'Não salvou.'),
          })
        }}>
        <span />
      </button>
    </Row>
  )
}

function SelectField<T extends string>({ profile, field, label, help, options }: {
  profile: CompanyProfile; field: keyof CompanyProfile; label: string; help: ReactNode; options: Array<{ id: T; label: string }>
}) {
  const save = useSaveProfile()
  const [state, setState] = useFieldState()
  return (
    <Row label={label} help={help} state={state}>
      <select className="st-select" value={String(profile[field])} aria-label={label}
        onChange={(event) => {
          setState('saving')
          save.mutate({ [field]: event.target.value }, {
            onSuccess: () => setState('saved'),
            onError: (error) => setState(error instanceof Error ? error.message : 'Não salvou.'),
          })
        }}>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </Row>
  )
}

function TextField({ profile, field, label, help, maxLength }: { profile: CompanyProfile; field: keyof CompanyProfile; label: string; help: ReactNode; maxLength?: number }) {
  const save = useSaveProfile()
  const initial = String(profile[field] ?? '')
  const [value, setValue] = useState(initial)
  const [state, setState] = useFieldState()
  useEffect(() => setValue(initial), [initial])
  return (
    <Row label={label} help={help} state={state}>
      <span className="st-input"><input value={value} maxLength={maxLength} aria-label={label}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          if (value === initial || !value.trim()) return
          setState('saving')
          save.mutate({ [field]: value.trim() }, {
            onSuccess: () => setState('saved'),
            onError: (error) => setState(error instanceof Error ? error.message : 'Não salvou.'),
          })
        }} /></span>
    </Row>
  )
}

type CpcAccount = {
  account: { acos: string | null; acos_max: string | null; acos_max_declared: string | null; acos_max_suggested: string | null }
  suggestion: { basis: string | null; acos_max: string | null; tacos_max: string | null }
  acos_max_source: string | null
  incrementality_pct: string | null
  incrementality_source: string | null
}

function AdsSection() {
  const queryClient = useQueryClient()
  const cpc = useQuery({ queryKey: ['cpc-control', 'settings'], queryFn: () => api<CpcAccount>('/api/v1/management/cpc') })
  const [acos, setAcos] = useState<string | null>(null)
  const [inc, setInc] = useState<string | null>(null)
  const [acosState, setAcosState] = useFieldState()
  const [incState, setIncState] = useFieldState()
  const saveAcos = useMutation({
    mutationFn: (value: string | null) => api('/api/v1/management/ads-targets', {
      method: 'PUT', body: JSON.stringify({ items: [{ scope: 'conta', scope_key: '__conta__', acos_max_pct: value }] }),
    }),
    onSuccess: async () => { setAcosState('saved'); setAcos(null); await queryClient.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: (error) => setAcosState(error instanceof Error ? error.message : 'Não salvou.'),
  })
  const saveInc = useMutation({
    mutationFn: (value: string | null) => api('/api/v1/management/ads-assumptions', {
      method: 'PUT', body: JSON.stringify({ incrementality_pct: value }),
    }),
    onSuccess: async () => { setIncState('saved'); setInc(null); await queryClient.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: (error) => setIncState(error instanceof Error ? error.message : 'Não salvou.'),
  })
  if (cpc.isLoading) return <Skeleton lines={3} />
  const data = cpc.data
  const declared = data?.account.acos_max_declared ?? null
  const suggested = data?.account.acos_max_suggested ?? null
  const basis = data?.suggestion.basis
  const commit = (raw: string | null, current: string, mutate: (value: string | null) => void, setState: (s: string) => void) => {
    if (raw === null || raw === current) return
    const parsed = toApi(raw)
    if (parsed === null) { setState('Número inválido. Ex.: 8,5'); return }
    setState('saving')
    mutate(parsed === '' ? null : parsed)
  }
  return (
    <>
      <Row label="ACOS máximo da conta" state={acosState}
        help={<>ACOS máximo calculado dos seus dados (contribuição antes de Ads ÷ receita de Ads), usado nas recomendações de CPC e ROAS objetivo. Vazio = usar o sugerido pelos dados
          {suggested ? <> (hoje <b>{toInput(suggested)}%</b>, {basis === 'margem' ? 'pela margem das vendas' : 'referência de eficiência: sem custo do produto não é limite de lucro'})</> : ''}.</>}>
        <span className="st-input"><input inputMode="decimal" aria-label="ACOS máximo da conta" placeholder={suggested ? toInput(suggested) : 'Ex.: 10'}
          value={acos ?? toInput(declared)} onChange={(event) => setAcos(event.target.value)}
          onBlur={() => commit(acos, toInput(declared), (v) => saveAcos.mutate(v), setAcosState)}
          onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} /><em>%</em></span>
      </Row>
      <Row label="Venda vinda de Ads" state={incState}
        help="Parte da receita atribuída que é venda nova (não aconteceria sem o anúncio). 100% é a premissa mais otimista; um teste de pausa mede o real.">
        <span className="st-input"><input inputMode="decimal" aria-label="Venda vinda de Ads" placeholder="100"
          value={inc ?? toInput(data?.incrementality_pct ?? '100')} onChange={(event) => setInc(event.target.value)}
          onBlur={() => commit(inc, toInput(data?.incrementality_pct ?? '100'), (v) => saveInc.mutate(v), setIncState)}
          onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }} /><em>%</em></span>
      </Row>
    </>
  )
}

const TITLES: Record<SettingsSection, { title: string; subtitle: string }> = {
  margem: { title: 'Imposto e margem', subtitle: 'O que sai de cada venda antes do lucro. Mudar a alíquota recalcula os meses anteriores.' },
  custos: { title: 'Custos gerais', subtitle: 'Custos que valem para todo o negócio e como o Ads aparece no resultado.' },
  empresa: { title: 'Empresa', subtitle: 'Moeda e fuso horário usados nos relatórios.' },
  ads: { title: 'Ads', subtitle: 'Limites usados nas recomendações de campanha. Cada mudança vira uma nova versão, com autor e data.' },
  full: { title: 'Envio Full', subtitle: 'Quanto você paga para operar no Full.' },
  flex: { title: 'Envio Flex', subtitle: 'Quanto você paga por entrega no Flex.' },
  importacao: { title: 'Importação', subtitle: 'Pasta de entrada das planilhas do Mercado Livre e o que aconteceu com cada arquivo.' },
  sistema: { title: 'Acesso, backup e lotes', subtitle: 'Quem entra, cópias de segurança e lotes importados (com reversão).' },
}

export function SettingsView({ section, onSection, onNavigate }: {
  section: SettingsSection; onSection: (section: SettingsSection) => void; onNavigate?: (view: string) => void
}) {
  const profile = useProfile()
  const p = profile.data
  const head = TITLES[section]
  return (
    <div className="content st-view">
      <nav className="st-menu" aria-label="Seções das configurações">
        {MENU.map((group) => (
          <div key={group.group} className="st-menu__group">
            <span>{group.group}</span>
            {group.items.map((item) => (
              <button key={item.id} type="button" className={item.id === section ? 'is-active' : ''} aria-current={item.id === section ? 'page' : undefined}
                onClick={() => onSection(item.id)}>
                {item.icon}{item.label}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="st-body">
        <header className="st-head">
          <h1>{head.title}</h1>
          <p>{head.subtitle}</p>
        </header>

        {section === 'sistema' ? <div className="st-embed"><AdminView /></div> : section === 'importacao' ? (
          <>
            <InboxPanel />
            {onNavigate && <p className="st-foot">Para enviar arquivos pelo navegador, use <button type="button" className="link-button" onClick={() => onNavigate('import')}>Importar planilhas</button>.</p>}
          </>
        ) : section === 'ads' ? (
          <section className="st-card"><AdsSection /></section>
        ) : profile.isLoading ? <Skeleton lines={5} /> : profile.isError || !p ? (
          <Callout tone="negative" title="Não foi possível carregar as configurações">{profile.error instanceof Error ? profile.error.message : 'Erro.'}</Callout>
        ) : (
          <section className="st-card">
            {section === 'margem' && <>
              <SelectField profile={p} field="tax_regime" label="Regime tributário" help={REGIME_HINT[p.tax_regime]} options={REGIMES} />
              <NumberField profile={p} field="effective_tax_rate_percent" label="Alíquota efetiva sobre a venda" suffix="%" placeholder="Ex.: 6,5"
                help="Imposto ÷ faturamento. Entra na história do mês, na DRE e no ACOS sugerido. Vazio = não informado (fica indisponível, nunca zero)." />
              <NumberField profile={p} field="min_margin_guardrail_percent" label="Margem mínima a preservar" suffix="%" placeholder="Ex.: 10"
                help="O ACOS máximo sugerido deixa esta margem de fora: o Ads só pode consumir o que passar dela." />
              <NumberField profile={p} field="packaging_cost" label="Embalagem por pedido" suffix="R$" placeholder="Ex.: 1,40"
                help="Valor aplicado hoje nos relatórios e como padrão da Calculadora." />
            </>}
            {section === 'custos' && <>
              <NumberField profile={p} field="monthly_fixed_cost" label="Custo fixo mensal" suffix="R$" placeholder="Ex.: 12.000,00"
                help="Aluguel, salários, sistemas. Não é custo do pedido: entra só no resultado da empresa por mês." />
              <SelectField profile={p} field="dre_competence" label="Competência da DRE" help="O mês em que cada venda entra no relatório. Hoje a planilha de vendas traz a data do pedido; a emissão da nota só vale quando a origem trouxer essa data."
                options={[{ id: 'not_declared', label: 'Não informada' }, { id: 'order_approval', label: 'Aprovação do pedido' }, { id: 'invoice_issuance', label: 'Emissão da nota fiscal' }]} />
              <ToggleField profile={p} field="distribute_ads_cost_to_orders" label="Distribuir custo de Ads nos pedidos" help="Ligado: cada pedido mostra uma estimativa do Ads do dia. Desligado: o Ads fica na DRE e em Publicidade." />
              <ToggleField profile={p} field="separate_advertising_from_profit" label="Separar publicidade do lucro" help="Ligado: publicidade em linha à parte. Desligado: já entra no lucro líquido." />
              <ToggleField profile={p} field="deduct_ads_from_dashboard_profit" label="Descontar Ads do lucro no painel" help="Ligado: o lucro das vendas já sai descontado do Ads do período." />
            </>}
            {section === 'empresa' && <>
              <TextField profile={p} field="currency_code" label="Moeda" maxLength={3} help="Código de 3 letras (BRL). Valores de outra moeda não são somados sem câmbio registrado." />
              <TextField profile={p} field="timezone" label="Fuso horário" help="Define a que dia pertence cada venda perto da meia-noite (ex.: America/Sao_Paulo)." />
              {onNavigate && <p className="st-foot">DRE da empresa e precificação por markup ficam em <button type="button" className="link-button" onClick={() => onNavigate('company-dre')}>Resultado › DRE da empresa</button>.</p>}
            </>}
            {section === 'full' && <>
              <ToggleField profile={p} field="full_outsourced_distribution" label="Usar distribuição terceirizada / Prep Center" help="Aplica a taxa terceirizada no lugar da coleta própria." />
              <NumberField profile={p} field="full_collection_cost_per_m3" label="Custo da coleta por m³" suffix="R$" placeholder="Ex.: 70,00" help="Usado na calculadora e no lucro até a fatura fechar." />
              <NumberField profile={p} field="full_items_per_m3" label="Itens por m³" suffix="un" placeholder="Ex.: 50" help="Usado na calculadora e nos produtos sem medidas." />
              <ToggleField profile={p} field="full_pay_collection_to_warehouse" label="Pagar coleta para galpão" help="Inclui o custo de levar os itens até o galpão do Full." />
            </>}
            {section === 'flex' && <>
              <ToggleField profile={p} field="flex_outsourced_distribution" label="Usar distribuição terceirizada / Prep Center" help="Substitui a transportadora pelo custo terceirizado." />
              <NumberField profile={p} field="flex_carrier_cost" label="Transportadora por entrega" suffix="R$" placeholder="Ex.: 12,99" help="Custo por entrega no Flex." />
            </>}
          </section>
        )}
      </div>
    </div>
  )
}
