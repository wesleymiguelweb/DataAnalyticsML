import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, FolderInput, RefreshCw } from 'lucide-react'
import { Callout, StatusPill } from '../../design-system/primitives'
import { api, upload } from '../../lib/api'
import { copyText } from '../../lib/clipboard'
import { formatDateTime } from '../../lib/format'

type InboxResult = {
  file: string
  at: string
  status: 'publicado' | 'nao_usado' | 'erro'
  label: string | null
  message: string
  moved_to: string | null
  warnings?: string[]
}

type InboxStatus =
  | { enabled: false; reason: string }
  | { enabled: true; path: string; pending: string[]; last_run: string | null; last_error: string | null; history: InboxResult[] }

const TONE = { publicado: 'positive', nao_usado: 'warning', erro: 'negative' } as const
const LABEL = { publicado: 'Publicado', nao_usado: 'Não usado', erro: 'Erro' } as const

async function syncNow(): Promise<{ status: string; message?: string; results: InboxResult[]; waiting?: string[] }> {
  return upload('/api/v1/ml-reports/inbox/sync', new FormData())
}

/**
 * Pasta de entrada: as exportações do Mercado Livre soltas na pasta são publicadas sem passar pela tela.
 * Só existe quando o app roda no mesmo computador da pasta (uso pessoal); hospedado, a tela explica por quê.
 */
export function InboxPanel({ compact = false }: { compact?: boolean }) {
  const queryClient = useQueryClient()
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)
  const status = useQuery({ queryKey: ['inbox-status'], queryFn: () => api<InboxStatus>('/api/v1/ml-reports/inbox'), refetchInterval: 30_000 })
  const sync = useMutation({
    mutationFn: syncNow,
    onSuccess: async (data) => {
      await queryClient.invalidateQueries({ queryKey: ['inbox-status'] }, { cancelRefetch: false })
      if (data.results.some((r) => r.status === 'publicado')) await queryClient.invalidateQueries(undefined, { cancelRefetch: false })
    },
  })
  const data = status.data
  if (!data) return null

  return (
    <section className="inbox cg-panel" aria-labelledby="inbox-title">
      <div className="inbox__head">
        <FolderInput size={20} aria-hidden="true" />
        <div>
          <h3 id="inbox-title">Pasta de entrada</h3>
          <p>
            Salve as exportações do Mercado Livre nesta pasta. O app lê a pasta a cada poucos minutos (e quando você clica em Sincronizar),
            publica o que reconhece e move cada arquivo para <b>processados</b>, <b>nao-usados</b> ou <b>com-erro</b>, com o motivo num .txt ao lado.
            As mesmas regras da importação pela tela valem aqui.
          </p>
        </div>
      </div>

      {!data.enabled ? (
        <Callout tone="info" title="Pasta desligada neste servidor">{data.reason}</Callout>
      ) : (
        <>
          <div className="inbox__path">
            <span>Pasta:</span>
            <code>{data.path}</code>
            <button type="button" className="link-button" onClick={() => void copyText(data.path).then((ok) => setCopied(ok ? 'ok' : 'fail'))}><Copy size={12} /> copiar</button>
            {copied === 'ok' && <span role="status">copiado</span>}
            {copied === 'fail' && <span role="status">não foi possível copiar: selecione o caminho ao lado</span>}
            <span>· {data.pending.length ? `${data.pending.length} arquivo(s) esperando` : 'nenhum arquivo esperando'}</span>
            {data.last_run && <span>· última leitura {formatDateTime(data.last_run)}</span>}
          </div>
          <div className="ml-import__actions">
            <button type="button" className="primary-button" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw size={14} /> {sync.isPending ? 'Lendo a pasta…' : 'Sincronizar agora'}
            </button>
          </div>
          {sync.isError && <Callout tone="negative" title="Não deu certo">{(sync.error as Error).message}</Callout>}
          {sync.data?.status === 'ocupado' && <Callout tone="info" title="Já está lendo">{sync.data.message}</Callout>}
          {sync.data?.waiting && sync.data.waiting.length > 0 && (
            <p className="ml-import__note">Ainda sendo copiados (ficam para a próxima leitura): {sync.data.waiting.join(', ')}.</p>
          )}
          {data.last_error && <Callout tone="warning" title="Última leitura automática falhou">{data.last_error}</Callout>}
          {data.history.length > 0 && (
            <ul className="inbox__list" aria-label="Últimos arquivos da pasta">
              {data.history.slice(0, compact ? 5 : 15).map((item) => (
                <li key={`${item.at}-${item.file}`}>
                  <StatusPill tone={TONE[item.status]}>{LABEL[item.status]}</StatusPill>
                  <span className="inbox__file">{item.file}{item.label ? ` — ${item.label}` : ''}</span>
                  <small>{item.message}{item.moved_to ? ` Movido para ${item.moved_to}.` : ''} {formatDateTime(item.at)}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
