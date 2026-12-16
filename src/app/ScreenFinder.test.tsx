import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { ScreenFinder } from './ScreenFinder'
import { navAreas } from './navigation'
import { AuthGate } from '../features/auth/AuthGate'
import { SessionContext, useSession } from '../features/auth/session'
import { getPeriod, setPeriod } from '../lib/period'

const tabs = navAreas.flatMap((area) => area.tabs)
const previousPeriod = getPeriod()
const logout = vi.fn(async () => {})
const nativeDialog = Object.getOwnPropertyDescriptors(HTMLDialogElement.prototype)

function RouteProbe() {
  const { pathname } = useLocation()
  const { principal } = useSession()
  return <>{pathname === '/historia' && <button type="button">Origem do atalho</button>}<output aria-label="Contexto">{pathname} · {principal?.name}</output></>
}

function setup() {
  const user = userEvent.setup()
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/historia']}>
        <SessionContext.Provider value={{ enabled: true, principal: { operator_id: 'test', name: 'Pessoa teste', role: 'analyst' }, logout }}>
          <ScreenFinder />
          <RouteProbe />
        </SessionContext.Provider>
      </MemoryRouter>
    </StrictMode>,
  )
  return user
}

function setupAuth(enabled: boolean, authenticated: boolean, adminMissing = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // Exercita o AuthGate real com o status em cache; não é um login contra um servidor.
  client.setQueryData(['auth-status'], {
    enabled, authenticated, operators: 1, admin_missing: adminMissing,
    principal: authenticated ? { operator_id: 'viewer', name: 'Leitura', role: 'viewer' } : null,
  })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/historia']}>
        <AuthGate><ScreenFinder /><RouteProbe /></AuthGate>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { client, user: userEvent.setup() }
}

beforeEach(() => {
  vi.clearAllMocks()
  // jsdom não implementa top layer/inert/foco preso. A spec Playwright cobre o diálogo nativo.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open') } },
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  for (const key of ['showModal', 'close']) {
    if (nativeDialog[key]) Object.defineProperty(HTMLDialogElement.prototype, key, nativeDialog[key])
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  }
  setPeriod(previousPeriod)
  document.body.style.overflow = ''
})

