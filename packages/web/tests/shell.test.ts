import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasShell, readShellState } from '../lib/shell'

const app = join(import.meta.dir, '..', 'app')
const FRAMED = /<AppLayout|<PagesWorkspace|<ListTemplateImport|<MigrationToolWizard/

describe('application frame', () => {
  test('every page that draws the frame is in a section the root layout frames', () => {
    const missing = (readdirSync(app, { recursive: true }) as string[])
      .filter((f) => f.endsWith('page.tsx') && FRAMED.test(readFileSync(join(app, f), 'utf8')))
      .filter((f) => !hasShell(`/${f}`))
    expect(missing).toEqual([])
  })

  test('sign-in, portal and public pages have no frame', () => {
    for (const path of ['/', '/login', '/portal/help', '/p/DEMO', '/intake/x', '/reset-password']) expect(hasShell(path)).toBe(false)
  })

  test('cookie values are validated', () => {
    expect(readShellState(() => '../x').project).toBeNull()
    expect(readShellState((n) => (n === 'veqsio_project' ? 'DEMO' : '1'))).toEqual({ project: 'DEMO', projectMenuCollapsed: true, issuePanelCollapsed: true })
  })
})
