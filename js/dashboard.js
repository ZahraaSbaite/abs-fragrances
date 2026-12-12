/* ── INIT ── */
const session = getSession();
if (session) {
  document.getElementById('sidebarName').textContent = session.name;
  document.getElementById('sidebarEmail').textContent = session.email;
  document.getElementById('sidebarInitials').textContent = session.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

/* ── HELPERS ── */
function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function getBrandName(id) { return BRANDS[id]?.name || id || '—'; }
function getBrandEmoji(id) { const m = { rasasi: '🌹', lattafa: '🔮', rueBroca: '🌿', frenchAvenue: '🗼', assaf: '🪔', afnan: '💎', rayhaan: '🌸', alHambra: '🏰', franceCollection: '⚜️' }; return m[id] || '🧴'; }

// Matches the backend's real order.status values exactly.
const ORDER_STATUSES = [
  { key: 'Pending Payment', label: 'Pending Payment', color: '#7952b3', bg: '#f3ecfb' },
  { key: 'Pending', label: 'Pending', color: '#b8860b', bg: '#fff8e1' },
  { key: 'Confirmed', label: 'Confirmed', color: '#1565c0', bg: '#e3f2fd' },
  { key: 'Shipped', label: 'Shipped', color: '#e65100', bg: '#fff3e0' },
  { key: 'Delivered', label: 'Delivered', color: '#2e7d32', bg: '#e8f5e9' },
  { key: 'Cancelled', label: 'Cancelled', color: '#c0392b', bg: 'rgba(192,57,43,.1)' },
  { key: 'Return Requested', label: 'Return Requested', color: '#ad1457', bg: '#fce4ec' },
  { key: 'Returned', label: 'Returned', color: '#546e7a', bg: '#eceff1' },
];
function statusMeta(key) { return ORDER_STATUSES.find(s => s.key === key) || { label: key, color: 'var(--muted)', bg: 'var(--bg)' }; }
function statusBadge(key) { const m = statusMeta(key); return `<span style="font-family:var(--sans);font-size:.6rem;font-weight:600;letter-spacing:.1em;text-transform:uppercase;padding:.25rem .7rem;background:${m.bg};color:${m.color};white-space:nowrap">${m.label}</span>`; }

/* ── TOAST ── */
function showToast(msg, type = '') {
  let c = document.querySelector('.toast-container');
  if (!c) { c = document.createElement('div'); c.className = 'toast-container'; document.body.appendChild(c); }
  const t = document.createElement('div'); t.className = 'toast ' + (type || ''); t.textContent = msg; c.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 3200);
}

/* ── IMAGE COMPRESSION ──
   Photos are stored inside the product record as a data: URL, so they must be
   small. This resizes to maxWidth and re-encodes (WebP, or JPEG where WebP
   isn't supported). A typical bottle photo drops from hundreds of KB to ~30-80 KB.
   keepAlpha: for logos with transparency — never falls back to JPEG. */
function compressImage(file, maxWidth = 800, quality = 0.8, keepAlpha = false) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxWidth / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      let out = canvas.toDataURL('image/webp', quality);
      if (!out.startsWith('data:image/webp') && !keepAlpha) out = canvas.toDataURL('image/jpeg', quality);
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
    img.src = url;
  });
}

/* ── DATA (real API, cached in memory per tab-switch) ── */
let ordersCache = [];
let knownOrderIds = null; // ids already seen; null until the first load (so old orders don't alert)
async function loadOrdersData() {
  ordersCache = await Orders.fetchAll(getToken());
  refreshPendingBadge();
  const fresh = knownOrderIds ? ordersCache.filter(o => !knownOrderIds.has(o.id)) : [];
  knownOrderIds = new Set(ordersCache.map(o => o.id));
  if (fresh.length) announceNewOrders(fresh);
  return ordersCache;
}

/* ── New order alerts ──
   While the dashboard is open it checks for orders every 30 seconds. A new one gives a toast and
   a short sound, a count in the tab title while the admin looks elsewhere, and a desktop
   notification when they have allowed them (asked once, on their first click). */
let unseenNewOrders = 0;
const BASE_TITLE = document.title;
function newOrderSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [880, 1320].forEach((f, i) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = f; osc.connect(gain); gain.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.start(t); osc.stop(t + 0.17);
    });
    setTimeout(() => ctx.close(), 600);
  } catch { /* no sound available */ }
}
function announceNewOrders(list) {
  const first = list[0];
  const text = list.length === 1
    ? `New order ${first.id} from ${first.customer_name || 'a customer'} · ${formatPrice(first.total_cents)}`
    : `${list.length} new orders`;
  showToast(text, 'success');
  newOrderSound();
  if (document.visibilityState !== 'visible') {
    unseenNewOrders += list.length;
    document.title = `(${unseenNewOrders}) New order${unseenNewOrders === 1 ? '' : 's'} · ${BASE_TITLE}`;
  }
  try {
    if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      const n = new Notification(list.length === 1 ? 'New order' : `${list.length} new orders`, {
        body: list.length === 1 ? `${first.customer_name || 'A customer'} · ${formatPrice(first.total_cents)} · ${first.id}` : 'Open the dashboard to see them.',
        tag: 'abs-new-order',
      });
      n.onclick = () => { window.focus(); switchView('orders'); n.close(); };
    }
  } catch { /* notifications unavailable */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && unseenNewOrders) { unseenNewOrders = 0; document.title = BASE_TITLE; }
});
// Ask for desktop notifications once, on the admin's first click (browsers need a click for it).
document.addEventListener('click', () => {
  try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch { /* ignore */ }
}, { once: true });
setInterval(async () => {
  if (!getToken() || knownOrderIds === null) return;   // not signed in / orders not loaded yet
  try {
    const before = knownOrderIds.size;
    await loadOrdersData();
    // Refresh the list on screen only when nothing is being typed or picked there.
    const busy = document.activeElement && document.activeElement.closest && document.activeElement.closest('#dashContent')
      && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)
      || !!(document.getElementById('orderSearchInput') || {}).value; // keep a typed search
    if (knownOrderIds.size !== before && !busy) {
      if (currentView === 'orders') renderOrders();
      else if (currentView === 'overview') renderOverview();
    }
  } catch { /* offline for a moment: try again next time */ }
}, 30000);
// product id → number of customers waiting for a "back in stock" email
let restockWaiting = {};
async function loadRestockWaiting() {
  try {
    const res = await fetch(`${API_BASE}/products/restock/waiting`, { headers: { Authorization: `Bearer ${getToken()}` }, cache: 'no-store' });
    if (res.ok) restockWaiting = (await res.json()).waiting || {};
  } catch { /* optional extra — the list still works without it */ }
}
async function loadProductsData() {
  // force: the dashboard always needs live data, not the cached-once copy
  await Promise.all([initProducts(true), loadRestockWaiting()]);
  return Object.values(PRODUCTS);
}
function refreshPendingBadge() {
  const cnt = ordersCache.filter(o => o.status === 'Pending' || o.status === 'Pending Payment' || o.status === 'Return Requested').length;
  const b = document.getElementById('pendingBadge'); if (b) { b.textContent = cnt; b.style.display = cnt > 0 ? '' : 'none'; }
}
let messagesCache = [];
let messagesLoadError = null;
async function loadMessagesData() {
  // Swallowed on purpose: a failure here (e.g. backend not yet redeployed
  // with this route) must not block orders/products from loading in the
  // overview's Promise.all — see renderMessages() for the error state.
  try {
    messagesCache = await Messages.fetchAll(getToken());
    messagesLoadError = null;
  } catch (err) {
    messagesCache = [];
    messagesLoadError = err.message || 'Failed to load messages';
  }
  const b = document.getElementById('messagesBadge'); if (b) { b.textContent = messagesCache.length; b.style.display = messagesCache.length > 0 ? '' : 'none'; }
  return messagesCache;
}

/* ── CONFIRM ── */
function confirm2(title, msg, cb, okLabel) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmMsg').textContent = msg;
  const ok = document.getElementById('confirmOkBtn');
  ok.textContent = okLabel || 'Delete';
  ok.className = okLabel ? 'btn btn-gold' : 'btn btn-danger';
  ok.onclick = () => { closeConfirm(); cb(); };
  document.getElementById('confirmOverlay').classList.add('open');
}
function closeConfirm() { document.getElementById('confirmOverlay').classList.remove('open'); }

/* ── ORDERS ── */
// WhatsApp needs the number with its country code. Customers often type local Lebanese
// numbers ("70 123 456", "03 123456"), so those get 961 in front.
function waDigits(phone) {
  let d = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  if (/^0?\d{7,8}$/.test(d)) d = '961' + d.replace(/^0/, '');
  return d.length >= 8 ? d : '';
}
function orderWaLink(o) {
  const d = waDigits(o.customer_phone);
  return d ? `https://wa.me/${d}` : '';
}

async function setOrderStatus(id, ns) {
  if (!ns) return;
  // The customer is told by email and in their account (server side, see backend/src/orderEmails.js).
  try {
    await Orders.updateStatus(id, ns, getToken());
    showToast('Order ' + id + ' → ' + statusMeta(ns).label, 'success');
    await loadOrdersData();
    renderOrders();
  } catch (err) {
    showToast(err.message || 'Failed to update status', 'error');
  }
}
// Only finished orders can be deleted: Delivered, Cancelled or Returned.
const DELETABLE_ORDER_STATUSES = ['Delivered', 'Cancelled', 'Returned'];
function canDeleteOrder(o) { return !!o && DELETABLE_ORDER_STATUSES.includes(o.status); }

