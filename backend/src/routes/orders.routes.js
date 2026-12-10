const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth, optionalAuth, requireAdmin } = require('../middleware/auth');
const { notifyAdminNewOrder, notifyCustomerOrderReceived, notifyCustomerStatusChange } = require('../orderEmails');
const { flashSweep } = require('../flashSales'); // flash prices must be current before an order is priced

const router = express.Router();
router.use(requireSchema); // gift / return columns are added on startup

const DELIVERY_CENTS = 500;
const ORDER_STATUSES = ['Pending', 'Pending Payment', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled', 'Return Requested', 'Returned'];
const text = (v, max) => { const s = typeof v === 'string' ? v.trim().slice(0, max) : ''; return s || null; };

// POST /api/orders — checkout. Works as a guest; when a customer is signed in
// (Bearer token), the order is also linked to their account for "My Orders".
// body: { customer_name, customer_phone, customer_email, customer_address, location_url?, payment_method?, note?,
//         items: [{ product_id, quantity }], bundles?: [...],
//         gift?: { recipient_name?, recipient_phone?, message?, wrap? } }
// Prices are looked up server-side from the products table — never trust client-sent prices.
router.post('/', optionalAuth, flashSweep, async (req, res) => {
  const {
    customer_name, customer_phone, customer_address, customer_email,
    location_url, payment_method, note, items: cartItems, bundles: cartBundles,
  } = req.body;
  const bundleReqs = Array.isArray(cartBundles) ? cartBundles : [];
  if (!customer_name || !customer_phone || !customer_email || !customer_address) {
    return res.status(400).json({ error: 'customer_name, customer_phone, customer_email, and customer_address are required' });
  }
  const giftReq = req.body.gift && typeof req.body.gift === 'object' ? req.body.gift : null;
  const gift = giftReq ? {
    recipient_name: text(giftReq.recipient_name, 80),
    recipient_phone: text(giftReq.recipient_phone, 30),
    message: text(giftReq.message, 300),
    wrap: giftReq.wrap === true,
  } : null;
  if (!Array.isArray(cartItems) || (!cartItems.length && !bundleReqs.length)) {
    return res.status(400).json({ error: 'items must be a non-empty array of { product_id, quantity }' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const productIds = cartItems.map((i) => i.product_id);
    const productsResult = await client.query(
      `SELECT id, name, price_cents, sale_price_cents, in_stock FROM products WHERE id = ANY($1::text[])`,
      [productIds]
    );
    const productsById = Object.fromEntries(productsResult.rows.map((p) => [p.id, p]));

    const items = [];
    for (const { product_id, quantity } of cartItems) {
      const product = productsById[product_id];
      if (!product) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: `Product not found: ${product_id}` });
      }
      if (product.in_stock === false) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: `${product.name} is out of stock`, out_of_stock: [product_id] });
      }
      const qty = Number(quantity) > 0 ? Number(quantity) : 1;
      // Sale price applies only while it is set and lower than the regular price.
      const onSale = product.sale_price_cents != null && product.sale_price_cents < product.price_cents;
      items.push({ product_id, name: product.name, price_cents: onSale ? product.sale_price_cents : product.price_cents, quantity: qty });
    }

    // Bundle offers: priced from the bundles table, stored as one order line each (product_id NULL).
    for (const { bundle_id, quantity } of bundleReqs) {
      const br = await client.query('SELECT id, name, price_cents FROM bundles WHERE id = $1 AND is_active = true', [bundle_id]);
      if (!br.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'This bundle offer is no longer available' });
      }
      const qty = Number(quantity) > 0 ? Number(quantity) : 1;
      items.push({ product_id: null, name: 'Bundle: ' + br.rows[0].name, price_cents: br.rows[0].price_cents, quantity: qty });
    }

    // Gift wrapping fee comes from the store settings (0 = free), never from the client.
    let gift_wrap_cents = 0;
    if (gift && gift.wrap) {
      const s = await client.query("SELECT gift_wrap_cents FROM site_settings WHERE id = 'main'");
      gift_wrap_cents = Math.max(0, Number(s.rows[0]?.gift_wrap_cents) || 0);
    }
    const subtotal_cents = items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0);
    const total_cents = subtotal_cents + DELIVERY_CENTS + gift_wrap_cents;
    const orderId = 'ORD-' + Date.now();
    // Wish Money orders wait for the admin to manually confirm the payment
    // was received before they enter the normal fulfillment pipeline.
    const initialStatus = payment_method === 'Wish Money' ? 'Pending Payment' : 'Pending';
    const userId = req.user ? req.user.id : null;

    await client.query(
      `INSERT INTO orders
        (id, user_id, customer_name, customer_phone, customer_email, customer_address, location_url, payment_method, note, status,
         subtotal_cents, delivery_cents, total_cents,
         is_gift, gift_wrap, gift_message, recipient_name, recipient_phone, gift_wrap_cents)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [orderId, userId, customer_name, customer_phone, customer_email || null, customer_address,
        location_url || null, payment_method || 'Cash on Delivery', note || null, initialStatus,
        subtotal_cents, DELIVERY_CENTS, total_cents,
        !!gift, !!(gift && gift.wrap), gift && gift.message, gift && gift.recipient_name, gift && gift.recipient_phone, gift_wrap_cents]
    );

    for (const item of items) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, price_cents, quantity)
         VALUES ($1,$2,$3,$4,$5)`,
        [orderId, item.product_id, item.name, item.price_cents, item.quantity]
      );
    }

    await client.query('COMMIT');

    // Emails go out after the response, so a slow/failed mail never delays or breaks checkout.
    setImmediate(() => { notifyAdminNewOrder(orderId); notifyCustomerOrderReceived(orderId); });

    res.status(201).json({ order: { id: orderId, subtotal_cents, delivery_cents: DELIVERY_CENTS, gift_wrap_cents, total_cents, status: initialStatus, payment_method: payment_method || 'Cash on Delivery', items, linked_to_account: !!userId } });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Failed to place order' });
  } finally {
    client.release();
  }
});

