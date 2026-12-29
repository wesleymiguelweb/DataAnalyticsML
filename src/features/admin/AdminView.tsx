import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Database, Download, KeyRound, LogIn, LogOut, Upload, UserCheck, UserPlus, UserX } from 'lucide-react'
import { useLocalRuntime } from '../../lib/useLocalRuntime'
import { api, download, saveBlob, upload } from '../../lib/api'
import { formatDateTime, formatInteger } from '../../lib/format'
import { Callout, SectionHeading } from '../../design-system/primitives'
import { DataTable } from '../../design-system/DataTable'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { usePagedQuery } from '../../api/usePagedQuery'
import { useSession } from '../auth/session'
import { ProfitSettings } from '../settings/ProfitSettings'
import { rollbackBatch } from './rollback'

const HEAD = 'mb-2.5 flex items-center justify-between gap-2'
const HEAD_TITLE = 'm-0 text-xs font-bold text-text'
const HEAD_SPAN = 'text-xs text-faint'
const EMPTY_TEXT = 'text-xs text-muted'
const LABEL = 'grid gap-1'
const LABEL_TEXT = 'text-xs font-bold tracking-wide text-faint uppercase'
const INPUT = 'h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink'
const ACTION_BTN =
  'inline-flex cursor-pointer items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs text-text hover:bg-surface-subtle'
const TABLE_WRAP =
  'table-wrap mt-2.5 w-full [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-line [&_th]:px-1.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_th]:text-muted [&_td]:border-b [&_td]:border-line [&_td]:px-1.5 [&_td]:py-1.5 [&_td]:text-xs [&_td]:text-text [&_td]:tabular-nums'

type AuthStatus = {
  enabled: boolean
  authenticated: boolean
  operators: number
  production?: boolean
  principal: { operator_id: string; name: string; role: string }
}

type Operator = { operator_id: string; name: string; role: string; active: number; created_at: string }

type BackupStatus = {
  enabled: boolean
  reason?: string
  keep?: number
  interval_hours?: number
  count?: number
  latest?: string | null
  last_success?: string | null
  last_error?: string | null
}

type AuditEntry = {
  audit_id: string
  principal: string
  action: string
  entity_type: string
  entity_id: string | null
  before_json: string | null
  after_json: string | null
  reason: string | null
  created_at: string
}

type BatchRow = Record<string, unknown> & { batch_id: string; status: string; dataset_type: string; rows_valid: number }

/** Status do lote em palavras. Os dados de lote revertido ou substituído já saíram do banco (ADR 0019). */
const BATCH_STATUS: Record<string, string> = {
  active: 'Publicado',
  rolled_back: 'Revertido',
  superseded: 'Substituído pelo mesmo arquivo',
}

