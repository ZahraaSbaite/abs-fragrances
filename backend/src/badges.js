/**
 * Automatic "Bestseller" and "New Arrival" badges (site_settings.auto_badges, on by default).
 *
 *  - Bestseller  = the BEST_MAX perfumes that sold the most units in the last BEST_DAYS days
 *                  (cancelled and returned orders don't count; at least BEST_MIN_UNITS sold).
 *                  Until at least BEST_MIN_PRODUCTS perfumes qualify there isn't enough data,
 *                  so the badges the admin set by hand are kept meanwhile.
 *  - New Arrival = perfumes added in the last NEW_DAYS days (newest NEW_MAX).
 *
 * The admin's own badge stays in `badge` (that is what the edit form saves). What
 * customers should see goes in `display_badge` / `display_badge_class`, plus `best_rank`
 * (1 = best seller) for the "Best Sellers" sort. A custom badge the admin typed (anything
 * other than Bestseller / New Arrival) always wins.
 * Never throws: if the numbers can't be loaded, products are shown with their manual badges.
 */
const { pool } = require('./db');

const BEST_DAYS = 90, BEST_MAX = 10, BEST_MIN_UNITS = 2, BEST_MIN_PRODUCTS = 3;
const NEW_DAYS = 30, NEW_MAX = 12;
const TTL_MS = 5 * 60 * 1000;
const AUTO_KINDS = { Bestseller: 'badge-best', 'New Arrival': 'badge-new' };

let cache = null;
let cachedAt = 0;
let loading = null;

async function loadBadgeData() {
  const s = await pool.query("SELECT auto_badges FROM site_settings WHERE id = 'main'");
  if (s.rows[0] && s.rows[0].auto_badges === false) return { on: false };
  const [best, fresh] = await Promise.all([
    pool.query(
      `SELECT oi.product_id, SUM(oi.quantity)::int AS units
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE oi.product_id IS NOT NULL AND o.status NOT IN ('Cancelled', 'Returned')
          AND o.placed_at >= now() - make_interval(days => $1)
        GROUP BY oi.product_id HAVING SUM(oi.quantity) >= $2
        ORDER BY units DESC, MAX(o.placed_at) DESC LIMIT $3`, [BEST_DAYS, BEST_MIN_UNITS, BEST_MAX]),
    pool.query(
      `SELECT id FROM products WHERE created_at >= now() - make_interval(days => $1)
        ORDER BY created_at DESC LIMIT $2`, [NEW_DAYS, NEW_MAX]),
  ]);
  return {
    on: true,
    bestReady: best.rows.length >= BEST_MIN_PRODUCTS,
    best: new Map(best.rows.map((r, i) => [r.product_id, i + 1])),
    fresh: new Set(fresh.rows.map(r => r.id)),
  };
}

async function getBadgeData() {
  if (cache && Date.now() - cachedAt < TTL_MS) return cache;
  if (!loading) {
    loading = loadBadgeData()
      .then(d => { cache = d; cachedAt = Date.now(); return d; })
      .catch(err => { console.error('[badges] could not load:', err.message); return cache || { on: false }; })
      .finally(() => { loading = null; });
  }
  return loading;
}

function invalidateBadges() { cachedAt = 0; }

// Adds display_badge / display_badge_class / best_rank to product rows (in place).
async function applyAutoBadges(rows) {
  const d = await getBadgeData();
  if (!d.on) return rows;
  for (const r of rows) {
    const manual = r.badge || '';
    const rank = d.bestReady ? d.best.get(r.id) : undefined;
    let shown = '';
    if (manual && !AUTO_KINDS[manual]) shown = manual;                 // custom badge: keep
    else if (rank) shown = 'Bestseller';
    else if (d.fresh.has(r.id)) shown = 'New Arrival';
    else if (manual === 'Bestseller' && !d.bestReady) shown = manual;   // not enough sales yet
    r.display_badge = shown;
    r.display_badge_class = shown === manual ? (r.badge_class || AUTO_KINDS[shown] || '') : (AUTO_KINDS[shown] || '');
    if (rank) r.best_rank = rank;
  }
  return rows;
}

module.exports = { applyAutoBadges, invalidateBadges, getBadgeData };
