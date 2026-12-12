/**
 * ABS FRAGRANCES — track-order.js
 * Customer order lookup (track-order.html). Needs the order number AND the phone number
 * used at checkout; the API returns only status, dates, items and totals.
 * The form is pre-filled with this browser's last order (saved at checkout) or ?id=…
 */
(function () {
  const LAST_ORDER_KEY = 'abs_last_order';
  const $ = s => document.getElementById(s);

  // Steps a normal order moves through. 'Pending Payment' (Wish Money) sits before step 1.
  const STEPS = [
    { status: 'Pending', label: 'Order received' },
    { status: 'Confirmed', label: 'Confirmed' },
    { status: 'Shipped', label: 'On the way' },
    { status: 'Delivered', label: 'Delivered' },
  ];
  const MESSAGES = {
    'Pending Payment': 'We are waiting for your Wish Money payment. Once it arrives, your order moves to processing.',
    Pending: "We've received your order and will confirm it shortly.",
    Confirmed: 'Your order is confirmed and being prepared.',
    Shipped: 'Your order is on its way to you.',
    Delivered: 'Your order has been delivered. Enjoy your fragrance!',
    Cancelled: 'This order was cancelled. If this is unexpected, please contact us on WhatsApp.',
    'Return Requested': "We've received your return request and will contact you to arrange it.",
    Returned: 'This order was returned.',
  };

  let lookupPhone = ''; // phone of the current lookup, needed to upload a payment proof as a guest

  // Paid / not paid line, and the Wish Money proof upload while it is unpaid.
  function paymentHTML(o) {
    const closed = o.status === 'Cancelled' || o.status === 'Returned';
    if (o.paid_at) return '<span class="pay-state paid">Paid</span>';
    if (closed) return '';
    const wish = o.payment_method === 'Wish Money';
    const label = wish
      ? (o.payment_proof_at ? 'Not paid yet · proof sent, being checked' : 'Not paid yet')
      : 'Not paid yet · cash on delivery';
    // Wish Money order whose Done was never tapped: we haven't received it yet.
    const done = wish && o.submitted === false
      ? `<div class="wm-done"><p class="proof-hint">We have not received this order yet. Once you have sent the Wish Money payment, tap Done.</p>
           <button type="button" class="btn btn-gold btn-sm" data-submit-order="${escapeAttr(o.id)}" data-submit-phone="${escapeAttr(lookupPhone)}">Done, I've paid</button>
           <div class="proof-status" role="status"></div></div>`
      : '';
    return `<span class="pay-state unpaid">${label}</span>` + done
      + (wish && typeof paymentProofFormHTML === 'function' ? paymentProofFormHTML(o.id, lookupPhone, !!o.payment_proof_at, true) : '');
  }

  const fmtDate = d => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  // Also used by account.html ("My Orders"); `extra` is HTML added at the bottom of the card.
  function resultHTML(o, extra = '') {
    const returning = o.status === 'Return Requested' || o.status === 'Returned';
    const idx = o.status === 'Pending Payment' ? 0 : returning ? STEPS.length - 1 : STEPS.findIndex(s => s.status === o.status);
    const cancelled = o.status === 'Cancelled';
    const steps = cancelled ? '' : `
      <ol class="track-steps">
        ${STEPS.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'current' : ''}"${i === idx ? ' aria-current="step"' : ''}>
          <span class="track-dot" aria-hidden="true"></span><span>${i === 0 && o.status === 'Pending Payment' ? 'Awaiting payment' : s.label}</span></li>`).join('')}
      </ol>`;
    return `
      <article class="track-card">
        <header class="track-card-head">
          <div>
            <div class="track-label">Order</div>
            <div class="track-id">${escapeHtml(o.id)}</div>
          </div>
          <span class="track-status ${cancelled || o.status === 'Returned' ? 'cancelled' : o.status === 'Delivered' ? 'delivered' : ''}">${escapeHtml(o.status)}</span>
        </header>
        ${steps}
        <p class="track-message">${MESSAGES[o.status] || ''}</p>
        ${paymentHTML(o)}
        ${o.is_gift ? `<p class="track-gift">🎁 Gift${o.recipient_name ? ` for ${escapeHtml(o.recipient_name)}` : ''}${o.gift_wrap ? ' · gift wrapped' : ''}${o.gift_message ? `<br><em>“${escapeHtml(o.gift_message)}”</em>` : ''}</p>` : ''}
        <ul class="track-items">
          ${o.items.map(i => `<li><span>${i.quantity} × ${escapeHtml(i.name)}</span><span>${formatPrice(i.price_cents * i.quantity)}</span></li>`).join('')}
          <li class="track-sub"><span>Delivery</span><span>${formatPrice(o.delivery_cents)}</span></li>
          ${o.gift_wrap_cents ? `<li class="track-sub"><span>Gift wrapping</span><span>${formatPrice(o.gift_wrap_cents)}</span></li>` : ''}
          <li class="track-total"><span>Total · ${escapeHtml(o.payment_method)}</span><span>${formatPrice(o.total_cents)}</span></li>
        </ul>
        <div class="track-dates">Placed ${fmtDate(o.placed_at)}${o.updated_at && o.updated_at !== o.placed_at ? ` · Last update ${fmtDate(o.updated_at)}` : ''}</div>
        ${extra}
        <a class="pdp-help" href="${buildWaLink(`Hi! I have a question about my order ${o.id}.`)}" target="_blank" rel="noopener">Questions about this order? Chat with us on WhatsApp →</a>
      </article>`;
  }
  window.orderCardHTML = resultHTML;

  async function lookup(id, phone) {
    const btn = $('trackBtn'), err = $('trackError'), out = $('trackResult');
    err.hidden = true;
    btn.disabled = true; btn.textContent = 'Checking…';
    out.innerHTML = '';
    // The API can take a while to wake up; let the customer know it's still working.
    const slow = setTimeout(() => { btn.textContent = 'Still checking…'; }, 6000);
    try {
      const res = await fetch(`${API_BASE}/orders/track?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      lookupPhone = phone;
      // Watch this order from now on, so this browser shows a message when its status changes.
      if (typeof rememberGuestOrder === 'function') rememberGuestOrder(data.order.id, phone, data.order.status);
      out.innerHTML = resultHTML(data.order);
      out.querySelector('.track-card').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    } catch (e) {
      err.textContent = e.message === 'Failed to fetch' ? "We couldn't reach the store. Check your connection and try again." : e.message;
      err.hidden = false;
    } finally {
      clearTimeout(slow);
      btn.disabled = false; btn.textContent = 'Track order';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!$('trackForm')) return; // account.html loads this file only for orderCardHTML
    // After a proof is uploaded, show the fresh state (e.g. "proof sent, being checked").
    document.addEventListener('payment-proof:sent', e => {
      if (lookupPhone && e.detail && e.detail.id) setTimeout(() => lookup(e.detail.id, lookupPhone), 1800);
    });
    let last = {};
    try { last = JSON.parse(localStorage.getItem(LAST_ORDER_KEY) || '{}') || {}; } catch { /* ignore */ }
    const params = new URLSearchParams(location.search);
    $('trackId').value = params.get('id') || last.id || '';
    $('trackPhone').value = (params.get('id') && params.get('id') !== last.id) ? '' : (last.phone || '');

    $('trackForm').addEventListener('submit', e => {
      e.preventDefault();
      const id = $('trackId').value.trim().toUpperCase();
      const phone = $('trackPhone').value.trim();
      const err = $('trackError');
      if (!/^ORD-\d{6,}$/.test(id)) { err.textContent = 'Order numbers look like ORD-1731593200000.'; err.hidden = false; $('trackId').focus(); return; }
      if (phone.replace(/\D/g, '').length < 7) { err.textContent = 'Please enter the phone number you ordered with.'; err.hidden = false; $('trackPhone').focus(); return; }
      lookup(id, phone);
    });
    if ($('trackId').value && $('trackPhone').value) lookup($('trackId').value, $('trackPhone').value);
  });
})();
