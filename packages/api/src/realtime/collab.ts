/**
 * Live co-editing of wiki pages: GET /ws/collab?page=<id> (same authentication as /ws).
 *
 * The shared document is a Yjs document (the visual editor's ProseMirror tree). The page itself stays Markdown and is
 * only written through the REST API, so versions, notifications and the 409 answer work as before; the document is a
 * shared draft, kept in page_collab_states. Every draft has an id ("epoch", chosen by whoever created it from the page
 * text); a save made from the draft names it, any other write of the page makes the draft obsolete ("reset").
 *
 * Only people who may edit the page are connected. That is checked at the upgrade, again before their changes are
 * accepted (at most PERM_TTL_MS old), at once when restrictions / lock / archive / place of pages change, and by a
 * periodic sweep (session ended, project role or group changed).
 *
 * Client -> server: {t:'seed', state, version} {t:'update', update} {t:'awareness', update} {t:'discard'} {t:'ping'}
 * Server -> client: {t:'init', state, epoch, version, title, body} {t:'state', state, epoch, version} {t:'update'}
 *                   {t:'awareness'} {t:'saved', version, title, by} {t:'reset'} {t:'closed'} {t:'pong'}
 */
import type { ServerWebSocket } from 'bun';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, modifyAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { randomUUID } from 'crypto';
import * as schema from '@veqsio/db';
import { db } from '../db';
import { getSession } from '../auth/session';
import { disabledFeatures } from '../features';
import { isInternalUser } from '../middleware/permissions';
import { loadPage } from '../routes/pages';
import { onPageCollab, type PageWrite } from '../pages/collab-events';
import { RateLimiter, colorForUser, type Bus } from './hub';

export const COLLAB_LIMITS = {
  maxMessageBytes: 3 * 1024 * 1024,
  maxStateBytes: 2 * 1024 * 1024,
  // raised where many people share one login (public demo)
  maxConnectionsPerUser: Number(process.env.REALTIME_MAX_CONNECTIONS_PER_USER) || 10,
  rateMessages: 600,
  rateWindowMs: 10_000,
  /** bytes one user may send (all connections together) within the same window */
  maxBytesPerWindow: 16 * 1024 * 1024,
} as const;

export interface CollabWsData {
  kind: 'collab';
  connId: string;
  userId: number;
  sessionId: string | null;
  pageId: number;
}

interface Conn {
  ws: ServerWebSocket<CollabWsData>;
  data: CollabWsData;
  clientId: number | null;
  checkedAt: number;
  rate: RateLimiter;
  /** messages of one connection are handled one after the other */
  queue: Promise<void>;
  joined: boolean;
}

interface Room {
  pageId: number;
  doc: Y.Doc;
  awareness: Awareness;
  conns: Set<Conn>;
  /** null until a draft exists */
  epoch: string | null;
  baseVersion: number;
  persistTimer: ReturnType<typeof setTimeout> | null;
  dirty: boolean;
  /** upper estimate of the size of the encoded document, measured again only when it passes the limit */
  bytes: number;
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const unb64 = (s: unknown) => (typeof s === 'string' ? new Uint8Array(Buffer.from(s, 'base64')) : null);
const epochOf = (doc: Y.Doc): string | null => {
  const e = doc.getMap('veqsio').get('epoch');
  return typeof e === 'string' && e.length > 7 && e.length < 100 ? e : null;
};
const epochOfState = (state: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, unb64(state)!);
  return epochOf(doc);
};

/** May this user edit this page right now? (feature switch, portal customers, permissions, restrictions, lock, archive) */
export async function collabAccess(userId: number, pageId: number) {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!user || user.active === false) return null;
  if ((await disabledFeatures()).has('pages')) return null;
  if (!(await isInternalUser(user))) return null;
  const page = await loadPage(user, pageId);
  return page && page.canEdit && !page.row.archivedAt ? { user, page } : null;
}

export interface CollabOptions {
  sweepIntervalMs?: number;
  persistDelayMs?: number;
  permTtlMs?: number;
}

