'use client'


import { useI18n } from '@/hooks/use-i18n'
import { useState } from 'react'
import { toast } from '@/components/toast'
import { useLinkRepo, useRotateSecret, useScmRepos, useUnlinkRepo, useUpdateRepo, type ScmRepo, type ScmProvider, type ScmRepoCreated } from '@/hooks/use-scm'
import { confirmDialog } from '@/components/dialogs'

const LABEL: Record<ScmProvider, string> = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea / Forgejo', bitbucket: 'Bitbucket Cloud', bitbucket_server: 'Bitbucket Server / Data Center', azure_devops: 'Azure DevOps' }
const HINT: Record<ScmProvider, string> = {
  github: 'Webhook: content type application/json, secret below. Events: Pushes, Pull requests, Workflow runs.',
  gitlab: 'Webhook: paste the secret into "Secret token". Triggers: Push, Merge request, Pipeline events.',
  gitea: 'Webhook type Gitea (or GitHub): secret below. Events: Push, Pull request.',
  bitbucket: 'Bitbucket Cloud does not sign deliveries: the URL below carries the secret, keep it private. Triggers: Repository push, Pull request.',
  bitbucket_server: 'Webhook: paste the secret into "Secret" (deliveries are signed). Events: Repository push, Pull request. To read commit messages give an HTTP access token below.',
  azure_devops: 'Project settings, Service hooks, Web Hooks: create one hook per event with the URL below (it carries the secret, keep it private). Events: Code pushed, Pull request created, updated and merge attempted, Build completed. The access token is a personal access token with Code (read & write).',
}

