-- Abs Fragrances — database schema
-- Run this once against your Postgres database (see db/setup.js for automated setup + seeding)

CREATE EXTENSION IF NOT EXISTS pgcrypto; -- for gen_random_uuid()

-- ─────────────────────────────────────────────
-- BRANDS
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS brands (
  id        TEXT PRIMARY KEY,        -- e.g. 'rasasi'
  name      TEXT NOT NULL,           -- e.g. 'Rasasi'
  logo      TEXT,                    -- emoji or icon, kept from the old frontend data
  logo_url  TEXT                     -- uploaded/linked logo image, shown instead of the emoji when present
);

-- Safe to re-run against a database where `brands` already exists without this column.
ALTER TABLE brands ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- ─────────────────────────────────────────────
-- USERS
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
  phone         TEXT,
  address       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────
-- PRODUCTS
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
  id           TEXT PRIMARY KEY,          -- keep readable slugs like 'shuhrah', 'hawasRasasi'
  name         TEXT NOT NULL,
  brand_id     TEXT REFERENCES brands(id) ON DELETE SET NULL,
  gender       TEXT NOT NULL CHECK (gender IN ('Men', 'Women', 'Unisex', 'Musk')),
  notes        TEXT[] DEFAULT '{}',       -- e.g. {'Bergamot','Saffron','Rose Oud'}
  short_desc   TEXT,
  full_desc    TEXT,
  badge        TEXT,                      -- e.g. 'Bestseller', 'New Arrival'
  badge_class  TEXT,                      -- e.g. 'badge-best'
  price_cents  INTEGER NOT NULL DEFAULT 0,
  intensity    TEXT,                      -- 'Light' | 'Moderate' | 'Strong' | 'Intense'
  in_stock     BOOLEAN NOT NULL DEFAULT true,
  image_url    TEXT,
  is_featured  BOOLEAN NOT NULL DEFAULT false, -- shown in the homepage "Our Signature Scents" section
  inspired_by  TEXT,                      -- the original it is inspired by, e.g. 'Dior Sauvage' (searchable)
  is_inspired  BOOLEAN NOT NULL DEFAULT false, -- premium-quality "inspired by" fragrance, not an original — shown with a disclosure badge, independent of the Bestseller/New Arrival badge
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe to re-run against a database where `products` already exists without these columns.
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_inspired BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN IF NOT EXISTS inspired_by TEXT;
-- Discovery tags (admin-set). family: one of Woody/Floral/Oriental/Fresh/Gourmand/Citrus/Aquatic/Fruity/Spicy/Musky/Leather/Oud
ALTER TABLE products ADD COLUMN IF NOT EXISTS family TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS occasions TEXT[] NOT NULL DEFAULT '{}'; -- Everyday/Office/Evening/Special Occasion
ALTER TABLE products ADD COLUMN IF NOT EXISTS seasons TEXT[] NOT NULL DEFAULT '{}';   -- Spring/Summer/Autumn/Winter

CREATE INDEX IF NOT EXISTS idx_products_brand  ON products(brand_id);
CREATE INDEX IF NOT EXISTS idx_products_gender ON products(gender);
CREATE INDEX IF NOT EXISTS idx_products_featured ON products(is_featured);

