/**
 * ABS FRAGRANCES — auth.js
 * There is no separate login page. Instead admin/dashboard.html calls
 * ensureAdminSession(), which shows a lightweight password prompt (see
 * below) and exchanges it for a JWT via the login API — the password
 * itself is never stored in source, only the fixed admin email is.
 */
const API_BASE = window.API_BASE || 'http://localhost:4000/api';
const KEYS = { SESSION: 'abs_admin_session' };
const LAST_EMAIL_KEY = 'abs_admin_last_email';

function getSession() {
  try { return JSON.parse(localStorage.getItem(KEYS.SESSION)); }
  catch { return null; }
}
function setSession(user, token) {
  localStorage.setItem(KEYS.SESSION, JSON.stringify({ ...user, token }));
}
function clearSession() {
  localStorage.removeItem(KEYS.SESSION);
}
function getToken() {
  return getSession()?.token || null;
}

// Admin dashboard login. The login API also accepts customers (for account.html),
// so the role is checked here; every admin API checks it again on the server.
async function login(email, password) {
  try {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error || 'Login failed' };
    if (data.user.role !== 'admin') return { ok: false, error: 'This is a customer account. Sign in from My Account instead.' };
    setSession(data.user, data.token);
    return { ok: true, user: data.user };
  } catch (err) {
    return { ok: false, error: 'Could not reach the server. Is the backend running?' };
  }
}

// Small helper for authenticated calls to /api/auth/*
async function authApi(method, path, body) {
  try {
    const res = await fetch(`${API_BASE}/auth${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: data.error || 'Request failed' };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: 'Could not reach the server.' };
  }
}

// Same, without a token (login / forgot-password screens).
async function publicAuthPost(path, body) {
  try {
    const res = await fetch(`${API_BASE}/auth${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data, error: data.error };
  } catch (err) {
    return { ok: false, error: 'Could not reach the server.', data: {} };
  }
}

// Update the logged-in admin's own name / email / phone / password.
// Only include the fields you want to change. Changing the password
// requires current_password (the backend checks it).
async function updateProfile({ name, email, password, current_password, phone, address }) {
  const body = {};
  if (name !== undefined) body.name = name;
  if (email !== undefined) body.email = email;
  if (phone !== undefined) body.phone = phone;
  if (address !== undefined) body.address = address;
  if (password) { body.password = password; body.current_password = current_password; }

  const r = await authApi('PUT', '/me', body);
  if (!r.ok) return { ok: false, error: r.error };
  setSession(r.data.user, r.data.token); // token is re-issued in case email/password changed
  return { ok: true, user: r.data.user };
}

function logout() {
  clearSession();
  window.location.href = getRootPath() + 'index.html';
}

// Reuses the saved session if the server still accepts it; otherwise shows
// the login screen (email + password, with "Forgot password?" by SMS code).
// Only ever called from admin/dashboard.html.
async function ensureAdminSession() {
  const existing = getSession();
  if (existing && existing.token) {
    try {
      const res = await fetch(`${API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${existing.token}` } });
      if (res.status !== 401) return existing;  // still valid (or the server hiccuped — keep the saved session)
      clearSession();                            // removed / password changed elsewhere → log in again
    } catch (err) {
      return existing;                           // offline / server asleep — keep the saved session
    }
  }
  return showLoginOverlay();
}

