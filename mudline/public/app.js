/* Shared helpers + per-page logic. Each HTML page sets <body data-page="..."> */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Amounts are stored in paise (100 paise = ₹1). Shown with Indian digit grouping, e.g. ₹1,299.
const money = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', {
  minimumFractionDigits: paise % 100 ? 2 : 0,
  maximumFractionDigits: 2,
});

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error((data && data.error) || 'Request failed. Try again.');
  return data;
}

/* ---- Cart (kept in localStorage so guests can shop before logging in) ---- */
const Cart = {
  get() { try { return JSON.parse(localStorage.getItem('cart')) || []; } catch { return []; } },
  save(items) { try { localStorage.setItem('cart', JSON.stringify(items)); } catch { /* storage unavailable */ } renderCartCount(); },
  add(id, qty = 1) {
    const items = this.get();
    const found = items.find((i) => i.id === id);
    if (found) found.qty = Math.min(99, found.qty + qty); else items.push({ id, qty });
    this.save(items);
  },
  setQty(id, qty) { this.save(this.get().map((i) => (i.id === id ? { ...i, qty } : i))); },
  remove(id) { this.save(this.get().filter((i) => i.id !== id)); },
  clear() { this.save([]); },
  count() { return this.get().reduce((n, i) => n + i.qty, 0); },
};

function renderCartCount() {
  const el = $('#cart-count');
  if (el) el.textContent = Cart.count();
}

function toast(message) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = message;
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

/* ---- Product illustrations (SVG drawn from each product's glaze colour) ---- */
function productArt(shape, color) {
  const shadow = '<ellipse cx="100" cy="170" rx="58" ry="6" fill="#000" opacity=".12"/>';
  const shapes = {
    mug: `${shadow}<rect x="55" y="58" width="90" height="100" rx="12" fill="${color}"/>
          <path d="M145 80h16a19 19 0 0 1 0 40h-16" fill="none" stroke="${color}" stroke-width="10"/>
          <rect x="55" y="58" width="90" height="12" rx="6" fill="#000" opacity=".2"/>`,
    bowl: `${shadow}<path d="M32 85H168A68 68 0 0 1 32 85Z" fill="${color}"/>
           <ellipse cx="100" cy="85" rx="68" ry="9" fill="#000" opacity=".22"/>
           <rect x="78" y="146" width="44" height="10" rx="3" fill="${color}"/>`,
    vase: `${shadow}<path d="M85 40h30v18c0 14 35 28 35 62 0 30-20 42-50 42s-50-12-50-42c0-34 35-48 35-62Z" fill="${color}"/>
           <ellipse cx="100" cy="40" rx="15" ry="4" fill="#000" opacity=".25"/>`,
    plate: `${shadow}<ellipse cx="100" cy="112" rx="82" ry="28" fill="${color}"/>
            <ellipse cx="100" cy="112" rx="58" ry="17" fill="#000" opacity=".14"/>`,
  };
  return `<svg viewBox="0 0 200 200" role="img" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
    <rect width="200" height="200" fill="${color}" opacity=".16"/>${shapes[shape] || shapes.bowl}</svg>`;
}

/* ---- Header / footer / auth state ---- */
let currentUser = null;

async function loadUser() {
  try { currentUser = (await api('/me')).user; } catch { currentUser = null; }
  return currentUser;
}

function renderHeader() {
  const header = $('#site-header');
  if (!header) return;
  const account = currentUser
    ? `<a href="/orders.html">My orders</a><span class="user">${esc(currentUser.name)}</span><button id="logout" type="button">Log out</button>`
    : `<a href="/login.html">Log in</a><a href="/register.html">Create account</a>`;
  header.className = 'site-header';
  header.innerHTML = `<div class="wrap">
    <a class="brand" href="/">Mudline Ceramics</a>
    <nav class="nav" aria-label="Main">
      <a href="/">Shop</a>${account}
      <a class="cart-link" href="/cart.html">Cart <span class="badge" id="cart-count">0</span></a>
    </nav></div>`;
  renderCartCount();
  const out = $('#logout');
  if (out) out.addEventListener('click', async () => { await api('/logout', { method: 'POST' }); location.href = '/'; });
}

function renderFooter() {
  const f = $('#site-footer');
  if (f) f.innerHTML = '<div class="wrap">Mudline Ceramics is a demo store. No real payments are taken.</div>';
}

// Only allow redirects to our own simple pages (avoids open-redirects).
function safeNext() {
  const n = new URLSearchParams(location.search).get('next');
  return n && /^[a-z]+\.html$/.test(n) ? '/' + n : '/';
}

