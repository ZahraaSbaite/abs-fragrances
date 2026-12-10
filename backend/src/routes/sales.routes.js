const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { productCols, withImageUrls } = require('../imageUrls');
const { notifyChanges } = require('../notify');
const { applyAutoBadges } = require('../badges');
const { planFlashSale, endFlashSale, sweepFlashSales, flashSweep, ROUND_STEP } = require('../flashSales');

const router = express.Router();
router.use(requireSchema);

// GET /api/sales — public. Perfumes currently on sale (sale price set and lower than regular price).
router.get('/', flashSweep, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT ${productCols('p')}, b.name AS brand_name, b.logo AS brand_logo
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id
       WHERE p.sale_price_cents IS NOT NULL AND p.sale_price_cents < p.price_cents
       ORDER BY p.name`
    );
    res.json({ products: withImageUrls(await applyAutoBadges(result.rows), req) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch sales' });
  }
});

// PUT /api/sales — admin only. Sets sale prices in one go.
// body: { items: [{ product_id, sale_price_cents }] }  (sale_price_cents = null ends that sale)
// A price set here is an ordinary sale: it replaces a running flash sale on that perfume
// and stays on until the admin ends it.
router.put('/', requireAuth, requireAdmin, async (req, res) => {
  const items = req.body.items;
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  const client = await pool.connect();
  const changes = []; // before/after per perfume, for "now on sale" notifications after COMMIT
  try {
    await client.query('BEGIN');
    for (const { product_id, sale_price_cents } of items) {
      const cents = sale_price_cents == null ? null : Math.round(Number(sale_price_cents));
      if (cents !== null && (!Number.isFinite(cents) || cents < 0)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Invalid sale price for ${product_id}` });
      }
      const r = await client.query(
        `WITH old AS (SELECT sale_price_cents FROM products WHERE id = $2)
         UPDATE products SET sale_price_cents = $1,
           sale_ends_at = CASE WHEN sale_price_cents IS DISTINCT FROM $1::int THEN NULL ELSE sale_ends_at END
         WHERE id = $2 AND ($1::int IS NULL OR $1::int < price_cents)
         RETURNING id, in_stock, low_stock, price_cents, sale_price_cents, (SELECT sale_price_cents FROM old) AS was_sale`,
        [cents, product_id]
      );
      if (r.rows[0]) changes.push(r.rows[0]);
      if (!r.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: `Sale price must be lower than the regular price (${product_id})` });
      }
    }
    await client.query('COMMIT');
    for (const x of changes) {
      notifyChanges(x.id, { ...x, sale_price_cents: x.was_sale }, x);
    }
    res.json({ updated: items.length });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to save sales' });
  } finally {
    client.release();
  }
});

// DELETE /api/sales — admin only. Ends every sale at once, flash sales included.
router.delete('/', requireAuth, requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE flash_sales SET status = 'ended', ends_at = GREATEST(now(), starts_at + interval '1 second') WHERE status = 'live'`);
    const r = await client.query(
      'UPDATE products SET sale_price_cents = NULL, sale_ends_at = NULL WHERE sale_price_cents IS NOT NULL OR sale_ends_at IS NOT NULL');
    await client.query('COMMIT');
    res.json({ cleared: r.rowCount });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to clear sales' });
  } finally {
    client.release();
  }
});

/* ───────────── Timed flash sales (see src/flashSales.js) ───────────── */

const GENDERS = ['Men', 'Women', 'Unisex', 'Musk'];
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_DAYS = 60;

// Checks and normalises a flash sale from the admin form. Returns { error } or { fs }.
function readFlashSale(body) {
  const name = String(body.name || '').trim().slice(0, 80);
  if (!name) return { error: 'Give the flash sale a name, e.g. "Weekend Flash Sale".' };
  const percent = Number(body.percent);
  if (!Number.isFinite(percent) || percent < 1 || percent > 90) return { error: 'The discount must be between 1% and 90%.' };
  const round_mode = ROUND_STEP[body.round] ? body.round : 'cent';
  const gender = body.gender ? String(body.gender) : null;
  if (gender && !GENDERS.includes(gender)) return { error: 'Unknown gender filter.' };
  const brand_id = body.brand_id ? String(body.brand_id).slice(0, 80) : null;
  let product_ids = null;
  if (Array.isArray(body.product_ids) && body.product_ids.length) {
    product_ids = [...new Set(body.product_ids.filter(x => typeof x === 'string' && ID_RE.test(x)))].slice(0, 500);
    if (!product_ids.length) return { error: 'None of the chosen perfumes were recognised.' };
  }
  const now = Date.now();
  const start = body.starts_at ? new Date(body.starts_at) : new Date(now);
  const end = new Date(body.ends_at);
  if (Number.isNaN(start.getTime())) return { error: 'The start date is not valid.' };
  if (Number.isNaN(end.getTime())) return { error: 'Choose when the flash sale ends.' };
  const starts_at = start.getTime() < now ? new Date(now) : start; // "start now" / a time already passed
  if (end.getTime() <= starts_at.getTime() + 60 * 1000) return { error: 'The end must be later than the start.' };
  if (end.getTime() - starts_at.getTime() > MAX_DAYS * 86400000) return { error: `A flash sale can run for up to ${MAX_DAYS} days.` };
  return { fs: { name, percent, round_mode, gender, brand_id, product_ids, starts_at, ends_at: end } };
}

// GET /api/sales/flash — public. Running flash sales (with their end time) and ones starting in the next 7 days.
router.get('/flash', flashSweep, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT f.id, f.name, f.percent::float AS percent, f.starts_at, f.ends_at, f.status,
              (SELECT COUNT(*)::int FROM flash_sale_items i WHERE i.flash_sale_id = f.id) AS perfumes
         FROM flash_sales f
        WHERE (f.status = 'live' AND f.ends_at > now())
           OR (f.status = 'scheduled' AND f.starts_at < now() + interval '7 days')
        ORDER BY f.starts_at`);
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ live: r.rows.filter(x => x.status === 'live'), upcoming: r.rows.filter(x => x.status === 'scheduled') });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load flash sales' });
  }
});