// Talks to the API directly, so deleting never depends on another script file being up to date.
async function deleteOrderRequest(id) {
  const res = await fetch(`${API_BASE}/orders/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to delete order');
  return id;
}

function deleteOrder(id) {
  const order = ordersCache.find(o => o.id === id);
  if (!canDeleteOrder(order)) {
    showToast('Only Delivered, Cancelled or Returned orders can be deleted.', 'error');
    return;
  }
  confirm2('Delete Order?', 'Order ' + id + ' will be permanently removed.', async () => {
    try {
      await deleteOrderRequest(id);
      showToast('Order deleted');
      await loadOrdersData();
      renderOrders();
    } catch (err) { showToast(err.message || 'Failed to delete order', 'error'); }
  });
}

/* "Clear" menu on the Orders page: remove every Cancelled, or every Delivered, order at once. */
function toggleClearMenu(e) {
  if (e) e.stopPropagation();
  const m = document.getElementById('clearOrdersMenu');
  if (m) m.style.display = m.style.display === 'none' ? 'block' : 'none';
}
function closeClearMenu() {
  const m = document.getElementById('clearOrdersMenu');
  if (m) m.style.display = 'none';
}
document.addEventListener('click', closeClearMenu);

function clearOrdersByStatus(status) {
  closeClearMenu();
  if (!DELETABLE_ORDER_STATUSES.includes(status)) return;
  const label = status.toLowerCase();
  const targets = ordersCache.filter(o => o.status === status);
  if (!targets.length) { showToast('There are no ' + label + ' orders to clear.'); return; }
  const n = targets.length;
  confirm2('Clear ' + label + ' orders?',
    n + ' ' + label + ' order' + (n !== 1 ? 's' : '') + ' will be permanently removed. This cannot be undone.',
    async () => {
      const results = await Promise.allSettled(targets.map(o => deleteOrderRequest(o.id)));
      const ok = results.filter(r => r.status === 'fulfilled').length;
      const failed = results.length - ok;
      if (failed) showToast(ok + ' cleared, ' + failed + ' failed', 'error');
      else showToast(ok + ' ' + label + ' order' + (ok !== 1 ? 's' : '') + ' cleared', 'success');
      try { await loadOrdersData(); } catch (err) { /* keep the current list if the refresh fails */ }
      renderOrders();
    });
}

/* ── PHOTO (image_url field on the product) ── */
function previewPhotoUrl() {
  const url = document.getElementById('fpPhoto').value.trim();
  const img = document.getElementById('photoPreviewImg');
  const ph = document.getElementById('photoPlaceholder');
  if (url) { img.src = url; img.style.display = 'block'; ph.style.display = 'none'; img.onerror = () => { img.style.display = 'none'; ph.style.display = 'flex'; }; }
  else { img.style.display = 'none'; ph.style.display = 'flex'; }
}
async function handlePhotoUpload(input) {
  // The image is compressed, then embedded as a data: URL string in image_url.
  // (A real image host such as Cloudinary would be better long-term.)
  if (!input.files || !input.files[0]) return;
  try {
    const d = await compressImage(input.files[0], 800, 0.8);
    document.getElementById('fpPhoto').value = d;
    const img = document.getElementById('photoPreviewImg');
    img.src = d; img.style.display = 'block'; document.getElementById('photoPlaceholder').style.display = 'none';
  } catch (err) {
    showToast(err.message || 'Could not read that image', 'error');
  } finally {
    input.value = ''; // allow re-selecting the same file
  }
}

/* ── PRODUCT FORM ── */
function slugify(name) {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Date.now().toString(36);
}

function openProductForm(existingId) {
  const overlay = document.getElementById('productFormOverlay');
  ['fpId', 'fpName', 'fpShortDesc', 'fpFullDesc', 'fpNotes', 'fpBadge', 'fpPhoto', 'fpPrice', 'fpInspiredBy'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('fpGender').value = 'Men'; document.getElementById('fpIntensity').value = 'Moderate';
  const brandSel = document.getElementById('fpBrand');
  brandSel.innerHTML = '<option value="">Select brand…</option>' +
    Object.values(BRANDS).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
  brandSel.value = ''; document.getElementById('fpStock').value = 'true';
  document.getElementById('fpFeatured').value = 'false';
  document.getElementById('fpInspired').value = 'false';
  document.getElementById('fpFamily').value = '';
  document.querySelectorAll('#fpOccasions input, #fpSeasons input').forEach(cb => { cb.checked = false; });
  document.getElementById('fpError').style.display = 'none';
  document.getElementById('photoPreviewImg').style.display = 'none';
  document.getElementById('photoPlaceholder').style.display = 'flex';
  if (existingId) {
    document.getElementById('productFormTitle').textContent = 'Edit Perfume';
    const p = PRODUCTS[existingId];
    if (p) {
      document.getElementById('fpId').value = existingId;
      document.getElementById('fpName').value = p.name || '';
      document.getElementById('fpBrand').value = p.brand || '';
      document.getElementById('fpGender').value = p.gender || 'Men';
      document.getElementById('fpIntensity').value = p.intensity || 'Moderate';
      document.getElementById('fpShortDesc').value = p.shortDesc || '';
      document.getElementById('fpFullDesc').value = p.fullDesc || '';
      document.getElementById('fpNotes').value = (p.notes || []).join(', ');
      document.getElementById('fpBadge').value = p.manualBadge || '';
      document.getElementById('fpStock').value = p.stock === false ? 'false' : p.lowStock ? 'low' : 'true';
      document.getElementById('fpFeatured').value = p.isFeatured ? 'true' : 'false';
      document.getElementById('fpInspired').value = p.isInspired ? 'true' : 'false';
      document.getElementById('fpInspiredBy').value = p.inspiredBy || '';
      document.getElementById('fpFamily').value = p.family || '';
      document.querySelectorAll('#fpOccasions input').forEach(cb => { cb.checked = (p.occasions || []).includes(cb.value); });
      document.querySelectorAll('#fpSeasons input').forEach(cb => { cb.checked = (p.seasons || []).includes(cb.value); });
      document.getElementById('fpPrice').value = p.priceCents != null ? (p.priceCents / 100).toFixed(2) : '';
      if (p.image) {
        document.getElementById('fpPhoto').value = p.image;
        const img = document.getElementById('photoPreviewImg');
        img.src = p.image; img.style.display = 'block'; document.getElementById('photoPlaceholder').style.display = 'none';
      }
    }
  } else {
    document.getElementById('productFormTitle').textContent = 'Add New Perfume';
  }
  syncInspiredByField();
  overlay.classList.add('open');
}
function syncInspiredByField() {
  document.getElementById('fpInspiredByGroup').style.display =
    document.getElementById('fpInspired').value === 'true' ? '' : 'none';
}
document.addEventListener('change', e => { if (e.target && e.target.id === 'fpInspired') syncInspiredByField(); });
function closeProductForm() { document.getElementById('productFormOverlay').classList.remove('open'); }

async function saveProductForm() {
  const errEl = document.getElementById('fpError'); errEl.style.display = 'none';
  const id = document.getElementById('fpId').value;
  const name = document.getElementById('fpName').value.trim();
  const brand = document.getElementById('fpBrand').value;
  const gender = document.getElementById('fpGender').value;
  const intensity = document.getElementById('fpIntensity').value;
  const shortDesc = document.getElementById('fpShortDesc').value.trim();
  const fullDesc = document.getElementById('fpFullDesc').value.trim();
  const notes = document.getElementById('fpNotes').value.split(',').map(n => n.trim()).filter(Boolean);
  const badge = document.getElementById('fpBadge').value;
  const stockVal = document.getElementById('fpStock').value;
  const stock = stockVal !== 'false';
  const lowStock = stockVal === 'low';
  const featured = document.getElementById('fpFeatured').value === 'true';
  const inspired = document.getElementById('fpInspired').value === 'true';
  const inspiredBy = document.getElementById('fpInspiredBy').value.trim();
  const family = document.getElementById('fpFamily').value;
  const checked = sel => [...document.querySelectorAll(sel + ' input:checked')].map(cb => cb.value);
  const photo = document.getElementById('fpPhoto').value.trim();
  const priceStr = document.getElementById('fpPrice').value.trim();

  if (!name) { errEl.textContent = 'Perfume name is required'; errEl.style.display = 'block'; return; }
  if (!brand) { errEl.textContent = 'Please select a brand'; errEl.style.display = 'block'; return; }
  if (!shortDesc) { errEl.textContent = 'Short description is required'; errEl.style.display = 'block'; return; }
  if (!priceStr || isNaN(parseFloat(priceStr))) { errEl.textContent = 'Please enter a valid price'; errEl.style.display = 'block'; return; }

  const badgeClass = badge === 'Bestseller' ? 'badge-best' : badge === 'New Arrival' ? 'badge-new' : '';
  const body = {
    name, brand_id: brand, gender, intensity,
    short_desc: shortDesc, full_desc: fullDesc || shortDesc,
    notes, badge, badge_class: badgeClass,
    in_stock: stock, low_stock: lowStock, image_url: photo || null, is_featured: featured, is_inspired: inspired, inspired_by: inspired ? inspiredBy : '',
    family: family || null, occasions: checked('#fpOccasions'), seasons: checked('#fpSeasons'),
    price_cents: Math.round(parseFloat(priceStr) * 100),
  };

  try {
    let res;
    if (id) {
      res = await fetch(`${API_BASE}/products/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify(body),
      });
    } else {
      body.id = slugify(name);
      res = await fetch(`${API_BASE}/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify(body),
      });
    }
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.error || 'Failed to save product'; errEl.style.display = 'block'; return; }

    showToast('"' + name + '" ' + (id ? 'updated' : 'added') + '!', 'success');
    closeProductForm();
    await loadProductsData();
    if (currentView === 'products') renderProducts();
    if (currentView === 'overview') renderOverview();
  } catch (err) {
    errEl.textContent = 'Could not reach the server.'; errEl.style.display = 'block';
  }
}

function deleteProduct(id) {
  const p = PRODUCTS[id]; const name = p?.name || id;
  confirm2('Delete "' + name + '"?', 'This perfume will be permanently removed from the catalog.', async () => {
    try {
      const res = await fetch(`${API_BASE}/products/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || 'Failed to delete product', 'error'); return; }
      showToast('"' + name + '" deleted');
      await loadProductsData();
      renderProducts();
    } catch (err) { showToast('Could not reach the server.', 'error'); }
  });
}

