/**
 * "Back in stock" emails. Called when the admin switches a perfume from Out of stock
 * to In stock. Each waiting request gets one email and is then marked notified, so a
 * later out → in switch only reaches people who asked again.
 */
const { pool } = require('./db');
const { sendMail } = require('./mailer');

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SITE = (process.env.PUBLIC_SITE_URL || 'https://www.abs-fragrances.com').replace(/\/$/, '');

async function notifyRestock(productId) {
  try {
    const p = (await pool.query('SELECT id, name, in_stock FROM products WHERE id = $1', [productId])).rows[0];
    if (!p || !p.in_stock) return;
    // Claim the rows first, so two quick saves can't email the same person twice.
    const claimed = await pool.query(
      `UPDATE restock_requests SET notified_at = now()
       WHERE product_id = $1 AND notified_at IS NULL RETURNING id, email`,
      [productId]
    );
    const url = `${SITE}/perfume/${encodeURIComponent(p.id)}`;
    for (const r of claimed.rows) {
      const ok = await sendMail({
        to: r.email,
        subject: `${p.name} is back in stock`,
        text: `Good news — ${p.name} is back in stock at Abs Fragrances.\n\nOrder it here: ${url}\n\nYou asked us to tell you when it returned. This is the only email you'll get about it.`,
        html: `<div style="background:#f6f4ef;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#163846">
          <div style="max-width:520px;margin:0 auto;background:#fff;padding:28px">
            <div style="font-size:22px;letter-spacing:.04em;margin-bottom:18px">Abs<span style="color:#c4a270">.</span> Fragrances</div>
            <h2 style="font-size:18px;margin:0 0 14px">${esc(p.name)} is back in stock</h2>
            <p style="font-size:14px;line-height:1.6">You asked us to let you know when it returned — it's available again now.</p>
            <p style="margin:22px 0"><a href="${esc(url)}" style="background:#163846;color:#fff;padding:12px 22px;text-decoration:none;font-size:13px;letter-spacing:.08em;text-transform:uppercase">View perfume</a></p>
            <p style="font-size:12px;color:#888">This is the only email you'll get about this request.</p>
          </div></div>`,
      });
      // Not sent (mail not configured / provider error) → put it back in the queue for next time.
      if (!ok) await pool.query('UPDATE restock_requests SET notified_at = NULL WHERE id = $1', [r.id]).catch(() => {});
    }
  } catch (err) {
    console.error('[mail] notifyRestock failed:', err.message);
  }
}

module.exports = { notifyRestock };
