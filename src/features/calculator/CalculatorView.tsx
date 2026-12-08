import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Calculator, Eraser, Info, RefreshCw, TrendingUp } from 'lucide-react'
import { api } from '../../lib/api'
import { decimalSign, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { Callout, SegmentedControl } from '../../design-system/primitives'
import { categoryFeesSchema, productCalculatorResultSchema, type ProductCalculatorResult } from './schema'
import { companyProfileSchema } from '../company/schema'
import './CalculatorView.css'

type ListingMode = 'classic' | 'premium'
type ShippingMode = 'full' | 'flex' | 'coleta'
type TaxPreset = 'mei' | '4' | '6' | 'other'
type RoasPreset = '0' | '5' | '10' | 'other'
type AdsSharePreset = '10' | '20' | '30' | 'other'

/**
 * Converte o texto digitado (pt-BR) para string decimal canônica sem usar
 * Number para dinheiro. Vazio vira null — nunca zero.
 */
function toDecimalString(text: string): string | null {
  const cleaned = text.replace(/R\$/gi, '').replace(/\s/g, '')
  if (cleaned === '') return null
  if (cleaned.includes('.') && cleaned.includes(',')) {
    return cleaned.replace(/\./g, '').replace(',', '.')
  }
  if (cleaned.includes(',')) return cleaned.replace(',', '.')
  return cleaned
}

const EXAMPLE = {
  salePrice: '21,00',
  productCost: '3,00',
  packaging: '0,00',
  fee: '12',
  freight: '12,95',
  storage: '0,23',
  collection: '1,40',
  tax: '13',
  roas: '17',
  adsShare: '50',
}

export function CalculatorView() {
  const priceRef = useRef<HTMLInputElement>(null)
  const [salePriceText, setSalePriceText] = useState(EXAMPLE.salePrice)
  const [costText, setCostText] = useState(EXAMPLE.productCost)
  const [packagingText, setPackagingText] = useState(EXAMPLE.packaging)
  const [feeText, setFeeText] = useState(EXAMPLE.fee)
  const [freightText, setFreightText] = useState(EXAMPLE.freight)
  const [storageText, setStorageText] = useState(EXAMPLE.storage)
  const [collectionText, setCollectionText] = useState(EXAMPLE.collection)
  const [listingMode, setListingMode] = useState<ListingMode>('classic')
  const [shippingMode, setShippingMode] = useState<ShippingMode>('full')
  const [taxPreset, setTaxPreset] = useState<TaxPreset>('other')
  const [taxText, setTaxText] = useState(EXAMPLE.tax)
  const [adsEnabled, setAdsEnabled] = useState(true)
  const [roasPreset, setRoasPreset] = useState<RoasPreset>('other')
  const [roasText, setRoasText] = useState(EXAMPLE.roas)
  const [adsSharePreset, setAdsSharePreset] = useState<AdsSharePreset>('other')
  const [adsShareText, setAdsShareText] = useState(EXAMPLE.adsShare)
  const [visitsText, setVisitsText] = useState('')
  const [conversionText, setConversionText] = useState('')
  const [categoryText, setCategoryText] = useState('')
  const [categoryFeeNote, setCategoryFeeNote] = useState('')
  const [freeFastShipping, setFreeFastShipping] = useState(true)
  const [flexBonusText, setFlexBonusText] = useState('8,90')
  const [shippingSubsidyText, setShippingSubsidyText] = useState('')
  const [fixedFeeText, setFixedFeeText] = useState('')
  const [result, setResult] = useState<ProductCalculatorResult | null>(null)

  // Parcela das vendas marcada como publicidade no último mês com vendas: referência medida para o campo
  // "Vendas vindas de ads" (passou por anúncio; não prova venda nova).
  const assumptionsQuery = useQuery({
    queryKey: ['ads-assumptions'],
    queryFn: () => api<{ month: string; measured_ad_sales_share_pct: string | null }>('/api/v1/management/ads-assumptions'),
    retry: false,
  })
  const measuredShare = assumptionsQuery.data?.measured_ad_sales_share_pct ?? null
  const profileQuery = useQuery({
    queryKey: ['company-profile-calc'],
    queryFn: async () => companyProfileSchema.parse(await api<unknown>('/api/v1/company/profile')),
  })
  const settingsAppliedRef = useRef(false)
  useEffect(() => {
    if (profileQuery.data && !settingsAppliedRef.current) {
      settingsAppliedRef.current = true
      const packaging = profileQuery.data.packaging_cost
      if (packaging) setPackagingText(formatMoney(packaging, 'BRL').replace('R$ ', ''))
    }
  }, [profileQuery.data])
  const fullCollectionPerUnit = profileQuery.data?.full_collection_cost_per_unit ?? null
  const flexCarrierCost = profileQuery.data?.flex_carrier_cost ?? null

  const mutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const response = await api<unknown>('/api/v1/company/pricing/product-calculator', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      return productCalculatorResultSchema.parse(response)
    },
    onSuccess: (payload) => setResult(payload),
  })

  useEffect(() => {
    const payload = {
      sale_price: toDecimalString(salePriceText),
      product_cost: toDecimalString(costText),
      packaging_cost: toDecimalString(packagingText),
      platform_fee_percent: toDecimalString(feeText),
      tax_rate_percent: toDecimalString(taxText),
      marketplace_shipping_cost: toDecimalString(freightText),
      storage_cost: toDecimalString(storageText),
      collection_cost: toDecimalString(collectionText),
      roas_target: adsEnabled ? toDecimalString(roasText) : '0',
      ads_sales_share_percent: adsEnabled ? toDecimalString(adsShareText) : null,
      monthly_visits: toDecimalString(visitsText),
      visit_to_sale_percent: toDecimalString(conversionText),
      listing_type: listingMode,
      shipping_mode: shippingMode,
      free_fast_shipping: freeFastShipping,
      flex_bonus_amount: shippingMode === 'flex' && !freeFastShipping ? toDecimalString(flexBonusText) : null,
      shipping_subsidy_amount: shippingMode === 'coleta' && !freeFastShipping ? toDecimalString(shippingSubsidyText) : null,
      fixed_fee_amount: shippingMode === 'flex' ? toDecimalString(fixedFeeText) : null,
      currency_code: 'BRL',
    }
    const timer = window.setTimeout(() => mutation.mutate(payload), 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    salePriceText, costText, packagingText, feeText, freightText, storageText, collectionText,
    taxText, adsEnabled, roasText, adsShareText, visitsText, conversionText, listingMode, shippingMode,
    freeFastShipping, flexBonusText, shippingSubsidyText, fixedFeeText,
  ])

  const clearExample = () => {
    setSalePriceText('')
    setCostText('')
    setPackagingText('')
    setFeeText('12')
    setFreightText('')
    setStorageText('')
    setCollectionText('')
    setTaxText('')
    setTaxPreset('other')
    setRoasText('5')
    setAdsShareText('100')
    setVisitsText('')
    setConversionText('')
    setFreeFastShipping(true)
    setFlexBonusText('8,90')
    setShippingSubsidyText('')
    setFixedFeeText('')
    setCategoryFeeNote('')
    priceRef.current?.focus()
  }

  const selectListing = (mode: ListingMode) => {
    setListingMode(mode)
    setFeeText(mode === 'classic' ? '12' : '17')
    setCategoryFeeNote('')
  }

  const applyCategoryFee = async () => {
    const unitPrice = toDecimalString(salePriceText)
    const params = new URLSearchParams({ listing_type: listingMode, page: '1', page_size: '100' })
    if (categoryText.trim()) params.set('category', categoryText.trim())
    if (unitPrice) params.set('unit_price', unitPrice)
    try {
      const response = await api<unknown>(`/api/v1/company/pricing/category-fees?${params.toString()}`)
      const parsed = categoryFeesSchema.parse(response)
      const item = parsed.items.find((entry) => entry.effective_fee_percent != null)
      if (!item?.effective_fee_percent) {
        setCategoryFeeNote('Nenhuma taxa observada para esta categoria/preço nas planilhas importadas. Mantenha a comissão manual.')
        return
      }
      setFeeText(item.effective_fee_percent)
      setCategoryFeeNote(
        `Taxa efetiva de ${item.category_name} (${item.listing_type}, ${item.price_band_label}): ${item.effective_fee_percent}% em ${item.lines} linha(s) importadas.`,
      )
    } catch (error) {
      setCategoryFeeNote(error instanceof Error ? error.message : 'Não foi possível buscar a taxa da categoria.')
    }
  }

  const selectTax = (preset: TaxPreset) => {
    setTaxPreset(preset)
    if (preset === '4') setTaxText('4')
    if (preset === '6') setTaxText('6')
    if (preset === 'mei') setTaxText('')
  }

  const selectRoas = (preset: RoasPreset) => {
    setRoasPreset(preset)
    if (preset !== 'other') setRoasText(preset)
  }

  const selectAdsShare = (preset: AdsSharePreset) => {
    setAdsSharePreset(preset)
    if (preset !== 'other') setAdsShareText(preset)
  }

  const currency = result?.currency_code ?? 'BRL'
  const r = result?.results
  const profitPostSign = decimalSign(r?.profit_after_ads)
  const profitPreSign = decimalSign(r?.profit_before_ads)
  const preAdsLines = result?.breakdown.filter((line) => line.id !== 'advertising' && line.id !== 'shipping_effect') ?? []
  const adsLine = result?.breakdown.find((line) => line.id === 'advertising')
  const collectionFieldLabel =
    shippingMode === 'full' ? 'Coleta do Full' : shippingMode === 'flex' ? 'Custo da entrega Flex' : 'Coleta'

  const money = (value: string | null | undefined) => formatMoney(value ?? null, currency)
  const percent = (value: string | null | undefined) => formatPercent(value ?? null, { decimals: 2 })

  return (
    <div className="content calc-view">
      <header className="calc-header">
        <div className="calc-header__brand">
          <div className="calc-header__logo"><TrendingUp size={17} /></div>
          <div>
            <h2>Calculadora de Produto</h2>
            <p>Preço, custo, taxas, frete, impostos e publicidade — margem real por unidade, calculada no servidor.</p>
          </div>
        </div>
        <button type="button" className="secondary-button" onClick={clearExample}>
          <Eraser size={14} /> Limpar valores
        </button>
      </header>

      <section className="calc-grid">
        <article className="calc-card" aria-label="Parâmetros da calculadora">
          <div className="calc-detection">
            <div>
              <strong>Produto não detectado</strong>
              <span>Abra um anúncio no Mercado Livre ou insira os valores manualmente. Os valores abaixo são premissas do seu cenário — não são confirmados pelo Meli.</span>
            </div>
            <button type="button" className="secondary-button" onClick={() => priceRef.current?.focus()}>
              <RefreshCw size={14} /> Tentar novamente
            </button>
          </div>

          <div className="calc-row-2">
            <label className="calc-field">
              <span className="calc-field__label">Preço de venda</span>
              <div className="calc-money-input">
                <span>R$</span>
                <input ref={priceRef} id="calc-sale-price" value={salePriceText} onChange={(e) => setSalePriceText(e.target.value)} inputMode="decimal" aria-label="Preço de venda" placeholder="Informe o preço" />
              </div>
            </label>
            <label className="calc-field">
              <span className="calc-field__label">Custo do produto</span>
              <div className="calc-money-input">
                <span>R$</span>
                <input value={costText} onChange={(e) => setCostText(e.target.value)} inputMode="decimal" aria-label="Custo do produto" placeholder="CMV unitário" />
              </div>
            </label>
          </div>

          <div className="calc-field">
            <span className="calc-field__label">Tipo de Anúncio</span>
            <SegmentedControl ariaLabel="Tipo de anúncio" value={listingMode} onChange={selectListing} options={[
              { value: 'classic', label: 'Clássico (12%)' },
              { value: 'premium', label: 'Premium (17%)' },
            ]} />
            <label className="calc-field">
              <span className="calc-field__label">Comissão (%)</span>
              <div className="calc-money-input">
                <input value={feeText} onChange={(e) => setFeeText(e.target.value)} inputMode="decimal" aria-label="Comissão em percentual" placeholder="12" />
                <span>%</span>
              </div>
            </label>
            <p className="calc-helper">Ajuste se a tarifa da sua categoria/faixa for outra.</p>
            <label className="calc-field">
              <span className="calc-field__label">Categoria (para buscar nas planilhas)</span>
              <div className="calc-money-input">
                <input value={categoryText} onChange={(e) => setCategoryText(e.target.value)} aria-label="Categoria do produto" placeholder="Ex.: Ferramentas" />
              </div>
            </label>
            <div className="calc-actions">
              <button type="button" className="secondary-button" onClick={applyCategoryFee}>
                Usar taxa da planilha
              </button>
            </div>
            {categoryFeeNote && <p className="calc-helper">{categoryFeeNote}</p>}
          </div>

          <div className="calc-field">
            <span className="calc-field__label">Envio</span>
            <SegmentedControl ariaLabel="Modalidade de envio" value={shippingMode} onChange={setShippingMode} options={[
              { value: 'full', label: 'Full' },
              { value: 'flex', label: 'Flex' },
              { value: 'coleta', label: 'Coleta' },
            ]} />
            {shippingMode === 'flex' && (
              <>
                <label className="calc-check-row">
                  <input type="checkbox" checked={freeFastShipping} onChange={(e) => setFreeFastShipping(e.target.checked)} />
                  <span>Frete rápido grátis (zera o bônus)</span>
                </label>
                <div className="calc-row-2">
                  <label className="calc-field">
                    <span className="calc-field__label">Bônus do Flex</span>
                    <div className="calc-money-input">
                      <span>R$</span>
                      <input value={flexBonusText} disabled={freeFastShipping} onChange={(e) => setFlexBonusText(e.target.value)} inputMode="decimal" aria-label="Bônus do Flex" placeholder="Informe o bônus" />
                    </div>
                  </label>
                  <label className="calc-field">
                    <span className="calc-field__label">Custo fixo Flex</span>
                    <div className="calc-money-input">
                      <span>R$</span>
                      <input value={fixedFeeText} onChange={(e) => setFixedFeeText(e.target.value)} inputMode="decimal" aria-label="Custo fixo do Flex" placeholder="Automático por faixa" />
                    </div>
                  </label>
                </div>
                <p className="calc-helper">Efeito do envio = bônus − fixo. Sem valor informado, o fixo usa a premissa de referência 2026 da faixa de preço (editável).</p>
                {flexCarrierCost && (
                  <div className="calc-actions">
                    <button type="button" className="secondary-button" onClick={() => setFixedFeeText(formatMoney(flexCarrierCost, 'BRL').replace('R$ ', ''))}>
                      Usar transportadora das configurações ({formatMoney(flexCarrierCost, 'BRL')})
                    </button>
                  </div>
                )}
              </>
            )}
            {shippingMode === 'coleta' && (
              <>
                <label className="calc-check-row">
                  <input type="checkbox" checked={freeFastShipping} onChange={(e) => setFreeFastShipping(e.target.checked)} />
                  <span>Frete rápido grátis</span>
                </label>
                <label className="calc-field">
                  <span className="calc-field__label">Subsídio/bônus do frete</span>
                  <div className="calc-money-input">
                    <span>R$</span>
                    <input value={shippingSubsidyText} disabled={freeFastShipping} onChange={(e) => setShippingSubsidyText(e.target.value)} inputMode="decimal" aria-label="Subsídio ou bônus do frete" placeholder="Desmarque o frete rápido grátis para informar" />
                  </div>
                </label>
                <p className="calc-helper">Com frete rápido grátis marcado, o custo de envio informado é deduzido integralmente. Desmarcado, deduz-se o subsídio informado.</p>
              </>
            )}
            {shippingMode === 'full' && (
              <>
                <p className="calc-helper">Full: o custo dos Envios informado é deduzido em todas as vendas, além de armazenagem e coleta.</p>
                {fullCollectionPerUnit && (
                  <div className="calc-actions">
                    <button type="button" className="secondary-button" onClick={() => setCollectionText(formatMoney(fullCollectionPerUnit, 'BRL').replace('R$ ', ''))}>
                      Usar coleta das configurações ({formatMoney(fullCollectionPerUnit, 'BRL')}/un)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {shippingMode !== 'flex' && (
            <div className="calc-row-2">
              <label className="calc-field">
                <span className="calc-field__label">Frete Mercado Livre</span>
                <div className="calc-money-input">
                  <span>R$</span>
                  <input value={freightText} onChange={(e) => setFreightText(e.target.value)} inputMode="decimal" aria-label="Frete Mercado Livre" placeholder="Informe o frete" />
                </div>
              </label>
              {shippingMode === 'full' && (
                <label className="calc-field">
                  <span className="calc-field__label">Armazenagem (30d)</span>
                  <div className="calc-money-input">
                    <span>R$</span>
                    <input value={storageText} onChange={(e) => setStorageText(e.target.value)} inputMode="decimal" aria-label="Armazenagem 30 dias" placeholder="0,00 se não houver" />
                  </div>
                </label>
              )}
            </div>
          )}

          <div className="calc-row-2">
            {shippingMode !== 'flex' && (
              <label className="calc-field">
                <span className="calc-field__label">{collectionFieldLabel}</span>
                <div className="calc-money-input">
                  <span>R$</span>
                  <input value={collectionText} onChange={(e) => setCollectionText(e.target.value)} inputMode="decimal" aria-label={collectionFieldLabel} placeholder="0,00 se não houver" />
                </div>
              </label>
            )}
            <label className="calc-field">
              <span className="calc-field__label">Embalagem</span>
              <div className="calc-money-input">
                <span>R$</span>
                <input value={packagingText} onChange={(e) => setPackagingText(e.target.value)} inputMode="decimal" aria-label="Embalagem por unidade" placeholder="0,00 se não houver" />
              </div>
            </label>
          </div>
          <p className="calc-helper">
            <Info size={12} /> Frete, armazenagem e coleta mudam com peso, dimensões e faixa de preço. Informe o valor válido para este anúncio; vazio fica <strong>indisponível</strong>, não vira zero.
          </p>
          <p className="calc-helper">
            Comissão e custo de envio exatos da sua categoria estão no{' '}
            <a href="https://www.mercadolivre.com.br/simulador-de-custos?utm_source=vendedores&utm_medium=referral&utm_campaign=Core_SimuladorDeCustos&utm_content=cta01irparasimuladordecustos" target="_blank" rel="noreferrer">
              simulador de custos oficial do Mercado Livre
            </a>{' '}
            (requer o login da sua conta; o app não coleta credenciais). Copie de lá a comissão, o custo dos Envios e o custo fixo aplicáveis e ajuste as premissas acima.
          </p>

          <div className="calc-field">
            <span className="calc-field__label">Impostos</span>
            <SegmentedControl ariaLabel="Alíquota de imposto" value={taxPreset} onChange={selectTax} options={[
              { value: 'mei', label: 'MEI' },
              { value: '4', label: '4%' },
              { value: '6', label: '6%' },
              { value: 'other', label: 'Outro' },
            ]} />
            {(taxPreset === 'other' || taxPreset === 'mei') && (
              <label className="calc-field">
                <span className="calc-field__label">{taxPreset === 'mei' ? 'Alíquota efetiva do MEI' : 'Alíquota personalizada'}</span>
                <div className="calc-money-input">
                  <input value={taxText} onChange={(e) => setTaxText(e.target.value)} inputMode="decimal" aria-label="Alíquota de imposto em percentual" placeholder="Ex.: 13" />
                  <span>%</span>
                </div>
              </label>
            )}
          </div>

          <div className="calc-ads-box">
            <div className="calc-ads-box__head">
              <strong>Publicidade</strong>
              <div className="calc-ads-box__right">
                <span className="calc-ads-box__badge">{adsEnabled ? `ROAS ${roasText || '—'}×` : 'Sem Ads'}</span>
                <button type="button" role="switch" aria-checked={adsEnabled} aria-label="Incluir publicidade no cálculo" className={`cg-switch ${adsEnabled ? 'is-on' : ''}`} onClick={() => setAdsEnabled((v) => !v)}>
                  <span className="cg-switch__thumb" />
                </button>
              </div>
            </div>

            {adsEnabled && (
              <>
                <div className="calc-field">
                  <span className="calc-field__label">ROAS alvo</span>
                  <SegmentedControl ariaLabel="ROAS alvo" value={roasPreset} onChange={selectRoas} options={[
                    { value: '0', label: '0×' },
                    { value: '5', label: '5×' },
                    { value: '10', label: '10×' },
                    { value: 'other', label: 'Outro' },
                  ]} />
                  {roasPreset === 'other' && (
                    <div className="calc-money-input">
                      <input value={roasText} onChange={(e) => setRoasText(e.target.value)} inputMode="decimal" aria-label="ROAS alvo personalizado" />
                      <span>vezes</span>
                    </div>
                  )}
                  <p className="calc-helper">Quanto você fatura por real investido.</p>
                </div>

                <div className="calc-field">
                  <span className="calc-field__label">Vendas vindas de ads</span>
                  <SegmentedControl ariaLabel="Percentual de vendas vindas de ads" value={adsSharePreset} onChange={selectAdsShare} options={[
                    { value: '10', label: '10%' },
                    { value: '20', label: '20%' },
                    { value: '30', label: '30%' },
                    { value: 'other', label: 'Outro' },
                  ]} />
                  {adsSharePreset === 'other' && (
                    <div className="calc-money-input">
                      <input value={adsShareText} onChange={(e) => setAdsShareText(e.target.value)} inputMode="decimal" aria-label="Participação de Ads personalizada" />
                      <span>%</span>
                    </div>
                  )}
                  <p className="calc-helper">Padrão: 100%. Estimativa sua, não do Meli.</p>
                  {measuredShare && (
                    <p className="calc-helper">
                      Na sua conta, {measuredShare.replace('.', ',')}% do faturamento de {assumptionsQuery.data?.month.slice(5, 7)}/{assumptionsQuery.data?.month.slice(0, 4)} veio de venda marcada como publicidade.{' '}
                      <button type="button" className="link-button" onClick={() => { setAdsSharePreset('other'); setAdsShareText(measuredShare.replace('.', ',')) }}>
                        Usar {measuredShare.replace('.', ',')}%
                      </button>
                    </p>
                  )}
                </div>
              </>
            )}
          </div>

          <div className="calc-row-2">
            <label className="calc-field">
              <span className="calc-field__label">Visitas no mês (opcional)</span>
              <div className="calc-money-input">
                <input value={visitsText} onChange={(e) => setVisitsText(e.target.value)} inputMode="decimal" aria-label="Visitas no mês" placeholder="Não informado" />
              </div>
            </label>
            <label className="calc-field">
              <span className="calc-field__label">Visitas que viram venda % (opcional)</span>
              <div className="calc-money-input">
                <input value={conversionText} onChange={(e) => setConversionText(e.target.value)} inputMode="decimal" aria-label="Conversão de visitas em venda em percentual" placeholder="Não informado" />
                <span>%</span>
              </div>
            </label>
          </div>
        </article>

        <article className="calc-card" aria-label="Resultado da simulação">
          <div className="calc-header__brand">
            <Calculator size={18} />
            <strong>Resultado</strong>
            {mutation.isPending && <span className="calc-helper">calculando…</span>}
          </div>

          {mutation.isError && (
            <Callout tone="negative" title="Não foi possível calcular">
              {mutation.error instanceof Error ? mutation.error.message : 'Confira os valores digitados.'}
            </Callout>
          )}

          <div className={`calc-hero ${profitPostSign === -1 ? 'is-loss' : profitPostSign === 1 ? 'is-profit' : ''}`}>
            <span>{r?.profit_after_ads == null ? 'Resultado indisponível' : profitPostSign === -1 ? 'Prejuízo' : 'Lucro'}</span>
            <strong>{money(r?.profit_after_ads)}</strong>
            <small>pós ads · {money(r?.profit_before_ads)} sem ads</small>
          </div>

          <div className="calc-tiles">
            <div className="calc-stat">
              <span>MARGEM</span>
              <strong className={decimalSign(r?.margin_before_ads_percent) === -1 ? 'is-negative' : undefined}>{percent(r?.margin_before_ads_percent)}</strong>
              <small>antes dos Ads</small>
            </div>
            <div className="calc-stat">
              <span>ROI</span>
              <strong className={decimalSign(r?.roi_on_product_cost_percent) === -1 ? 'is-negative' : undefined}>{percent(r?.roi_on_product_cost_percent)}</strong>
              <small>sobre o custo do produto</small>
            </div>
            <div className="calc-stat">
              <span>PREÇO MÍN.</span>
              <strong>{money(r?.minimum_price_before_ads)}</strong>
              <small>equilíbrio sem Ads</small>
            </div>
            <div className="calc-stat">
              <span>MARGEM PÓS ADS</span>
              <strong className={decimalSign(r?.margin_after_ads_percent) === -1 ? 'is-negative' : undefined}>{percent(r?.margin_after_ads_percent)}</strong>
              <small>após a publicidade estimada</small>
            </div>
            <div className="calc-stat">
              <span>TACOS</span>
              <strong>{percent(r?.tacos_percent)}</strong>
              <small>gasto de Ads / receita suposta</small>
            </div>
            <div className="calc-stat">
              <span>ROAS MÍN.</span>
              <strong>{r?.minimum_roas_status === 'no_space' ? 'Sem espaço' : formatMultiple(r?.minimum_roas)}</strong>
              <small>{r?.minimum_roas_status === 'no_space' ? 'Sem lucro antes do Ads, não há espaço para investir.' : 'ROAS de equilíbrio'}</small>
            </div>
          </div>

          {result && result.unavailable_components.length > 0 && (
            <Callout tone="warning" title="Falta informar para concluir">
              Complete: {result.missing_labels.join(', ')}. Valor vazio não vira zero.
            </Callout>
          )}

          <div className="calc-breakdown">
            <h3>Detalhamento de custos</h3>
            {preAdsLines.map((line) => (
              <div className="calc-line" key={line.id}>
                <span>{line.label}</span>
                <strong className={line.amount == null ? 'is-unavailable' : undefined}>
                  {line.amount == null ? 'Indisponível' : `${line.direction === 'credit' ? '+' : '−'}${money(line.amount)}`}
                </strong>
              </div>
            ))}
            <div className="calc-line is-total">
              <span>Total sem Ads</span>
              <strong>{result?.totals.total_costs_pre_ads == null ? 'Indisponível' : money(result.totals.total_costs_pre_ads)}</strong>
            </div>
            {adsLine && (
              <div className="calc-line">
                <span>{adsLine.label}</span>
                <strong>−{money(adsLine.amount)}</strong>
              </div>
            )}
            <div className="calc-line is-total">
              <span>Total com Ads estimados</span>
              <strong>{result?.totals.total_costs_post_ads == null ? 'Indisponível' : money(result.totals.total_costs_post_ads)}</strong>
            </div>
          </div>

          {r?.estimated_profit_after_ads != null && (
            <div className="calc-info-pill">
              <Info size={14} />
              <span>
                Volume estimado pelas visitas: <strong>{formatMultiple(r.estimated_units_from_visits)} vendas</strong> · lucro estimado pós-Ads{' '}
                <strong className={profitPostSign === -1 ? 'is-negative' : 'is-positive'}>{money(r.estimated_profit_after_ads)}</strong> (estimativa do cenário).
              </span>
            </div>
          )}

          {r?.minimum_price_after_ads != null && (
            <p className="calc-helper">
              Preço mínimo para não ter prejuízo já com Ads estimados: <strong>{money(r.minimum_price_after_ads)}</strong>.
              {r.break_even_tacos_percent != null && <> Margem pré-Ads positiva só tolera TACOS até {percent(r.break_even_tacos_percent)}.</>}
            </p>
          )}

          <p className="calc-helper">
            {profitPreSign === -1 ? 'Sem lucro antes do Ads, aumentar o preço ou reduzir custos vem antes de investir em publicidade.' : 'Cenário manual: os valores não são confirmados pelo Mercado Livre.'}
          </p>
        </article>
      </section>
    </div>
  )
}