async function toggleFeatured(id) {
  const p = PRODUCTS[id]; if (!p) return;
  const next = !p.isFeatured;
  try {
    const res = await fetch(`${API_BASE}/products/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify({ is_featured: next }),
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Failed to update product', 'error'); return; }
    showToast(next ? `"${p.name}" added to Signature Scents` : `"${p.name}" removed from Signature Scents`, 'success');
    await loadProductsData();
    renderProducts();
  } catch (err) { showToast('Could not reach the server.', 'error'); }
}

/* ── OVERVIEW ── */
function renderOverview() {
  const orders = ordersCache;
  const prods = Object.values(PRODUCTS);
  const cs = key => orders.filter(o => o.status === key).length;
  const html = `
    <div class="metrics-row">
      <div class="stat-card"><div class="stat-icon stat-icon-gold"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg></div><div class="stat-val">${orders.length}</div><div class="stat-label">Total Orders</div></div>
      <div class="stat-card"><div class="stat-icon stat-icon-red"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></div><div class="stat-val">${cs('Pending') + cs('Pending Payment')}</div><div class="stat-label">Pending</div>${(cs('Pending') + cs('Pending Payment')) > 0 ? '<div class="stat-change down">⚠ Needs action</div>' : ''}</div>
      <div class="stat-card"><div class="stat-icon stat-icon-navy"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg></div><div class="stat-val">${cs('Confirmed') + cs('Shipped')}</div><div class="stat-label">Confirmed / Shipped</div></div>
      <div class="stat-card"><div class="stat-icon stat-icon-green"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="20 6 9 17 4 12"/></svg></div><div class="stat-val">${cs('Delivered')}</div><div class="stat-label">Delivered</div></div>
      <div class="stat-card"><div class="stat-icon stat-icon-navy"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/></svg></div><div class="stat-val">${prods.length}</div><div class="stat-label">Products</div></div>
    </div>
    <div class="table-card" style="margin-bottom:1.5rem">
      <div class="table-card-header"><div class="table-card-title">Order Pipeline</div><button class="btn btn-outline btn-sm" onclick="switchView('orders')">Manage All</button></div>
      <div class="status-pipeline" style="margin:0 1.8rem 1.8rem">
        ${ORDER_STATUSES.map(s => `<div class="pipeline-step" style="background:${s.bg};color:${s.color}" onclick="switchView('orders');setTimeout(()=>filterOrders('${s.key}'),50)"><span class="step-count">${cs(s.key)}</span>${s.label}</div>`).join('')}
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:1.5rem">
      <div class="table-card">
        <div class="table-card-header"><div class="table-card-title">Recent Orders</div><button class="btn btn-outline btn-sm" onclick="switchView('orders')">All Orders</button></div>
        ${orders.length ? `<table class="data-table"><thead><tr><th>ID</th><th>Customer</th><th>Items</th><th>Status</th><th>Update</th></tr></thead><tbody>${orders.slice(0, 6).map(o => `<tr><td><strong style="font-size:.78rem">${o.id}</strong></td><td style="font-size:.78rem">${esc(o.customer_name)}</td><td style="font-size:.72rem;color:var(--muted)">${(o.items || []).map(i => i.product_name).join(', ').slice(0, 28)}…</td><td>${statusBadge(o.status)}</td><td><select class="status-sel" onchange="setOrderStatus('${o.id}',this.value)"><option value="">Change…</option>${ORDER_STATUSES.map(s => `<option value="${s.key}">${s.label}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>` : '<div style="padding:1.5rem;text-align:center;font-family:var(--sans);font-size:.82rem;color:var(--muted)">No orders yet.</div>'}
      </div>
      <div class="table-card">
        <div class="table-card-header"><div class="table-card-title">Catalog (${prods.length})</div><button class="btn btn-gold btn-sm" onclick="openProductForm()">+ Add</button></div>
        <table class="data-table"><thead><tr><th>Perfume</th><th>Brand</th><th>Gender</th></tr></thead><tbody>
          ${prods.slice(0, 8).map(p => `<tr><td><strong style="font-size:.78rem">${esc(p.name)}</strong></td><td style="font-size:.72rem">${getBrandEmoji(p.brand)} ${esc(getBrandName(p.brand))}</td><td style="font-size:.72rem;color:var(--muted)">${p.gender}</td></tr>`).join('')}
          ${prods.length > 8 ? `<tr><td colspan="3" style="text-align:center;padding:.8rem;font-size:.72rem;color:var(--gold);cursor:pointer" onclick="switchView('products')">View all ${prods.length} →</td></tr>` : ''}
        </tbody></table>
      </div>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}

/* ── ORDERS ── */
let orderFilterStatus = '';
function renderOrders() {
  const orders = ordersCache;
  const cs = key => orders.filter(o => o.status === key).length;
  const html = `
    <div class="status-pipeline" style="margin-bottom:1.5rem">
      <div class="pipeline-step ${orderFilterStatus === '' ? 'active-filter' : ''}" style="background:rgba(22,56,70,.05);color:var(--navy)" onclick="filterOrders('')"><span class="step-count">${orders.length}</span>All</div>
      ${ORDER_STATUSES.map(s => `<div class="pipeline-step ${orderFilterStatus === s.key ? 'active-filter' : ''}" style="background:${s.bg};color:${s.color}" onclick="filterOrders('${s.key}')"><span class="step-count">${cs(s.key)}</span>${s.label}</div>`).join('')}
    </div>
    <div class="filter-bar" style="margin-bottom:1.2rem">
      <div class="search-input-wrap"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <input class="search-input" id="orderSearchInput" placeholder="Search by order ID or customer…" oninput="applyOrderSearch()"/></div>
      <span id="orderCount" class="catalog-count">${orders.length} orders</span>
      <div style="position:relative;margin-left:.8rem">
        <button class="btn btn-outline btn-sm" onclick="toggleClearMenu(event)" title="Clear finished orders">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Clear ▾
        </button>
        <div id="clearOrdersMenu" onclick="event.stopPropagation()" style="display:none;position:absolute;right:0;top:calc(100% + 6px);min-width:260px;background:var(--white);box-shadow:0 10px 34px rgba(22,56,70,.2);z-index:30;padding:.4rem">
          ${['Cancelled', 'Delivered', 'Returned'].map(st => { const n = cs(st); return `<button ${n ? '' : 'disabled'} onclick="clearOrdersByStatus('${st}')" style="display:flex;justify-content:space-between;align-items:center;gap:1rem;width:100%;padding:.75rem .9rem;background:none;border:0;text-align:left;font-family:var(--sans);font-size:.75rem;color:var(--navy);cursor:${n ? 'pointer' : 'not-allowed'};opacity:${n ? 1 : .4}" onmouseover="if(!this.disabled)this.style.background='rgba(22,56,70,.06)'" onmouseout="this.style.background='none'"><span>Clear ${st.toLowerCase()} orders</span><span style="color:var(--muted)">${n}</span></button>`; }).join('')}
        </div>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th>Order ID</th><th>Placed</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Change</th><th>Actions</th></tr></thead>
        <tbody id="ordersTbody">${renderOrderRows(orders)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
  if (orderFilterStatus) applyOrderSearch();
}
function renderOrderRows(orders) {
  if (!orders.length) return `<tr><td colspan="8" style="text-align:center;padding:2.5rem;color:var(--muted)">No orders found.</td></tr>`;
  return orders.map(o => `<tr data-order="${o.id.toLowerCase()}" data-customer="${(o.customer_name || '').toLowerCase()}" data-status="${o.status || ''}">
    <td><strong style="font-size:.78rem">${o.id}</strong></td>
    <td style="font-size:.78rem;color:var(--muted)">${Orders.formatDate(o.placed_at)}</td>
    <td><div style="font-size:.8rem">${esc(o.customer_name)}</div><div style="font-size:.68rem;color:var(--muted)">${esc(o.customer_phone)}</div>${o.customer_email ? `<div style="font-size:.68rem;color:var(--muted)">${esc(o.customer_email)}</div>` : ''}<div style="font-size:.68rem;color:var(--muted)">${esc(o.customer_address)}</div>${o.location_url ? `<a href="${esc(o.location_url)}" target="_blank" style="font-size:.68rem;color:var(--gold)">📍 View on Map</a>` : ''}</td>
    <td style="font-size:.75rem;color:var(--muted);max-width:180px">${(o.items || []).map(i => `${esc(i.product_name)} ×${i.quantity}`).join('<br/>')}${orderExtrasHTML(o)}</td>
    <td style="font-size:.8rem;font-weight:500">${formatPrice(o.total_cents)}<div style="font-size:.62rem;color:var(--muted);font-weight:400;margin-top:.2rem">${esc(o.payment_method || 'Cash on Delivery')}</div>${orderPaymentHTML(o)}</td>
    <td>${statusBadge(o.status)}</td>
    <td><select class="status-sel" onchange="setOrderStatus('${o.id}',this.value)"><option value="">Change…</option>${ORDER_STATUSES.map(s => `<option value="${s.key}" ${o.status === s.key ? 'selected' : ''}>${s.label}</option>`).join('')}</select></td>
    <td style="display:flex;gap:.4rem;align-items:center">
      <a ${orderWaLink(o) ? `href="${esc(orderWaLink(o))}" target="_blank" rel="noopener"` : 'aria-disabled="true" style="opacity:.3;pointer-events:none"'} class="btn btn-wa btn-sm btn-icon" title="${orderWaLink(o) ? 'WhatsApp' : 'No valid phone number'}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
      </a>
      <button class="btn btn-danger btn-sm btn-icon" ${canDeleteOrder(o) ? `onclick="deleteOrder('${o.id}')" title="Delete order"` : 'disabled style="opacity:.3;cursor:not-allowed" title="Only Delivered, Cancelled or Returned orders can be deleted"'}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>
      </button>
    </td>
  </tr>`).join('');
}
// Paid / not paid, the customer's Wish Money proof, and a button to mark it paid or not.
function orderPaymentHTML(o) {
  const pill = (bg, color, t) => `<div style="display:inline-block;margin-top:.35rem;padding:.15rem .45rem;font-size:.6rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;background:${bg};color:${color}">${t}</div>`;
  const wish = o.payment_method === 'Wish Money';
  let out = o.paid_at
    ? pill('#e6f4ea', '#1e7e34', 'Paid')
    : wish && o.has_payment_proof ? pill('#f3ecfb', '#7952b3', 'Proof sent · check it')
    : pill('rgba(192,57,43,.08)', '#c0392b', 'Not paid');
  const link = (fn, t) => `<button type="button" onclick="${fn}" style="display:block;margin-top:.3rem;padding:0;background:none;border:0;font-family:var(--sans);font-size:.65rem;color:var(--gold);cursor:pointer;text-decoration:underline">${t}</button>`;
  if (o.has_payment_proof) out += link(`viewPaymentProof('${o.id}')`, 'View payment proof');
  out += o.paid_at ? link(`toggleOrderPaid('${o.id}', false)`, 'Mark as not paid') : link(`toggleOrderPaid('${o.id}', true)`, 'Mark as paid');
  return out;
}
async function viewPaymentProof(id) {
  const win = window.open('', '_blank'); // opened now, so the browser doesn't block it as a pop-up
  try {
    const url = await Orders.fetchPaymentProof(id, getToken());
    if (win) win.location.href = url; else window.location.href = url;
  } catch (err) {
    if (win) win.close();
    showToast(err.message || 'Could not load the payment proof', 'error');
  }
}
function toggleOrderPaid(id, paid) {
  const go = async () => {
    try {
      await Orders.setPaid(id, paid, getToken());
      showToast(`Order ${id} marked as ${paid ? 'paid' : 'not paid'}`, 'success');
      await loadOrdersData();
      renderOrders();
    } catch (err) { showToast(err.message || 'Failed to update payment', 'error'); }
  };
  if (paid) confirm2('Mark as paid?', `Order ${id} will be marked as paid and the customer will get an email saying their payment was received.`, go, 'Mark as paid');
  else confirm2('Mark as not paid?', `Order ${id} will be marked as not paid. The customer is not emailed.`, go, 'Mark as not paid');
}

// Gift details, customer cancel/return reasons and "has an account" under the items.
function orderExtrasHTML(o) {
  const box = (bg, color, html) => `<div style="margin-top:.5rem;padding:.4rem .55rem;background:${bg};color:${color};font-size:.68rem;line-height:1.5">${html}</div>`;
  let out = '';
  if (o.is_gift) {
    out += box('rgba(196,162,112,.14)', 'var(--navy)', `🎁 <strong>Gift</strong>${o.gift_wrap ? ' · wrap it' : ''}`
      + (o.recipient_name ? `<br/>For: ${esc(o.recipient_name)}${o.recipient_phone ? ` (${esc(o.recipient_phone)})` : ''}` : '')
      + (o.gift_message ? `<br/>Card: “${esc(o.gift_message)}”` : ''));
  }
  if (o.status === 'Cancelled' && o.cancel_reason) out += box('rgba(192,57,43,.08)', '#c0392b', `Customer cancelled: ${esc(o.cancel_reason)}`);
  if (o.return_reason) out += box('#fce4ec', '#ad1457', `Return reason: ${esc(o.return_reason)}`);
  if (o.user_id) out += `<div style="margin-top:.4rem;font-size:.62rem;color:var(--gold)">● Customer account</div>`;
  return out;
}
function filterOrders(s) { orderFilterStatus = s; renderOrders(); }
function applyOrderSearch() {
  const q = (document.getElementById('orderSearchInput')?.value || '').toLowerCase().trim();
  const rows = document.querySelectorAll('#ordersTbody tr[data-order]'); let shown = 0;
  rows.forEach(row => {
    const mQ = !q || row.dataset.order.includes(q) || row.dataset.customer.includes(q);
    const mS = !orderFilterStatus || row.dataset.status === orderFilterStatus;
    row.style.display = (mQ && mS) ? '' : 'none'; if (mQ && mS) shown++;
  });
  const el = document.getElementById('orderCount'); if (el) el.textContent = shown + ' order' + (shown !== 1 ? 's' : '');
}

/* ── MANAGE PERFUMES ── */
// Filter state lives outside the DOM so re-rendering the view (e.g. after clicking a
// gender chip) never loses the active gender / brand / search filters.
let prodGenderFilter = '';
let prodBrandFilterVal = '';
let prodSearchVal = '';
function getFilteredProducts() {
  const q = prodSearchVal.toLowerCase().trim();
  const g = prodGenderFilter.toLowerCase();
  return Object.values(PRODUCTS).filter(p => {
    const mG = !g || (p.gender || '').toLowerCase() === g;
    const mB = !prodBrandFilterVal || p.brand === prodBrandFilterVal;
    const mQ = !q || (p.name || '').toLowerCase().includes(q) || getBrandName(p.brand).toLowerCase().includes(q);
    return mG && mB && mQ;
  });
}
function prodCountLabel(n) { return n + ' perfume' + (n !== 1 ? 's' : ''); }
function renderProducts() {
  const prods = getFilteredProducts();
  const html = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05);margin-bottom:0">
      <div class="admin-filter-bar">
        <div class="filter-chips">
          ${['', 'Men', 'Women', 'Unisex', 'Musk'].map(g => `<button class="filter-chip ${prodGenderFilter === g ? 'active' : ''}" onclick="setProdGender('${g}')">${g || 'All'}</button>`).join('')}
        </div>
        <div style="display:flex;gap:.7rem;align-items:center;flex:1;justify-content:flex-end;flex-wrap:wrap">
          <select id="prodBrandFilter" onchange="applyProdSearch()" style="font-family:var(--sans);font-size:.72rem;padding:.45rem .7rem;border:1px solid rgba(22,56,70,.18);background:var(--white);color:var(--navy);outline:none;cursor:pointer">
            <option value="">All Brands</option>
            ${Object.values(BRANDS).map(b => `<option value="${b.id}" ${prodBrandFilterVal === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
          </select>
          <div class="search-input-wrap"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input class="search-input" id="prodSearch" placeholder="Search perfumes…" value="${esc(prodSearchVal)}" oninput="applyProdSearch()"/>
          </div>
          <button class="btn btn-gold btn-sm" onclick="openProductForm()">+ Add New</button>
          <span id="prodCount" style="font-family:var(--sans);font-size:.72rem;color:var(--muted);white-space:nowrap">${prodCountLabel(prods.length)}</span>
        </div>
      </div>
      <table class="data-table">
        <thead><tr><th style="width:60px">Photo</th><th>Perfume</th><th>Brand</th><th>Gender</th><th>Price</th><th>Stock</th><th>Actions</th></tr></thead>
        <tbody id="prodTbody">${renderProdRows(prods)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}
function setProdGender(g) { prodGenderFilter = g; renderProducts(); }
function renderProdRows(prods) {
  if (!prods.length) return `<tr><td colspan="7" style="text-align:center;padding:2.5rem;color:var(--muted)">No perfumes match this filter.</td></tr>`;
  return prods.map(p => {
    const thumb = p.image ? `<img src="${esc(p.image)}" style="width:100%;height:100%;object-fit:contain" onerror="this.style.display='none';this.nextSibling.style.display='flex'">` : '';
    const fallback = `<span style="${p.image ? 'display:none;' : ''}width:100%;height:100%;align-items:center;justify-content:center;font-size:1.4rem;display:flex">${getBrandEmoji(p.brand)}</span>`;
    const stockBadge = p.stock !== false ? (p.lowStock ? `<span style="font-size:.6rem;font-family:var(--sans);font-weight:600;letter-spacing:.08em;text-transform:uppercase;padding:.2rem .6rem;background:rgba(178,106,0,.12);color:#b26a00">Few left</span>` : `<span style="font-size:.6rem;font-family:var(--sans);font-weight:600;letter-spacing:.08em;text-transform:uppercase;padding:.2rem .6rem;background:rgba(39,174,96,.12);color:#2e7d32">In Stock</span>`) : `<span style="font-size:.6rem;font-family:var(--sans);font-weight:600;letter-spacing:.08em;text-transform:uppercase;padding:.2rem .6rem;background:rgba(192,57,43,.08);color:var(--danger)">Out</span>${restockWaiting[p.id] ? `<div style="font-family:var(--sans);font-size:.62rem;color:var(--gold);margin-top:.3rem" title="They get an email automatically when you set this perfume back to In Stock">🔔 ${restockWaiting[p.id]} waiting</div>` : ''}`;
    return `<tr data-name="${(p.name || '').toLowerCase()}" data-brand="${p.brand || ''}" data-gender="${p.gender || ''}">
      <td><div style="width:48px;height:56px;overflow:hidden;background:var(--bg)">${thumb}${fallback}</div></td>
      <td><div style="font-weight:400;font-size:.82rem;color:var(--navy);display:flex;align-items:center;gap:.4rem">${esc(p.name)}${p.isFeatured ? '<span title="Featured on homepage">⭐</span>' : ''}</div><div style="display:flex;gap:.3rem;flex-wrap:wrap;margin-top:.2rem">${p.badge ? `<span style="font-size:.55rem;font-family:var(--sans);font-weight:600;letter-spacing:.1em;text-transform:uppercase;padding:.15rem .5rem;background:rgba(196,162,112,.15);color:var(--gold)">${esc(p.badge)}</span>` : ''}${p.isInspired ? `<span style="font-size:.55rem;font-family:var(--sans);font-weight:600;letter-spacing:.1em;text-transform:uppercase;padding:.15rem .5rem;border:1px solid rgba(196,162,112,.4);color:var(--gold)">Inspired By</span>` : ''}</div></td>
      <td style="font-size:.78rem">${getBrandEmoji(p.brand)} ${esc(getBrandName(p.brand))}</td>
      <td style="font-size:.75rem;color:var(--muted)">${p.gender}</td>
      <td style="font-size:.8rem;font-weight:500">${p.price}</td>
      <td>${stockBadge}</td>
      <td><div style="display:flex;gap:.4rem">
        <button class="btn btn-outline btn-sm" title="${p.isFeatured ? 'Remove from homepage' : 'Feature on homepage'}" onclick="toggleFeatured('${p.id}')">${p.isFeatured ? '⭐' : '☆'}</button>
        <button class="btn btn-outline btn-sm" onclick="openProductForm('${p.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>Edit
        </button>
        <button class="btn btn-danger btn-sm" onclick="deleteProduct('${p.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Del
        </button>
      </div></td>
    </tr>`;
  }).join('');
}
function applyProdSearch() {
  // Text search + brand dropdown update the state, then only the rows are redrawn
  // (not the whole view) so the search box keeps focus while typing.
  prodSearchVal = document.getElementById('prodSearch')?.value || '';
  prodBrandFilterVal = document.getElementById('prodBrandFilter')?.value || '';
  const prods = getFilteredProducts();
  const tbody = document.getElementById('prodTbody'); if (tbody) tbody.innerHTML = renderProdRows(prods);
  const el = document.getElementById('prodCount'); if (el) el.textContent = prodCountLabel(prods.length);
}

/* ── MANAGE BRANDS ── */
function renderBrands() {
  const brands = Object.values(BRANDS);
  const html = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05)">
      <div class="admin-filter-bar" style="justify-content:space-between">
        <span style="font-family:var(--sans);font-size:.72rem;color:var(--muted)">${brands.length} brands</span>
        <button class="btn btn-gold btn-sm" onclick="openBrandForm()">+ Add Brand</button>
      </div>
      <table class="data-table">
        <thead><tr><th style="width:60px">Logo</th><th>Name</th><th>ID</th><th>Perfumes</th><th>Actions</th></tr></thead>
        <tbody>${renderBrandRows(brands)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}
function renderBrandRows(brands) {
  if (!brands.length) return `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--muted)">No brands yet.</td></tr>`;
  return brands.map(b => {
    const count = Object.values(PRODUCTS).filter(p => p.brand === b.id).length;
    return `<tr>
      <td>${b.logo_url ? `<img src="${esc(b.logo_url)}" alt="" style="width:32px;height:32px;object-fit:contain;border-radius:4px" />` : `<span style="font-size:1.4rem">${b.logo || '🧴'}</span>`}</td>
      <td style="font-weight:400;font-size:.85rem;color:var(--navy)">${esc(b.name)}</td>
      <td style="font-size:.75rem;color:var(--muted)">${esc(b.id)}</td>
      <td style="font-size:.78rem">${count}</td>
      <td><div style="display:flex;gap:.4rem">
        <button class="btn btn-outline btn-sm" onclick="openBrandForm('${b.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>Edit
        </button>
        <button class="btn btn-danger btn-sm" onclick="deleteBrand('${b.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Del
        </button>
      </div></td>
    </tr>`;
  }).join('');
}

function previewBrandLogoUrl() {
  const url = document.getElementById('bfLogoUrl').value.trim();
  const img = document.getElementById('brandLogoPreviewImg');
  const ph = document.getElementById('brandLogoPlaceholder');
  if (url) { img.src = url; img.style.display = 'block'; ph.style.display = 'none'; img.onerror = () => { img.style.display = 'none'; ph.style.display = 'flex'; }; }
  else { img.style.display = 'none'; ph.style.display = 'flex'; }
}
async function handleBrandLogoUpload(input) {
  if (!input.files || !input.files[0]) return;
  try {
    // Logos are small and may be transparent: 300px max, never fall back to JPEG.
    const d = await compressImage(input.files[0], 300, 0.85, true);
    document.getElementById('bfLogoUrl').value = d;
    const img = document.getElementById('brandLogoPreviewImg');
    img.src = d; img.style.display = 'block'; document.getElementById('brandLogoPlaceholder').style.display = 'none';
  } catch (err) {
    showToast(err.message || 'Could not read that image', 'error');
  } finally {
    input.value = '';
  }
}

function openBrandForm(existingId) {
  document.getElementById('bfError').style.display = 'none';
  const idInput = document.getElementById('bfIdInput');
  document.getElementById('brandLogoPreviewImg').style.display = 'none';
  document.getElementById('brandLogoPlaceholder').style.display = 'flex';
  if (existingId) {
    const b = BRANDS[existingId];
    document.getElementById('brandFormTitle').textContent = 'Edit Brand';
    document.getElementById('bfId').value = existingId;
    idInput.value = existingId; idInput.disabled = true;
    document.getElementById('bfName').value = b?.name || '';
    document.getElementById('bfLogo').value = b?.logo || '';
    document.getElementById('bfLogoUrl').value = b?.logo_url || '';
    if (b?.logo_url) {
      const img = document.getElementById('brandLogoPreviewImg');
      img.src = b.logo_url; img.style.display = 'block'; document.getElementById('brandLogoPlaceholder').style.display = 'none';
    }
  } else {
    document.getElementById('brandFormTitle').textContent = 'Add New Brand';
    document.getElementById('bfId').value = '';
    idInput.value = ''; idInput.disabled = false;
    document.getElementById('bfName').value = '';
    document.getElementById('bfLogo').value = '';
    document.getElementById('bfLogoUrl').value = '';
  }
  document.getElementById('brandFormOverlay').classList.add('open');
}
function closeBrandForm() { document.getElementById('brandFormOverlay').classList.remove('open'); }

async function saveBrandForm() {
  const errEl = document.getElementById('bfError'); errEl.style.display = 'none';
  const existingId = document.getElementById('bfId').value;
  const idVal = document.getElementById('bfIdInput').value.trim();
  const name = document.getElementById('bfName').value.trim();
  const logo = document.getElementById('bfLogo').value.trim();
  const logo_url = document.getElementById('bfLogoUrl').value.trim();

  if (!name) { errEl.textContent = 'Brand name is required'; errEl.style.display = 'block'; return; }
  if (!existingId && !idVal) { errEl.textContent = 'Brand ID is required'; errEl.style.display = 'block'; return; }

  try {
    let res;
    if (existingId) {
      res = await fetch(`${API_BASE}/products/brands/${existingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ name, logo, logo_url: logo_url || null }),
      });
    } else {
      res = await fetch(`${API_BASE}/products/brands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ id: idVal, name, logo, logo_url: logo_url || null }),
      });
    }
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.error || 'Failed to save brand'; errEl.style.display = 'block'; return; }

    showToast('"' + name + '" ' + (existingId ? 'updated' : 'added') + '!', 'success');
    closeBrandForm();
    await loadProductsData();
    if (currentView === 'brands') renderBrands();
  } catch (err) {
    errEl.textContent = 'Could not reach the server.'; errEl.style.display = 'block';
  }
}

function deleteBrand(id) {
  const b = BRANDS[id]; const name = b?.name || id;
  const count = Object.values(PRODUCTS).filter(p => p.brand === id).length;
  const warning = count > 0 ? ` Its ${count} perfume${count > 1 ? 's' : ''} will be deleted too. This cannot be undone.` : '';
  confirm2('Delete "' + name + '"?', 'This brand will be permanently removed.' + warning, async () => {
    try {
      const res = await fetch(`${API_BASE}/products/brands/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const data = await res.json();
      if (!res.ok) { showToast(data.error || 'Failed to delete brand', 'error'); return; }
      showToast('"' + name + '" deleted' + (data.deletedProducts ? ` with ${data.deletedProducts} perfume${data.deletedProducts > 1 ? 's' : ''}` : ''));
      await loadProductsData();
      renderBrands();
    } catch (err) { showToast('Could not reach the server.', 'error'); }
  });
}

/* ── SIGNATURE SCENTS (homepage featured perfumes) ── */
function renderSignatureScents() {
  const all = Object.values(PRODUCTS);
  const featured = all.filter(p => p.isFeatured);
  const notFeatured = all.filter(p => !p.isFeatured);
  const html = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05);margin-bottom:1.5rem">
      <div class="admin-filter-bar" style="justify-content:space-between;flex-wrap:wrap;gap:.8rem">
        <span style="font-family:var(--sans);font-size:.72rem;color:var(--muted)">${featured.length} featured on homepage</span>
        <div style="display:flex;gap:.6rem;align-items:center;flex-wrap:wrap">
          <select id="ssAddSelect" style="font-family:var(--sans);font-size:.72rem;padding:.45rem .7rem;border:1px solid rgba(22,56,70,.18);background:var(--white);color:var(--navy);outline:none;cursor:pointer">
            <option value="">${notFeatured.length ? 'Feature an existing perfume…' : 'All perfumes are already featured'}</option>
            ${notFeatured.map(p => `<option value="${p.id}">${esc(p.name)} — ${esc(getBrandName(p.brand))}</option>`).join('')}
          </select>
          <button class="btn btn-outline btn-sm" onclick="addToSignatureScents()">+ Feature Existing</button>
          <button class="btn btn-gold btn-sm" onclick="openSignatureScentForm()">+ Add New Perfume</button>
        </div>
      </div>
      <table class="data-table">
        <thead><tr><th style="width:60px">Photo</th><th>Perfume</th><th>Brand</th><th>Badge</th><th>Actions</th></tr></thead>
        <tbody>${renderSignatureScentRows(featured)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}
function renderSignatureScentRows(prods) {
  if (!prods.length) return `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--muted)">No perfumes featured on the homepage yet. Use the dropdown above to add one.</td></tr>`;
  return prods.map(p => {
    const thumb = p.image ? `<img src="${esc(p.image)}" style="width:100%;height:100%;object-fit:contain" onerror="this.style.display='none';this.nextSibling.style.display='flex'">` : '';
    const fallback = `<span style="${p.image ? 'display:none;' : ''}width:100%;height:100%;align-items:center;justify-content:center;font-size:1.4rem;display:flex">${getBrandEmoji(p.brand)}</span>`;
    return `<tr>
      <td><div style="width:48px;height:56px;overflow:hidden;background:var(--bg)">${thumb}${fallback}</div></td>
      <td style="font-weight:400;font-size:.85rem;color:var(--navy)">${esc(p.name)}</td>
      <td style="font-size:.78rem">${getBrandEmoji(p.brand)} ${esc(getBrandName(p.brand))}</td>
      <td>
        <select style="font-family:var(--sans);font-size:.72rem;padding:.4rem .6rem;border:1px solid rgba(22,56,70,.18);background:var(--white);color:var(--navy);outline:none;cursor:pointer" onchange="setSignatureScentBadge('${p.id}',this.value)">
          <option value="" ${!p.manualBadge ? 'selected' : ''}>None</option>
          <option value="Bestseller" ${p.manualBadge === 'Bestseller' ? 'selected' : ''}>Bestseller</option>
          <option value="New Arrival" ${p.manualBadge === 'New Arrival' ? 'selected' : ''}>New Arrival</option>
        </select>
      </td>
      <td>
        <button class="btn btn-danger btn-sm" onclick="removeFromSignatureScents('${p.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Remove
        </button>
      </td>
    </tr>`;
  }).join('');
}

async function updateProductFields(id, fields) {
  const res = await fetch(`${API_BASE}/products/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    body: JSON.stringify(fields),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update product');
  return data.product;
}

async function addToSignatureScents() {
  const sel = document.getElementById('ssAddSelect');
  const id = sel.value;
  if (!id) return;
  const p = PRODUCTS[id];
  try {
    await updateProductFields(id, { is_featured: true });
    showToast(`"${p?.name || id}" added to Signature Scents`, 'success');
    await loadProductsData();
    renderSignatureScents();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

async function removeFromSignatureScents(id) {
  const p = PRODUCTS[id];
  try {
    await updateProductFields(id, { is_featured: false });
    showToast(`"${p?.name || id}" removed from Signature Scents`);
    await loadProductsData();
    renderSignatureScents();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

async function setSignatureScentBadge(id, badge) {
  const badgeClass = badge === 'Bestseller' ? 'badge-best' : badge === 'New Arrival' ? 'badge-new' : '';
  try {
    await updateProductFields(id, { badge, badge_class: badgeClass });
    await loadProductsData();
    renderSignatureScents();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

/* Same background swatches as the homepage cards (css/landing.css
   .type-bestseller-bg / .type-new-bg), so the admin preview matches
   what the visitor will actually see. */
const SIGNATURE_TYPE_GRADIENTS = {
  '': 'linear-gradient(145deg,#e5e5e5,#cfcfcf,#b8b8b8)',
  'Bestseller': 'linear-gradient(145deg,#f5ede0,#ead5b5,#d4b888)',
  'New Arrival': 'linear-gradient(145deg,#e8eff4,#d0dde8,#b8ccda)',
};

function updateSignatureScentTypePreview() {
  const type = document.getElementById('ssType').value;
  document.getElementById('ssTypeSwatch').style.background = SIGNATURE_TYPE_GRADIENTS[type] || SIGNATURE_TYPE_GRADIENTS[''];
}

function previewSignatureScentPhotoUrl() {
  const url = document.getElementById('ssPhoto').value.trim();
  const img = document.getElementById('ssPhotoPreviewImg');
  const ph = document.getElementById('ssPhotoPlaceholder');
  if (url) { img.src = url; img.style.display = 'block'; ph.style.display = 'none'; img.onerror = () => { img.style.display = 'none'; ph.style.display = 'flex'; }; }
  else { img.style.display = 'none'; ph.style.display = 'flex'; }
}
async function handleSignatureScentPhotoUpload(input) {
  if (!input.files || !input.files[0]) return;
  try {
    const d = await compressImage(input.files[0], 800, 0.8);
    document.getElementById('ssPhoto').value = d;
    const img = document.getElementById('ssPhotoPreviewImg');
    img.src = d; img.style.display = 'block'; document.getElementById('ssPhotoPlaceholder').style.display = 'none';
  } catch (err) {
    showToast(err.message || 'Could not read that image', 'error');
  } finally {
    input.value = '';
  }
}

function openSignatureScentForm() {
  document.getElementById('ssError').style.display = 'none';
  ['ssName', 'ssDesc', 'ssPhoto', 'ssPrice'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('ssGender').value = 'Men';
  document.getElementById('ssType').value = '';
  document.getElementById('ssInspired').value = 'false';
  updateSignatureScentTypePreview();
  document.getElementById('ssPhotoPreviewImg').style.display = 'none';
  document.getElementById('ssPhotoPlaceholder').style.display = 'flex';
  const brandSel = document.getElementById('ssBrand');
  brandSel.innerHTML = '<option value="">Select brand…</option>' +
    Object.values(BRANDS).map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
  brandSel.value = '';
  document.getElementById('signatureScentFormOverlay').classList.add('open');
}
function closeSignatureScentForm() { document.getElementById('signatureScentFormOverlay').classList.remove('open'); }

async function saveSignatureScentForm() {
  const errEl = document.getElementById('ssError'); errEl.style.display = 'none';
  const name = document.getElementById('ssName').value.trim();
  const brand = document.getElementById('ssBrand').value;
  const gender = document.getElementById('ssGender').value;
  const priceStr = document.getElementById('ssPrice').value.trim();
  const shortDesc = document.getElementById('ssDesc').value.trim();
  const photo = document.getElementById('ssPhoto').value.trim();
  const type = document.getElementById('ssType').value;
  const inspired = document.getElementById('ssInspired').value === 'true';

  if (!name) { errEl.textContent = 'Perfume name is required'; errEl.style.display = 'block'; return; }
  if (!brand) { errEl.textContent = 'Please select a brand'; errEl.style.display = 'block'; return; }
  if (!shortDesc) { errEl.textContent = 'Short description is required'; errEl.style.display = 'block'; return; }
  if (!priceStr || isNaN(parseFloat(priceStr))) { errEl.textContent = 'Please enter a valid price'; errEl.style.display = 'block'; return; }

  const badgeClass = type === 'Bestseller' ? 'badge-best' : type === 'New Arrival' ? 'badge-new' : '';
  const body = {
    id: slugify(name), name, brand_id: brand, gender,
    short_desc: shortDesc, full_desc: shortDesc,
    badge: type, badge_class: badgeClass,
    in_stock: true, image_url: photo || null, is_featured: true, is_inspired: inspired,
    price_cents: Math.round(parseFloat(priceStr) * 100),
  };

  try {
    const res = await fetch(`${API_BASE}/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.error || 'Failed to save perfume'; errEl.style.display = 'block'; return; }

    showToast('"' + name + '" added to Signature Scents!', 'success');
    closeSignatureScentForm();
    await loadProductsData();
    renderSignatureScents();
  } catch (err) {
    errEl.textContent = 'Could not reach the server.'; errEl.style.display = 'block';
  }
}

/* ── CUSTOMER REVIEWS ── */
let reviewsCache = [];
async function loadReviewsData() {
  reviewsCache = await Reviews.fetchAll();
  return reviewsCache;
}
function renderReviews() {
  const html = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05)">
      <div class="admin-filter-bar" style="justify-content:space-between">
        <span style="font-family:var(--sans);font-size:.72rem;color:var(--muted)">${reviewsCache.length} reviews</span>
        <button class="btn btn-gold btn-sm" onclick="openReviewForm()">+ Add Review</button>
      </div>
      <table class="data-table">
        <thead><tr><th>Author</th><th>Stars</th><th>Review</th><th>Product</th><th>Actions</th></tr></thead>
        <tbody>${renderReviewRows(reviewsCache)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}
function renderReviewRows(reviews) {
  if (!reviews.length) return `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--muted)">No reviews left.</td></tr>`;
  return reviews.map(r => `<tr>
    <td><div style="font-size:.8rem;color:var(--navy)">${esc(r.author_name)}</div>${r.author_location ? `<div style="font-size:.68rem;color:var(--muted)">${esc(r.author_location)}</div>` : ''}</td>
    <td style="font-size:.75rem;color:var(--gold)">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</td>
    <td style="font-size:.75rem;color:var(--muted);max-width:320px">${esc((r.review_text || '').slice(0, 110))}${(r.review_text || '').length > 110 ? '…' : ''}</td>
    <td style="font-size:.72rem;color:var(--muted)">${esc(r.product_label || '—')}</td>
    <td>
      <button class="btn btn-danger btn-sm" onclick="deleteReview('${r.id}')">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Del
      </button>
    </td>
  </tr>`).join('');
}
function deleteReview(id) {
  const r = reviewsCache.find(x => x.id === id);
  confirm2('Delete this review?', `The testimonial from ${r?.author_name || 'this customer'} will be permanently removed from the homepage.`, async () => {
    try {
      await Reviews.deleteReview(id, getToken());
      showToast('Review deleted');
      await loadReviewsData();
      renderReviews();
    } catch (err) { showToast(err.message || 'Failed to delete review', 'error'); }
  });
}

function openReviewForm() {
  document.getElementById('rfError').style.display = 'none';
  document.getElementById('rfStars').value = '5';
  document.getElementById('rfName').value = '';
  document.getElementById('rfLocation').value = '';
  document.getElementById('rfProduct').value = '';
  document.getElementById('rfText').value = '';
  const brandSel = document.getElementById('rfBrand');
  brandSel.innerHTML = '<option value="">Select brand…</option>' +
    Object.values(BRANDS).map(b => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('');
  brandSel.value = '';
  document.getElementById('reviewFormOverlay').classList.add('open');
}
function closeReviewForm() { document.getElementById('reviewFormOverlay').classList.remove('open'); }

async function saveReviewForm() {
  const errEl = document.getElementById('rfError'); errEl.style.display = 'none';
  const stars = Number(document.getElementById('rfStars').value);
  const author_name = document.getElementById('rfName').value.trim();
  const author_location = document.getElementById('rfLocation').value.trim();
  const perfumeName = document.getElementById('rfProduct').value.trim();
  const brandName = document.getElementById('rfBrand').value;
  const review_text = document.getElementById('rfText').value.trim();

  if (!author_name) { errEl.textContent = 'Name is required'; errEl.style.display = 'block'; return; }
  if (!perfumeName) { errEl.textContent = 'Perfume name is required'; errEl.style.display = 'block'; return; }
  if (!review_text) { errEl.textContent = 'Review text is required'; errEl.style.display = 'block'; return; }

  const product_label = brandName ? `${perfumeName} · ${brandName}` : perfumeName;

  try {
    await Reviews.submitReview({ stars, review_text, author_name, product_label, author_location });
    showToast('Review added!', 'success');
    closeReviewForm();
    await loadReviewsData();
    renderReviews();
  } catch (err) {
    errEl.textContent = err.message || 'Could not reach the server.'; errEl.style.display = 'block';
  }
}

/* ── CUSTOMER MESSAGES (from the "Send us a Message" contact form) ── */
function renderMessages() {
  if (messagesLoadError) {
    document.getElementById('dashContent').innerHTML = `
      <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05);padding:3rem;text-align:center">
        <p style="font-family:var(--sans);font-size:.85rem;color:var(--danger);margin-bottom:1rem">Could not load messages: ${esc(messagesLoadError)}</p>
        <button class="btn btn-outline btn-sm" onclick="switchView('messages')">Retry</button>
      </div>`;
    return;
  }
  const html = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05)">
      <div class="admin-filter-bar">
        <span style="font-family:var(--sans);font-size:.72rem;color:var(--muted)">${messagesCache.length} message${messagesCache.length === 1 ? '' : 's'}</span>
      </div>
      <table class="data-table">
        <thead><tr><th>From</th><th>Type</th><th>Message</th><th>Received</th><th>Actions</th></tr></thead>
        <tbody>${renderMessageRows(messagesCache)}</tbody>
      </table>
    </div>`;
  document.getElementById('dashContent').innerHTML = html;
}
function messageDate(iso) {
  try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}
function renderMessageRows(msgs) {
  if (!msgs.length) return `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--muted)">No messages yet.</td></tr>`;
  return msgs.map(m => {
    const waDigits = (m.phone || '').replace(/[^\d]/g, '');
    const emailSubject = encodeURIComponent('Re: Your message to Abs Fragrances');
    const emailBody = encodeURIComponent(`Hi ${m.name},\n\n`);
    return `<tr>
      <td>
        <div style="font-size:.82rem;color:var(--navy)">${esc(m.name)}</div>
        <div style="font-size:.68rem;color:var(--muted)">${esc(m.email)}</div>
        ${m.phone ? `<div style="font-size:.68rem;color:var(--muted)">${esc(m.phone)}</div>` : ''}
      </td>
      <td style="font-size:.72rem;color:var(--muted)">${esc(m.inquiry_type || '—')}</td>
      <td style="font-size:.75rem;color:var(--muted);max-width:320px">${esc((m.message_text || '').slice(0, 140))}${(m.message_text || '').length > 140 ? '…' : ''}</td>
      <td style="font-size:.72rem;color:var(--muted);white-space:nowrap">${messageDate(m.created_at)}</td>
      <td><div style="display:flex;gap:.4rem;flex-wrap:wrap">
        <a class="btn btn-outline btn-sm" href="mailto:${esc(m.email)}?subject=${emailSubject}&body=${emailBody}" title="Reply by email">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16v16H4z"/><path d="M22 6l-10 7L2 6"/></svg>Email
        </a>
        ${waDigits ? `<a class="btn btn-outline btn-sm" href="https://wa.me/${waDigits}" target="_blank" title="Reply on WhatsApp">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/></svg>WhatsApp
        </a>` : ''}
        <button class="btn btn-danger btn-sm" onclick="deleteMessageRow('${m.id}')">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>Del
        </button>
      </div></td>
    </tr>`;
  }).join('');
}
function deleteMessageRow(id) {
  const m = messagesCache.find(x => x.id === id);
  confirm2('Delete this message?', `The message from ${m?.name || 'this customer'} will be permanently removed.`, async () => {
    try {
      await Messages.deleteMessage(id, getToken());
      showToast('Message deleted');
      await loadMessagesData();
      renderMessages();
    } catch (err) { showToast(err.message || 'Failed to delete message', 'error'); }
  });
}

/* ── ADMIN PROFILE ── */
function renderProfile() {
  const s = getSession() || {};
  const initials = (s.name || 'A').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  document.getElementById('dashContent').innerHTML = `
    <div class="profile-card">
      <div class="profile-avatar-row">
        <div class="profile-avatar-big">${initials}</div>
        <div>
          <div style="font-family:var(--serif);font-size:1.4rem;color:var(--navy)">${esc(s.name || 'Admin')}</div>
          <div style="font-family:var(--sans);font-size:.75rem;color:var(--muted);margin-top:.25rem">${esc(s.email || '')}</div>
          <div style="font-family:var(--sans);font-size:.65rem;letter-spacing:.15em;text-transform:uppercase;color:var(--gold);margin-top:.4rem">Admin Account</div>
        </div>
      </div>
      <div class="profile-form">
        <div style="font-family:var(--sans);font-size:.6rem;font-weight:500;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)">Account Details</div>
        <div class="form-group">
          <label class="form-label">Full Name</label>
          <input class="form-input" id="pfName" value="${esc(s.name || '')}"/>
        </div>
        <div class="form-group">
          <label class="form-label">Email Address</label>
          <input class="form-input" id="pfEmail" type="email" value="${esc(s.email || '')}"/>
        </div>
        <div class="form-group">
          <label class="form-label">Phone Number</label>
          <input class="form-input" id="pfPhone" type="tel" placeholder="+96170123456" value="${esc(s.phone || '')}"/>
          <span class="form-hint">Optional. With country code.</span>
        </div>
        <div class="profile-form-divider"></div>
        <div style="font-family:var(--sans);font-size:.6rem;font-weight:500;letter-spacing:.2em;text-transform:uppercase;color:var(--muted)">Change Password</div>
        <div class="form-group">
          <label class="form-label">Current Password</label>
          <input class="form-input" id="pfCurrent" type="password" placeholder="••••••••" autocomplete="current-password"/>
        </div>
        <div class="form-group">
          <label class="form-label">New Password</label>
          <input class="form-input" id="pfPassword" type="password" placeholder="At least 8 characters" autocomplete="new-password"/>
          <span class="form-hint">Leave the password fields blank to keep your current password.</span>
        </div>
        <div class="form-group">
          <label class="form-label">Repeat New Password</label>
          <input class="form-input" id="pfPassword2" type="password" placeholder="••••••••" autocomplete="new-password"/>
        </div>
        <div id="pfError" style="color:var(--danger);font-family:var(--sans);font-size:.78rem;display:none"></div>
        <div class="profile-actions">
          <button class="btn btn-gold" id="pfSaveBtn" onclick="saveProfile()">Save Changes</button>
        </div>
      </div>
    </div>`;
}

async function saveProfile() {
  const name = document.getElementById('pfName').value.trim();
  const email = document.getElementById('pfEmail').value.trim();
  const phone = document.getElementById('pfPhone').value.trim();
  const current = document.getElementById('pfCurrent').value;
  const password = document.getElementById('pfPassword').value;
  const password2 = document.getElementById('pfPassword2').value;
  const errEl = document.getElementById('pfError');
  const btn = document.getElementById('pfSaveBtn');
  const fail = (m) => { errEl.textContent = m; errEl.style.display = 'block'; };
  errEl.style.display = 'none';

  if (!name || !email) return fail('Name and email are required.');
  if (password || password2 || current) {
    if (!current) return fail('Enter your current password to change it.');
    if (password.length < 8) return fail('New password must be at least 8 characters.');
    if (password !== password2) return fail('The two new passwords do not match.');
  }

  btn.disabled = true; btn.textContent = 'Saving...';
  const result = await updateProfile({
    name, email,
    phone: phone || undefined,
    password: password || undefined,
    current_password: current || undefined,
  });
  btn.disabled = false; btn.textContent = 'Save Changes';

  if (!result.ok) return fail(result.error);

  document.getElementById('sidebarName').textContent = result.user.name;
  document.getElementById('sidebarEmail').textContent = result.user.email;
  document.getElementById('sidebarInitials').textContent = result.user.name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  showToast('Profile updated!', 'success');
  renderProfile();
}

/* ── MANAGE ADMINS ── */
let adminsCache = [];

// Small modal form. onSubmit(values) returns an error message (dialog stays open) or null (success → closes).
function adminDialog({ title, note, fields, submitLabel, danger, onSubmit }) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(13,34,48,.7);z-index:6000;display:flex;align-items:center;justify-content:center;padding:1rem';
    const inputs = fields.map(f => `
      <div class="form-group">
        <label class="form-label">${esc(f.label)}</label>
        <input class="form-input" name="${f.name}" type="${f.type || 'text'}" placeholder="${esc(f.placeholder || '')}" autocomplete="${f.autocomplete || 'off'}" ${f.optional ? '' : 'required'}/>
        ${f.hint ? `<span class="form-hint">${esc(f.hint)}</span>` : ''}
      </div>`).join('');
    ov.innerHTML = `
      <form style="background:var(--white);border:1px solid rgba(196,162,112,.25);box-shadow:var(--shadow-lg);padding:1.8rem;width:100%;max-width:400px;max-height:90vh;overflow-y:auto;box-sizing:border-box;display:flex;flex-direction:column;gap:.9rem">
        <h3 style="margin:0;font-family:var(--serif);font-weight:400;font-size:1.3rem;color:var(--navy)">${esc(title)}</h3>
        ${note ? `<p style="margin:0;font-family:var(--sans);font-size:.8rem;color:var(--muted);line-height:1.5">${esc(note)}</p>` : ''}
        ${inputs}
        <div data-err style="color:var(--danger);font-family:var(--sans);font-size:.78rem;display:none"></div>
        <div style="display:flex;gap:.6rem;justify-content:flex-end">
          <button type="button" class="btn btn-outline btn-sm" data-cancel>Cancel</button>
          <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-gold'} btn-sm">${esc(submitLabel || 'Confirm')}</button>
        </div>
      </form>`;
    document.body.appendChild(ov);
    const form = ov.querySelector('form');
    const errEl = form.querySelector('[data-err]');
    const submitBtn = form.querySelector('button[type=submit]');
    const close = (result) => { ov.remove(); resolve(result); };
    form.querySelector('[data-cancel]').onclick = () => close(false);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(false); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      submitBtn.disabled = true;
      const err = await onSubmit(Object.fromEntries(new FormData(form)));
      if (err) { errEl.textContent = err; errEl.style.display = 'block'; submitBtn.disabled = false; return; }
      close(true);
    });
    form.querySelector('input').focus();
  });
}

