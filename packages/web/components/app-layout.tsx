'use client'

import { Sidebar } from '@/components/sidebar'
import { Header } from '@/components/header'
import { Suspense, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { AdminSidebar } from '@/components/admin/admin-sidebar'
import { AnnouncementBanner } from '@/components/announcement-banner'
import { LicenceBanner } from '@/components/licence-banner'
import { ProjectSidebar } from '@/components/project/project-sidebar'
import { projectKeyFromPath, resolveProjectContext } from '@/lib/project-nav'
import { InitialShellState, useInitialShellState } from '@/components/shell-state'
import { PROJECT_COOKIE, hasShell, writeShellCookie, type ShellState } from '@/lib/shell'
import { ProductFooter } from '@/components/product-footer'

const InShell = createContext(false)
/** Root layout: keeps one frame mounted across page changes. */
export function AppShellRoot({ initial, children }: { initial: ShellState; children: React.ReactNode }) {
  const pathname = usePathname() || ''
  return (
    <InitialShellState.Provider value={initial}>
      {hasShell(pathname) ? <Shell>{children}</Shell> : children}
    </InitialShellState.Provider>
  )
}

/** Used by the pages. Inside the root frame it adds nothing; anywhere else it draws the frame itself. */
export function AppLayout({ children }: { children: React.ReactNode }) {
  return useContext(InShell) ? <>{children}</> : <Shell>{children}</Shell>
}

function Shell({ children }: { children: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const pathname = usePathname() || ''
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/')
  // The project menu also stays on Issues / Board / Backlog / Roadmap / Reports for the project you came from.
  const [remembered, setRemembered] = useState<string | null>(useInitialShellState().project)
  const ctx = isAdmin ? { key: null, remember: null } : resolveProjectContext(pathname, remembered)
  const projectKey = ctx.key
  const restored = useRef(false)
  useLayoutEffect(() => {
    try {
      // First run: what this tab remembers wins over the cookie, which is shared by all tabs.
      if (!restored.current) {
        restored.current = true
        if (!projectKeyFromPath(pathname)) {
          setRemembered(window.sessionStorage.getItem('veqsio-project-context'))
          return
        }
      }
      if (ctx.remember !== remembered) setRemembered(ctx.remember)
      if (ctx.remember) window.sessionStorage.setItem('veqsio-project-context', ctx.remember)
      else window.sessionStorage.removeItem('veqsio-project-context')
      writeShellCookie(PROJECT_COOKIE, ctx.remember)
    } catch { /* storage unavailable */ }
  }, [ctx.remember, remembered, pathname])
  const sided = isAdmin || !!projectKey

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1280px)')
    const closeOnDesktop = () => { if (desktop.matches) setMobileMenuOpen(false) }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  return (
    <InShell.Provider value>
    <div className="min-h-screen bg-[var(--surface-1)]">
      <Sidebar mobileOpen={mobileMenuOpen} onMobileClose={() => setMobileMenuOpen(false)} />
      <Header onMenuToggle={() => setMobileMenuOpen(!mobileMenuOpen)} />
      <main className="pt-header min-h-screen flex flex-col">
        <AnnouncementBanner />
        <LicenceBanner />
        <div className={`p-4 lg:p-6 w-full flex-1 ${sided ? 'lg:flex lg:gap-8' : ''}`}>
          {isAdmin && <Suspense fallback={null}><AdminSidebar /></Suspense>}
          {projectKey && <Suspense fallback={null}><ProjectSidebar projectKey={projectKey} /></Suspense>}
          <div className={sided ? 'min-w-0 flex-1' : 'contents'}>{children}</div>
        </div>
        <ProductFooter />
      </main>
    </div>
    </InShell.Provider>
  )
}
