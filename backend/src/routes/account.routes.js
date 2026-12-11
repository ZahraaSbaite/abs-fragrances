/**
 * Customer account API — everything a signed-in customer can do with their own data.
 *   GET  /api/account/lists                    → { wishlist: [...ids], recent: [...ids] }
 *   PUT  /api/account/lists/:kind               body { product_ids } (kind = wishlist | recent)
 *   GET  /api/account/orders                    → the customer's own orders, newest first
 *   POST /api/account/orders/:id/cancel         body { reason? } — only while Pending / Pending Payment
 *   POST /api/account/orders/:id/return         body { reason }  — Delivered, within the return window
 * Admin accounts can use these too (an admin may also shop), but only ever see their own orders.
 */
const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { notifyAdminOrderEvent, notifyCustomerStatusChange } = require('../orderEmails');

const router = express.Router();
router.use(requireSchema, requireAuth);

const LIST_LIMITS = { wishlist: 200, recent: 12 };
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const CANCELLABLE = ['Pending', 'Pending Payment'];

function cleanIds(v, max) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) {
    if (typeof x === 'string' && ID_RE.test(x) && !out.includes(x)) out.push(x);
    if (out.length >= max) break;
  }
  return out;
}

router.get('/lists', async (req, res) => {
  try {
    const r = await pool.query('SELECT kind, product_ids FROM user_lists WHERE user_id = $1', [req.user.id]);
    const lists = { wishlist: [], recent: [] };
    for (const row of r.rows) lists[row.kind] = row.product_ids || [];
    res.set('Cache-Control', 'no-store');
    res.json(lists);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load your saved perfumes' });
  }
});

router.put('/lists/:kind', async (req, res) => {
  const { kind } = req.params;
  if (!LIST_LIMITS[kind]) return res.status(404).json({ error: 'Unknown list' });
  const ids = cleanIds(req.body.product_ids, LIST_LIMITS[kind]);
  if (!ids) return res.status(400).json({ error: 'product_ids must be an array' });
  try {
    await pool.query(
      `INSERT INTO user_lists (user_id, kind, product_ids, updated_at) VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, kind) DO UPDATE SET product_ids = EXCLUDED.product_ids, updated_at = now()`,
      [req.user.id, kind, ids]
    );
    res.json({ product_ids: ids });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not save the list' });
  }
});

async function returnDays() {
  try {
    const r = await pool.query("SELECT return_days FROM site_settings WHERE id = 'main'");
    const d = Number(r.rows[0]?.return_days);
    return Number.isFinite(d) && d >= 0 ? d : 7;
  } catch { return 7; }
}

// Adds what the customer is allowed to do next, so the page doesn't duplicate the rules.
function withActions(o, days) {
  const deliveredAt = o.delivered_at || (o.status === 'Delivered' ? o.updated_at : null);
  const returnUntil = deliveredAt && days > 0 ? new Date(new Date(deliveredAt).getTime() + days * 86400000) : null;
  return {
    ...o,
    can_cancel: CANCELLABLE.includes(o.status),
    can_return: o.status === 'Delivered' && !!returnUntil && returnUntil > new Date(),
    return_until: returnUntil,
  };
}

router.get('/orders', async (req, res) => {
  try {
    const [r, days] = await Promise.all([pool.query(`
      SELECT o.id, o.status, o.payment_method, o.subtotal_cents, o.delivery_cents, o.gift_wrap_cents, o.total_cents,
             o.customer_address, o.is_gift, o.gift_wrap, o.gift_message, o.recipient_name,
             o.cancel_reason, o.return_reason, o.placed_at, o.updated_at, o.delivered_at, o.paid_at, o.payment_proof_at, o.submitted_at IS NOT NULL AS submitted,
             COALESCE((SELECT json_agg(json_build_object(
                 'product_id', oi.product_id, 'name', oi.product_name,
                 'price_cents', oi.price_cents, 'quantity', oi.quantity) ORDER BY oi.id)
               FROM order_items oi WHERE oi.order_id = o.id), '[]') AS items
      FROM orders o WHERE o.user_id = $1
      ORDER BY o.placed_at DESC LIMIT 100`, [req.user.id]), returnDays()]);
    res.set('Cache-Control', 'no-store');
    res.json({ orders: r.rows.map(o => withActions(o, days)), return_days: days });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load your orders' });
  }
});

const cleanReason = v => String(v || '').trim().slice(0, 500);

router.post('/orders/:id/cancel', async (req, res) => {
  const reason = cleanReason(req.body.reason);
  try {
    // The status check is part of the UPDATE, so a race with the admin confirming it can't slip through.
    const r = await pool.query(
      `UPDATE orders SET status = 'Cancelled', cancel_reason = $3, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = ANY($4::text[])
       RETURNING id, status`,
      [req.params.id, req.user.id, reason || null, CANCELLABLE]
    );
    if (!r.rows[0]) {
      const o = await pool.query('SELECT status FROM orders WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
      if (!o.rows[0]) return res.status(404).json({ error: 'Order not found' });
      return res.status(409).json({ error: `This order is already ${o.rows[0].status.toLowerCase()} and can't be cancelled here. Please contact us on WhatsApp.` });
    }
    setImmediate(() => {
      notifyAdminOrderEvent(req.params.id, 'Cancelled by the customer', reason);
      notifyCustomerStatusChange(req.params.id, 'Pending');
    });
    res.json({ order: r.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not cancel the order' });
  }
});

router.post('/orders/:id/return', async (req, res) => {
  const reason = cleanReason(req.body.reason);
  if (!reason) return res.status(400).json({ error: 'Please tell us why you want to return this order.' });
  try {
    const days = await returnDays();
    const r = await pool.query(
      `UPDATE orders SET status = 'Return Requested', return_reason = $3, updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'Delivered'
         AND COALESCE(delivered_at, updated_at) + make_interval(days => $4) > now()
       RETURNING id, status`,
      [req.params.id, req.user.id, reason, days]
    );
    if (!r.rows[0]) {
      const o = await pool.query('SELECT status FROM orders WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
      if (!o.rows[0]) return res.status(404).json({ error: 'Order not found' });
      if (o.rows[0].status !== 'Delivered') return res.status(409).json({ error: 'Only delivered orders can be returned.' });
      return res.status(409).json({ error: `The ${days}-day return window for this order has passed. Please contact us on WhatsApp.` });
    }
    setImmediate(() => {
      notifyAdminOrderEvent(req.params.id, 'Return requested by the customer', reason);
      notifyCustomerStatusChange(req.params.id, 'Delivered');
    });
    res.json({ order: r.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not request the return' });
  }
});

/* ── Notifications (sale / only a few left / back in stock on saved perfumes, order updates) ── */

// GET /api/account/notifications → { notifications: [...latest 40], unread }
router.get('/notifications', async (req, res) => {
  try {
    const [list, unread] = await Promise.all([
      pool.query(
        `SELECT n.id, n.kind, n.message, n.created_at, n.read_at, n.product_id, n.order_id, p.name AS product_name
         FROM notifications n LEFT JOIN products p ON p.id = n.product_id
         WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 40`, [req.user.id]),
      pool.query('SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ notifications: list.rows, unread: unread.rows[0].n });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load notifications' });
  }
});

// POST /api/account/notifications/read — body { ids?: [..] }; no ids = mark all read
router.post('/notifications/read', async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 100) : null;
  try {
    const r = ids && ids.length
      ? await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[])', [req.user.id, ids])
      : await pool.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ marked: r.rowCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not update notifications' });
  }
});

module.exports = router;