async function renderAdmins(token) {
  const box = document.getElementById('dashContent');
  const r = await authApi('GET', '/admins');
  if (token !== undefined && token !== viewToken) return;
  if (!r.ok) {
    box.innerHTML = `<div style="padding:3rem;color:var(--danger);font-family:var(--sans);font-size:.85rem">${esc(r.error)}</div>`;
    return;
  }
  adminsCache = r.data.admins || [];
  const me = (getSession() || {}).id;
  const rows = adminsCache.map(a => `
    <tr>
      <td>${esc(a.name)}${a.id === me ? ' <span style="font-size:.6rem;letter-spacing:.1em;text-transform:uppercase;color:var(--gold);margin-left:.4rem">You</span>' : ''}</td>
      <td>${esc(a.email)}</td>
      <td>${a.phone ? esc(a.phone) : '<span style="color:var(--muted)">—</span>'}</td>
      <td>${new Date(a.created_at).toLocaleDateString()}</td>
      <td>${a.id === me
        ? '<span style="font-size:.72rem;color:var(--muted)">Use Admin Profile</span>'
        : `<button class="btn btn-outline btn-sm" onclick="openAdminPasswordForm('${a.id}')">Reset Password</button>
           <button class="btn btn-danger btn-sm" onclick="removeAdmin('${a.id}')">Remove</button>`}</td>
    </tr>`).join('');
  box.innerHTML = `
    <div style="background:var(--white);box-shadow:0 1px 8px rgba(22,56,70,.05)">
      <div class="admin-filter-bar" style="justify-content:space-between">
        <span style="font-family:var(--sans);font-size:.72rem;color:var(--muted)">${adminsCache.length} admin${adminsCache.length === 1 ? '' : 's'}</span>
        <button class="btn btn-gold btn-sm" onclick="openAddAdminForm()">+ Add Admin</button>
      </div>
      <table class="data-table">
        <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Added</th><th>Actions</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function openAddAdminForm() {
  const done = await adminDialog({
    title: 'Add Admin',
    note: 'The new admin can log in right away. If they forget their password, a reset code is emailed to them.',
    submitLabel: 'Add Admin',
    fields: [
      { name: 'name', label: 'Full Name', autocomplete: 'off' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'phone', label: 'Phone Number (optional)', type: 'tel', placeholder: '+96170123456', hint: 'With country code.', optional: true },
      { name: 'password', label: 'Temporary Password', type: 'password', autocomplete: 'new-password', hint: 'At least 8 characters. They can change it from their profile.' },
      { name: 'current_password', label: 'Your Password', type: 'password', autocomplete: 'current-password', hint: 'Confirms it is really you.' },
    ],
    onSubmit: async (v) => {
      if (v.password.length < 8) return 'The temporary password must be at least 8 characters.';
      const r = await authApi('POST', '/admins', v);
      return r.ok ? null : r.error;
    },
  });
  if (done) { showToast('Admin added ✓', 'success'); renderAdmins(); }
}

async function removeAdmin(id) {
  const a = adminsCache.find(x => x.id === id);
  if (!a) return;
  const done = await adminDialog({
    title: 'Remove Admin',
    note: `Remove ${a.name} (${a.email})? They are logged out immediately and can no longer sign in.`,
    submitLabel: 'Remove',
    danger: true,
    fields: [{ name: 'current_password', label: 'Your Password', type: 'password', autocomplete: 'current-password' }],
    onSubmit: async (v) => {
      const r = await authApi('DELETE', `/admins/${id}`, { current_password: v.current_password });
      return r.ok ? null : r.error;
    },
  });
  if (done) { showToast('Admin removed', 'success'); renderAdmins(); }
}

async function openAdminPasswordForm(id) {
  const a = adminsCache.find(x => x.id === id);
  if (!a) return;
  const done = await adminDialog({
    title: 'Reset Password',
    note: `Set a new password for ${a.name}. They are logged out everywhere and must sign in with it.`,
    submitLabel: 'Set Password',
    fields: [
      { name: 'new_password', label: 'New Password', type: 'password', autocomplete: 'new-password', hint: 'At least 8 characters.' },
      { name: 'current_password', label: 'Your Password', type: 'password', autocomplete: 'current-password' },
    ],
    onSubmit: async (v) => {
      if (v.new_password.length < 8) return 'The new password must be at least 8 characters.';
      const r = await authApi('PUT', `/admins/${id}/password`, v);
      return r.ok ? null : r.error;
    },
  });
  if (done) showToast('Password changed ✓', 'success');
}

/* ── SOCIAL & CONTACT (WhatsApp number + social links, shown site-wide) ── */
let siteSettingsCache = {};
async function loadSiteSettingsData() {
  const res = await fetch(`${API_BASE}/settings`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch settings');
  siteSettingsCache = data.settings || {};
  return siteSettingsCache;
}
const SC_CHANNELS = [
  { id: 'ssgWhatsapp', field: 'whatsapp_number', icon: '💬', name: 'WhatsApp', color: '#25D366', digitsOnly: true, required: true,
    placeholder: 'e.g. 96178901234', hint: 'Digits only, with country code. Used for every WhatsApp link and button on the site.' },
  { id: 'ssgWishMoney', field: 'wish_money_number', icon: '💸', name: 'Wish Money', color: '#0d9488', digitsOnly: true,
    placeholder: 'e.g. 96178901234', hint: 'Shown to customers at checkout when they choose to pay with Wish Money.' },
  { id: 'ssgInstagram', field: 'instagram_url', icon: '📸', name: 'Instagram', color: '#C13584',
    placeholder: 'https://instagram.com/absfragrances', hint: 'Full profile URL.' },
  { id: 'ssgFacebook', field: 'facebook_url', icon: '📘', name: 'Facebook', color: '#1877F2',
    placeholder: 'https://facebook.com/absfragrances', hint: 'Leave blank to hide the Facebook icon/link site-wide.' },
  { id: 'ssgTiktok', field: 'tiktok_url', icon: '🎵', name: 'TikTok', color: '#FE2C55',
    placeholder: 'https://www.tiktok.com/@abs.fragrances', hint: 'Leave blank to hide the TikTok icon/link site-wide.' },
  { id: 'ssgEmail', field: 'email', icon: '✉️', name: 'Email', color: '#C4A270',
    placeholder: 'absfragrances@gmail.com', hint: 'Leave blank to hide the email icon/link site-wide.' },
];
// Store information shown on every perfume page (blank = hidden).
const STORE_INFO = [
  { id: 'ssiDelivery', field: 'delivery_info', label: '🚚 Delivery', placeholder: 'e.g. Delivery across Lebanon in 1–3 working days. $5 delivery fee.' },
  { id: 'ssiPayment', field: 'payment_info', label: '💳 Payment', placeholder: 'Leave blank to show: "Cash on delivery or Wish Money."' },
  { id: 'ssiReturns', field: 'returns_info', label: '↩︎ Returns & exchanges', placeholder: 'e.g. Unopened perfumes can be exchanged within 7 days of delivery.' },
  { id: 'ssiAuthenticity', field: 'authenticity_info', label: '✓ Authenticity', placeholder: 'e.g. All UAE brands are imported directly from authorised distributors.' },
];
function renderSiteSettings() {
  const s = siteSettingsCache;
  document.getElementById('dashContent').innerHTML = `
    <div class="sc-grid">
      ${SC_CHANNELS.map(ch => {
        const val = s[ch.field] || '';
        const isLive = !!val;
        return `
        <div class="sc-card" style="--sc-accent:${ch.color}">
          <div class="sc-card-head">
            <span class="sc-icon-circle">${ch.icon}</span>
            <span class="sc-name">${ch.name}</span>
            <span class="sc-status ${isLive ? 'live' : 'off'}">${isLive ? 'Live' : 'Not Set'}</span>
          </div>
          <input class="sc-input" id="${ch.id}" placeholder="${ch.placeholder}" value="${esc(val)}"/>
          ${ch.hint ? `<span class="sc-hint">${ch.hint}</span>` : ''}
        </div>`;
      }).join('')}
    </div>
    <div class="dash-form-section" style="margin-top:2rem">
      <h3 style="font-family:var(--serif);font-weight:400;font-size:1.3rem;margin-bottom:.4rem">Store Information</h3>
      <p style="font-family:var(--sans);font-size:.78rem;color:var(--muted);margin-bottom:1.4rem">Shown on every perfume page so customers know what to expect. Only write what the shop actually offers — blank sections are hidden.</p>
      ${STORE_INFO.map(f => `
        <div class="form-group"><label class="form-label" for="${f.id}">${f.label}</label>
          <textarea class="form-input" id="${f.id}" rows="2" maxlength="2000" placeholder="${esc(f.placeholder)}">${esc(s[f.field] || '')}</textarea></div>`).join('')}
    </div>
    <div class="dash-form-section" style="margin-top:2rem">
      <h3 style="font-family:var(--serif);font-weight:400;font-size:1.3rem;margin-bottom:.4rem">Gifts &amp; Returns</h3>
      <p style="font-family:var(--sans);font-size:.78rem;color:var(--muted);margin-bottom:1.4rem">Used at checkout and in customers' My Account page.</p>
      <div class="form-group"><label class="form-label" for="ssGiftWrap">Gift wrapping fee ($) — 0 means free</label>
        <input class="form-input" id="ssGiftWrap" type="number" min="0" max="1000" step="0.5" value="${((Number(s.gift_wrap_cents) || 0) / 100).toFixed(2)}"/></div>
      <div class="form-group"><label class="form-label" for="ssReturnDays">Return window (days after delivery) — 0 turns off online return requests</label>
        <input class="form-input" id="ssReturnDays" type="number" min="0" max="90" step="1" value="${s.return_days == null ? 7 : Number(s.return_days)}"/></div>
    </div>
    <div class="dash-form-section" style="margin-top:2rem">
      <h3 style="font-family:var(--serif);font-weight:400;font-size:1.3rem;margin-bottom:.4rem">Badges</h3>
      <p style="font-family:var(--sans);font-size:.78rem;color:var(--muted);margin-bottom:1.1rem">With automatic badges on, <b>Bestseller</b> goes to the 10 perfumes that sold the most in the last 90 days (cancelled and returned orders don't count), and <b>New Arrival</b> to perfumes added in the last 30 days. Until at least 3 perfumes have sold twice, your own Bestseller badges are kept. They also drive the home page "Best Sellers &amp; New Arrivals" section and the "Best Sellers" sort.</p>
      <label style="display:flex;gap:.6rem;align-items:center;font-family:var(--sans);font-size:.85rem;color:var(--navy);cursor:pointer">
        <input type="checkbox" id="ssAutoBadges" ${s.auto_badges === false ? '' : 'checked'} style="width:16px;height:16px;accent-color:var(--gold)"/>
        Set Bestseller and New Arrival badges automatically
      </label>
    </div>
    <div id="ssgError" style="color:var(--danger);font-family:var(--sans);font-size:.78rem;display:none;margin-bottom:1rem"></div>
    <div class="profile-actions">
      <button class="btn btn-gold" id="ssgSaveBtn" onclick="saveSiteSettingsForm()">Save Changes</button>
    </div>`;
}
async function saveSiteSettingsForm() {
  const errEl = document.getElementById('ssgError');
  const btn = document.getElementById('ssgSaveBtn');
  errEl.style.display = 'none';

  const payload = {};
  for (const ch of SC_CHANNELS) {
    let val = document.getElementById(ch.id).value.trim();
    if (ch.digitsOnly) val = val.replace(/\D/g, '');
    if (ch.required && !val) {
      errEl.textContent = `${ch.name} is required.`;
      errEl.style.display = 'block';
      return;
    }
    payload[ch.field] = val;
  }
  for (const f of STORE_INFO) payload[f.field] = document.getElementById(f.id).value.trim();
  const wrap = Number(document.getElementById('ssGiftWrap').value || 0);
  const days = Number(document.getElementById('ssReturnDays').value || 0);
  if (!(wrap >= 0 && wrap <= 1000)) { errEl.textContent = 'Gift wrapping fee must be between $0 and $1000.'; errEl.style.display = 'block'; return; }
  if (!Number.isInteger(days) || days < 0 || days > 90) { errEl.textContent = 'Return window must be a whole number of days, 0–90.'; errEl.style.display = 'block'; return; }
  payload.gift_wrap_cents = Math.round(wrap * 100);
  payload.return_days = days;
  payload.auto_badges = document.getElementById('ssAutoBadges').checked;

  btn.disabled = true; btn.textContent = 'Saving...';
  try {
    const res = await fetch(`${API_BASE}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) { errEl.textContent = data.error || 'Failed to save settings'; errEl.style.display = 'block'; return; }
    siteSettingsCache = data.settings;
    showToast('Settings updated!', 'success');
    renderSiteSettings();
  } catch (err) {
    errEl.textContent = 'Could not reach the server.'; errEl.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = 'Save Changes';
  }
}

