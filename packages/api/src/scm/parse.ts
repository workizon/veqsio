/**
 * Pure helpers for the git integrations: signature checks, issue-key extraction, smart-commit commands and
 * normalisation of webhook payloads from GitHub, GitLab, Gitea and Bitbucket into one event shape.
 */
import { createHmac, timingSafeEqual } from 'crypto';

export type Provider = 'github' | 'gitlab' | 'gitea' | 'bitbucket' | 'bitbucket_server' | 'azure_devops';
export const PROVIDERS: readonly Provider[] = ['github', 'gitlab', 'gitea', 'bitbucket', 'bitbucket_server', 'azure_devops'];

export interface ScmEvent {
  kind: 'branch' | 'commit' | 'pull_request' | 'build';
  /** branch name, commit sha or PR number (for builds: the branch the build ran on) */
  ref: string;
  branch?: string;
  title?: string;
  url?: string;
  /** PR: open | merged | closed. Build: pending | success | failed. */
  status?: string;
  author?: string;
  authorEmail?: string;
  /** The provider account that triggered the delivery (pusher / sender / PR actor): authenticated by the provider, unlike the commit's author e-mail. */
  actor?: string;
  /** text scanned for issue keys */
  texts: string[];
  /** full commit message (smart commits) */
  message?: string;
  /** Bitbucket Server pushes carry no commits: the range to fetch them with the repository token. */
  pushRange?: { from: string; to: string };
}

const KEY_RE = /\b[A-Z][A-Z0-9_]{1,49}-\d{1,9}\b/g;

export function extractIssueKeys(...texts: Array<string | undefined | null>): string[] {
  const out = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    // Branch names are often lower-case ("proj-12-fix"): match case-insensitively but only on word boundaries.
    for (const m of t.toUpperCase().matchAll(KEY_RE)) out.add(m[0]);
  }
  return [...out];
}

export interface SmartCommand { key: string; comment?: string; transition?: string }

