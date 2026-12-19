// Saves the whole catalog (brands + perfumes, without photos) to data/catalog.json, so the
// shop pages can show perfumes in under a second even while the API is asleep on Render.
// Also rebuilds sitemap.xml with one entry per perfume page (/perfume/<id>) for Google.
// Output is sorted and has no timestamps, so the workflow commits only when something changed.
import { mkdir, writeFile } from 'node:fs/promises';

const API = 'https://abs-fragrances.onrender.com/api';
const SITE = 'https://www.abs-fragrances.com';

async function getJson(path) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(API + path, { signal: AbortSignal.timeout(90000) });
      if (!r.ok) throw new Error(`${path} → ${r.status}`);
      return await r.json();
    } catch (err) {
      if (i >= 3) throw err;
      await new Promise(res => setTimeout(res, 15000)); // server may still be waking up
    }
  }
}

const brands = (await getJson('/products/brands')).brands || [];
const products = (await getJson('/products')).products || [];
// Never replace a good snapshot with an empty one (e.g. a database hiccup).
if (!products.length) { console.log('No perfumes returned — leaving the snapshot as it is.'); process.exit(0); }

const byId = (a, b) => String(a.id).localeCompare(String(b.id));
await mkdir('data', { recursive: true });
await writeFile('data/catalog.json', JSON.stringify({ brands: [...brands].sort(byId), products: [...products].sort(byId) }) + '\n');

// A perfume listed twice (same name and brand) goes in the sitemap once, as its oldest
// listing; the newer page points its canonical link there (api/perfume.js, product-page.js).
const sameKey = p => `${String(p.name || '').trim().toLowerCase()}|${String(p.brand_id || '').toLowerCase()}`;
const oldestFirst = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || byId(a, b);
const firstOfEach = new Map();
for (const p of [...products].sort(oldestFirst)) if (!firstOfEach.has(sameKey(p))) firstOfEach.set(sameKey(p), p);
const sitemapProducts = [...firstOfEach.values()];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pages = [
  ['/', 'weekly', '1.0'], ['/all-perfumes.html', 'weekly', '0.9'], ['/categories.html', 'weekly', '0.8'],
  ['/about.html', 'monthly', '0.6'], ['/contact.html', 'monthly', '0.6'], ['/track-order.html', 'yearly', '0.3'], ['/discover.html', 'monthly', '0.7'],
  ...[...sitemapProducts].sort(byId).map(p => [`/perfume/${encodeURIComponent(p.id)}`, 'weekly', '0.7']),
];
await writeFile('sitemap.xml',
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  pages.map(([loc, freq, pri]) => `  <url>\n    <loc>${esc(SITE + loc)}</loc>\n    <changefreq>${freq}</changefreq>\n    <priority>${pri}</priority>\n  </url>\n`).join('') +
  '</urlset>\n');
console.log(`Saved ${products.length} perfumes and ${pages.length} sitemap entries.`);