// GET /api/sales/flash/all — admin: every flash sale, newest first.
router.get('/flash/all', requireAuth, requireAdmin, flashSweep, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT f.*, f.percent::float AS percent,
              (SELECT COUNT(*)::int FROM flash_sale_items i WHERE i.flash_sale_id = f.id) AS perfumes
         FROM flash_sales f ORDER BY (f.status IN ('live', 'scheduled')) DESC, f.starts_at DESC LIMIT 60`);
    res.set('Cache-Control', 'no-store');
    res.json({ flash_sales: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load flash sales' });
  }
});

// POST /api/sales/flash — admin: schedule a flash sale.
// body: { name, percent, starts_at? (ISO; empty = now), ends_at, gender?, brand_id?, product_ids?, round?, dry_run? }
// dry_run → how many perfumes it would change at today's prices.
router.post('/flash', requireAuth, requireAdmin, async (req, res) => {
  const { error, fs } = readFlashSale(req.body || {});
  if (error) return res.status(400).json({ error });
  try {
    const { matched, plan, skipped } = await planFlashSale(pool, fs);
    if (req.body.dry_run === true) {
      return res.json({ matched, count: plan.length, skipped,
        sample: plan.slice(0, 8).map(p => ({ id: p.id, name: p.name, price_cents: p.price_cents, sale_price_cents: p.sale_price_cents })) });
    }
    if (!matched) return res.status(400).json({ error: 'No perfumes match this choice.' });
    const r = await pool.query(
      `INSERT INTO flash_sales (name, percent, round_mode, gender, brand_id, product_ids, starts_at, ends_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [fs.name, fs.percent, fs.round_mode, fs.gender, fs.brand_id, fs.product_ids, fs.starts_at, fs.ends_at, req.user.id]);
    await sweepFlashSales({ force: true }); // starts it right away if the start time has come
    const saved = (await pool.query(
      `SELECT f.*, f.percent::float AS percent, (SELECT COUNT(*)::int FROM flash_sale_items i WHERE i.flash_sale_id = f.id) AS perfumes
         FROM flash_sales f WHERE id = $1`, [r.rows[0].id])).rows[0];
    res.status(201).json({ flash_sale: saved });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the flash sale' });
  }
});

// POST /api/sales/flash/:id/end — admin: end a running flash sale now, or cancel a scheduled one.
router.post('/flash/:id/end', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    const fs = (await pool.query('SELECT status FROM flash_sales WHERE id = $1', [id])).rows[0];
    if (!fs) return res.status(404).json({ error: 'Flash sale not found' });
    if (fs.status === 'scheduled') {
      await pool.query(`UPDATE flash_sales SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled'`, [id]);
      return res.json({ status: 'cancelled' });
    }
    if (fs.status === 'live') {
      const restored = await endFlashSale(id, { early: true });
      return res.json({ status: 'ended', restored });
    }
    res.status(409).json({ error: 'This flash sale has already finished.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not end the flash sale' });
  }
});

// DELETE /api/sales/flash/:id — admin: remove a finished or cancelled flash sale from the list.
router.delete('/flash/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  try {
    const r = await pool.query(`DELETE FROM flash_sales WHERE id = $1 AND status IN ('ended', 'cancelled') RETURNING id`, [id]);
    if (!r.rows[0]) return res.status(409).json({ error: 'Only finished or cancelled flash sales can be removed. End it first.' });
    res.json({ deleted: id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not remove the flash sale' });
  }
});

module.exports = router;
