/**
 * In-site notifications for signed-in customers about perfumes they want:
 *   - 'sale'      the perfume went on sale (or its sale price dropped further)
 *   - 'low_stock' the admin marked it "Only a few left"
 *   - 'restock'   it is back in stock
 * "Want" = the perfume is in the customer's saved list (wishlist, kept on the account),
 * or — for restock — they asked "email me when it's back" while signed in.
 * The same news for the same perfume is not repeated within REPEAT_DAYS.
 * Never throws: a notification problem must never break saving a perfume.
 */
const { pool } = require('./db');

const REPEAT_DAYS = 3;
const money = c => '$' + (c / 100).toFixed(2);

function messageFor(kind, p) {
  if (kind === 'sale') {
    return `${p.name} is on sale: now ${money(p.sale_price_cents)} (was ${money(p.price_cents)}).`;
  }
  if (kind === 'low_stock') return `Only a few left of ${p.name} — order soon if you want it.`;
  return `${p.name} is back in stock.`;
}

async function notifyInterested(productId, kind) {
  try {
    const p = (await pool.query(
      'SELECT id, name, price_cents, sale_price_cents, in_stock, low_stock FROM products WHERE id = $1', [productId])).rows[0];
    if (!p) return 0;
    // Only announce what is actually true now.
    if (kind === 'sale' && !(p.sale_price_cents != null && p.sale_price_cents < p.price_cents)) return 0;
    if (kind === 'low_stock' && !(p.in_stock && p.low_stock)) return 0;
    if (kind === 'restock' && !p.in_stock) return 0;

    const extra = kind === 'restock'
      ? `UNION SELECT user_id FROM restock_requests WHERE product_id = $1 AND user_id IS NOT NULL`
      : '';
    const r = await pool.query(
      `INSERT INTO notifications (user_id, product_id, kind, message)
       SELECT u.user_id, $1, $2, $3
       FROM (SELECT user_id FROM user_lists WHERE kind = 'wishlist' AND $1 = ANY(product_ids) ${extra}) u
       JOIN users ON users.id = u.user_id
       WHERE NOT EXISTS (
         SELECT 1 FROM notifications n
         WHERE n.user_id = u.user_id AND n.product_id = $1 AND n.kind = $2
           AND n.created_at > now() - make_interval(days => $4))
       RETURNING id`,
      [productId, kind, messageFor(kind, p), REPEAT_DAYS]
    );
    return r.rowCount;
  } catch (err) {
    console.error('[notify] failed:', err.message);
    return 0;
  }
}

// Compares a perfume before/after a save and sends whatever news applies.
// before/after: { in_stock, low_stock, price_cents, sale_price_cents }
function notifyChanges(productId, before, after) {
  if (!before || !after) return;
  const onSale = x => x.sale_price_cents != null && x.sale_price_cents < x.price_cents;
  const jobs = [];
  if (after.in_stock && before.in_stock === false) jobs.push('restock');
  else if (after.in_stock && after.low_stock && !before.low_stock) jobs.push('low_stock');
  if (onSale(after) && (!onSale(before) || after.sale_price_cents < before.sale_price_cents)) jobs.push('sale');
  for (const kind of jobs) setImmediate(() => notifyInterested(productId, kind));
}

module.exports = { notifyInterested, notifyChanges };
