import { Navigate, createBrowserRouter, type RouteObject } from 'react-router'
import { AppShell } from './AppShell'
import { DEFAULT_PATH, LEGACY_URL_REDIRECTS, navAreas } from './navigation'
import { NotFound, RouteError } from './RouteError'
import { screens } from './screens'

const screenRoutes: RouteObject[] = navAreas.flatMap((area) => area.tabs).map((tab) => ({
  // Configurações aceita uma seção opcional no final: /dados/configuracoes/ads
  path: tab.path.slice(1) + (tab.view === 'settings' ? '/:secao?' : ''),
  lazy: screens[tab.view],
}))

const legacyRedirectRoutes: RouteObject[] = LEGACY_URL_REDIRECTS.map((r) => ({
  path: r.from,
  element: <Navigate to={r.to} replace />,
}))

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: AppShell,
    children: [
      { index: true, element: <Navigate to={DEFAULT_PATH} replace /> },
      // O erro de uma tela cai aqui e o shell (menu, período, abas) continua de pé.
      { errorElement: <RouteError />, children: [...screenRoutes, ...legacyRedirectRoutes, { path: '*', Component: NotFound }] },
    ],
  },
]

export const router = createBrowserRouter(routes)
