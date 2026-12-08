import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigation } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, HelpCircle, LogOut, PanelLeft, TrendingUp } from 'lucide-react'
import { useCompanyProfile } from '../api/queries'
import { AnalysisEditorProvider } from '../features/analysis/AnalysisEditor'
import { useSession } from '../features/auth/session'
import { DataGapsBanner } from '../features/management/DataGapsBanner'
import { PeriodPicker } from '../features/period/PeriodPicker'
import { setMaskSensitiveCosts } from '../lib/api'
import { subscribeEvents } from '../lib/events'
import { areaOf, navAreas, pathOf, viewOfPath } from './navigation'
import { useViewNavigation } from './useViewNavigation'

/** Áreas/abas em que o banner de lacunas de dados não faz sentido (já são telas de cadastro). */
const NO_GAPS_BANNER = new Set(['ads-budget', 'ads-brand', 'ads-cpc', 'ads-campaigns'])

/**
 * Layout do aplicativo: menu, barra do topo e abas. Não busca dados de tela nenhuma; cada tela tem o
 * seu controlador. Aqui ficam só preocupações do aplicativo inteiro (sessão, privacidade, eventos).
 */
export function AppShell() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const pending = useNavigation().state !== 'idle'
  const navigateView = useViewNavigation()
  const queryClient = useQueryClient()
  const session = useSession()
  const company = useCompanyProfile().data
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [privacyMode, setPrivacyMode] = useState(false)

  const activeView = viewOfPath(pathname)
  const activeArea = areaOf(activeView ?? '')
  const activeTab = activeArea.tabs.find((tab) => tab.view === activeView)

  // Cada área lembra a última aba aberta: voltar ao menu "Ads" reabre onde você estava.
  const [lastTab, setLastTab] = useState<Record<string, string>>({})
  if (activeView && lastTab[activeArea.id] !== activeView) {
    setLastTab((previous) => ({ ...previous, [activeArea.id]: activeView }))
  }

  // Navegar abre a tela no topo.
  useEffect(() => { window.scrollTo?.(0, 0) }, [pathname])

  // Importação nova ou desfeita (inclusive pela pasta de entrada) muda os números de todas as telas.
  useEffect(() => subscribeEvents(() => { queryClient.invalidateQueries() }), [queryClient])

  return (
    <div className={`app-shell ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
      {/* O código de uma tela baixa sob demanda: sem isto o clique ficaria sem resposta até ele chegar. */}
      {pending && <div className="nav-progress" role="progressbar" aria-label="Abrindo tela" />}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><TrendingUp size={18} /></div>
          <div><strong>Dash Analytics</strong><span>Commerce Intelligence</span></div>
        </div>
        <nav className="nav-list" aria-label="Áreas">
          {navAreas.map((area) => (
            <Link
              key={area.id}
              to={pathOf(lastTab[area.id] ?? area.tabs[0].view)}
              className={activeArea.id === area.id ? 'nav-item active' : 'nav-item'}
              title={area.label}
            >
              <area.icon size={17} />
              <span className="nav-item__label">{area.label}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="workspace-switcher" onClick={() => navigate(pathOf('company'))}>
            <div className="workspace-avatar">ML</div>
            <div><strong>Loja Principal</strong><span>{company?.tax_regime_label ?? 'Sem regime'}</span></div>
            <ChevronDown size={15} />
          </button>
          <button
            type="button"
            className="sidebar-collapse"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expandir sidebar' : 'Recolher sidebar'}
          >
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            <span>Recolher sidebar</span>
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              aria-label="Alternar barra lateral"
              title="Alternar barra lateral"
            >
              <PanelLeft size={16} />
            </button>
            <div className="topbar-breadcrumb">
              <span>{activeArea.label}</span>
              <span>›</span>
              <strong>{activeTab?.label ?? activeArea.label}</strong>
            </div>
          </div>
          <div className="topbar-actions">
            <PeriodPicker />
            <span className="topbar-pill" title={company?.tax_regime_label ?? 'Regime não declarado'}>
              <span className="topbar-pill__dot" />
              Loja Principal
            </span>
            <button
              type="button"
              className="icon-button"
              title={privacyMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'}
              aria-label={privacyMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'}
              onClick={() => {
                const next = !privacyMode
                setPrivacyMode(next)
                setMaskSensitiveCosts(next)
                queryClient.invalidateQueries()
              }}
            >
              {privacyMode ? <Eye size={16} /> : <EyeOff size={16} />}
            </button>
            <button
              type="button"
              className="help-button"
              onClick={() => setShowHelp((h) => !h)}
              aria-expanded={showHelp}
            >
              <HelpCircle size={15} /> Ajuda
            </button>
            {session.principal && (
              <span className="topbar-session" title={`${session.principal.operator_id} · ${session.principal.role}`}>
                <strong>{session.principal.name}</strong>
                <button type="button" onClick={() => void session.logout()} aria-label="Sair da sessão">
                  <LogOut size={12} /> Sair
                </button>
              </span>
            )}
          </div>
        </header>

        {activeArea.tabs.length > 1 && (
          <nav className="area-tabs" aria-label={`Abas de ${activeArea.label}`}>
            {activeArea.tabs.map((tab) => (
              <Link
                key={tab.view}
                to={tab.path}
                className={tab.view === activeView ? 'area-tab is-active' : 'area-tab'}
                aria-current={tab.view === activeView ? 'page' : undefined}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
        )}
        {(activeArea.id === 'result' || activeArea.id === 'ads') && !NO_GAPS_BANNER.has(activeView ?? '') && (
          <DataGapsBanner area={activeArea.id} onNavigate={navigateView} />
        )}

        {showHelp && (
          <div className="content" style={{ paddingBottom: 0 }}>
            <div className="cg-panel" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div>
                <strong>Guia rápido — Modo Offline / Sem Vínculo</strong>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--ds-text-muted)' }}>
                  1. Importe relatórios CSV/XLSX em <b>Importar Planilhas</b> · 2. Cadastre custos fixos ou COGS em <b>Custos gerais</b> · 3. Simule preços e Ads na <b>Calculadora</b>. Nenhum campo ausente é convertido em zero.
                </p>
              </div>
              <button type="button" className="secondary-button" onClick={() => setShowHelp(false)}>Fechar</button>
            </div>
          </div>
        )}

        <AnalysisEditorProvider>
          <Outlet />
        </AnalysisEditorProvider>
      </main>
    </div>
  )
}
