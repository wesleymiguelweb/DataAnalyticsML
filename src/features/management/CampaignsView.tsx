import { Fragment, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Eye, Pencil, Rocket, Search, Target, X } from 'lucide-react'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDate, formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { gapText } from '../adjustments/roasGoalModel'
import type { Campaign, CpcData } from './CpcControlView'

const TYPES: Array<{ value: string; label: string; tone: Tone; help: string; icon: typeof Target }> = [
  { value: 'rentabilidade', label: 'Rentabilidade', tone: 'positive', help: 'margem primeiro: ROAS objetivo alto', icon: Target },
  { value: 'crescimento', label: 'Crescimento', tone: 'info', help: 'equilíbrio entre volume e margem', icon: Rocket },
  { value: 'visibilidade', label: 'Visibilidade', tone: 'warning', help: 'exposição: aceita ACOS acima do máximo', icon: Eye },
]

type CampaignName = { name: string; current: string; last_seen: string | null; label: string | null }
type Draft = {
  display_name: string
  brand: string
  campaign_type: string
  acos_max_pct: string
  previous_names: string[]
}

const num = (value: string | null | undefined, places = 0) => formatDecimal(value ?? null, places) ?? '—'
const toInput = (value: string | null | undefined) => (value == null ? '' : value.replace('.', ','))

function monthRange(month: string): string {
  const [year, mon] = month.split('-').map(Number)
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  return `01/${String(mon).padStart(2, '0')}/${year} a ${last}/${String(mon).padStart(2, '0')}/${year}`
}

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

function draftOf(row: Campaign): Draft {
  return {
    display_name: row.display_name ?? '',
    brand: row.brand ?? '',
    campaign_type: row.campaign_type_source === 'informado' ? row.campaign_type ?? '' : '',
    acos_max_pct: row.acos_max_source === 'campanha' ? toInput(row.acos_max_declared ?? row.acos_max) : '',
    previous_names: row.previous_names ?? [],
  }
}

/**
 * Publicidade campanha por campanha, no formato da Cargoos: quanto foi investido, quanto voltou, como as
 * campanhas se dividem por tipo, ACOS e TACOS reais contra o sugerido pelos dados, funil e a tabela de
 * campanhas. Cada campanha pode ter nome no app, marca, tipo, ACOS próprio e os nomes que já teve no
 * Mercado Ads (o histórico com o nome antigo passa a contar como ela). Nada muda no Mercado Livre.
 */
