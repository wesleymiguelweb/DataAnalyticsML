import { useState } from 'react'
import { formatInteger, formatMoney, formatPercent } from '../../lib/format'
import type { YoYDiagnosis, YoYDiagnosisGroup, YoYDiagnosisProduct } from './types'

type Props = { diagnosis: YoYDiagnosis; priorYear: number; onOpenSku: (sku: string) => void; onSetIncludesCancelled: (value: boolean) => void }
type Context = 'produto' | 'marca' | 'canal' | 'mes'
type ProductList = 'byValue' | 'byPct' | 'stopped'

const brl = (v: number) => formatMoney(v.toFixed(2), 'BRL')
const pct = (v: number | null) => (v === null ? '—' : formatPercent(v.toFixed(1), { decimals: 1, signed: true }))
const tone = (v: number | null) => (v === null || v === 0 ? '' : v > 0 ? 'yoy-delta--pos' : 'yoy-delta--neg')

const CONTEXTS: Array<{ id: Context; label: string }> = [
  { id: 'produto', label: 'Produto' },
  { id: 'marca', label: 'Marca' },
  { id: 'canal', label: 'Canal' },
  { id: 'mes', label: 'Mês' },
]
const PRODUCT_LISTS: Array<{ id: ProductList; label: string }> = [
  { id: 'byValue', label: 'Maior perda em R$' },
  { id: 'byPct', label: 'Maior queda em %' },
  { id: 'stopped', label: 'Sem venda no ano' },
]
const DRIVER_LABELS: Record<YoYDiagnosisProduct['driver'], string> = {
  sem_venda: 'Sem venda',
  volume: 'Menos unidades',
  preco: 'Preço menor',
}

