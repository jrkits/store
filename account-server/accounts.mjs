const maxBodyBytes = 128 * 1024;
const noCache = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie',
  'X-Content-Type-Options': 'nosniff',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {status, headers: noCache});
}

function fail(message) {
  throw new TypeError(message);
}

function string(value, maximum) {
  if (typeof value !== 'string' || value.length > maximum || /[\u0000-\u001f\u007f]/.test(value)) {
    fail('One of your saved details is invalid.');
  }
  return value.trim();
}

async function readBody(request) {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) fail('Too much data.');
  const reader = request.body?.getReader();
  if (!reader) fail('Missing request body.');
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        fail('Too much data.');
      }
      text += decoder.decode(value, {stream: true});
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

function checkField(field, value, products, sizes) {
  function jersey(id) {
    if (!products.has(id)) fail('Unknown jersey.');
    return id;
  }
  function lines(list, inBag) {
    if (!Array.isArray(list) || list.length > (inBag ? 400 : 100)) fail('Too many jerseys.');
    const seen = new Set();
    return list.map(row => {
      if (!row || typeof row !== 'object') fail('Invalid jersey.');
      const size = row.size ?? '';
      if (!sizes.has(size) && (inBag || size !== '')) fail('Invalid size.');
      const item = {jerseyId: jersey(row.jerseyId), size,
        printName: string(row.printName ?? '', 25), printNumber: string(row.printNumber ?? '', 2)};
      if (!/^\d{0,2}$/.test(item.printNumber)) fail('Invalid print number.');
      const key = inBag ? JSON.stringify(item) : item.jerseyId;
      if (seen.has(key)) fail('Duplicate jersey.');
      seen.add(key);
      if (inBag) {
        if (!Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 99) fail('Invalid quantity.');
        item.quantity = row.quantity;
      }
      return item;
    });
  }
  switch (field) {
    case 'profile': return {name: string(value.name, 100), area: string(value.area, 120)};
    case 'cart': return lines(value, true);
    case 'wardrobe': return {name: string(value.name, 60), kits: lines(value.kits, false)};
    case 'recent':
      if (!Array.isArray(value) || value.length > 12) fail('Invalid recent jerseys.');
      return [...new Set(value.map(jersey))];
    default: fail('Unknown account setting.');
  }
}

export async function serveAccount(request, env, products, sizes) {
  const method = request.method;
  if (!['GET','POST','PATCH'].includes(method)) return json({error:'Method not allowed.'}, 405);
  const userId = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email');
  if (!userId || !email) return json({signedIn:false}, method === 'GET' ? 200 : 401);
  if (method !== 'GET') {
    if (request.headers.get('origin') !== new URL(request.url).origin) return json({error:'Invalid request origin.'}, 403);
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return json({error:'Expected JSON.'}, 415);
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(userId));
  const owner = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const key = 'customers/v1/' + owner;
  const version = etag => owner + '.' + (etag || 'new');
  async function load() {
    const object = await env.BUCKET.get(key);
    const data = object ? await object.json() : {
      profile:{name:'', area:''}, cart:[], wardrobe:{name:'', kits:[]}, recent:[],
    };
    return {etag: object?.etag, data};
  }
  const account = ({data, etag}) => ({signedIn:true, email, ...data, version:version(etag)});
  try {
    const stored = await load();
    if (method === 'GET') return json(account(stored));
    let patch, value;
    try {
      patch = await readBody(request);
      if (typeof patch?.version !== 'string') fail('Missing account version.');
      if (method === 'PATCH') value = checkField(patch.field, patch.value, products, sizes);
    } catch {
      return json({error:'Check the details and try again.'}, 400);
    }
    if (patch.version !== version(stored.etag)) {
      if (method === 'POST' && patch.version.startsWith(owner + '.') && stored.etag) return json(account(stored));
      return json(account(stored), 409);
    }
    if (method === 'POST' && stored.etag) return json(account(stored));
    const data = method === 'POST' ? stored.data : {...stored.data, [patch.field]:value};
    const onlyIf = new Headers(stored.etag ? {'If-Match':'"' + stored.etag + '"'} : {'If-None-Match':'*'});
    const written = await env.BUCKET.put(key, JSON.stringify(data), {onlyIf, httpMetadata:{contentType:'application/json'}});
    if (!written) return json(account(await load()), method === 'POST' ? 200 : 409);
    return json(account({data, etag:written.etag}));
  } catch {
    return json({error:'Your account could not be loaded or saved. Please try again.'}, 503);
  }
}