function showLoginOverlay() {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(13,34,48,.92);z-index:5000;display:flex;align-items:center;justify-content:center;font-family:sans-serif;padding:1rem';
    document.body.appendChild(overlay);

    const FORM = 'background:#fff;padding:2rem;width:100%;max-width:340px;box-sizing:border-box;display:flex;flex-direction:column;gap:.9rem';
    const INPUT = 'padding:.7rem .9rem;border:1px solid #ccc;font-size:.9rem;box-sizing:border-box;width:100%';
    const BTN = 'padding:.8rem;background:#163846;color:#fff;border:none;cursor:pointer;font-size:.8rem;letter-spacing:.06em;text-transform:uppercase';
    const LINK = 'background:none;border:none;color:#163846;font-size:.78rem;cursor:pointer;text-decoration:underline;padding:0;align-self:flex-start';
    const H2 = 'margin:0;font-size:1.15rem;color:#163846';
    const P = 'margin:0;font-size:.8rem;color:#666';
    const attr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

    // Renders one screen and wires its submit handler. Returns { form, say }.
    function mount(inner, onSubmit) {
      overlay.innerHTML = `<form style="${FORM}">${inner}<div data-msg style="font-size:.78rem;display:none"></div></form>`;
      const form = overlay.querySelector('form');
      const msg = form.querySelector('[data-msg]');
      const btn = form.querySelector('button[type=submit]');
      const label = btn.textContent;
      const say = (text, ok) => { msg.textContent = text; msg.style.color = ok ? '#2e7d32' : '#c0392b'; msg.style.display = 'block'; };
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        btn.disabled = true; btn.textContent = 'Please wait…'; msg.style.display = 'none';
        try { await onSubmit(form, say); }
        finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
      });
      return { form, say };
    }

    function showLogin(notice, prefillEmail) {
      const email = prefillEmail || localStorage.getItem(LAST_EMAIL_KEY) || '';
      const { form, say } = mount(`
        <h2 style="${H2}">Admin Access</h2>
        <p style="${P}">Sign in with your admin email and password.</p>
        <input name="email" type="email" placeholder="Email" autocomplete="username" value="${attr(email)}" required style="${INPUT}" />
        <input name="password" type="password" placeholder="Password" autocomplete="current-password" required style="${INPUT}" />
        <button type="submit" style="${BTN}">Unlock Dashboard</button>
        <button type="button" data-forgot style="${LINK}">Forgot password?</button>`,
        async (f, sayNow) => {
          const em = f.email.value.trim().toLowerCase();
          const result = await login(em, f.password.value);
          if (!result.ok) { sayNow(result.error); f.password.value = ''; f.password.focus(); return; }
          localStorage.setItem(LAST_EMAIL_KEY, em);
          overlay.remove();
          resolve(getSession());
        });
      form.querySelector('[data-forgot]').onclick = () => showForgot(form.email.value.trim());
      if (notice) say(notice, true);
      (email ? form.password : form.email).focus();
    }

    function showForgot(prefillEmail) {
      const { form } = mount(`
        <h2 style="${H2}">Reset password</h2>
        <p style="${P}">Enter your admin email. We'll email a 6-digit code to that address.</p>
        <input name="email" type="email" placeholder="Email" value="${attr(prefillEmail)}" required style="${INPUT}" />
        <button type="submit" style="${BTN}">Send code</button>
        <button type="button" data-back style="${LINK}">← Back to login</button>`,
        async (f, say) => {
          const em = f.email.value.trim().toLowerCase();
          const r = await publicAuthPost('/forgot/request', { email: em });
          if (!r.ok) { say(r.error || 'Could not send the code.'); return; }
          showReset(em, r.data.message);
        });
      form.querySelector('[data-back]').onclick = () => showLogin(null, form.email.value.trim());
      form.email.focus();
    }

    function showReset(email, note) {
      const { form, say } = mount(`
        <h2 style="${H2}">Enter the code</h2>
        <p style="${P}">${attr(note || 'Check your email for the 6-digit code.')}</p>
        <input name="code" inputmode="numeric" maxlength="6" placeholder="6-digit code" autocomplete="one-time-code" required style="${INPUT};letter-spacing:.3em;text-align:center" />
        <input name="pw" type="password" placeholder="New password (min 8 characters)" autocomplete="new-password" required style="${INPUT}" />
        <input name="pw2" type="password" placeholder="Repeat new password" autocomplete="new-password" required style="${INPUT}" />
        <button type="submit" style="${BTN}">Change password</button>
        <button type="button" data-resend style="${LINK}">Didn't get a code? Send again</button>
        <button type="button" data-back style="${LINK}">← Back to login</button>`,
        async (f, sayNow) => {
          if (f.pw.value.length < 8) { sayNow('Password must be at least 8 characters.'); return; }
          if (f.pw.value !== f.pw2.value) { sayNow('The two passwords do not match.'); return; }
          const r = await publicAuthPost('/forgot/reset', { email, code: f.code.value.trim(), new_password: f.pw.value });
          if (!r.ok) { sayNow(r.error || 'Could not reset the password.'); return; }
          showLogin('Password changed. Sign in with your new password.', email);
        });
      form.querySelector('[data-resend]').onclick = () => showForgot(email);
      form.querySelector('[data-back]').onclick = () => showLogin(null, email);
      form.code.focus();
    }

    showLogin();
  });
}

