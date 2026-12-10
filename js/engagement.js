/**
 * ABS FRAGRANCES — engagement.js
 * Wishlist ("Saved"), Recently viewed, and "You may also like".
 * Kept in this browser's localStorage, so it works without an account. When a customer
 * is signed in (js/auth.js), both lists are also saved to their account and merged
 * on every page load, so they follow the customer to other devices.
 * Load after auth.js, products.js and main.js.
 */

const WISHLIST_KEY = 'abs_wishlist';
const RECENT_KEY = 'abs_recent';
const RECENT_MAX = 12;

function readIdList(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}
function writeIdList(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage full / blocked */ }
}

/* ─── Wishlist ─── */
function getWishlist() { return readIdList(WISHLIST_KEY); }
function isWishlisted(id) { return getWishlist().includes(id); }

function toggleWishlist(id) {
  const list = getWishlist();
  const i = list.indexOf(id);
  const adding = i === -1;
  if (adding) list.unshift(id); else list.splice(i, 1);
  writeIdList(WISHLIST_KEY, list);
  pushListToAccount('wishlist');
  syncWishlistUI();
  const p = PRODUCTS[id];
  if (typeof showToast === 'function') {
    showToast(adding ? `${p ? p.name : 'Perfume'} saved ♥` : `Removed from saved`, adding ? 'success' : '');
  }
  document.dispatchEvent(new CustomEvent('wishlist:updated'));
}

const HEART_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';

// Heart button. `extraClass` picks the look (card corner vs. modal button).
function wishHeartHTML(id, extraClass = 'wish-btn') {
  const on = isWishlisted(id);
  return `<button type="button" class="${extraClass}${on ? ' on' : ''}" data-wish="${escapeAttr(id)}"
    aria-pressed="${on}" aria-label="${on ? 'Remove from saved' : 'Save perfume'}" title="${on ? 'Saved' : 'Save'}"
    onclick="event.stopPropagation();toggleWishlist(this.dataset.wish)">${HEART_SVG}</button>`;
}

// Refresh every heart on the page + the navbar count, without re-rendering cards.
function syncWishlistUI() {
  const list = getWishlist();
  const saved = new Set(list);
  document.querySelectorAll('[data-wish]').forEach(btn => {
    const on = saved.has(btn.dataset.wish);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on);
    btn.setAttribute('aria-label', on ? 'Remove from saved' : 'Save perfume');
    btn.title = on ? 'Saved' : 'Save';
  });
  // Only count perfumes that still exist (once the catalog is known).
  const known = Object.keys(PRODUCTS).length ? list.filter(id => PRODUCTS[id]).length : list.length;
  document.querySelectorAll('[data-wish-count]').forEach(b => {
    b.textContent = known;
    b.style.display = known > 0 ? 'flex' : 'none';
  });
}

/* ─── Recently viewed ─── */
function getRecentlyViewed() { return readIdList(RECENT_KEY); }

function recordProductView(id) {
  const list = getRecentlyViewed().filter(x => x !== id);
  list.unshift(id);
  writeIdList(RECENT_KEY, list.slice(0, RECENT_MAX));
  pushListToAccount('recent');
  renderRecentlyViewed();
}

function clearRecentlyViewed() {
  writeIdList(RECENT_KEY, []);
  pushListToAccount('recent');
  renderRecentlyViewed();
}

/* ─── Account sync (signed-in customers only) ─── */
const _listPushTimers = {};
function signedInCustomer() { return typeof getCustomer === 'function' ? getCustomer() : null; }

// Saves the local list to the account, debounced so quick taps send one request.
function pushListToAccount(kind) {
  if (!signedInCustomer()) return;
  clearTimeout(_listPushTimers[kind]);
  _listPushTimers[kind] = setTimeout(() => {
    const ids = kind === 'wishlist' ? getWishlist() : getRecentlyViewed();
    customerApi('PUT', `/account/lists/${kind}`, { product_ids: ids });
  }, 700);
}

// On page load / sign-in: merge this browser's lists with the account's (this browser's
// entries first), keep the result locally and save it back if anything was added.
let _listsPulled = false;
async function pullListsFromAccount() {
  if (_listsPulled || !signedInCustomer()) return;
  _listsPulled = true;
  const r = await customerApi('GET', '/account/lists');
  if (!r.ok) { _listsPulled = false; return; }
  const merge = (local, remote, max) => [...new Set([...local, ...(remote || [])])].slice(0, max);
  const wish = merge(getWishlist(), r.data.wishlist, 200);
  const recent = merge(getRecentlyViewed(), r.data.recent, RECENT_MAX);
  writeIdList(WISHLIST_KEY, wish);
  writeIdList(RECENT_KEY, recent);
  if (wish.length !== (r.data.wishlist || []).length || wish.some((id, i) => id !== r.data.wishlist[i])) pushListToAccount('wishlist');
  if (recent.length !== (r.data.recent || []).length || recent.some((id, i) => id !== r.data.recent[i])) pushListToAccount('recent');
  syncWishlistUI();
  renderRecentlyViewed();
  document.dispatchEvent(new CustomEvent('wishlist:updated'));
}

// Signing out on a shared device shouldn't leave that person's saved perfumes behind.
function clearLocalLists() {
  writeIdList(WISHLIST_KEY, []);
  writeIdList(RECENT_KEY, []);
  _listsPulled = false;
  syncWishlistUI();
  renderRecentlyViewed();
  document.dispatchEvent(new CustomEvent('wishlist:updated'));
}

