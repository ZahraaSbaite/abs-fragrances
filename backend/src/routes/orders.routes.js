const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth, optionalAuth, requireAdmin } = require('../middleware/auth');
const { notifyAdminNewOrder, notifyCustomerOrderReceived, notifyCustomerStatusChange,
  notifyAdminPaymentProof, notifyCustomerPaid } = require('../orderEmails');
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
//         gift?: { recipient_name?, recipient_phone, message?, wrap? } }   (recipient_phone required for gifts)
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
  // Gift orders go to someone else: their phone is needed to arrange delivery.
  if (gift && !/\d{7,}/.test(String(gift.recipient_phone || '').replace(/\D/g, ''))) {
    return res.status(400).json({ error: "Please enter the recipient's phone number." });
  }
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
         is_gift, gift_wrap, gift_message, recipient_name, recipient_phone, gift_wrap_cents, submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
               CASE WHEN $10 = 'Pending Payment' THEN NULL ELSE now() END)`,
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
    // A Wish Money order reaches the admin only when the customer taps Done after paying
    // (POST /:id/submit); the customer still gets their email with the payment details now.
    setImmediate(() => {
      if (initialStatus !== 'Pending Payment') notifyAdminNewOrder(orderId);
      notifyCustomerOrderReceived(orderId);
    });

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
      `SELECT id, status, payment_method, subtotal_cents, delivery_cents, gift_wrap_cents, total_cents, placed_at, updated_at, customer_phone,
              paid_at, payment_proof_at, submitted_at IS NOT NULL AS submitted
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

// POST /api/orders/status-check — body { orders: [{ id, phone }] } (at most 5).
// Lets a guest's browser notice when one of their orders changes status (js/auth.js).
// Same phone rule as /track, and it returns only id + status (+ paid) for matching
// orders; anything that doesn't match is simply left out.
router.post('/status-check', async (req, res) => {
  const asked = (Array.isArray(req.body?.orders) ? req.body.orders : []).slice(0, 5)
    .map(x => ({ id: String(x?.id || '').trim().toUpperCase(), phone: phoneKey(x?.phone) }))
    .filter(x => /^ORD-\d{6,}$/.test(x.id) && x.phone.length >= 7);
  if (!asked.length) return res.json({ orders: [] });
  try {
    const r = await pool.query(
      'SELECT id, status, paid_at IS NOT NULL AS paid, customer_phone FROM orders WHERE id = ANY($1::text[])',
      [asked.map(x => x.id)]);
    const orders = r.rows
      .filter(o => asked.some(x => x.id === o.id && x.phone === phoneKey(o.customer_phone)))
      .map(({ id, status, paid }) => ({ id, status, paid }));
    res.set('Cache-Control', 'no-store');
    res.json({ orders });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to check orders' });
  }
});

