'use client'

import { createContext, useContext } from 'react'
import type { ShellState } from '@/lib/shell'

/** What the server read from the cookies, for the first render of the side menus. */
export const InitialShellState = createContext<ShellState>({ project: null, projectMenuCollapsed: false, issuePanelCollapsed: false })
export const useInitialShellState = () => useContext(InitialShellState)
