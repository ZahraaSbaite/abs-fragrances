
const GENDERS = ['Men', 'Women', 'Unisex', 'Musk'];
// The site's root folder, worked out from this script's own address (js/products.js), so
// saved data loads correctly from any page — including /perfume/<id> product pages.
const SITE_ROOT = new URL('..', (document.currentScript && document.currentScript.src) || location.href).href;

let BRANDS = {};
let PRODUCTS = {};
let BUNDLES = [];
let _productsPromise = null;

// GET an API path as JSON. If the server doesn't start answering within `timeout` ms the
// attempt is cut off and retried (a sleeping server gets ~a minute in total to wake up).
// Once it has answered, the body gets up to `bodyTimeout` ms — a big response on a slow
// connection must be allowed to finish, not be cut off and retried from scratch.
async function fetchJson(path, { timeout = 20000, bodyTimeout = 120000, retries = 2, fresh = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      // fresh: skip the browser's HTTP cache (the admin must see its own changes immediately)
      const r = await fetch(`${API_BASE}${path}`, { signal: ctrl.signal, cache: fresh ? 'no-store' : 'default' });
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), bodyTimeout);
      if (!r.ok) throw new Error(`${path} → ${r.status}`);
      return await r.json();
    } catch (err) {
      if (attempt >= retries) throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function formatPrice(cents) {
  if (cents == null) return 'On Request';
  return '$' + (cents / 100).toFixed(2);
}

function mapProduct(row) {
  // A flash sale carries its end time; once it has passed the sale is over even if this
  // copy of the catalog is older than that (the server puts the usual price back on time).
  const saleEndsAt = row.sale_ends_at || '';
  const saleLive = row.sale_price_cents != null && row.sale_price_cents < row.price_cents &&
    !(saleEndsAt && Date.parse(saleEndsAt) <= Date.now());
  // display_badge = what customers see (automatic Bestseller / New Arrival when that is on);
  // badge = the admin's own choice, which is what the edit forms show and save.
  const shownBadge = row.display_badge !== undefined ? row.display_badge : (row.badge || '');
  return {
    id: row.id, name: row.name, brand: row.brand_id,
    brandName: row.brand_name || (BRANDS[row.brand_id] && BRANDS[row.brand_id].name) || '',
    gender: row.gender, notes: row.notes || [],
    shortDesc: row.short_desc || '', fullDesc: row.full_desc || '',
    badge: shownBadge || '', badgeClass: (row.display_badge !== undefined ? row.display_badge_class : row.badge_class) || '',
    manualBadge: row.badge || '', manualBadgeClass: row.badge_class || '',
    bestRank: row.best_rank || null,
    priceCents: row.price_cents, regularPrice: formatPrice(row.price_cents),
    saleCents: saleLive ? row.sale_price_cents : null,
    onSale: saleLive,
    saleEndsAt: saleLive ? saleEndsAt : '',
    // finalCents / price = what the customer actually pays (sale price when on sale)
    finalCents: saleLive ? row.sale_price_cents : row.price_cents,
    price: formatPrice(saleLive ? row.sale_price_cents : row.price_cents),
    intensity: row.intensity || '', stock: row.in_stock !== false,
    lowStock: row.in_stock !== false && row.low_stock === true, // admin: "Only a few left"
    image: row.image_url || null, isFeatured: row.is_featured === true, isInspired: row.is_inspired === true,
    inspiredBy: (row.is_inspired === true && row.inspired_by) || '',
    family: row.family || '', occasions: row.occasions || [], seasons: row.seasons || [],
    createdAt: row.created_at || '',
  };
}

// ── Speed: the catalog is cached in localStorage so repeat visits (and moving between
// pages) render instantly, while a fresh copy is fetched in the background. The API lives
// on a free host that can take 30-60s to wake up, so we never make visitors wait on it
// when we already have a recent copy.
const CATALOG_CACHE_KEY = 'abs_catalog_v1';
const CATALOG_CACHE_MAX_AGE = 24 * 60 * 60 * 1000; // ignore caches older than a day

function readCatalogCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CATALOG_CACHE_KEY) || 'null');
    if (c && c.brands && c.products && Date.now() - c.t < CATALOG_CACHE_MAX_AGE) return c;
  } catch { /* ignore */ }
  return null;
}
function writeCatalogCache(data) {
  try { localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ ...data, t: Date.now() })); } catch { /* storage full/blocked */ }
}
function applyCatalog(c) {
  BRANDS = Object.fromEntries((c.brands || []).map(b => [b.id, b]));
  PRODUCTS = Object.fromEntries((c.products || []).map(p => [p.id, mapProduct(p)]));
  if (c.bundles) setBundles(c.bundles);
  document.dispatchEvent(new CustomEvent('catalog:updated'));
}