export function createCollab(opts: CollabOptions = {}) {
  const persistDelay = opts.persistDelayMs ?? 1000;
  const permTtl = opts.permTtlMs ?? 2000;
  const instanceId = randomUUID();
  const rooms = new Map<number, Room>();
  const loading = new Map<number, Promise<Room>>();
  const conns = new Map<string, Conn>();
  let bus: Bus | undefined;
  const sent = new Map<number, { since: number; bytes: number }>();

  /** false when the change would take the draft over its size limit; it is then not applied. */
  function fits(room: Room, size: number): boolean {
    if (room.bytes + size > COLLAB_LIMITS.maxStateBytes) room.bytes = Y.encodeStateAsUpdate(room.doc).byteLength;
    if (room.bytes + size > COLLAB_LIMITS.maxStateBytes) return false;
    room.bytes += size;
    return true;
  }

  function withinByteBudget(userId: number, size: number): boolean {
    const now = Date.now();
    let e = sent.get(userId);
    if (!e || now - e.since >= COLLAB_LIMITS.rateWindowMs) sent.set(userId, (e = { since: now, bytes: 0 }));
    e.bytes += size;
    return e.bytes <= COLLAB_LIMITS.maxBytesPerWindow;
  }

  const send = (c: Conn, msg: object) => {
    try { c.ws.send(JSON.stringify(msg)); } catch { /* closed */ }
  };
  const broadcast = (room: Room, msg: object, except?: Conn) => {
    for (const c of room.conns) if (c !== except && c.joined) send(c, msg);
  };
  const publish = (msg: object) => {
    try { bus?.publish(JSON.stringify({ i: instanceId, ...msg })); } catch { /* Redis unavailable: this instance only */ }
  };
  const failed = (what: string) => (e: unknown) => console.error(`[collab] ${what} failed:`, (e as Error)?.message);

  const readRow = async (pageId: number) =>
    (await db.select().from(schema.pageCollabStates).where(eq(schema.pageCollabStates.pageId, pageId)).limit(1))[0];
  const deleteRow = (pageId: number) => db.delete(schema.pageCollabStates).where(eq(schema.pageCollabStates.pageId, pageId));

  function newRoom(pageId: number): Room {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    awareness.setLocalState(null);
    return { pageId, doc, awareness, conns: new Set(), epoch: null, baseVersion: 0, persistTimer: null, dirty: false, bytes: 0 };
  }

  async function getRoom(pageId: number): Promise<Room> {
    const have = rooms.get(pageId);
    if (have) return have;
    let p = loading.get(pageId);
    if (!p) {
      p = (async () => {
        const room = newRoom(pageId);
        const row = await readRow(pageId);
        if (row) {
          Y.applyUpdate(room.doc, unb64(row.state)!);
          room.epoch = epochOf(room.doc);
          room.baseVersion = row.baseVersion;
          room.bytes = unb64(row.state)!.byteLength;
        }
        rooms.set(pageId, room);
        publish({ k: 'sync', page: pageId });
        return room;
      })().finally(() => loading.delete(pageId));
      loading.set(pageId, p);
    }
    return p;
  }

  function dropRoom(room: Room) {
    if (room.persistTimer) clearTimeout(room.persistTimer);
    room.persistTimer = null;
    if (rooms.get(room.pageId) === room) rooms.delete(room.pageId);
    room.awareness.destroy();
    room.doc.destroy();
  }

  /** The draft no longer belongs to the page: everyone keeps their own copy and leaves. */
  function resetRoom(room: Room, by: string | null) {
    for (const c of [...room.conns]) {
      send(c, { t: 'reset', by });
      c.joined = false;
      room.conns.delete(c);
      c.ws.close(1000, 'reset');
    }
    dropRoom(room);
  }

  async function persist(room: Room) {
    if (room.persistTimer) clearTimeout(room.persistTimer);
    room.persistTimer = null;
    if (!room.dirty || !room.epoch) return;
    room.dirty = false;
    const mine = Y.encodeStateAsUpdate(room.doc);
    if (mine.byteLength > COLLAB_LIMITS.maxStateBytes) return;
    await db.transaction(async (tx) => {
      const [row] = await tx.select().from(schema.pageCollabStates).where(eq(schema.pageCollabStates.pageId, room.pageId)).for('update');
      // removed or replaced meanwhile: never bring an obsolete draft back
      if (!row || epochOfState(row.state) !== room.epoch) return;
      await tx.update(schema.pageCollabStates)
        .set({ state: b64(Y.mergeUpdates([unb64(row.state)!, mine])), baseVersion: Math.max(row.baseVersion, room.baseVersion), updatedAt: new Date() })
        .where(eq(schema.pageCollabStates.pageId, room.pageId));
    });
  }

  const schedulePersist = (room: Room) => {
    room.dirty = true;
    room.persistTimer ??= setTimeout(() => void persist(room).catch(failed('persist')), persistDelay);
  };

  function cut(c: Conn, reason: 'forbidden' | 'session') {
    send(c, { t: 'closed', reason });
    leave(c);
    c.ws.close(1008, reason);
  }

  async function allowed(c: Conn, maxAgeMs: number): Promise<boolean> {
    if (!conns.has(c.data.connId)) return false;
    if (maxAgeMs > 0 && Date.now() - c.checkedAt < maxAgeMs) return true;
    if (c.data.sessionId && !(await getSession(c.data.sessionId))) { cut(c, 'session'); return false; }
    if (!(await collabAccess(c.data.userId, c.data.pageId))) { cut(c, 'forbidden'); return false; }
    c.checkedAt = Date.now();
    return true;
  }

  async function join(c: Conn) {
    const access = await collabAccess(c.data.userId, c.data.pageId);
    if (!access) return cut(c, 'forbidden');
    let room = await getRoom(c.data.pageId);
    const version = access.page.row.version;
    if (room.epoch && room.baseVersion !== version) {
      // another instance may have recorded the save already
      const row = await readRow(room.pageId);
      if (row && row.baseVersion === version && epochOfState(row.state) === room.epoch) room.baseVersion = version;
      else {
        await deleteRow(room.pageId);
        resetRoom(room, null);
        room = await getRoom(c.data.pageId);
      }
    }
    if (!conns.has(c.data.connId)) { if (!room.conns.size) dropRoom(room); return; }
    room.conns.add(c);
    c.joined = true;
    c.checkedAt = Date.now();
    send(c, {
      t: 'init',
      state: room.epoch ? b64(Y.encodeStateAsUpdate(room.doc)) : null,
      epoch: room.epoch,
      version,
      title: access.page.row.title,
      body: access.page.row.body,
    });
    const present = [...room.awareness.getStates().keys()];
    if (present.length) send(c, { t: 'awareness', update: b64(encodeAwarenessUpdate(room.awareness, present)) });
  }

  function leave(c: Conn) {
    conns.delete(c.data.connId);
    const room = rooms.get(c.data.pageId);
    if (!room || !room.conns.delete(c)) return;
    c.joined = false;
    if (c.clientId !== null && room.awareness.getStates().has(c.clientId)) {
      removeAwarenessStates(room.awareness, [c.clientId], 'leave');
      const update = b64(encodeAwarenessUpdate(room.awareness, [c.clientId]));
      broadcast(room, { t: 'awareness', update });
      publish({ k: 'a', page: room.pageId, update });
    }
    if (!room.conns.size) {
      void persist(room).catch(failed('persist')).finally(() => { if (!room.conns.size && rooms.get(room.pageId) === room) dropRoom(room); });
    }
  }

  async function seed(c: Conn, room: Room, msg: any) {
    if (!room.epoch) {
      const update = unb64(msg.state);
      if (!update || update.byteLength > COLLAB_LIMITS.maxStateBytes) return c.ws.close(1009, 'too big');
      const first = new Y.Doc();
      try { Y.applyUpdate(first, update); } catch { return c.ws.close(1003, 'bad draft'); }
      if (!epochOf(first)) return c.ws.close(1003, 'bad draft');
      const access = await collabAccess(c.data.userId, c.data.pageId);
      if (!access) return cut(c, 'forbidden');
      // the page was saved after this client read it: it has to start from the new text
      if (msg.version !== access.page.row.version) return send(c, { t: 'reset', by: null });
      await db.insert(schema.pageCollabStates).values({ pageId: room.pageId, state: b64(update), baseVersion: access.page.row.version }).onConflictDoNothing();
      // whoever was first wins, on this instance or another
      const row = await readRow(room.pageId);
      if (!row || rooms.get(room.pageId) !== room) return;
      if (room.epoch) return send(c, { t: 'state', state: b64(Y.encodeStateAsUpdate(room.doc)), epoch: room.epoch, version: room.baseVersion });
      Y.applyUpdate(room.doc, unb64(row.state)!);
      room.epoch = epochOf(room.doc);
      room.baseVersion = row.baseVersion;
      room.bytes = unb64(row.state)!.byteLength;
      broadcast(room, { t: 'state', state: b64(Y.encodeStateAsUpdate(room.doc)), epoch: room.epoch, version: room.baseVersion });
      return;
    }
    send(c, { t: 'state', state: b64(Y.encodeStateAsUpdate(room.doc)), epoch: room.epoch, version: room.baseVersion });
  }

  async function handle(c: Conn, msg: any) {
    const room = rooms.get(c.data.pageId);
    if (!room || !c.joined) return;
    switch (msg.t) {
      case 'ping': return send(c, { t: 'pong' });
      case 'seed':
        if (await allowed(c, 0)) await seed(c, room, msg);
        return;
      case 'update': {
        const update = unb64(msg.update);
        if (!update || !room.epoch || !(await allowed(c, permTtl)) || rooms.get(room.pageId) !== room) return;
        if (!fits(room, update.byteLength)) return c.ws.close(1009, 'too big');
        try { Y.applyUpdate(room.doc, update); } catch { return c.ws.close(1003, 'bad update'); }
        broadcast(room, { t: 'update', update: msg.update }, c);
        publish({ k: 'u', page: room.pageId, epoch: room.epoch, update: msg.update });
        schedulePersist(room);
        return;
      }
      case 'awareness': {
        const raw = unb64(msg.update);
        if (!raw || raw.byteLength > 16_384 || !(await allowed(c, permTtl)) || rooms.get(room.pageId) !== room) return;
        // a connection speaks for one cursor, under its own name only
        const probe = new Awareness(new Y.Doc());
        probe.setLocalState(null);
        let ids: number[];
        try {
          applyAwarenessUpdate(probe, raw, 'probe');
          ids = [...probe.meta.keys()].filter((id) => id !== probe.clientID);
        } catch { return; } finally { probe.destroy(); }
        const id = ids[0];
        if (ids.length !== 1 || id === undefined || (c.clientId !== null && c.clientId !== id)) return;
        if ([...room.conns].some((o) => o !== c && o.clientId === id)) return;
        const [u] = await db.select({ name: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, c.data.userId)).limit(1);
        const clean = modifyAwarenessUpdate(raw, (s: any) => (s === null ? null : { ...s, user: { id: c.data.userId, name: u?.name ?? '', color: colorForUser(c.data.userId) } }));
        c.clientId = id;
        applyAwarenessUpdate(room.awareness, clean, c.data.connId);
        const update = b64(clean);
        broadcast(room, { t: 'awareness', update }, c);
        publish({ k: 'a', page: room.pageId, update });
        return;
      }
      case 'discard':
        // only the last editor can throw the shared draft away
        if (room.conns.size === 1 && (await allowed(c, 0))) {
          await deleteRow(room.pageId);
          room.dirty = false;
          room.epoch = null;
          send(c, { t: 'closed', reason: 'discarded' });
          leave(c);
          c.ws.close(1000, 'discarded');
        }
        return;
    }
  }

  async function written(w: PageWrite) {
    const room = rooms.get(w.pageId);
    const row = await readRow(w.pageId);
    if (!room && !row) return;
    const by = (await db.select({ n: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, w.userId)).limit(1))[0]?.n ?? null;
    const current = room?.epoch ?? (row ? epochOfState(row.state) : null);
    if (w.epoch && current === w.epoch) {
      if (row) await db.update(schema.pageCollabStates).set({ baseVersion: w.version, updatedAt: new Date() }).where(eq(schema.pageCollabStates.pageId, w.pageId));
      if (room) {
        room.baseVersion = w.version;
        broadcast(room, { t: 'saved', version: w.version, title: w.title, by });
      }
    } else if (current) {
      if (row) await deleteRow(w.pageId);
      if (room) resetRoom(room, by);
    }
  }

  /** Cut off whoever may not edit any more; reset drafts of pages that were written without us noticing. */
  async function recheck() {
    for (const c of [...conns.values()]) {
      if (!c.joined) continue;
      try { await allowed(c, 0); } catch (e) { failed('check')(e); }
    }
    for (const room of [...rooms.values()]) {
      if (!room.epoch) continue;
      const [page] = await db.select({ version: schema.pages.version, at: schema.pages.updatedAt }).from(schema.pages).where(eq(schema.pages.id, room.pageId)).limit(1);
      // the grace period leaves a save that has just been committed time to report itself
      if (!page || (page.version > room.baseVersion && Date.now() - page.at.getTime() > 5000)) {
        const row = await readRow(room.pageId);
        if (page && row && row.baseVersion === page.version) { room.baseVersion = page.version; continue; }
        await deleteRow(room.pageId);
        resetRoom(room, null);
      }
    }
  }

  function onBus(raw: string) {
    let m: any;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || m.i === instanceId) return;
    if (m.k === 'recheck') return void recheck().catch(failed('check'));
    if (m.k === 'written') return void written(m.write).catch(failed('save notice'));
    const room = rooms.get(m.page);
    if (!room) return;
    const update = unb64(m.update);
    if (m.k === 'u' && m.epoch === room.epoch && update && fits(room, update.byteLength)) {
      Y.applyUpdate(room.doc, update);
      broadcast(room, { t: 'update', update: m.update });
    } else if (m.k === 'a' && update) {
      applyAwarenessUpdate(room.awareness, update, 'bus');
      broadcast(room, { t: 'awareness', update: m.update });
    } else if (m.k === 'sync' && room.epoch) {
      publish({ k: 'u', page: room.pageId, epoch: room.epoch, update: b64(Y.encodeStateAsUpdate(room.doc)) });
    }
  }

  const off = onPageCollab({
    async written(write) { publish({ k: 'written', write }); await written(write); },
    async accessChanged() { publish({ k: 'recheck' }); await recheck(); },
  });
  let timer: ReturnType<typeof setInterval> | null = setInterval(() => void recheck().catch(failed('check')), opts.sweepIntervalMs ?? 5000);
  (timer as any).unref?.();

  return {
    connectionsForUser: (userId: number) => [...conns.values()].filter((c) => c.data.userId === userId).length,
    setBus(next: Bus | undefined) { bus = next; next?.onMessage(onBus); },
    recheck,
    open(ws: ServerWebSocket<CollabWsData>) {
      const c: Conn = { ws, data: ws.data, clientId: null, checkedAt: 0, rate: new RateLimiter(COLLAB_LIMITS.rateMessages, COLLAB_LIMITS.rateWindowMs), queue: Promise.resolve(), joined: false };
      conns.set(ws.data.connId, c);
      c.queue = join(c).catch((e) => { failed('join')(e); ws.close(1011, 'error'); });
    },
    message(ws: ServerWebSocket<CollabWsData>, raw: string | Buffer) {
      const c = conns.get(ws.data.connId);
      if (!c) return;
      if (typeof raw !== 'string') return ws.close(1003, 'text only');
      if (!c.rate.allow() || !withinByteBudget(c.data.userId, raw.length)) return ws.close(1008, 'rate limit exceeded');
      let msg: any;
      try { msg = JSON.parse(raw); } catch { return ws.close(1003, 'bad message'); }
      if (!msg || typeof msg !== 'object') return;
      c.queue = c.queue.then(() => handle(c, msg)).catch(failed('message'));
    },
    close(ws: ServerWebSocket<CollabWsData>) {
      const c = conns.get(ws.data.connId);
      // after the messages that are still being handled (the last change, "discard")
      if (c) c.queue = c.queue.then(() => leave(c)).catch(failed('leave'));
    },
    stop() {
      off();
      if (timer) clearInterval(timer);
      timer = null;
      for (const room of rooms.values()) void persist(room).catch(() => {});
    },
  };
}

export type Collab = ReturnType<typeof createCollab>;

const CHANNEL = 'veqsio:collab';

/** Several API instances: relay edits and cursors of a page through Redis. */
export async function startCollabFanout(collab: Collab, url = process.env.REDIS_URL): Promise<(() => void) | null> {
  if (!url || url === 'memory:') return null;
  const { default: Redis } = await import('ioredis');
  const pub = new Redis(url, { maxRetriesPerRequest: 1 });
  const sub = new Redis(url);
  pub.on('error', () => {});
  sub.on('error', () => {});
  let handler: ((m: string) => void) | null = null;
  collab.setBus({ publish: (m) => void pub.publish(CHANNEL, m).catch(() => {}), onMessage: (cb) => { handler = cb; } });
  await sub.subscribe(CHANNEL);
  sub.on('message', (_c: string, m: string) => handler?.(m));
  return () => { collab.setBus(undefined); pub.disconnect(); sub.disconnect(); };
}
