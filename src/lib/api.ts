import { withPeriod } from './period'
import { CLIENT_ID, announceStateChange } from './stateSync'

export class ApiError extends Error {
  readonly status: number
  readonly path: string

  constructor(message: string, status: number, path: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.path = path
  }
}

const detailMessage = (body: unknown, status: number): string => {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail?: unknown }).detail
    if (typeof detail === 'string') return detail
    if (detail && typeof detail === 'object' && 'message' in detail) {
      const message = (detail as { message?: unknown }).message
      if (typeof message === 'string') return message
    }
    if (Array.isArray(detail)) {
      return detail
        .map((entry) => {
          if (entry && typeof entry === 'object' && 'msg' in entry) {
            return String((entry as { msg: unknown }).msg)
          }
          return String(entry)
        })
        .join('; ')
    }
  }
  return `Falha na requisição (${status}).`
}

let maskSensitiveCosts = false

/** Evento disparado quando o servidor responde 401: o portão de login volta a pedir a senha. */
export const AUTH_REQUIRED_EVENT = 'dash:auth-required'

export function notifyIfUnauthorized(response: Response): void {
  if (response.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT))
  }
}

export function setMaskSensitiveCosts(value: boolean): void {
  maskSensitiveCosts = value
}

export function isMaskSensitiveCosts(): boolean {
  return maskSensitiveCosts
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(withPeriod(path), {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Client-Id': CLIENT_ID,
      ...(maskSensitiveCosts ? { 'X-Mask-Sensitive': 'true' } : {}),
      ...options?.headers,
    },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    if (!path.startsWith('/api/v1/auth/')) notifyIfUnauthorized(response)
    throw new ApiError(detailMessage(body, response.status), response.status, path)
  }
  announceStateChange(response)
  return body as T
}

const maskHeaders = (): Record<string, string> => (maskSensitiveCosts ? { 'X-Mask-Sensitive': 'true' } : {})

async function failure(response: Response, path: string): Promise<ApiError> {
  const body = await response.json().catch(() => null)
  if (!path.startsWith('/api/v1/auth/')) notifyIfUnauthorized(response)
  return new ApiError(detailMessage(body, response.status), response.status, path)
}

/**
 * Envio de arquivos (multipart). Não fixa Content-Type: o navegador monta o boundary. Os erros
 * saem como ApiError com a mensagem do servidor, igual ao `api()`.
 */
export async function upload<T>(path: string, form: FormData, options?: { method?: 'POST' | 'PUT'; withPeriod?: boolean }): Promise<T> {
  const response = await fetch(options?.withPeriod ? withPeriod(path) : path, {
    method: options?.method ?? 'POST',
    body: form,
    headers: { ...maskHeaders(), 'X-Client-Id': CLIENT_ID },
  })
  if (!response.ok) throw await failure(response, path)
  announceStateChange(response)
  return (await response.json().catch(() => null)) as T
}

/** Baixa um arquivo gerado pelo servidor e devolve o blob com o nome sugerido pelo cabeçalho. */
export async function download(path: string, options?: RequestInit): Promise<{ blob: Blob; filename: string | null }> {
  const response = await fetch(withPeriod(path), {
    method: 'POST',
    ...options,
    headers: { ...maskHeaders(), ...options?.headers },
  })
  if (!response.ok) throw await failure(response, path)
  const disposition = response.headers.get('Content-Disposition') ?? ''
  const filename = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? null
  return { blob: await response.blob(), filename: filename ? decodeURIComponent(filename) : null }
}

/**
 * Salva um blob no computador (nome obrigatório: o cabeçalho do servidor pode não existir). O link entra
 * no documento porque alguns navegadores ignoram o clique em link solto, e o endereço só é liberado depois.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Erros 4xx são resposta do servidor (validação, permissão): repetir não muda nada. */
export const isClientError = (error: unknown): boolean =>
  error instanceof ApiError && error.status >= 400 && error.status < 500
