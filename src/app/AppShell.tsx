import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useLocation, useNavigation } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, ChevronRight, Eye, EyeOff, HelpCircle, LogOut, Moon, PanelLeft, PanelsTopLeft, Store, Sun, Target, TrendingUp } from 'lucide-react'
import { useCompanyProfile } from '../api/queries'
import { AnalysisEditorProvider } from '../features/analysis/AnalysisEditor'
import { useSession } from '../features/auth/session'
import { DataGapsBanner } from '../features/management/DataGapsBanner'
import { PeriodPicker } from '../features/period/PeriodPicker'
import { IconButton } from '../design-system/IconButton'
import { isMaskSensitiveCosts, setMaskSensitiveCosts } from '../lib/api'
import { subscribeEvents } from '../lib/events'
import { toggleThemeMode, useThemeMode } from '../lib/theme'
import { areaOf, navAreas, pathOf, viewOfPath } from './navigation'
import { useViewNavigation } from './useViewNavigation'
import { ScreenFinder } from './ScreenFinder'
import '../styles/spatial.css'

const NO_GAPS = new Set(['ads-budget', 'ads-brand', 'ads-cpc', 'ads-campaigns'])
const compact: Record<string, string> = { month: 'Início', sales: 'Produtos', ads: 'Ads', result: 'Finanças', analyses: 'Análises', data: 'Dados' }
const shortcuts = [
  { view: 'premium-panel', label: 'Painel estratégico', icon: PanelsTopLeft },
  { view: 'projection', label: 'Projeção e meta', icon: Target },
]

/** O shell navega pelos dados já processados. Nenhuma métrica é calculada aqui. */
export function AppShell() {
  const { pathname } = useLocation()
  const pending = useNavigation().state !== 'idle'
  const navigateView = useViewNavigation()
  const client = useQueryClient()
  const session = useSession()
  const company = useCompanyProfile().data
  const theme = useThemeMode()
  const [collapsed, setCollapsed] = useState(false)
  const [help, setHelp] = useState(false)
  const [privateMode, setPrivateMode] = useState(isMaskSensitiveCosts)
  const [last, setLast] = useState<Record<string, string>>({})
  const activeTabRef = useRef<HTMLAnchorElement>(null)
  const view = viewOfPath(pathname)
  const area = areaOf(view ?? '')
  const tab = area.tabs.find((item) => item.view === view)
  if (view && last[area.id] !== view) setLast((previous) => ({ ...previous, [area.id]: view }))

  useEffect(() => {
    window.scrollTo?.(0, 0)
    const current = activeTabRef.current
    const bar = current?.parentElement
    if (current && bar) {
      const delta = current.getBoundingClientRect().left - bar.getBoundingClientRect().left
      if (delta < 0 || delta + current.offsetWidth > bar.clientWidth) bar.scrollLeft += delta - 8
    }
  }, [pathname])
  useEffect(() => subscribeEvents(() => { void client.invalidateQueries() }), [client])

  return (
    <div className="vision-shell" data-collapsed={collapsed}>
      <a className="vision-skip" href="#vision-content">Ir para o conteúdo</a>
      {pending && <div role="progressbar" aria-label="Abrindo tela" className="fixed inset-x-0 top-0 z-50 h-0.5 animate-progress bg-lime" />}
      <aside className="vision-rail">
        <div className="vision-brand">
          <span className="vision-mark"><TrendingUp size={21} strokeWidth={2.5} /></span>
          <span className="vision-full"><strong>Dash Analytics</strong><small>Inteligência comercial</small></span>
        </div>
        <div className="vision-rail-body">
          <p className="vision-label vision-full">Espaço de trabalho</p>
          <nav aria-label="Áreas" className="vision-areas">
            {navAreas.map((item) => (
              <Link key={item.id} to={pathOf(last[item.id] ?? item.tabs[0].view)}
                aria-label={item.label} title={item.label} aria-current={item.id === area.id ? 'page' : undefined}>
                <item.icon size={18} strokeWidth={1.8} />
                <span className="vision-full">{item.label}</span>
                <span className="vision-short" aria-hidden="true">{compact[item.id]}</span>
              </Link>
            ))}
          </nav>
          <div className="vision-shortcuts vision-full">
            <p className="vision-label">Acesso rápido</p>
            {shortcuts.map((item) => <Link key={item.view} to={pathOf(item.view)}>
              <item.icon size={15} />{item.label}<ArrowUpRight size={13} />
            </Link>)}
          </div>
        </div>
        <Link className="vision-store" to={pathOf('company')} title="Configurações da loja" aria-label="Configurações da Loja Principal">
          <span className="vision-store-icon"><Store size={18} /></span>
          <span className="vision-full"><strong>Loja Principal</strong><small>{company?.tax_regime_label ?? 'Sem regime declarado'}</small></span>
          <ChevronRight size={15} className="vision-full" />
        </Link>
      </aside>

      <main>
        <header className="vision-top">
          <div className="vision-location">
            <span className="vision-rail-toggle"><IconButton label={collapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
              aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={16} /></IconButton></span>
            <nav aria-label="Trilha de navegação"><ol>
              <li>{area.label}</li><li aria-hidden="true"><ChevronRight size={12} /></li>
              <li aria-current="page">{tab?.label ?? 'Endereço desconhecido'}</li>
            </ol></nav>
          </div>
          <div className="vision-tools">
            <ScreenFinder /><PeriodPicker />
            <IconButton label={privateMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'} aria-pressed={privateMode}
              onClick={() => { const next = !privateMode; setPrivateMode(next); setMaskSensitiveCosts(next); void client.invalidateQueries() }}>
              {privateMode ? <EyeOff size={16} /> : <Eye size={16} />}
            </IconButton>
            <IconButton label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'} onClick={() => toggleThemeMode()}>
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </IconButton>
            <IconButton label="Ajuda" aria-expanded={help} aria-controls="vision-help" onClick={() => setHelp(!help)}><HelpCircle size={16} /></IconButton>
            {session.principal && <IconButton label={`Sair da sessão de ${session.principal.name}`} onClick={() => void session.logout()}><LogOut size={16} /></IconButton>}
          </div>
        </header>
        {area.tabs.length > 1 && <nav className="vision-tabs" aria-label={`Abas de ${area.label}`}>
          {area.tabs.map((item) => <Link key={item.view} to={item.path} ref={item.view === view ? activeTabRef : undefined}
            aria-current={item.view === view ? 'page' : undefined}>{item.label}</Link>)}
        </nav>}
        <div id="vision-content" tabIndex={-1}>
          {help && <section className="vision-help" id="vision-help" aria-label="Guia rápido">
            <strong>Guia rápido · Modo sem vínculo</strong>
            <p><Link to={pathOf('import')}>Importe as planilhas</Link> para ver os indicadores, <Link to={pathOf('planning')}>cadastre os custos</Link> e <Link to={pathOf('calculator')}>simule preços</Link>. Valores sem fonte aparecem como indisponíveis.</p>
            <button type="button" onClick={() => setHelp(false)}>Fechar guia</button>
          </section>}
          {(area.id === 'result' || area.id === 'ads') && !NO_GAPS.has(view ?? '') && <DataGapsBanner area={area.id} onNavigate={navigateView} />}
          <AnalysisEditorProvider><Outlet /></AnalysisEditorProvider>
        </div>
      </main>
    </div>
  )
}
