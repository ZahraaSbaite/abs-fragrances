const express = require('express');
const { pool, requireSchema } = require('../db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { invalidateBadges } = require('../badges');

const router = express.Router();
router.use(requireSchema); // store-information columns are added on startup

// GET /api/settings — public, read by every page to fill in WhatsApp/social links
router.get('/', async (req, res) => {
  try {
    const result = await pool.query("SELECT * FROM site_settings WHERE id = 'main'");
    res.json({ settings: result.rows[0] || {} });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch settings' });
  }
});

// PUT /api/settings — admin only
router.put('/', requireAuth, requireAdmin, async (req, res) => {
  const fields = ['whatsapp_number', 'facebook_url', 'instagram_url', 'tiktok_url', 'email', 'wish_money_number',
    'delivery_info', 'returns_info', 'payment_info', 'authenticity_info'];
  const updates = [];
  const params = [];

  for (const field of fields) {
    if (req.body[field] !== undefined) {
      const v = req.body[field];
      params.push(typeof v === 'string' && v.trim() ? v.trim().slice(0, 2000) : null);
      updates.push(`${field} = $${params.length}`);
    }
  }
  // Whole-number settings: gift wrapping fee (cents) and the return window (days).
  const INT_FIELDS = { gift_wrap_cents: [0, 100000], return_days: [0, 90] };
  for (const [field, [min, max]] of Object.entries(INT_FIELDS)) {
    if (req.body[field] === undefined) continue;
    const n = Number(req.body[field]);
    if (!Number.isInteger(n) || n < min || n > max) {
      return res.status(400).json({ error: field === 'return_days' ? 'Return window must be 0–90 days' : 'Gift wrapping fee must be between $0 and $1000' });
    }
    params.push(n);
    updates.push(`${field} = $${params.length}`);
  }
  // On/off settings.
  for (const field of ['auto_badges']) {
    if (req.body[field] === undefined) continue;
    params.push(req.body[field] === true);
    updates.push(`${field} = $${params.length}`);
  }
  if (!updates.length) return res.status(400).json({ error: 'No fields to update' });
  updates.push('updated_at = now()');

  try {
    const result = await pool.query(
      `UPDATE site_settings SET ${updates.join(', ')} WHERE id = 'main' RETURNING *`,
      params
    );
    invalidateBadges(); // the automatic badges switch takes effect straight away
    res.json({ settings: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

module.exports = router;
