/**
 * The application frame (header, side menus, footer) lives in the root layout, so it stays mounted while the user
 * moves between pages. These are the sections that have it; sign-in, the portal and public pages do not.
 */
const SHELL_SECTIONS = new Set([
  'admin', 'approvals', 'automation', 'backlog', 'boards', 'calendar', 'customers', 'dashboard', 'dashboards',
  'filters', 'initiatives', 'issues', 'm', 'overview', 'pages', 'profile', 'projects', 'reports', 'roadmap',
  'servicedesk', 'settings', 'teams', 'triage', 'views',
])

export const hasShell = (pathname: string) => SHELL_SECTIONS.has(pathname.split('/')[1] ?? '')

/**
 * Side menu choices, mirrored into cookies so the server can render the menus in their final state.
 * sessionStorage / localStorage stay the source of truth in the browser.
 */
export const PROJECT_COOKIE = 'veqsio_project'
export const PROJECT_MENU_COOKIE = 'veqsio_project_menu'
export const ISSUE_PANEL_COOKIE = 'veqsio_issue_panel'

export interface ShellState { project: string | null; projectMenuCollapsed: boolean; issuePanelCollapsed: boolean }

export function readShellState(get: (name: string) => string | undefined): ShellState {
  const project = get(PROJECT_COOKIE)
  return {
    project: project && /^[A-Za-z][A-Za-z0-9_]*$/.test(project) ? project : null,
    projectMenuCollapsed: get(PROJECT_MENU_COOKIE) === '1',
    issuePanelCollapsed: get(ISSUE_PANEL_COOKIE) === '1',
  }
}

/** A null value removes the cookie. */
export function writeShellCookie(name: string, value: string | null) {
  document.cookie = `${name}=${value ?? ''}; path=/; SameSite=Lax; max-age=${value === null ? 0 : 31536000}`
}
