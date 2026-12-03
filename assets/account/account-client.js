const accountOrigin = 'https://jr-kits-dar-matchday.lovelyaura32.chatgpt.site';
const accountHost = location.origin === accountOrigin;
const pendingGuestKey = 'jr-kits:sign-in-selection';
function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

function safeGuestSelection(selection) {
  const lines = (list, limit, bag) => !Array.isArray(list) ? [] : list.slice(0, limit)
    .filter(line => line && typeof line.jerseyId === 'string' && line.jerseyId.length <= 160)
    .map(line => ({
      jerseyId: line.jerseyId, size: String(line.size || '').slice(0, 10),
      printName: String(line.printName || '').slice(0, 25),
      printNumber: /^\d{1,2}$/.test(line.printNumber) ? String(line.printNumber) : '',
      ...(bag ? {quantity: Math.max(1, Math.min(99, Number(line.quantity) || 1))} : {}),
    }));
  return {
    cart: lines(selection?.cart, 100, true),
    wardrobe: {name: String(selection?.wardrobe?.name || '').slice(0, 60), kits: lines(selection?.wardrobe?.kits, 15, false)},
  };
}

function mergeGuestSelection(member, guest) {
  // Import missing lines and saved quantities once, even after a repeated sign-in.
  const cart = structuredClone(member.cart);
  for (const line of guest.cart) {
    const found = cart.find(item => ['jerseyId','size','printName','printNumber'].every(key => item[key] === line[key]));
    if (found) found.quantity = Math.max(found.quantity, line.quantity);
    else if (cart.length < 100) cart.push(line);
  }
  const wardrobe = structuredClone(member.wardrobe);
  for (const line of guest.wardrobe.kits) {
    if (wardrobe.kits.length < 15 && !wardrobe.kits.some(item => item.jerseyId === line.jerseyId)) wardrobe.kits.push(line);
  }
  if (!wardrobe.name) wardrobe.name = guest.wardrobe.name;
  return {cart, wardrobe};
}

