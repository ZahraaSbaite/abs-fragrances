const jwt = require('jsonwebtoken');
const { pool, schemaReady } = require('../db');

// Verifies the Bearer token AND that the account still exists with the same
// token_version (bumped on password change / reset, which signs out every other
// session). The role comes from the database, not the token, so a removed admin
// loses access immediately. Resolves to { id, email, role } or null.
async function userFromRequest(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  let payload;
  try { payload = jwt.verify(token, process.env.JWT_SECRET); } catch { return null; }
  await schemaReady();
  const r = await pool.query('SELECT id, email, role, token_version FROM users WHERE id = $1', [payload.id]);
  const u = r.rows[0];
  if (!u || (u.token_version || 0) !== (payload.tv || 0)) return null;
  return { id: u.id, email: u.email, role: u.role };
}

// Attaches req.user = { id, email, role }. Rejects with 401 if missing/invalid —
// use on any route that requires login.
async function requireAuth(req, res, next) {
  try {
    const user = await userFromRequest(req);
    if (!user) return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    req.user = user;
    next();
  } catch (err) { next(err); }
}

// Like requireAuth, but a missing/invalid token just means "guest" (req.user = null).
// Used by checkout so a signed-in customer's order is linked to their account.
async function optionalAuth(req, res, next) {
  try { req.user = await userFromRequest(req); } catch { req.user = null; }
  next();
}

// Use after requireAuth on routes only admins should reach (e.g. product management).
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

module.exports = { requireAuth, optionalAuth, requireAdmin };
