/**
 * Client side of a live editing session (see packages/api/src/realtime/collab.ts for the protocol). Owns the shared
 * Yjs document and the cursors; the editor binds to them once `onReady` has been called.
 */
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { prosemirrorJSONToYDoc, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { editorSchema, parseMarkdown, serializeMarkdown } from './markdown'

export const FRAGMENT = 'default'

export interface Peer { clientId: number; id: number; name: string; color: string }

/** 'busy': others are already editing and this editor has unsaved text of its own; 'offline': no live connection. */
export type LiveFailure = 'busy' | 'offline' | 'roundtrip'

export interface LiveEvents {
  onReady(): void
  /** the session could not be joined; nothing was shared */
  onUnavailable(reason: LiveFailure): void
  onPeers(others: Peer[]): void
  onStatus(connected: boolean): void
  /** somebody (possibly this user) saved the shared text */
  onSaved(version: number, title: string | null, by: string | null): void
  /** the page was changed outside this session: keep your text, save it by hand */
  onReset(by: string | null): void
  /** no longer allowed to edit (restriction, lock, archive, permission, sign-out) */
  onForbidden(): void
}

const toB64 = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

/** A shared document holding `body`, or null when the text would not come out of it unchanged. */
export function seedDocument(body: string, epoch: string): Y.Doc | null {
  const parsed = parseMarkdown(body)
  if (!parsed.ok) return null
  const doc = prosemirrorJSONToYDoc(editorSchema(), parsed.doc, FRAGMENT)
  if (documentMarkdown(doc, parsed.eol) !== body) return null
  doc.getMap('veqsio').set('epoch', epoch)
  return doc
}

export function documentMarkdown(doc: Y.Doc, eol: '\n' | '\r\n' = '\n'): string {
  return serializeMarkdown(editorSchema().nodeFromJSON(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(FRAGMENT))), eol)
}

export interface LiveOptions {
  url: string
  /** the text in this editor and the saved text of the page; they differ when there are unsaved local changes */
  localBody: string
  savedBody: string
  events: LiveEvents
  /** single-use authentication ticket for the socket */
  ticket?: () => Promise<string | null>
  WebSocketImpl?: typeof WebSocket
  connectTimeoutMs?: number
}

export class LiveSession {
  readonly doc = new Y.Doc()
  readonly awareness = new Awareness(this.doc)
  epoch: string | null = null
  version = 0
  ready = false
  peers: Peer[] = []
  private ws: WebSocket | null = null
  private closed = false
  private attempts = 0
  private pending: Uint8Array[] = []
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private cursorTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private giveUp: ReturnType<typeof setTimeout> | null = null
  private mySeed: string | null = null

