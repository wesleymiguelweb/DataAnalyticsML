import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Database, Download, LogIn, LogOut, Upload, UserPlus } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { Callout, SectionHeading, Skeleton } from '../../design-system/primitives'
import './AdminView.css'

type AuthStatus = {
  enabled: boolean
  authenticated: boolean
  operators: number
  principal: { operator_id: string; name: string; role: string }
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

export function AdminView() {
  const [confirm, setConfirm] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [message, setMessage] = useState('')
  const [operatorId, setOperatorId] = useState('admin')
  const [password, setPassword] = useState('')
  const [newOperator, setNewOperator] = useState({ operator_id: '', name: '', role: 'viewer', password: '' })
  const queryClient = useQueryClient()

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
      queryClient.invalidateQueries()
    },
    onError: () => setMessage('Operador ou senha inválidos.'),
  })

  const setupMutation = useMutation({
    mutationFn: async () => api<AuthStatus>('/api/v1/auth/setup', {
      method: 'POST', body: JSON.stringify({ name: 'Administrador', password }),
    }),
    onSuccess: () => { setPassword(''); queryClient.invalidateQueries() },
    onError: () => setMessage('Não foi possível criar o operador inicial.'),
  })

  const operatorMutation = useMutation({
    mutationFn: async () => api<AuthStatus>('/api/v1/auth/operators', {
      method: 'POST', body: JSON.stringify(newOperator),
    }),
    onSuccess: () => { setNewOperator({ operator_id: '', name: '', role: 'viewer', password: '' }); queryClient.invalidateQueries() },
    onError: () => setMessage('Não foi possível criar o operador.'),
  })

  const logout = async () => {
    await api('/api/v1/auth/logout', { method: 'POST' })
    queryClient.invalidateQueries()
  }

  const audit = useQuery({
    queryKey: ['admin-audit'],
    queryFn: async () => (await api<{ items: AuditEntry[] }>('/api/v1/admin/audit')).items,
    enabled: auth.data?.authenticated || !auth.data?.enabled,
  })

  const batches = useQuery({
    queryKey: ['admin-batches'],
    queryFn: async () => (await api<{ items: Array<Record<string, unknown> & { batch_id: string; status: string; dataset_type: string; rows_valid: number }> }>('/api/v1/datasets/batches')).items,
    enabled: auth.data?.authenticated || !auth.data?.enabled,
  })

  const [rollbackReason, setRollbackReason] = useState('')
  const rollback = useMutation({
    mutationFn: async (batchId: string) => api<unknown>(`/api/v1/datasets/batches/${batchId}/rollback`, {
      method: 'POST', body: JSON.stringify({ reason: rollbackReason || 'lote incorreto' }),
    }),
    onSuccess: () => { setMessage('Lote revertido.'); queryClient.invalidateQueries() },
    onError: () => setMessage('Não foi possível reverter o lote.'),
  })

  const download = async () => {
    const response = await fetch('/api/v1/admin/backup/export', { method: 'POST' })
    if (!response.ok) {
      setMessage('Não foi possível gerar o backup.')
      return
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'dash-analytics-backup.zip'
    link.click()
    URL.revokeObjectURL(url)
    setMessage('Backup gerado. Guarde o arquivo em local seguro.')
  }

  const restore = async () => {
    if (!file || confirm !== 'RESTORE') {
      setMessage('Selecione o backup e digite RESTORE para confirmar.')
      return
    }
    const form = new FormData()
    form.append('file', file)
    form.append('confirm', confirm)
    const response = await fetch('/api/v1/admin/backup/restore', { method: 'POST', body: form })
    const body = await response.json().catch(() => null)
    setMessage(response.ok ? 'Backup restaurado. Recarregue a aplicação.' : String(body?.detail ?? 'Falha na restauração.'))
  }

  return (
    <div className="content admin-view">
      <SectionHeading
        eyebrow="Administração local"
        title="Auditoria e continuidade"
        description="Análises, orçamento e perfil da empresa ficam no SQLite local. Cada mutação gera um registro append-only."
      />

      <section className="panel admin-auth">
        <div className="admin-head">
          <h2>Acesso local</h2>
          <span>{auth.data?.enabled ? (auth.data.authenticated ? `Sessão: ${auth.data.principal.role}` : 'Sessão necessária') : 'Autenticação desativada'}</span>
        </div>
        {auth.data && !auth.data.enabled && (
          <p>Defina <code>LOCAL_AUTH_ENABLED=true</code> no ambiente para exigir login. O modo aberto continua disponível para uso diário local.</p>
        )}
        {auth.data?.enabled && !auth.data.authenticated && (
          <div className="admin-auth__form">
            {auth.data.operators === 0 ? (
              <>
                <p>Cadastre o operador inicial (admin). A senha fica armazenada com hash PBKDF2 no SQLite local.</p>
                <label><span>Senha do administrador (mín. 8)</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button type="button" className="primary-button" onClick={() => setupMutation.mutate()} disabled={setupMutation.isPending}><UserPlus size={14} /> Criar operador inicial</button>
              </>
            ) : (
              <>
                <label><span>Operador</span><input value={operatorId} onChange={(event) => setOperatorId(event.target.value)} /></label>
                <label><span>Senha</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
                <button type="button" className="primary-button" onClick={() => loginMutation.mutate()} disabled={loginMutation.isPending}><LogIn size={14} /> Entrar</button>
              </>
            )}
          </div>
        )}
        {auth.data?.authenticated && (
          <div className="admin-auth__session">
            <span><strong>{auth.data.principal.name}</strong> · {auth.data.principal.operator_id} · {auth.data.principal.role}</span>
            <button type="button" className="secondary-button" onClick={() => void logout()}><LogOut size={14} /> Sair</button>
            {auth.data.principal.role === 'admin' && (
              <div className="admin-auth__new">
                <label><span>ID</span><input value={newOperator.operator_id} onChange={(event) => setNewOperator({ ...newOperator, operator_id: event.target.value })} /></label>
                <label><span>Nome</span><input value={newOperator.name} onChange={(event) => setNewOperator({ ...newOperator, name: event.target.value })} /></label>
                <label><span>Papel</span><select value={newOperator.role} onChange={(event) => setNewOperator({ ...newOperator, role: event.target.value })}><option value="admin">admin</option><option value="manager">manager</option><option value="analyst">analyst</option><option value="viewer">viewer</option></select></label>
                <label><span>Senha (mín. 8)</span><input type="password" value={newOperator.password} onChange={(event) => setNewOperator({ ...newOperator, password: event.target.value })} /></label>
                <button type="button" className="secondary-button" onClick={() => operatorMutation.mutate()} disabled={operatorMutation.isPending}><UserPlus size={14} /> Novo operador</button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="admin-grid">
        <article className="panel admin-audit">
          <div className="admin-head"><h2>Trilha de auditoria</h2><span>{audit.data?.length ?? 0} evento(s)</span></div>
          {audit.isLoading && <Skeleton lines={4} />}
          {audit.data && audit.data.length === 0 && <p className="admin-empty">Nenhuma mutação registrada ainda.</p>}
          {audit.data && audit.data.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Quando</th><th>Ação</th><th>Entidade</th><th>Principal</th><th>Motivo</th></tr></thead>
                <tbody>
                  {audit.data.map((entry) => (
                    <tr key={entry.audit_id}>
                      <td>{formatDateTime(entry.created_at)}</td>
                      <td><strong>{entry.action}</strong></td>
                      <td>{entry.entity_id ?? entry.entity_type}</td>
                      <td>{entry.principal}</td>
                      <td>{entry.reason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <article className="panel admin-backup">
          <div className="admin-head"><h2>Backup e restauração</h2><Database size={16} /></div>
          <p>O arquivo contém `app.db` com perfil, análises, execuções, orçamento e auditoria. A restauração substitui o estado local atual.</p>
          <button type="button" className="secondary-button" onClick={() => void download()}><Download size={14} /> Baixar backup</button>
          <label><span>Arquivo `.zip`</span><input type="file" accept=".zip" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          <label><span>Confirmação (digite RESTORE)</span><input value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label>
          <button type="button" className="primary-button" onClick={() => void restore()}><Upload size={14} /> Restaurar</button>
          {message && <Callout tone="info" title="Resultado">{message}</Callout>}
        </article>

        <article className="panel admin-batches">
          <div className="admin-head"><h2>Lotes importados</h2><span>{batches.data?.length ?? 0} lote(s)</span></div>
          <label><span>Motivo do rollback</span><input value={rollbackReason} onChange={(event) => setRollbackReason(event.target.value)} placeholder="lote incorreto" /></label>
          <div className="table-wrap"><table><thead><tr><th>Lote</th><th>Base</th><th>Linhas</th><th>Status</th><th></th></tr></thead><tbody>
            {(batches.data ?? []).map((batch) => <tr key={batch.batch_id}>
              <td>{batch.batch_id.slice(0, 12)}…</td><td>{batch.dataset_type}</td><td>{batch.rows_valid}</td><td>{batch.status}</td>
              <td>{batch.status === 'active' && <button type="button" onClick={() => rollback.mutate(batch.batch_id)}>Reverter</button>}</td>
            </tr>)}
          </tbody></table></div>
        </article>
      </section>
    </div>
  )
}