// Bundles load on their own, so products never wait on them. Pages that show bundles
// listen for this event and re-render whenever the list arrives or changes.
function setBundles(list) {
  BUNDLES = list || [];
  document.dispatchEvent(new CustomEvent('bundles:updated'));
}

async function fetchCatalog(fresh) {
  const [brandsData, productsData] = await Promise.all([fetchJson('/products/brands', { fresh }), fetchJson('/products', { fresh })]);
  return { brands: brandsData.brands || [], products: productsData.products || [] };
}

function initProducts(force) {
  if (_productsPromise && !force) return _productsPromise;

  const cached = force ? null : readCatalogCache();
  const refresh = fetchCatalog(force);
  const bundles = fetchJson('/bundles').then(d => d.bundles || [], () => null);

  // Save brands+products+bundles together once all have come back.
  Promise.all([refresh, bundles]).then(([fresh, b]) => {
    writeCatalogCache({ ...fresh, bundles: b || (cached && cached.bundles) || [] });
  }).catch(() => {});
  bundles.then(b => { if (b) setBundles(b); });

  if (cached) {
    // Instant render from cache; quietly update the globals for next time.
    applyCatalog(cached);
    setCatalogState('ready');
    refresh.then(applyCatalog).catch(err => console.warn('Background refresh failed:', err));
    _productsPromise = Promise.resolve(PRODUCTS);
    return _productsPromise;
  }

  // First visit (no cache): the home page ships a saved copy of the featured perfumes
  // (js/featured-snapshot.js) so "Our Signature Scents" shows before the API answers.
  if (window.FEATURED_SNAPSHOT) applyCatalog(window.FEATURED_SNAPSHOT);

  // The site also ships a saved copy of the whole catalog (data/catalog.json, refreshed by
  // the GitHub workflow). It is served by Vercel, so it arrives in well under a second even
  // while the API is still waking up. Whichever answers first is shown; the live API
  // always gets the last word.
  let live = false;
  // (force = the admin, who must always see live data — never the saved copy.)
  const snapshot = force ? Promise.resolve(false) : fetch(new URL('data/catalog.json', SITE_ROOT), { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null))
    .then(s => {
      if (s && !live && s.products && s.products.length) { applyCatalog(s); setCatalogState('ready'); return true; }
      return false;
    })
    .catch(() => false);

  _productsPromise = (async () => {
    try {
      const fresh = await Promise.race([refresh, snapshot.then(ok => (ok ? null : refresh))]);
      if (fresh) { live = true; applyCatalog(fresh); setCatalogState('ready'); }
      else refresh.then(f => { live = true; applyCatalog(f); }).catch(err => console.warn('Live catalog failed; showing saved copy:', err));
    } catch (err) {
      console.error('Failed to load products from API:', err);
      if (await snapshot) return PRODUCTS;
      if (!window.FEATURED_SNAPSHOT) { BRANDS = {}; PRODUCTS = {}; }
      setCatalogState('error');
    }
    return PRODUCTS;
  })();
  return _productsPromise;
}

// 'loading' until a catalog (saved or live) is shown, 'error' if none could be loaded.
// Pages use it to show a loading or "try again" state instead of "No perfumes found".
let CATALOG_STATE = 'loading';
function setCatalogState(s) {
  if (CATALOG_STATE === s) return;
  CATALOG_STATE = s;
  document.dispatchEvent(new CustomEvent('catalog:state', { detail: s }));
}
function retryCatalog() {
  setCatalogState('loading');
  return initProducts(true);
}

// Card grid placeholder while the catalog loads, or a retry message if it failed.
function catalogStatusHTML() {
  if (CATALOG_STATE === 'error') {
    return `<div class="catalog-status" role="alert">
      <div class="catalog-status-title">We couldn't load the perfumes</div>
      <p>Please check your connection and try again. You can also order on WhatsApp.</p>
      <button type="button" class="btn btn-gold" onclick="retryCatalog()">Try again</button>
    </div>`;
  }
  return `<div class="catalog-status catalog-status-loading" aria-live="polite">
      <span class="sr-only">Loading perfumes…</span>
      ${'<div class="skeleton-card" aria-hidden="true"><div></div><span></span><span></span></div>'.repeat(8)}
    </div>`;
}

// Link to a perfume's own page. Clean /perfume/<id> URLs on the live site (Vercel rewrites
// them to product.html); product.html?id=… anywhere else, e.g. a local test server.
function productUrl(id) {
  const live = /(^|\.)abs-fragrances\.com$|vercel\.app$/.test(location.hostname);
  return live ? `/perfume/${encodeURIComponent(id)}` : `product.html?id=${encodeURIComponent(id)}`;
}

