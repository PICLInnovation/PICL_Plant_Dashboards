/* Sends the Production dashboard with only the departments this user may see.
   Cost control (Vercel Hobby limits data transfer and CPU):
   - the filtered page is kept in memory and only rebuilt when the source page changes;
   - the source is asked "has it changed?" (ETag) instead of downloaded every time;
   - the browser is asked the same, so an unchanged page costs a tiny 304 reply, not the whole page. */
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { filterDashboard } from '../lib/filter.js';
import { session, allowedUnits, PRODUCTION } from './portal.js';

const page = (msg, status) => new Response(`<!doctype html><meta charset="utf-8"><body style="font:15px system-ui;padding:40px">${msg}`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

const memo = new Map(), MAX = 40;            // key: departments + user -> { up, gz, etag }
const SAFE = { 'cache-control': 'private, no-cache', vary: 'Cookie' };

export async function GET(req) {
  try {
    const me = await session(req);
    if (!me) return page('Please sign in to the portal again.', 401);
    const units = allowedUnits(me);
    if (!units.length) return page('You do not have access to this dashboard. Ask your admin.', 403);

    const key = units.join(',') + '|' + me.id, prev = memo.get(key);
    const src = await fetch(PRODUCTION.url, { cache: 'no-store', headers: prev?.up ? { 'if-none-match': prev.up } : {} });
    let entry = prev;
    if (!(src.status === 304 && prev)) {
      if (!src.ok) throw new Error('Source returned ' + src.status);
      const gz = gzipSync(filterDashboard(await src.text(), units, me.id));
      entry = { up: src.headers.get('etag'), gz, etag: '"' + createHash('sha1').update(gz).digest('base64url') + '"' };
      memo.delete(key); memo.set(key, entry);
      if (memo.size > MAX) memo.delete(memo.keys().next().value);
    }
    if (req.headers.get('if-none-match') === entry.etag) return new Response(null, { status: 304, headers: { ...SAFE, etag: entry.etag } });
    return new Response(entry.gz, { headers: { ...SAFE, etag: entry.etag,
      'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' } });
  } catch (e) {
    console.error(e);
    return page('The dashboard could not be loaded. Please try again.', 502);
  }
}
