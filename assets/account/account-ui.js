// The shop supplies identity, saved data and the hosted sign-in destinations.
export function setupAccountUI({ account, products, openKit, openBag, onProfile, authUrl, signOutUrl, guestTransferNote }) {
  const get = id => document.getElementById(id);
  const dialog = get('account-dialog');
  const profileForm = get('account-profile');
  const nameInput = get('account-name');
  const areaInput = get('account-area');
  const saveButton = get('account-save');
  const recentList = get('account-recent');
  const kits = new Map(products.map(kit => [kit.id, kit]));
  let current;
  let dirty = false;
  let saving = false;
  let unavailable = '';
  let pendingImport;

  function setStatus(message = '') {
    get('account-status').textContent = message;
  }

  function setLink(link, url) {
    if (url) {
      link.href = url;
      link.removeAttribute('aria-disabled');
    } else {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled', 'true');
    }
  }

  function updateLinks() {
    if (current) {
      setLink(get('account-signout'), typeof signOutUrl === 'function' ? signOutUrl() : signOutUrl);
    } else {
      setLink(get('account-signin'), !unavailable && authUrl('login'));
      setLink(get('account-signup'), !unavailable && authUrl('create'));
      const note = get('account-transfer-note');
      note.textContent = guestTransferNote?.() || '';
      note.hidden = !note.textContent;
    }
  }

  function recentItem(kit) {
    const item = document.createElement('li');
    const control = document.createElement('button');
    control.type = 'button';
    const imagePath = kit.tile || kit.image;
    if (imagePath) {
      const thumb = document.createElement('img');
      thumb.src = '.' + imagePath;
      thumb.alt = '';
      thumb.loading = 'lazy';
      control.append(thumb);
    }
    const team = document.createElement('strong');
    team.textContent = kit.club;
    const variant = document.createElement('span');
    variant.textContent = kit.subtitle;
    control.append(team, variant);
    control.onclick = () => {
      dialog.close();
      openKit(kit);
    };
    item.append(control);
    return item;
  }

  function update(nextAccount) {
    if (!nextAccount || nextAccount.email !== current?.email) {
      dirty = false;
      pendingImport = null;
      get('guest-import').hidden = true;
      setStatus();
    }
    current = nextAccount;
    unavailable = '';
    updateLinks();
    get('account-guest').hidden = Boolean(current);
    get('account-member').hidden = !current;
    get('account-signout').hidden = !current;
    get('account-title').textContent = current ? 'My account' : 'Your JR Kits account';
    get('account-summary').textContent = current
      ? current.email || 'Signed in to JR Kits'
      : 'Save your favourite jerseys, bag and delivery details across devices.';
    if (!dirty) {
      nameInput.value = current?.profile?.name || '';
      areaInput.value = current?.profile?.area || '';
    }
    const recent = (current?.recent || []).map(entry => kits.get(entry?.jerseyId || entry)).filter(Boolean);
    recentList.replaceChildren(...recent.map(recentItem));
    get('account-recent-empty').hidden = recent.length > 0;
  }

  function show() {
    updateLinks();
    if (!dialog.open) dialog.showModal();
  }

  function setUnavailable(message) {
    unavailable = message;
    updateLinks();
    setStatus(message);
  }

  function offerGuestImport(offer) {
    if (!current || !offer) return;
    pendingImport = offer;
    const parts = [];
    if (offer.cartCount) parts.push(offer.cartCount + (offer.cartCount === 1 ? ' bag selection' : ' bag selections'));
    if (offer.wardrobeCount) parts.push(offer.wardrobeCount + (offer.wardrobeCount === 1 ? ' wardrobe jersey' : ' wardrobe jerseys'));
    get('guest-import-description').textContent = 'Add ' + parts.join(' and ') + ' to this account.';
    get('guest-import-status').textContent = '';
    get('guest-import').hidden = !parts.length;
    get('confirm-guest-import').disabled = get('skip-guest-import').disabled = false;
  }

  async function resolveGuestImport(savePicks) {
    const offer = pendingImport;
    const confirm = get('confirm-guest-import');
    const skip = get('skip-guest-import');
    const status = get('guest-import-status');
    if (!offer || confirm.disabled) return;
    confirm.disabled = skip.disabled = true;
    status.textContent = savePicks ? 'Saving picks…' : '';
    try {
      await (savePicks ? offer.onImport() : offer.onSkip());
      if (pendingImport !== offer) return;
      pendingImport = null;
      get('guest-import').hidden = true;
      setStatus(savePicks ? 'Your guest picks are saved.' : 'Guest picks skipped.');
      nameInput.focus();
    } catch (error) {
      if (pendingImport === offer) status.textContent = error.message || 'Please try again.';
    } finally {
      if (pendingImport === offer) confirm.disabled = skip.disabled = false;
    }
  }

  get('open-account').onclick = show;
  get('confirm-guest-import').onclick = () => resolveGuestImport(true);
  get('skip-guest-import').onclick = () => resolveGuestImport(false);
  get('account-bag').onclick = () => {
    dialog.close();
    openBag();
  };
  profileForm.oninput = () => { dirty = true; };
  profileForm.onsubmit = async event => {
    event.preventDefault();
    if (saving || !current) return;
    const profile = { name: nameInput.value.trim(), area: areaInput.value.trim() };
    saving = true;
    saveButton.disabled = true;
    setStatus('Saving details…');
    try {
      await onProfile(profile);
      if (nameInput.value.trim() === profile.name && areaInput.value.trim() === profile.area) {
        dirty = false;
        nameInput.value = profile.name;
        areaInput.value = profile.area;
      }
      setStatus('Your delivery details are saved.');
    } catch (error) {
      setStatus(error.message || 'Could not save your details. Please try again.');
    } finally {
      saving = false;
      saveButton.disabled = false;
    }
  };
  update(account);
  return { update, show, setStatus, setUnavailable, offerGuestImport };
}