function getRootPath() {
  const p = window.location.pathname;
  return (p.includes('/admin/')) ? '../' : '';
}

// Public pages: the nav "account" spot links to the admin dashboard.
// Once an admin session exists, it shows the admin name + logout instead.
function updateNavbarAuth() {
  const session = getSession();
  const area = document.getElementById('navAccount');
  if (!area) return;

  if (session && session.token) {
    area.innerHTML = `
      <a href="${getRootPath()}admin/dashboard.html" class="nav-account" title="Admin Dashboard">
        <svg class="nav-account-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
          <circle cx="12" cy="7" r="4"/>
        </svg>
        <div class="nav-account-text">
          <span class="nav-account-name">${session.name.split(' ')[0]}</span>
          <span class="nav-account-sub" onclick="event.preventDefault();logout()">Log out</span>
        </div>
      </a>`;
  } else {
    area.innerHTML = `
      <a href="${getRootPath()}admin/dashboard.html" class="nav-account" title="Admin Dashboard">
        <svg class="nav-account-icon" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
          <circle cx="12" cy="7" r="4"/>
        </svg>
        <div class="nav-account-text">
          <span class="nav-account-name">Admin</span>
        </div>
      </a>`;
  }
}
/* ═══════════════════════ CUSTOMER ACCOUNTS ═══════════════════════
 * Optional: guest checkout keeps working. A customer session is stored separately
 * from the admin one, so signing in on the shop never opens the dashboard and
 * vice versa. account.html is the only place that signs in / out.
 */
const CUSTOMER_KEY = 'abs_customer_session';

function getCustomer() {
  try { const s = JSON.parse(localStorage.getItem(CUSTOMER_KEY)); return s && s.token ? s : null; }
  catch { return null; }
}
function setCustomer(user, token) {
  try { localStorage.setItem(CUSTOMER_KEY, JSON.stringify({ ...user, token })); } catch { /* storage blocked */ }
  syncAccountNav();
  document.dispatchEvent(new CustomEvent('customer:changed'));
}
function clearCustomer() {
  try { localStorage.removeItem(CUSTOMER_KEY); } catch { /* storage blocked */ }
  syncAccountNav();
  document.dispatchEvent(new CustomEvent('customer:changed'));
}

