const { pool } = require('./db');
const { sendMail } = require('./mailer');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (cents) => '$' + ((cents || 0) / 100).toFixed(2);
const SITE = (process.env.PUBLIC_SITE_URL || 'https://www.abs-fragrances.com').replace(/\/$/, '');
const isWish = (o) => o.payment_method === 'Wish Money';

// The Wish Money screenshot as an email attachment (empty list if there is none).
function proofAttachment(o) {
  const m = /^data:(image\/[a-z+]+);base64,(.*)$/s.exec(o.payment_proof || '');
  if (!m) return [];
  const ext = (m[1].split('/')[1] || 'jpg').replace('jpeg', 'jpg');
  return [{ filename: `payment-proof-${o.id}.${ext}`, content: Buffer.from(m[2], 'base64'), contentType: m[1] }];
}

// Paid or not, in words, for every order email.
function paymentState(o) {
  if (o.paid_at) return { paid: true, text: `Paid (${o.payment_method})` };
  if (isWish(o)) {
    if (['Cancelled', 'Returned'].includes(o.status)) return { paid: false, text: 'Not paid (Wish Money)' };
    return { paid: false, text: o.payment_proof_at
      ? 'Not paid yet: payment proof received, being checked (Wish Money)'
      : 'Not paid yet: waiting for the Wish Money payment' };
  }
  return { paid: false, text: ['Cancelled', 'Returned'].includes(o.status)
    ? `Not paid (${o.payment_method})` : `Not paid yet: pay ${money(o.total_cents)} in cash on delivery` };
}

// A clear paid / not paid box for the customer's emails.
function paymentBox(o) {
  const st = paymentState(o);
  return `<div style="margin:14px 0;padding:10px 14px;font-size:14px;background:${st.paid ? '#e8f5ec' : '#fdf3e3'};color:${st.paid ? '#1e6b3a' : '#8a5a12'};border-left:3px solid ${st.paid ? '#2e8b57' : '#c4a270'}">
    <b>Payment:</b> ${esc(st.text)}</div>`;
}

// Wish Money and not paid yet: where to send the money and where to upload the proof.
async function wishMoneySteps(o) {
  if (!isWish(o) || o.paid_at || ['Cancelled', 'Returned'].includes(o.status)) return { html: '', text: '' };
  let number = '';
  try { number = (await pool.query("SELECT wish_money_number FROM site_settings WHERE id = 'main'")).rows[0]?.wish_money_number || ''; } catch { /* ignore */ }
  const link = `${SITE}/track-order.html?id=${encodeURIComponent(o.id)}`;
  const send = number ? `Send <b>${money(o.total_cents)}</b> by Wish Money to <b>${esc(number)}</b>.` : `Send <b>${money(o.total_cents)}</b> by Wish Money (message us on WhatsApp for the number).`;
  const html = o.payment_proof_at
    ? `<p style="font-size:13px;color:#666">We have your payment proof and will confirm it soon.</p>`
    : `<p style="font-size:14px;line-height:1.6">${send}<br>Then upload a screenshot of the transfer as proof:
       <a href="${link}" style="color:#c4a270">upload your payment proof</a> (use the phone number you ordered with).</p>`;
  const text = o.payment_proof_at ? 'We have your payment proof and will confirm it soon.'
    : `Send ${money(o.total_cents)} by Wish Money${number ? ' to ' + number : ''}, then upload a screenshot of the transfer as proof: ${link}`;
  return { html, text };
}

// What the customer is told for each status.
const STATUS_TEXT = {
  Pending: 'We have received your order and will confirm it shortly.',
  'Pending Payment': 'We are waiting for your Wish Money payment to be confirmed before we prepare your order.',
  Confirmed: 'Good news — your order is confirmed and is being prepared.',
  Shipped: 'Your order is on its way to you.',
  Delivered: 'Your order has been delivered. Thank you for shopping with Abs Fragrances!',
  Cancelled: 'Your order has been cancelled. If this is a surprise, please contact us on WhatsApp.',
  'Return Requested': 'We have received your return request and will contact you to arrange it.',
  Returned: 'Your return has been completed. Thank you for letting us know.',
};