// GET /api/orders — admin only, all orders with their line items included
router.get('/', requireAuth, requireAdmin, async (req, res) => {
  try {
    // The payment proof screenshot is left out (it is big); has_payment_proof says if there is one.
    const result = await pool.query(`
      SELECT (to_jsonb(o) - 'payment_proof') || jsonb_build_object(
        'has_payment_proof', o.payment_proof IS NOT NULL,
        'items', COALESCE(
          (SELECT json_agg(json_build_object(
             'product_id', oi.product_id, 'product_name', oi.product_name,
             'price_cents', oi.price_cents, 'quantity', oi.quantity
           )) FROM order_items oi WHERE oi.order_id = o.id),
          '[]'
        )) AS row
      FROM orders o
      WHERE o.submitted_at IS NOT NULL
      ORDER BY o.placed_at DESC
    `);
    res.json({ orders: result.rows.map(r => r.row) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// GET /api/orders/:id — admin only — order detail with line items
router.get('/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const orderResult = await pool.query(
      `SELECT (to_jsonb(o) - 'payment_proof') || jsonb_build_object('has_payment_proof', o.payment_proof IS NOT NULL) AS row
       FROM orders o WHERE id = $1`, [req.params.id]);
    const order = orderResult.rows[0] && orderResult.rows[0].row;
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
    // Marked paid automatically: a Wish Money order once the admin confirms it (they only
    // confirm after checking the payment), a cash order once it is delivered.
    const result = await pool.query(
      `UPDATE orders SET status = $1, updated_at = now(),
         delivered_at = CASE WHEN $1 = 'Delivered' AND delivered_at IS NULL THEN now() ELSE delivered_at END,
         paid_at = CASE WHEN paid_at IS NULL AND ($1 = 'Delivered'
                          OR (payment_method = 'Wish Money' AND $1 IN ('Confirmed', 'Shipped'))) THEN now() ELSE paid_at END
       WHERE id = $2 RETURNING *`,
      [status, req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Order not found' });
    // Only email the customer when the status really changed.
    if (oldStatus !== status) setImmediate(() => notifyCustomerStatusChange(req.params.id, oldStatus));
    const { payment_proof, ...order } = result.rows[0];
    res.json({ order: { ...order, has_payment_proof: !!payment_proof } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

/* ── Payment (Wish Money proof, paid / not paid) ── */

// The customer may act on their order with the phone number used at checkout (guest, like
// Track My Order) or signed in as the account that placed it.
function customerMayAct(o, req) {
  if (!o) return false;
  if (req.user && o.user_id && o.user_id === req.user.id) return true;
  const phone = phoneKey(req.body.phone);
  return phone.length >= 7 && phoneKey(o.customer_phone) === phone;
}

// POST /api/orders/:id/submit — the customer tapped Done after paying by Wish Money:
// now the order reaches the admin (email, with the payment proof if they sent one, and
// the Orders list). body: { phone? }. Tapping it again does nothing.
router.post('/:id/submit', optionalAuth, async (req, res) => {
  const id = String(req.params.id || '').trim().toUpperCase();
  try {
    const r = await pool.query('SELECT id, user_id, customer_phone, submitted_at FROM orders WHERE id = $1', [id]);
    const o = r.rows[0];
    if (!customerMayAct(o, req)) return res.status(404).json({ error: "We couldn't find that order." });
    if (!o.submitted_at) {
      const u = await pool.query('UPDATE orders SET submitted_at = now() WHERE id = $1 AND submitted_at IS NULL RETURNING id', [id]);
      if (u.rowCount) setImmediate(() => notifyAdminNewOrder(id));
    }
    res.json({ submitted: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not send your order. Please try again.' });
  }
});

// POST /api/orders/:id/payment-proof — the customer uploads a screenshot of their Wish Money
// transfer. body: { image: 'data:image/jpeg;base64,…', phone?, submit? }.
// At checkout the order is not sent yet: the proof is kept and goes with the order when the
// customer taps Done. From Track My Order / My Account (submit: true) an unsent order is sent
// now, with the proof, so an order whose Done was never tapped is not lost.
const PROOF_MAX_BYTES = 4 * 1024 * 1024;
router.post('/:id/payment-proof', optionalAuth, async (req, res) => {
  const id = String(req.params.id || '').trim().toUpperCase();
  const image = typeof req.body.image === 'string' ? req.body.image : '';
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
  if (!m) return res.status(400).json({ error: 'Please choose a photo or screenshot (JPG, PNG or WebP).' });
  if (Buffer.byteLength(m[2], 'base64') > PROOF_MAX_BYTES) return res.status(413).json({ error: 'That image is too big. Please use a smaller screenshot.' });
  try {
    const r = await pool.query('SELECT id, user_id, customer_phone, payment_method, status, paid_at, submitted_at FROM orders WHERE id = $1', [id]);
    const o = r.rows[0];
    if (!customerMayAct(o, req)) {
      return res.status(404).json({ error: "We couldn't find an order with that number and phone." });
    }
    if (o.payment_method !== 'Wish Money') return res.status(409).json({ error: 'This order is paid in cash on delivery, so no proof is needed.' });
    if (o.paid_at) return res.status(409).json({ error: 'This order is already marked as paid.' });
    if (['Cancelled', 'Returned'].includes(o.status)) return res.status(409).json({ error: `This order is ${o.status.toLowerCase()}.` });
    const submitNow = !o.submitted_at && req.body.submit === true;
    const u = await pool.query(
      `UPDATE orders SET payment_proof = $1, payment_proof_at = now(), updated_at = now(),
         submitted_at = CASE WHEN $3 THEN COALESCE(submitted_at, now()) ELSE submitted_at END
       WHERE id = $2 RETURNING payment_proof_at`, [image, id, submitNow]);
    if (submitNow) setImmediate(() => notifyAdminNewOrder(id));        // new order, proof attached
    else if (o.submitted_at) setImmediate(() => notifyAdminPaymentProof(id)); // admin already has it
    // else: kept until the customer taps Done
    res.json({ payment_proof_at: u.rows[0].payment_proof_at });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not upload the payment proof. Please try again.' });
  }
});

// GET /api/orders/:id/payment-proof — admin only, the screenshot itself
router.get('/:id/payment-proof', requireAuth, requireAdmin, async (req, res) => {
  try {
    const r = await pool.query('SELECT payment_proof FROM orders WHERE id = $1', [req.params.id]);
    const m = /^data:([^;,]+);base64,(.*)$/s.exec((r.rows[0] && r.rows[0].payment_proof) || '');
    if (!m) return res.status(404).json({ error: 'No payment proof for this order' });
    const buf = Buffer.from(m[2], 'base64');
    res.set({ 'Content-Type': m[1], 'Content-Length': buf.length, 'Cache-Control': 'private, no-store' });
    res.send(buf);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the payment proof' });
  }
});

// PUT /api/orders/:id/paid — admin only — body: { paid: true | false }
router.put('/:id/paid', requireAuth, requireAdmin, async (req, res) => {
  const paid = req.body.paid === true;
  try {
    const prev = await pool.query('SELECT paid_at FROM orders WHERE id = $1', [req.params.id]);
    if (!prev.rows[0]) return res.status(404).json({ error: 'Order not found' });
    const r = await pool.query(
      `UPDATE orders SET paid_at = CASE WHEN $1 THEN COALESCE(paid_at, now()) ELSE NULL END, updated_at = now()
       WHERE id = $2 RETURNING id, paid_at`, [paid, req.params.id]);
    if (paid && !prev.rows[0].paid_at) setImmediate(() => notifyCustomerPaid(req.params.id));
    res.json({ order: r.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update payment' });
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