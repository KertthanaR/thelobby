import { getDatabase } from '@netlify/database';
import { getStore } from '@netlify/blobs';
import { scryptSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
export const config = { path: '/api' };
const TYPES = ['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/webm'];
const out = (d, status = 200) => Response.json(d, { status });
const hash = (p, salt) => scryptSync(p, salt, 32).toString('hex');
const str = (v, n) => String(v ?? '').slice(0, n);
export default async req => {
  const url = new URL(req.url), media = () => getStore('media');
  const key = url.searchParams.get('m');
  if (key) {
    const f = await media().getWithMetadata(key, { type: 'arrayBuffer' });
    return f ? new Response(f.data, { headers: { 'content-type': f.metadata.type, 'x-content-type-options': 'nosniff', 'cache-control': 'public,max-age=31536000' } }) : out({}, 404);
  }
  const { sql } = getDatabase();
  const token = req.headers.get('x-token');
  const me = token ? (await sql`SELECT name FROM users WHERE token=${token}`)[0]?.name : null;
  if (url.searchParams.has('upload')) {
    const type = req.headers.get('content-type');
    if (!me || !TYPES.includes(type)) return out({ error: 'Log in and choose a photo or an MP4/WebM video.' }, 400);
    const data = await req.arrayBuffer();
    if (data.byteLength > 4e6) return out({ error: 'Files must be under 4 MB.' }, 400);
    const id = randomUUID();
    await media().set(id, data, { metadata: { type } });
    return out({ id });
  }
  const b = req.method === 'POST' ? await req.json() : {};
  if (b.a === 'signup' || b.a === 'login') {
    const name = str(b.name, 30).toLowerCase(), pw = str(b.pass, 100);
    if (!/^\w{3,30}$/.test(name) || pw.length < 8) return out({ error: 'Blog name: 3 to 30 letters, numbers or _. Password: at least 8 characters.' }, 400);
    const t = randomBytes(24).toString('hex');
    if (b.a === 'signup') {
      const salt = randomBytes(16).toString('hex');
      const r = await sql`INSERT INTO users(name,pass,token) VALUES(${name},${salt + ':' + hash(pw, salt)},${t}) ON CONFLICT DO NOTHING RETURNING name`;
      if (!r.length) return out({ error: 'That blog name is taken.' }, 400);
    } else {
      const u = (await sql`SELECT pass FROM users WHERE name=${name}`)[0];
      const [salt, h] = u?.pass.split(':') ?? [];
      if (!u || !timingSafeEqual(Buffer.from(h), Buffer.from(hash(pw, salt)))) return out({ error: 'Wrong name or password.' }, 400);
      await sql`UPDATE users SET token=${t} WHERE name=${name}`;
    }
    return out({ token: t, name });
  }
  const get = async n => (await sql`SELECT name,profile FROM users WHERE name=${str(n, 30)}`)[0];
  const open = async n => { const u = await get(n); return u && { name: u.name, me: u.profile.me, follow: u.profile.follow || [], posts: (u.profile.posts || []).map(p => ({ ...p, by: u.name })) }; };
  const notesFor = async people => { for (const u of people) for (const p of u.posts) { const n = await sql`SELECT author,kind,body FROM notes WHERE post=${u.name + ':' + p.id} ORDER BY id`; p.c = n.filter(x => x.kind === 'c').map(x => x.author + ': ' + x.body); p.tried = n.filter(x => x.kind === 't').length; } };
  if (b.a === 'blog') { const u = await open(b.name); if (!u) return out({ error: 'No blog with that name.' }, 404); await notesFor([u]); return out({ name: u.name, posts: u.posts }); }
  if (!me) return out({ error: 'Please log in again.' }, 401);
  if (b.a === 'search') {
    const q = str(b.q, 30).toLowerCase();
    return out({ names: (await sql`SELECT name FROM users WHERE starts_with(name, ${q}) AND name <> ${me} ORDER BY name LIMIT 100`).map(r => r.name) });
  }
  if (b.a === 'load') {
    const own = (await get(me)).profile, people = [];
    for (const n of new Set([me, ...(own.follow || []), ...(b.also ? [b.also] : [])].slice(0, 100))) { const u = await open(n); if (u) people.push(u); }
    await notesFor(people);
    const msgs = await sql`SELECT sender,recipient,body FROM msgs WHERE sender=${me} OR recipient=${me} ORDER BY id`;
    const profiles = Object.fromEntries(people.map(u => [u.name, { me: u.me, follow: u.follow }]));
    return out({ name: me, state: own, profiles, posts: people.flatMap(u => u.posts), msgs });
  }
  if (b.a === 'save') {
    const d = JSON.stringify(b.state);
    if (d.length > 1e6) return out({ error: 'Your blog is too large to save.' }, 400);
    await sql`UPDATE users SET profile=${d}::jsonb WHERE name=${me}`;
  }
  if (b.a === 'note' && ['c', 't', 'r'].includes(b.kind)) await sql`INSERT INTO notes(post,author,kind,body) VALUES(${str(b.post, 80)},${me},${b.kind},${str(b.body, 500)})`;
  if (b.a === 'msg') {
    const u = await get(b.to);
    if (!u) return out({ error: 'No blog with that name.' }, 404);
    if (u.profile.priv?.blocked?.includes(me)) return out({ error: 'You can’t message this blogger.' }, 403);
    await sql`INSERT INTO msgs(sender,recipient,body) VALUES(${me},${u.name},${str(b.body, 1000)})`;
  }
  return out({ ok: true });
};