export function CampaignsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)

  const query = useQuery({
    queryKey: ['cpc-control', month, null, null],
    queryFn: () => api<CpcData>(`/api/v1/management/cpc${month ? `?month=${month}` : ''}`),
  })
  const names = useQuery({
    queryKey: ['campaign-names'],
    queryFn: () => api<{ items: CampaignName[] }>('/api/v1/management/campaigns/names'),
    enabled: editing !== null,
  })

  const save = useMutation({
    mutationFn: ({ row, next }: { row: Campaign; next: Draft }) => {
      const before = draftOf(row)
      const body: Record<string, unknown> = { campaign: row.campaign }
      if (next.display_name.trim() !== before.display_name) body.display_name = next.display_name.trim() || null
      if (next.brand.trim() !== before.brand) body.brand = next.brand.trim() || null
      if (next.campaign_type !== before.campaign_type) body.campaign_type = next.campaign_type || null
      if (next.acos_max_pct.trim() !== before.acos_max_pct) body.acos_max_pct = next.acos_max_pct.trim().replace(',', '.') || null
      if ([...next.previous_names].sort().join('|') !== [...before.previous_names].sort().join('|')) body.previous_names = next.previous_names
      return api<{ campaign: string; changed: string[] }>('/api/v1/management/campaigns/settings', { method: 'PUT', body: JSON.stringify(body) })
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['cpc-control'] }, { cancelRefetch: false })
      setEditing(null)
      setDraft(null)
      setMessage({ tone: 'positive', text: result.changed.length ? `Campanha atualizada (${result.changed.join(', ')}). A versão anterior fica no histórico.` : 'Nada mudou.' })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  const data = query.data
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const list = data?.campaigns ?? []
    if (!needle) return list
    return list.filter((row) => `${row.campaign} ${row.display_name ?? ''} ${row.brand ?? ''} ${(row.previous_names ?? []).join(' ')}`.toLowerCase().includes(needle))
  }, [data, search])

  if (query.isLoading) return <div className="content"><Skeleton lines={8} /></div>
  if (query.isError || !data) {
    return <div className="content"><Callout tone="negative" title="Não foi possível ler as campanhas">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout></div>
  }
  const activeMonth = month ?? data.month
  const a = data.account
  const sug = data.suggestion
  const byType = data.by_type ?? []
  const active = byType.length > 0 ? byType.reduce((total, t) => total + t.active, 0) : data.campaigns.filter((row) => row.status === 'Ativa').length
  const brandOptions = Array.from(new Set(data.campaigns.map((row) => row.brand).filter((b): b is string => Boolean(b)))).sort()

  const openEditor = (row: Campaign) => {
    setMessage(null)
    setEditing(row.campaign)
    setDraft(draftOf(row))
  }

  return (
    <div className="content ab cmp">
      <header className="ab-head">
        <div>
          <h2>Campanhas — {monthLabel(activeMonth)}</h2>
          <p>Quanto o anúncio come do seu resultado, campanha por campanha. Dê o nome que quiser a cada campanha e junte o histórico de campanhas renomeadas no Mercado Ads.</p>
          <p className="cmp-period">
            Período desta tela: {monthRange(activeMonth)}, pelo relatório de anúncios patrocinados. O seletor de período do topo não muda esta tela; o painel do Mercado Ads costuma mostrar os últimos 30 dias, por isso os números não batem com ele.
            {data.config_as_of && <> Orçamento e ROAS objetivo: configuração exportada até {formatDate(data.config_as_of)}.</>}
          </p>
        </div>
        <label className="ab-month">
          Mês
          <input type="month" value={activeMonth} onChange={(event) => { setMonth(event.target.value || null); setEditing(null) }} />
        </label>
      </header>

      <section className="cmp-cards" aria-label="Resumo de publicidade">
        <article className="cmp-card">
          <h3>Investido em Ads</h3>
          <strong>{formatMoney(a.spend)}</strong>
          <small>{num(a.clicks)} cliques · CPC {formatMoney(a.cpc)}</small>
        </article>
        <article className="cmp-card">
          <h3>Vendas por Ads</h3>
          <strong>{formatMoney(a.attributed_revenue)}</strong>
          <small>{num(a.orders)} vendas atribuídas{sug?.attributed_share_pct ? ` · ${num(sug.attributed_share_pct, 1)}% do faturamento` : ''}</small>
        </article>
        <article className="cmp-card cmp-card--types">
          <h3>Campanhas ativas <span>{active}</span></h3>
          {byType.length === 0 && <small>de {data.campaigns.length} com gasto no mês; o relatório não traz o tipo.</small>}
          {byType.length > 0 && <table>
            <thead><tr><th>Tipo</th><th className="num">Ativas</th><th className="num">Vendas</th><th className="num" title="% da receita atribuída">% fat.</th></tr></thead>
            <tbody>
              {byType.map((t) => {
                const meta = TYPES.find((x) => x.value === t.type)
                const Icon = meta?.icon
                return (
                  <tr key={t.type}>
                    <td>{Icon && <Icon size={13} aria-hidden />} {t.label}</td>
                    <td className="num">{t.active}</td>
                    <td className="num">{num(t.orders)}</td>
                    <td className="num">{num(t.revenue_share_pct)}%</td>
                  </tr>
                )
              })}
            </tbody>
          </table>}
        </article>
        <article className="cmp-card">
          <h3>Retorno sobre Ads (ROAS)</h3>
          <strong>{num(a.roas, 2)}</strong>
          {data.roas_goal?.objective && <small>{gapText(data.roas_goal.gap_pct, 1)} de {num(data.roas_goal.objective, 2)}</small>}
          <table className="cmp-card__metrics">
            <thead><tr><th>Métrica</th><th className="num">Atual</th><th className="num">Máx. sugerido</th></tr></thead>
            <tbody>
              <tr><td>ACOS</td><td className="num">{formatPercent(a.acos, { decimals: 2 })}</td><td className="num">{sug?.acos_max ? formatPercent(sug.acos_max, { decimals: 2 }) : '—'}</td></tr>
              <tr><td>TACOS</td><td className="num">{formatPercent(sug?.tacos_real ?? null, { decimals: 2 })}</td><td className="num">{sug?.tacos_max ? formatPercent(sug.tacos_max, { decimals: 2 }) : '—'}</td></tr>
            </tbody>
          </table>
          <small>{sug?.basis === 'margem' ? 'Sugerido pela margem.' : sug?.basis === 'eficiencia' ? 'Referência de eficiência: falta custo do produto.' : ''}</small>
        </article>
        <article className="cmp-card cmp-card--funnel">
          <h3>Funil de conversão</h3>
          <ol>
            <li><span>Impressões</span><strong>{num(a.impressions)}</strong></li>
            <li><span>Cliques</span><strong>{num(a.clicks)}</strong></li>
            <li><span>Vendas</span><strong>{num(a.orders)}</strong></li>
          </ol>
          <small>Cliques por impressão {formatPercent(a.ctr, { decimals: 2 })} · vendas por clique {formatPercent(a.cvr, { decimals: 2 })} · vendas por impressão {formatPercent(a.sales_per_impression ?? null, { decimals: 3 })}</small>
        </article>
      </section>

      {sug?.basis !== 'margem' && sug?.explanation && (
        <Callout tone="warning" title="ACOS e TACOS sugeridos ainda não são pelo lucro">
          {sug.explanation}
          {onNavigate && <> <button type="button" className="link-button" onClick={() => onNavigate('costs')}>Importar custo do produto</button></>}
        </Callout>
      )}
      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Salvo' : 'Não salvo'}>{message.text}</Callout>}

      <section className="mv-card">
        <div className="ab-toolbar">
          <h3 className="cmp-title">Campanhas <span>{data.campaigns.length}</span></h3>
          <label className="cmp-search">
            <Search size={14} aria-hidden />
            <input type="search" placeholder="Buscar campanha, marca ou nome antigo" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Buscar campanha" />
          </label>
        </div>
        {(data.campaigns_outside_month ?? []).length > 0 && (
          <p className="cmp-outside">
            Fora desta tabela: {(data.campaigns_outside_month ?? []).map((c) => `${c.campaign} (nos relatórios semanais desde ${formatDate(c.first_day)})`).join('; ')}. Não têm gasto no relatório de anúncios deste mês; aparecem no mês em que você importar o relatório de anúncios patrocinados correspondente.
          </p>
        )}
        <div className="table-wrap">
          <table className="mv-table ab-table cmp-table" aria-label="Campanhas do mês">
            <thead>
              <tr>
                <th>Nome da campanha</th>
                <th>Status</th>
                <th>Tipo</th>
                <th className="num" title="Vendas por publicidade (diretas + indiretas) do relatório do Mercado Ads. O relatório conta unidades vendidas, não pedidos.">Vendas</th>
                <th className="num">Investido</th>
                <th className="num">Faturado</th>
                <th className="num" title={data.rules.surplus}>Sobra após Ads</th>
                <th className="num">ROAS</th>
                <th className="num">ACOS · máx.</th>
                <th className="num">Conversão</th>
                <th aria-label="Editar" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const type = TYPES.find((t) => t.value === row.campaign_type)
                const paused = String(row.status ?? '').toLowerCase().startsWith('paus')
                const isEditing = editing === row.campaign && draft !== null
                const surplus = row.surplus_after_ads_est
                return (
                  <Fragment key={row.campaign}>
                    <tr className={isEditing ? 'is-edited' : undefined}>
                      <td>
                        <strong>{row.display_name ?? row.campaign}</strong>
                        <small>
                          {row.display_name ? `Mercado Ads: ${row.campaign}` : row.brand ? `Marca: ${row.brand}` : 'sem marca da campanha'}
                          {row.previous_names?.length ? ` · antes: ${row.previous_names.join(', ')}` : ''}
                        </small>
                      </td>
                      <td><StatusPill tone={paused ? 'neutral' : 'positive'}>{row.status ?? '—'}</StatusPill></td>
                      <td>
                        {type ? <StatusPill tone={type.tone}>{type.label}</StatusPill> : '—'}
                        <small>{row.campaign_type_source === 'informado' ? 'informado' : row.suggested_type ? 'sugerido' : ''}</small>
                      </td>
                      <td className="num">{num(row.orders)}</td>
                      <td className="num">{formatMoney(row.spend)}</td>
                      <td className="num">{formatMoney(row.attributed_revenue)}</td>
                      <td className={`num ${surplus && Number(surplus) < 0 ? 'mv-neg' : ''}`}>
                        {surplus ? formatMoney(surplus) : '—'}
                        <small>{surplus ? 'estimada' : 'sem custo do produto'}</small>
                      </td>
                      <td className="num">{num(row.roas, 2)}{row.roas_gap_pct && <small title={`ROAS objetivo ${num(row.roas_target, 2)}`}>{gapText(row.roas_gap_pct)}</small>}</td>
                      <td className="num">
                        {formatPercent(row.acos, { decimals: 2 })}
                        <small>{row.acos_max ? formatPercent(row.acos_max, { decimals: 2 }) : '—'}{row.acos_max_source?.startsWith('sugerido') ? ' sug.' : ''}</small>
                      </td>
                      <td className="num">{formatPercent(row.cvr, { decimals: 2 })}</td>
                      <td>
                        <button type="button" className="icon-button cmp-edit" onClick={() => (isEditing ? setEditing(null) : openEditor(row))}
                          aria-label={`${isEditing ? 'Fechar' : 'Editar'} ${row.display_name ?? row.campaign}`} title="Nome, marca, tipo, ACOS e nomes anteriores">
                          {isEditing ? <X size={14} /> : <Pencil size={14} />}
                        </button>
                      </td>
                    </tr>
                    {isEditing && draft && (
                      <tr className="bb-detail">
                        <td colSpan={11}>
                          <form className="cmp-editor" onSubmit={(event) => { event.preventDefault(); save.mutate({ row, next: draft }) }}>
                            <label>
                              Nome no app
                              <input value={draft.display_name} maxLength={120} placeholder={row.campaign}
                                onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} />
                              <small>Só muda aqui. No Mercado Ads continua "{row.campaign}".</small>
                            </label>
                            <label>
                              Marca da campanha
                              <input value={draft.brand} list="cmp-brands" maxLength={80} placeholder="várias marcas"
                                onChange={(event) => setDraft({ ...draft, brand: event.target.value })} />
                              <datalist id="cmp-brands">{brandOptions.map((b) => <option key={b} value={b} />)}</datalist>
                              <small>Vazio = cada anúncio conta para a própria marca (campanha com várias marcas).</small>
                            </label>
                            <label>
                              Tipo
                              <select value={draft.campaign_type} onChange={(event) => setDraft({ ...draft, campaign_type: event.target.value })}>
                                <option value="">{row.suggested_type ? `Sugerido: ${TYPES.find((t) => t.value === row.suggested_type)?.label}` : 'Não informado'}</option>
                                {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label} — {t.help}</option>)}
                              </select>
                            </label>
                            <label>
                              ACOS máximo próprio (%)
                              <input inputMode="decimal" value={draft.acos_max_pct}
                                placeholder={row.acos_max_suggested ? `sugerido ${toInput(row.acos_max_suggested)}` : 'usa o da conta'}
                                onChange={(event) => setDraft({ ...draft, acos_max_pct: event.target.value })} />
                              <small>Vazio = usa o da conta ou o sugerido pelos dados.</small>
                            </label>
                            <fieldset>
                              <legend>Nomes que esta campanha já teve no Mercado Ads</legend>
                              {names.isLoading && <small>Carregando nomes…</small>}
                              {names.data && (
                                <div className="cmp-previous">
                                  {names.data.items
                                    .filter((item) => item.name !== row.campaign && (item.current === item.name || item.current === row.campaign))
                                    .map((item) => (
                                      <label key={item.name} className="cmp-check">
                                        <input type="checkbox" checked={draft.previous_names.includes(item.name)}
                                          onChange={(event) => setDraft({
                                            ...draft,
                                            previous_names: event.target.checked
                                              ? [...draft.previous_names, item.name]
                                              : draft.previous_names.filter((n) => n !== item.name),
                                          })} />
                                        <span>{item.name}{item.last_seen ? <small> até {item.last_seen.slice(8, 10)}/{item.last_seen.slice(5, 7)}/{item.last_seen.slice(0, 4)}</small> : null}</span>
                                      </label>
                                    ))}
                                </div>
                              )}
                              <small>Marque só se for a mesma campanha renomeada: o gasto e as vendas do nome antigo passam a contar como esta em todas as telas. O arquivo importado não muda e dá para desmarcar.</small>
                            </fieldset>
                            <div className="cmp-editor__actions">
                              <button type="submit" className="primary-button" disabled={save.isPending}>{save.isPending ? 'Salvando…' : 'Salvar campanha'}</button>
                              <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="mv-muted">
          {data.rules.campaign_type} {data.rules.surplus} Receita atribuída inclui vendas indiretas.
          {onNavigate && <> Ajuste de ROAS objetivo e orçamento em <button type="button" className="link-button" onClick={() => onNavigate('ads-cpc')}>CPC e ROAS objetivo</button>.</>}
        </p>
      </section>
    </div>
  )
}
