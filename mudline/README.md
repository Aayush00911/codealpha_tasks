# Mudline Ceramics: Simple E-commerce Store

A small full-stack store built for **Task 1**.

| Requirement | Where it is |
|---|---|
| Frontend: HTML, CSS, JavaScript | `public/` (plain HTML pages, `style.css`, `app.js`) |
| Backend: Express.js (Node) | `server.js` |
| Product listings | `public/index.html`, `GET /api/products` (search + category filter) |
| Product details page | `public/product.html?id=1`, `GET /api/products/:id` |
| Shopping cart | `Cart` in `public/app.js` (saved in localStorage), `public/cart.html` |
| Order processing | `POST /api/orders`, `GET /api/orders`, `public/orders.html` |
| User registration / login | `POST /api/register`, `/api/login`, `/api/logout`, `/api/me` |
| Database for products, users, orders | SQLite file `store.db`, schema in `db.js` |

## Run it

Requires **Node.js 22.13 or newer** (uses the built-in `node:sqlite`, so there is nothing native to compile).

```bash
npm install
npm start
# open http://localhost:3000
```

The database is created and seeded with 12 products on first start.
Reset it any time with `npm run reset-db`. Prices are stored in paise and shown in rupees (₹).

## How it works

- **Cart:** stored in the browser so guests can shop. Logging in is required only to check out.
- **Orders:** the browser sends only product ids and quantities. The server reads prices and stock from the database, checks stock, then creates the order, its line items and the stock update in one transaction. A client can't change a price.
- **Order history** keeps a snapshot of each item's name and price at purchase time.
- **Auth:** passwords are hashed with scrypt and a per-user salt. Sessions are random tokens in an HttpOnly, SameSite=Lax cookie, stored in the `sessions` table (7 days).
- **Safety:** all user-supplied text is escaped before it is rendered, and all SQL uses parameters.

## Database tables

`users`, `sessions`, `products`, `orders`, `order_items`

## Ideas to extend

Admin page to add products, real payments (Stripe), order status updates, product images, password reset by email, HTTPS-only cookies (`Secure`) in production.
