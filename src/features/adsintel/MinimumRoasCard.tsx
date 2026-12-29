import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout, StatusPill } from '../../design-system/primitives'
import { parseMoneyInput } from '../management/budgetStatus'
import { minimumRoasResultSchema, parseWith, type MinimumRoasResult } from './schema'

const INPUT =
  'h-9 w-full rounded-sm border border-line-strong bg-surface px-2 font-sans text-sm text-ink'
const LABEL = 'text-xs font-semibold text-muted'

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string
  value: string
  onChange: (text: string) => void
  placeholder: string
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={LABEL}>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        className={INPUT}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-surface-subtle px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 text-base font-bold text-ink">{value}</dd>
    </div>
  )
}

/**
 * ROAS mínimo por venda atribuída deste anúncio: preço e custos digitados
 * (cenário) viram contribuição pré-Ads e ROAS mínimo no servidor; a tela só
 * apresenta e compara com o ROAS real do relatório. Valor vazio fica
 * indisponível — nunca vira zero; `0,00` digitado é premissa explícita.
 */
export function MinimumRoasCard({
  initialSalePrice,
  actualRoas,
}: {
  /** Ticket médio atribuído do anúncio no relatório, como preço inicial editável. */
  initialSalePrice?: string | null
  /** ROAS apurado do anúncio no relatório (texto decimal), só para comparar. */
  actualRoas?: string | null
}) {
  const [priceText, setPriceText] = useState(() => (initialSalePrice ? initialSalePrice.replace('.', ',') : ''))
  const [costText, setCostText] = useState('')
  const [commissionText, setCommissionText] = useState('')
  const [freightText, setFreightText] = useState('')
  const [taxText, setTaxText] = useState('')
  const [otherText, setOtherText] = useState('')
  const [profitText, setProfitText] = useState('')
  const [result, setResult] = useState<MinimumRoasResult | null>(null)
  const [calcError, setCalcError] = useState('')

  const mutation = useMutation({
    mutationFn: async (payload: Record<string, string | null>) => {
      const response = await api<unknown>('/api/v1/management/ads-minimum-roas', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      return parseWith(minimumRoasResultSchema, response, 'o ROAS mínimo')
    },
    onSuccess: (payload) => {
      setResult(payload)
      setCalcError('')
    },
    onError: (error) => setCalcError(error instanceof Error ? error.message : 'Não foi possível calcular.'),
  })

  useEffect(() => {
    const parsed = {
      sale_price: parseMoneyInput(priceText),
      product_cost: parseMoneyInput(costText),
      commission_percent: parseMoneyInput(commissionText),
      freight_cost: parseMoneyInput(freightText),
      tax_percent: parseMoneyInput(taxText),
      other_costs: parseMoneyInput(otherText),
      desired_profit_percent: parseMoneyInput(profitText),
    }
    if (Object.values(parsed).includes('invalid')) return
    const timer = window.setTimeout(() => mutation.mutate({ ...parsed, actual_roas: actualRoas ?? null }), 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceText, costText, commissionText, freightText, taxText, otherText, profitText, actualRoas])

  const hasInvalid = [priceText, costText, commissionText, freightText, taxText, otherText, profitText]
    .some((text) => parseMoneyInput(text) === 'invalid')
  const currency = result?.currency_code ?? 'BRL'
  const r = result?.results
  const verdict = result?.verdict_vs_actual ?? 'unavailable'
  const target = result?.target

  return (
    <section aria-label="ROAS mínimo deste anúncio" className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div>
        <h4 className="m-0 text-sm font-bold text-ink">ROAS mínimo deste anúncio</h4>
        <p className="m-0 mt-1 text-xs leading-normal text-muted">
          Digite preço e custos por venda: o que sobra antes dos Ads é a contribuição; ROAS mínimo = preço ÷
          contribuição. Abaixo dele, neste cenário, a venda atribuída não cobre os custos. O cálculo roda no
          servidor; nada é alterado no Mercado Livre.
        </p>
        {actualRoas != null && (
          <p className="m-0 mt-1 text-xs text-muted">
            ROAS real no relatório: <strong className="text-ink">{formatMultiple(actualRoas)}</strong>
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        <Field label="Preço de venda (R$)" value={priceText} onChange={setPriceText} placeholder="Ex.: 100,00" />
        <Field label="Custo do produto (R$)" value={costText} onChange={setCostText} placeholder="CMV por unidade" />
        <Field label="Comissão (%)" value={commissionText} onChange={setCommissionText} placeholder="Ex.: 12" />
        <Field label="Frete/envio por venda (R$)" value={freightText} onChange={setFreightText} placeholder="Informe o frete" />
        <Field label="Imposto (%)" value={taxText} onChange={setTaxText} placeholder="Ex.: 10" />
        <Field label="Outros custos por venda (R$)" value={otherText} onChange={setOtherText} placeholder="0,00 se não houver" />
        <Field label="Lucro desejado (%), opcional" value={profitText} onChange={setProfitText} placeholder="Ex.: 10" />
      </div>
      {initialSalePrice != null && (
        <p className="m-0 text-xs text-muted">
          Preço pré-preenchido com o ticket médio atribuído deste anúncio no relatório; ajuste se o preço atual for outro.
        </p>
      )}

      {hasInvalid && (
        <Callout tone="warning" title="Confira os valores digitados">
          Use números com até duas casas decimais (ex.: 100,00 ou 12,5).
        </Callout>
      )}
      {calcError && (
        <Callout tone="negative" title="Não foi possível calcular">
          {calcError}
        </Callout>
      )}

      {result == null && !hasInvalid && !calcError && (
        <p className="m-0 text-xs text-muted">Informe preço e custos para calcular o ROAS mínimo.</p>
      )}

      {result && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <span className="block text-xs font-semibold tracking-wide text-faint uppercase">ROAS mínimo</span>
              <strong className="text-2xl font-bold text-ink">
                {result.minimum_roas_status === 'no_space' ? 'Sem espaço' : formatMultiple(r?.minimum_roas)}
              </strong>
            </div>
            {verdict === 'above_minimum' && <StatusPill tone="positive">Acima do mínimo</StatusPill>}
            {verdict === 'at_minimum' && <StatusPill tone="warning">No mínimo</StatusPill>}
            {verdict === 'below_minimum' && <StatusPill tone="negative">Abaixo do mínimo</StatusPill>}
          </div>

          <dl className="m-0 grid grid-cols-2 gap-2 md:grid-cols-4">
            <Fact label="Contribuição antes dos Ads" value={formatMoney(r?.contribution_before_ads, currency)} />
            <Fact label="Margem antes dos Ads" value={formatPercent(r?.margin_before_ads_percent, { decimals: 2 })} />
            <Fact label="ACOS máximo" value={formatPercent(r?.break_even_acos_percent, { decimals: 2 })} />
            <Fact label="Gasto máximo por venda" value={formatMoney(r?.max_spend_per_sale, currency)} />
            {target?.start_roas && <Fact label="ROAS objetivo para começar" value={`${formatMultiple(target.start_roas.from)} a ${formatMultiple(target.start_roas.to)}`} />}
          </dl>

          {target && (target.status !== 'unavailable' || target.result_per_sale !== null) && (
            <dl className="m-0 grid grid-cols-2 gap-2 md:grid-cols-4">
              {target.status !== 'unavailable' && (
                <>
                  <Fact label="ACOS alvo" value={formatPercent(target.acos_percent, { decimals: 2 })} />
                  <Fact label="ROAS objetivo" value={target.status === 'target_above_margin' ? 'Meta maior que a margem' : formatMultiple(target.roas)} />
                </>
              )}
              {target.result_per_sale !== null && (
                <>
                  <Fact label="Sobra por venda depois dos Ads" value={formatMoney(target.result_per_sale, currency)} />
                  <Fact label="Situação" value={{ loss: 'Prejuízo', limit: 'No limite', profit: 'Lucro', unavailable: '—' }[target.situation]} />
                </>
              )}
            </dl>
          )}

          {verdict === 'below_minimum' && (
            <p className="m-0 text-sm font-semibold text-negative">
              ROAS real {formatMultiple(r?.actual_roas)} abaixo do mínimo {formatMultiple(r?.minimum_roas)}: neste
              cenário, a venda atribuída não cobre custo, comissão, frete e imposto — prejuízo por venda atribuída.
            </p>
          )}
          {verdict === 'at_minimum' && (
            <p className="m-0 text-sm font-semibold text-warning">
              ROAS real no mínimo {formatMultiple(r?.minimum_roas)}: neste cenário, a venda atribuída cobre os custos
              sem sobra.
            </p>
          )}
          {verdict === 'above_minimum' && (
            <p className="m-0 text-sm font-semibold text-positive">
              ROAS real {formatMultiple(r?.actual_roas)} acima do mínimo {formatMultiple(r?.minimum_roas)}: neste
              cenário, a venda atribuída cobre os custos anteriores aos Ads.
            </p>
          )}
          {verdict === 'unavailable' && result.minimum_roas_status === 'ok' && actualRoas == null && (
            <p className="m-0 text-xs text-muted">Sem ROAS real no relatório para comparar com o mínimo.</p>
          )}

          {result.minimum_roas_status === 'no_space' && (
            <Callout tone="warning" title="Sem espaço para Ads">
              Sem contribuição positiva antes dos Ads não há espaço para investir: aumente o preço ou reduza custos
              antes de anunciar.
            </Callout>
          )}
          {result.missing_labels.length > 0 && (
            <Callout tone="warning" title="Falta informar para concluir">
              Complete: {result.missing_labels.join(', ')}. Valor vazio não vira zero; digite 0,00 quando não houver
              custo.
            </Callout>
          )}
        </>
      )}
    </section>
  )
}
