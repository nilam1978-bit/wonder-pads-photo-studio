// Private, read-only access to the published Design Studio fabrics.
export const FABRIC_LIBRARY_PATH = '/api/fabric-library';
const COOKIE = '__Secure-wp-fabric';
const SESSION_AGE = 12 * 60 * 60;
const encoder = new TextEncoder();
const imageTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', avif: 'image/avif', gif: 'image/gif' };

function responseOptions(status = 200, extra = {}) {
  return { status, headers: {
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, noimageindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  } };
}

const json = (value, status, headers) => Response.json(value, responseOptions(status, headers));

function sessionCookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=${FABRIC_LIBRARY_PATH}; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
}

async function signature(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signed = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
  return Array.from(signed, byte => byte.toString(16).padStart(2, '0')).join('');
}

function safeEqual(expected, supplied) {
  if (expected.length !== supplied.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
}

async function authorized(request, secret, now) {
  const cookie = request.headers.get('Cookie')?.split(/;\s*/).find(item => item.startsWith(COOKIE + '='));
  const [expires, signed] = (cookie?.slice(COOKIE.length + 1) || '').split('.');
  return /^\d{10}$/.test(expires) && Number(expires) > now &&
    /^[a-f0-9]{64}$/.test(signed || '') && safeEqual(await signature(secret, 'fabric-session:' + expires), signed);
}

function r2Image(row) {
  if (typeof row?.image_url !== 'string') return null;
  try {
    const url = new URL(row.image_url, 'https://wonder-pads.com');
    const extension = /\.(jpg|jpeg|png|webp|avif|gif)$/i.exec(url.pathname)?.[1].toLowerCase();
    if (!extension) return null;
    let key;
    if (url.origin === 'https://wonder-pads.com' && url.pathname.startsWith('/images/')) {
      key = decodeURIComponent(url.pathname.slice('/images/'.length));
    } else if (url.origin === 'https://res.cloudinary.com') {
      // Matches the storefront's migrated R2 naming convention.
      key = `fabrics-top/${row.id}.${extension}`;
    }
    if (!key || key.split('/').some(part => !part || part.startsWith('.') || part.startsWith('_') || part.includes('\\'))) return null;
    return { key, type: imageTypes[extension] };
  } catch {
    return null;
  }
}

export async function handleFabricLibrary(request, env) {
  const url = new URL(request.url);
  if (!['GET', 'POST'].includes(request.method)) {
    return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, POST' });
  }
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return json({ error: 'Open Photo Studio to connect.' }, 403);
  }
  const secret = env.WP_FABRIC_LIBRARY_KEY;
  if (!env.FABRIC_CATALOGUE || !env.FABRIC_IMAGES || !secret) {
    return json({ error: 'The Wonder Pads catalogue is not connected in Cloudflare yet.' }, 503);
  }
  const now = Math.floor(Date.now() / 1000);
  if (request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const key = body?.key;
    if (typeof key !== 'string' || key.length > 512 ||
        !safeEqual(await signature(secret, secret), await signature(secret, key))) {
      return json({ error: 'The catalogue access key is incorrect.' }, 401);
    }
    const expires = now + SESSION_AGE;
    const token = `${expires}.${await signature(secret, 'fabric-session:' + expires)}`;
    return json({}, 200, { 'Set-Cookie': sessionCookie(token, SESSION_AGE) });
  }
  if (!await authorized(request, secret, now)) {
    return json({ error: 'Unlock the Wonder Pads catalogue to continue.' }, 401);
  }
  const published = "hidden = 0 AND stock_status != 'hidden'";
  if (url.searchParams.has('image')) {
    const row = await env.FABRIC_CATALOGUE.prepare(
      `SELECT id, image_url FROM fabrics_top WHERE ${published} AND id = ?`
    ).bind(url.searchParams.get('image')).first();
    const image = r2Image(row);
    const object = image && await env.FABRIC_IMAGES.get(image.key);
    if (!object) return json({ error: 'This fabric photo is unavailable.' }, 404);
    return new Response(object.body, responseOptions(200, { 'Content-Type': image.type }));
  }
  const { results } = await env.FABRIC_CATALOGUE.prepare(
    `SELECT id, name, category, image_url FROM fabrics_top WHERE ${published} ORDER BY category, name`
  ).all();
  return json({ fabrics: results.filter(r2Image).map(({ id, name, category }) => ({ id, name, category })) });
}