describe('busca acessível de telas', () => {
  it('abre pelo botão, foca a busca e inclui exatamente todo o catálogo real', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const dialog = screen.getByRole('dialog', { name: 'Ir para uma tela' })
    expect(screen.getByRole('combobox', { name: 'Buscar uma tela' })).toHaveFocus()
    const options = within(dialog).getAllByRole('option')
    expect(options).toHaveLength(tabs.length)
    tabs.forEach((tab, index) => {
      expect(options[index]).toHaveTextContent(tab.label)
      expect(options[index]).toHaveTextContent(tab.path)
      expect(options[index]).toHaveAttribute('tabindex', '-1')
    })
    expect(options.filter((option) => option.getAttribute('aria-selected') === 'true')).toHaveLength(1)
    expect(screen.getByRole('combobox')).toHaveAccessibleDescription('↑ ↓ selecionam · Enter abre · Esc fecha')
    expect(within(dialog).getByRole('status')).toHaveTextContent(`${tabs.length} telas encontradas`)
  })

  it('busca sem acentos ou diferença de caixa, combinando nome e área; aceita endereço', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const input = screen.getByRole('combobox')
    await user.type(input, 'ANALISES diagnostica')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.getByRole('option')).toHaveTextContent('Diagnóstica')
    await user.clear(input)
    await user.type(input, '/dados/laboratorio')
    expect(screen.getByRole('option')).toHaveTextContent('Laboratório SQL')
  })

  it.each(['Control', 'Meta'])('abre com %s+K; Escape fecha e devolve foco à origem', async (key) => {
    const user = setup()
    const origin = screen.getByRole('button', { name: 'Origem do atalho' })
    origin.focus()
    document.body.style.overflow = 'auto'
    await user.keyboard(`{${key}>}k{/${key}}`)
    expect(screen.getByRole('combobox')).toHaveFocus()
    expect(document.body.style.overflow).toBe('hidden')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(origin).toHaveFocus()
    expect(document.body.style.overflow).toBe('auto')
  })

  it('setas percorrem e dão a volta; Enter navega sem mudar a sessão nem o período', async () => {
    const period = { from: '2025-04-01', to: '2025-06-30', label: 'Trimestre' }
    setPeriod(period)
    const user = setup()
    const trigger = screen.getByRole('button', { name: 'Buscar telas' })
    screen.getByRole('button', { name: 'Origem do atalho' }).focus()
    await user.keyboard('{Control>}k{/Control}')
    await user.keyboard('{ArrowUp}')
    expect(screen.getAllByRole('option').at(-1)).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowDown}{ArrowDown}')
    const input = screen.getByRole('combobox')
    expect(input).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1].id)
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('Contexto')).toHaveTextContent(`${tabs[1].path} · Pessoa teste`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(getPeriod()).toEqual(period)
    expect(logout).not.toHaveBeenCalled()
  })

  it('resultado vazio não navega; botão fechar restaura foco e uma nova busca recomeça vazia', async () => {
    const user = setup()
    const trigger = screen.getByRole('button', { name: 'Buscar telas' })
    await user.click(trigger)
    await user.type(screen.getByRole('combobox'), 'zzzz inexistente')
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(screen.getByText(/Nenhuma tela encontrada/)).toBeInTheDocument()
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-activedescendant')
    await user.keyboard('{ArrowDown}{Enter}')
    expect(screen.getByLabelText('Contexto')).toHaveTextContent('/historia')
    await user.click(screen.getByRole('button', { name: 'Fechar busca' }))
    expect(trigger).toHaveFocus()
    await user.click(trigger)
    expect(screen.getByRole('combobox')).toHaveValue('')
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(trigger).toHaveFocus()
  })

  it('Ctrl+K no diálogo só refoca o campo, sem apagar a consulta nem a seleção', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const input = screen.getByRole('combobox')
    await user.type(input, 'analises')
    await user.keyboard('{ArrowDown}')
    const activeId = input.getAttribute('aria-activedescendant')
    screen.getByRole('button', { name: 'Fechar busca' }).focus()
    await user.keyboard('{Control>}k{/Control}')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('analises')
    expect(input).toHaveAttribute('aria-activedescendant', activeId)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('Tab e Shift+Tab circulam entre o campo e o botão de fechar, sem passar pelos resultados', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const input = screen.getByRole('combobox')
    const close = screen.getByRole('button', { name: 'Fechar busca' })
    await user.tab()
    expect(close).toHaveFocus()
    await user.tab()
    expect(input).toHaveFocus()
    await user.tab({ shift: true })
    expect(close).toHaveFocus()
    await user.tab({ shift: true })
    expect(input).toHaveFocus()
  })

  it('não captura K simples, modificadores extras, composição ou um atalho já tratado', () => {
    setup()
    for (const init of [
      { key: 'k' },
      { key: 'k', ctrlKey: true, altKey: true },
      { key: 'K', ctrlKey: true, shiftKey: true },
      { key: 'k', metaKey: true, isComposing: true },
    ]) {
      fireEvent.keyDown(document, init)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    }
    const handled = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true, bubbles: true })
    handled.preventDefault()
    fireEvent(document, handled)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('não seleciona, navega nem fecha durante composição de texto', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const input = screen.getByRole('combobox')
    const activeId = input.getAttribute('aria-activedescendant')
    for (const key of ['ArrowDown', 'Enter', 'Escape']) fireEvent.keyDown(input, { key, isComposing: true })
    expect(input).toHaveAttribute('aria-activedescendant', activeId)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('Contexto')).toHaveTextContent('/historia')
  })

  it('cada resultado abre o endereço do catálogo por clique, inclusive a tela já aberta', async () => {
    // Prova o destino pelo MemoryRouter; não afirma que os dados das 42 telas foram carregados.
    const user = setup()
    for (const tab of tabs) {
      await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
      fireEvent.change(screen.getByRole('combobox'), { target: { value: tab.path } })
      await user.click(within(screen.getByRole('listbox')).getByText(tab.label, { exact: true }))
      expect(screen.getByLabelText('Contexto')).toHaveTextContent(`${tab.path} · Pessoa teste`)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Buscar telas' })).toHaveFocus()
    }
  })

  it('desmontar com a busca aberta restaura a rolagem e remove o atalho global', async () => {
    const user = setup()
    document.body.style.overflow = 'auto'
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    cleanup()
    expect(document.body.style.overflow).toBe('auto')
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(showModal).not.toHaveBeenCalled()
  })

  it.each([
    { mode: 'local sem senha', enabled: false, authenticated: false },
    { mode: 'operador somente leitura', enabled: true, authenticated: true },
  ])('funciona no modo $mode sem alterar a sessão', async ({ enabled, authenticated }) => {
    const { user, client } = setupAuth(enabled, authenticated)
    const sessionBefore = client.getQueryData(['auth-status'])
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    await user.type(screen.getByRole('combobox'), '/dados/laboratorio')
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText('Contexto')).toHaveTextContent('/dados/laboratorio')
    expect(client.getQueryData(['auth-status'])).toBe(sessionBefore)
    client.clear()
  })

  it.each([false, true])('não é montada antes do login, inclusive sem administrador (%s)', async (adminMissing) => {
    const { user, client } = setupAuth(true, false, adminMissing)
    expect(screen.queryByRole('button', { name: 'Buscar telas' })).not.toBeInTheDocument()
    await user.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: adminMissing ? 'Administrador não configurado' : 'Entrar no Dash Analytics' })).toBeInTheDocument()
    client.clear()
  })

  it('expiração da sessão desmonta a busca aberta e libera a rolagem', async () => {
    const { user, client } = setupAuth(true, true)
    document.body.style.overflow = 'auto'
    await user.click(screen.getByRole('button', { name: 'Buscar telas' }))
    await act(async () => {
      client.setQueryData(['auth-status'], { enabled: true, authenticated: false, operators: 1, principal: null })
    })
    expect(await screen.findByRole('heading', { name: 'Entrar no Dash Analytics' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.body.style.overflow).toBe('auto')
    await user.keyboard('{Meta>}k{/Meta}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    client.clear()
  })
})
