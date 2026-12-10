# Abs Fragrances

A luxury perfume storefront with guest checkout and a full admin dashboard for managing products and orders.

**Stack:** Vanilla HTML/CSS/JS frontend · Node.js/Express backend · PostgreSQL (Neon)

---

## Features

- Browse perfumes by brand, gender, and search — no account needed
- Guest checkout: add to cart, place an order with name/phone/address — no login required
- WhatsApp ordering as an alternative to checkout
- Admin-only login (no customer accounts) with full product CRUD and order management
- Admin dashboard: order pipeline overview, status updates, product catalog management, editable admin profile

---

## Project Structure

```
abs-fragrances/
├── backend/              # Express API + PostgreSQL
│   ├── db/               # schema.sql, seed data, setup script
│   ├── src/
│   │   ├── routes/       # auth, products, orders
│   │   └── middleware/   # JWT auth
│   ├── server.js
│   └── .env.example
├── admin/
│   └── dashboard.html    # admin panel (products + orders + profile)
├── css/
├── js/
│   ├── auth.js           # admin login/session
│   ├── products.js       # fetches products/brands from the API
│   ├── cart.js           # guest cart (localStorage)
│   ├── orders.js         # guest checkout + admin order management
│   └── dashboard.js       # admin dashboard logic
├── images/
├── index.html, cart.html, all-perfumes.html, ...
└── README.md
```

---

## Setup

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env
```

Edit `.env` and fill in:
- `DATABASE_URL` — your PostgreSQL connection string (e.g. from [Neon](https://neon.tech))
- `JWT_SECRET` — any long random string, e.g. generate one with:
  ```bash
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
  ```
- `FRONTEND_ORIGIN` — where your frontend is served from (default `http://127.0.0.1:5500` for VS Code Live Server)

Then create and seed the database:

```bash
npm run db:setup
```

Start the server:

```bash
npm run dev
```

The API runs at `http://localhost:4000`. Check `http://localhost:4000/api/health` to confirm it's connected.

### 2. Frontend

Serve the project root with a static server — **don't** open `index.html` directly as a `file://` URL, or the API's CORS settings will block requests.

Easiest option: VS Code's **Live Server** extension — right-click `index.html` → "Open with Live Server". This serves at `http://127.0.0.1:5500`, which matches the default `FRONTEND_ORIGIN`.

---

## Admin Access

There are no customer accounts — everyone checks out as a guest. There's no full login page either: `admin/dashboard.html` shows a lightweight password-only prompt (see `js/auth.js` → `ensureAdminSession`) and exchanges the password for a JWT via `/api/auth/login`. The admin email is fixed as a constant in `js/auth.js`; the password itself is typed each session and never stored in source. The backend still requires a valid JWT for every admin route, so the API stays protected.

**Demo admin credentials:**
```
admin@abs.com / admin123
```

Change this via the Admin Profile tab in the dashboard, or by editing `backend/db/seed-data.js` and re-running `npm run db:setup` — if you change the email, update the `ADMIN_EMAIL` constant in `js/auth.js` to match.

---

## AI Chat Assistant

A chat bubble (above the WhatsApp button on every public page) answers customer questions and recommends perfumes in English or Arabic, using Google Gemini (free tier) or Claude.

It opens on four buttons: **Find a gift**, **Find my perfume**, **Delivery & payment** and **Track my order**. The two finders ask four tap-to-answer questions in the browser (who it's for / occasion / scent / budget for gifts; perfume type / scent / when / budget for yourself) and only then call the AI, which picks up to 3 matching perfumes, including gift sets when they fit. Every reply ends with tap-able follow-ups ("Something cheaper", "Show gift sets"…), and customers can type freely at any point.

- **Backend:** `POST /api/chat` (`src/routes/chat.routes.js`). It answers only from this store's data: the product catalog plus the Store information saved in Admin (delivery, payment, returns, authenticity, WhatsApp). The data is re-read every 5 minutes, so new perfumes, prices and sales show up in the chat on their own.
- **Frontend:** `js/chat.js` + `css/chat.css`, loaded with `<script src="js/chat.js" defer></script>`.
- **Setup (free, Gemini):** in Render → Environment add `CHAT_PROVIDER=gemini` and `GEMINI_API_KEY` (create one at aistudio.google.com → Get API key). The free tier has daily limits, and Google may use free-tier conversations to improve its products.
- **Setup (Claude):** add `CHAT_PROVIDER=claude` and `ANTHROPIC_API_KEY` (platform.claude.com; buy credits and turn on auto-reload). API credits are separate from any Claude Pro/Max subscription.
- **Switching:** change `CHAT_PROVIDER` in Render; no code change. If `CHAT_PROVIDER` isn't set, Claude is used when its key exists, otherwise Gemini.
- **Always answers:** if there's no key, the credits run out, or Claude is busy/down, the chat switches to a built-in no-AI mode (`src/chatFallback.js`): the finders still return matching perfumes from the catalog, store questions get the Store information text, and anything else is searched by name/brand/notes. After a key, billing or daily-quota error it stays in backup mode for 10 minutes, then tries the AI again. Check the Render logs for "Gemini API refused the request" or "Claude API refused the request".
- **Limits:** 40 messages per device per 15 minutes; the last 12 messages are sent as context; replies capped at 700 tokens.
- **Cost:** Gemini free tier costs nothing within its daily limits. With Claude, the catalog (~20k tokens) is prompt-cached, so follow-up messages within 5 minutes cost about a tenth of the first one.

## API Overview

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | — | Admin only |
| PUT | `/api/auth/me` | admin | Update own name/email/password |
| GET | `/api/products` | — | Filters: `?gender=`, `?brand=`, `?q=` |
| GET | `/api/products/brands` | — | |
| POST | `/api/chat` | — | AI assistant; streams Server-Sent Events |
| POST/PUT/DELETE | `/api/products/:id` | admin | Product CRUD |
| POST | `/api/orders` | — | Guest checkout |
| GET/DELETE | `/api/orders` / `/api/orders/:id` | admin | View/manage orders |
| PUT | `/api/orders/:id/status` | admin | Update order status |

Full details in `backend/README.md`.

---

## Notes

- Prices are stored in cents (`price_cents`) to avoid floating-point rounding issues.
- Cart lives entirely in the browser (`localStorage`) — there's no server-side cart table.
- Product images are stored as either an external URL or a base64 data URL (uploaded via the admin dashboard).
## Flash sales, automatic badges, marketing emails

- **Flash sales** (admin → Sales & Bundles → Flash sales): X% off chosen perfumes from a start to an end time.
  They start and end by themselves (checked every minute, and before product/checkout requests), and each
  perfume gets back its usual price, or the sale it had before, when one ends. Logic: `src/flashSales.js`.
- **Automatic badges** (admin → Social & Contact → Badges, on by default): Bestseller = the 10 perfumes that sold
  the most in the last 90 days; New Arrival = added in the last 30 days. Logic: `src/badges.js`.
- **Customers also bought** on perfume pages: `GET /api/products/:id/also-bought` (ids only, from real orders).
- **Marketing emails** (admin → Email Campaigns): sent only to customers who ticked "Email me about new arrivals
  and offers", each with an unsubscribe link. Needs email set up (EMAIL_PROVIDER / EMAIL_FROM). Brevo's free plan
  allows 300 emails a day.