// GET /api/orders/track?id=ORD-…&phone=… — public order lookup for customers.
// Order ids are guessable, so the phone number used at checkout must match too
// (digits only, without the 961 country code or leading zeros, so '03 123 456' and
// '+961 3 123 456' match). Returns only status, dates, items and totals — never the
// name, address or contact details.
const phoneKey = v => String(v || '').replace(/\D/g, '').replace(/^00/, '').replace(/^961/, '').replace(/^0+/, '');
router.get('/track', async (req, res) => {
  const id = String(req.query.id || '').trim().toUpperCase();
  const phone = phoneKey(req.query.phone);
  if (!/^ORD-\d{6,}$/.test(id) || phone.length < 7) {
    return res.status(400).json({ error: 'Enter your order number (e.g. ORD-1731593200000) and the phone number you ordered with.' });
  }
  try {
    const o = await pool.query(
      `SELECT id, status, payment_method, subtotal_cents, delivery_cents, gift_wrap_cents, total_cents, placed_at, updated_at, customer_phone
       FROM orders WHERE id = $1`, [id]);
    const order = o.rows[0];
    // Same answer for "no such order" and "wrong phone", so ids can't be probed.
    if (!order || phoneKey(order.customer_phone) !== phone) {
      return res.status(404).json({ error: "We couldn't find an order with that number and phone. Please check both and try again." });
    }
    const items = await pool.query(
      'SELECT product_name AS name, quantity, price_cents FROM order_items WHERE order_id = $1 ORDER BY id', [id]);
    delete order.customer_phone;
    res.set('Cache-Control', 'no-store');
    res.json({ order: { ...order, items: items.rows } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to look up order' });
  }
});

// GET /api/orders — admin only, all orders with their line items included
router.get('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT o.*,
        COALESCE(
          (SELECT json_agg(json_build_object(
             'product_id', oi.product_id, 'product_name', oi.product_name,
             'price_cents', oi.price_cents, 'quantity', oi.quantity
           )) FROM order_items oi WHERE oi.order_id = o.id),
          '[]'
        ) AS items
      FROM orders o
      ORDER BY o.placed_at DESC
    `);
    res.json({ orders: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// GET /api/orders/:id — admin only — order detail with line items
router.get('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const orderResult = await pool.query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    const order = orderResult.rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const itemsResult = await pool.query('SELECT * FROM order_items WHERE order_id = $1', [req.params.id]);
    res.json({ order: { ...order, items: itemsResult.rows } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// PUT /api/orders/:id/status — admin only — body: { status }
router.put('/:id/status', requireAuth, requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${ORDER_STATUSES.join(', ')}` });
  }

  try {
    const prev = await pool.query('SELECT status FROM orders WHERE id = $1', [req.params.id]);
    if (!prev.rows[0]) return res.status(404).json({ error: 'Order not found' });
    const oldStatus = prev.rows[0].status;
    // delivered_at starts the return window; it is only set on the move to Delivered
    // (so rejecting a return request — Return Requested → Delivered — keeps the original date).
    const result = await pool.query(
      `UPDATE orders SET status = $1, updated_at = now(),
         delivered_at = CASE WHEN $1 = 'Delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END
       WHERE id = $2 RETURNING *`,
      [status, req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Order not found' });
    // Only email the customer when the status really changed.
    if (oldStatus !== status) setImmediate(() => notifyCustomerStatusChange(req.params.id, oldStatus));
    res.json({ order: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

// DELETE /api/orders/:id — admin only. Only finished orders (Delivered, Cancelled
// or Returned) can be deleted; anything still in the pipeline is protected.
router.delete('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM orders WHERE id = $1 AND status IN ('Delivered', 'Cancelled', 'Returned') RETURNING id`,
      [req.params.id]
    );
    if (!result.rows[0]) {
      const exists = await pool.query('SELECT status FROM orders WHERE id = $1', [req.params.id]);
      if (!exists.rows[0]) return res.status(404).json({ error: 'Order not found' });
      return res.status(409).json({ error: 'Only Delivered, Cancelled or Returned orders can be deleted' });
    }
    res.json({ deleted: req.params.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete order' });
  }
});

module.exports = router;