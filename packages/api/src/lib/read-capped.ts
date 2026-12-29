/**
 * The text of a request body, or null when it is larger than `max` bytes. For public endpoints: reading stops at the
 * limit instead of buffering whatever an anonymous caller sends.
 */
export async function readCapped(c: any, max: number): Promise<string | null> {
  if (Number(c.req.header('content-length') ?? 0) > max) return null;
  const req: Request = c.req.raw;
  // already read by an earlier guard (which has its own limit)
  if (req.bodyUsed || !req.body) {
    const text: string = await c.req.text();
    return Buffer.byteLength(text) > max ? null : text;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body as any as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
