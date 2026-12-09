import { useState } from 'react'
import { useEscapeKey } from '../../lib/useEscapeKey'
import { type Analysis } from '../overview/types'

export function AnalysisModal({
  item,
  close,
  submit,
  loading,
}: {
  item: Analysis | null
  close: () => void

  submit: (payload: Record<string, unknown>) => void
  loading: boolean
}) {
  useEscapeKey(true, close)
  const [form, setForm] = useState<Record<string, string | number>>(
    item
      ? {
          title: item.title,
          listing_type: item.listing_type,
          sale_price: item.sale_price,
          cogs: item.cogs,
          packaging_cost: item.packaging_cost,
          platform_fee_percent: item.platform_fee_percent,
          tax_rate_percent: item.tax_rate_percent,
          organic_units: item.organic_units,
          organic_revenue: item.organic_revenue,
          organic_clicks: item.organic_clicks,
          ads_units: item.ads_units,
          current_spend: item.current_spend,
          current_revenue: item.current_revenue,
          ads_clicks: item.ads_clicks,
          target_acos_percent: 12,
          suggested_budget: 0,
          lost_impression_share_budget: item.lost_impression_share_budget,
          lost_impression_share_rank: item.lost_impression_share_rank,
          analyst_notes: item.analyst_notes,
          status: 'approved',
        }
      : {
          title: 'Nova análise',
          listing_type: 'premium',
          sale_price: 199.9,
          cogs: 105,
          packaging_cost: 3,
          platform_fee_percent: 16,
          tax_rate_percent: 6,
          organic_units: 0,
          organic_revenue: 0,
          organic_clicks: 0,
          ads_units: 0,
          current_spend: 0,
          current_revenue: 0,
          ads_clicks: 0,
          target_acos_percent: 12,
          suggested_budget: 0,
          lost_impression_share_budget: 0,
          lost_impression_share_rank: 0,
          analyst_notes: '',
          status: 'approved',
        },
  )

  const setValue = (key: string, value: string) => {
    setForm((current) => ({ ...current, [key]: ['title', 'listing_type', 'analyst_notes', 'status'].includes(key) ? value : Number(value) }))
  }

  const groups: Array<[string, Array<[string, string, string]>]> = [
    ['Identificação', [['title', 'Título da análise', 'text'], ['listing_type', 'Modalidade', 'select'], ['sale_price', 'Preço de venda', 'number']]],
    ['Custos e encargos', [['cogs', 'COGS unitário', 'number'], ['packaging_cost', 'Embalagem', 'number'], ['platform_fee_percent', 'Tarifa ML', 'number'], ['tax_rate_percent', 'Imposto', 'number']]],
    ['Canal orgânico', [['organic_revenue', 'Receita orgânica', 'number'], ['organic_units', 'Unidades orgânicas', 'number'], ['organic_clicks', 'Cliques orgânicos', 'number']]],
    ['Publicidade', [['current_revenue', 'Receita Ads', 'number'], ['current_spend', 'Gasto Ads', 'number'], ['ads_units', 'Unidades Ads', 'number'], ['ads_clicks', 'Cliques Ads', 'number']]],
  ]

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="analysis-modal-title">
        <div className="modal-header"><div><span>NOVA ANÁLISE</span><h2 id="analysis-modal-title">{item ? 'Editar anúncio / SKU' : 'Cadastrar anúncio / SKU'}</h2></div><button onClick={close}>×</button></div>
        <div className="modal-body">
          {groups.map(([title, fields]) => (
            <section className="form-section" key={title}>
              <h3>{title}</h3>
              <div className="form-grid">
                {fields.map(([key, label, type]) => (
                  <label key={key}><span>{label}</span>
                    {type === 'select' ? (
                      <select value={String(form[key])} onChange={(event) => setValue(key, event.target.value)}><option value="premium">Premium</option><option value="classico">Clássico</option></select>
                    ) : (
                      <input type={type} value={String(form[key] ?? '')} onChange={(event) => setValue(key, event.target.value)} />
                    )}
                  </label>
                ))}
              </div>
            </section>
          ))}
          <section className="form-section"><h3>Notas do analista</h3><textarea value={String(form.analyst_notes)} onChange={(event) => setValue('analyst_notes', event.target.value)} /></section>
        </div>
        <div className="modal-footer"><button className="secondary-button" onClick={close}>Cancelar</button><button className="primary-button" disabled={loading} onClick={() => submit(form)}>{loading ? 'Processando...' : 'Salvar & recalcular'}</button></div>
      </div>
    </div>
  )
}
