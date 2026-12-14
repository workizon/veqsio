'use client'


import { getIntlLocale } from '@/lib/i18n'
import { useI18n } from '@/hooks/use-i18n'
import { useRef, useState } from 'react'
import Link from 'next/link'
import { AppLayout } from '@/components/app-layout'
import { Breadcrumb } from '@/components/breadcrumb'
import { EmptyState } from '@/components/empty-state'
import { Spinner } from '@/components/spinner'
import { useMyIssues } from '@/hooks/use-dashboards'
import { useMyself, useUpdateMyself, useUploadMyAvatar, useRemoveMyAvatar } from '@/hooks/use-issues'
import { useActivityStream } from '@/hooks/use-dashboards'
import { Avatar } from '@/components/avatar'
import { MfaSettings } from '@/components/mfa-settings'
import { useFeatures } from '@/hooks/use-features'
import { CalendarFeedSettings } from '@/components/calendar-feed-settings'
import { SlackLinkSettings } from '@/components/slack-commands-settings'
import { GitAccountsSettings } from '@/components/git-accounts-settings'
import { toast } from '@/components/toast'
import { Camera, Trash2, Edit3, Mail, User, CheckCircle2, Clock, ArrowRight, KeyRound } from 'lucide-react'

export default function ProfilePage() {
  const { tr } = useI18n();
  const features = useFeatures()

  const { data: user, isLoading: userLoading } = useMyself()
  const { data: myIssues, isLoading: issuesLoading } = useMyIssues()
  const { data: activity, isLoading: activityLoading } = useActivityStream(10)

  const update = useUpdateMyself()
  const uploadAvatar = useUploadMyAvatar()
  const removeAvatar = useRemoveMyAvatar()
  const fileInput = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(false)
  const [displayName, setDisplayName] = useState('')

  if (userLoading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-[60vh]">
          <Spinner size="lg" />
        </div>
      </AppLayout>
    )
  }

  if (!user) {
    return (
      <AppLayout>
        <EmptyState icon="frown" title={tr('Profile not found')} description={tr('Could not load your profile.')} />
      </AppLayout>
    )
  }

  const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
  const handleAvatarPick = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ''
    if (!file) return
    if (!AVATAR_TYPES.includes(file.type)) { toast(tr('Use a PNG, JPEG, GIF or WebP picture'), 'error'); return }
    if (file.size > 2 * 1024 * 1024) { toast(tr('The picture is too large (2 MB at most)'), 'error'); return }
    try { await uploadAvatar.mutateAsync(file); toast(tr('Profile picture updated'), 'success') }
    catch (e: any) { toast(e?.message || tr('Could not upload the picture'), 'error') }
  }
  const handleAvatarRemove = async () => {
    try { await removeAvatar.mutateAsync(); toast(tr('Profile picture removed'), 'success') }
    catch (e: any) { toast(e?.message || tr('Could not remove the picture'), 'error') }
  }
  const avatarSrc = user.avatarUrls?.['48x48']

  const handleSave = async () => {
    const name = displayName.trim()
    if (!name) { toast(tr('Display name cannot be empty'), 'error'); return }
    if (name === (user.name || user.displayName)) { setEditing(false); return }
    try {
      await update.mutateAsync({ displayName: name })
      toast(tr('Profile updated'), 'success')
      setEditing(false)
    } catch (e: any) {
      toast(e?.message || tr('Could not update profile'), 'error')
    }
  }

  return (
    <AppLayout>
      <div className="space-y-6">
        <Breadcrumb items={[{ label: tr('Profile') }]} />

        {/* Profile card */}
        <div className="veqsio-card flex flex-col sm:flex-row items-start gap-4">
          <div className="flex flex-col items-center gap-2 shrink-0">
            <Avatar name={user.name || user.displayName || 'User'} src={avatarSrc} size="xl" />
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only" aria-label={tr('Upload a profile picture')} onChange={(e) => handleAvatarPick(e.target.files?.[0])} />
            <div className="flex gap-1">
              <button type="button" onClick={() => fileInput.current?.click()} disabled={uploadAvatar.isPending} className="veqsio-btn-secondary flex items-center gap-1 text-xs disabled:opacity-60">
                <Camera className="w-3.5 h-3.5" />{uploadAvatar.isPending ? tr('Uploading…') : avatarSrc ? tr('Change photo') : tr('Add photo')}
              </button>
              {avatarSrc && (
                <button type="button" onClick={handleAvatarRemove} disabled={removeAvatar.isPending} className="veqsio-btn-secondary flex items-center gap-1 text-xs disabled:opacity-60" aria-label={tr('Remove photo')} title={tr('Remove photo')}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h1 className="text-heading-1 text-[var(--text-primary)]">{user.name || user.displayName}</h1>
                <p className="text-body-sm text-[var(--text-secondary)]">@{user.key || user.username}</p>
              </div>
              <button
                onClick={() => {
                  setDisplayName(user.name || user.displayName || '')
                  setEditing(!editing)
                }}
                className="veqsio-btn-secondary flex items-center gap-1"
              >
                <Edit3 className="w-4 h-4" />
                <span className="hidden sm:inline">{editing ? tr('Cancel') : tr('Edit')}</span>
              </button>
            </div>

            {editing ? (
              <div className="mt-4 space-y-3 max-w-md">
                <div>
                  <label className="text-caption font-medium text-[var(--text-secondary)] block mb-1">{tr('Display name')}</label>
                  <input
                    type="text"
                    className="veqsio-input w-full"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleSave() }}
                    autoFocus
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button onClick={() => setEditing(false)} className="veqsio-btn-secondary">{tr('Cancel')}</button>
                  <button onClick={handleSave} disabled={update.isPending} className="veqsio-btn-primary disabled:opacity-60">{update.isPending ? tr('Saving…') : tr('Save')}</button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap gap-4 text-body-sm text-[var(--text-secondary)]">
                <div className="flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-[var(--text-tertiary)]" />
                  {user.emailAddress || tr('No email')}
                </div>
                <div className="flex items-center gap-1.5">
                  <User className="w-4 h-4 text-[var(--text-tertiary)]" />
                  {user.active ? tr('Active') : tr('Inactive')}
                </div>
              </div>
            )}

            {/* Nav links */}
            <div className="mt-4 pt-4 border-t border-[var(--surface-3)] flex flex-wrap gap-3">
              <Link
                href="/profile/tokens"
                className="inline-flex items-center gap-1.5 text-body-sm text-[var(--brand-500)] hover:underline"
              >
                <KeyRound className="w-4 h-4" />
                {tr('Personal Access Tokens')} </Link>
            </div>
          </div>
        </div>

        <MfaSettings />

        {features.isEnabled('calendar') && <CalendarFeedSettings />}

        {features.isEnabled('git') && <GitAccountsSettings />}

        {features.isEnabled('integrations') && <SlackLinkSettings />}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Assigned issues */}
          <div className="lg:col-span-2 space-y-4">
            <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-[var(--text-tertiary)]" />
              {tr('My Issues')} </h2>
            {issuesLoading ? (
              <div className="flex items-center justify-center py-8">
                <Spinner />
              </div>
            ) : !myIssues?.length ? (
              <EmptyState icon="inbox" title={tr('No assigned issues')} description={tr('Issues assigned to you will appear here.')} />
            ) : (
              <div className="border border-[var(--surface-3)] rounded-lg overflow-hidden">
                {myIssues.map((issue) => (
                  <Link
                    key={issue.id}
                    href={`/issues/${issue.key}`}
                    className="flex items-center justify-between px-4 py-3 border-b border-[var(--surface-3)] last:border-0 hover:bg-[var(--surface-1)] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-body-sm text-[var(--text-primary)] truncate">{issue.summary}</div>
                      <div className="text-caption text-[var(--text-tertiary)]">{issue.key} · {issue.status}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-[var(--text-tertiary)] flex-shrink-0" />
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Activity stream */}
          <div className="space-y-4">
            <h2 className="text-heading-2 text-[var(--text-primary)] flex items-center gap-2">
              <Clock className="w-5 h-5 text-[var(--text-tertiary)]" />
              {tr('Activity')} </h2>
            {activityLoading ? (
              <div className="flex items-center justify-center py-8">
                <Spinner />
              </div>
            ) : !activity?.length ? (
              <EmptyState icon="history" title={tr('No recent activity')} description={tr('Your actions will appear here.')} />
            ) : (
              <div className="space-y-3">
                {activity.map((item) => (
                  <div key={item.id} className="veqsio-card">
                    <p className="text-body-sm text-[var(--text-primary)]">
                      <span className="font-medium">{tr(item.user)}</span>{' '}
                      {tr(item.action)}{' '}
                      <Link href={`/issues/${item.issueKey}`} className="text-[var(--brand-500)] hover:underline">
                        {item.issueKey}
                      </Link>
                    </p>
                    <p className="text-caption text-[var(--text-tertiary)] mt-1">
                      {new Date(item.timestamp).toLocaleDateString(getIntlLocale())}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  )
}
