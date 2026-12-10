// SQLite database (built into Node 22.13+, no native modules to compile).
const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'store.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),  -- price in paise (100 paise = ₹1)
  description TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  color       TEXT NOT NULL,   -- glaze colour, used to draw the product illustration
  shape       TEXT NOT NULL    -- mug | bowl | vase | plate
);

CREATE TABLE IF NOT EXISTS orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  total_cents INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'placed',
  ship_name   TEXT NOT NULL,
  ship_address TEXT NOT NULL,
  ship_city   TEXT NOT NULL,
  ship_postal TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id       INTEGER NOT NULL REFERENCES products(id),
  name             TEXT NOT NULL,            -- snapshot at purchase time
  unit_price_cents INTEGER NOT NULL,         -- snapshot at purchase time
  quantity         INTEGER NOT NULL CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
`);

// ---- Seed products on first run -------------------------------------------
const seed = [
  ['Harbour Mug', 'Mugs', 64900, 'A heavy 12 oz mug with a thumb rest and a deep cobalt glaze.', 'Stoneware, dishwasher safe. 12 oz / 350 ml.', 24, '#2C4A7A', 'mug'],
  ['Morning Mug', 'Mugs', 59900, 'A tall, narrow mug that keeps coffee hot for longer.', 'Stoneware, dishwasher safe. 10 oz / 300 ml.', 30, '#C79A3B', 'mug'],
  ['Celadon Mug', 'Mugs', 64900, 'Soft green glaze that pools darker around the rim.', 'Stoneware, dishwasher safe. 12 oz / 350 ml.', 18, '#8FB39A', 'mug'],
  ['Night Mug', 'Mugs', 69900, 'Matte charcoal outside, glossy white inside.', 'Stoneware, hand wash recommended. 12 oz / 350 ml.', 12, '#3A3F47', 'mug'],
  ['Noodle Bowl', 'Bowls', 79900, 'Wide and deep, made for ramen, soup or cereal.', 'Stoneware, microwave and dishwasher safe. 24 oz / 700 ml.', 20, '#7A2E3A', 'bowl'],
  ['Rice Bowl', 'Bowls', 54900, 'A small footed bowl that sits well in one hand.', 'Stoneware, microwave and dishwasher safe. 12 oz / 350 ml.', 35, '#D9D3C4', 'bowl'],
  ['Serving Bowl', 'Bowls', 129900, 'A large bowl for salads, pasta or fruit on the table.', 'Stoneware, dishwasher safe. 10 in / 25 cm wide.', 8, '#2C4A7A', 'bowl'],
  ['Pinch Vase', 'Vases', 109900, 'Pinched at the neck to hold a few stems in place.', 'Stoneware, waterproof glaze inside. 7 in / 18 cm tall.', 14, '#8FB39A', 'vase'],
  ['Tall Bottle Vase', 'Vases', 139900, 'A slim bottle shape for a single branch or dried grasses.', 'Stoneware, waterproof glaze inside. 12 in / 30 cm tall.', 6, '#C79A3B', 'vase'],
  ['Ember Vase', 'Vases', 119900, 'Round belly, short neck, and a deep red glaze.', 'Stoneware, waterproof glaze inside. 8 in / 20 cm tall.', 0, '#7A2E3A', 'vase'],
  ['Dinner Plate', 'Plates', 74900, 'A flat, 10-inch plate with a raised edge for sauces.', 'Stoneware, microwave and dishwasher safe. 10 in / 25 cm.', 40, '#D9D3C4', 'plate'],
  ['Side Plate', 'Plates', 49900, 'The right size for toast, cheese or a slice of cake.', 'Stoneware, microwave and dishwasher safe. 7 in / 18 cm.', 40, '#3A3F47', 'plate'],
];

if (db.prepare('SELECT COUNT(*) AS n FROM products').get().n === 0) {
  const insert = db.prepare(
    'INSERT INTO products (name, category, price_cents, description, details, stock, color, shape) VALUES (?,?,?,?,?,?,?,?)'
  );
  db.exec('BEGIN');
  try {
    for (const row of seed) insert.run(...row);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = db;
