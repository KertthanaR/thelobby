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
  if (b.a === 'blog') {
    const u = (await sql`SELECT name,profile FROM users WHERE name=${str(b.name, 30)}`)[0];
    if (!u) return out({ error: 'No blog with that name.' }, 404);
    const posts = await sql`SELECT * FROM posts WHERE author=${u.name} ORDER BY id DESC LIMIT 50`;
    const friends = (await sql`SELECT whom FROM follows WHERE who=${u.name}`).map(r => r.whom);
    return out({ ...u, me, friends, posts: await withComments(sql, posts) });
  }
  if (!me) return out({ error: 'Please log in first.' }, 401);
  if (b.a === 'feed') return out({ me, posts: await withComments(sql, await sql`SELECT p.* FROM posts p JOIN follows f ON f.whom=p.author WHERE f.who=${me} ORDER BY p.id DESC LIMIT 50`) });
  if (b.a === 'profile') await sql`UPDATE users SET profile=${JSON.stringify(b.profile).slice(0, 5000)}::jsonb WHERE name=${me}`;
  if (b.a === 'post') {
    const m = (Array.isArray(b.media) ? b.media : []).slice(0, 10).map(x => ({ id: str(x.id, 36), video: !!x.video }));
    await sql`INSERT INTO posts(author,section,body,media,video) VALUES(${me},${str(b.section, 30)},${str(b.body, 5000)},${JSON.stringify(m)}::jsonb,${str(b.video, 200)})`;
  }
  if (b.a === 'delete') await sql`DELETE FROM posts WHERE id=${+b.id} AND author=${me}`;
  if (b.a === 'comment' && b.body) await sql`INSERT INTO comments(post,author,body) VALUES(${+b.id},${me},${str(b.body, 500)})`;
  if (b.a === 'follow') await sql`INSERT INTO follows SELECT ${me},name FROM users WHERE name=${str(b.name, 30)} ON CONFLICT DO NOTHING`;
  if (b.a === 'report') await sql`INSERT INTO reports VALUES(${+b.id},${me},${str(b.reason, 40)}) ON CONFLICT DO NOTHING`;
  return out({ ok: true });
};
async function withComments(sql, posts) {
  for (const p of posts) p.comments = await sql`SELECT author,body FROM comments WHERE post=${p.id} ORDER BY id`;
  return posts;
}
