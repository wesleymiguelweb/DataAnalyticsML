import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout } from '../../design-system/primitives'
import { allocationRecommendationSchema } from './recommendationSchema'

type Props = {
  workspaceId: string
  profileId: string
  poolId?: string
  currency: string
}

const VERDICT_LABELS: Record<string, string> = {
  scale: 'Escalar',
  maintain: 'Manter',
  reduce_or_pause: 'Reduzir/pausar',
  insufficient_data: 'Sem dados',
}

const BASIS_LABELS: Record<string, string> = {
  contribution_after_ads: 'contribuição pós-Ads',
  contribution_before_ads_minus_spend: 'pré-Ads − gasto (estimado)',
  media_gross_not_profit: 'receita atribuída − gasto (não é lucro)',
  insufficient_data: 'sem base',
}

function toDecimalString(text: string): string {
  const cleaned = text.replace(/R\$/gi, '').replace(/\s/g, '')
  if (cleaned.includes('.') && cleaned.includes(',')) return cleaned.replace(/\./g, '').replace(',', '.')
  if (cleaned.includes(',')) return cleaned.replace(',', '.')
  return cleaned || '0'
}

export function AllocationRecommendation({ workspaceId, profileId, poolId, currency }: Props) {
  const [envelopeText, setEnvelopeText] = useState('3000,00')
  const [reserveText, setReserveText] = useState('10')

  const query = useQuery({
    queryKey: ['budget-recommendation', workspaceId, profileId, poolId ?? '', envelopeText, reserveText, currency],
    enabled: Boolean(workspaceId && profileId),
    queryFn: async () => {
      const params = new URLSearchParams({
        workspace_id: workspaceId,
        profile_id: profileId,
        envelope_amount: toDecimalString(envelopeText),
        currency_code: currency,
        test_reserve_percent: toDecimalString(reserveText),
      })
      if (poolId) params.set('pool_id', poolId)
      return allocationRecommendationSchema.parse(
        await api<unknown>(`/api/v1/advertising/budgets/recommendation?${params.toString()}`),
      )
    },
  })

  const data = query.data
  const money = (value: string | null | undefined) => formatMoney(value ?? null, currency)

  return (
    <section className="budget-manager-panel panel" aria-label="Alocação recomendada de Ads">
      <div className="budget-manager-heading">
        <div>
          <h3>Como alocar seus Ads</h3>
          <p>Sugestão calculada no servidor a partir do gasto, da receita atribuída e da contribuição já registrada. Nenhuma campanha externa é alterada.</p>
        </div>
      </div>

      <div className="budget-manager-form">
        <label><span>Verba total para Ads</span><input inputMode="decimal" value={envelopeText} onChange={(e) => setEnvelopeText(e.target.value)} aria-label="Verba total para Ads" /></label>
        <label><span>Reserva de teste (%)</span><input inputMode="decimal" value={reserveText} onChange={(e) => setReserveText(e.target.value)} aria-label="Reserva de teste em percentual" /></label>
      </div>

      {query.isLoading && <p className="budget-manager-note">Calculando a alocação com os dados atuais…</p>}
      {query.isError && (
        <Callout tone="negative" title="Não foi possível calcular a alocação">
          {query.error instanceof Error ? query.error.message : 'Falha desconhecida.'}
        </Callout>
      )}

      {data && (
        <>
          <div className="budget-manager-metrics">
            <span>Verba <strong>{money(data.envelope_amount)}</strong></span>
            <span>Reserva de teste <strong>{money(data.test_reserve_amount)}</strong></span>
            <span>Para alocar <strong>{money(data.distributable_amount)}</strong></span>
            <span>Campanhas com base <strong>{data.campaigns_eligible} de {data.campaigns_considered}</strong></span>
          </div>

          {data.items.length === 0 ? (
            <Callout tone="warning" title="Sem campanhas com dados">
              Nenhuma campanha com gasto/receita ou contribuição foi encontrada neste workspace/perfil. Importe o relatório de Product Ads ou cadastre análises para receber uma sugestão.
            </Callout>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Campanha</th><th>Gasto atual</th><th>Receita atribuída</th><th>ACOS</th><th>ROAS</th>
                    <th>Base da sugestão</th><th>Alocado hoje</th><th>Sugerido</th><th>Variação</th><th>Veredito</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={`${item.campaign_id ?? item.campaign_name ?? 'campanha'}`}>
                      <td>{item.campaign_name ?? item.campaign_id ?? '—'}<small> · {item.origin ?? 'sem origem'}</small></td>
                      <td>{money(item.current_spend)}</td>
                      <td>{money(item.attributed_revenue)}</td>
                      <td>{formatPercent(item.acos_percent, { decimals: 2 })}</td>
                      <td>{formatMultiple(item.roas)}</td>
                      <td>{BASIS_LABELS[item.score_basis] ?? item.score_basis}: {money(item.score)}</td>
                      <td>{item.current_allocated == null ? '—' : money(item.current_allocated)}</td>
                      <td><strong>{money(item.suggested_amount)}</strong></td>
                      <td>{item.suggested_delta_vs_allocated == null ? '—' : money(item.suggested_delta_vs_allocated)}</td>
                      <td>{VERDICT_LABELS[item.verdict] ?? item.verdict}<small> · {item.action}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="budget-manager-note">
            Acompanhamento: use “Gasto efetivo registrado”, o saldo e o ritmo (pacing) acima para conferir quanto da verba já foi consumida;
            o ledger abaixo guarda cada movimento. A reserva de teste fica fora das campanhas até haver base para alocar.
          </p>
        </>
      )}
    </section>
  )
}
