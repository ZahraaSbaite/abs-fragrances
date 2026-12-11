const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle Postgres client', err);
});

// Columns added after launch. They are created here on startup (safe to repeat), so the
// live database needs no manual migration. Routes that read them wait on schemaReady()
// first; if the database was unreachable, the next request tries again.
let _schema = null;
function schemaReady() {
  if (!_schema) {
    _schema = pool.query(`
      ALTER TABLE products ADD COLUMN IF NOT EXISTS inspired_by TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS family TEXT;
      ALTER TABLE products ADD COLUMN IF NOT EXISTS occasions TEXT[] NOT NULL DEFAULT '{}';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS seasons TEXT[] NOT NULL DEFAULT '{}';
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS delivery_info TEXT;
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS returns_info TEXT;
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS payment_info TEXT;
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS authenticity_info TEXT;

      -- Sessions + password reset (used by admins and customers).
      ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS password_resets (
        id          BIGSERIAL PRIMARY KEY,
        user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash   TEXT NOT NULL,
        expires_at  TIMESTAMPTZ NOT NULL,
        attempts    INTEGER NOT NULL DEFAULT 0,
        used        BOOLEAN NOT NULL DEFAULT false,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Phase 2: customer accounts keep their wishlist / recently viewed on the server.
      CREATE TABLE IF NOT EXISTS user_lists (
        user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind         TEXT NOT NULL CHECK (kind IN ('wishlist', 'recent')),
        product_ids  TEXT[] NOT NULL DEFAULT '{}',
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, kind)
      );

      -- Phase 2: "email me when it's back in stock".
      CREATE TABLE IF NOT EXISTS restock_requests (
        id           BIGSERIAL PRIMARY KEY,
        product_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        email        TEXT NOT NULL,
        user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        notified_at  TIMESTAMPTZ
      );
      CREATE UNIQUE INDEX IF NOT EXISTS restock_waiting_unique
        ON restock_requests (product_id, email) WHERE notified_at IS NULL;

      -- Phase 2: gift orders, customer cancellations and returns.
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
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS gift_wrap_cents INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS return_days INTEGER NOT NULL DEFAULT 7;

      -- "Only a few left" flag, set by the admin on a perfume that is still in stock.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock BOOLEAN NOT NULL DEFAULT false;

      -- In-site notifications for signed-in customers about perfumes they saved:
      -- on sale, only a few left, back in stock.
      CREATE TABLE IF NOT EXISTS notifications (
        id          BIGSERIAL PRIMARY KEY,
        user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id  TEXT REFERENCES products(id) ON DELETE CASCADE,
        kind        TEXT NOT NULL CHECK (kind IN ('sale', 'low_stock', 'restock')),
        message     TEXT NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        read_at     TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
      -- Payment: when it was confirmed as paid, and the customer's proof (Wish Money screenshot).
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof TEXT;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof_at TIMESTAMPTZ;
      -- When the order was sent to the admin. Cash orders: at once. Wish Money: when the customer
      -- taps Done after paying. Adding the column fills existing orders, so none disappear.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT now();
      -- Order updates (placed / status changed) also show up as notifications, next to the email.
      ALTER TABLE notifications ADD COLUMN IF NOT EXISTS order_id TEXT REFERENCES orders(id) ON DELETE CASCADE;
      ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
      ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
        CHECK (kind IN ('sale', 'low_stock', 'restock', 'order'));

      -- Every bulk price change, so the last one can be undone.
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

      -- Timed flash sales: start and end by themselves. While one is running, the perfume's
      -- sale_price_cents holds the flash price and sale_ends_at says when it stops
      -- (NULL = an ordinary sale that stays on until the admin ends it).
      ALTER TABLE products ADD COLUMN IF NOT EXISTS sale_ends_at TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS flash_sales (
        id           BIGSERIAL PRIMARY KEY,
        name         TEXT NOT NULL,
        percent      NUMERIC NOT NULL CHECK (percent > 0 AND percent < 100),
        round_mode   TEXT NOT NULL DEFAULT 'cent',
        gender       TEXT,
        brand_id     TEXT,
        product_ids  TEXT[],
        starts_at    TIMESTAMPTZ NOT NULL,
        ends_at      TIMESTAMPTZ NOT NULL,
        status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'ended', 'cancelled')),
        created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
        CHECK (ends_at > starts_at)
      );
      CREATE TABLE IF NOT EXISTS flash_sale_items (
        flash_sale_id    BIGINT NOT NULL REFERENCES flash_sales(id) ON DELETE CASCADE,
        product_id       TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        sale_price_cents INTEGER NOT NULL,
        prev_sale_cents  INTEGER,
        PRIMARY KEY (flash_sale_id, product_id)
      );

      -- Best Sellers / New Arrivals badges worked out from real orders and dates.
      ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS auto_badges BOOLEAN NOT NULL DEFAULT true;

      -- Marketing emails: only to customers who ticked "send me offers".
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
    `)
      .catch(err => { _schema = null; throw err; });
  }
  return _schema;
}
schemaReady().catch(err => console.error('Startup migration failed (will retry on next request):', err.message));

// Express middleware form, for routers whose queries use productCols().
async function requireSchema(req, res, next) {
  try { await schemaReady(); next(); } catch (err) { next(err); }
}

module.exports = { pool, schemaReady, requireSchema };
