require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./src/routes/auth.routes');
const productsRoutes = require('./src/routes/products.routes');
const ordersRoutes = require('./src/routes/orders.routes');
const reviewsRoutes = require('./src/routes/reviews.routes');
const categoriesRoutes = require('./src/routes/categories.routes');
const messagesRoutes = require('./src/routes/messages.routes');
const settingsRoutes = require('./src/routes/settings.routes');
const salesRoutes = require('./src/routes/sales.routes');
const bundlesRoutes = require('./src/routes/bundles.routes');
const analyticsRoutes = require('./src/routes/analytics.routes');
const chatRoutes = require('./src/routes/chat.routes');
const accountRoutes = require('./src/routes/account.routes');
const marketingRoutes = require('./src/routes/marketing.routes');
const { sweepFlashSales } = require('./src/flashSales');
const { schemaReady } = require('./src/db');

const app = express();
app.set('trust proxy', 1);

// Sets standard security headers (X-Content-Type-Options, X-Frame-Options,
// etc.). CSP/COEP are disabled — this API serves only JSON, no HTML/assets,
// so the default policies would only add noise without protecting anything.
// crossOriginResourcePolicy must be 'cross-origin' so the Vercel-hosted site can display
// the product images served from this API (helmet's default would block them).
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// gzip/brotli-style compression for JSON responses (product lists shrink a lot).
app.use(compression());

// FRONTEND_ORIGIN can be a single origin or a comma-separated list, so the
// site can be reachable from more than one domain during a hosting migration.
const allowedOrigins = (process.env.FRONTEND_ORIGIN || '*').split(',').map(o => o.trim());
app.use(cors({ origin: allowedOrigins.includes('*') ? '*' : allowedOrigins }));

// Body size limit. The default (100kb) was too small: product images are sent
// as base64 inside the JSON body, which made saves fail with
// "PayloadTooLargeError: request entity too large". 10mb allows images of
// roughly 7MB (base64 adds ~33% overhead).
const BODY_LIMIT = process.env.BODY_LIMIT || '10mb';
app.use(express.json({ limit: BODY_LIMIT }));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT }));

// Generous limit across the whole API so normal browsing is never affected,
// just abusive/automated traffic.
// Reading the catalog (perfumes, brands, photos, sales, bundles, settings) is not counted:
// those answers are cached, and many customers in Lebanon share one internet address
// (carrier-grade NAT), so counting them blocked real shoppers, who then saw the older
// saved catalog. Writes and everything else keep the limit; logins/orders have their own below.
const CATALOG_READ = /^\/(products|sales|bundles|settings|categories)(\/|$)/;
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false,
  skip: (req) => req.method === 'GET' && CATALOG_READ.test(req.path) }));
// Login gets its own tight limit — this is what actually matters for brute-force protection.
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in a few minutes.' } });
// Public write endpoints (guest checkout, reviews, contact form) get a
// moderate limit so they can't be used to flood the database with spam.
const writeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many submissions from this device. Please try again later.' } });

app.get('/api/health', (req, res) => res.json({ ok: true }));

app.use('/api/auth/login', loginLimiter);
// Sign-up and password-reset codes: tight limits so they can't be used to spam accounts or inboxes.
const accountLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts from this device. Please try again in a few minutes.' } });
app.post('/api/auth/register', accountLimiter);
app.use('/api/auth/forgot', accountLimiter);
app.post('/api/products/:id/notify', writeLimiter);
app.post('/api/orders', writeLimiter);
app.post('/api/orders/:id/payment-proof', writeLimiter);
app.post('/api/orders/:id/submit', writeLimiter);
app.post('/api/reviews', writeLimiter);
app.post('/api/messages', writeLimiter);
// Guests' browsers check their own orders' status about once a minute while the site is open.
app.post('/api/orders/status-check', rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false,
  message: { orders: [] } }));
app.get('/api/orders/track', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many lookups. Please try again in a few minutes.' } }));
// Visit tracking: one beacon per page view — plenty for real browsing, caps scripted floods.
// AI assistant: every message costs an API call, so cap it per device.
app.post('/api/chat', rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false,
  message: { error: 'You have sent a lot of messages. Please wait a few minutes and try again.' } }));
app.post('/api/analytics/visit', rateLimit({ windowMs: 15 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false }));

app.use('/api/auth', authRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/reviews', reviewsRoutes);
app.use('/api/categories', categoriesRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/bundles', bundlesRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/marketing', marketingRoutes);

// Fallback error handler
app.use((err, req, res, next) => {
  // Request body bigger than BODY_LIMIT (e.g. oversized image)
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request is too large. Please use a smaller image.' });
  }
  // Malformed JSON sent by the client
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`API running on http://localhost:${PORT}`));

// Flash sales start and end on time: checked every minute (and before product/checkout
// requests, see src/flashSales.js). Waits for the startup migration first.
const flashTimer = setInterval(() => {
  schemaReady().then(() => sweepFlashSales({ force: true }), () => {});
}, 60 * 1000);
flashTimer.unref();
schemaReady().then(() => sweepFlashSales({ force: true }), () => {});