function Segmented<T extends string>(props: {
  label: string
  options: Array<{ id: T; label: string }>
  value: T
  onChange: (id: T) => void
}) {
  return (
    <div className="cg-segmented" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={props.value === o.id}
          className={props.value === o.id ? 'is-active' : ''}
          onClick={() => props.onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function GroupTable({ rows, head, priorYear }: { rows: YoYDiagnosisGroup[]; head: string; priorYear: number }) {
  return (
    <table className="yoy-table">
      <thead>
        <tr>
          <th>{head}</th>
          <th className="is-num">{priorYear}</th>
          <th className="is-num">Atual</th>
          <th className="is-num">Diferença</th>
          <th className="is-num">%</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td>{r.label}</td>
            <td className="is-num">{brl(r.priorRevenue)}</td>
            <td className="is-num">{brl(r.currentRevenue)}</td>
            <td className={`is-num ${tone(r.deltaRevenue)}`}>{brl(r.deltaRevenue)}</td>
            <td className={`is-num ${tone(r.deltaPct)}`}>{pct(r.deltaPct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function YoYDiagnosisPanel({ diagnosis, priorYear, onOpenSku, onSetIncludesCancelled }: Props) {
  const [context, setContext] = useState<Context>('produto')
  const [list, setList] = useState<ProductList>('byValue')
  const { products } = diagnosis
  const productRows = products[list]
  const groups = context === 'marca' ? diagnosis.brands : context === 'canal' ? diagnosis.channels : diagnosis.months

  const note =
    context === 'produto'
      ? list === 'byPct'
        ? `Só produtos que ainda vendem e faturaram ${brl(products.pctMinPriorRevenue)} ou mais no período de ${priorYear}.`
        : `${formatInteger(products.decliningCount)} produtos perderam ${brl(products.totalLoss)}; os demais ganharam ${brl(products.totalGain)}.`
      : context === 'marca'
        ? `${brl(diagnosis.unlinkedCurrentRevenue)} da venda atual não têm marca identificada e ficam fora desta lista.`
        : context === 'canal'
          ? 'A conta 02 fica fora: não há venda atual identificada para ela.'
          : diagnosis.priorYearIsComplete
            ? `O mês em aberto é comparado com o mês inteiro de ${priorYear}.`
            : 'O último mês é comparado até o mesmo dia nos dois anos.'

  return (
    <>
      <section className="yoy-panel" aria-label="Resumo da comparação">
        <div className="yoy-panel__head">
          <h2 className="yoy-panel__title">O que mudou contra {priorYear}</h2>
          <Segmented
            label={`Cancelados na base ${priorYear}`}
            options={[
              { id: 'sim', label: `Base ${priorYear} inclui cancelados` },
              { id: 'nao', label: 'Não inclui' },
            ]}
            value={diagnosis.baseIncludesCancelled ? 'sim' : 'nao'}
            onChange={(id) => onSetIncludesCancelled(id === 'sim')}
          />
        </div>
        <ul className="yoy-diag-list">
          {diagnosis.statements.map((s) => (
            <li key={s.context}>
              <strong>{s.title}</strong>
              <span>{s.detail}</span>
            </li>
          ))}
        </ul>
        {diagnosis.scenarios.length > 1 && (
          <div className="yoy-table-wrap">
            <table className="yoy-table">
              <caption className="yoy-diag-caption">Quanto o resultado muda conforme a premissa</caption>
              <thead>
                <tr>
                  <th>Leitura</th>
                  <th className="is-num">{priorYear}</th>
                  <th className="is-num">Atual</th>
                  <th className="is-num">Diferença</th>
                  <th className="is-num">%</th>
                </tr>
              </thead>
              <tbody>
                {diagnosis.scenarios.map((s) => (
                  <tr key={s.id}>
                    <td>{s.label}</td>
                    <td className="is-num">{brl(s.priorRevenue)}</td>
                    <td className="is-num">{brl(s.currentRevenue)}</td>
                    <td className={`is-num ${tone(s.deltaRevenue)}`}>{brl(s.deltaRevenue)}</td>
                    <td className={`is-num ${tone(s.deltaPct)}`}>{pct(s.deltaPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="yoy-panel" aria-label="Principais quedas">
        <div className="yoy-panel__head">
          <div>
            <h2 className="yoy-panel__title">Principais quedas</h2>
            <p className="yoy-panel__subtitle">{note}</p>
          </div>
          <div className="yoy-toolbar__group">
            <Segmented label="Ver quedas por" options={CONTEXTS} value={context} onChange={setContext} />
            {context === 'produto' && (
              <Segmented label="Ordenar produtos por" options={PRODUCT_LISTS} value={list} onChange={setList} />
            )}
          </div>
        </div>
        <div className="yoy-table-wrap">
          {(context === 'produto' ? productRows.length : groups.length) === 0 ? (
            <p className="yoy-note">Nada a mostrar neste recorte.</p>
          ) : context === 'produto' ? (
            <table className="yoy-table">
              <thead>
                <tr>
                  <th>Produto e marca</th>
                  <th className="is-num">{priorYear}</th>
                  <th className="is-num">Atual</th>
                  <th className="is-num">Diferença</th>
                  <th className="is-num">%</th>
                  <th className="is-num">Unidades</th>
                  <th className="is-num">Peso na perda</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {productRows.map((p) => (
                  <tr key={p.sku}>
                    <td>
                      <button type="button" className="yoy-link-btn" onClick={() => onOpenSku(p.sku)}>
                        {p.sku}
                      </button>
                      <div className="yoy-diag-desc" title={p.description}>
                        {p.description}
                      </div>
                      <div className="yoy-diag-desc">{p.brand}</div>
                    </td>
                    <td className="is-num">{brl(p.priorRevenue)}</td>
                    <td className="is-num">{brl(p.currentRevenue)}</td>
                    <td className="is-num yoy-delta--neg">{brl(p.deltaRevenue)}</td>
                    <td className="is-num yoy-delta--neg">{pct(p.deltaPct)}</td>
                    <td className="is-num">
                      {formatInteger(p.priorUnits)} → {formatInteger(p.currentUnits)}
                    </td>
                    <td className="is-num">{formatPercent(p.shareOfLossPct.toFixed(1), { decimals: 1 })}</td>
                    <td>{DRIVER_LABELS[p.driver]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <GroupTable
              rows={groups}
              priorYear={priorYear}
              head={context === 'marca' ? 'Marca' : context === 'canal' ? 'Canal' : 'Mês'}
            />
          )}
        </div>
      </section>

      {diagnosis.pending.length > 0 && (
        <section className="yoy-panel" aria-label="Dados que faltam">
          <div className="yoy-panel__head">
            <h2 className="yoy-panel__title">Dados que faltam para explicar a queda</h2>
          </div>
          <ul className="yoy-diag-list">
            {diagnosis.pending.map((p) => (
              <li key={p.id}>
                <strong>{p.title}</strong>
                <span>
                  {p.impact} {p.request}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
