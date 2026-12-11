import { overrideYaml, type UpgradeRequest } from './plan'

export interface ExecResult { code: number; stdout: string; stderr: string }
export interface ExecOptions { stdoutFile?: string; stdinFile?: string; timeoutMs?: number }
/** Runs one program with an argument list (never through a shell). Injected so the sequence can be tested without Docker. */
export type Exec = (cmd: string[], opts?: ExecOptions) => Promise<ExecResult>

export interface RunnerDeps {
  exec: Exec
  fetchHealth: () => Promise<{ ok: boolean; version?: string }>
  writeFile: (path: string, content: string) => Promise<void>
  removeFile: (path: string) => Promise<void>
  fileSize: (path: string) => Promise<number>
  sleep: (ms: number) => Promise<void>
  now: () => number
  config: {
    composeFile: string
    overrideFile: string
    envFile: string
    backupDir: string
    network: string
    healthTimeoutMs: number
    healthIntervalMs: number
  }
  log: (line: string) => void
  setStep: (step: string) => void
}

export type Outcome =
  | { status: 'succeeded'; backup: string }
  | { status: 'failed'; error: string; backup?: string }
  | { status: 'rolled_back'; error: string; backup: string }
  | { status: 'rollback_failed'; error: string; backup: string }

class StepError extends Error {}

/**
 * The upgrade, step by step. Order matters: nothing that can be undone is changed before the backup is verified and the
 * new images are on the host; the old images are remembered so a failed start can go back to them. The database is NOT
 * restored automatically (migrations only move forward, and a restore loses everything written since the backup): the
 * result names the backup file so an administrator decides.
 */
export async function runUpgrade(req: UpgradeRequest, d: RunnerDeps): Promise<Outcome> {
  const { exec, config: c } = d
  const compose = (...args: string[]) => ['docker', 'compose', '-f', c.composeFile, ...args]
  const composeWith = (...args: string[]) => ['docker', 'compose', '-f', c.composeFile, '-f', c.overrideFile, ...args]
  const must = async (what: string, cmd: string[], opts?: ExecOptions) => {
    const r = await exec(cmd, opts)
    if (r.code !== 0) throw new StepError(`${what} failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 400)}`)
    return r
  }

  let backup: string | undefined
  let previous: { api: string; web: string } | undefined
  let touched = false
  try {
    d.setStep('preflight'); d.log(`upgrade ${req.id} to ${req.version} requested by ${req.requestedBy}`)
    const ids = await must('reading the running images', ['docker', 'inspect', '--format', '{{.Image}}', 'veqsio-api', 'veqsio-web'])
    const [api, web] = ids.stdout.trim().split(/\s+/)
    if (!api?.startsWith('sha256:') || !web?.startsWith('sha256:')) throw new StepError('could not read the images that are running now')
    previous = { api, web }

    d.setStep('backup')
    const stamp = new Date(d.now()).toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z')
    backup = `${c.backupDir}/pre-upgrade-${req.version}-${stamp}.dump`
    const partial = `${backup}.partial`
    await must('database backup', compose('exec', '-T', 'postgres', 'sh', '-c', 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom'), { stdoutFile: partial, timeoutMs: 30 * 60_000 })
    if ((await d.fileSize(partial)) <= 0) throw new StepError('database backup is empty')
    await must('checking the backup', compose('exec', '-T', 'postgres', 'pg_restore', '--list'), { stdinFile: partial })
    await must('keeping the backup', ['mv', '--', partial, backup])
    d.log(`backup ${backup}`)

    d.setStep('pull')
    for (const ref of [req.images.api, req.images.web]) await must(`pulling ${ref}`, ['docker', 'pull', ref], { timeoutMs: 20 * 60_000 })

    d.setStep('migrate')
    await must('database migration', ['docker', 'run', '--rm', '--network', c.network, '--env-file', c.envFile, req.images.api, 'bun', 'packages/db/migrate.ts'], { timeoutMs: 20 * 60_000 })

    d.setStep('restart')
    touched = true
    await d.writeFile(c.overrideFile, overrideYaml(req.images))
    await must('starting the new version', composeWith('up', '-d', '--no-build', '--no-deps', 'api', 'web'), { timeoutMs: 10 * 60_000 })

    d.setStep('health')
    if (!(await waitHealthy(d, req.version))) throw new StepError(`the new version did not become healthy within ${Math.round(c.healthTimeoutMs / 1000)} s`)
    d.setStep('done'); d.log('upgrade finished')
    return { status: 'succeeded', backup }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    d.log(`ERROR ${error}`)
    if (!touched || !previous) return { status: 'failed', error, backup }
    return rollBack(error, previous, backup!, d, composeWith)
  }
}

async function waitHealthy(d: RunnerDeps, version: string | null): Promise<boolean> {
  const until = d.now() + d.config.healthTimeoutMs
  while (d.now() < until) {
    try {
      const h = await d.fetchHealth()
      if (h.ok && (version === null || h.version === version)) return true
    } catch { /* not up yet */ }
    await d.sleep(d.config.healthIntervalMs)
  }
  return false
}

async function rollBack(error: string, previous: { api: string; web: string }, backup: string, d: RunnerDeps, composeWith: (...a: string[]) => string[]): Promise<Outcome> {
  d.setStep('rollback'); d.log('rolling back to the previous images')
  try {
    await d.writeFile(d.config.overrideFile, overrideYaml(previous))
    const r = await d.exec(composeWith('up', '-d', '--no-build', '--no-deps', 'api', 'web'), { timeoutMs: 10 * 60_000 })
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().slice(0, 300))
    if (!(await waitHealthy(d, null))) throw new Error('the previous version did not become healthy')
    // the override is no longer needed: compose goes back to the images it knew before
    await d.removeFile(d.config.overrideFile).catch(() => {})
    d.log('rollback finished; the database was left as the migration made it (backup kept)')
    return { status: 'rolled_back', error, backup }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    d.log(`ROLLBACK FAILED ${msg}`)
    return { status: 'rollback_failed', error: `${error}; rollback: ${msg}`, backup }
  }
}