/* ── VIEW ROUTER ── */
let currentView = 'overview';
let viewToken = 0; // bumped on every switchView call; a stale (superseded) call's render is dropped
const VIEW_TITLES = { overview: 'Dashboard', analytics: 'Analytics', orders: 'Orders', products: 'Manage Perfumes', addProduct: 'Add New Perfume', brands: 'Manage Brands', signatureScents: 'Signature Scents', seasons: 'Perfume Seasons', sales: 'Sales & Bundles', marketing: 'Email Campaigns', reviews: 'Customer Reviews', messages: 'Customer Messages', profile: 'Admin Profile', admins: 'Manage Admins', siteSettings: 'Social, Contact & Store Info' };
async function switchView(view) {
  const myToken = ++viewToken;
  currentView = view;
  document.querySelectorAll('.sidebar-link[data-view]').forEach(l => l.classList.toggle('active', l.dataset.view === view));
  document.getElementById('topbarTitle').textContent = VIEW_TITLES[view] || view;
  orderFilterStatus = ''; prodGenderFilter = ''; prodBrandFilterVal = ''; prodSearchVal = '';
  // Immediate feedback — matters most when the backend is slow to wake up (Render free tier).
  if (view !== 'profile') {
    document.getElementById('dashContent').innerHTML = '<div style="padding:4rem;text-align:center;color:var(--muted);font-family:var(--sans);font-size:.85rem">Loading…</div>';
  }

  if (view === 'overview') { await Promise.all([loadOrdersData(), loadProductsData(), loadMessagesData()]); if (myToken !== viewToken) return; renderOverview(); }
  else if (view === 'analytics') { await renderAnalyticsView(); }
  else if (view === 'orders') { await loadOrdersData(); if (myToken !== viewToken) return; renderOrders(); }
  else if (view === 'products') { await loadProductsData(); if (myToken !== viewToken) return; renderProducts(); }
  else if (view === 'addProduct') { await loadProductsData(); if (myToken !== viewToken) return; openProductForm(); switchView('products'); return; }
  else if (view === 'brands') { await loadProductsData(); if (myToken !== viewToken) return; renderBrands(); }
  else if (view === 'signatureScents') { await loadProductsData(); if (myToken !== viewToken) return; renderSignatureScents(); }
  else if (view === 'seasons') { await Promise.all([loadProductsData(), loadSeasonSuggestions()]); if (myToken !== viewToken) return; renderSeasonsView(); }
  else if (view === 'sales') { await loadProductsData(); if (myToken !== viewToken) return; await renderSalesView(); }
  else if (view === 'marketing') { await loadProductsData(); if (myToken !== viewToken) return; await renderMarketingView(); }
  else if (view === 'reviews') { await loadReviewsData(); if (myToken !== viewToken) return; renderReviews(); }
  else if (view === 'messages') { await loadMessagesData(); if (myToken !== viewToken) return; renderMessages(); }
  else if (view === 'profile') { renderProfile(); }
  else if (view === 'admins') { await renderAdmins(myToken); }
  else if (view === 'siteSettings') { await loadSiteSettingsData(); if (myToken !== viewToken) return; renderSiteSettings(); }
}

