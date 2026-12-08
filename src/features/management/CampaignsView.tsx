import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { Callout, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { api } from '../../lib/api'
import { formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import type { Campaign, CpcData } from './CpcControlView'

const TYPES: Array<{ value: string; label: string; tone: Tone; help: string }> = [
  { value: 'rentabilidade', label: 'Rentabilidade', tone: 'positive', help: 'margem primeiro: ROAS objetivo alto' },
  { value: 'crescimento', label: 'Crescimento', tone: 'info', help: 'equilíbrio entre volume e margem' },
  { value: 'visibilidade', label: 'Visibilidade', tone: 'warning', help: 'exposição: aceita ACOS acima do máximo' },
]
const NONE = ''

const num = (value: string | null | undefined, places = 0) => formatDecimal(value ?? null, places) ?? '—'

function monthLabel(month: string): string {
  const names = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  return `${names[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}`
}

/**
 * Campanhas por tipo, no formato da tela de Publicidade da Cargoos: cartões por tipo (rentabilidade,
 * crescimento, visibilidade) e a tabela de campanhas. O relatório exportado do Mercado Ads não traz o
 * tipo: ele é informado aqui ou sugerido pelo ROAS objetivo contra o ACOS máximo (marcado como sugerido).
 */
export function CampaignsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const queryClient = useQueryClient()
  const [month, setMonth] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ tone: 'positive' | 'negative'; text: string } | null>(null)

  const query = useQuery({
    queryKey: ['cpc-control', month, null, null],
    queryFn: () => api<CpcData>(`/api/v1/management/cpc${month ? `?month=${month}` : ''}`),
  })
  const save = useMutation({
    mutationFn: () => api<{ saved: number }>('/api/v1/management/campaign-types', {
      method: 'PUT',
      body: JSON.stringify({ items: Object.entries(drafts).map(([campaign, type]) => ({ campaign, campaign_type: type || null })) }),
    }),
    onSuccess: async (result) => {
      setDrafts({})
      setMessage({ tone: 'positive', text: `Tipo salvo em ${result.saved} campanha(s).` })
      await queryClient.invalidateQueries({ queryKey: ['cpc-control'] })
    },
    onError: (err: Error) => setMessage({ tone: 'negative', text: err.message }),
  })

  if (query.isLoading) return <div className="content"><Skeleton lines={8} /></div>
  if (query.isError || !query.data) {
    return <div className="content"><Callout tone="negative" title="Não foi possível ler as campanhas">{(query.error as Error | null)?.message ?? 'Erro.'}</Callout></div>
  }
  const data = query.data
  const activeMonth = month ?? data.month
  const byType = data.by_type ?? []
  const changed = Object.keys(drafts).length
  const typeOf = (row: Campaign) => drafts[row.campaign] ?? (row.campaign_type_source === 'informado' ? row.campaign_type ?? NONE : NONE)

  return (
    <div className="content ab cmp">
      <header className="ab-head">
        <div>
          <h2>Campanhas — {monthLabel(activeMonth)}</h2>
          <p>
            Quanto cada tipo de campanha investiu e trouxe de receita atribuída. O relatório do Mercado Ads não traz o tipo:
            informe o que está no Mercado Ads; sem isso, o app sugere pelo ROAS objetivo.
          </p>
        </div>
        <label className="ab-month">
          Mês
          <input type="month" value={activeMonth} onChange={(event) => { setMonth(event.target.value || null); setDrafts({}) }} />
        </label>
      </header>

      <section className="cmp-types" aria-label="Resumo por tipo de campanha">
        {byType.map((t) => {
          const meta = TYPES.find((x) => x.value === t.type)
          return (
            <article key={t.type} className={`cmp-type cmp-type--${t.type}`}>
              <header>
                <StatusPill tone={meta?.tone ?? 'neutral'}>{t.label}</StatusPill>
                <small>{t.active} ativa(s) de {t.campaigns}</small>
              </header>
              <dl>
                <div><dt>Investido</dt><dd>{formatMoney(t.spend)}</dd><small>{num(t.spend_share_pct)}% do total</small></div>
                <div><dt>Receita atribuída</dt><dd>{formatMoney(t.attributed_revenue)}</dd><small>{num(t.revenue_share_pct)}% do total</small></div>
                <div><dt>ROAS · ACOS</dt><dd>{num(t.roas, 2)}</dd><small>{formatPercent(t.acos, { decimals: 2 })}</small></div>
                <div><dt>Vendas · CPC</dt><dd>{num(t.orders)}</dd><small>{formatMoney(t.cpc)}</small></div>
              </dl>
            </article>
          )
        })}
      </section>

      {message && <Callout tone={message.tone} title={message.tone === 'positive' ? 'Salvo' : 'Não salvo'}>{message.text}</Callout>}

      <section className="mv-card">
        <div className="ab-toolbar">
          <p className="mv-muted cmp-legend">
            {TYPES.map((t) => <span key={t.value}><b>{t.label}:</b> {t.help}. </span>)}
          </p>
          <button type="button" className="primary-button" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
            <Save size={14} /> {save.isPending ? 'Salvando…' : `Salvar tipos${changed ? ` (${changed})` : ''}`}
          </button>
        </div>
        <div className="table-wrap">
          <table className="mv-table ab-table cmp-table">
            <thead>
              <tr>
                <th>Campanha</th>
                <th>Tipo</th>
                <th className="num">Orçamento/dia · ROAS objetivo</th>
                <th className="num">Vendas</th>
                <th className="num">Investido</th>
                <th className="num">Receita atribuída</th>
                <th className="num">ROAS</th>
                <th className="num">ACOS</th>
                <th className="num">Conversão</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((row) => (
                <tr key={row.campaign} className={drafts[row.campaign] !== undefined ? 'is-edited' : ''}>
                  <td><strong>{row.campaign}</strong><small>{row.status ?? 'status não informado'}</small></td>
                  <td>
                    <select value={typeOf(row)} aria-label={`Tipo de ${row.campaign}`}
                      onChange={(event) => setDrafts((current) => ({ ...current, [row.campaign]: event.target.value }))}>
                      <option value={NONE}>{row.suggested_type ? `Sugerido: ${TYPES.find((t) => t.value === row.suggested_type)?.label}` : 'Não informado'}</option>
                      {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </select>
                    <small>{row.campaign_type_source === 'informado' ? 'informado por você' : row.suggested_type ? 'sugerido pelo ROAS objetivo' : 'defina o ACOS máximo para sugerir'}</small>
                  </td>
                  <td className="num">{formatMoney(row.daily_budget)}<small>ROAS objetivo {num(row.roas_target, 1)}</small></td>
                  <td className="num">{num(row.orders)}</td>
                  <td className="num">{formatMoney(row.spend)}</td>
                  <td className="num">{formatMoney(row.attributed_revenue)}</td>
                  <td className="num">{num(row.roas, 2)}</td>
                  <td className="num">{formatPercent(row.acos, { decimals: 2 })}</td>
                  <td className="num">{formatPercent(row.cvr, { decimals: 2 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mv-muted">
          {data.rules.campaign_type} Receita atribuída inclui vendas indiretas e não é lucro: lucro por campanha aparece quando houver custo do produto.
          {onNavigate && <> O ajuste de ROAS objetivo e orçamento de cada campanha está em <button type="button" className="link-button" onClick={() => onNavigate('ads-cpc')}>CPC e ROAS objetivo</button>.</>}
        </p>
      </section>
    </div>
  )
}
