/**
 * Timed flash sales — they start and end by themselves.
 *
 * A flash sale is "X% off these perfumes from <start> to <end>". When it starts, each
 * covered perfume gets the flash price in sale_price_cents and the end time in
 * sale_ends_at; the sale price it had before is remembered in flash_sale_items and put
 * back when the flash sale ends. Ordinary sales (sale_ends_at NULL) are never touched by
 * the timer: they stay on until the admin ends them.
 *
 * Rules:
 *  - A perfume already cheaper than the flash price keeps its own price (skipped).
 *  - A perfume can be in one running flash sale at a time (later ones skip it).
 *  - If the admin changes a perfume's sale price by hand while a flash sale runs, the
 *    manual price wins and the end of the flash sale leaves it alone.
 *
 * The timer: sweepFlashSales() runs every minute (server.js) and also, at most every
 * 15 seconds, before product, sale and checkout requests — so after the free server has
 * been asleep, the first visitor already gets the right prices.
 */
const { pool } = require('./db');
const { notifyChanges } = require('./notify');

const ROUND_STEP = { cent: 1, half: 50, dollar: 100 };
const SWEEP_GAP_MS = 15000;

// Flash price for a regular price: percent off, rounded, always below the regular price.
function flashPrice(priceCents, percent, roundMode) {
  const step = ROUND_STEP[roundMode] || 1;
  let c = Math.round((priceCents * (1 - percent / 100)) / step) * step;
  if (c >= priceCents) c = Math.floor((priceCents - 1) / step) * step;
  return c > 0 ? c : null;
}

/**
 * Which perfumes a flash sale would change right now, and to what price.
 * fs: { percent, round_mode, gender, brand_id, product_ids }
 * Returns { matched, plan: [{ id, name, price_cents, prev_sale_cents, sale_price_cents, in_stock, low_stock }],
 *           skipped: { cheaper, other_flash } }
 */
async function planFlashSale(db, fs, { lock = false } = {}) {
  const where = []; const params = [];
  if (fs.gender) { params.push(fs.gender); where.push(`gender = $${params.length}`); }
  if (fs.brand_id) { params.push(fs.brand_id); where.push(`brand_id = $${params.length}`); }
  if (Array.isArray(fs.product_ids) && fs.product_ids.length) { params.push(fs.product_ids); where.push(`id = ANY($${params.length}::text[])`); }
  const rows = (await db.query(
    `SELECT id, name, price_cents, sale_price_cents, sale_ends_at, in_stock, low_stock FROM products
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY name ${lock ? 'FOR UPDATE' : ''}`, params)).rows;
  const plan = []; const skipped = { cheaper: 0, other_flash: 0 };
  for (const p of rows) {
    if (!(p.price_cents > 0)) continue;
    const price = flashPrice(p.price_cents, Number(fs.percent), fs.round_mode);
    if (price == null) continue;
    if (p.sale_ends_at) { skipped.other_flash++; continue; }
    const current = p.sale_price_cents != null && p.sale_price_cents < p.price_cents ? p.sale_price_cents : null;
    if (current != null && current <= price) { skipped.cheaper++; continue; }
    plan.push({ id: p.id, name: p.name, price_cents: p.price_cents, prev_sale_cents: current, sale_price_cents: price,
      in_stock: p.in_stock, low_stock: p.low_stock });
  }
  return { matched: rows.length, plan, skipped };
}