/* ── MOBILE SIDEBAR ── */
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('mobile-open');
  document.getElementById('sidebarOverlay').classList.toggle('show');
}

/* ── BOOT ── */
document.querySelectorAll('.sidebar-link[data-view]').forEach(l => l.addEventListener('click', () => switchView(l.dataset.view)));
switchView('overview');
/* ── Scent family suggestion (product form) ──
   Reads the notes typed in the form and proposes the strongest family, using the same
   rules as the storefront's quiz (js/scent-profile.js). The admin can still change it. */
function suggestFamilyFromNotes() {
  const hint = document.getElementById('fpFamilyHint');
  const notes = document.getElementById('fpNotes').value.split(',').map(n => n.trim()).filter(Boolean);
  if (typeof ScentProfile === 'undefined') { hint.textContent = 'Suggestions are not available — reload the page.'; return; }
  if (!notes.length) { hint.textContent = 'Add some fragrance notes first.'; return; }
  const fam = ScentProfile.suggestFamily(notes);
  if (!fam) { hint.textContent = "These notes don't point to a clear family — please choose one."; return; }
  document.getElementById('fpFamily').value = fam;
  hint.textContent = `Suggested “${fam}” from the notes. Change it if it doesn't fit.`;
}

/* ── PERFUME SEASONS (review + apply suggested seasons) ──
   Suggestions come from data/seasons.json: "web" = from fragrance sites / retailers (with a link),
   "notes" = worked out from the perfume's notes, "none" = needs a manual choice.
   Nothing is saved until the admin ticks perfumes and presses Apply. */