export function RepositoriesPanel({ projectKey }: { projectKey: string }) {
  const { tr } = useI18n();

  const repos = useScmRepos(projectKey)
  const link = useLinkRepo(projectKey)
  const unlink = useUnlinkRepo(projectKey)
  const rotate = useRotateSecret(projectKey)
  const [provider, setProvider] = useState<ScmProvider>('github')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [branch, setBranch] = useState('main')
  const [token, setToken] = useState('')
  const [createIssues, setCreateIssues] = useState(false)
  const [openedTo, setOpenedTo] = useState('')
  const [mergedTo, setMergedTo] = useState('')
  const [created, setCreated] = useState<ScmRepoCreated | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const res = await link.mutateAsync({ provider, name: name.trim(), baseUrl: baseUrl.trim() || null, defaultBranch: branch.trim() || 'main', accessToken: token || null, createIssues, prOpenedTransition: openedTo.trim() || null, prMergedTransition: mergedTo.trim() || null })
      setCreated(res); setName(''); setToken('')
    } catch (err: any) { toast(err?.message || tr('Failed to link the repository'), 'error') }
  }

  return (
    <div className="space-y-6">
      <p className="text-body-sm text-[var(--text-secondary)]">
        {tr('Link a repository to see its branches, commits, pull requests and builds on issues. Any branch name, commit message or pull request title containing an issue key (')}{projectKey}{tr('-123) is linked. Smart commits:')} <code>{projectKey}-123 #comment text #done</code> {tr('(the commit author\'s email must match a user with permission).')} </p>
      {created && (
        <div role="status" className="rounded-lg border border-[var(--brand-500)] p-4 space-y-2 text-body-sm">
          <p className="font-medium">{tr('Repository linked. Copy these now: the secret is not shown again.')}</p>
          <p>{tr('Payload URL:')} <code className="break-all">{created.webhookUrl}</code></p>
          {created.provider !== 'bitbucket' && created.provider !== 'azure_devops' && <p>{tr('Secret:')} <code className="break-all">{created.webhookSecret}</code></p>}
          <p className="text-[var(--text-secondary)]">{tr(HINT[created.provider])}</p>
          <button type="button" className="veqsio-btn-secondary text-sm" onClick={() => setCreated(null)}>{tr('Done')}</button>
        </div>
      )}
      <ul className="divide-y divide-[var(--surface-3)] rounded-lg border border-[var(--surface-3)]">
        {(repos.data ?? []).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-body-sm">
            <span className="font-medium">{LABEL[r.provider]}</span>
            <span className="flex-1 truncate">{r.name}{r.baseUrl ? ` · ${r.baseUrl}` : ''}</span>
            <span className="text-caption text-[var(--text-tertiary)]">{r.hasToken ? tr('branch creation on') : tr('no access token')}</span>
            <button type="button" className="text-caption text-[var(--brand-500)] hover:underline" onClick={async () => { try { setCreated(await rotate.mutateAsync(r.id)) } catch (err: any) { toast(err?.message, 'error') } }}>{tr('New secret')}</button>
            <button type="button" className="text-caption text-[var(--error)] hover:underline" onClick={async () => { if ((await confirmDialog(tr('Unlink {name}? Its branch, commit and pull request links are removed.', { name: r.name })))) { try { await unlink.mutateAsync(r.id) } catch (err: any) { toast(err?.message, 'error') } } }}>{tr('Unlink')}</button>
            <RepoRules project={projectKey} repo={r} />
          </li>
        ))}
        {repos.data?.length === 0 && <li className="p-3 text-body-sm text-[var(--text-tertiary)]">{tr('No repositories linked yet.')}</li>}
      </ul>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 rounded-lg border border-[var(--surface-3)] p-4">
        <label className="text-body-sm">{tr('Provider')} <select className="veqsio-input mt-1" value={provider} onChange={(e) => setProvider(e.target.value as ScmProvider)}>
            {(Object.keys(LABEL) as ScmProvider[]).map((p) => <option key={p} value={p}>{LABEL[p]}</option>)}
          </select>
        </label>
        <label className="text-body-sm">{tr('Repository (owner/name)')} <input className="veqsio-input mt-1" required value={name} onChange={(e) => setName(e.target.value)} placeholder={provider === 'bitbucket_server' ? 'PROJ/app' : provider === 'azure_devops' ? (baseUrl ? 'Project/repo' : 'Org/Project/repo') : tr('acme/app')} />
        </label>
        {provider !== 'bitbucket' && (
          <label className="text-body-sm">{tr('Server URL')} {provider === 'gitea' || provider === 'bitbucket_server' ? tr('(required)') : tr('(self-hosted only)')}
            <input className="veqsio-input mt-1" type="url" required={provider === 'gitea' || provider === 'bitbucket_server'} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://git.example.com" />
          </label>
        )}
        <label className="text-body-sm">{tr('Default branch')} <input className="veqsio-input mt-1" value={branch} onChange={(e) => setBranch(e.target.value)} />
        </label>
        <label className="text-body-sm sm:col-span-2">{tr('Access token (optional, lets Veqsio create branches)')} <input className="veqsio-input mt-1" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-body-sm sm:col-span-2"><input type="checkbox" checked={createIssues} onChange={(e) => setCreateIssues(e.target.checked)} />{tr('Create issues from commits (a commit message line "#new-issue Summary")')}</label>
        <label className="text-body-sm">{tr('When a pull request opens, move the issue to (optional)')} <input className="veqsio-input mt-1" value={openedTo} onChange={(e) => setOpenedTo(e.target.value)} placeholder="In Review" /></label>
        <label className="text-body-sm">{tr('When a pull request is merged, move the issue to (optional)')} <input className="veqsio-input mt-1" value={mergedTo} onChange={(e) => setMergedTo(e.target.value)} placeholder="Done" /></label>
        <p className="text-caption text-[var(--text-tertiary)] sm:col-span-2">{tr('Status rules act as the person whose connected Git account opened or merged the pull request, and only make moves the workflow allows.')}</p>
        <div className="sm:col-span-2"><button type="submit" className="veqsio-btn-primary text-sm" disabled={link.isPending}>{tr('Link repository')}</button></div>
      </form>
    </div>
  )
}

/** Status moves driven by pull requests, per repository. Empty = off. */
function RepoRules({ project, repo }: { project: string; repo: ScmRepo }) {
  const { tr } = useI18n()
  const update = useUpdateRepo(project)
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(repo.prOpenedTransition ?? '')
  const [merged, setMerged] = useState(repo.prMergedTransition ?? '')
  const summary = [repo.prOpenedTransition && `${tr('opened')} → ${repo.prOpenedTransition}`, repo.prMergedTransition && `${tr('merged')} → ${repo.prMergedTransition}`].filter(Boolean).join(', ')
  return (
    <div className="basis-full text-caption">
      <button type="button" className="text-[var(--brand-500)] hover:underline" onClick={() => setOpen(!open)}>{tr('Status rules')}{summary ? `: ${summary}` : ''}</button>
      {open && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); try { await update.mutateAsync({ id: repo.id, prOpenedTransition: opened.trim() || null, prMergedTransition: merged.trim() || null }); setOpen(false) } catch (err: any) { toast(err?.message, 'error') } }}>
          <label>{tr('Pull request opened')} <input className="veqsio-input mt-1" value={opened} onChange={(e) => setOpened(e.target.value)} placeholder="In Review" /></label>
          <label>{tr('Pull request merged')} <input className="veqsio-input mt-1" value={merged} onChange={(e) => setMerged(e.target.value)} placeholder="Done" /></label>
          <button type="submit" className="veqsio-btn-primary text-sm" disabled={update.isPending}>{tr('Save')}</button>
        </form>
      )}
    </div>
  )
}
