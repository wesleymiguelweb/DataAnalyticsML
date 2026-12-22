import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ChevronDown, ChevronUp, FileSpreadsheet, Layers, Receipt, Sparkles, X } from 'lucide-react'
import { Button } from '../design-system/Button'
import { api } from '../lib/api'

type BatchesResponse = {
  total?: number
}

const DISMISS_KEY = 'dash-analytics:sample-banner-dismissed'

function readDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Faixa de modo demonstração / primeiros passos.
 * Só aparece quando nenhuma planilha real foi publicada ainda (`total === 0`).
 * Nunca simula sincronização em tempo real: deixa claro que a operação é local-first.
 */
export function SampleModeBanner({ onNavigate }: { onNavigate: (view: string) => void }) {
  const [dismissed, setDismissed] = useState(readDismissed)
  const [expanded, setExpanded] = useState(false)

  const batchesQuery = useQuery({
    queryKey: ['datasets', 'batches', 'mode-check'],
    queryFn: () => api<BatchesResponse>('/api/v1/datasets/batches?page=1&page_size=1'),
    staleTime: 30_000,
  })

  if (dismissed || batchesQuery.isLoading || batchesQuery.isError) return null
  if ((batchesQuery.data?.total ?? 0) > 0) return null

  const dismiss = () => {
    setDismissed(true)
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // sessionStorage pode estar bloqueado em navegação privada restrita.
    }
  }

  return (
    <aside
      role="status"
      aria-label="Modo demonstração e primeiros passos"
      className="mx-auto w-full max-w-[1500px] px-7 pt-4 max-md:px-3.5 print:hidden"
    >
      <div className="rounded-xl border border-brand/25 bg-surface px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-lime-soft text-lime-ink">
              <Sparkles size={16} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-sm font-semibold text-ink">Modo demonstração ativo</strong>
                <span className="inline-flex items-center rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-muted">
                  Local-first · sem vínculo externo
                </span>
              </div>
              <p className="m-0 mt-0.5 text-xs leading-relaxed text-muted">
                Nenhuma planilha real foi publicada ainda. Os exemplos ajudam a explorar o fluxo — importe seus relatórios CSV/XLSX do Mercado Livre para ver os números da sua loja.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? 'Ocultar guia' : 'Primeiros passos'}
              {expanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
            </Button>
            <Button size="sm" variant="primary" onClick={() => onNavigate('import')}>
              Importar planilhas <ArrowRight size={14} aria-hidden />
            </Button>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Ocultar aviso de modo demonstração"
              className="grid size-8 cursor-pointer place-items-center rounded-sm border border-transparent bg-transparent text-muted transition-colors hover:bg-surface-subtle hover:text-ink"
            >
              <X size={15} aria-hidden />
            </button>
          </div>
        </div>

        {expanded && (
          <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-line-subtle pt-3 md:grid-cols-3">
            <div className="flex flex-col justify-between gap-2 rounded-lg border border-line-subtle bg-surface-subtle p-3">
              <div className="flex items-start gap-2.5">
                <FileSpreadsheet size={16} className="mt-0.5 shrink-0 text-brand-ink" aria-hidden />
                <div>
                  <strong className="block text-xs font-semibold text-ink">1. Planilha de Vendas</strong>
                  <p className="m-0 mt-0.5 text-xs text-muted">
                    Destrava faturamento do mês, DRE por pedido e SKU, fluxo de caixa e cancelamentos.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="secondary" className="self-start" onClick={() => onNavigate('import')}>
                Ir para Importar
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-2 rounded-lg border border-line-subtle bg-surface-subtle p-3">
              <div className="flex items-start gap-2.5">
                <Layers size={16} className="mt-0.5 shrink-0 text-brand-ink" aria-hidden />
                <div>
                  <strong className="block text-xs font-semibold text-ink">2. Relatórios de Ads</strong>
                  <p className="m-0 mt-0.5 text-xs text-muted">
                    Habilita diagnóstico por campanha, ACOS/ROAS, funil e controle de verba por marca.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="secondary" className="self-start" onClick={() => onNavigate('ads-diagnosis')}>
                Ver Publicidade
              </Button>
            </div>

            <div className="flex flex-col justify-between gap-2 rounded-lg border border-line-subtle bg-surface-subtle p-3">
              <div className="flex items-start gap-2.5">
                <Receipt size={16} className="mt-0.5 shrink-0 text-brand-ink" aria-hidden />
                <div>
                  <strong className="block text-xs font-semibold text-ink">3. Custos e Impostos</strong>
                  <p className="m-0 mt-0.5 text-xs text-muted">
                    Cadastre CMV por SKU e alíquota efetiva para liberar margem real (sem preencher zeros).
                  </p>
                </div>
              </div>
              <Button size="sm" variant="secondary" className="self-start" onClick={() => onNavigate('planning')}>
                Abrir Custos e despesas
              </Button>
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
