const ORIGINS = new Set([
  'https://ielts-dictation-lab.glitteringbream2.chatgpt.site',
  'https://wy1594769794-beep.github.io',
]);
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ENTITIES = new Set(['daily_plan', 'attempt', 'mastery', 'personal_word', 'setting']);

function cors(origin) {
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin || '');
  return origin && (ORIGINS.has(origin) || local)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' }
    : {};
}

function reply(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) },
  });
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const text = [...bytes].map(byte => ALPHABET[byte & 31]).join('');
  return `${text.slice(0, 5)}-${text.slice(5)}`;
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function tokenKey(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return `devices/${[...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')}.json`;
}

async function changeKey(groupId, item) {
  // Outbox IDs are deterministic (entity:recordId). Include the payload so a
  // later edit to a personal word or setting is a new change, while retries
  // of the same change remain idempotent.
  const input = `${item.id}:${JSON.stringify(item.payload)}`;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const digest = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `groups/${groupId}/ids/${digest}.json`;
}

async function identity(request, bucket) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) return null;
  const record = await bucket.get(await tokenKey(token));
  return record ? record.json() : null;
}

async function bodyJson(request) {
  const text = await request.text();
  if (text.length > 1_000_000) throw new Error('Request is too large.');
  return JSON.parse(text);
}

async function issueCode(bucket, groupId) {
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    if (await bucket.head(`codes/${code}.json`)) continue;
    await bucket.put(`codes/${code}.json`, JSON.stringify({ groupId, expiresAt }));
    return { code, expiresAt };
  }
  throw new Error('Could not generate a unique code.');
}

async function handle(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
  if (origin && !Object.keys(cors(origin)).length) return reply({ error: 'Origin not allowed.' }, 403, origin);
  if (url.pathname === '/health' && request.method === 'GET') return reply({ status: 'ready' }, 200, origin);
  if (!env.BUCKET) return reply({ error: 'Storage unavailable.' }, 503, origin);
  const bucket = env.BUCKET;

  if (url.pathname === '/pair/start' && request.method === 'POST') {
    const groupId = crypto.randomUUID();
    const token = newToken();
    await bucket.put(await tokenKey(token), JSON.stringify({ groupId, createdAt: new Date().toISOString() }));
    return reply({ groupId, token, ...await issueCode(bucket, groupId) }, 201, origin);
  }
  if (url.pathname === '/pair/join' && request.method === 'POST') {
    const input = await bodyJson(request);
    const code = String(input.code || '').toUpperCase().replace(/[^A-Z2-9]/g, '');
    if (code.length !== 10) return reply({ error: 'Enter the 10-character pairing code.' }, 400, origin);
    const key = `codes/${code.slice(0, 5)}-${code.slice(5)}.json`;
    const object = await bucket.get(key);
    if (!object) return reply({ error: 'Code not found or already used.' }, 404, origin);
    const data = await object.json();
    if (Date.parse(data.expiresAt) < Date.now()) {
      await bucket.delete(key);
      return reply({ error: 'Code expired. Generate a new one.' }, 410, origin);
    }
    const token = newToken();
    await bucket.put(await tokenKey(token), JSON.stringify({ groupId: data.groupId, createdAt: new Date().toISOString() }));
    await bucket.delete(key);
    return reply({ groupId: data.groupId, token }, 200, origin);
  }

  const device = await identity(request, bucket);
  if (!device) return reply({ error: 'Device is not paired.' }, 401, origin);
  if (url.pathname === '/pair/invite' && request.method === 'POST') {
    return reply(await issueCode(bucket, device.groupId), 201, origin);
  }
  if (url.pathname === '/device/revoke' && request.method === 'POST') {
    const token = request.headers.get('Authorization').slice(7);
    await bucket.delete(await tokenKey(token));
    return reply({ revoked: true }, 200, origin);
  }
  if (url.pathname === '/sync' && request.method === 'POST') {
    const input = await bodyJson(request);
    if (!Array.isArray(input.items) || input.items.length > 100) return reply({ error: 'Send at most 100 changes.' }, 400, origin);
    const accepted = [];
    for (const item of input.items) {
      if (!item || !ENTITIES.has(item.entity) || typeof item.id !== 'string' || item.id.length > 250 ||
          item.id !== `${item.entity}:${item.recordId}` || item.ownerKey !== device.groupId ||
          !item.payload || item.payload.ownerKey !== device.groupId || item.payload.id !== item.recordId) {
        return reply({ error: 'Invalid change.' }, 400, origin);
      }
      accepted.push(item.id);
    }
    // Keep the old event namespace and wire format. One immutable object
    // per batch keeps storage operations bounded even on a full import.
    if (accepted.length) {
      const idKey = await changeKey(device.groupId, input.items.length === 1
        ? input.items[0] : { id: 'batch', payload: input.items.map(i => [i.id, i.payload]) });
      if (!(await bucket.head(idKey))) {
        const serverCreatedAt = new Date().toISOString();
        const items = input.items.map(({ id, entity, payload }) => ({
          eventId: id, entity, serverCreatedAt,
          payload: ['attempt', 'mastery'].includes(entity)
            ? { ...payload, serverCreatedAt: payload.serverCreatedAt || serverCreatedAt } : payload,
        }));
        const eventKey = `groups/${device.groupId}/events/${serverCreatedAt}/${crypto.randomUUID()}.json`;
        await bucket.put(eventKey, JSON.stringify({ items }));
        await bucket.put(idKey, JSON.stringify({ eventKey }));
      }
    }
    return reply({ accepted }, 200, origin);
  }
  if (url.pathname === '/sync' && request.method === 'GET') {
    const prefix = `groups/${device.groupId}/events/`;
    const after = url.searchParams.get('after');
    if (after && (!after.startsWith(prefix) || after.length > 240)) return reply({ error: 'Invalid cursor.' }, 400, origin);
    // Replay only the recent write window, including equal-millisecond
    // commits. Move the lower bound forward even when the group is idle.
    const watermark = prefix + new Date(Date.now() - 20_000).toISOString();
    const listed = await bucket.list({ prefix, startAfter: after || undefined, limit: 48 });
    const items = [];
    let bytes = 0, offset = 0, nextCursor = after || null;
    while (offset < listed.objects.length && bytes < 1_500_000 && items.length < 500) {
      const chunk = listed.objects.slice(offset, offset + 6);
      const records = await Promise.all(chunk.map(async ({ key }) => {
        const stored = await bucket.get(key);
        if (!stored) throw new Error('Incomplete sync page. Please retry.');
        return stored.json();
      }));
      for (const record of records) items.push(...(record.items ?? [record]));
      bytes += chunk.reduce((sum, obj) => sum + (obj.size || 0), 0);
      nextCursor = chunk.at(-1).key;
      offset += chunk.length;
    }
    const hasMore = listed.truncated || offset < listed.objects.length;
    if (!hasMore && url.searchParams.get('v') === '2') nextCursor = watermark;
    return reply({ items, nextCursor, hasMore }, 200, origin);
  }
  return reply({ error: 'Not found.' }, 404, origin);
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env); }
    catch (error) { return reply({ error: error instanceof Error ? error.message : 'Server error.' }, 500, request.headers.get('Origin')); }
  },
};
