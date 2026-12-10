const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth, optionalAuth, requireAdmin } = require('../middleware/auth');
const { notifyRestock } = require('../restockEmails');
const { imageCols, productCols, withImageUrls, sendImage, isOwnImageLink } = require('../imageUrls');

const router = express.Router();
router.use(requireSchema); // inspired_by column must exist before any product query

// "Inspired by" = the original perfume's name, e.g. "Dior Sauvage". Empty → NULL.
function cleanInspiredBy(v) {
  const s = typeof v === 'string' ? v.trim().slice(0, 120) : '';
  return s || null;
}

// Discovery tags. Anything outside these lists is dropped, so filters stay clean.
const FAMILIES = ['Woody', 'Floral', 'Oriental', 'Fresh', 'Gourmand', 'Citrus', 'Aquatic', 'Fruity', 'Spicy', 'Musky', 'Leather', 'Oud'];
const OCCASIONS = ['Everyday', 'Office', 'Evening', 'Special Occasion'];
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
const cleanFamily = v => (FAMILIES.includes(v) ? v : null);
const cleanTags = (v, allowed) => (Array.isArray(v) ? [...new Set(v.filter(x => allowed.includes(x)))] : []);
const CLEAN = {
  inspired_by: v => cleanInspiredBy(v),
  family: cleanFamily,
  occasions: v => cleanTags(v, OCCASIONS),
  seasons: v => cleanTags(v, SEASONS),
};

// GET /api/products — optional query filters: ?gender=Men&brand=rasasi&q=search
router.get('/', async (req, res) => {
  const { gender, brand, q } = req.query;
  const clauses = [];
  const params = [];

  if (gender) { params.push(gender); clauses.push(`gender = $${params.length}`); }
  if (brand) { params.push(brand); clauses.push(`brand_id = $${params.length}`); }
  if (q) {
    params.push(`%${q.toLowerCase()}%`);
    clauses.push(`(LOWER(name) LIKE $${params.length} OR LOWER(short_desc) LIKE $${params.length} OR LOWER(COALESCE(inspired_by, '')) LIKE $${params.length})`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  try {
    const result = await pool.query(
      `SELECT ${productCols('p')}, b.name AS brand_name, b.logo AS brand_logo
       FROM products p
       LEFT JOIN brands b ON b.id = p.brand_id
       ${where}
       ORDER BY p.name`,
      params
    );
    // Short cache so repeat visits / other pages don't re-hit the (sleepy) server.
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
    res.json({ products: withImageUrls(result.rows, req) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// GET /api/products/brands — list all brands (used for filter dropdowns)
router.get('/brands', async (req, res) => {
  try {
    // Logos stored as base64 are served from /brands/:id/logo instead of inlined in the list.
    const result = await pool.query(
      `SELECT id, name, logo, ${imageCols('logo_url', 'logo')} FROM brands ORDER BY name`
    );
    const base = `${req.protocol}://${req.get('host')}`;
    const brands = result.rows.map(({ logo_is_data, logo_v, ...b }) => {
      if (logo_is_data) b.logo_url = `${base}/api/products/brands/${encodeURIComponent(b.id)}/logo?v=${logo_v}`;
      return b;
    });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
    res.json({ brands });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch brands' });
  }
});

// GET /api/products/brands/:id/logo — brand logo as a real, long-cached image
router.get('/brands/:id/logo', async (req, res) => {
  try {
    const result = await pool.query('SELECT logo_url FROM brands WHERE id = $1', [req.params.id]);
    sendImage(res, result.rows[0] && result.rows[0].logo_url);
  } catch (err) {
    console.error(err);
    res.status(500).end();
  }
});

// POST /api/products/brands — admin only
router.post('/brands', requireAuth, requireAdmin, async (req, res) => {
  const { id, name, logo, logo_url } = req.body;
  if (!id || !name) return res.status(400).json({ error: 'id and name are required' });
  try {
    const result = await pool.query(
      'INSERT INTO brands (id, name, logo, logo_url) VALUES ($1,$2,$3,$4) RETURNING id, name',
      [id, name, logo || null, (!isOwnImageLink(logo_url) && logo_url) || null]
    );
    res.status(201).json({ brand: result.rows[0] });
  } catch (err) {
    console.error(err);
    if (err.code === '23505') return res.status(409).json({ error: 'A brand with this id already exists' });
    res.status(500).json({ error: 'Failed to create brand' });
  }
});

// PUT /api/products/brands/:id — admin only
router.put('/brands/:id', requireAuth, requireAdmin, async (req, res) => {
  const { name, logo, logo_url } = req.body;
  if (name === undefined && logo === undefined && logo_url === undefined) {
    return res.status(400).json({ error: 'No fields to update' });
  }
  const fields = [];
  const params = [];
  if (name !== undefined) { params.push(name); fields.push(`name = $${params.length}`); }
  if (logo !== undefined) { params.push(logo); fields.push(`logo = $${params.length}`); }
  if (logo_url !== undefined && !isOwnImageLink(logo_url)) { params.push(logo_url); fields.push(`logo_url = $${params.length}`); }
  params.push(req.params.id);
  try {
    const result = await pool.query(
      `UPDATE brands SET ${fields.join(', ')} WHERE id = $${params.length} RETURNING id, name`,
      params
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Brand not found' });
    res.json({ brand: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update brand' });
  }
});

// DELETE /api/products/brands/:id — admin only. Deletes the brand AND all its perfumes,
// in one transaction. Past orders are unaffected (order lines keep their own name/price);
// the perfumes drop out of any bundle they were in.
router.delete('/brands/:id', requireAuth, requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const products = await client.query('DELETE FROM products WHERE brand_id = $1 RETURNING id', [req.params.id]);
    const result = await client.query('DELETE FROM brands WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Brand not found' }); }
    await client.query('COMMIT');
    res.json({ deleted: req.params.id, deletedProducts: products.rowCount });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to delete brand' });
  } finally {
    client.release();
  }
});

// GET /api/products/:id/image — the photo as a real image, cached by the browser for a year
router.get('/:id/image', async (req, res) => {
  try {
    const result = await pool.query('SELECT image_url FROM products WHERE id = $1', [req.params.id]);
    sendImage(res, result.rows[0] && result.rows[0].image_url);
  } catch (err) {
    console.error(err);
    res.status(500).end();
  }
});

// GET /api/products/restock/waiting — admin: how many people wait for each out-of-stock perfume.
router.get('/restock/waiting', requireAuth, requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT product_id, COUNT(*)::int AS waiting FROM restock_requests
       WHERE notified_at IS NULL GROUP BY product_id`);
    res.json({ waiting: Object.fromEntries(r.rows.map(x => [x.product_id, x.waiting])) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load restock requests' });
  }
});

// POST /api/products/:id/notify — "email me when it's back". body: { email }
// A signed-in customer may omit the email; their account email is used.
const NOTIFY_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.post('/:id/notify', optionalAuth, async (req, res) => {
  const email = String(req.body.email || (req.user && req.user.email) || '').trim().toLowerCase();
  if (!NOTIFY_EMAIL_RE.test(email) || email.length > 160) return res.status(400).json({ error: 'Enter a valid email address.' });
  try {
    const p = await pool.query('SELECT name, in_stock FROM products WHERE id = $1', [req.params.id]);
    if (!p.rows[0]) return res.status(404).json({ error: 'Product not found' });
    if (p.rows[0].in_stock) return res.status(409).json({ error: `${p.rows[0].name} is in stock — you can order it now.` });
    await pool.query(
      `INSERT INTO restock_requests (product_id, email, user_id) VALUES ($1, $2, $3)
       ON CONFLICT (product_id, email) WHERE notified_at IS NULL DO NOTHING`,
      [req.params.id, email, req.user ? req.user.id : null]
    );
    res.status(201).json({ ok: true, message: `We'll email ${email} when ${p.rows[0].name} is back.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save your request' });
  }
});

// GET /api/products/:id
router.get('/:id', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${productCols('p')}, b.name AS brand_name, b.logo AS brand_logo
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id
       WHERE p.id = $1`,
      [req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Product not found' });
    res.json({ product: withImageUrls(result.rows, req)[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// POST /api/products — admin only
router.post('/', requireAuth, requireAdmin, async (req, res) => {
  const {
    id, name, brand_id, gender, notes, short_desc, full_desc,
    badge, badge_class, price_cents, intensity, in_stock, is_featured, is_inspired, inspired_by, family, occasions, seasons,
  } = req.body;
  const image_url = isOwnImageLink(req.body.image_url) ? null : req.body.image_url;

  if (!id || !name || !gender || price_cents == null) {
    return res.status(400).json({ error: 'id, name, gender, and price_cents are required' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO products
        (id, name, brand_id, gender, notes, short_desc, full_desc, badge, badge_class, price_cents, intensity, in_stock, image_url, is_featured, is_inspired, inspired_by, family, occasions, seasons)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING id`,
      [id, name, brand_id || null, gender, notes || [], short_desc || null, full_desc || null,
        badge || null, badge_class || null, price_cents, intensity || null, in_stock !== false, image_url || null,
        is_featured === true, is_inspired === true, cleanInspiredBy(inspired_by),
        cleanFamily(family), cleanTags(occasions, OCCASIONS), cleanTags(seasons, SEASONS)]
    );
    res.status(201).json({ product: { id: result.rows[0].id } });
  } catch (err) {
    console.error(err);
    if (err.code === '23505') return res.status(409).json({ error: 'A product with this id already exists' });
    res.status(500).json({ error: 'Failed to create product' });
  }
});

