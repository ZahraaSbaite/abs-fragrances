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
