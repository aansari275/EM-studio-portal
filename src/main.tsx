import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import './index.css'
import App from './App'
import { AuthGate } from './components/AuthGate'
import { SelectionProvider } from './lib/selection'
import { ROUTER_BASE } from './lib/erp'
// Buyer links are their own small bundle: a buyer never downloads the studio app.
const CatalogView = lazy(() => import('./pages/CatalogView').then((m) => ({ default: m.CatalogView })))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
    },
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={ROUTER_BASE}>
        <Routes>
          {/* Buyer-facing. Deliberately OUTSIDE AuthGate: a buyer has no account. */}
          <Route path="/c/:id" element={<Suspense fallback={null}><CatalogView /></Suspense>} />
          <Route
            path="*"
            element={
              <AuthGate>
                <SelectionProvider>
                  <App />
                </SelectionProvider>
              </AuthGate>
            }
          />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