// PUT /api/products/:id — admin only (partial update)
router.put('/:id', requireAuth, requireAdmin, async (req, res) => {
  const fields = ['name', 'brand_id', 'gender', 'notes', 'short_desc', 'full_desc',
    'badge', 'badge_class', 'price_cents', 'sale_price_cents', 'intensity', 'in_stock', 'image_url', 'is_featured', 'is_inspired', 'inspired_by', 'family', 'occasions', 'seasons'];
  const updates = [];
  const params = [];

  for (const field of fields) {
    if (field === 'image_url' && isOwnImageLink(req.body[field])) continue; // photo unchanged
    if (req.body[field] !== undefined) {
      params.push(CLEAN[field] ? CLEAN[field](req.body[field]) : req.body[field]);
      updates.push(`${field} = $${params.length}`);
    }
  }
  if (!updates.length) return res.json({ product: { id: req.params.id } }); // nothing changed

  params.push(req.params.id);
  try {
    // The old stock flag is read in the same statement, so "back in stock" is detected reliably.
    const result = await pool.query(
      `WITH old AS (SELECT in_stock FROM products WHERE id = $${params.length})
       UPDATE products SET ${updates.join(', ')} WHERE id = $${params.length}
       RETURNING id, in_stock, (SELECT in_stock FROM old) AS was_in_stock`,
      params
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Product not found' });
    const row = result.rows[0];
    if (row.in_stock && row.was_in_stock === false) setImmediate(() => notifyRestock(row.id));
    res.json({ product: { id: row.id } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update product' });
  }
});

// DELETE /api/products/:id — admin only
router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM products WHERE id = $1 RETURNING id', [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Product not found' });
    res.json({ deleted: req.params.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete product' });
  }
});

module.exports = router;
