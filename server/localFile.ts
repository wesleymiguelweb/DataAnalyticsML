import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { stateChanged } from './stateEvents'

/**
 * Persistência local em JSON. Duas garantias que valem para todos os estados em `data/`:
 * - arquivo ilegível nunca é sobrescrito em silêncio: fica uma cópia ao lado antes de o app começar vazio;
 * - falha ao gravar é contada, para a API avisar que a alteração só existe na memória.
 */
let saveFailures = 0
let lastFailure: string | null = null

export function saveFailureCount(): number {
  return saveFailures
}

export function lastSaveFailure(): string | null {
  return lastFailure
}

/** Guarda o arquivo ilegível como `<nome>.ilegivel-<data>` e devolve o caminho da cópia. */
export function preserveUnreadable(file: string, err: unknown): string | null {
  const copy = `${file}.ilegivel-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const reason = err instanceof Error ? err.message : String(err)
  try {
    fs.copyFileSync(file, copy)
    console.error(`[dados] ${path.basename(file)} não pôde ser lido (${reason}). Cópia preservada em ${copy}; o app começou vazio.`)
    return copy
  } catch {
    console.error(`[dados] ${path.basename(file)} não pôde ser lido nem copiado (${reason}).`)
    return null
  }
}

export function reportSaveFailure(file: string, err: unknown): void {
  saveFailures += 1
  lastFailure = `${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`
  console.error(`[dados] falha ao gravar ${lastFailure}`)
}

export function readJsonState(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('formato inesperado')
    return parsed as Record<string, unknown>
  } catch (err) {
    preserveUnreadable(file, err)
    return null
  }
}

export function writeJsonState(file: string, state: unknown): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf-8')
    fs.renameSync(tmp, file)
  } catch (err) {
    reportSaveFailure(file, err)
  }
  // Mesmo sem conseguir gravar no disco a memória mudou: as telas precisam mostrar o que vale agora.
  stateChanged()
}
