import { RouterProvider } from 'react-router/dom'
import { Toaster } from 'sonner'
import { router } from './app/router'
import './features/auth/AuthGate.css'
import './App.css'

/** Raiz do aplicativo: roteador + avisos. O layout está em app/AppShell e cada tela em features/. */
function App() {
  return (
    <>
      <RouterProvider router={router} />
      <Toaster position="bottom-right" richColors closeButton />
    </>
  )
}

export default App
