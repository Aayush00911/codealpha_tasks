const express = require('express');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 7;

app.use(express.json({ limit: '50kb' }));

// ---- Helpers ---------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)')
    .run(token, userId, Date.now() + maxAge * 1000);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
}

function clean(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please log in to continue.' });
  next();
}

// ---- Session middleware: attaches req.user -------------------------------
app.use((req, res, next) => {
  req.user = null;
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid) {
    const row = db.prepare(
      `SELECT u.id, u.name, u.email FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ?`
    ).get(sid, Date.now());
    if (row) req.user = row;
  }
  next();
});

// ---- Auth ------------------------------------------------------------------
app.post('/api/register', (req, res) => {
  const name = clean(req.body?.name, 80);
  const email = clean(req.body?.email, 120).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!name) throw new HttpError(400, 'Enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    throw new HttpError(409, 'An account with this email already exists. Try logging in.');
  }

  const result = db.prepare('INSERT INTO users (name, email, password_hash, created_at) VALUES (?,?,?,?)')
    .run(name, email, hashPassword(password), Date.now());
  const userId = Number(result.lastInsertRowid);
  startSession(res, userId);
  res.status(201).json({ user: { id: userId, name, email } });
});

app.post('/api/login', (req, res) => {
  const email = clean(req.body?.email, 120).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  startSession(res, user.id);
  res.json({ user: { id: user.id, name: user.name, email: user.email } });
});

app.post('/api/logout', (req, res) => {
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(sid);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json({ user: req.user }));

// ---- Products --------------------------------------------------------------
app.get('/api/products', (req, res) => {
  const q = clean(req.query.q, 60);
  const category = clean(req.query.category, 40);
  const where = [];
  const params = [];
  if (q) { where.push('(name LIKE ? OR description LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (category) { where.push('category = ?'); params.push(category); }
  const sql = `SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id`;
  const categories = db.prepare('SELECT DISTINCT category FROM products ORDER BY category').all().map(r => r.category);
  res.json({ products: db.prepare(sql).all(...params), categories });
});

app.get('/api/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(req.params.id));
  if (!product) throw new HttpError(404, 'Product not found.');
  res.json({ product });
});

// ---- Orders ----------------------------------------------------------------
// The cart lives in the browser. The server never trusts prices from the client:
// it re-reads prices and stock from the database inside a transaction.
app.post('/api/orders', requireAuth, (req, res) => {
  const { items, shipping } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'Your cart is empty.');
  if (items.length > 50) throw new HttpError(400, 'Too many items in one order.');

  const ship = {
    name: clean(shipping?.name, 80),
    address: clean(shipping?.address, 160),
    city: clean(shipping?.city, 80),
    postal: clean(shipping?.postal, 20),
  };
  if (!ship.name || !ship.address || !ship.city || !ship.postal) {
    throw new HttpError(400, 'Fill in all shipping fields.');
  }

  // Merge duplicate product ids and validate quantities.
  const wanted = new Map();
  for (const it of items) {
    const id = Number(it?.id);
    const qty = Number(it?.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 99) {
      throw new HttpError(400, 'Invalid item in cart.');
    }
    wanted.set(id, (wanted.get(id) || 0) + qty);
  }

  db.exec('BEGIN');
  try {
    let total = 0;
    const lines = [];
    for (const [id, qty] of wanted) {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!p) throw new HttpError(400, 'A product in your cart no longer exists.');
      if (p.stock < qty) {
        throw new HttpError(409, p.stock === 0
          ? `${p.name} is out of stock.`
          : `Only ${p.stock} of ${p.name} left in stock.`);
      }
      total += p.price_cents * qty;
      lines.push({ p, qty });
    }

    const order = db.prepare(
      `INSERT INTO orders (user_id, total_cents, status, ship_name, ship_address, ship_city, ship_postal, created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    ).run(req.user.id, total, 'placed', ship.name, ship.address, ship.city, ship.postal, Date.now());
    const orderId = Number(order.lastInsertRowid);

    const addItem = db.prepare(
      'INSERT INTO order_items (order_id, product_id, name, unit_price_cents, quantity) VALUES (?,?,?,?,?)'
    );
    const takeStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
    for (const { p, qty } of lines) {
      addItem.run(orderId, p.id, p.name, p.price_cents, qty);
      takeStock.run(qty, p.id);
    }

    db.exec('COMMIT');
    res.status(201).json({ id: orderId, total_cents: total });
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
});

app.get('/api/orders', requireAuth, (req, res) => {
  const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
  const itemsStmt = db.prepare('SELECT * FROM order_items WHERE order_id = ?');
  for (const o of orders) o.items = itemsStmt.all(o.id);
  res.json({ orders });
});

// ---- Static frontend + error handling -------------------------------------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request body.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Try again.' });
});

// Clear expired sessions at start-up and hourly.
const sweep = () => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
sweep();
setInterval(sweep, 60 * 60 * 1000).unref();

if (require.main === module) {
  app.listen(PORT, () => console.log(`Store running at http://localhost:${PORT}`));
}
module.exports = app;