-- ─────────────────────────────────────────────
-- ORDERS
-- Guest checkout: user_id stays NULL for all customer orders now.
-- Only admins ever log in, so this column is kept only for legacy/back-office reference.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id                TEXT PRIMARY KEY,          -- e.g. 'ORD-1731593200000'
  user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  customer_name     TEXT NOT NULL,
  customer_phone    TEXT NOT NULL,
  customer_email    TEXT,                      -- optional
  customer_address  TEXT NOT NULL,
  location_url      TEXT,                      -- optional Google Maps link from "Share my location"
  payment_method    TEXT NOT NULL DEFAULT 'Cash on Delivery',
  note              TEXT,
  status            TEXT NOT NULL DEFAULT 'Pending'
                      CHECK (status IN ('Pending', 'Pending Payment', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled')),
  subtotal_cents    INTEGER NOT NULL,
  delivery_cents    INTEGER NOT NULL DEFAULT 500,
  total_cents       INTEGER NOT NULL,
  placed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Safe to re-run against a database where `orders` already exists without these columns.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS location_url TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'Cash on Delivery';
-- 'Pending Payment' = a Wish Money order awaiting manual payment confirmation
-- by the admin, before it becomes a normal 'Pending' order to fulfill.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('Pending', 'Pending Payment', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled'));

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);

CREATE TABLE IF NOT EXISTS order_items (
  id             SERIAL PRIMARY KEY,
  order_id       TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id     TEXT REFERENCES products(id) ON DELETE SET NULL,
  product_name   TEXT NOT NULL,   -- snapshot, so it's preserved even if product is later edited/deleted
  price_cents    INTEGER NOT NULL, -- snapshot of price at time of order
  quantity       INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

-- ─────────────────────────────────────────────
-- REVIEWS
-- Customer testimonials shown on the homepage. Anyone can submit one
-- (published immediately, no moderation queue); admin can delete any
-- review. Seeded starter rows come from db/seed-data.js.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS reviews (
  id               TEXT PRIMARY KEY,
  stars            INTEGER NOT NULL DEFAULT 5 CHECK (stars BETWEEN 1 AND 5),
  review_text      TEXT NOT NULL,
  author_name      TEXT NOT NULL,
  author_location  TEXT,
  product_label    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────
-- CATEGORIES
-- Admin-managed, independent of the fixed products.gender field
-- (Men/Women/Unisex/Musk) — this is a separate curated list, e.g. for
-- a marketing/collections showcase, that admin can freely add to.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS categories (
  id           TEXT PRIMARY KEY,        -- e.g. 'signature-line'
  name         TEXT NOT NULL,           -- e.g. 'Signature Line'
  icon         TEXT,                    -- emoji, e.g. '✨'
  description  TEXT,                    -- short blurb shown under the name
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────
-- MESSAGES
-- Submissions from the "Send us a Message" contact form. Saved here
-- instead of relying on the visitor's own email client — admin reads
-- them in the dashboard and replies manually via email or WhatsApp
-- using the contact info given.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT,
  inquiry_type   TEXT,
  message_text   TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────
-- SITE SETTINGS
-- Single-row table for the WhatsApp business number and social links,
-- editable from the admin dashboard instead of being hardcoded across
-- every page. The frontend fetches this once and fills in every
-- WhatsApp/Facebook/Instagram/TikTok/Email link on the site.
-- ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS site_settings (
  id                 TEXT PRIMARY KEY DEFAULT 'main',
  whatsapp_number    TEXT,             -- digits only, e.g. '96178901234'
  facebook_url       TEXT,
  instagram_url      TEXT,
  tiktok_url         TEXT,
  email              TEXT,             -- e.g. 'absfragrances@gmail.com'
  wish_money_number  TEXT,             -- phone number customers send Wish Money payments to
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS wish_money_number TEXT;
-- Store information shown on product pages (blank = hidden)
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS delivery_info TEXT;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS returns_info TEXT;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS payment_info TEXT;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS authenticity_info TEXT;
INSERT INTO site_settings (id, whatsapp_number, instagram_url, tiktok_url)
  VALUES ('main', '96178901234', 'https://www.instagram.com/absfragrances?igsh=YmV2ZWRiNzRpZm5k', 'https://www.tiktok.com/@abs.fragrances?_r=1&_t=ZS-948wvGeNusK')
  ON CONFLICT (id) DO NOTHING;


-- ─────────────────────────────────────────────
-- SALES & BUNDLE OFFERS (see db/sales_bundles.sql for the standalone migration)
-- ─────────────────────────────────────────────
ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_price_cents INTEGER
  CHECK (sale_price_cents IS NULL OR sale_price_cents >= 0);
CREATE INDEX IF NOT EXISTS idx_products_sale ON products(sale_price_cents) WHERE sale_price_cents IS NOT NULL;

CREATE TABLE IF NOT EXISTS bundles (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  description  TEXT,
  image_url    TEXT,
  price_cents  INTEGER NOT NULL CHECK (price_cents >= 0),
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bundle_items (
  bundle_id   TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  product_id  TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity    INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  PRIMARY KEY (bundle_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_bundle_items_bundle ON bundle_items(bundle_id);

-- VISITOR ANALYTICS (one row per page view; also created automatically by src/routes/analytics.routes.js)
CREATE TABLE IF NOT EXISTS site_visits (
  id          BIGSERIAL PRIMARY KEY,
  visitor_id  TEXT NOT NULL,          -- random id kept in the visitor's browser (no personal data)
  path        TEXT,
  source      TEXT,                   -- Instagram / Google / Direct / ...; NULL for navigation within the site
  device      TEXT,                   -- Mobile / Tablet / Desktop
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_site_visits_created ON site_visits(created_at);

-- ─── SESSIONS + PASSWORD RESET (also created on startup by src/db.js) ───
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0; -- +1 signs out every session
CREATE TABLE IF NOT EXISTS password_resets (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  used        BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ─── PHASE 2: CUSTOMER ACCOUNTS (also created on startup by src/db.js) ───
-- Wishlist / recently viewed kept on the account, so they follow the customer between devices.
CREATE TABLE IF NOT EXISTS user_lists (
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('wishlist', 'recent')),
  product_ids  TEXT[] NOT NULL DEFAULT '{}',
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);

-- "Email me when it's back in stock". notified_at is set once the email has gone out.
CREATE TABLE IF NOT EXISTS restock_requests (
  id           BIGSERIAL PRIMARY KEY,
  product_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS restock_waiting_unique ON restock_requests (product_id, email) WHERE notified_at IS NULL;

-- Gift orders, customer cancellations and returns.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS is_gift BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gift_wrap BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gift_message TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS recipient_phone TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS gift_wrap_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS return_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN
  ('Pending', 'Pending Payment', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled', 'Return Requested', 'Returned'));
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id) WHERE user_id IS NOT NULL;
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS gift_wrap_cents INTEGER NOT NULL DEFAULT 0; -- gift wrapping fee (0 = free)
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS return_days INTEGER NOT NULL DEFAULT 7;     -- days after delivery a return can be requested

-- ─── NOTIFICATIONS, LOW STOCK, BULK PRICE CHANGES (also created on startup by src/db.js) ───
ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock BOOLEAN NOT NULL DEFAULT false; -- "Only a few left"

-- In-site notifications for signed-in customers about perfumes they saved.
CREATE TABLE IF NOT EXISTS notifications (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id  TEXT REFERENCES products(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('sale', 'low_stock', 'restock', 'order')),
  order_id    TEXT REFERENCES orders(id) ON DELETE CASCADE, -- set for kind 'order'
  message     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
-- Payment: when it was confirmed as paid, and the customer's proof (Wish Money screenshot, data: URL).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof_at TIMESTAMPTZ;
-- When the order reached the admin: at once for cash orders, on "Done" (after paying) for Wish Money.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT now();
-- Databases created before order notifications existed:
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS order_id TEXT REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('sale', 'low_stock', 'restock', 'order'));

-- Every bulk price change (Sales & Bundles → Change all prices), so the last one can be undone.
CREATE TABLE IF NOT EXISTS price_changes (
  id              BIGSERIAL PRIMARY KEY,
  batch_id        TEXT NOT NULL,
  product_id      TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  old_price_cents INTEGER NOT NULL,
  new_price_cents INTEGER NOT NULL,
  old_sale_cents  INTEGER,
  new_sale_cents  INTEGER,
  percent         NUMERIC NOT NULL,
  admin_id        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  undone_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_price_changes_batch ON price_changes(batch_id);

-- ─── FLASH SALES, AUTOMATIC BADGES, MARKETING EMAILS (also created on startup by src/db.js) ───
-- While a flash sale runs, sale_price_cents holds its price and sale_ends_at says when it stops.
ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_ends_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS flash_sales (
  id           BIGSERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  percent      NUMERIC NOT NULL CHECK (percent > 0 AND percent < 100),
  round_mode   TEXT NOT NULL DEFAULT 'cent',
  gender       TEXT,
  brand_id     TEXT,
  product_ids  TEXT[],                       -- NULL = every perfume matching gender/brand
  starts_at    TIMESTAMPTZ NOT NULL,
  ends_at      TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'ended', 'cancelled')),
  created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
-- The perfumes a flash sale actually changed, and their sale price before it (put back at the end).
CREATE TABLE IF NOT EXISTS flash_sale_items (
  flash_sale_id    BIGINT NOT NULL REFERENCES flash_sales(id) ON DELETE CASCADE,
  product_id       TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sale_price_cents INTEGER NOT NULL,
  prev_sale_cents  INTEGER,
  PRIMARY KEY (flash_sale_id, product_id)
);

-- Bestseller / New Arrival badges from real orders and dates (off = only the manual badges).
ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS auto_badges BOOLEAN NOT NULL DEFAULT true;

-- Marketing emails go only to customers who opted in.
ALTER TABLE users ADD COLUMN IF NOT EXISTS marketing_opt_in BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS email_campaigns (
  id            BIGSERIAL PRIMARY KEY,
  subject       TEXT NOT NULL,
  heading       TEXT,
  message       TEXT,
  product_ids   TEXT[] NOT NULL DEFAULT '{}',
  audience      TEXT NOT NULL DEFAULT 'all',
  status        TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  recipients    INTEGER NOT NULL DEFAULT 0,
  sent_count    INTEGER NOT NULL DEFAULT 0,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ
);