export function AdminView() {
  const [confirm, setConfirm] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [message, setMessage] = useState('')
  const [operatorId, setOperatorId] = useState('admin')
  const [password, setPassword] = useState('')
  const [newOperator, setNewOperator] = useState({ operator_id: '', name: '', role: 'viewer', password: '' })
  const queryClient = useQueryClient()
  const localRuntime = useLocalRuntime()
  const session = useSession()
  const [passwords, setPasswords] = useState({ current: '', next: '' })
  const [resetFor, setResetFor] = useState<{ operator_id: string; password: string } | null>(null)

  const auth = useQuery({
    queryKey: ['auth-status'],
    queryFn: async () => api<AuthStatus>('/api/v1/auth/status'),
  })

  const loginMutation = useMutation({
    mutationFn: async () => api<AuthStatus>('/api/v1/auth/login', {
      method: 'POST', body: JSON.stringify({ operator_id: operatorId, password }),
    }),
    onSuccess: () => {
      setPassword('')
      queryClient.invalidateQueries(undefined, { cancelRefetch: false })
    },
    onError: () => setMessage('Operador ou senha inválidos.'),
  })

  const setupMutation = useMutation({
    mutationFn: async () => api<AuthStatus>('/api/v1/auth/setup', {
      method: 'POST', body: JSON.stringify({ name: 'Administrador', password }),
    }),
    onSuccess: () => { setPassword(''); queryClient.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: () => setMessage('Não foi possível criar o operador inicial.'),
  })

  const operatorMutation = useMutation({
    mutationFn: async () => api<AuthStatus>('/api/v1/auth/operators', {
      method: 'POST', body: JSON.stringify(newOperator),
    }),
    onSuccess: () => { setNewOperator({ operator_id: '', name: '', role: 'viewer', password: '' }); queryClient.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: () => setMessage('Não foi possível criar o operador.'),
  })

  const logout = async () => {
    if (session.enabled) {
      await session.logout()
      return
    }
    await api('/api/v1/auth/logout', { method: 'POST' })
    queryClient.invalidateQueries(undefined, { cancelRefetch: false })
  }

  const isAdmin = auth.data?.authenticated && auth.data.principal.role === 'admin'
  const operators = useQuery({
    queryKey: ['auth-operators'],
    queryFn: async () => (await api<{ items: Operator[] }>('/api/v1/auth/operators')).items,
    enabled: Boolean(isAdmin),
  })
  const backupStatus = useQuery({
    queryKey: ['admin-backup-status'],
    queryFn: async () => api<BackupStatus>('/api/v1/admin/backup/status'),
    enabled: Boolean(isAdmin) || (auth.data !== undefined && !auth.data.enabled),
  })

  const passwordMutation = useMutation({
    mutationFn: async () => api<{ changed: boolean }>('/api/v1/auth/password', {
      method: 'POST', body: JSON.stringify({ current_password: passwords.current, new_password: passwords.next }),
    }),
    onSuccess: () => { setPasswords({ current: '', next: '' }); setMessage('Senha trocada. As outras sessões abertas foram encerradas.') },
    onError: (error: Error) => setMessage(error.message),
  })

  const activeMutation = useMutation({
    mutationFn: async ({ operatorId: id, active }: { operatorId: string; active: boolean }) =>
      api<unknown>(`/api/v1/auth/operators/${encodeURIComponent(id)}/active`, {
        method: 'POST', body: JSON.stringify({ active }),
      }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['auth-operators'] }, { cancelRefetch: false }) },
    onError: (error: Error) => setMessage(error.message),
  })

  const resetMutation = useMutation({
    mutationFn: async () => api<unknown>(`/api/v1/auth/operators/${encodeURIComponent(resetFor?.operator_id ?? '')}/password`, {
      method: 'POST', body: JSON.stringify({ new_password: resetFor?.password ?? '' }),
    }),
    onSuccess: () => { setMessage(`Senha de ${resetFor?.operator_id} redefinida. Entregue a nova senha por um canal seguro.`); setResetFor(null) },
    onError: (error: Error) => setMessage(error.message),
  })

  const unlocked = Boolean(auth.data?.authenticated || !auth.data?.enabled)
  const audit = usePagedQuery<AuditEntry>({ key: ['admin-audit'], path: '/api/v1/admin/audit', enabled: unlocked })
  const batches = usePagedQuery<BatchRow>({ key: ['admin-batches'], path: '/api/v1/datasets/batches', enabled: unlocked })

  const [rollbackReason, setRollbackReason] = useState('')
  const rollback = useMutation({
    mutationFn: async (batchId: string) => rollbackBatch(batchId, rollbackReason),
    onSuccess: () => { setMessage('Lote revertido.'); queryClient.invalidateQueries(undefined, { cancelRefetch: false }) },
    onError: (error) => setMessage(`Não foi possível reverter o lote. ${error instanceof Error ? error.message : ''}`.trim()),
  })

  const downloadBackup = async () => {
    try {
      const { blob, filename } = await download('/api/v1/admin/backup/export')
      saveBlob(blob, filename ?? 'dash-analytics-backup.zip')
      setMessage('Backup gerado. Guarde o arquivo em local seguro.')
    } catch {
      setMessage('Não foi possível gerar o backup.')
    }
  }

  const restore = async () => {
    if (!file || confirm !== 'RESTORE') {
      setMessage('Selecione o backup e digite RESTORE para confirmar.')
      return
    }
    const form = new FormData()
    form.append('file', file)
    form.append('confirm', confirm)
    try {
      const body = await upload<{ safety_copy?: string } | null>('/api/v1/admin/backup/restore', form)
      setMessage(`Backup restaurado. O estado anterior foi guardado no servidor (${String(body?.safety_copy ?? 'cópia de segurança')}). Recarregue a aplicação.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Falha na restauração.')
    }
  }

  return (
    <div className="content flex flex-col gap-3 font-sans">
      <SectionHeading
        eyebrow="Configurações"
        title="Premissas, acesso e continuidade"
        description={localRuntime ? "Tudo fica gravado neste computador, na pasta data do projeto." : "Análises, orçamento e perfil da empresa ficam no SQLite local. Cada mutação gera um registro append-only."}
      />

      <ProfitSettings />

      <section className="panel p-3.5">
        <div className={HEAD}>
          <h2 className={HEAD_TITLE}>Acesso local</h2>
          <span className={HEAD_SPAN}>{auth.data?.enabled ? (auth.data.authenticated ? `Sessão: ${auth.data.principal.role}` : 'Sessão necessária') : 'Autenticação desativada'}</span>
        </div>
        {auth.data && !auth.data.enabled && (
          <p className="text-xs leading-normal text-muted">Login desativado: uso só nesta máquina.{!localRuntime && <> Para publicar na web, rode com <code>APP_ENV=production</code> (login sempre exigido) — ver <code>docs/DEPLOY.md</code>.</>}</p>
        )}
        {auth.data?.enabled && !auth.data.authenticated && (
          <div className="flex flex-wrap items-end gap-2.5">
            {auth.data.operators === 0 ? (
              <>
                <p className="w-full text-xs leading-normal text-muted">Cadastre o operador inicial (admin). A senha fica armazenada com hash PBKDF2 no SQLite local.</p>
                <label className={LABEL}><span className={LABEL_TEXT}>Senha do administrador (mín. 8)</span><input className={INPUT} type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button type="button" className="primary-button" onClick={() => setupMutation.mutate()} disabled={setupMutation.isPending}><UserPlus size={14} /> Criar operador inicial</button>
              </>
            ) : (
              <>
                <label className={LABEL}><span className={LABEL_TEXT}>Operador</span><input className={INPUT} value={operatorId} onChange={(event) => setOperatorId(event.target.value)} /></label>
                <label className={LABEL}><span className={LABEL_TEXT}>Senha</span><input className={INPUT} type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button type="button" className="primary-button" onClick={() => loginMutation.mutate()} disabled={loginMutation.isPending}><LogIn size={14} /> Entrar</button>
              </>
            )}
          </div>
        )}
        {auth.data?.authenticated && (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs text-muted"><strong>{auth.data.principal.name}</strong> · {auth.data.principal.operator_id} · {auth.data.principal.role}</span>
            <button type="button" className="secondary-button" onClick={() => void logout()}><LogOut size={14} /> Sair</button>
            <div className="mt-2.5 flex w-full flex-wrap items-end gap-2.5 border-t border-line pt-2.5">
              <label className={LABEL}><span className={LABEL_TEXT}>Senha atual</span><input className={INPUT} type="password" autoComplete="current-password" value={passwords.current} onChange={(event) => setPasswords({ ...passwords, current: event.target.value })} /></label>
              <label className={LABEL}><span className={LABEL_TEXT}>Nova senha (mín. 8)</span><input className={INPUT} type="password" autoComplete="new-password" value={passwords.next} onChange={(event) => setPasswords({ ...passwords, next: event.target.value })} /></label>
              <button type="button" className="secondary-button" onClick={() => passwordMutation.mutate()} disabled={passwordMutation.isPending || passwords.next.length < 8 || !passwords.current}><KeyRound size={14} /> Trocar minha senha</button>
            </div>
            {auth.data.principal.role === 'admin' && (
              <div className="mt-2.5 flex w-full flex-wrap items-end gap-2.5 border-t border-line pt-2.5">
                <label className={LABEL}><span className={LABEL_TEXT}>ID</span><input className={INPUT} value={newOperator.operator_id} onChange={(event) => setNewOperator({ ...newOperator, operator_id: event.target.value })} /></label>
                <label className={LABEL}><span className={LABEL_TEXT}>Nome</span><input className={INPUT} value={newOperator.name} onChange={(event) => setNewOperator({ ...newOperator, name: event.target.value })} /></label>
                <label className={LABEL}><span className={LABEL_TEXT}>Papel</span><select className={INPUT} value={newOperator.role} onChange={(event) => setNewOperator({ ...newOperator, role: event.target.value })}><option value="admin">admin</option><option value="manager">manager</option><option value="analyst">analyst</option><option value="viewer">viewer</option></select></label>
                <label className={LABEL}><span className={LABEL_TEXT}>Senha (mín. 8)</span><input className={INPUT} type="password" autoComplete="new-password" value={newOperator.password} onChange={(event) => setNewOperator({ ...newOperator, password: event.target.value })} /></label>
                <button type="button" className="secondary-button" onClick={() => operatorMutation.mutate()} disabled={operatorMutation.isPending}><UserPlus size={14} /> Novo operador</button>
              </div>
            )}
            {isAdmin && operators.data && (
              <div className={TABLE_WRAP}>
                <table>
                  <thead><tr><th>Operador</th><th>Nome</th><th>Papel</th><th>Situação</th><th></th></tr></thead>
                  <tbody>
                    {operators.data.map((operator) => {
                      const self = operator.operator_id === auth.data?.principal.operator_id
                      const resetting = resetFor?.operator_id === operator.operator_id
                      return (
                        <tr key={operator.operator_id}>
                          <td>{operator.operator_id}</td>
                          <td>{operator.name}</td>
                          <td>{operator.role}</td>
                          <td>{operator.active ? 'Ativo' : 'Desativado'}</td>
                          <td className="flex flex-wrap items-center gap-1.5">
                            {!self && (
                              <button type="button" className={ACTION_BTN} onClick={() => activeMutation.mutate({ operatorId: operator.operator_id, active: !operator.active })}>
                                {operator.active ? <><UserX size={12} /> Desativar</> : <><UserCheck size={12} /> Reativar</>}
                              </button>
                            )}
                            {!self && !resetting && (
                              <button type="button" className={ACTION_BTN} onClick={() => setResetFor({ operator_id: operator.operator_id, password: '' })}><KeyRound size={12} /> Redefinir senha</button>
                            )}
                            {resetting && (
                              <span className="inline-flex gap-1.5">
                                <input className={INPUT} type="password" autoComplete="new-password" placeholder="nova senha (mín. 8)" value={resetFor.password} onChange={(event) => setResetFor({ ...resetFor, password: event.target.value })} />
                                <button type="button" className={ACTION_BTN} disabled={resetFor.password.length < 8 || resetMutation.isPending} onClick={() => resetMutation.mutate()}>Salvar</button>
                                <button type="button" className={ACTION_BTN} onClick={() => setResetFor(null)}>Cancelar</button>
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 gap-3 min-[761px]:grid-cols-[minmax(0,1.5fr)_minmax(260px,0.7fr)]">
        <article className="panel p-3.5">
          <div className={HEAD}><h2 className={HEAD_TITLE}>Trilha de auditoria</h2><span className={HEAD_SPAN}>{audit.query.data ? `${formatInteger(audit.query.data.total)} evento(s)` : ''}</span></div>
          <QueryBoundary
            query={audit.query}
            idle={<p className={EMPTY_TEXT}>Entre para ver a trilha.</p>}
            isEmpty={(data) => data.total === 0}
            empty={{ title: 'Nenhuma mutação registrada ainda', description: 'Cada alteração de análise, orçamento, perfil ou lote aparece aqui.' }}
          >
            {(data) => (
              <DataTable
                rows={data.items}
                getRowId={(entry) => entry.audit_id}
                caption="Trilha de auditoria"
                server={{ page: audit.page, pageSize: audit.pageSize, total: data.total, onPageChange: audit.setPage, onPageSizeChange: audit.setPageSize, busy: audit.busy }}
                columns={[
                  { id: 'when', header: 'Quando', cell: (entry) => formatDateTime(entry.created_at) },
                  { id: 'action', header: 'Ação', cell: (entry) => <strong>{entry.action}</strong> },
                  { id: 'entity', header: 'Entidade', cell: (entry) => entry.entity_id ?? entry.entity_type },
                  { id: 'principal', header: 'Principal', cell: (entry) => entry.principal },
                  { id: 'reason', header: 'Motivo', cell: (entry) => entry.reason ?? '—' },
                ]}
              />
            )}
          </QueryBoundary>
        </article>

        <article className="panel p-3.5">
          <div className={HEAD}><h2 className={HEAD_TITLE}>Backup e restauração</h2><Database size={16} /></div>
          {localRuntime ? (
            <p className="text-xs leading-normal text-muted">Para fazer backup, feche o app e copie a pasta <code>data</code> do projeto para outro lugar. Para restaurar, coloque a cópia de volta no mesmo lugar e abra o app.</p>
          ) : <>
          <p className="text-xs leading-normal text-muted">O arquivo contém o banco com perfil, importações, regras, orçamento e auditoria. A restauração valida o arquivo, guarda uma cópia do estado atual no servidor e então substitui os dados.</p>
          {backupStatus.data && (
            backupStatus.data.enabled ? (
              <p className="rounded-md bg-surface-subtle p-2 text-xs leading-normal text-muted">
                Backup automático no servidor: a cada {backupStatus.data.interval_hours} h, mantém {backupStatus.data.keep}.
                {' '}{backupStatus.data.latest ? `Último: ${backupStatus.data.latest}.` : 'Nenhum gravado ainda.'}
                {backupStatus.data.last_error ? ` Falha recente: ${backupStatus.data.last_error}` : ''}
              </p>
            ) : (
              <p className="rounded-md bg-surface-subtle p-2 text-xs leading-normal text-muted">Backup automático desligado no servidor. Baixe o backup com frequência ou defina <code>DASH_BACKUP_DIR</code>.</p>
            )
          )}
          <button type="button" className="secondary-button" onClick={() => void downloadBackup()}><Download size={14} /> Baixar backup</button>
          <label className={`${LABEL} my-2.5 min-w-0`}><span className={LABEL_TEXT}>Arquivo `.zip`</span><input className={`${INPUT} w-full min-w-0`} type="file" accept=".zip" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          <label className={`${LABEL} my-2.5`}><span className={LABEL_TEXT}>Confirmação (digite RESTORE)</span><input className={INPUT} value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
          <button type="button" className="primary-button" onClick={() => void restore()}><Upload size={14} /> Restaurar</button>
          </>}
          {message && <Callout tone="info" title="Resultado">{message}</Callout>}
        </article>

        <article className="panel p-3.5">
          <div className={HEAD}><h2 className={HEAD_TITLE}>Lotes importados</h2><span className={HEAD_SPAN}>{batches.query.data ? `${formatInteger(batches.query.data.total)} lote(s)` : ''}</span></div>
          <label className={`${LABEL} mb-2.5`}><span className={LABEL_TEXT}>Motivo do rollback</span><input className={INPUT} value={rollbackReason} onChange={(event) => setRollbackReason(event.target.value)} placeholder="lote incorreto" /></label>
          <Callout tone="warning" title="Reverter apaga os dados do lote">O que ele tinha substituído já foi apagado quando ele foi publicado. Para corrigir, importe de novo o arquivo certo.</Callout>
          <QueryBoundary
            query={batches.query}
            idle={<p className={EMPTY_TEXT}>Entre para ver os lotes.</p>}
            isEmpty={(data) => data.total === 0}
            empty={{ title: 'Nenhum lote importado', description: 'Os lotes publicados em Importar dados aparecem aqui, com a opção de reverter.' }}
          >
            {(data) => (
              <DataTable
                rows={data.items}
                getRowId={(batch) => batch.batch_id}
                caption="Lotes importados"
                server={{ page: batches.page, pageSize: batches.pageSize, total: data.total, onPageChange: batches.setPage, onPageSizeChange: batches.setPageSize, busy: batches.busy || rollback.isPending }}
                columns={[
                  { id: 'batch', header: 'Lote', cell: (batch) => `${batch.batch_id.slice(0, 12)}…` },
                  { id: 'dataset', header: 'Base', cell: (batch) => batch.dataset_type },
                  { id: 'rows', header: 'Linhas', align: 'right', cell: (batch) => formatInteger(batch.rows_valid) },
                  { id: 'status', header: 'Status', cell: (batch) => BATCH_STATUS[batch.status] ?? batch.status },
                  { id: 'actions', header: '', cell: (batch) => batch.status === 'active'
                    ? <button type="button" className={ACTION_BTN} disabled={rollback.isPending} onClick={() => rollback.mutate(batch.batch_id)}>Reverter</button>
                    : null },
                ]}
              />
            )}
          </QueryBoundary>
        </article>
      </section>
    </div>
  )
}