// Discovery tags (same lists as the backend).
const FAMILIES = ['Woody', 'Floral', 'Oriental', 'Fresh', 'Gourmand', 'Citrus', 'Aquatic', 'Fruity', 'Spicy', 'Musky', 'Leather', 'Oud'];
const OCCASIONS = ['Everyday', 'Office', 'Evening', 'Special Occasion'];
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

// Start downloading right away instead of waiting for DOMContentLoaded.
// (Skipped on the admin dashboard, which manages its own loading.)
if (!location.pathname.includes('/admin/')) initProducts();

// Photo for a featured card: the copy saved in the site (fast, no API needed) while it
// is still the same photo as the live one; otherwise the live photo.
const _snapshotImages = Object.fromEntries(((window.FEATURED_SNAPSHOT || {}).products || [])
  .filter(p => p.image_v).map(p => [p.id, p]));
function featuredImage(p) {
  const s = _snapshotImages[p.id];
  if (s && p.image && (p.image === s.image_url || p.image.includes('v=' + s.image_v))) return s.image_url;
  return p.image;
}

function getAllProductsCatalog() { return PRODUCTS; }
function getBundles() { return BUNDLES; }
function getSaleProducts() { return Object.values(PRODUCTS).filter(p => p.onSale); }
// Price block: regular price struck through next to the sale price when on sale.
function priceHTML(p) {
  return p.onSale
    ? `<span class="price-old">${p.regularPrice}</span><span class="price-now">${p.price}</span>`
    : p.price;
}

/* ─── Flash sale countdowns ─── */
// "2d 4h", "3h 12m", "8m" — time left until `iso`. Empty once it has passed.
function timeLeftText(iso, withSeconds = false) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return '';
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  if (withSeconds) return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${s % 60}s` : `${m}m ${s % 60}s`;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}
// Small "Ends in 3h 12m" tag for a perfume in a flash sale (kept up to date by the ticker below).
function saleTimerHTML(p, cls = 'sale-timer') {
  if (!p.onSale || !p.saleEndsAt) return '';
  return `<span class="${cls}" data-ends="${p.saleEndsAt}">⏱ Ends in ${timeLeftText(p.saleEndsAt)}</span>`;
}
// One ticker for the whole page: updates every countdown; when one runs out, reloads the
// catalog so the perfume shows its usual price again.
setInterval(() => {
  let expired = false;
  document.querySelectorAll('[data-ends]').forEach(el => {
    const left = timeLeftText(el.dataset.ends, el.dataset.seconds === '1');
    if (left) el.textContent = (el.dataset.prefix || '⏱ Ends in ') + left;
    else { el.remove(); expired = true; }
  });
  // (initProducts re-renders the page through its catalog:updated event.)
  if (expired && !location.pathname.includes('/admin/')) initProducts(true).catch(() => {});
}, 1000);
function getProductsByGender(gender) {
  return Object.values(PRODUCTS).filter(p => p.gender?.toLowerCase() === gender.toLowerCase());
}
function getProductsByBrand(brandId) {
  return Object.values(PRODUCTS).filter(p => p.brand === brandId);
}
function getProductsByGenderAndBrand(gender, brandId) {
  return Object.values(PRODUCTS).filter(p =>
    p.gender.toLowerCase() === gender.toLowerCase() && p.brand === brandId);
}
// Lowercase, accents removed ("Érable" → "erable"), so searches forgive spelling details.
function normalizeSearch(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
// One matcher for every search box. Each word typed must appear somewhere in the perfume's
// name, brand, notes, gender, descriptions or the original it's inspired by — so
// "dior sauvage" finds the perfume whose "Inspired by" is "Dior Sauvage".
function productMatchesQuery(p, query) {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = normalizeSearch([
    p.name, p.brand && BRANDS[p.brand]?.name, p.brandName, (p.notes || []).join(' '),
    p.gender, p.shortDesc, p.fullDesc, p.inspiredBy,
  ].filter(Boolean).join(' '));
  return words.every(w => hay.includes(w));
}
// Ranked: name and "inspired by" hits come before matches buried in a description.
function searchProducts(query) {
  const all = Object.values(PRODUCTS);
  const q = normalizeSearch(query);
  if (!q) return all;
  const score = p => (normalizeSearch(p.name).includes(q) ? 3 : 0) + (normalizeSearch(p.inspiredBy).includes(q) ? 2 : 0) + (p.stock === false ? -1 : 0);
  return all.filter(p => productMatchesQuery(p, q)).sort((a, b) => score(b) - score(a));
}
