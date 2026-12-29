import { useQuery } from '@tanstack/react-query'
import { StatusPill } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { formatDate } from '../../lib/format'

type Window = { from: string; to: string; days: number; recent: boolean }
export type AdsExports = {
  status: 'ok'; history: { from: string; to: string }; limit_days: number
  items: Array<{ kind: string; label: string; where: string; split: string; why: string; from: string | null; to: string | null; days: number; windows: Window[]; export_by: string | null }>
  tests: { now: number; min_days: number; listing_windows: number }
}

/** Datas exatas para baixar os relatórios de Ads, limitados a 90 dias por arquivo. Regras em docs/contracts/ads_exports.md. */
export function AdsExportsPanel() {
  const query = useQuery({ queryKey: ['ads-exports'], queryFn: () => api<AdsExports>('/api/v1/data/ads-exports') })
  return (
    <section className="surface-card flex flex-col gap-3 p-4" aria-labelledby="dq-exports">
      <div>
        <h3 id="dq-exports" className="m-0 text-lg font-bold text-ink">Relatórios de publicidade para baixar</h3>
        <p className="mt-1 mb-0 max-w-4xl text-sm leading-relaxed text-muted">Cada arquivo do Mercado Ads cobre no máximo 90 dias. Use estas datas: as janelas se encostam sem repetir dia, e o app junta tudo.</p>
      </div>
      <QueryBoundary query={query} lines={4}>
        {(data) => {
          const deadline = data.items.map((i) => i.export_by).filter((d): d is string => d !== null).sort()[0]
          return (
            <>
              <ul className="m-0 flex list-none flex-col gap-4 p-0">
                {data.items.map((i) => (
                  <li key={i.kind} className="flex flex-col gap-1 border-t border-line pt-3">
                    <span className="flex flex-wrap items-center gap-2 text-sm text-ink"><strong>{i.label}</strong>
                      {i.windows.length === 0 ? <StatusPill tone="positive">Completo</StatusPill> : <StatusPill tone="warning">{i.windows.length === 1 ? 'Falta 1 arquivo' : `Faltam ${i.windows.length} arquivos`}</StatusPill>}
                    </span>
                    <span className="text-sm text-muted">{i.why} {i.days > 0 ? `Já tem ${i.days} dias, até ${formatDate(i.to)}.` : 'Nada importado.'}</span>
                    {i.windows.length > 0 && <span className="text-xs text-muted">{i.where}, dados <strong>{i.split}</strong></span>}
                    {i.windows.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-2 p-0">{i.windows.map((w) => <li key={w.from} className="rounded-sm border border-line px-2 py-1 text-sm text-ink tabular-nums">{formatDate(w.from)} a {formatDate(w.to)} <span className="text-xs text-muted">({w.days} {w.days === 1 ? 'dia' : 'dias'}{w.recent ? '' : ', antigo'})</span></li>)}</ul>}
                  </li>
                ))}
              </ul>
              <p className="m-0 max-w-4xl text-sm leading-relaxed text-ink">
                <strong>Comece pela janela mais nova.</strong> As marcadas como antigas só saem se o Mercado Ads deixar escolher datas com mais de 90 dias. Se ele só mostrar os últimos 90, esse passado não volta: o que resta é não perder o que vem.
                {deadline && ` Nesse caso, baixe de novo até ${formatDate(deadline)}.`}
              </p>
              <p className="m-0 max-w-4xl text-sm leading-relaxed text-muted">
                O critério de distribuição da verba foi testado em {data.tests.now} {data.tests.now === 1 ? 'período' : 'períodos'}. Em Anúncios patrocinados, dividir por mês vale mais que um arquivo de 90 dias em uma linha só: três meses são três testes; uma linha única é um.
              </p>
            </>
          )
        }}
      </QueryBoundary>
    </section>
  )
}
