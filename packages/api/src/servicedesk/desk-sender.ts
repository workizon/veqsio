/**
 * Own sender of a service desk: its From address (and name) and, optionally, its own SMTP server. A desk without any of these
 * sends through the instance SMTP exactly as before (the default), so existing installations behave the same after the upgrade.
 *
 * Three levels, most specific first:
 *   1. the desk has its own SMTP server: mail of that desk goes through it, From is the desk address;
 *   2. the desk has only a From address: the instance SMTP is used with that From (the relay must allow the address);
 *   3. nothing set: the instance SMTP and its From.
 */
import { createTransport, type Transporter } from 'nodemailer'
import { eq } from 'drizzle-orm'
import { db } from '../db'
import * as schema from '@veqsio/db'
import { decryptSecret } from '../auth/secrets'
import { hostBlockedForEgress, hostAllowedForEgress } from '../security/outbound'

type Channel = typeof schema.sdEmailChannels.$inferSelect
export type MailTransport = Pick<Transporter, 'sendMail'>

export interface DeskSender {
  /** Complete From header value, e.g. `"IT Help" <it@example.com>` */
  from: string
  /** Bare address of From, for the Message-ID domain and the loop detector */
  address: string
  /** Own SMTP server of the desk; null = use the instance SMTP */
  smtp: { host: string; port: number; tls: boolean; user?: string; pass?: string } | null
}

const ADDRESS = /^[^@\s<>",;]+@[^@\s<>",;]+$/

/** `"Name" <address>` without anything that could break the header (quotes, line breaks, angle brackets in the name). */
export function formatFrom(address: string, name?: string | null): string {
  const clean = (name ?? '').replace(/[\r\n"<>\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return clean ? `"${clean}" <${address}>` : address
}

/** Hosts that must never be contacted from the server (cloud metadata, link-local). */
export function isBlockedSmtpHost(host: string): boolean {
  const h = host.trim().toLowerCase()
  return /^169\.254\./.test(h) || h === 'metadata.google.internal' || h === 'metadata' || /^fe80:/.test(h) || h === 'fd00:ec2::254' || hostBlockedForEgress(h)
}

/** The own sender of a channel, or null when it has none (instance SMTP and From apply). Never throws: a broken password envelope means "no own SMTP". */
export function senderOfChannel(ch: Pick<Channel, 'fromAddress' | 'fromName' | 'smtpHost' | 'smtpPort' | 'smtpTls' | 'smtpUser' | 'smtpPasswordEncrypted'> | undefined | null): DeskSender | null {
  if (!ch) return null
  const address = ch.fromAddress && ADDRESS.test(ch.fromAddress) ? ch.fromAddress : null
  let smtp: DeskSender['smtp'] = null
  if (ch.smtpHost && !isBlockedSmtpHost(ch.smtpHost)) {
    let pass: string | undefined
    try { pass = ch.smtpPasswordEncrypted ? decryptSecret(ch.smtpPasswordEncrypted) : undefined } catch { return null }
    const port = ch.smtpPort ?? 587
    smtp = { host: ch.smtpHost, port, tls: ch.smtpTls ?? port === 465, user: ch.smtpUser || undefined, pass }
  }
  const from = address ?? (smtp?.user && ADDRESS.test(smtp.user) ? smtp.user : null)
  if (!from) return null // an own SMTP server without any From address cannot be used: the server would not know what to put there
  return { from: formatFrom(from, ch.fromName), address: from, smtp }
}

export async function loadDeskSender(serviceDeskId: number): Promise<DeskSender | null> {
  const [ch] = await db.select().from(schema.sdEmailChannels).where(eq(schema.sdEmailChannels.serviceDeskId, serviceDeskId)).limit(1)
  const sender = senderOfChannel(ch)
  // DNS check at send time: a name that now points inside (Cloud) or at a metadata address falls back to the instance mail server.
  if (sender?.smtp && !(await hostAllowedForEgress(sender.smtp.host))) return { ...sender, smtp: null }
  return sender
}

/** Transport for a desk sender. `fallback` is the instance transport (also the capturing transport of the tests). */
export function transportFor(sender: DeskSender, fallback: MailTransport | null, testOverride: MailTransport | null = null): MailTransport | null {
  if (testOverride) return testOverride
  if (!sender.smtp) return fallback
  const s = sender.smtp
  return createTransport({
    host: s.host, port: s.port, secure: s.tls, auth: s.user && s.pass ? { user: s.user, pass: s.pass } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  })
}

export type SendTestResult = { ok: true } | { ok: false; error: string }

/** Sends a short test mail through the sender and reports the outcome. Never throws. */
export async function sendTestMail(sender: DeskSender, to: string, deskName: string, fallback: MailTransport | null, testOverride: MailTransport | null = null): Promise<SendTestResult> {
  const transport = transportFor(sender, fallback, testOverride)
  if (!transport) return { ok: false, error: 'No SMTP server is configured: set one for this desk or for the whole instance' }
  try {
    await transport.sendMail({
      from: sender.from, to,
      subject: `Test message from the service desk "${deskName}"`.replace(/[\r\n]+/g, ' '),
      text: `This is a test message from the service desk "${deskName}".\n\nIt was sent from ${sender.address}${sender.smtp ? ` through ${sender.smtp.host}` : ' through the instance mail server'}. Customers will see this sender on replies to their requests.`,
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }
  }
}
