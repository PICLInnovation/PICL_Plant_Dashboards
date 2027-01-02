/* Login, access control and user management. Users are kept in a PRIVATE Vercel Blob store.
   The owner admin comes from the ADMIN_EMAIL / ADMIN_PASSWORD environment variables. */
import { get, put } from '@vercel/blob';
import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import config from '../lib/dashboards.json' with { type: 'json' };

const USERS = 'portal/users.json', SECRET = 'portal/secret.json', FAILS = 'portal/fails.json';
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');
const DASH = config.dashboards;
export const PRODUCTION = DASH.find((d) => d.units);
/* departments of the Production dashboard this user may see; users saved before this option keep both */
export function allowedUnits(u) {
  if (u.role === 'admin') return PRODUCTION.units;
  return u.dashboards.includes(PRODUCTION.id) ? PRODUCTION.units.filter((x) => (u.units || PRODUCTION.units).includes(x)) : [];
}

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const reply = (data, status = 200, cookie) => Response.json(data, {
  status, headers: { 'cache-control': 'no-store', ...(cookie ? { 'set-cookie': cookie } : {}) } });

/* ---- storage ---- */
async function read(path, fallback) {
  let f;
  try { f = await get(path, { access: 'private', useCache: false }); }
  catch (e) { if (e?.constructor?.name !== 'BlobNotFoundError') throw e; }
  if (!f) return { data: fallback, etag: null };
  return { data: JSON.parse(await new Response(f.stream).text()), etag: f.blob.etag };
}
/* Memory cache, so routine session checks do not read Blob. Vercel Hobby has a monthly cap on Blob
   operations, and every open app checks its session, so reads must be rare:
   - the user list is re-read at most every 30 minutes per server instance (one read serves ALL users);
   - a forced re-read (new user, changed password) is allowed at most every 15 seconds per instance.
   A blocked user or changed access therefore takes up to 30 minutes to reach every instance. */
const TTL = 30 * 60 * 1000, FORCE_GAP = 15 * 1000, cache = new Map();
async function cached(path, fallback, fresh) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < (fresh ? FORCE_GAP : TTL)) return hit.data;
  const { data } = await read(path, fallback);
  cache.set(path, { data, at: Date.now() });
  return data;
}
/* read, change, write; retried if someone else wrote in between */
async function change(path, fallback, fn) {
  for (let i = 0; ; i++) {
    const { data, etag } = await read(path, fallback);
    const next = fn(structuredClone(data));
    try {
      await put(path, JSON.stringify(next), { access: 'private', addRandomSuffix: false, contentType: 'application/json',
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }) });
      cache.delete(path);
      return next;
    } catch (e) { if (i >= 4) throw e; }
  }
}

/* ---- passwords and sessions ---- */
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const hashPw = (pw, salt = randomBytes(16).toString('hex')) => salt + ':' + scryptSync(pw, salt, 64).toString('hex');
const okPw = (pw, stored) => same(hashPw(pw, stored.split(':')[0]), stored);
let key;
async function secret() {
  if (key) return key;
  let { data } = await read(SECRET, null);
  if (!data) {
    try { await change(SECRET, null, (cur) => cur || { key: randomBytes(32).toString('hex') }); } catch {}
    ({ data } = await read(SECRET, null));
  }
  return (key = data.key);
}
const sign = (text, key) => createHmac('sha256', key).update(text).digest('base64url');
const ownerV = (key) => sign('owner:' + ADMIN_PASSWORD, key).slice(0, 16);
const cookie = (value, maxAge) => `picl_s=${value}; Path=/; HttpOnly; Secure; SameSite=Strict` + (maxAge === undefined ? '' : `; Max-Age=${maxAge}`);

const owner = () => ({ id: 'owner', name: process.env.ADMIN_NAME || 'Admin', email: ADMIN_EMAIL, department: 'Administration',
  role: 'admin', status: 'active', dashboards: [], owner: true });
const clean = ({ hash, v, ...u }) => u;

export async function session(req) {
  const raw = /(?:^|;\s*)picl_s=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1];
  if (!raw) return null;
  const [body, mac] = raw.split('.'), key = await secret();
  if (!mac || !same(mac, sign(body, key))) return null;
  const s = JSON.parse(Buffer.from(body, 'base64url').toString());
  if (s.exp < Date.now()) return null;
  if (s.id === 'owner') return s.v === ownerV(key) ? owner() : null;
  let u = (await cached(USERS, [])).find((x) => x.id === s.id);
  /* a new user or a changed password may not be in the cache yet */
  if (!u || u.v !== s.v) u = (await cached(USERS, [], true)).find((x) => x.id === s.id);
  return u && u.status === 'active' && u.v === s.v ? u : null;
}
async function newCookie(id, v, remember) {
  const body = Buffer.from(JSON.stringify({ id, v, exp: Date.now() + (remember ? 30 * 864e5 : 12 * 36e5) })).toString('base64url');
  return cookie(body + '.' + sign(body, await secret()), remember ? 30 * 86400 : undefined);
}

/* ---- input checks ---- */
const text = (s, n = 100) => String(s ?? '').trim().slice(0, n);
const password = (s) => { const p = String(s ?? ''); if (p.length < 8 || p.length > 200) throw new Fail(400, 'Password needs 8 to 200 characters.'); return p; };
const role = (r) => (r === 'admin' ? 'admin' : 'user');
const picks = (l) => (Array.isArray(l) ? DASH.map((d) => d.id).filter((id) => l.includes(id)) : []);

