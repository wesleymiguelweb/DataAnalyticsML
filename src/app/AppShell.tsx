import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigation } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, HelpCircle, LogOut, Moon, PanelLeft, Sun, TrendingUp } from 'lucide-react'
import { useCompanyProfile } from '../api/queries'
import { AnalysisEditorProvider } from '../features/analysis/AnalysisEditor'
import { useSession } from '../features/auth/session'
import { DataFundamentalsGuide } from '../features/help/DataFundamentalsGuide'
import { DataGapsBanner } from '../features/management/DataGapsBanner'
import { PeriodPicker } from '../features/period/PeriodPicker'
import { Button } from '../design-system/Button'
import { IconButton } from '../design-system/IconButton'
import { cx } from '../design-system/cx'
import { setMaskSensitiveCosts } from '../lib/api'
import { isOwnChange, onStateChanged } from '../lib/stateSync'
import { subscribeEvents } from '../lib/events'
import { toggleThemeMode, useThemeMode } from '../lib/theme'
import { areaOf, navAreas, pathOf, viewOfPath } from './navigation'
import { SampleModeBanner } from './SampleModeBanner'
import { ScreenGuideBar } from './ScreenGuideBar'
import { useViewNavigation } from './useViewNavigation'

/** Áreas/abas em que o banner de lacunas de dados não faz sentido (já são telas de cadastro). */
const NO_GAPS_BANNER = new Set(['ads-budget', 'ads-brand', 'ads-cpc', 'ads-campaigns', 'calculator', 'promotions'])
const SALES_GAPS_VIEWS = new Set(['sales-products', 'sales-period', 'sales-cancel'])

/** O que some quando o menu está recolhido (ícones só), seja por escolha ou por janela estreita. */
const HIDE_WHEN_NARROW = 'max-lg:hidden group-data-[collapsed=true]/shell:hidden'
const CENTER_WHEN_NARROW = 'max-lg:justify-center max-lg:px-0 group-data-[collapsed=true]/shell:justify-center group-data-[collapsed=true]/shell:px-0'

/**
 * Layout do aplicativo: menu, barra do topo e abas. Não busca dados de tela nenhuma; cada tela tem o
 * seu controlador. Aqui ficam só preocupações do aplicativo inteiro (sessão, privacidade, eventos).
 * Todo o estilo é Tailwind (ADR 0022); a ordem dos utilitários é estrutura → cor → estado → responsivo.
 */