/** `PROJ-1 #comment text #done` — the first non-comment `#word` is a transition name. */
export function parseSmartCommits(message: string): SmartCommand[] {
  const result: SmartCommand[] = [];
  const re = /\b([A-Za-z][A-Za-z0-9_]{1,49}-\d{1,9})\s+((?:#[\w-]+[^#\n]*)+)/g;
  for (const m of message.matchAll(re)) {
    const cmd: SmartCommand = { key: m[1].toUpperCase() };
    for (const part of m[2].split('#').map((s) => s.trim()).filter(Boolean)) {
      const [word, ...rest] = part.split(/\s+/);
      const w = word.toLowerCase();
      if (w === 'comment') { const text = rest.join(' ').trim(); if (text) cmd.comment = text.slice(0, 2000); }
      else if (!cmd.transition) cmd.transition = w.replace(/-/g, ' ');
    }
    if (cmd.comment || cmd.transition) result.push(cmd);
  }
  return result;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function hmacHex(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

/** Checks the request against the repository's webhook secret in the way each provider signs it. */
export function verifyWebhook(provider: Provider, headers: (name: string) => string | undefined, rawBody: string, secret: string, queryToken?: string): boolean {
  switch (provider) {
    case 'github': {
      const sig = headers('x-hub-signature-256') ?? '';
      return sig.startsWith('sha256=') && safeEqual(sig.slice(7), hmacHex(secret, rawBody));
    }
    case 'gitea': {
      const sig = headers('x-gitea-signature') ?? headers('x-forgejo-signature') ?? headers('x-hub-signature-256')?.replace(/^sha256=/, '') ?? '';
      return sig !== '' && safeEqual(sig, hmacHex(secret, rawBody));
    }
    case 'gitlab':
      return safeEqual(headers('x-gitlab-token') ?? '', secret);
    case 'bitbucket':
      // Bitbucket Cloud does not sign deliveries; the secret travels as ?token= in the configured URL.
      return safeEqual(queryToken ?? '', secret);
    case 'azure_devops':
      // Service hooks cannot sign: the secret is ?token= in the configured URL (or an X-Veqsio-Secret header / the Basic-auth password).
      return safeEqual(queryToken ?? '', secret) || safeEqual(headers('x-veqsio-secret') ?? '', secret) || safeEqual(basicPassword(headers('authorization')), secret);
    case 'bitbucket_server': {
      // Bitbucket Server / Data Center signs with the webhook secret: X-Hub-Signature: sha256=<hmac of the body>.
      const sig = headers('x-hub-signature') ?? '';
      return sig.startsWith('sha256=') && safeEqual(sig.slice(7), hmacHex(secret, rawBody));
    }
  }
}

function basicPassword(h: string | undefined): string {
  const m = /^Basic\s+(\S+)/i.exec(h ?? '');
  if (!m) return '';
  const raw = Buffer.from(m[1], 'base64').toString();
  return raw.slice(raw.indexOf(':') + 1);
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const asObj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const branchOf = (ref: unknown): string | undefined => str(ref)?.replace(/^refs\/heads\//, '');

function pushEvents(branch: string | undefined, commits: any[], repoUrl?: string): ScmEvent[] {
  const out: ScmEvent[] = [];
  if (branch) out.push({ kind: 'branch', ref: branch, branch, url: repoUrl, texts: [branch] });
  for (const c of commits.slice(0, 100)) {
    const o = asObj(c);
    const sha = str(o.id) ?? str(o.sha) ?? str(o.hash);
    const message = str(o.message);
    if (!sha || !message) continue;
    const a = asObj(o.author);
    out.push({
      kind: 'commit', ref: sha, branch, title: message.split('\n')[0].slice(0, 300), url: str(o.url) ?? str(asObj(asObj(o.links).html).href),
      author: str(a.name) ?? str(a.username), authorEmail: str(a.email), texts: [message], message,
    });
  }
  return out;
}

function prStatus(state: string | undefined, merged: boolean): string {
  if (merged || state === 'merged' || state === 'MERGED') return 'merged';
  if (state === 'completed') return 'merged';
  if (state === 'closed' || state === 'declined' || state === 'DECLINED' || state === 'abandoned') return 'closed';
  return 'open';
}

function buildStatus(s: string | undefined): string {
  const v = (s ?? '').toLowerCase();
  if (['success', 'passed', 'completed', 'successful', 'succeeded', 'partiallysucceeded'].includes(v)) return 'success';
  if (['failure', 'failed', 'error', 'canceled', 'cancelled', 'timed_out'].includes(v)) return 'failed';
  return 'pending';
}

/** A commit message line that asks for a new issue: `#new-issue Summary` (also `#create-issue`, optional colon). */
export function newIssueRequest(message: string): string | null {
  const m = /^[ \t]*#(?:new-issue|create-issue)[ \t]*:?[ \t]+(\S.{2,250}?)[ \t]*$/im.exec(message);
  return m ? m[1] : null;
}

/** Normalises one webhook delivery; unknown or irrelevant events give an empty list. */
export function parseWebhook(provider: Provider, event: string | undefined, payload: unknown): ScmEvent[] {
  const actor = webhookActor(provider, payload);
  const evs = parseWebhookEvents(provider, event, payload);
  if (actor) for (const e of evs) e.actor = actor;
  return evs;
}

/** The account that pushed or acted, as the provider reports it (login / username / nickname). */
export function webhookActor(provider: Provider, payload: unknown): string | undefined {
  const p = asObj(payload);
  switch (provider) {
    case 'github': case 'gitea': return str(asObj(p.sender).login) ?? str(asObj(p.sender).username);
    case 'gitlab': return str(p.user_username) ?? str(asObj(p.user).username);
    case 'bitbucket': return str(asObj(p.actor).nickname) ?? str(asObj(p.actor).username);
    case 'bitbucket_server': return str(asObj(p.actor).name) ?? str(asObj(p.actor).slug);
    case 'azure_devops': return str(asObj(asObj(p.resource).pushedBy).uniqueName) ?? str(asObj(asObj(p.resource).createdBy).uniqueName);
  }
}

function parseWebhookEvents(provider: Provider, event: string | undefined, payload: unknown): ScmEvent[] {
  const p = asObj(payload);
  try {
    if (provider === 'github' || provider === 'gitea') {
      const repoUrl = str(asObj(p.repository).html_url);
      if (event === 'push') {
        if (p.deleted) return [];
        return pushEvents(branchOf(p.ref), Array.isArray(p.commits) ? p.commits : [], repoUrl);
      }
      if (event === 'pull_request') {
        const pr = asObj(p.pull_request);
        const number = pr.number ?? p.number;
        if (number === undefined) return [];
        const head = str(asObj(pr.head).ref);
        return [{
          kind: 'pull_request', ref: String(number), branch: head, title: str(pr.title), url: str(pr.html_url),
          status: prStatus(str(pr.state), !!pr.merged), author: str(asObj(pr.user).login) ?? str(asObj(pr.user).username),
          texts: [str(pr.title) ?? '', head ?? '', str(pr.body) ?? ''],
        }];
      }
      if (event === 'workflow_run') {
        const run = asObj(p.workflow_run);
        const b = str(run.head_branch);
        return b ? [{ kind: 'build', ref: b, branch: b, url: str(run.html_url), status: run.status === 'completed' ? buildStatus(str(run.conclusion)) : 'pending', texts: [] }] : [];
      }
      if (event === 'status') {
        const b = str(asObj(Array.isArray(p.branches) ? p.branches[0] : null).name);
        return b ? [{ kind: 'build', ref: b, branch: b, url: str(p.target_url), status: buildStatus(str(p.state)), texts: [] }] : [];
      }
      return [];
    }
    if (provider === 'gitlab') {
      const repoUrl = str(asObj(p.project).web_url);
      if (event === 'Push Hook') {
        if (/^0+$/.test(String(p.after ?? '1'))) return [];
        return pushEvents(branchOf(p.ref), Array.isArray(p.commits) ? p.commits : [], repoUrl);
      }
      if (event === 'Merge Request Hook') {
        const a = asObj(p.object_attributes);
        if (a.iid === undefined) return [];
        const source = str(a.source_branch);
        return [{
          kind: 'pull_request', ref: String(a.iid), branch: source, title: str(a.title), url: str(a.url),
          status: prStatus(str(a.state), a.state === 'merged'), author: str(asObj(p.user).username),
          texts: [str(a.title) ?? '', source ?? '', str(a.description) ?? ''],
        }];
      }
      if (event === 'Pipeline Hook') {
        const a = asObj(p.object_attributes);
        const b = str(a.ref);
        return b ? [{ kind: 'build', ref: b, branch: b, status: buildStatus(str(a.status)), url: str(asObj(p.project).web_url) ? `${asObj(p.project).web_url}/-/pipelines/${a.id}` : undefined, texts: [] }] : [];
      }
      return [];
    }
    if (provider === 'azure_devops') {
      const res = asObj(p.resource);
      const evt = str(p.eventType) ?? event ?? '';
      if (evt === 'git.push') {
        const out: ScmEvent[] = [];
        const webUrl = str(asObj(res.repository).webUrl) ?? str(asObj(res.repository).remoteUrl);
        const refs = (Array.isArray(res.refUpdates) ? res.refUpdates : []).filter((r: any) => str(r?.name)?.startsWith('refs/heads/') && !/^0+$/.test(String(r.newObjectId ?? '1')));
        const commits = (Array.isArray(res.commits) ? res.commits : []).map((c: any) => ({ id: c.commitId, message: c.comment, url: c.remoteUrl ?? c.url, author: { name: asObj(c.author).name, email: asObj(c.author).email } }));
        for (const r of refs) out.push(...pushEvents(branchOf(r.name), refs.length === 1 ? commits : [], webUrl).filter((e) => e.kind === 'branch' || refs.length === 1));
        if (refs.length > 1) out.push(...pushEvents(undefined, commits, webUrl)); // several branches in one push: commits are not attributed to a branch
        return out;
      }
      if (evt.startsWith('git.pullrequest.')) {
        if (res.pullRequestId === undefined) return [];
        const head = branchOf(res.sourceRefName);
        const web = str(asObj(res.repository).webUrl);
        return [{
          kind: 'pull_request', ref: String(res.pullRequestId), branch: head, title: str(res.title), url: web ? `${web}/pullrequest/${res.pullRequestId}` : undefined,
          status: prStatus(str(res.status), false), author: str(asObj(res.createdBy).displayName), texts: [str(res.title) ?? '', head ?? '', str(res.description) ?? ''],
        }];
      }
      if (evt === 'build.complete') {
        const b = branchOf(res.sourceBranch);
        return b ? [{ kind: 'build', ref: b, branch: b, url: str(asObj(asObj(res._links).web).href), status: buildStatus(str(res.result) ?? str(res.status)), texts: [] }] : [];
      }
      return [];
    }
    if (provider === 'bitbucket_server') {
      const base = str(asObj(asObj(p.repository).links).self?.[0]?.href);
      if (event === 'repo:refs_changed') {
        const out: ScmEvent[] = [];
        for (const ch of Array.isArray(p.changes) ? p.changes : []) {
          const ref = asObj(ch.ref);
          if (ref.type !== 'BRANCH' || ch.type === 'DELETE') continue;
          const name = str(ref.displayId) ?? branchOf(ch.refId);
          if (!name) continue;
          out.push({ kind: 'branch', ref: name, branch: name, url: base, texts: [name],
            pushRange: str(ch.toHash) ? { from: /^0+$/.test(String(ch.fromHash ?? '0')) ? '' : String(ch.fromHash), to: String(ch.toHash) } : undefined });
        }
        return out;
      }
      if (event?.startsWith('pr:')) {
        const pr = asObj(p.pullRequest);
        if (pr.id === undefined) return [];
        const head = str(asObj(pr.fromRef).displayId);
        const state = str(pr.state);
        return [{
          kind: 'pull_request', ref: String(pr.id), branch: head, title: str(pr.title), url: str(asObj(Array.isArray(asObj(pr.links).self) ? asObj(pr.links).self[0] : null).href),
          status: prStatus(state, state === 'MERGED'), author: str(asObj(asObj(pr.author).user).displayName) ?? str(asObj(asObj(pr.author).user).name),
          texts: [str(pr.title) ?? '', head ?? '', str(pr.description) ?? ''],
        }];
      }
      return [];
    }
    // bitbucket
    if (event === 'repo:push') {
      const out: ScmEvent[] = [];
      for (const ch of Array.isArray(asObj(p.push).changes) ? asObj(p.push).changes : []) {
        const n = asObj(ch.new);
        if (n.type !== 'branch') continue;
        const commits = (Array.isArray(ch.commits) ? ch.commits : []).map((c: any) => ({
          hash: c.hash, message: c.message, links: c.links,
          author: { name: str(asObj(asObj(c.author).user).display_name), email: str(/<([^>]+)>/.exec(str(asObj(c.author).raw) ?? '')?.[1]) },
        }));
        out.push(...pushEvents(str(n.name), commits, str(asObj(asObj(p.repository).links).html?.href)));
      }
      return out;
    }
    if (event?.startsWith('pullrequest:')) {
      const pr = asObj(p.pullrequest);
      if (pr.id === undefined) return [];
      const head = str(asObj(asObj(pr.source).branch).name);
      return [{
        kind: 'pull_request', ref: String(pr.id), branch: head, title: str(pr.title), url: str(asObj(asObj(pr.links).html).href),
        status: prStatus(str(pr.state), false), author: str(asObj(pr.author).display_name), texts: [str(pr.title) ?? '', head ?? '', str(pr.description) ?? ''],
      }];
    }
    return [];
  } catch {
    return [];
  }
}
