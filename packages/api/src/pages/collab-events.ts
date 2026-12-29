/**
 * What the REST routes of pages tell the live editing channel (realtime/collab.ts). Kept separate so that the routes do
 * not import the WebSocket code; without a running live server the calls do nothing.
 */
export interface PageWrite {
  pageId: number;
  version: number;
  title: string;
  userId: number;
  /** session id of the live document the writer saved from (X-Collab-Epoch); null for every other write */
  epoch: string | null;
}

export interface PageCollabListener {
  written(write: PageWrite): Promise<void>;
  /** restrictions, lock, archive or place of a page changed: check again who may stay connected */
  accessChanged(): Promise<void>;
}

const listeners = new Set<PageCollabListener>();

export function onPageCollab(listener: PageCollabListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function each(fn: (l: PageCollabListener) => Promise<void>) {
  for (const l of listeners) {
    // the REST request has already succeeded: the live channel must not turn it into an error
    try { await fn(l); } catch (e) { console.error('[pages] live channel:', (e as Error)?.message); }
  }
}

export const pageWritten = (write: PageWrite) => each((l) => l.written(write));
export const pageAccessChanged = () => each((l) => l.accessChanged());
