/**
 * Marketing emails (admin → customers who opted in).
 *   GET  /api/marketing/unsubscribe?u=&t=   public one-click unsubscribe link (in every email)
 *   GET  /api/marketing/audience             admin: how many subscribers each audience has
 *   GET  /api/marketing/campaigns            admin: sent campaigns, newest first
 *   POST /api/marketing/campaigns/test       admin: send the draft to the admin's own email
 *   POST /api/marketing/campaigns            admin: send to the chosen audience (in the background)
 * Only customers with marketing_opt_in = true ever receive these. They tick it when they
 * sign up or in My Account, and every email carries an unsubscribe link.
 */
const express = require('express');
const crypto = require('crypto');
const { pool, requireSchema } = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { sendMail, isConfigured: mailAvailable } = require('../mailer');

const router = express.Router();
router.use(requireSchema);

const SITE = (process.env.PUBLIC_SITE_URL || 'https://www.abs-fragrances.com').replace(/\/$/, '');
const SEND_GAP_MS = Number(process.env.CAMPAIGN_SEND_GAP_MS) || 400; // stay well inside provider rate limits
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (c) => '$' + ((c || 0) / 100).toFixed(2);

// Who gets a campaign.
const AUDIENCES = {
  all: { label: 'All subscribers', where: '' },
  buyers: { label: 'Subscribers who have ordered', where: `AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled', 'Returned'))` },
  new: { label: 'Subscribers who have not ordered yet', where: `AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status NOT IN ('Cancelled', 'Returned'))` },
};
const audienceSql = (key) => `SELECT u.id, u.name, u.email FROM users u
  WHERE u.role = 'customer' AND u.marketing_opt_in = true ${AUDIENCES[key].where} ORDER BY u.created_at`;

// Unsubscribe links are signed, so nobody can unsubscribe someone else by guessing.
function unsubToken(userId) {
  return crypto.createHmac('sha256', process.env.JWT_SECRET || 'dev').update('unsub:' + userId).digest('base64url').slice(0, 32);
}

// Public origin of this API (for product photo links and the unsubscribe link inside emails).
function apiOrigin(req) {
  if (process.env.PUBLIC_API_URL) return process.env.PUBLIC_API_URL.replace(/\/$/, '');
  const host = req.get('host');
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  return `${local ? req.protocol : 'https'}://${host}`;
}

async function loadProducts(ids) {
  if (!ids.length) return [];
  const r = await pool.query(
    `SELECT id, name, price_cents, sale_price_cents, in_stock, left(image_url, 5) = 'data:' AS image_is_data,
            CASE WHEN left(image_url, 5) = 'data:' THEN NULL ELSE image_url END AS image_url,
            md5(COALESCE(left(image_url, 4000), '') || octet_length(image_url)::text) AS image_v
       FROM products WHERE id = ANY($1::text[])`, [ids]);
  const byId = Object.fromEntries(r.rows.map(p => [p.id, p]));
  return ids.map(id => byId[id]).filter(Boolean);
}