/* ---- Pages ---- */
const pages = {
  async home() {
    const lineup = [['mug', '#2C4A7A'], ['vase', '#C79A3B'], ['bowl', '#8FB39A'], ['plate', '#7A2E3A']]
      .map(([s, c]) => productArt(s, c)).join('');
    $('#lineup').innerHTML = lineup;

    const grid = $('#grid'), chips = $('#chips'), search = $('#search');
    let category = '', timer;

    async function load() {
      const params = new URLSearchParams();
      if (search.value.trim()) params.set('q', search.value.trim());
      if (category) params.set('category', category);
      try {
        const { products, categories } = await api('/products?' + params);
        chips.innerHTML = ['All', ...categories].map((c) =>
          `<button class="chip" type="button" data-cat="${c === 'All' ? '' : esc(c)}" aria-pressed="${(c === 'All' ? '' : c) === category}">${esc(c)}</button>`).join('');
        grid.innerHTML = products.length ? products.map((p) => `
          <a class="card" href="/product.html?id=${p.id}">
            <div class="art">${productArt(p.shape, p.color)}</div>
            <h3>${esc(p.name)}</h3>
            <div class="meta"><span>${money(p.price_cents)}</span>${p.stock === 0 ? '<span class="tag">Sold out</span>' : ''}</div>
          </a>`).join('') : '<p class="empty">No products match your search. Try a different word or category.</p>';
      } catch (e) { grid.innerHTML = `<p class="msg">${esc(e.message)}</p>`; }
    }
    chips.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]');
      if (b) { category = b.dataset.cat; load(); }
    });
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 250); });
    load();
  },

  async product() {
    const root = $('#product');
    const id = Number(new URLSearchParams(location.search).get('id'));
    try {
      const { product: p } = await api('/products/' + id);
      document.title = `${p.name} | Mudline Ceramics`;
      const max = Math.min(p.stock, 10);
      root.innerHTML = `
        <div class="art">${productArt(p.shape, p.color)}</div>
        <div>
          <h1>${esc(p.name)}</h1>
          <p class="price">${money(p.price_cents)}</p>
          <p>${esc(p.description)}</p>
          ${p.stock === 0 ? '<p class="tag">Sold out</p>' : `
          <div class="buy">
            <label class="sr" for="qty" hidden>Quantity</label>
            <select id="qty" aria-label="Quantity">${Array.from({ length: max }, (_, i) => `<option>${i + 1}</option>`).join('')}</select>
            <button class="btn" id="add" type="button">Add to cart</button>
          </div>
          <p class="note">${p.stock <= 5 ? `Only ${p.stock} left.` : 'In stock.'}</p>`}
          <div class="details"><strong>Details.</strong> ${esc(p.details)}</div>
        </div>`;
      const add = $('#add');
      if (add) add.addEventListener('click', () => {
        const inCart = (Cart.get().find((i) => i.id === p.id) || { qty: 0 }).qty;
        const qty = Number($('#qty').value);
        if (inCart + qty > p.stock) return toast(`Only ${p.stock} in stock, and ${inCart} already in your cart.`);
        Cart.add(p.id, qty);
        toast(`${p.name} added to cart`);
      });
    } catch (e) {
      root.innerHTML = `<p class="empty">${esc(e.message)} <a href="/">Back to the shop</a></p>`;
    }
  },

  async cart() {
    const list = $('#cart-list'), side = $('#cart-side');
    let products = [];
    try { products = (await api('/products')).products; } catch (e) { list.innerHTML = `<p class="msg">${esc(e.message)}</p>`; return; }
    const byId = new Map(products.map((p) => [p.id, p]));

    function render() {
      // Drop items whose product vanished; clamp quantities to stock.
      let items = Cart.get().filter((i) => byId.has(i.id));
      if (items.length !== Cart.get().length) Cart.save(items);

      if (!items.length) {
        list.innerHTML = '<p class="empty">Your cart is empty. <a href="/">Browse the shop</a></p>';
        side.innerHTML = '';
        return;
      }
      let total = 0;
      list.innerHTML = items.map((i) => {
        const p = byId.get(i.id); total += p.price_cents * i.qty;
        return `<div class="line">
          <a class="art" href="/product.html?id=${p.id}">${productArt(p.shape, p.color)}</a>
          <div>
            <h3>${esc(p.name)}</h3>
            <div class="qty">
              <label for="q${p.id}" class="note">Qty</label>
              <input id="q${p.id}" type="number" min="1" max="${Math.max(1, p.stock)}" value="${i.qty}" data-id="${p.id}">
              <button class="link-btn" type="button" data-remove="${p.id}">Remove</button>
            </div>
            ${i.qty > p.stock ? `<p class="msg">Only ${p.stock} in stock.</p>` : ''}
          </div>
          <div class="sum">${money(p.price_cents * i.qty)}</div>
        </div>`;
      }).join('');

      const form = currentUser ? `
        <form id="checkout" novalidate>
          <div class="field"><label for="s-name">Full name</label><input id="s-name" name="name" value="${esc(currentUser.name)}" autocomplete="name" required></div>
          <div class="field"><label for="s-address">Street address</label><input id="s-address" name="address" autocomplete="street-address" required></div>
          <div class="field"><label for="s-city">City</label><input id="s-city" name="city" autocomplete="address-level2" required></div>
          <div class="field"><label for="s-postal">Postal code</label><input id="s-postal" name="postal" autocomplete="postal-code" required></div>
          <p class="msg" id="checkout-msg" role="alert"></p>
          <button class="btn block" type="submit">Place order</button>
          <p class="note">This is a demo. No payment is taken.</p>
        </form>` : `
        <p>Log in to place your order. Your cart will be waiting.</p>
        <a class="btn block" href="/login.html?next=cart.html">Log in</a>
        <p class="note"><a href="/register.html?next=cart.html">Create an account</a></p>`;
      side.innerHTML = `<div class="panel"><h2>Order summary</h2>
        <div class="total-row"><span>Total</span><span>${money(total)}</span></div>${form}</div>`;
    }

    list.addEventListener('change', (e) => {
      const input = e.target.closest('input[data-id]');
      if (!input) return;
      const qty = Math.max(1, Math.min(99, parseInt(input.value, 10) || 1));
      Cart.setQty(Number(input.dataset.id), qty);
      render();
    });
    list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-remove]');
      if (b) { Cart.remove(Number(b.dataset.remove)); render(); }
    });
    side.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target, msg = $('#checkout-msg'), btn = $('button[type=submit]', f);
      const data = Object.fromEntries(new FormData(f));
      btn.disabled = true; msg.textContent = '';
      try {
        const order = await api('/orders', { method: 'POST', body: { items: Cart.get(), shipping: data } });
        Cart.clear();
        location.href = '/orders.html?placed=' + order.id;
      } catch (err) {
        msg.textContent = err.message; btn.disabled = false;
        if (/log in/i.test(err.message)) location.href = '/login.html?next=cart.html';
      }
    });
    render();
  },

  auth() {
    const form = $('#auth-form'), msg = $('#auth-msg');
    const mode = document.body.dataset.mode;
    if (currentUser) { location.replace('/'); return; }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', form);
      btn.disabled = true; msg.textContent = '';
      try {
        await api(mode === 'register' ? '/register' : '/login', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
        location.href = safeNext();
      } catch (err) { msg.textContent = err.message; btn.disabled = false; }
    });
  },

  async orders() {
    const root = $('#orders');
    if (!currentUser) { location.replace('/login.html?next=orders.html'); return; }
    const placed = new URLSearchParams(location.search).get('placed');
    if (placed) $('#banner').innerHTML = `<div class="banner" role="status"><strong>Order #${esc(placed)} placed.</strong> Thank you! We'll pack it by hand.</div>`;
    try {
      const { orders } = await api('/orders');
      root.innerHTML = orders.length ? orders.map((o) => `
        <article class="order">
          <header>
            <strong>Order #${o.id}</strong>
            <span>${new Date(o.created_at).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
            <span class="status">${esc(o.status)}</span>
          </header>
          <ul>${o.items.map((i) => `<li><span>${esc(i.name)} × ${i.quantity}</span><span>${money(i.unit_price_cents * i.quantity)}</span></li>`).join('')}</ul>
          <p class="note">Ships to ${esc(o.ship_name)}, ${esc(o.ship_address)}, ${esc(o.ship_city)} ${esc(o.ship_postal)}</p>
          <div class="total-row"><span>Total</span><span>${money(o.total_cents)}</span></div>
        </article>`).join('') : '<p class="empty">You have no orders yet. <a href="/">Browse the shop</a></p>';
    } catch (e) { root.innerHTML = `<p class="msg">${esc(e.message)}</p>`; }
  },
};

document.addEventListener('DOMContentLoaded', async () => {
  await loadUser();
  renderHeader();
  renderFooter();
  const page = document.body.dataset.page;
  if (pages[page]) pages[page]();
});