export function AppShell() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const pending = useNavigation().state !== 'idle'
  const navigateView = useViewNavigation()
  const queryClient = useQueryClient()
  const session = useSession()
  const company = useCompanyProfile().data
  const theme = useThemeMode()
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

  // Importação nova, desfeita ou qualquer gravação, desta aba ou de outra, muda os números de todas as telas.
  useEffect(() => onStateChanged(() => queryClient.invalidateQueries()), [queryClient])
  useEffect(() => subscribeEvents((type, payload) => { if (!isOwnChange(type, payload)) void queryClient.invalidateQueries() }), [queryClient])

  return (
    <div
      data-collapsed={sidebarCollapsed}
      className={cx(
        // `--ds-grid-fade` é a névoa do tema escuro (no claro é `transparent`, então nada muda).
        'group/shell grid min-h-screen grid-cols-[var(--sidebar-w)_minmax(0,1fr)] bg-canvas bg-fixed [background-image:var(--ds-grid-fade)]',
        '[--sidebar-w:240px] max-lg:[--sidebar-w:76px] data-[collapsed=true]:[--sidebar-w:76px]',
        'max-md:grid-cols-1 print:block print:min-h-0 print:bg-white',
      )}
    >
      {/* O código de uma tela baixa sob demanda: sem isto o clique ficaria sem resposta até ele chegar. */}
      {pending && (
        <div
          role="progressbar"
          aria-label="Abrindo tela"
          className="fixed inset-x-0 top-0 z-50 h-0.5 animate-progress bg-linear-to-r from-lime via-ink to-lime bg-[length:200%_100%]"
        />
      )}

      <aside
        className={cx(
          'sticky top-0 z-20 flex h-screen flex-col border-r border-line bg-surface px-3 pt-4 pb-3 dark:glass dark:border-line',
          'max-lg:px-2 group-data-[collapsed=true]/shell:px-2',
          'max-md:fixed max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:h-16 max-md:w-full max-md:flex-row max-md:border-t max-md:border-r-0 max-md:p-1.5',
          'print:hidden',
        )}
      >
        <div className={cx('mb-5 flex h-11 items-center gap-2.5 px-2 max-md:hidden', CENTER_WHEN_NARROW)}>
          <div className="grid size-9 shrink-0 place-items-center rounded-md bg-linear-to-br from-lime to-lime-strong text-lime-ink shadow-sm">
            <TrendingUp size={18} strokeWidth={2.4} />
          </div>
          <div className={cx('min-w-0 leading-tight', HIDE_WHEN_NARROW)}>
            <strong className="block text-base font-bold tracking-tight text-ink">Dash Analytics</strong>
            <span className="block text-xs text-muted">Commerce Intelligence</span>
          </div>
        </div>

        <nav aria-label="Áreas" className="flex flex-col gap-1 max-md:grid max-md:w-full max-md:grid-flow-col max-md:auto-cols-fr max-md:gap-0.5">
          {navAreas.map((area) => {
            const active = activeArea.id === area.id
            return (
              <Link
                key={area.id}
                to={pathOf(lastTab[area.id] ?? area.tabs[0].view)}
                title={area.label}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'relative flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted no-underline transition-colors',
                  'hover:bg-surface-subtle hover:text-ink',
                  'aria-[current=page]:bg-lime-soft aria-[current=page]:font-semibold aria-[current=page]:text-ink',
                  'aria-[current=page]:before:absolute aria-[current=page]:before:inset-y-2 aria-[current=page]:before:left-0 aria-[current=page]:before:w-[3px] aria-[current=page]:before:rounded-full aria-[current=page]:before:bg-brand',
                  'max-md:h-12 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:px-0',
                  CENTER_WHEN_NARROW,
                )}
              >
                <area.icon size={18} strokeWidth={active ? 2.3 : 1.9} className="shrink-0" />
                <span className={cx('truncate', HIDE_WHEN_NARROW)}>{area.label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="mt-auto flex flex-col gap-2 max-md:hidden">
          <button
            type="button"
            onClick={() => navigate(pathOf('company'))}
            className={cx(
              'flex w-full items-center gap-2.5 rounded-md border border-line bg-surface p-2 text-left transition-colors',
              'hover:border-line-strong hover:bg-surface-subtle',
              'max-lg:justify-center group-data-[collapsed=true]/shell:justify-center',
            )}
          >
            <div className="grid size-9 shrink-0 place-items-center rounded-sm bg-ink text-xs font-bold text-on-strong">ML</div>
            <div className={cx('min-w-0 flex-1 leading-tight', HIDE_WHEN_NARROW)}>
              <strong className="block truncate text-xs font-semibold text-ink">Loja Principal</strong>
              <span className="block truncate text-xs text-muted">{company?.tax_regime_label ?? 'Sem regime'}</span>
            </div>
            <ChevronDown size={15} className={cx('shrink-0 text-faint', HIDE_WHEN_NARROW)} />
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expandir sidebar' : 'Recolher sidebar'}
            className={cx(
              'flex h-9 w-full items-center gap-2 rounded-md px-3 text-xs font-medium text-muted transition-colors',
              'hover:bg-surface-subtle hover:text-ink',
              'max-lg:justify-center max-lg:px-0 group-data-[collapsed=true]/shell:justify-center group-data-[collapsed=true]/shell:px-0',
            )}
          >
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            <span className={HIDE_WHEN_NARROW}>Recolher sidebar</span>
          </button>
        </div>
      </aside>

      <main className="min-w-0 max-md:pb-20 print:min-h-0">
        <header
          className={cx(
            'sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface/85 px-7 backdrop-blur-md dark:glass',
            'max-md:h-auto max-md:min-h-14 max-md:flex-wrap max-md:px-3.5 max-md:py-2',
            'print:hidden',
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <IconButton label="Alternar barra lateral" onClick={() => setSidebarCollapsed((c) => !c)} className="shrink-0 max-md:hidden">
              <PanelLeft size={16} />
            </IconButton>
            <nav aria-label="Trilha de navegação" className="min-w-0 overflow-hidden">
              <ol className="m-0 flex list-none items-center gap-2 p-0 text-sm whitespace-nowrap text-muted">
                <li className="shrink-0">{activeArea.label}</li>
                <li aria-hidden="true" className="shrink-0 text-faint">›</li>
                <li aria-current="page" className="truncate font-semibold text-ink">{activeTab?.label ?? activeArea.label}</li>
              </ol>
            </nav>
          </div>
          {/* No celular os controles quebram em linha em vez de estourar a largura: o alternador de tema
              e o de privacidade ficam acessíveis justo onde mais importam (tela compartilhada). */}
          <div className="flex shrink-0 items-center gap-2 max-md:flex-wrap max-md:justify-end max-md:gap-1.5">
            <PeriodPicker />
            <span
              title={company?.tax_regime_label ?? 'Regime não declarado'}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-line-strong bg-surface px-3 text-xs font-semibold whitespace-nowrap text-ink max-md:hidden"
            >
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-positive" />
              Loja Principal
            </span>
            <IconButton
              label={privacyMode ? 'Mostrar custos e lucro' : 'Ocultar custos e lucro'}
              onClick={() => {
                const next = !privacyMode
                setPrivacyMode(next)
                setMaskSensitiveCosts(next)
                queryClient.invalidateQueries()
              }}
            >
              {privacyMode ? <Eye size={16} /> : <EyeOff size={16} />}
            </IconButton>
            <IconButton
              label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}
              onClick={() => toggleThemeMode()}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </IconButton>
            <Button variant="secondary" onClick={() => setShowHelp((h) => !h)} aria-expanded={showHelp}>
              <HelpCircle size={15} /> Ajuda
            </Button>
            {session.principal && (
              <span
                title={`${session.principal.operator_id} · ${session.principal.role}`}
                className="inline-flex h-9 items-center gap-2 rounded-full bg-neutral-soft pr-1 pl-3 text-xs"
              >
                <strong className="font-semibold text-ink">{session.principal.name}</strong>
                <button
                  type="button"
                  onClick={() => void session.logout()}
                  aria-label="Sair da sessão"
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-surface px-2.5 font-medium text-muted transition-colors hover:text-ink"
                >
                  <LogOut size={12} /> Sair
                </button>
              </span>
            )}
          </div>
        </header>

        {activeArea.tabs.length > 1 && (
          <nav
            aria-label={`Abas de ${activeArea.label}`}
            className="flex flex-wrap gap-x-1 border-b border-line bg-surface px-7 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-3.5 max-md:[scrollbar-width:none] print:hidden"
          >
            {activeArea.tabs.map((tab) => (
              <Link
                key={tab.view}
                to={tab.path}
                aria-current={tab.view === activeView ? 'page' : undefined}
                className={cx(
                  '-mb-px shrink-0 border-b-2 border-transparent px-3 py-3 text-sm font-medium whitespace-nowrap text-muted no-underline transition-colors',
                  'hover:text-ink aria-[current=page]:border-brand aria-[current=page]:font-semibold aria-[current=page]:text-ink',
                )}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
        )}
        {activeView && <ScreenGuideBar view={activeView} onNavigate={navigateView} />}
        {activeView !== 'import' && <SampleModeBanner onNavigate={navigateView} />}
        {((activeArea.id === 'result' || activeArea.id === 'ads') && !NO_GAPS_BANNER.has(activeView ?? '')) && (
          <DataGapsBanner area={activeArea.id} onNavigate={navigateView} />
        )}
        {SALES_GAPS_VIEWS.has(activeView ?? '') && (
          <DataGapsBanner area="sales" onNavigate={navigateView} />
        )}

        {showHelp && (
          <div className="mx-auto w-full max-w-[1500px] px-7 pt-5 max-md:px-3.5 print:hidden">
            <div className="surface-card flex flex-col gap-4 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <strong className="text-sm text-ink">Guia rápido — Modo Offline / Sem Vínculo</strong>
                  <p className="mt-1 text-xs text-muted">
                    1. Importe relatórios CSV/XLSX em <b>Importar Planilhas</b> · 2. Cadastre custos fixos ou COGS em <b>Custos e impacto</b> · 3. Simule preços e Ads na <b>Calculadora</b>. Nenhum campo ausente é convertido em zero.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setShowHelp(false)}>Fechar</Button>
              </div>
              <DataFundamentalsGuide />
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
