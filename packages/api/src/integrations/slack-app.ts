/** The parts of the Slack app beyond the slash command: link unfurling (Events API) and the app manifest. */
import { and, eq } from 'drizzle-orm';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { decryptSecret, encryptSecret } from '../auth/secrets';
import { issueKeyOfUrl, issueUrl, shareableIssue } from './chat-ops';
import { slackFormat, slackLinkedUserId } from './slack-commands';
import { chatHttp, getSetting, putSetting } from './chat-store';

const K_TOKEN = 'slack.app.botTokenEnc';

export const hasSlackBotToken = async () => !!(await getSetting(K_TOKEN));
export const saveSlackBotToken = (token: string) => putSetting(K_TOKEN, token ? encryptSecret(token) : '');
async function botToken(): Promise<string | null> {
  const enc = await getSetting(K_TOKEN);
  if (!enc) return null;
  try { return decryptSecret(enc); } catch { return null; }
}

export interface LinkShared {
  type: 'link_shared'; user?: string; channel?: string; message_ts?: string; unfurl_id?: string; source?: string;
  links?: Array<{ url: string }>;
}

/**
 * Unfurls with the permissions of the person who posted the link. The preview is seen by the whole channel, so issues
 * with a security level are never unfurled.
 */
export async function unfurlLinks(team: string, event: LinkShared): Promise<void> {
  const links = (event.links ?? []).map((l) => ({ url: l.url, key: issueKeyOfUrl(l.url) })).filter((l) => l.key).slice(0, 5);
  const token = links.length ? await botToken() : null;
  if (!token || !event.user) return;
  const target = event.unfurl_id && event.source ? { unfurl_id: event.unfurl_id, source: event.source } : { channel: event.channel, ts: event.message_ts };
  const userId = await slackLinkedUserId(team, event.user);
  const [user] = userId ? await db.select().from(schema.users).where(and(eq(schema.users.id, userId), eq(schema.users.active, true))).limit(1) : [];
  let body: Record<string, unknown>;
  if (!user) {
    body = { ...target, unfurls: {}, user_auth_required: true, user_auth_message: 'Link your Slack account to see Veqsio previews: create a code in your Veqsio profile, then run `/veqsio link <code>`.' };
  } else {
    const unfurls: Record<string, unknown> = {};
    for (const l of links) {
      const i = await shareableIssue(user, l.key!);
      if (!i) continue;
      const e = slackFormat.esc;
      unfurls[l.url] = { blocks: [
        { type: 'section', text: { type: 'mrkdwn', text: `*<${issueUrl(i.key)}|${i.key}>* ${e(i.summary)}` } },
        { type: 'context', elements: [{ type: 'mrkdwn', text: `Status: ${e(i.status ?? '-')} · Priority: ${e(i.priority ?? '-')} · Assignee: ${e(i.assignee ?? 'Unassigned')}` }] },
      ] };
    }
    if (!Object.keys(unfurls).length) return;
    body = { ...target, unfurls };
  }
  const res = await chatHttp.fetch('https://slack.com/api/chat.unfurl', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => null);
  if (!data?.ok) console.error('[slack] chat.unfurl failed:', data?.error ?? res.status);
}

/** App manifest for "Create New App > From a manifest" at api.slack.com. */
export function slackManifest(base: string) {
  const url = base.replace(/\/+$/, '');
  return {
    display_information: { name: 'Veqsio', description: 'Create, find and update Veqsio issues from Slack', background_color: '#1f2937' },
    features: {
      bot_user: { display_name: 'Veqsio', always_online: false },
      slash_commands: [{ command: '/veqsio', url: `${url}/rest/api/2/integrations/slack/command`, description: 'Work with Veqsio issues', usage_hint: 'help | create PROJ summary | PROJ-123 | comment | assign | transition | search', should_escape: true }],
      unfurl_domains: [new URL(url).hostname],
    },
    oauth_config: { scopes: { bot: ['commands', 'links:read', 'links:write'] } },
    settings: {
      event_subscriptions: { request_url: `${url}/rest/api/2/integrations/slack/events`, bot_events: ['link_shared'] },
      org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false,
    },
  };
}