// Small card used by both "Recently viewed" and "You may also like".
// `why`: optional short reason it's suggested. (Call it as p => miniCardHTML(p) from .map,
// or the array index would be passed as `why`.)
function miniCardHTML(p, why = '') {
  const visual = productVisualHTML(p, 'font-size:2rem', 'width:100%;height:100%;object-fit:contain');
  return `
    <div class="mini-card" role="button" tabindex="0" data-product="${escapeAttr(p.id)}"
      onclick="openProductModal(this.dataset.product)"
      onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openProductModal(this.dataset.product)}">
      <div class="mini-card-img ${genderBgClass(p.gender)}">${visual}${p.stock === false ? '<span class="mini-card-flag">Sold out</span>' : ''}</div>
      <div class="mini-card-brand">${escapeHtml(getBrandName(p.brand))}</div>
      <div class="mini-card-name">${escapeHtml(p.name)}</div>
      <div class="mini-card-price">${priceHTML(p)}</div>
      ${typeof why === 'string' && why ? `<div class="mini-card-why">${escapeHtml(why)}</div>` : ''}
    </div>`;
}

function renderRecentlyViewed() {
  const sec = document.getElementById('recentlyViewed');
  const row = document.getElementById('recentRow');
  if (!sec || !row) return;
  const items = getRecentlyViewed().map(id => PRODUCTS[id]).filter(Boolean).slice(0, 8);
  sec.hidden = items.length === 0;
  row.innerHTML = items.map(p => miniCardHTML(p)).join('');
}

/* ─── Back-in-stock alert ("Notify me") ─── */
// Shown under the disabled Add to Cart button of an out-of-stock perfume.
function restockFormHTML(p) {
  const c = typeof getCustomer === 'function' ? getCustomer() : null;
  return `
    <form class="restock-form" data-product="${escapeAttr(p.id)}" onsubmit="submitRestockForm(event)">
      <div class="restock-title">Email me when it's back</div>
      <div class="restock-row">
        <label class="sr-only" for="restock-${escapeAttr(p.id)}">Your email</label>
        <input id="restock-${escapeAttr(p.id)}" type="email" name="email" required maxlength="160" autocomplete="email"
          placeholder="your@email.com" value="${escapeAttr((c && c.email) || '')}" />
        <button type="submit" class="btn btn-outline">Notify me</button>
      </div>
      <p class="restock-msg" role="status" hidden></p>
    </form>`;
}

async function submitRestockForm(e) {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('button');
  const msg = form.querySelector('.restock-msg');
  btn.disabled = true;
  const r = await customerApi('POST', `/products/${encodeURIComponent(form.dataset.product)}/notify`, { email: form.email.value.trim() });
  btn.disabled = false;
  msg.hidden = false;
  msg.classList.toggle('error', !r.ok);
  msg.textContent = r.ok ? (r.data.message || "Done — we'll email you when it's back.") : r.error;
  if (r.ok) form.querySelector('.restock-row').hidden = true;
}

/* ─── You may also like ─── */
// Uses the scent-profile engine (js/scent-profile.js) when the page loads it: shared
// notes, scent character and price, each with a reason. Older fallback below otherwise.
function getRelatedWithReasons(id, limit = 3) {
  const base = PRODUCTS[id];
  if (!base) return [];
  if (typeof ScentProfile !== 'undefined') return ScentProfile.similar(base, { limit });
  return getRelatedProducts(id, limit).map(p => ({ p, reasons: [] }));
}

// Scores every other perfume by shared notes, then gender, brand and intensity.
// In-stock perfumes only; ties go to sale / featured perfumes.
function getRelatedProducts(id, limit = 3) {
  const base = PRODUCTS[id];
  if (!base) return [];
  const baseNotes = new Set((base.notes || []).map(n => normalizeSearch(n)));
  const scored = [];
  for (const p of Object.values(PRODUCTS)) {
    if (p.id === id || p.stock === false) continue;
    let s = 0;
    for (const n of p.notes || []) if (baseNotes.has(normalizeSearch(n))) s += 2;
    if (p.gender === base.gender) s += 3;
    else if (p.gender === 'Unisex' || base.gender === 'Unisex') s += 1;
    if (p.brand && p.brand === base.brand) s += 1;
    if (p.intensity && p.intensity === base.intensity) s += 0.5;
    if (p.onSale) s += 0.3;
    if (p.isFeatured) s += 0.2;
    if (s > 0) scored.push([s, p]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(x => x[1]);
}

function relatedProductsHTML(id) {
  const list = getRelatedWithReasons(id);
  if (!list.length) return '';
  return `
    <div class="modal-related">
      <div class="modal-notes-label">You may also like</div>
      <div class="related-row">${list.map(r => miniCardHTML(r.p, r.reasons[0] || '')).join('')}</div>
    </div>`;
}

/* ─── Init ─── */
document.addEventListener('DOMContentLoaded', () => {
  syncWishlistUI();
  renderRecentlyViewed();
  pullListsFromAccount();
});
document.addEventListener('customer:changed', () => { if (signedInCustomer()) pullListsFromAccount(); });
document.addEventListener('catalog:updated', () => {
  syncWishlistUI();
  renderRecentlyViewed();
});
// Keep other open tabs in step.
window.addEventListener('storage', e => {
  if (e.key === WISHLIST_KEY) { syncWishlistUI(); document.dispatchEvent(new CustomEvent('wishlist:updated')); }
  if (e.key === RECENT_KEY) renderRecentlyViewed();
});