// Gift details, shown to the admin and in the customer's emails.
function giftRows(o) {
  if (!o.is_gift) return [];
  const rows = [['Gift', o.gift_wrap ? 'Yes — gift wrapped' : 'Yes']];
  if (o.recipient_name) rows.push(['Recipient', o.recipient_name]);
  if (o.recipient_phone) rows.push(['Recipient phone', o.recipient_phone]);
  if (o.gift_message) rows.push(['Gift message', o.gift_message]);
  return rows;
}

function itemsTable(items) {
  const rows = items.map((i) => `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid #eee">${esc(i.product_name)}</td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:center">${i.quantity}</td>
      <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right">${money(i.price_cents * i.quantity)}</td>
    </tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
    <tr style="color:#888;font-size:12px;text-transform:uppercase"><th align="left">Item</th><th>Qty</th><th align="right">Price</th></tr>${rows}</table>`;
}

function totals(o) {
  return `<table style="width:100%;font-size:14px;margin-top:10px">
    <tr><td>Subtotal</td><td align="right">${money(o.subtotal_cents)}</td></tr>
    <tr><td>Delivery</td><td align="right">${money(o.delivery_cents)}</td></tr>
    ${o.gift_wrap_cents ? `<tr><td>Gift wrapping</td><td align="right">${money(o.gift_wrap_cents)}</td></tr>` : ''}
    <tr><td style="font-weight:bold;padding-top:6px">Total</td><td align="right" style="font-weight:bold;padding-top:6px">${money(o.total_cents)}</td></tr></table>`;
}

function shell(title, inner) {
  return `<div style="background:#f6f4ef;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#163846">
    <div style="max-width:560px;margin:0 auto;background:#fff;padding:28px">
      <div style="font-size:22px;letter-spacing:.04em;margin-bottom:18px">Abs<span style="color:#c4a270">.</span> Fragrances</div>
      <h2 style="font-size:18px;margin:0 0 14px">${esc(title)}</h2>${inner}
    </div></div>`;
}

async function loadOrder(orderId) {
  const o = (await pool.query('SELECT * FROM orders WHERE id = $1', [orderId])).rows[0];
  if (!o) return null;
  o.items = (await pool.query('SELECT product_name, price_cents, quantity FROM order_items WHERE order_id = $1 ORDER BY id', [orderId])).rows;
  return o;
}

async function adminAddress() {
  if (process.env.ADMIN_NOTIFY_EMAIL) return process.env.ADMIN_NOTIFY_EMAIL;
  try {
    const r = await pool.query("SELECT email FROM site_settings WHERE id = 'main'");
    return r.rows[0]?.email || null;
  } catch { return null; }
}

// New order → email to the admin with everything needed to fulfil it.
async function notifyAdminNewOrder(orderId) {
  try {
    const [o, to] = await Promise.all([loadOrder(orderId), adminAddress()]);
    if (!o) return;
    if (!to) { console.warn('[mail] No admin email set (Admin → Social & Contact, or ADMIN_NOTIFY_EMAIL)'); return; }
    const rows = [
      ['Order', o.id], ['Name', o.customer_name], ['Phone', o.customer_phone], ['Email', o.customer_email],
      ['Address', o.customer_address], ['Payment', paymentState(o).text], ['Status', o.status],
    ];
    if (o.location_url) rows.push(['Location', o.location_url]);
    if (o.note) rows.push(['Note', o.note]);
    rows.push(...giftRows(o));
    if (o.user_id) rows.push(['Account', 'Placed while signed in']);
    const proof = proofAttachment(o);
    if (proof.length) rows.push(['Payment proof', 'Attached (Wish Money screenshot)']);
    const html = shell(`New order ${o.id}`, `
      <table style="font-size:14px;margin-bottom:16px">${rows.map(([k, v]) =>
        `<tr><td style="color:#888;padding:3px 14px 3px 0;vertical-align:top">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
      ${itemsTable(o.items)}${totals(o)}`);
    const text = `New order ${o.id}\n` + rows.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' +
      o.items.map((i) => `${i.product_name} x${i.quantity} — ${money(i.price_cents * i.quantity)}`).join('\n') +
      `\n\nTotal: ${money(o.total_cents)}`;
    const sent = await sendMail({ to, subject: `New order ${o.id} — ${money(o.total_cents)} — ${o.customer_name}`, html, text, replyTo: o.customer_email,
      attachments: proof });
    console.log(`[notify] new order ${o.id}: admin email to ${to} ${sent ? 'accepted by the email provider' : 'NOT sent (see the [mail] line above)'}`);
  } catch (err) { console.error('[mail] notifyAdminNewOrder failed:', err.message); }
}

// In-site notification for the customer's account, next to the email. The order's own
// account first; for a guest order, the account with the same email (if there is one).
// Never throws: a notification problem must never break an order.
async function notifyCustomerInSite(o, message) {
  try {
    const r = await pool.query(
      `INSERT INTO notifications (user_id, order_id, kind, message)
       SELECT id, $1, 'order', $2 FROM users
       WHERE id = $3 OR ($3::uuid IS NULL AND $4::text IS NOT NULL AND lower(email) = lower($4))
       LIMIT 1`,
      [o.id, message, o.user_id || null, o.customer_email || null]
    );
    return r.rowCount > 0;
  } catch (err) { console.error('[notify] order notification failed:', err.message); return false; }
}

// Optional confirmation to the customer right after they order.
async function notifyCustomerOrderReceived(orderId) {
  try {
    const o = await loadOrder(orderId);
    if (!o) return;
    await notifyCustomerInSite(o, `We received your order ${o.id}. ${STATUS_TEXT[o.status] || ''}`.trim());
    if (!o.customer_email) return;
    const wm = await wishMoneySteps(o);
    const html = shell(`Thanks for your order, ${o.customer_name.split(' ')[0]}!`, `
      <p style="font-size:14px;line-height:1.6">Order <b>${esc(o.id)}</b> — ${esc(STATUS_TEXT[o.status] || '')}</p>
      ${paymentBox(o)}${wm.html}
      ${itemsTable(o.items)}${totals(o)}
      <p style="font-size:13px;color:#666;margin-top:16px">Payment method: ${esc(o.payment_method)}<br>Delivery to: ${esc(o.customer_address)}</p>
      ${giftRows(o).map(([k, v]) => `<p style="font-size:13px;color:#666;margin:4px 0">${esc(k)}: ${esc(v)}</p>`).join('')}`);
    const sent = await sendMail({ to: o.customer_email, subject: `We received your order ${o.id}`, html,
      text: `Thanks for your order ${o.id}. ${STATUS_TEXT[o.status] || ''} Total: ${money(o.total_cents)}. Payment: ${paymentState(o).text}. ${wm.text}`.trim() });
    console.log(`[notify] order placed ${o.id}: customer email ${sent ? 'accepted by the email provider' : 'NOT sent (see the [mail] line above)'}`);
  } catch (err) { console.error('[mail] notifyCustomerOrderReceived failed:', err.message); }
}

// Admin changed the status → tell the customer what changed.
async function notifyCustomerStatusChange(orderId, oldStatus) {
  try {
    const o = await loadOrder(orderId);
    if (!o) return;
    const inSite = await notifyCustomerInSite(o, `Your order ${o.id} is now ${o.status}. ${STATUS_TEXT[o.status] || ''}`.trim());
    // One line per status change in the server log, so a missing notification can be traced.
    const log = (email) => console.log(`[notify] ${o.id} ${oldStatus} -> ${o.status}: in-site ${inSite ? 'saved'
      : o.user_id ? 'FAILED' : 'skipped (guest order, no account with this email)'}; email ${email}`);
    if (!o.customer_email) { log('skipped (order has no email)'); return; }
    const wm = await wishMoneySteps(o);
    const html = shell(`Your order is now: ${o.status}`, `
      <p style="font-size:14px;line-height:1.6">Hi ${esc(o.customer_name.split(' ')[0])},<br>${esc(STATUS_TEXT[o.status] || '')}</p>
      <p style="font-size:13px;color:#666">Order <b>${esc(o.id)}</b> · Status changed from <b>${esc(oldStatus)}</b> to <b>${esc(o.status)}</b></p>
      ${paymentBox(o)}${wm.html}
      ${itemsTable(o.items)}${totals(o)}
      <p style="font-size:13px;color:#666;margin-top:16px">Delivery to: ${esc(o.customer_address)}</p>
      <p style="font-size:13px;color:#666">Questions? Just reply to this email or message us on WhatsApp.</p>`);
    const sent = await sendMail({ to: o.customer_email, subject: `Your order ${o.id} is ${o.status}`, html,
      text: `Hi ${o.customer_name}, your order ${o.id} changed from ${oldStatus} to ${o.status}. ${STATUS_TEXT[o.status] || ''} Total: ${money(o.total_cents)}. Payment: ${paymentState(o).text}. ${wm.text}`.trim() });
    log(sent ? 'accepted by the email provider' : 'NOT sent (see the [mail] line above)');
  } catch (err) { console.error('[mail] notifyCustomerStatusChange failed:', err.message); }
}

// Customer acted on their own order (cancelled it / asked for a return) → tell the admin.
async function notifyAdminOrderEvent(orderId, what, reason) {
  try {
    const [o, to] = await Promise.all([loadOrder(orderId), adminAddress()]);
    if (!o || !to || !o.submitted_at) return; // never reached the admin (Wish Money, Done not tapped)
    const rows = [['Order', o.id], ['Name', o.customer_name], ['Phone', o.customer_phone], ['Email', o.customer_email],
      ['Status now', o.status], ['Payment', paymentState(o).text], ['Reason', reason || '—']];
    const html = shell(`${what}: ${o.id}`, `
      <table style="font-size:14px;margin-bottom:16px">${rows.map(([k, v]) =>
        `<tr><td style="color:#888;padding:3px 14px 3px 0;vertical-align:top">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
      ${itemsTable(o.items)}${totals(o)}`);
    await sendMail({ to, subject: `${what}: ${o.id} — ${o.customer_name}`, html, replyTo: o.customer_email,
      text: `${what}: ${o.id}\n` + rows.map(([k, v]) => `${k}: ${v}`).join('\n') });
  } catch (err) { console.error('[mail] notifyAdminOrderEvent failed:', err.message); }
}

// Customer uploaded a Wish Money screenshot → email the admin with the screenshot attached.
async function notifyAdminPaymentProof(orderId) {
  try {
    const [o, to] = await Promise.all([loadOrder(orderId), adminAddress()]);
    if (!o || !to) return;
    const rows = [['Order', o.id], ['Name', o.customer_name], ['Phone', o.customer_phone],
      ['Amount due', money(o.total_cents)], ['Payment', paymentState(o).text], ['Status', o.status]];
    const html = shell(`Payment proof received: ${o.id}`, `
      <p style="font-size:14px;line-height:1.6">The customer sent a Wish Money payment proof. The screenshot is attached.
      Check it, then mark the order as paid in Admin → Orders (confirming the order marks it paid too).</p>
      <table style="font-size:14px;margin-bottom:16px">${rows.map(([k, v]) =>
        `<tr><td style="color:#888;padding:3px 14px 3px 0;vertical-align:top">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
      ${itemsTable(o.items)}${totals(o)}`);
    await sendMail({ to, subject: `Payment proof received: ${o.id} — ${money(o.total_cents)} — ${o.customer_name}`, html, replyTo: o.customer_email,
      text: `Payment proof received for ${o.id}\n` + rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
      attachments: proofAttachment(o) });
  } catch (err) { console.error('[mail] notifyAdminPaymentProof failed:', err.message); }
}

// Admin marked the order as paid (without changing the status) → tell the customer.
async function notifyCustomerPaid(orderId) {
  try {
    const o = await loadOrder(orderId);
    if (!o || !o.paid_at) return;
    await notifyCustomerInSite(o, `We received your payment for order ${o.id}. Thank you!`);
    if (!o.customer_email) return;
    const html = shell('Payment received', `
      <p style="font-size:14px;line-height:1.6">Hi ${esc(o.customer_name.split(' ')[0])},<br>we received your payment for order <b>${esc(o.id)}</b>. Thank you!</p>
      ${paymentBox(o)}${itemsTable(o.items)}${totals(o)}`);
    await sendMail({ to: o.customer_email, subject: `Payment received for order ${o.id}`, html,
      text: `Hi ${o.customer_name}, we received your payment for order ${o.id}. Payment: ${paymentState(o).text}. Total: ${money(o.total_cents)}` });
  } catch (err) { console.error('[mail] notifyCustomerPaid failed:', err.message); }
}

module.exports = { notifyAdminNewOrder, notifyCustomerOrderReceived, notifyCustomerStatusChange, notifyAdminOrderEvent,
  notifyAdminPaymentProof, notifyCustomerPaid };
