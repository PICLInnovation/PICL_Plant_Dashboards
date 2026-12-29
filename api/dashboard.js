/* Sends the Production dashboard with only the departments this user may see. */
import { gzipSync } from 'node:zlib';
import { filterDashboard } from '../lib/filter.js';
import { session, allowedUnits, PRODUCTION } from './portal.js';

const page = (msg, status) => new Response(`<!doctype html><meta charset="utf-8"><body style="font:15px system-ui;padding:40px">${msg}`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });

export async function GET(req) {
  try {
    const me = await session(req);
    if (!me) return page('Please sign in to the portal again.', 401);
    const units = allowedUnits(me);
    if (!units.length) return page('You do not have access to this dashboard. Ask your admin.', 403);
    const src = await fetch(PRODUCTION.url, { cache: 'no-store' });
    if (!src.ok) throw new Error('Source returned ' + src.status);
    const html = filterDashboard(await src.text(), units, me.id);
    return new Response(gzipSync(html), { headers: {
      'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'private, no-store' } });
  } catch (e) {
    console.error(e);
    return page('The dashboard could not be loaded. Please try again.', 502);
  }
}