async function startFlashSale(id) {
  const client = await pool.connect();
  let started = [];
  try {
    await client.query('BEGIN');
    const fs = (await client.query(
      `SELECT * FROM flash_sales WHERE id = $1 AND status = 'scheduled' FOR UPDATE SKIP LOCKED`, [id])).rows[0];
    if (!fs) { await client.query('ROLLBACK'); return; }
    if (new Date(fs.ends_at) <= new Date()) {
      // The whole window passed while nothing was running — record it, change no prices.
      await client.query(`UPDATE flash_sales SET status = 'ended' WHERE id = $1`, [id]);
      await client.query('COMMIT');
      return;
    }
    const { plan } = await planFlashSale(client, fs, { lock: true });
    for (const it of plan) {
      await client.query('UPDATE products SET sale_price_cents = $1, sale_ends_at = $2 WHERE id = $3',
        [it.sale_price_cents, fs.ends_at, it.id]);
      await client.query(
        `INSERT INTO flash_sale_items (flash_sale_id, product_id, sale_price_cents, prev_sale_cents)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [id, it.id, it.sale_price_cents, it.prev_sale_cents]);
    }
    await client.query(`UPDATE flash_sales SET status = 'live' WHERE id = $1`, [id]);
    await client.query('COMMIT');
    started = plan;
    console.log(`[flash] "${fs.name}" started on ${plan.length} perfumes`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  // "Now on sale" notifications for customers who saved these perfumes.
  for (const it of started) {
    const base = { in_stock: it.in_stock, low_stock: it.low_stock, price_cents: it.price_cents };
    notifyChanges(it.id, { ...base, sale_price_cents: it.prev_sale_cents }, { ...base, sale_price_cents: it.sale_price_cents });
  }
}

// Ends a running flash sale (on time, or early when `early`) and puts the old sale prices back.
async function endFlashSale(id, { early = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const fs = (await client.query(
      `SELECT * FROM flash_sales WHERE id = $1 AND status = 'live' FOR UPDATE SKIP LOCKED`, [id])).rows[0];
    if (!fs) { await client.query('ROLLBACK'); return 0; }
    // Only perfumes this sale still holds: sale_ends_at is cleared when the admin sets a
    // sale price by hand, and no other running flash sale has taken the perfume since.
    const r = await client.query(
      `UPDATE products p
         SET sale_price_cents = CASE WHEN i.prev_sale_cents < p.price_cents THEN i.prev_sale_cents ELSE NULL END,
             sale_ends_at = NULL
        FROM flash_sale_items i
       WHERE i.flash_sale_id = $1 AND p.id = i.product_id AND p.sale_ends_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM flash_sale_items j JOIN flash_sales f ON f.id = j.flash_sale_id
                          WHERE j.product_id = p.id AND f.status = 'live' AND f.id <> $1)`, [id]);
    await client.query(
      `UPDATE flash_sales SET status = 'ended', ends_at = CASE WHEN $2 THEN GREATEST(now(), starts_at + interval '1 second') ELSE ends_at END
       WHERE id = $1`, [id, early]);
    await client.query('COMMIT');
    console.log(`[flash] "${fs.name}" ended; ${r.rowCount} perfumes back to their usual price`);
    return r.rowCount;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function runSweep() {
  // End first, so a perfume freed by one sale can join the next one.
  const due = await pool.query(`SELECT id FROM flash_sales WHERE status = 'live' AND ends_at <= now() ORDER BY ends_at`);
  for (const { id } of due.rows) await endFlashSale(id);
  const next = await pool.query(`SELECT id FROM flash_sales WHERE status = 'scheduled' AND starts_at <= now() ORDER BY starts_at, id`);
  for (const { id } of next.rows) await startFlashSale(id);
}

let lastSweep = 0;
let running = null;
// Never throws. force = run now even if a sweep ran a moment ago.
function sweepFlashSales({ force = false } = {}) {
  if (running) return running;
  if (!force && Date.now() - lastSweep < SWEEP_GAP_MS) return Promise.resolve();
  lastSweep = Date.now();
  running = runSweep()
    .catch(err => console.error('[flash] sweep failed:', err.message))
    .finally(() => { running = null; });
  return running;
}

// Express middleware: make sure flash sales are up to date before answering.
function flashSweep(req, res, next) {
  sweepFlashSales().then(() => next(), () => next());
}

module.exports = { flashPrice, planFlashSale, startFlashSale, endFlashSale, sweepFlashSales, flashSweep, ROUND_STEP };
