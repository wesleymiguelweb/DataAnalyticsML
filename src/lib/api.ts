import { withPeriod } from './period'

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
      ...(maskSensitiveCosts ? { 'X-Mask-Sensitive': 'true' } : {}),
      ...options?.headers,
    },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) {
    throw new ApiError(detailMessage(body, response.status), response.status, path)
  }
  return body as T
}
