import { describe, expect, test } from 'bun:test'
import { encryptSecret } from '../auth/secrets'
import { formatFrom, isBlockedSmtpHost, senderOfChannel, sendTestMail } from './desk-sender'

const base = { fromAddress: null, fromName: null, smtpHost: null, smtpPort: 587, smtpTls: null, smtpUser: null, smtpPasswordEncrypted: null }

describe('formatFrom', () => {
  test('adds the name in quotes and strips anything that could break the header', () => {
    expect(formatFrom('it@x.io', 'IT Help')).toBe('"IT Help" <it@x.io>')
    expect(formatFrom('it@x.io', 'Evil"\r\nBcc: a@b.c <x>')).toBe('"Evil Bcc: a@b.c x" <it@x.io>')
    expect(formatFrom('it@x.io', '')).toBe('it@x.io')
    expect(formatFrom('it@x.io', null)).toBe('it@x.io')
  })
})

describe('senderOfChannel', () => {
  test('no own sender: null, so the instance SMTP and From apply (the default)', () => {
    expect(senderOfChannel(undefined)).toBeNull()
    expect(senderOfChannel(base)).toBeNull()
  })
  test('only a From address: the instance SMTP is used with that From', () => {
    expect(senderOfChannel({ ...base, fromAddress: 'hr@x.io', fromName: 'HR' })).toEqual({ from: '"HR" <hr@x.io>', address: 'hr@x.io', smtp: null })
  })
  test('own SMTP server with a decrypted password', () => {
    const s = senderOfChannel({ ...base, fromAddress: 'it@x.io', smtpHost: 'smtp.x.io', smtpPort: 465, smtpUser: 'it@x.io', smtpPasswordEncrypted: encryptSecret('pw') })
    expect(s?.smtp).toEqual({ host: 'smtp.x.io', port: 465, tls: true, user: 'it@x.io', pass: 'pw' })
  })
  test('an own SMTP server without any From address is not usable', () => {
    expect(senderOfChannel({ ...base, smtpHost: 'smtp.x.io', smtpUser: 'login-name' })).toBeNull()
    expect(senderOfChannel({ ...base, smtpHost: 'smtp.x.io', smtpUser: 'it@x.io' })?.address).toBe('it@x.io')
  })
  test('a blocked host or a broken password envelope means no own SMTP', () => {
    expect(senderOfChannel({ ...base, fromAddress: 'it@x.io', smtpHost: '169.254.169.254' })?.smtp).toBeNull()
    expect(senderOfChannel({ ...base, fromAddress: 'it@x.io', smtpHost: 'smtp.x.io', smtpPasswordEncrypted: 'garbage' })).toBeNull()
  })
})

describe('isBlockedSmtpHost', () => {
  test('cloud metadata and link-local addresses are refused', () => {
    expect(isBlockedSmtpHost('169.254.169.254')).toBe(true)
    expect(isBlockedSmtpHost('metadata.google.internal')).toBe(true)
    expect(isBlockedSmtpHost('smtp.example.com')).toBe(false)
  })
})

describe('sendTestMail', () => {
  test('sends through the given transport from the desk address and reports success or the error', async () => {
    const sent: any[] = []
    const ok = await sendTestMail({ from: '"IT" <it@x.io>', address: 'it@x.io', smtp: null }, 'me@x.io', 'IT desk', null, { sendMail: async (o: any) => { sent.push(o); return {} as any } })
    expect(ok).toEqual({ ok: true })
    expect(sent[0].from).toBe('"IT" <it@x.io>')
    expect(sent[0].to).toBe('me@x.io')
    const bad = await sendTestMail({ from: 'it@x.io', address: 'it@x.io', smtp: null }, 'me@x.io', 'IT desk', null, { sendMail: async () => { throw new Error('535 auth failed') } })
    expect(bad).toEqual({ ok: false, error: '535 auth failed' })
    expect((await sendTestMail({ from: 'it@x.io', address: 'it@x.io', smtp: null }, 'me@x.io', 'IT desk', null)).ok).toBe(false)
  })
})