// fetch() wrapper for the signed-in customer. A 401 means the session ended
// (password changed elsewhere, account deleted) → sign out locally.
async function customerApi(method, path, body) {
  const c = getCustomer();
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(c ? { Authorization: `Bearer ${c.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && c) clearCustomer();
    return { ok: res.ok, status: res.status, data, error: data.error || (res.ok ? null : 'Something went wrong. Please try again.') };
  } catch {
    return { ok: false, status: 0, data: {}, error: 'Could not reach the server. Please check your connection and try again.' };
  }
}

async function customerSignIn(email, password) {
  const r = await customerApi('POST', '/auth/login', { email, password });
  if (r.ok) setCustomer(r.data.user, r.data.token);
  return r;
}
async function customerRegister(fields) {
  const r = await customerApi('POST', '/auth/register', fields);
  if (r.ok) setCustomer(r.data.user, r.data.token);
  return r;
}
function customerSignOut() {
  clearCustomer();
}

// Navbar person icon (+ mobile menu link): "Sign in" or the customer's first name.
function syncAccountNav() {
  const c = getCustomer();
  const first = c && c.name ? String(c.name).trim().split(/\s+/)[0] : '';
  document.querySelectorAll('[data-account-link]').forEach(a => {
    a.title = c ? `My account (${first})` : 'Sign in / My account';
    a.setAttribute('aria-label', a.title);
    a.classList.toggle('signed-in', !!c);
  });
  document.querySelectorAll('[data-account-label]').forEach(el => { el.textContent = c ? `My Account (${first})` : 'Sign In / My Account'; });
}
document.addEventListener('DOMContentLoaded', syncAccountNav);
window.addEventListener('storage', e => {
  if (e.key === CUSTOMER_KEY) { syncAccountNav(); document.dispatchEvent(new CustomEvent('customer:changed')); }
});

/* ── Notifications for signed-in customers ──
   Order updates (received, status changed) and news about saved perfumes (on sale,
   only a few left, back in stock) come from the server. The account icon shows how many are unread and leads to My Account →
   Notifications; a short toast announces new ones once per browser session. */
const NOTIF_SEEN_KEY = 'abs_notif_toasted';
let _notifUnread = 0;
let _notifLastFetch = 0;

function renderNotifBadge(n) {
  _notifUnread = n;
  document.querySelectorAll('[data-account-link]').forEach(a => {
    let badge = a.querySelector('[data-notif-badge]');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'cart-badge notif-badge';
      badge.setAttribute('data-notif-badge', '');
      a.appendChild(badge);
    }
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.style.display = n > 0 ? 'flex' : 'none';
    a.href = (a.getAttribute('href') || 'account.html').split('#')[0] + (n > 0 ? '#notifications' : '');
    if (n > 0) a.title = `${a.title.replace(/ — \d+ new.*$/, '')} — ${n} new notification${n === 1 ? '' : 's'}`;
  });
  document.querySelectorAll('[data-account-label]').forEach(el => {
    el.textContent = el.textContent.replace(/ · \d+\+? new$/, '') + (n > 0 ? ` · ${n > 9 ? '9+' : n} new` : '');
  });
}

async function refreshNotifications(force) {
  if (!getCustomer()) { renderNotifBadge(0); return null; }
  if (!force && Date.now() - _notifLastFetch < 60000) return null;
  _notifLastFetch = Date.now();
  const r = await customerApi('GET', '/account/notifications');
  if (!r.ok) return null;
  renderNotifBadge(r.data.unread || 0);
  // One toast for news this browser hasn't announced yet.
  try {
    const seen = Number(sessionStorage.getItem(NOTIF_SEEN_KEY) || 0);
    const fresh = (r.data.notifications || []).filter(x => !x.read_at && x.id > seen);
    // Not while the Notifications tab itself is open: the list already shows them.
    if (fresh.length && typeof showToast === 'function' && !/notifications/.test(location.hash)) {
      showToast(fresh.length === 1 ? fresh[0].message : `You have ${fresh.length} new notifications — see My Account`, 'success');
    }
    const maxId = Math.max(seen, ...(r.data.notifications || []).map(x => Number(x.id)));
    sessionStorage.setItem(NOTIF_SEEN_KEY, String(maxId));
  } catch { /* storage blocked */ }
  return r.data;
}

document.addEventListener('DOMContentLoaded', () => { if (!location.pathname.includes('/admin/')) refreshNotifications(true); });
document.addEventListener('customer:changed', () => { _notifLastFetch = 0; refreshNotifications(true); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !location.pathname.includes('/admin/')) refreshNotifications(false); });
// While the page is open and visible, look for new ones every 30 seconds, so an order update
// (e.g. "Shipped") shows up without reloading — at the same time as the email.
setInterval(() => {
  if (document.visibilityState === 'visible' && !location.pathname.includes('/admin/') && getCustomer()) refreshNotifications(true);
}, 30000);

/* ── Order updates for guests (no account) ──
   Orders placed as a guest, or looked up on Track My Order, are remembered in this browser.
   While the site is open, their status is checked about once a minute and a toast appears
   when it changes. Signed-in customers get these through their account notifications instead.
   An order is forgotten once it is finished (delivered, cancelled, returned) or after 90 days. */
const GUEST_ORDERS_KEY = 'abs_guest_orders';
const GUEST_CHECK_KEY = 'abs_guest_orders_checked';
const GUEST_FINAL = ['Delivered', 'Cancelled', 'Returned'];
const GUEST_STATUS_TEXT = {
  Pending: 'We received it and will confirm it shortly.',
  'Pending Payment': 'We are waiting for your Wish Money payment.',
  Confirmed: 'It is confirmed and being prepared.',
  Shipped: 'It is on its way to you.',
  Delivered: 'It has been delivered. Thank you for shopping with Abs Fragrances!',
  Cancelled: 'It has been cancelled. If this is a surprise, please contact us on WhatsApp.',
  'Return Requested': 'We received your return request and will contact you.',
  Returned: 'Your return is complete.',
};

function readGuestOrders() {
  try {
    const list = JSON.parse(localStorage.getItem(GUEST_ORDERS_KEY) || '[]');
    const cutoff = Date.now() - 90 * 24 * 3600 * 1000;
    return Array.isArray(list) ? list.filter(o => o && o.id && o.phone && (o.at || 0) > cutoff) : [];
  } catch { return []; }
}
function writeGuestOrders(list) {
  try { localStorage.setItem(GUEST_ORDERS_KEY, JSON.stringify(list.slice(-5))); } catch { /* storage blocked */ }
}
// Called after checkout (js/orders.js) and after a successful Track My Order lookup.
function rememberGuestOrder(id, phone, status) {
  if (!id || !phone || GUEST_FINAL.includes(status)) return;
  const list = readGuestOrders().filter(o => o.id !== id);
  list.push({ id, phone, status: status || '', at: Date.now() });
  writeGuestOrders(list);
}
window.rememberGuestOrder = rememberGuestOrder;

async function checkGuestOrders() {
  if (location.pathname.includes('/admin/') || getCustomer() || document.visibilityState !== 'visible') return;
  const list = readGuestOrders();
  if (!list.length) return;
  // Once a minute across all open pages/tabs (page changes don't each trigger a check).
  try {
    if (Date.now() - Number(localStorage.getItem(GUEST_CHECK_KEY) || 0) < 55000) return;
    localStorage.setItem(GUEST_CHECK_KEY, String(Date.now()));
  } catch { /* storage blocked: still check */ }
  let data;
  try {
    const res = await fetch(`${API_BASE}/orders/status-check`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ orders: list.map(({ id, phone }) => ({ id, phone })) }),
    });
    if (!res.ok) return;
    data = await res.json();
  } catch { return; }
  const now = new Map((data.orders || []).map(o => [o.id, o]));
  const keep = [];
  for (const o of readGuestOrders()) {              // re-read: another tab may have changed it
    const cur = now.get(o.id);
    if (!cur) { keep.push(o); continue; }           // not found / phone changed: leave it
    if (o.status && cur.status !== o.status && typeof showToast === 'function') {
      showToast(`Your order ${o.id} is now ${cur.status}. ${GUEST_STATUS_TEXT[cur.status] || ''}`.trim(), 'success');
    }
    if (!GUEST_FINAL.includes(cur.status)) keep.push({ ...o, status: cur.status });
  }
  writeGuestOrders(keep);
}
document.addEventListener('DOMContentLoaded', () => { checkGuestOrders(); });
document.addEventListener('visibilitychange', () => { checkGuestOrders(); });
setInterval(checkGuestOrders, 60000);