const SEASON_ORDER = ['Spring', 'Summer', 'Autumn', 'Winter'];
let seasonSug = null;            // id → { name, seasons, source, url, note }
let seasonPicks = {};            // id → Set of seasons chosen in this screen
let seasonSelected = new Set();  // ids ticked for saving
let seasonFilter = 'todo';
let seasonSearch = '';

async function loadSeasonSuggestions() {
  if (seasonSug) return;
  try {
    const r = await fetch('../data/seasons.json', { cache: 'no-store' });
    seasonSug = r.ok ? (await r.json()).items || {} : {};
  } catch { seasonSug = {}; }
}

function seasonRows() {
  // Every live perfume, with its suggestion when there is one.
  return Object.values(PRODUCTS).map(p => {
    const s = seasonSug[p.id] || { seasons: [], source: 'none', note: 'No suggestion yet — choose by hand' };
    if (!seasonPicks[p.id]) seasonPicks[p.id] = new Set((p.seasons && p.seasons.length) ? p.seasons : s.seasons);
    return { p, s, current: p.seasons || [] };
  });
}
const sameSeasons = (a, b) => a.length === b.size && a.every(x => b.has(x));

function renderSeasonsView() {
  const rows = seasonRows();
  const isSet = r => r.current.length > 0;
  const counts = {
    todo: rows.filter(r => !isSet(r)).length,
    web: rows.filter(r => !isSet(r) && r.s.source === 'web').length,
    notes: rows.filter(r => !isSet(r) && r.s.source === 'notes').length,
    none: rows.filter(r => !isSet(r) && r.s.source === 'none').length,
    set: rows.filter(isSet).length,
  };
  const FILTERS = [
    ['todo', 'Not set yet', counts.todo], ['web', 'From the web', counts.web], ['notes', 'From notes', counts.notes],
    ['none', 'Needs your choice', counts.none], ['set', 'Already set', counts.set], ['all', 'All', rows.length],
  ];
  const q = seasonSearch.toLowerCase();
  const shown = rows.filter(r => {
    if (q && !(r.p.name || '').toLowerCase().includes(q)) return false;
    if (seasonFilter === 'all') return true;
    if (seasonFilter === 'set') return isSet(r);
    if (isSet(r)) return false;
    return seasonFilter === 'todo' || r.s.source === seasonFilter;
  }).sort((a, b) => (a.p.name || '').localeCompare(b.p.name || ''));

  const sourceHTML = s => s.source === 'web'
    ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--gold)">Web source ↗</a>${s.note ? `<div style="font-size:.66rem;color:var(--muted);margin-top:.2rem">${esc(s.note)}</div>` : ''}`
    : s.source === 'notes'
      ? `<span style="color:var(--muted)">From its notes</span><div style="font-size:.66rem;color:var(--muted);margin-top:.2rem">${esc((s.note || '').replace(/^No reliable web source found; /, ''))}</div>`
      : `<span style="color:var(--danger)">Choose by hand</span>`;
  const chip = (id, season, on) => `<button type="button" onclick="toggleSeasonPick('${esc(id)}','${season}')" style="font-family:var(--sans);font-size:.66rem;padding:.25rem .55rem;margin:0 .25rem .25rem 0;cursor:pointer;border:1px solid ${on ? 'var(--gold)' : 'rgba(22,56,70,.15)'};background:${on ? 'rgba(196,162,112,.18)' : 'transparent'};color:var(--navy)" aria-pressed="${on}">${season}</button>`;

  document.getElementById('dashContent').innerHTML = `
    <div class="dash-form-section" style="margin-bottom:1.2rem">
      <p style="font-family:var(--sans);font-size:.8rem;color:var(--muted);line-height:1.6;margin:0">
        Suggested seasons for each perfume. <strong>From the web</strong> = taken from fragrance sites and retailers (open the link to check).
        <strong>From notes</strong> = worked out from the perfume's notes because no reliable source was found.
        Adjust the chips if needed, tick the perfumes you agree with, then press <strong>Save ticked</strong>.
        Seasons are used by the scent quiz, the gift finder and the perfume comparison.</p>
    </div>
    <div class="status-pipeline" style="margin-bottom:1rem">
      ${FILTERS.map(([k, label, n]) => `<div class="pipeline-step ${seasonFilter === k ? 'active-filter' : ''}" style="background:rgba(22,56,70,.05);color:var(--navy)" onclick="setSeasonFilter('${k}')"><span class="step-count">${n}</span>${label}</div>`).join('')}
    </div>
    <div class="filter-bar" style="margin-bottom:1rem;display:flex;gap:.6rem;flex-wrap:wrap;align-items:center">
      <div class="search-input-wrap"><input class="search-input" id="seasonSearchInput" placeholder="Search perfumes…" value="${esc(seasonSearch)}" oninput="seasonSearch=this.value;renderSeasonsView();document.getElementById('seasonSearchInput').focus()"/></div>
      <button class="btn btn-outline btn-sm" onclick="tickSeasonRows('shown')">Tick all shown</button>
      <button class="btn btn-outline btn-sm" onclick="tickSeasonRows('none')">Untick all</button>
      <button class="btn btn-gold btn-sm" id="seasonSaveBtn" onclick="saveTickedSeasons()" ${seasonSelected.size ? '' : 'disabled'}>Save ticked (${seasonSelected.size})</button>
      <span id="seasonProgress" style="font-family:var(--sans);font-size:.75rem;color:var(--muted)"></span>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th style="width:36px"></th><th>Perfume</th><th>Now</th><th>Seasons to save</th><th>Suggestion from</th></tr></thead>
        <tbody>${shown.length ? shown.map(r => {
          const picks = seasonPicks[r.p.id];
          const unchanged = sameSeasons(r.current, picks);
          return `<tr>
            <td><input type="checkbox" ${seasonSelected.has(r.p.id) ? 'checked' : ''} ${picks.size && !unchanged ? '' : 'disabled title="Nothing to save"'} onchange="toggleSeasonRow('${esc(r.p.id)}', this.checked)" style="width:16px;height:16px;accent-color:var(--gold)"/></td>
            <td style="max-width:260px"><div style="font-size:.8rem;color:var(--navy)">${esc(r.p.name)}</div><div style="font-size:.66rem;color:var(--muted)">${esc(getBrandName(r.p.brand))} · ${esc(r.p.gender)}</div></td>
            <td style="font-size:.72rem;color:${r.current.length ? 'var(--navy)' : 'var(--muted)'}">${r.current.length ? esc(r.current.join(', ')) : 'Not set'}</td>
            <td>${SEASON_ORDER.map(s => chip(r.p.id, s, picks.has(s))).join('')}</td>
            <td style="font-size:.72rem;max-width:240px">${sourceHTML(r.s)}</td>
          </tr>`;
        }).join('') : `<tr><td colspan="5" style="text-align:center;padding:2.5rem;color:var(--muted)">Nothing here.</td></tr>`}</tbody>
      </table>
    </div>`;
}
function setSeasonFilter(f) { seasonFilter = f; renderSeasonsView(); }
function toggleSeasonPick(id, season) {
  const set = seasonPicks[id];
  if (set.has(season)) set.delete(season); else set.add(season);
  const p = PRODUCTS[id];
  if (!set.size || sameSeasons(p.seasons || [], set)) seasonSelected.delete(id); else seasonSelected.add(id);
  renderSeasonsView();
}
function toggleSeasonRow(id, on) { if (on) seasonSelected.add(id); else seasonSelected.delete(id); renderSeasonsView(); }
function tickSeasonRows(which) {
  if (which === 'none') { seasonSelected.clear(); renderSeasonsView(); return; }
  document.querySelectorAll('#dashContent tbody input[type=checkbox]:not(:disabled)').forEach(cb => {
    const id = cb.getAttribute('onchange').match(/'([^']+)'/)[1];
    seasonSelected.add(id);
  });
  renderSeasonsView();
}
async function saveTickedSeasons() {
  const ids = [...seasonSelected];
  if (!ids.length) return;
  const btn = document.getElementById('seasonSaveBtn');
  const prog = document.getElementById('seasonProgress');
  btn.disabled = true;
  let ok = 0, failed = 0;
  for (const id of ids) {   // one at a time: gentle on the (free-tier) API
    prog.textContent = `Saving ${ok + failed + 1} of ${ids.length}…`;
    try {
      const seasons = SEASON_ORDER.filter(s => seasonPicks[id].has(s));
      const res = await fetch(`${API_BASE}/products/${encodeURIComponent(id)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
        body: JSON.stringify({ seasons }),
      });
      if (!res.ok) throw new Error();
      PRODUCTS[id].seasons = seasons;
      seasonSelected.delete(id);
      ok++;
    } catch { failed++; }
  }
  showToast(failed ? `${ok} saved, ${failed} failed — try again` : `Seasons saved for ${ok} perfume${ok === 1 ? '' : 's'} ✓`, failed ? 'error' : 'success');
  renderSeasonsView();
}