function productBlock(p, api) {
  const img = p.image_is_data ? `${api}/api/products/${encodeURIComponent(p.id)}/image?v=${p.image_v}` : p.image_url;
  const onSale = p.sale_price_cents != null && p.sale_price_cents < p.price_cents;
  const url = `${SITE}/perfume/${encodeURIComponent(p.id)}`;
  return `<td style="width:50%;padding:8px;vertical-align:top;text-align:center">
    <a href="${esc(url)}" style="text-decoration:none;color:#163846">
      ${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" width="180" style="width:100%;max-width:180px;height:180px;object-fit:contain;background:#f6f4ef">` : ''}
      <div style="font-size:15px;margin:8px 0 4px">${esc(p.name)}</div>
      <div style="font-size:14px">${onSale ? `<span style="text-decoration:line-through;color:#999">${money(p.price_cents)}</span> <b style="color:#b3372f">${money(p.sale_price_cents)}</b>` : money(p.price_cents)}</div>
      <div style="display:inline-block;margin-top:8px;padding:7px 16px;border:1px solid #c4a270;color:#163846;font-size:12px;letter-spacing:.08em;text-transform:uppercase">View</div>
    </a></td>`;
}

// The email itself. `name` personalises the greeting; unsubUrl is per person.
function campaignHtml({ heading, message, products, api, name, unsubUrl }) {
  const paras = String(message || '').split(/\n{2,}/).map(t => t.trim()).filter(Boolean)
    .map(t => `<p style="font-size:15px;line-height:1.6;margin:0 0 14px">${esc(t).replace(/\n/g, '<br>')}</p>`).join('');
  const rows = [];
  for (let i = 0; i < products.length; i += 2) {
    rows.push(`<tr>${productBlock(products[i], api)}${products[i + 1] ? productBlock(products[i + 1], api) : '<td></td>'}</tr>`);
  }
  const first = String(name || '').trim().split(/\s+/)[0];
  return `<div style="background:#f6f4ef;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#163846">
    <div style="max-width:560px;margin:0 auto;background:#fff;padding:28px">
      <div style="font-size:22px;letter-spacing:.04em;margin-bottom:18px">Abs<span style="color:#c4a270">.</span> Fragrances</div>
      ${heading ? `<h2 style="font-size:20px;margin:0 0 14px;font-weight:normal">${esc(heading)}</h2>` : ''}
      ${first ? `<p style="font-size:15px;margin:0 0 14px">Hi ${esc(first)},</p>` : ''}
      ${paras}
      ${rows.length ? `<table style="width:100%;border-collapse:collapse;margin:10px 0">${rows.join('')}</table>` : ''}
      <div style="text-align:center;margin:22px 0 6px">
        <a href="${esc(SITE)}/all-perfumes.html" style="display:inline-block;background:#163846;color:#fff;text-decoration:none;padding:12px 26px;font-size:13px;letter-spacing:.1em;text-transform:uppercase">Shop now</a>
      </div>
    </div>
    <div style="max-width:560px;margin:14px auto 0;font-size:12px;color:#888;text-align:center;line-height:1.5">
      You're receiving this because you asked Abs Fragrances to email you about new arrivals and offers.<br>
      ${unsubUrl ? `<a href="${esc(unsubUrl)}" style="color:#888">Unsubscribe</a>` : '(Unsubscribe link appears here)'}
    </div></div>`;
}

function campaignText({ heading, message, products, name, unsubUrl }) {
  const first = String(name || '').trim().split(/\s+/)[0];
  return [heading, first ? `Hi ${first},` : '', message,
    ...products.map(p => `- ${p.name}: ${money(p.sale_price_cents != null && p.sale_price_cents < p.price_cents ? p.sale_price_cents : p.price_cents)} — ${SITE}/perfume/${encodeURIComponent(p.id)}`),
    `Shop: ${SITE}/all-perfumes.html`, unsubUrl ? `Unsubscribe: ${unsubUrl}` : ''].filter(Boolean).join('\n\n');
}

function readDraft(body) {
  const subject = String(body.subject || '').trim().slice(0, 150);
  if (!subject) return { error: 'Write a subject line.' };
  const heading = String(body.heading || '').trim().slice(0, 150);
  const message = String(body.message || '').trim().slice(0, 5000);
  if (!message && !(Array.isArray(body.product_ids) && body.product_ids.length)) return { error: 'Write a message or pick some perfumes.' };
  const product_ids = Array.isArray(body.product_ids)
    ? [...new Set(body.product_ids.filter(x => typeof x === 'string' && ID_RE.test(x)))].slice(0, 8) : [];
  const audience = AUDIENCES[body.audience] ? body.audience : 'all';
  return { draft: { subject, heading, message, product_ids, audience } };
}

/* ── public: unsubscribe ── */
async function unsubscribe(req, res) {
  const u = String(req.query.u || '');
  const t = String(req.query.t || '');
  const good = /^[0-9a-f-]{36}$/i.test(u) && t.length === 32 &&
    crypto.timingSafeEqual(Buffer.from(t), Buffer.from(unsubToken(u)));
  // GET only shows a button: email scanners open links by themselves, and that must not
  // unsubscribe anyone. The button POSTs back here, which does it.
  const done = good && req.method === 'POST';
  if (done) await pool.query('UPDATE users SET marketing_opt_in = false WHERE id = $1', [u]).catch(() => {});
  const body = !good ? 'This unsubscribe link is not valid. You can turn offers off in My Account on our website.'
    : done ? "You're unsubscribed. We won't send you offers by email any more. Order updates still arrive as usual."
      : `Stop receiving offers and new-arrival emails from Abs Fragrances?</p>
         <form method="post"><button type="submit" style="background:#163846;color:#fff;border:0;padding:12px 26px;font-size:14px;cursor:pointer">Unsubscribe</button></form><p>`;
  res.status(good ? 200 : 400).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Abs Fragrances</title>
    <div style="font-family:Arial,Helvetica,sans-serif;color:#163846;max-width:460px;margin:12vh auto;padding:0 20px;text-align:center">
      <div style="font-size:24px;margin-bottom:18px">Abs<span style="color:#c4a270">.</span> Fragrances</div>
      <p style="font-size:16px;line-height:1.6">${body}</p>
      <p><a href="${esc(SITE)}/account.html" style="color:#163846">My Account</a> · <a href="${esc(SITE)}" style="color:#163846">Back to the shop</a></p>
    </div>`);
}
router.get('/unsubscribe', unsubscribe);
router.post('/unsubscribe', unsubscribe);