const unitPicks = (l) => (Array.isArray(l) ? PRODUCTION.units.filter((x) => l.includes(x)) : PRODUCTION.units);
function needUnit(u) {
  if (u.role === 'user' && u.dashboards.includes(PRODUCTION.id) && u.units && !u.units.length)
    throw new Fail(400, `Choose PSC or BLDC for ${PRODUCTION.title}.`);
}
/* a user limited to one department gets the filtered page, and not the address of the full one */
function visible(me) {
  if (me.role === 'admin') return DASH;
  const limited = allowedUnits(me).length < PRODUCTION.units.length;
  return DASH.filter((d) => me.dashboards.includes(d.id))
    .map((d) => (limited && d.id === PRODUCTION.id ? { ...d, url: '/api/dashboard', repo: undefined } : d));
}

const actions = {
  async login(b, req) {
    const email = text(b.email, 200).toLowerCase(), pw = String(b.password ?? '').slice(0, 200);
    const who = createHash('sha256').update(email + '|' + (req.headers.get('x-real-ip') || '')).digest('hex').slice(0, 24);
    const f = (await read(FAILS, {})).data[who];
    if (f && f.n >= 8 && f.until > Date.now()) throw new Fail(429, 'Too many tries. Wait 15 minutes.');
    let id = null, v = null;
    if (email === ADMIN_EMAIL) { if (same(pw, ADMIN_PASSWORD)) { id = 'owner'; v = ownerV(await secret()); } }
    else {
      const u = (await read(USERS, [])).data.find((x) => x.email === email);
      if (u && okPw(pw, u.hash)) {
        if (u.status !== 'active') throw new Fail(403, 'Access blocked. Contact your administrator.');
        ({ id, v } = u);
      }
    }
    if (!id) {
      await change(FAILS, {}, (all) => {
        for (const k in all) if (all[k].until < Date.now()) delete all[k];
        all[who] = { n: (all[who]?.n || 0) + 1, until: Date.now() + 9e5 }; return all;
      });
      throw new Fail(401, 'Wrong email or password.');
    }
    return reply({ ok: true }, 200, await newCookie(id, v, !!b.remember));
  },
  async logout() { return reply({ ok: true }, 200, cookie('', 0)); },
  async me(b, req, me) {
    return reply({ user: clean(me), dashboards: visible(me), total: DASH.length });
  },
  async password(b, req, me) {
    if (me.owner) throw new Fail(400, 'This password is changed in Vercel: Settings > Environment Variables > ADMIN_PASSWORD.');
    const next = password(b.next);
    if (!okPw(String(b.old ?? ''), me.hash)) throw new Fail(400, 'Current password is wrong.');
    const v = randomUUID();
    await change(USERS, [], (l) => { const u = l.find((x) => x.id === me.id); u.hash = hashPw(next); u.v = v; return l; });
    return reply({ ok: true }, 200, await newCookie(me.id, v, false));
  },
  async list() { return reply({ users: [owner(), ...(await read(USERS, [])).data].map(clean) }); },
  async create(b) {
    const user = { id: randomUUID(), v: randomUUID(), name: text(b.name), email: text(b.email, 200).toLowerCase(),
      department: text(b.department), role: role(b.role), status: 'active', dashboards: picks(b.dashboards), units: unitPicks(b.units), hash: hashPw(password(b.password)) };
    if (!user.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user.email)) throw new Fail(400, 'Enter a name and a valid email.');
    needUnit(user);
    await change(USERS, [], (l) => {
      if (user.email === ADMIN_EMAIL || l.some((x) => x.email === user.email)) throw new Fail(409, 'This email already has an account.');
      return [...l, user];
    });
    return reply({ ok: true });
  },
  async update(b, req, me) {
    if (b.id === me.id || b.id === 'owner') throw new Fail(400, 'This account cannot be changed here.');
    const newHash = b.password ? hashPw(password(b.password)) : null;
    await change(USERS, [], (l) => {
      const u = l.find((x) => x.id === b.id);
      if (!u) throw new Fail(404, 'User not found.');
      u.role = role(b.role); u.status = b.status === 'blocked' ? 'blocked' : 'active';
      if (b.dashboards) u.dashboards = picks(b.dashboards);
      if (b.units) u.units = unitPicks(b.units);
      needUnit(u);
      if (newHash) { u.hash = newHash; u.v = randomUUID(); }
      return l;
    });
    return reply({ ok: true });
  },
};
const ADMIN_ONLY = ['list', 'create', 'update'];

export async function POST(req) {
  try {
    if (!ADMIN_EMAIL || ADMIN_PASSWORD.length < 8) throw new Fail(503, 'Setup is not finished: ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) are not set in Vercel.');
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new Fail(415, 'Bad request.');
    const b = (await req.json().catch(() => null)) || {};
    if (!Object.hasOwn(actions, b.action)) throw new Fail(400, 'Bad request.');
    let me = null;
    if (b.action !== 'login' && b.action !== 'logout') {
      me = await session(req);
      if (!me) throw new Fail(401, 'Please sign in.');
      if (ADMIN_ONLY.includes(b.action) && me.role !== 'admin') throw new Fail(403, 'Not allowed.');
    }
    return await actions[b.action](b, req, me);
  } catch (e) {
    if (e instanceof Fail) return reply({ error: e.message }, e.status);
    console.error(e);
    return reply({ error: 'Server error. Please try again.' }, 500);
  }
}