export async function setupAccountClient({guestSelection, onUpdate, onStatus}) {
  let current = null;
  let unavailable = '';
  const queue = [];
  let writing = false;
  let refreshing = false;
  const landing = new URL(location.href);
  const join = landing.searchParams.get('join');
  const requestedMode = ['login','create'].includes(join) ? join : '';
  if (accountHost && requestedMode) {
    let selection = null;
    if (landing.hash.startsWith('#selection=')) {
      try {
        const text = decodeURIComponent(landing.hash.slice(11));
        if (text.length <= 50000) selection = safeGuestSelection(JSON.parse(text));
      } catch { /* Guest data is optional. */ }
    }
    history.replaceState(null, '', '/?join=' + requestedMode);
    try {
      sessionStorage.removeItem(pendingGuestKey);
      if (selection) sessionStorage.setItem(pendingGuestKey, JSON.stringify(selection));
    } catch { /* Sign-in works with storage disabled. */ }
  }

  function authUrl(mode) {
    const url = new URL('/', accountOrigin);
    url.searchParams.set('join', mode === 'create' ? 'create' : 'login');
    const guest = safeGuestSelection(guestSelection());
    if (guest.cart.length || guest.wardrobe.kits.length || guest.wardrobe.name) {
      url.hash = 'selection=' + encodeURIComponent(JSON.stringify(guest));
    }
    return url.href;
  }

  const request = (init = {}) => fetch('/api/account', {
    credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(9000), ...init,
  });
  async function loadMember() {
    const response = await request();
    if (!response.ok) throw new Error('Your account could not be loaded. Refresh to try again.');
    const data = await response.json();
    if (typeof data.signedIn !== 'boolean') throw new Error('Account service unavailable.');
    return data.signedIn ? data : null;
  }
  if (accountHost) {
    try { current = await loadMember(); }
    catch { unavailable = 'Accounts are temporarily unavailable. Refresh to try again. You can still shop as a guest.'; }
    if (requestedMode && !unavailable) {
      const returnTo = '/?account=' + requestedMode;
      if (!current) location.replace('/signin-with-chatgpt?return_to=' + encodeURIComponent(returnTo));
      else history.replaceState(null, '', returnTo);
    }
    if (current && new URLSearchParams(location.search).get('account') === 'create') {
      try {
        const response = await request({
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({version:current.version}),
        });
        if (!response.ok) throw new Error('Registration failed.');
        const created = await response.json();
        if (!created.signedIn || created.email !== current.email) throw new Error('Session changed.');
        current = created;
      } catch {
        unavailable = 'Your profile could not be created. Refresh this page to retry.';
      }
    }
  }

  function projected() {
    if (!current) return null;
    const view = {...current};
    for (const job of queue) view[job.field] = job.value;
    return view;
  }
  function pendingWarning(event) {
    event.preventDefault();
    event.returnValue = '';
  }
  async function persist(job) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!current) throw new Error('Please sign in again to save this change.');
      if (sameValue(current[job.field], job.value)) return;
      if (!sameValue(current[job.field], job.base)) {
        throw new Error('This changed on another device. The latest version is shown. Please apply your change again.');
      }
      const response = await request({
        method:'PATCH', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({field:job.field,value:job.value,version:current.version}),
        keepalive:true,
      });
      if (response.status === 401) {
        current = null;
        throw new Error('Your session ended. Please sign in again.');
      }
      if (response.status !== 409 && !response.ok) throw new Error('Your change could not be saved. Please try again.');
      const account = await response.json();
      if (!account.signedIn || current.email !== account.email) {
        current = null;
        throw new Error('Your session changed. Refresh before editing your account.');
      }
      current = account;
      if (response.ok) return;
    }
    throw new Error('Your account was updated elsewhere. Please try again.');
  }
  async function drain() {
    if (writing) return;
    writing = true;
    while (queue.length) {
      const job = queue[0];
      try {
        await persist(job);
        job.resolve();
      } catch (issue) {
        const error = issue instanceof Error ? issue : new Error('Your change could not be saved.');
        job.reject(error);
        onStatus(error.message);
      }
      queue.shift();
      onUpdate(projected());
    }
    writing = false;
    removeEventListener('beforeunload', pendingWarning);
  }
  function write(field, value) {
    const view = projected();
    if (!view) return Promise.reject(new Error('Sign in to save changes.'));
    const base = view[field];
    if (sameValue(base, value)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      queue.push({field, base:structuredClone(base), value:structuredClone(value), resolve, reject});
      addEventListener('beforeunload', pendingWarning);
      void drain();
    });
  }
  async function refresh() {
    if (!accountHost || writing || refreshing || document.hidden) return;
    refreshing = true;
    try {
      const previous = current;
      const updated = await loadMember();
      if (previous !== current || writing) return;
      if (previous?.email !== updated?.email || Boolean(previous) !== Boolean(updated)) {
        location.reload();
        return;
      }
      if (updated && updated.version !== previous.version) {
        current = updated;
        onUpdate(projected());
      }
    } catch { /* Retry when the page next receives focus. */ }
    finally { refreshing = false; }
  }
  addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
  addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);

  function guestImport() {
    if (!current || unavailable || !['login','create'].includes(new URLSearchParams(location.search).get('account'))) return null;
    let guest;
    try { guest = JSON.parse(sessionStorage.getItem(pendingGuestKey)); } catch { return null; }
    if (!guest) return null;
    guest = safeGuestSelection(guest);
    const clear = () => { try { sessionStorage.removeItem(pendingGuestKey); } catch {} };
    return {
      cartCount: guest.cart.length, wardrobeCount: guest.wardrobe.kits.length,
      onSkip: clear,
      async onImport() {
        const merged = mergeGuestSelection(current, guest);
        await write('cart', merged.cart);
        await write('wardrobe', merged.wardrobe);
        clear();
      },
    };
  }

  return {
    get member() { return projected(); },
    unavailable, write, guestImport, authUrl,
    signOutUrl: accountOrigin + '/signout-with-chatgpt?return_to=%2F',
  };
}