/* ── admin ── */
router.get('/audience', requireAuth, requireAdmin, async (req, res) => {
  try {
    const counts = {};
    for (const key of Object.keys(AUDIENCES)) {
      counts[key] = (await pool.query(`SELECT COUNT(*)::int AS n FROM (${audienceSql(key)}) x`)).rows[0].n;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ counts, labels: Object.fromEntries(Object.entries(AUDIENCES).map(([k, v]) => [k, v.label])), email_ready: mailAvailable() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not count subscribers' });
  }
});

router.get('/campaigns', requireAuth, requireAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, subject, audience, status, recipients, sent_count, failed_count, created_at, finished_at,
              (status = 'sending' AND created_at < now() - interval '3 hours') AS interrupted
         FROM email_campaigns ORDER BY created_at DESC LIMIT 30`);
    res.set('Cache-Control', 'no-store');
    res.json({ campaigns: r.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load campaigns' });
  }
});

router.post('/campaigns/test', requireAuth, requireAdmin, async (req, res) => {
  const { error, draft } = readDraft(req.body || {});
  if (error) return res.status(400).json({ error });
  if (!mailAvailable()) return res.status(503).json({ error: 'Email is not set up on the server yet (EMAIL_PROVIDER and EMAIL_FROM on Render).' });
  try {
    const me = (await pool.query('SELECT name, email FROM users WHERE id = $1', [req.user.id])).rows[0];
    const products = await loadProducts(draft.product_ids);
    const api = apiOrigin(req);
    const content = { ...draft, products, api, name: me.name, unsubUrl: null };
    const ok = await sendMail({ to: me.email, subject: '[Test] ' + draft.subject, html: campaignHtml(content), text: campaignText(content) });
    if (!ok) return res.status(502).json({ error: 'The email provider did not accept the test email. Check the server log.' });
    res.json({ sent_to: me.email });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not send the test email' });
  }
});

router.post('/campaigns', requireAuth, requireAdmin, async (req, res) => {
  const { error, draft } = readDraft(req.body || {});
  if (error) return res.status(400).json({ error });
  if (!mailAvailable()) return res.status(503).json({ error: 'Email is not set up on the server yet (EMAIL_PROVIDER and EMAIL_FROM on Render).' });
  try {
    const busy = await pool.query(`SELECT 1 FROM email_campaigns WHERE status = 'sending' AND created_at > now() - interval '3 hours'`);
    if (busy.rows[0]) return res.status(409).json({ error: 'Another campaign is still being sent. Please wait until it finishes.' });
    const recipients = (await pool.query(audienceSql(draft.audience))).rows;
    if (!recipients.length) return res.status(400).json({ error: 'Nobody in this audience has agreed to receive offers yet.' });
    const products = await loadProducts(draft.product_ids);
    const api = apiOrigin(req);
    const c = (await pool.query(
      `INSERT INTO email_campaigns (subject, heading, message, product_ids, audience, recipients, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, subject, audience, status, recipients, sent_count, failed_count, created_at`,
      [draft.subject, draft.heading, draft.message, draft.product_ids, draft.audience, recipients.length, req.user.id])).rows[0];
    res.status(201).json({ campaign: c });
    // Sent one by one after the response, with a short gap, so a big list never times out.
    setImmediate(() => sendCampaign(c.id, draft, products, recipients, api));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not start the campaign' });
  }
});

async function sendCampaign(id, draft, products, recipients, api) {
  let sent = 0; let failed = 0;
  for (const [i, u] of recipients.entries()) {
    // Skip anyone who unsubscribed after the campaign started.
    const still = (await pool.query('SELECT marketing_opt_in FROM users WHERE id = $1', [u.id]).catch(() => ({ rows: [] }))).rows[0];
    if (still && still.marketing_opt_in) {
      const unsubUrl = `${api}/api/marketing/unsubscribe?u=${u.id}&t=${unsubToken(u.id)}`;
      const content = { ...draft, products, api, name: u.name, unsubUrl };
      const ok = await sendMail({ to: u.email, subject: draft.subject, html: campaignHtml(content), text: campaignText(content) });
      if (ok) sent++; else failed++;
      await new Promise(r => setTimeout(r, SEND_GAP_MS));
    }
    if (i % 10 === 9) {
      await pool.query('UPDATE email_campaigns SET sent_count = $2, failed_count = $3 WHERE id = $1', [id, sent, failed]).catch(() => {});
    }
  }
  await pool.query(
    `UPDATE email_campaigns SET sent_count = $2, failed_count = $3, finished_at = now(),
       status = CASE WHEN $2 = 0 AND $3 > 0 THEN 'failed' ELSE 'sent' END WHERE id = $1`, [id, sent, failed])
    .catch(err => console.error('[campaign] could not save the result:', err.message));
  console.log(`[campaign] #${id} done: ${sent} sent, ${failed} failed`);
}

module.exports = router;
module.exports._test = { campaignHtml, unsubToken };
