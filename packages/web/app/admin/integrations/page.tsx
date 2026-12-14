'use client'


import { useI18n } from '@/hooks/use-i18n'
import { AppLayout } from '@/components/app-layout'
import { useFeatures } from '@/hooks/use-features'
import { SlackCommandsAdminPanel } from '@/components/slack-commands-settings'
import { GitOauthAppsPanel } from '@/components/git-oauth-apps-panel'
import { NotificationChannelsPanel } from '@/components/integrations/notification-channels-panel'

/** Instance default Slack / Teams channels. Inbound webhook sources and project channels live in each project's settings. */
export default function AdminIntegrationsPage() {
  const { tr } = useI18n();
  const features = useFeatures()

  return (
    <AppLayout>
      <div className=" space-y-4">
        <h1 className="text-heading-1">{tr('Integrations')}</h1>
        <h2 className="text-heading-3">{tr('Default chat channels')}</h2>
        <NotificationChannelsPanel scope={{}} />
        {features.isEnabled('integrations') && (<>
          <h2 className="text-heading-3">{tr('Slack commands')}</h2>
          <SlackCommandsAdminPanel />
        </>)}
        {features.isEnabled('git') && (<>
          <h2 className="text-heading-3">{tr('Git sign-in (OAuth apps)')}</h2>
          <GitOauthAppsPanel />
        </>)}
      </div>
    </AppLayout>
  )
}
