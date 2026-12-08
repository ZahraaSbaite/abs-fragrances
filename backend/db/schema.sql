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