  constructor(private opts: LiveOptions) {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote' || !this.ready) return
      this.pending.push(update)
      this.flushTimer ??= setTimeout(() => this.flush(), 60)
    })
    this.awareness.on('update', (_c: unknown, origin: unknown) => {
      if (origin !== 'remote') this.cursorTimer ??= setTimeout(() => this.sendCursor(), 100)
    })
    this.awareness.on('change', () => {
      this.peers = [...this.awareness.getStates()]
        .filter(([id, s]) => id !== this.doc.clientID && s.user?.id)
        .map(([clientId, s]) => ({ clientId, id: s.user.id, name: s.user.name, color: s.user.color }))
      this.opts.events.onPeers(this.peers)
    })
    this.giveUp = setTimeout(() => { if (!this.ready) this.unavailable('offline') }, opts.connectTimeoutMs ?? 6000)
    void this.connect()
  }

  private send(msg: object) {
    if (this.ws?.readyState === 1) { this.ws.send(JSON.stringify(msg)); return true }
    return false
  }

  /** Sends changes not yet on their way (also called before saving). */
  flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    if (!this.pending.length) return
    const update = Y.mergeUpdates(this.pending)
    // while disconnected they stay in the document and are sent as a whole after the reconnect
    this.send({ t: 'update', update: toB64(update) })
    this.pending = []
  }

  private sendCursor() {
    this.cursorTimer = null
    if (this.ready && this.awareness.getLocalState()) this.send({ t: 'awareness', update: toB64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
  }

  private async connect() {
    let url = this.opts.url
    try {
      const ticket = await this.opts.ticket?.()
      if (ticket) url += `&ticket=${encodeURIComponent(ticket)}`
    } catch { /* the session cookie may still do */ }
    if (this.closed) return
    let ws: WebSocket
    try {
      ws = new (this.opts.WebSocketImpl ?? WebSocket)(url)
    } catch {
      return this.lost()
    }
    this.ws = ws
    ws.onmessage = (e) => {
      if (this.ws !== ws || this.closed) return
      let msg: any
      try { msg = JSON.parse(String(e.data)) } catch { return }
      this.receive(msg)
    }
    ws.onclose = () => { if (this.ws === ws) this.lost() }
    ws.onerror = () => {}
  }

  private lost() {
    this.ws = null
    if (this.pingTimer) clearInterval(this.pingTimer)
    if (this.closed) return
    if (this.ready) this.opts.events.onStatus(false)
    const delay = Math.min(15_000, 500 * 2 ** this.attempts++)
    this.retryTimer = setTimeout(() => void this.connect(), delay)
  }

  private becomeReady() {
    if (this.giveUp) clearTimeout(this.giveUp)
    this.ready = true
    this.opts.events.onReady()
  }

  private unavailable(reason: LiveFailure) {
    if (this.closed) return
    this.destroy()
    this.opts.events.onUnavailable(reason)
  }

  private receive(msg: any) {
    const { events, localBody, savedBody } = this.opts
    switch (msg.t) {
      case 'init': {
        this.attempts = 0
        if (this.pingTimer) clearInterval(this.pingTimer)
        this.pingTimer = setInterval(() => this.send({ t: 'ping' }), 25_000)
        if (this.ready) {
          // back after a lost connection: only the same draft can be merged
          if (msg.epoch !== this.epoch) return this.reset(null)
          Y.applyUpdate(this.doc, fromB64(msg.state), 'remote')
          this.pending = []
          this.send({ t: 'update', update: toB64(Y.encodeStateAsUpdate(this.doc)) })
          this.sendCursor()
          events.onStatus(true)
          return
        }
        const unsaved = localBody !== savedBody
        if (msg.state) {
          // our own seed that we did not hear back about is not somebody else's draft
          if (unsaved && msg.epoch !== this.mySeed) return this.unavailable('busy')
          this.adopt(msg)
          return
        }
        const epoch = randomId()
        const seed = seedDocument(unsaved ? localBody : msg.body, epoch)
        if (!seed) return this.unavailable('roundtrip')
        this.mySeed = epoch
        this.send({ t: 'seed', state: toB64(Y.encodeStateAsUpdate(seed)), version: msg.version })
        seed.destroy()
        return
      }
      case 'state':
        if (this.ready) return
        if (this.opts.localBody !== this.opts.savedBody && msg.epoch !== this.mySeed) return this.unavailable('busy')
        return this.adopt(msg)
      case 'update':
        if (this.ready) Y.applyUpdate(this.doc, fromB64(msg.update), 'remote')
        return
      case 'awareness':
        applyAwarenessUpdate(this.awareness, fromB64(msg.update), 'remote')
        return
      case 'saved':
        this.version = msg.version
        return events.onSaved(msg.version, msg.title ?? null, msg.by ?? null)
      case 'reset':
        if (!this.ready) return this.unavailable('offline')
        return this.reset(msg.by ?? null)
      case 'closed':
        if (msg.reason === 'discarded') return
        this.destroy()
        return events.onForbidden()
    }
  }

  private adopt(msg: { state: string; epoch: string; version: number }) {
    Y.applyUpdate(this.doc, fromB64(msg.state), 'remote')
    this.epoch = msg.epoch
    this.version = msg.version
    this.becomeReady()
    this.sendCursor()
  }

  private reset(by: string | null) {
    this.destroy()
    this.opts.events.onReset(by)
  }

  /** Throw the shared draft away (the server only does it when nobody else is editing). */
  discard() {
    this.pending = []
    this.send({ t: 'discard' })
  }

  destroy() {
    if (this.closed) return
    if (this.ready) this.flush()
    this.closed = true
    for (const t of [this.flushTimer, this.cursorTimer, this.retryTimer, this.giveUp]) if (t) clearTimeout(t)
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.awareness.destroy()
    const ws = this.ws
    this.ws = null
    try { ws?.close(1000) } catch { /* already closed */ }
  }
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
