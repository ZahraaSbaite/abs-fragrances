/**
 * ABS FRAGRANCES — account.js (account.html)
 * Signed out: Sign in / Create account / Forgot password.
 * Signed in:  My Orders (cancel while pending, request a return after delivery),
 *             Saved perfumes + recently viewed, and account details.
 * Sessions live in js/auth.js (getCustomer / customerApi); orders are drawn with
 * orderCardHTML from js/track-order.js so they look like the Track My Order page.
 */
(function () {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const NEXT = params.get('next');
  const TABS = [
    { id: 'orders', label: 'My Orders' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'saved', label: 'Saved Perfumes' },
    { id: 'details', label: 'Account Details' },
  ];
  let ordersState = { loading: false, data: null, error: null, returnDays: 7 };

  const app = () => $('accountApp');
  const fmtDay = d => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

  function setHero(title, sub) {
    $('accountTitle').innerHTML = title;
    $('accountSub').textContent = sub;
  }

  // Wires a form: disables the button while `handler` runs and shows its error.
  function bindForm(form, handler) {
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('.track-error');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (err) err.hidden = true;
      const label = btn.textContent;
      btn.disabled = true; btn.textContent = 'Please wait…';
      try {
        const msg = await handler(form);
        if (msg && err) { err.textContent = msg; err.hidden = false; }
      } finally {
        if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
      }
    });
  }
  const errorP = () => '<p class="track-error" role="alert" hidden></p>';
  const noticeP = text => text ? `<p class="account-notice" role="status">${escapeHtml(text)}</p>` : '';

  /* ───────────── Signed out ───────────── */

  function renderAuth(mode = 'signin', notice = '', email = '') {
    setHero('My <em>Account</em>', 'Sign in to see your orders, saved perfumes and delivery details. An account is optional — you can always check out as a guest.');
    const tabs = `
      <div class="account-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="${mode === 'signin'}" class="${mode === 'signin' ? 'active' : ''}" data-mode="signin">Sign in</button>
        <button type="button" role="tab" aria-selected="${mode === 'register'}" class="${mode === 'register' ? 'active' : ''}" data-mode="register">Create account</button>
      </div>`;
    const v = escapeAttr(email);

    if (mode === 'signin') {
      app().innerHTML = `${tabs}
        <form class="track-form account-form" id="signinForm" novalidate>
          ${noticeP(notice)}
          <label class="track-field">Email<input name="email" type="email" autocomplete="email" value="${v}" required /></label>
          <label class="track-field">Password<input name="password" type="password" autocomplete="current-password" required /></label>
          <button type="submit" class="btn btn-gold">Sign in</button>
          ${errorP()}
          <button type="button" class="account-link" data-mode="forgot">Forgot your password?</button>
        </form>`;
      bindForm($('signinForm'), async f => {
        const em = f.email.value.trim().toLowerCase();
        if (!em || !f.password.value) return 'Enter your email and password.';
        const r = await customerSignIn(em, f.password.value);
        if (!r.ok) { f.password.value = ''; return r.error; }
        afterSignIn();
      });
    } else if (mode === 'register') {
      app().innerHTML = `${tabs}
        <form class="track-form account-form" id="registerForm" novalidate>
          <label class="track-field">Full name<input name="name" autocomplete="name" maxlength="80" required /></label>
          <label class="track-field">Email<input name="email" type="email" autocomplete="email" value="${v}" maxlength="160" required /></label>
          <label class="track-field">Phone<input name="phone" type="tel" autocomplete="tel" placeholder="70 123 456" required /></label>
          <label class="track-field">Password<input name="password" type="password" autocomplete="new-password" minlength="8" required /></label>
          <p class="track-hint">At least 8 characters. We'll use your details to fill in checkout for you.</p>
          <label class="account-check"><input type="checkbox" name="offers" /> <span>Email me about new arrivals and offers. You can unsubscribe any time.</span></label>
          <button type="submit" class="btn btn-gold">Create account</button>
          ${errorP()}
        </form>`;
      bindForm($('registerForm'), async f => {
        const name = f.name.value.trim(), em = f.email.value.trim().toLowerCase();
        if (!name) return 'Please enter your name.';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return 'Enter a valid email address.';
        if (f.phone.value.replace(/\D/g, '').length < 7) return 'Please enter your phone number (we send order updates on WhatsApp).';
        if (f.password.value.length < 8) return 'Password must be at least 8 characters.';
        const r = await customerRegister({ name, email: em, phone: f.phone.value.trim(), password: f.password.value, marketing_opt_in: f.offers.checked });
        if (!r.ok) return r.error;
        afterSignIn(`Welcome, ${name.split(/\s+/)[0]}! Your account is ready.`);
      });
    } else if (mode === 'forgot') {
      app().innerHTML = `
        <form class="track-form account-form" id="forgotForm" novalidate>
          <h2 class="account-h2">Reset your password</h2>
          <p class="track-hint">Enter your account email. We'll send you a 6-digit code.</p>
          <label class="track-field">Email<input name="email" type="email" autocomplete="email" value="${v}" required /></label>
          <button type="submit" class="btn btn-gold">Send code</button>
          ${errorP()}
          <button type="button" class="account-link" data-mode="signin">← Back to sign in</button>
        </form>`;
      bindForm($('forgotForm'), async f => {
        const em = f.email.value.trim().toLowerCase();
        if (!em) return 'Enter your email.';
        const r = await customerApi('POST', '/auth/forgot/request', { email: em });
        if (!r.ok) return r.error;
        renderReset(em, r.data.message);
      });
    }
    app().querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      const em = app().querySelector('input[name=email]');
      renderAuth(b.dataset.mode, '', em ? em.value.trim() : email);
    }));
    const firstEmpty = [...app().querySelectorAll('input')].find(i => !i.value);
    if (firstEmpty && (mode !== 'signin' || email)) firstEmpty.focus();
  }

  function renderReset(email, note) {
    app().innerHTML = `
      <form class="track-form account-form" id="resetForm" novalidate>
        <h2 class="account-h2">Enter the code</h2>
        ${noticeP(note || 'Check your email for the 6-digit code.')}
        <label class="track-field">6-digit code<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required /></label>
        <label class="track-field">New password<input name="pw" type="password" autocomplete="new-password" minlength="8" required /></label>
        <label class="track-field">Repeat new password<input name="pw2" type="password" autocomplete="new-password" minlength="8" required /></label>
        <button type="submit" class="btn btn-gold">Change password</button>
        ${errorP()}
        <button type="button" class="account-link" id="resetBack">← Back to sign in</button>
      </form>`;
    $('resetBack').onclick = () => renderAuth('signin', '', email);
    bindForm($('resetForm'), async f => {
      if (!/^\d{6}$/.test(f.code.value.trim())) return 'Enter the 6-digit code from the email.';
      if (f.pw.value.length < 8) return 'Password must be at least 8 characters.';
      if (f.pw.value !== f.pw2.value) return 'The two passwords do not match.';
      const r = await customerApi('POST', '/auth/forgot/reset', { email, code: f.code.value.trim(), new_password: f.pw.value });
      if (!r.ok) return r.error;
      renderAuth('signin', 'Password changed. Sign in with your new password.', email);
    });
    app().querySelector('input[name=code]').focus();
  }

  function afterSignIn(welcome) {
    if (NEXT === 'checkout') {
      try { sessionStorage.setItem('abs_open_cart', '1'); } catch { /* storage blocked */ }
      const ref = document.referrer && new URL(document.referrer).origin === location.origin ? document.referrer : 'index.html';
      location.href = ref;
      return;
    }
    ordersState = { loading: false, data: null, error: null, returnDays: 7 };
    renderAccount(welcome);
  }

  /* ───────────── Signed in ───────────── */

  function currentTab() {
    const h = location.hash.replace('#', '');
    return TABS.some(t => t.id === h) ? h : 'orders';
  }

  function renderAccount(notice = '') {
    const c = getCustomer();
    if (!c) return renderAuth();
    const first = String(c.name || '').trim().split(/\s+/)[0] || 'there';
    setHero(`Hello, <em>${escapeHtml(first)}</em>`, 'Your orders, saved perfumes and delivery details in one place.');
    const tab = currentTab();
    app().innerHTML = `
      ${noticeP(notice)}
      <div class="account-bar">
        <span>Signed in as <strong>${escapeHtml(c.email)}</strong></span>
        <button type="button" class="account-link" id="signOutBtn">Sign out</button>
      </div>
      <nav class="account-tabs" aria-label="Account sections">
        ${TABS.map(t => `<a href="#${t.id}" class="${t.id === tab ? 'active' : ''}"${t.id === tab ? ' aria-current="page"' : ''}>${t.label}</a>`).join('')}
      </nav>
      <div id="accountPanel"></div>`;
    $('signOutBtn').onclick = () => {
      customerSignOut();
      if (typeof clearLocalLists === 'function') clearLocalLists();
      history.replaceState(null, '', location.pathname);
      renderAuth('signin', 'You are signed out.');
    };
    renderPanel(tab);
  }

  function renderPanel(tab) {
    if (tab === 'orders') renderOrders();
    else if (tab === 'notifications') renderNotifications();
    else if (tab === 'saved') renderSaved();
    else renderDetails();
  }

  /* My Orders */
  async function loadOrders() {
    ordersState.loading = true;
    const r = await customerApi('GET', '/account/orders');
    ordersState.loading = false;
    if (!getCustomer()) return renderAuth('signin', 'Your session has ended. Please sign in again.');
    if (r.ok) { ordersState.data = r.data.orders; ordersState.returnDays = r.data.return_days; ordersState.error = null; }
    else ordersState.error = r.error;
    if (currentTab() === 'orders' && $('accountPanel')) renderOrders();
  }

  // A Wish Money proof was uploaded from an order card → reload so it shows "proof sent".
  document.addEventListener('payment-proof:sent', () => {
    if (currentTab() === 'orders') setTimeout(() => { if (!ordersState.loading) loadOrders(); }, 1800);
  });

  function orderActionsHTML(o) {
    const parts = [];
    if (o.can_cancel) {
      parts.push(`<button type="button" class="btn btn-outline btn-sm" data-cancel="${escapeAttr(o.id)}">Cancel order</button>`);
    }
    if (o.can_return) {
      parts.push(`<button type="button" class="btn btn-outline btn-sm" data-return="${escapeAttr(o.id)}">Request a return</button>
        <span class="account-muted">Possible until ${fmtDay(o.return_until)}</span>`);
    }
    if (o.status === 'Cancelled' && o.cancel_reason) parts.push(`<span class="account-muted">Reason: ${escapeHtml(o.cancel_reason)}</span>`);
    if ((o.status === 'Return Requested' || o.status === 'Returned') && o.return_reason) parts.push(`<span class="account-muted">Return reason: ${escapeHtml(o.return_reason)}</span>`);
    return parts.length ? `<div class="account-order-actions" data-actions="${escapeAttr(o.id)}">${parts.join('')}</div>` : '';
  }

  function renderOrders() {
    const panel = $('accountPanel');
    if (!ordersState.data && !ordersState.error) {
      panel.innerHTML = '<div class="account-loading">Loading your orders…</div>';
      if (!ordersState.loading) loadOrders();
      return;
    }
    if (ordersState.error) {
      panel.innerHTML = `<div class="account-empty"><p>${escapeHtml(ordersState.error)}</p><button type="button" class="btn btn-outline" id="ordersRetry">Try again</button></div>`;
      $('ordersRetry').onclick = () => { ordersState.error = null; renderOrders(); };
      return;
    }
    const orders = ordersState.data;
    if (!orders.length) {
      panel.innerHTML = `<div class="account-empty">
        <p>No orders yet. Orders you place while signed in will appear here.</p>
        <p class="account-muted">Ordered as a guest before? Look it up on <a href="track-order.html">Track My Order</a> with your order number and phone.</p>
        <a class="btn btn-gold" href="all-perfumes.html">Browse perfumes</a></div>`;
      return;
    }
    panel.innerHTML = `<div class="account-orders">${orders.map(o => orderCardHTML(o, orderActionsHTML(o))).join('')}</div>
      <p class="account-muted account-foot">Older guest orders aren't listed here — use <a href="track-order.html">Track My Order</a> for those.
      Returns can be requested within ${ordersState.returnDays} day${ordersState.returnDays === 1 ? '' : 's'} of delivery.</p>`;
    panel.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => showReasonForm(b.dataset.cancel, 'cancel'));
    panel.querySelectorAll('[data-return]').forEach(b => b.onclick = () => showReasonForm(b.dataset.return, 'return'));
  }

  // Inline confirm step with an optional (cancel) or required (return) reason.
  function showReasonForm(id, kind) {
    const box = app().querySelector(`[data-actions="${CSS.escape(id)}"]`);
    if (!box) return;
    const isReturn = kind === 'return';
    box.innerHTML = `
      <form class="account-reason" novalidate>
        <label class="track-field">${isReturn ? 'Why would you like to return it?' : 'Reason for cancelling (optional)'}
          <textarea name="reason" maxlength="500" rows="2" ${isReturn ? 'required' : ''}></textarea></label>
        <div class="account-reason-btns">
          <button type="submit" class="btn btn-navy btn-sm">${isReturn ? 'Send return request' : 'Yes, cancel this order'}</button>
          <button type="button" class="btn btn-outline btn-sm" data-keep>${isReturn ? 'Never mind' : 'Keep my order'}</button>
        </div>
        ${errorP()}
      </form>`;
    const form = box.querySelector('form');
    form.querySelector('[data-keep]').onclick = () => renderOrders();
    form.reason.focus();
    bindForm(form, async f => {
      const reason = f.reason.value.trim();
      if (isReturn && !reason) return 'Please tell us why, so we can arrange the return.';
      const r = await customerApi('POST', `/account/orders/${encodeURIComponent(id)}/${kind}`, { reason });
      if (!r.ok) return r.error;
      showToast(isReturn ? 'Return request sent. We will contact you soon.' : `Order ${id} cancelled.`, 'success');
      ordersState.data = null;
      renderOrders();
    });
  }

  /* Notifications: news about saved perfumes (on sale / only a few left / back in stock) and order updates */
  const NOTIF_LABEL = { sale: 'Sale', low_stock: 'Few left', restock: 'In stock', order: 'Order' };
  const timeAgo = d => {
    const m = Math.round((Date.now() - new Date(d)) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
    return fmtDay(d);
  };
  async function renderNotifications() {
    const panel = $('accountPanel');
    panel.innerHTML = '<div class="account-loading">Loading notifications…</div>';
    const data = await refreshNotifications(true);
    if (currentTab() !== 'notifications' || !$('accountPanel')) return;
    if (!data) {
      panel.innerHTML = '<div class="account-empty"><p>Could not load your notifications. Please try again.</p></div>';
      return;
    }
    const list = data.notifications || [];
    panel.innerHTML = list.length
      ? `<p class="account-muted" style="margin:0 0 1rem">Updates on your orders, and on perfumes you saved with ♥ — when they go on sale, are running low, or come back in stock.</p>
         <ul class="notif-list">${list.map(n => `
           <li class="notif-item${n.read_at ? '' : ' unread'}">
             <span class="notif-icon notif-${n.kind}">${NOTIF_LABEL[n.kind] || 'News'}</span>
             <div class="notif-body">
               <div class="notif-msg">${escapeHtml(n.message)}</div>
               <div class="account-muted">${timeAgo(n.created_at)}${n.read_at ? '' : ' · <strong>New</strong>'}</div>
             </div>
             ${n.order_id ? `<a class="btn btn-outline btn-sm" href="#orders">View order</a>`
               : n.product_id && n.product_name ? `<a class="btn btn-outline btn-sm" href="${productUrl(n.product_id)}">View</a>` : ''}
           </li>`).join('')}</ul>`
      : `<div class="account-empty"><p>No notifications yet.</p>
         <p class="account-muted">We'll tell you here when your order is received or its status changes. Tap ♥ on perfumes you like and we'll also tell you when one goes on sale, is running low, or comes back in stock.</p>
         <a class="btn btn-gold" href="all-perfumes.html">Browse perfumes</a></div>`;
    // Seen now → mark read (the "New" labels stay until the next visit).
    if (data.unread > 0) {
      const r = await customerApi('POST', '/account/notifications/read', {});
      if (r.ok) renderNotifBadge(0);
    }
  }

  /* Saved perfumes + recently viewed */
  function renderSaved() {
    const panel = $('accountPanel');
    if (!panel || currentTab() !== 'saved') return;
    const known = Object.keys(PRODUCTS).length > 0;
    const saved = getWishlist().map(id => PRODUCTS[id]).filter(Boolean);
    const recent = getRecentlyViewed().map(id => PRODUCTS[id]).filter(Boolean).slice(0, 8);
    if (!known) { panel.innerHTML = '<div class="account-loading">Loading perfumes…</div>'; return; }
    panel.innerHTML = `
      <h2 class="account-h2">Saved perfumes</h2>
      ${saved.length
        ? `<div class="account-mini-grid">${saved.map(p => miniCardHTML(p)).join('')}</div>`
        : `<div class="account-empty"><p>Nothing saved yet. Tap the ♥ on any perfume to keep it here — it's saved to your account, so you'll see it on every device.</p></div>`}
      ${recent.length ? `<h2 class="account-h2">Recently viewed</h2><div class="account-mini-grid">${recent.map(p => miniCardHTML(p)).join('')}</div>` : ''}
      <div id="accountForYou"></div>`;
    // "Picked for you" — from your orders, saved and viewed perfumes (js/engagement.js).
    if (typeof getPicksForYou === 'function') {
      getPicksForYou(8).then(({ picks }) => {
        const box = $('accountForYou');
        if (box && picks.length) box.innerHTML = `<h2 class="account-h2">Picked for you</h2><div class="account-mini-grid">${picks.map(r => miniCardHTML(r.p, r.why)).join('')}</div>`;
      });
    }
  }

  /* Account details */
  function renderDetails() {
    const c = getCustomer();
    const v = s => escapeAttr(s || '');
    $('accountPanel').innerHTML = `
      <form class="track-form account-form" id="profileForm" novalidate>
        <h2 class="account-h2">Your details</h2>
        <p class="track-hint">Used to fill in checkout for you.</p>
        <label class="track-field">Full name<input name="name" autocomplete="name" maxlength="80" value="${v(c.name)}" required /></label>
        <label class="track-field">Email<input name="email" type="email" autocomplete="email" value="${v(c.email)}" required /></label>
        <label class="track-field">Phone<input name="phone" type="tel" autocomplete="tel" placeholder="+961 70 123 456" value="${v(c.phone)}" /></label>
        <label class="track-field">Delivery address<textarea name="address" autocomplete="street-address" maxlength="500" rows="3">${escapeHtml(c.address || '')}</textarea></label>
        <button type="submit" class="btn btn-gold">Save details</button>
        ${errorP()}
      </form>

      <form class="track-form account-form" id="offersForm" novalidate>
        <h2 class="account-h2">Emails from us</h2>
        <label class="account-check"><input type="checkbox" name="offers" ${c.marketing_opt_in ? 'checked' : ''} /> <span>Email me about new arrivals, flash sales and offers.</span></label>
        <p class="track-hint">Order updates are always sent, whatever you choose here.</p>
        <button type="submit" class="btn btn-outline">Save choice</button>
        ${errorP()}
      </form>

      <form class="track-form account-form" id="passwordForm" novalidate>
        <h2 class="account-h2">Change password</h2>
        <label class="track-field">Current password<input name="current" type="password" autocomplete="current-password" required /></label>
        <label class="track-field">New password<input name="pw" type="password" autocomplete="new-password" minlength="8" required /></label>
        <label class="track-field">Repeat new password<input name="pw2" type="password" autocomplete="new-password" minlength="8" required /></label>
        <p class="track-hint">Changing it signs you out on your other devices.</p>
        <button type="submit" class="btn btn-navy">Change password</button>
        ${errorP()}
      </form>

      <details class="account-danger">
        <summary>Delete my account</summary>
        <form class="account-form" id="deleteForm" novalidate>
          <p class="track-hint">This removes your account, saved perfumes and back-in-stock alerts. Orders you already placed stay with the shop for delivery and records, but are no longer linked to you.</p>
          <label class="track-field">Your password<input name="current" type="password" autocomplete="current-password" required /></label>
          <button type="submit" class="btn btn-danger">Delete my account</button>
          ${errorP()}
        </form>
      </details>`;

    bindForm($('profileForm'), async f => {
      if (!f.name.value.trim()) return 'Please enter your name.';
      if (f.phone.value.replace(/\D/g, '').length < 7) return 'Please enter your phone number (we send order updates on WhatsApp).';
      const r = await customerApi('PUT', '/auth/me', {
        name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim(), address: f.address.value.trim(),
      });
      if (!r.ok) return r.error;
      setCustomer(r.data.user, r.data.token);
      showToast('Details saved ✓', 'success');
      renderAccount();
    });
    bindForm($('offersForm'), async f => {
      const r = await customerApi('PUT', '/auth/me', { marketing_opt_in: f.offers.checked });
      if (!r.ok) return r.error;
      setCustomer({ ...getCustomer(), ...r.data.user }, r.data.token);
      showToast(f.offers.checked ? "You'll get our offers by email ✓" : 'No more offer emails ✓', 'success');
    });
    bindForm($('passwordForm'), async f => {
      if (f.pw.value.length < 8) return 'New password must be at least 8 characters.';
      if (f.pw.value !== f.pw2.value) return 'The two new passwords do not match.';
      const r = await customerApi('PUT', '/auth/me', { password: f.pw.value, current_password: f.current.value });
      if (!r.ok) return r.error;
      setCustomer(r.data.user, r.data.token);
      f.reset();
      showToast('Password changed ✓', 'success');
    });
    bindForm($('deleteForm'), async f => {
      if (!f.current.value) return 'Enter your password to confirm.';
      const r = await customerApi('DELETE', '/auth/me', { current_password: f.current.value });
      if (!r.ok) return r.error;
      clearCustomer();
      if (typeof clearLocalLists === 'function') clearLocalLists();
      history.replaceState(null, '', location.pathname);
      renderAuth('signin', 'Your account has been deleted.');
    });
  }

  /* ───────────── Boot ───────────── */

  window.addEventListener('hashchange', () => { if (getCustomer()) renderAccount(); });
  document.addEventListener('catalog:updated', renderSaved);
  document.addEventListener('wishlist:updated', renderSaved);
  // Signed in / out in another tab.
  document.addEventListener('customer:changed', () => {
    if (!getCustomer()) renderAuth();
  });

  document.addEventListener('DOMContentLoaded', async () => {
    if (!getCustomer()) return renderAuth(params.get('mode') === 'register' ? 'register' : 'signin');
    renderAccount();
    // Refresh the stored details (they may have changed on another device).
    const r = await customerApi('GET', '/auth/me');
    if (r.ok && getCustomer()) {
      const c = getCustomer();
      setCustomer({ ...c, ...r.data.user }, c.token);
    } else if (!getCustomer()) {
      renderAuth('signin', 'Your session has ended. Please sign in again.');
    }
  });
})();
