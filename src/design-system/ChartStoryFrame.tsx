import { useState, type ReactNode } from 'react'
import { ArrowRight, Table2 } from 'lucide-react'
import { DataStateBadge } from './primitives'

export type ChartStoryTab<T extends string = string> = {
  id: T
  label: string
}

export type ChartStoryNextStep = {
  label: string
  hint?: string
  onClick: () => void
  tone?: 'primary' | 'secondary'
}

export type ChartStoryTableData = {
  caption: string
  columns: string[]
  rows: string[][]
}

/**
 * Moldura editorial orientada a resultados para gráficos (Storytelling + Fonte + Próximo Passo).
 *
 * Mantém um único nível de elevação, separadores tipográficos em vez de pílulas soltas,
 * leitura imediata do achado e ação sugerida conectada ao fluxo operacional.
 */
export function ChartStoryFrame<T extends string = string>({
  eyebrow,
  title,
  finding,
  description,
  sourceLabel,
  dataAsOf,
  coverageStatus,
  tabs,
  activeTab,
  onTabChange,
  actions,
  nextStep,
  tableData,
  children,
  className = '',
}: {
  eyebrow?: string
  title: string
  finding?: string | null
  description?: ReactNode
  sourceLabel?: string | null
  dataAsOf?: string | null
  coverageStatus?: string | null
  tabs?: Array<ChartStoryTab<T>>
  activeTab?: T
  onTabChange?: (tab: T) => void
  actions?: ReactNode
  nextStep?: ChartStoryNextStep | null
  tableData?: ChartStoryTableData | null
  children: ReactNode
  className?: string
}) {
  const [tableOpen, setTableOpen] = useState(false)

  return (
    <section className={`ds-story-card ${className}`.trim()}>
      <header className="ds-story-card__head">
        <div className="ds-story-card__copy">
          {eyebrow && <span className="ds-eyebrow">{eyebrow}</span>}
          <h3 className="ds-story-card__title">{title}</h3>
          {finding && <p className="ds-story-card__finding">{finding}</p>}
          {description && <p className="ds-story-card__desc">{description}</p>}
        </div>
        <div className="ds-story-card__controls">
          {tabs && tabs.length > 0 && activeTab && onTabChange && (
            <div className="cg-segmented" role="tablist" aria-label={`Modos de visualização para ${title}`}>
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={activeTab === tab.id ? 'is-active' : ''}
                  onClick={() => onTabChange(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
          {actions}
        </div>
      </header>

      <div className="ds-story-card__body">{children}</div>

      {(sourceLabel || dataAsOf || coverageStatus || nextStep || (tableData && tableData.rows.length > 0)) && (
        <footer className="ds-story-card__foot">
          <div className="ds-story-card__sources">
            {coverageStatus && <DataStateBadge state={coverageStatus} />}
            {sourceLabel && <span>Fonte: {sourceLabel}</span>}
            {sourceLabel && dataAsOf && <span aria-hidden="true">·</span>}
            {dataAsOf && <span>Dados até {dataAsOf}</span>}
          </div>
          <div className="ds-story-card__actions">
            {tableData && tableData.rows.length > 0 && (
              <button
                type="button"
                className="secondary-button ds-story-card__btn"
                aria-expanded={tableOpen}
                onClick={() => setTableOpen((open) => !open)}
              >
                <Table2 size={14} aria-hidden="true" />
                {tableOpen ? 'Ocultar tabela' : 'Ver tabela'}
              </button>
            )}
            {nextStep && (
              <button
                type="button"
                className={`${nextStep.tone === 'primary' ? 'primary-button' : 'secondary-button'} ds-story-card__btn`}
                onClick={nextStep.onClick}
                title={nextStep.hint}
              >
                <span>{nextStep.label}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </footer>
      )}

      {tableOpen && tableData && tableData.rows.length > 0 && (
        <div className="ds-story-card__table-wrap">
          <table className="ds-story-card__table">
            <caption className="sr-only">{tableData.caption}</caption>
            <thead>
              <tr>
                {tableData.columns.map((col, idx) => (
                  <th key={col} scope="col" className={idx > 0 ? 'is-num' : ''}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tableData.rows.map((row, rIdx) => (
                <tr key={`${row[0] ?? 'row'}-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className={cIdx > 0 ? 'is-num' : ''}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
