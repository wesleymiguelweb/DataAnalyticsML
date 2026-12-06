import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Calculator, CheckCircle2, Info, Plus, TrendingUp, AlertTriangle } from 'lucide-react'
import { api } from '../../lib/api'
import { formatMoney, formatPercent } from '../../lib/format'
import { Callout, SegmentedControl } from '../../design-system/primitives'
import './CalculatorView.css'

type ListingMode = 'classic' | 'premium'
type ShippingMode = 'full' | 'flex' | 'coleta'
type TaxPreset = 'mei' | '4' | '6' | 'other'
type RoasPreset = '0' | '5' | '10' | 'other'
type AdsSharePreset = '10' | '20' | '30' | 'other'

const FIXED_FEE_UNDER_79 = 6.65
const FLEX_DEFAULT_BONUS = 11.9

function parseInputNumber(value: string): number {
  const cleaned = value.replace(/R\$/gi, '').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '')
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
}

function fmtMoneyVal(value: number): string {
  return formatMoney(value.toFixed(2), 'BRL')
}

export function CalculatorView({ onSaved }: { onSaved?: () => void }) {
  const queryClient = useQueryClient()
  const [salePriceText, setSalePriceText] = useState('21,00')
  const [costText, setCostText] = useState('3,00')
  const [packagingText, setPackagingText] = useState('0,00')
  const [listingMode, setListingMode] = useState<ListingMode>('classic')
  const [shippingMode, setShippingMode] = useState<ShippingMode>('flex')
  const [freeFastFlex, setFreeFastFlex] = useState(true)
  const [sellerFreightText, setSellerFreightText] = useState('0,00')
  const [taxPreset, setTaxPreset] = useState<TaxPreset>('other')
  const [customTaxText, setCustomTaxText] = useState('13')
  const [adsEnabled, setAdsEnabled] = useState(false)
  const [roasPreset, setRoasPreset] = useState<RoasPreset>('5')
  const [customRoasText, setCustomRoasText] = useState('5')
  const [adsSharePreset, setAdsSharePreset] = useState<AdsSharePreset>('20')
  const [customAdsShareText, setCustomAdsShareText] = useState('100')
  const [savedBanner, setSavedBanner] = useState('')

  const calc = useMemo(() => {
    const price = parseInputNumber(salePriceText)
    const productCost = parseInputNumber(costText)
    const packaging = parseInputNumber(packagingText)
    const feeRate = listingMode === 'classic' ? 12 : 17
    const feeAmount = price * (feeRate / 100)

    const fixedFee = price > 0 && price < 79 ? FIXED_FEE_UNDER_79 : 0
    const flexBonus = shippingMode === 'flex' && !freeFastFlex && price >= 79 ? FLEX_DEFAULT_BONUS : 0
    const extraFreight = shippingMode !== 'flex' && price >= 79 ? parseInputNumber(sellerFreightText) : 0
    const netShippingDelta = flexBonus - fixedFee - extraFreight

    const taxRate =
      taxPreset === 'mei'
        ? 0
        : taxPreset === '4'
          ? 4
          : taxPreset === '6'
            ? 6
            : parseInputNumber(customTaxText)
    const taxAmount = price * (taxRate / 100)

    const roasTarget =
      !adsEnabled
        ? 0
        : roasPreset === 'other'
          ? parseInputNumber(customRoasText)
          : Number(roasPreset)
    const adsSharePct =
      !adsEnabled
        ? 0
        : adsSharePreset === 'other'
          ? parseInputNumber(customAdsShareText)
          : Number(adsSharePreset)

    // Custo médio de Ads por venda da conta considerando % de vendas atribuídas a Ads
    const acosTargetPct = roasTarget > 0 ? 100 / roasTarget : 0
    const adsCostPerAttributedSale = roasTarget > 0 ? price / roasTarget : 0
    const blendedAdsCostPerUnit = adsCostPerAttributedSale * (adsSharePct / 100)
    const tacosPct = acosTargetPct * (adsSharePct / 100)

    const preAdsProfit = price - productCost - packaging - feeAmount - taxAmount + netShippingDelta
    const finalProfit = preAdsProfit - blendedAdsCostPerUnit
    const marginPct = price > 0 ? (finalProfit / price) * 100 : 0
    const preAdsMarginPct = price > 0 ? (preAdsProfit / price) * 100 : 0
    const markupRatio = productCost > 0 ? price / productCost : 0
    const roiOnCostPct = productCost > 0 ? (finalProfit / productCost) * 100 : 0

    // Piso mínimo considerando alíquota, comissão e custo fixo
    const denom = 1 - feeRate / 100 - taxRate / 100
    const breakEvenPrice = denom > 0 ? (productCost + packaging + fixedFee + extraFreight) / denom : 0

    return {
      price,
      productCost,
      packaging,
      feeRate,
      feeAmount,
      fixedFee,
      flexBonus,
      extraFreight,
      netShippingDelta,
      taxRate,
      taxAmount,
      roasTarget,
      adsSharePct,
      acosTargetPct,
      adsCostPerAttributedSale,
      blendedAdsCostPerUnit,
      tacosPct,
      preAdsProfit,
      finalProfit,
      marginPct,
      preAdsMarginPct,
      markupRatio,
      roiOnCostPct,
      breakEvenPrice,
    }
  }, [
    salePriceText,
    costText,
    packagingText,
    listingMode,
    shippingMode,
    freeFastFlex,
    sellerFreightText,
    taxPreset,
    customTaxText,
    adsEnabled,
    roasPreset,
    customRoasText,
    adsSharePreset,
    customAdsShareText,
  ])

  const saveAnalysisMutation = useMutation({
    mutationFn: () =>
      api('/api/v1/analyses', {
        method: 'POST',
        body: JSON.stringify({
          title: `Simulação Calculadora (${listingMode === 'classic' ? 'Clássico' : 'Premium'} · ${shippingMode.toUpperCase()})`,
          ad_title: `Simulação ${fmtMoneyVal(calc.price)}`,
          sku: `CALC-${Date.now().toString().slice(-4)}`,
          listing_type: listingMode,
          sale_price: calc.price.toFixed(2),
          cogs: calc.productCost.toFixed(2),
          packaging_cost: calc.packaging.toFixed(2),
          platform_fee_percent: calc.feeRate.toFixed(2),
          tax_rate_percent: calc.taxRate.toFixed(2),
          organic_revenue: (calc.price * 10).toFixed(2),
          organic_units: 10,
          current_spend: (calc.blendedAdsCostPerUnit * 10).toFixed(2),
          current_revenue: adsEnabled ? (calc.price * (calc.adsSharePct / 100) * 10).toFixed(2) : '0.00',
          ads_units: adsEnabled ? Math.max(1, Math.round((10 * calc.adsSharePct) / 100)) : 0,
          analyst_notes: `Simulado na Calculadora (${shippingMode}, taxa fixa ${fmtMoneyVal(calc.fixedFee)}, imposto ${calc.taxRate}%).`,
        }),
      }),
    onSuccess: () => {
      setSavedBanner('Cenário salvo na lista de análises operacionais!')
      queryClient.invalidateQueries({ queryKey: ['analyses'] })
      queryClient.invalidateQueries({ queryKey: ['diagnostics-summary'] })
      onSaved?.()
    },
  })

  return (
    <div className="content calc-view">
      <header className="calc-header">
        <div className="calc-header__brand">
          <div className="calc-header__logo">
            <TrendingUp size={17} />
          </div>
          <div>
            <h2>Calculadora de Lucro &amp; Ads</h2>
            <p>Simule tarifa Clássico/Premium, taxa fixa abaixo de R$ 79, envio Full/Flex/Coleta, impostos e impacto de ROAS alvo.</p>
          </div>
        </div>
      </header>

      <section className="calc-grid">
        <article className="calc-card" aria-label="Parâmetros da calculadora">
          <div className="calc-row-2">
            <label className="calc-field">
              <span className="calc-field__label">Preço de venda</span>
              <div className="calc-money-input">
                <span>R$</span>
                <input
                  value={salePriceText}
                  onChange={(e) => setSalePriceText(e.target.value)}
                  inputMode="decimal"
                  aria-label="Preço de venda"
                />
              </div>
            </label>
            <label className="calc-field">
              <span className="calc-field__label">Custo do produto</span>
              <div className="calc-money-input">
                <span>R$</span>
                <input
                  value={costText}
                  onChange={(e) => setCostText(e.target.value)}
                  inputMode="decimal"
                  aria-label="Custo do produto"
                />
              </div>
            </label>
          </div>

          <div className="calc-divider" />

          <div className="calc-field">
            <span className="calc-field__label">Tipo de Anúncio</span>
            <SegmentedControl
              ariaLabel="Tipo de anúncio"
              value={listingMode}
              onChange={setListingMode}
              options={[
                { value: 'classic', label: 'Clássico (12%)' },
                { value: 'premium', label: 'Premium (17%)' },
              ]}
            />
          </div>

          <div className="calc-field">
            <span className="calc-field__label">Envio</span>
            <SegmentedControl
              ariaLabel="Modalidade de envio"
              value={shippingMode}
              onChange={setShippingMode}
              options={[
                { value: 'full', label: 'Full' },
                { value: 'flex', label: 'Flex' },
                { value: 'coleta', label: 'Coleta' },
              ]}
            />
            {shippingMode === 'flex' && (
              <>
                <label className="calc-check-row">
                  <input
                    type="checkbox"
                    checked={freeFastFlex}
                    onChange={(e) => setFreeFastFlex(e.target.checked)}
                  />
                  <span>Frete rápido grátis (zera o bônus)</span>
                </label>
                <div className="calc-info-pill">
                  <Info size={14} />
                  <span>
                    Bônus {fmtMoneyVal(calc.flexBonus)} − fixo {fmtMoneyVal(calc.fixedFee)} ={' '}
                    <strong className={calc.netShippingDelta < 0 ? 'is-negative' : 'is-positive'}>
                      {calc.netShippingDelta < 0 ? `−${fmtMoneyVal(Math.abs(calc.netShippingDelta))}` : fmtMoneyVal(calc.netShippingDelta)}
                    </strong>
                  </span>
                </div>
              </>
            )}
            {shippingMode !== 'flex' && calc.price >= 79 && (
              <label className="calc-field">
                <span className="calc-field__label">Custo de frete do vendedor (pedidos ≥ R$ 79)</span>
                <div className="calc-money-input">
                  <span>R$</span>
                  <input
                    value={sellerFreightText}
                    onChange={(e) => setSellerFreightText(e.target.value)}
                    inputMode="decimal"
                  />
                </div>
              </label>
            )}
          </div>

          <div className="calc-field">
            <span className="calc-field__label">Impostos</span>
            <SegmentedControl
              ariaLabel="Alíquota de imposto"
              value={taxPreset}
              onChange={setTaxPreset}
              options={[
                { value: 'mei', label: 'MEI' },
                { value: '4', label: '4%' },
                { value: '6', label: '6%' },
                { value: 'other', label: 'Outro' },
              ]}
            />
            {taxPreset === 'other' && (
              <label className="calc-field">
                <span className="calc-field__label">Alíquota personalizada</span>
                <div className="calc-money-input">
                  <input
                    value={customTaxText}
                    onChange={(e) => setCustomTaxText(e.target.value)}
                    inputMode="decimal"
                    aria-label="Alíquota personalizada"
                  />
                  <span>%</span>
                </div>
              </label>
            )}
          </div>

          <label className="calc-field">
            <span className="calc-field__label">Embalagem por unidade (opcional)</span>
            <div className="calc-money-input">
              <span>R$</span>
              <input value={packagingText} onChange={(e) => setPackagingText(e.target.value)} inputMode="decimal" />
            </div>
          </label>

          <div className="calc-ads-box">
            <div className="calc-ads-box__head">
              <strong>Publicidade</strong>
              <div className="calc-ads-box__right">
                <span className="calc-ads-box__badge">
                  {adsEnabled && calc.roasTarget > 0 ? `ROAS ${calc.roasTarget}×` : 'Sem alvo'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={adsEnabled}
                  aria-label="Incluir publicidade no cálculo"
                  className={`cg-switch ${adsEnabled ? 'is-on' : ''}`}
                  onClick={() => setAdsEnabled((v) => !v)}
                >
                  <span className="cg-switch__thumb" />
                </button>
              </div>
            </div>

            {adsEnabled && (
              <>
                <div className="calc-field">
                  <span className="calc-field__label">ROAS alvo</span>
                  <SegmentedControl
                    ariaLabel="ROAS alvo"
                    value={roasPreset}
                    onChange={setRoasPreset}
                    options={[
                      { value: '0', label: '0×' },
                      { value: '5', label: '5×' },
                      { value: '10', label: '10×' },
                      { value: 'other', label: 'Outro' },
                    ]}
                  />
                  {roasPreset === 'other' && (
                    <div className="calc-money-input">
                      <input value={customRoasText} onChange={(e) => setCustomRoasText(e.target.value)} inputMode="decimal" />
                      <span>×</span>
                    </div>
                  )}
                  <p className="calc-helper">Quanto você fatura por real investido.</p>
                </div>

                <div className="calc-field">
                  <span className="calc-field__label">Vendas vindas de ads</span>
                  <SegmentedControl
                    ariaLabel="Percentual de vendas vindas de ads"
                    value={adsSharePreset}
                    onChange={setAdsSharePreset}
                    options={[
                      { value: '10', label: '10%' },
                      { value: '20', label: '20%' },
                      { value: '30', label: '30%' },
                      { value: 'other', label: 'Outro' },
                    ]}
                  />
                  {adsSharePreset === 'other' && (
                    <div className="calc-money-input">
                      <input value={customAdsShareText} onChange={(e) => setCustomAdsShareText(e.target.value)} inputMode="decimal" />
                      <span>%</span>
                    </div>
                  )}
                  <p className="calc-helper">Padrão: 100%. Estimativa sua, não do Meli.</p>
                </div>
              </>
            )}
          </div>
        </article>

        <article className="calc-card" aria-label="Resultado da simulação">
          <div className="calc-header__brand">
            <Calculator size={18} />
            <strong>Resultado unitário em tempo real</strong>
          </div>

          <div className="calc-summary-grid">
            <div className={`calc-stat ${calc.finalProfit > 0 ? 'is-highlight' : ''}`}>
              <span>Lucro líquido / un.</span>
              <strong className={calc.finalProfit >= 0 ? 'is-positive' : 'is-negative'}>
                {fmtMoneyVal(calc.finalProfit)}
              </strong>
            </div>
            <div className="calc-stat">
              <span>Margem líquida</span>
              <strong className={calc.marginPct >= 0 ? 'is-positive' : 'is-negative'}>
                {formatPercent(calc.marginPct.toFixed(2), { decimals: 2 })}
              </strong>
            </div>
            <div className="calc-stat">
              <span>Markup / ROI custo</span>
              <strong>{calc.markupRatio.toFixed(2)}×</strong>
            </div>
          </div>

          {calc.price > 0 && calc.price < 79 && (
            <Callout tone="warning" title="Faixa abaixo de R$ 79 — Taxa fixa aplicada">
              Para vendas abaixo de R$ 79,00 no Mercado Livre incide taxa fixa adicional ({fmtMoneyVal(calc.fixedFee)} neste simulador), reduzindo a margem percentual em produtos de ticket baixo.
            </Callout>
          )}

          {calc.finalProfit < 0 && (
            <Callout tone="negative" title="Venda com prejuízo unitário">
              Com estas premissas, cada unidade gera {fmtMoneyVal(calc.finalProfit)}. O preço mínimo de equilíbrio (sem lucro e sem Ads) é {fmtMoneyVal(calc.breakEvenPrice)}.
            </Callout>
          )}

          <div className="calc-breakdown">
            <h3>Decomposição por unidade</h3>
            <div className="calc-line">
              <span>Preço de venda</span>
              <strong>{fmtMoneyVal(calc.price)}</strong>
            </div>
            <div className="calc-line">
              <span>(−) Tarifa ML ({calc.feeRate}%)</span>
              <strong>−{fmtMoneyVal(calc.feeAmount)}</strong>
            </div>
            <div className="calc-line">
              <span>({calc.netShippingDelta >= 0 ? '+' : '−'}) Envio / Taxa fixa ML</span>
              <strong>{calc.netShippingDelta < 0 ? `−${fmtMoneyVal(Math.abs(calc.netShippingDelta))}` : fmtMoneyVal(calc.netShippingDelta)}</strong>
            </div>
            <div className="calc-line">
              <span>(−) Impostos ({calc.taxRate.toFixed(1)}%)</span>
              <strong>−{fmtMoneyVal(calc.taxAmount)}</strong>
            </div>
            <div className="calc-line">
              <span>(−) Custo do produto + embalagem</span>
              <strong>−{fmtMoneyVal(calc.productCost + calc.packaging)}</strong>
            </div>
            {adsEnabled && (
              <div className="calc-line">
                <span>(−) Publicidade rateada ({calc.adsSharePct}% × ACOS {calc.acosTargetPct.toFixed(1)}%)</span>
                <strong>−{fmtMoneyVal(calc.blendedAdsCostPerUnit)}</strong>
              </div>
            )}
            <div className="calc-line is-total">
              <span>Lucro líquido estimado</span>
              <strong className={calc.finalProfit >= 0 ? 'ds-number--positive' : 'ds-number--negative'}>
                {fmtMoneyVal(calc.finalProfit)} ({formatPercent(calc.marginPct.toFixed(2), { decimals: 2 })})
              </strong>
            </div>
          </div>

          <div className="calc-info-pill">
            <AlertTriangle size={14} />
            <span>
              <strong>Break-Even ACOS (teto sem prejuízo):</strong>{' '}
              {formatPercent(Math.max(0, calc.preAdsMarginPct).toFixed(2), { decimals: 2 })} ·{' '}
              <strong>Preço piso (margem zero):</strong> {fmtMoneyVal(calc.breakEvenPrice)}
            </span>
          </div>

          {savedBanner && (
            <div className="calc-info-pill" style={{ background: 'var(--ds-lime-soft)', color: 'var(--ds-lime-ink)' }}>
              <CheckCircle2 size={14} />
              <span>{savedBanner}</span>
            </div>
          )}

          <div className="calc-actions">
            <button
              type="button"
              className="primary-button"
              disabled={calc.price <= 0 || saveAnalysisMutation.isPending}
              onClick={() => saveAnalysisMutation.mutate()}
            >
              <Plus size={15} /> {saveAnalysisMutation.isPending ? 'Salvando…' : 'Salvar cenário nas análises'}
            </button>
          </div>
        </article>
      </section>
    </div>
  )
}
