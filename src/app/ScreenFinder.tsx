import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Search, X } from 'lucide-react'
import { Button } from '../design-system/Button'
import { IconButton } from '../design-system/IconButton'
import { navAreas } from './navigation'

const catalog = navAreas.flatMap((area) => area.tabs.map((tab) => ({ ...tab, area: area.label })))
const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR')

export function ScreenFinder() {
  const navigate = useNavigate()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const results = catalog.filter((tab) => terms.every((term) =>
    normalize(`${tab.label} ${tab.area} ${tab.path} ${tab.view}`).includes(term)))
  const selected = results[active]

  const show = useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setQuery('')
    setActive(0)
    setOpen(true)
  }, [])

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && !e.isComposing && !e.altKey && !e.shiftKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (dialog.current?.open) input.current?.focus()
        else show()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [show])

  useEffect(() => {
    if (!open) return
    const modal = dialog.current!
    const overflow = document.body.style.overflow
    modal.showModal()
    input.current?.focus()
    document.body.style.overflow = 'hidden'
    return () => {
      modal.close()
      document.body.style.overflow = overflow
      if (opener.current?.isConnected) opener.current.focus()
    }
  }, [open])

  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, id, open, query])

  const go = (path: string) => {
    // A origem do atalho pode pertencer à tela que vai desmontar. O botão global continua no shell.
    opener.current = document.getElementById(`${id}-trigger`)
    setOpen(false)
    void navigate(path)
  }

  return (
    <>
      <Button
        id={`${id}-trigger`}
        aria-label="Buscar telas" aria-keyshortcuts="Control+k Meta+k"
        aria-haspopup="dialog" aria-controls={id} aria-expanded={open}
        onClick={show} title="Ctrl/⌘ K" className="max-xl:w-9 max-xl:px-0"
      >
        <Search size={16} aria-hidden="true" />
        <span className="max-xl:hidden">Buscar telas</span>
      </Button>
      <dialog
        ref={dialog} id={id}
        aria-labelledby={`${id}-title`} aria-describedby={`${id}-help`}
        className="mx-auto my-4 max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-xl overflow-y-auto rounded-xl border border-line bg-surface p-0 font-sans text-ink shadow-lg backdrop:bg-overlay open:flex open:flex-col sm:mt-[12dvh] sm:max-h-[calc(88dvh_-_1rem)]"
        onCancel={(e) => { e.preventDefault(); setOpen(false) }}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === 'Escape') { e.preventDefault(); setOpen(false) }
          if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            // O top layer torna o fundo inerte; este ciclo também evita perder o foco para o chrome do navegador.
            const controls = e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"]), input:not([disabled])')
            const first = controls[0]
            const last = controls[controls.length - 1]
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
          }
        }}
      >
        <div className="shrink-0 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id={`${id}-title`} className="m-0 text-lg font-semibold">Ir para uma tela</h2>
            <IconButton label="Fechar busca" onClick={() => setOpen(false)}><X size={16} /></IconButton>
          </div>
          <input
            ref={input} role="combobox"
            aria-label="Buscar uma tela" aria-autocomplete="list"
            aria-describedby={`${id}-help`}
            aria-expanded={open} aria-controls={`${id}-results`}
            aria-activedescendant={selected ? `${id}-option-${active}` : undefined}
            autoComplete="off" spellCheck={false} placeholder="Nome, área ou endereço…"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0) }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (results.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                e.preventDefault()
                setActive((current) => (current + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
              }
              if (e.key === 'Enter' && selected) { e.preventDefault(); go(selected.path) }
            }}
            className="box-border h-11 w-full border border-line-strong bg-surface px-3 text-base text-ink"
          />
          <p id={`${id}-help`} className="mb-0 text-xs text-muted">↑ ↓ selecionam · Enter abre · Esc fecha</p>
        </div>
        <div className="flex min-h-0 flex-col border-t border-line p-2">
          <p role="status" className="mx-2 mt-1 mb-2 shrink-0 text-xs text-muted">{results.length} {results.length === 1 ? 'tela encontrada' : 'telas encontradas'}</p>
          <div id={`${id}-results`} role="listbox" aria-label="Telas disponíveis" className="min-h-0 max-h-[45dvh] overflow-y-auto overscroll-contain">
            {results.map((tab, index) => (
              <button
                key={tab.view} id={`${id}-option-${index}`}
                type="button" role="option" aria-selected={index === active} tabIndex={-1}
                onMouseMove={() => setActive(index)}
                onClick={() => go(tab.path)}
                className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md border-0 bg-transparent p-3 text-left font-sans text-sm text-ink hover:bg-surface-subtle aria-selected:bg-lime-soft"
              >
                <strong className="font-semibold">{tab.label}</strong>
                <span className="break-words text-xs text-muted">{tab.area} · {tab.path}</span>
              </button>
            ))}
          </div>
          {!results.length && <p className="p-3 text-sm text-muted">Nenhuma tela encontrada. Tente outro nome ou área.</p>}
        </div>
      </dialog>
    </>
  )
}
