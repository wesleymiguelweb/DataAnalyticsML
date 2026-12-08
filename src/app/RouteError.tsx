import { isRouteErrorResponse, useRouteError } from 'react-router'
import { Callout } from '../design-system/primitives'

/** Erro de uma tela (falha ao renderizar ou ao baixar o código dela): o menu continua de pé. */
export function RouteError() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error ? error.message : 'Falha inesperada ao abrir esta tela.'
  return (
    <div className="content">
      <Callout tone="negative" title="Esta tela falhou ao abrir">
        <p style={{ margin: '0 0 8px' }}>{message}</p>
        <p style={{ margin: '0 0 10px' }}>O resto do aplicativo continua funcionando. Se acabou de atualizar o sistema, recarregar a página resolve.</p>
        <button type="button" className="secondary-button" onClick={() => window.location.reload()}>Recarregar a página</button>
      </Callout>
    </div>
  )
}

export function NotFound() {
  return (
    <div className="content">
      <Callout tone="warning" title="Tela não encontrada">
        <p style={{ margin: 0 }}>Este endereço não existe. Use o menu para voltar.</p>
      </Callout>
    </div>
  )
}
