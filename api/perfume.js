/**
 * ABS FRAGRANCES — api/perfume.js (Vercel function)
 * Serves /perfume/<id> (see the rewrite in vercel.json). Every perfume used to get the
 * same static product.html, with the same title and description and no canonical link
 * until JavaScript ran, so Google saw ~300 identical pages ("Duplicate without
 * user-selected canonical"). This fills in each perfume's own title, description,
 * canonical link, social tags and Product data in the HTML itself, from data/catalog.json.
 * js/product-page.js still renders the page and refreshes everything from the live API.
 */
const fs = require('fs');
const path = require('path');

const SITE = 'https://www.abs-fragrances.com';
const ROOT = path.join(__dirname, '..');
const TEMPLATE = fs.readFileSync(path.join(ROOT, 'product.html'), 'utf8');

let catalog = null;
function findPerfume(id) {
  if (!catalog) {
    try { catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'catalog.json'), 'utf8')); }
    catch { catalog = { products: [], brands: [] }; }
  }
  return (catalog.products || []).find(p => String(p.id) === id) || null;
}

// The same perfume can be listed twice (same name and brand, two ids). Both pages then look
// identical to Google, so both point their canonical link at the oldest listing.
const sameKey = p => `${String(p.name || '').trim().toLowerCase()}|${String(p.brand_id || '').toLowerCase()}`;
function canonicalId(p) {
  const key = sameKey(p);
  const twins = (catalog.products || []).filter(x => sameKey(x) === key);
  twins.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))
    || String(a.id).localeCompare(String(b.id)));
  return twins.length ? twins[0].id : p.id;
}

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function absoluteImage(p) {
  const img = p.image_url || p.image;
  if (!img) return `${SITE}/images/logo.png`;
  try { return new URL(img, SITE + '/').href; } catch { return `${SITE}/images/logo.png`; }
}

function render(p) {
  const url = `${SITE}/perfume/${encodeURIComponent(canonicalId(p))}`;
  const brand = p.brand_name || '';
  const title = `${p.name}${brand ? ' by ' + brand : ''} — Abs Fragrances`;
  const notes = Array.isArray(p.notes) ? p.notes.slice(0, 4) : [];
  const desc = String(p.short_desc || p.full_desc || `${p.name} — ${p.gender || ''} fragrance`).slice(0, 155)
    + (notes.length ? ` Notes: ${notes.join(', ')}.` : '');
  const image = absoluteImage(p);
  const cents = p.sale_price_cents != null ? p.sale_price_cents : p.price_cents;
  const product = {
    '@context': 'https://schema.org', '@type': 'Product',
    name: p.name, sku: p.id, image,
    description: p.full_desc || p.short_desc || undefined,
    brand: brand ? { '@type': 'Brand', name: brand } : undefined,
    offers: cents != null ? {
      '@type': 'Offer', url, priceCurrency: 'USD', price: (cents / 100).toFixed(2),
      availability: p.in_stock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: 'Abs Fragrances' },
    } : undefined,
  };
  const ld = JSON.stringify(product).replace(/</g, '\\u003c');

  let html = TEMPLATE;
  const swap = (re, val) => { html = html.replace(re, val); };
  swap(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  swap(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(desc)}" />`);
  swap(/<meta property="og:type" content="[^"]*"\s*\/?>/, '<meta property="og:type" content="product" />');
  swap(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(title)}" />`);
  swap(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(desc)}" />`);
  swap(/<meta property="og:image" content="[^"]*"\s*\/?>/, `<meta property="og:image" content="${esc(image)}" />`);
  swap(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${esc(title)}" />`);
  swap(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${esc(desc)}" />`);
  swap(/<meta name="twitter:image" content="[^"]*"\s*\/?>/, `<meta name="twitter:image" content="${esc(image)}" />`);
  swap('</head>', `  <link rel="canonical" href="${esc(url)}" />\n  <meta property="og:url" content="${esc(url)}" />\n`
    + `  <script type="application/ld+json" id="pdpJsonLdStatic">${ld}</script>\n</head>`);
  return html;
}

module.exports = (req, res) => {
  const id = String((req.query && req.query.id) || '').trim();
  const p = id ? findPerfume(id) : null;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Cache at Vercel's edge; a new catalog snapshot ships with a new deploy anyway.
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  // A perfume not in the snapshot yet still gets the page; product-page.js loads it live.
  res.statusCode = 200;
  res.end(p ? render(p) : TEMPLATE);
};
