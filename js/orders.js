const Orders = (() => {
  // Works as a guest. If a customer is signed in, their token is sent so the
  // order also appears under My Account → Orders.
  async function placeGuestOrder({ customer_name, customer_phone, customer_email, customer_address, location_url, payment_method, note, gift }) {
    const cart = getCart();
    if (!cart.length) throw new Error('Cart is empty');
    const customer = typeof getCustomer === 'function' ? getCustomer() : null;
    const res = await fetch(`${API_BASE}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(customer ? { Authorization: `Bearer ${customer.token}` } : {}) },
      body: JSON.stringify({
        customer_name, customer_phone, customer_email: customer_email || '', customer_address,
        location_url: location_url || '', payment_method: payment_method || 'Cash on Delivery',
        note: note || '',
        gift: gift || undefined,
        items: cart.filter(i => !i.bundle).map(i => ({ product_id: i.id, quantity: i.qty })),
        bundles: cart.filter(i => i.bundle).map(i => ({ bundle_id: i.id, quantity: i.qty })),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to place order');
    return data.order;
  }

  async function fetchAll(token) {
    const res = await fetch(`${API_BASE}/orders`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch orders');
    return data.orders;
  }
  async function fetchOne(id, token) {
    const res = await fetch(`${API_BASE}/orders/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch order');
    return data.order;
  }
  async function updateStatus(id, status, token) {
    const res = await fetch(`${API_BASE}/orders/${id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update status');
    return data.order;
  }
  async function deleteOrder(id, token) {
    const res = await fetch(`${API_BASE}/orders/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to delete order');
    return data.deleted;
  }
  function statusColor(status) {
    return { Pending: '#e8b84b', Confirmed: '#2a7ae4', Shipped: '#7952b3', Delivered: '#28a745', Cancelled: '#dc3545', 'Return Requested': '#e65100', Returned: '#6c757d' }[status] || '#888';
  }
  function formatDate(iso) {
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Photos from phones can be several MB: shrink to at most 1600px and send as JPEG.
  function imageToDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) { reject(new Error('Please choose a photo or screenshot.')); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image. Please try a screenshot (JPG or PNG).')); };
      img.src = url;
    });
  }

  // Customer sends their Wish Money payment proof. Works with the order's phone number
  // (guest) or, when signed in, with the account that placed the order.
  async function uploadPaymentProof(orderId, file, phone, submit) {
    const image = await imageToDataUrl(file);
    const customer = typeof getCustomer === 'function' ? getCustomer() : null;
    let res;
    try {
      res = await fetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}/payment-proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(customer ? { Authorization: `Bearer ${customer.token}` } : {}) },
        body: JSON.stringify({ image, phone: phone || '', submit: !!submit }),
      });
    } catch { throw new Error('Could not reach the store. Check your connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not upload the payment proof.');
    return data;
  }

  // Customer tapped Done after paying by Wish Money: only now does the order reach the admin.
  async function submitOrder(orderId, phone) {
    const customer = typeof getCustomer === 'function' ? getCustomer() : null;
    let res;
    try {
      res = await fetch(`${API_BASE}/orders/${encodeURIComponent(orderId)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(customer ? { Authorization: `Bearer ${customer.token}` } : {}) },
        body: JSON.stringify({ phone: phone || '' }),
      });
    } catch { throw new Error('Could not reach the store. Check your connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not send your order. Please try again.');
    return data;
  }

  // Admin: mark an order paid / not paid.
  async function setPaid(id, paid, token) {
    const res = await fetch(`${API_BASE}/orders/${encodeURIComponent(id)}/paid`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ paid: !!paid }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed to update payment');
    return data.order;
  }
  // Admin: the payment proof screenshot, as a temporary object URL.
  async function fetchPaymentProof(id, token) {
    const res = await fetch(`${API_BASE}/orders/${encodeURIComponent(id)}/payment-proof`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || 'Could not load the payment proof'); }
    return URL.createObjectURL(await res.blob());
  }

  return { placeGuestOrder, fetchAll, fetchOne, updateStatus, deleteOrder, statusColor, formatDate,
    uploadPaymentProof, submitOrder, setPaid, fetchPaymentProof };
})();
window.Orders = Orders;

function submitCartOrder() {
  if (!getCart().length) { showToast('Cart is empty', 'error'); return; }
  renderCheckoutForm();
}
function renderCheckoutForm() {
  const body = document.getElementById('cartBody');
  if (!body) return;
  const footer = document.querySelector('.cart-footer');
  if (footer) footer.style.display = 'none';
  const c = typeof getCustomer === 'function' ? getCustomer() : null;
  const v = s => escapeAttr(s || '');
  const wrapCents = Number(window.SITE_SETTINGS && window.SITE_SETTINGS.gift_wrap_cents) || 0;
  body.innerHTML = `
    <form id="checkoutForm" class="checkout-form">
      ${c
        ? `<p class="checkout-account">Signed in as <strong>${escapeHtml(c.name || c.email)}</strong>. This order will appear in <a href="account.html#orders">My Account</a>.</p>`
        : `<p class="checkout-account">Checking out as a guest. <a href="account.html?next=checkout">Sign in or create an account</a> to follow your orders in one place.</p>`}
      <label>Full name<input type="text" name="customer_name" autocomplete="name" value="${v(c && c.name)}" required></label>
      <label>Phone number<input type="tel" name="customer_phone" autocomplete="tel" value="${v(c && c.phone)}" required></label>
      <label>Email address<input type="email" name="customer_email" autocomplete="email" value="${v(c && c.email)}" required></label>
      <label>Delivery address<textarea name="customer_address" autocomplete="street-address" required>${escapeHtml((c && c.address) || '')}</textarea></label>
      <div class="checkout-gift">
        <label class="checkout-check"><input type="checkbox" name="is_gift" id="giftToggle"> This order is a gift</label>
        <div class="checkout-gift-fields" id="giftFields" hidden>
          <p class="checkout-gift-hint">If it goes straight to the person receiving it, put their address above. We need their phone number to arrange the delivery.</p>
          <label>Recipient name (optional)<input type="text" name="recipient_name" maxlength="80"></label>
          <label>Recipient phone<input type="tel" name="recipient_phone" autocomplete="off" maxlength="30"></label>
          <label>Gift message (optional)<textarea name="gift_message" maxlength="300" placeholder="We'll include it on a card"></textarea></label>
          <label class="checkout-check"><input type="checkbox" name="gift_wrap"> Gift wrapping${wrapCents ? ` (+${formatPrice(wrapCents)})` : ' (free)'}</label>
        </div>
      </div>
      <div class="checkout-location">
        <button type="button" class="checkout-location-btn" id="shareLocationBtn" onclick="shareLocation()">📍 Share My Location (optional)</button>
        <span class="checkout-location-status" id="locationStatus"></span>
        <input type="hidden" name="location_url" id="locationUrlInput">
      </div>
      <label>Payment method
        <select name="payment_method" class="checkout-select">
          <option value="Cash on Delivery">Cash on Delivery</option>
          <option value="Wish Money">Wish Money</option>
        </select>
      </label>
      <label>Note (optional)<textarea name="note"></textarea></label>
      <button type="submit" class="checkout-submit-btn">Confirm Order</button>
      <button type="button" class="checkout-back-btn" onclick="renderCartDrawer()">← Back to cart</button>
    </form>`;
  document.getElementById('checkoutForm').addEventListener('submit', handleCheckoutSubmit);
  document.getElementById('giftToggle').addEventListener('change', e => {
    document.getElementById('giftFields').hidden = !e.target.checked;
    // Required only for gifts (a hidden required field would block normal orders).
    e.target.form.recipient_phone.required = e.target.checked;
  });
}
function shareLocation() {
  const btn = document.getElementById('shareLocationBtn');
  const status = document.getElementById('locationStatus');
  if (!btn || !status) return;
  if (!navigator.geolocation) {
    status.textContent = 'Location isn\'t supported on this browser.';
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Getting location…';
  status.textContent = '';
  navigator.geolocation.getCurrentPosition(
    pos => {
      const { latitude, longitude } = pos.coords;
      const input = document.getElementById('locationUrlInput');
      if (input) input.value = `https://www.google.com/maps?q=${latitude},${longitude}`;
      btn.disabled = false;
      btn.textContent = '📍 Location shared ✓';
    },
    err => {
      btn.disabled = false;
      btn.textContent = '📍 Share My Location (optional)';
      status.textContent = err.code === err.PERMISSION_DENIED
        ? 'Location permission denied.'
        : 'Could not get your location.';
    },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}
async function handleCheckoutSubmit(e) {
  e.preventDefault();
  const form = e.target;
  const submitBtn = form.querySelector('.checkout-submit-btn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Placing order...';
  try {
    const paymentMethod = form.payment_method.value;
    const order = await Orders.placeGuestOrder({
      customer_name: form.customer_name.value.trim(),
      customer_phone: form.customer_phone.value.trim(),
      customer_email: form.customer_email.value.trim(),
      customer_address: form.customer_address.value.trim(),
      location_url: form.location_url.value,
      payment_method: paymentMethod,
      note: form.note.value.trim(),
      gift: form.is_gift.checked ? {
        recipient_name: form.recipient_name.value.trim(),
        recipient_phone: form.recipient_phone.value.trim(),
        message: form.gift_message.value.trim(),
        wrap: form.gift_wrap.checked,
      } : null,
    });
    saveCart([]); // clear the local cart silently — the order is already recorded server-side
    // Pre-fills track-order.html on this device.
    try { localStorage.setItem('abs_last_order', JSON.stringify({ id: order.id, phone: form.customer_phone.value.trim() })); } catch { /* storage blocked */ }
    // Guests: this browser shows a message when the order's status changes (js/auth.js).
    if (!order.linked_to_account && typeof rememberGuestOrder === 'function') {
      rememberGuestOrder(order.id, form.customer_phone.value.trim(), order.status);
    }
    if (paymentMethod === 'Wish Money') {
      renderWishMoneyInstructions(order, form.customer_phone.value.trim());
    } else {
      renderCartDrawer();
      closeCart();
      showToast(order.linked_to_account
        ? `Order ${order.id} placed! Follow it in My Account 🎉`
        : `Order ${order.id} placed! Track it any time from "Track My Order" 🎉`, 'success');
    }
  } catch (err) {
    showToast(err.message || 'Failed to place order', 'error');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Confirm Order';
  }
}
function renderWishMoneyInstructions(order, phone) {
  const body = document.getElementById('cartBody');
  if (!body) return;
  const footer = document.querySelector('.cart-footer');
  if (footer) footer.style.display = 'none';
  const number = (window.SITE_SETTINGS && window.SITE_SETTINGS.wish_money_number) || '';
  wishMoneyPending = { id: order.id, phone };
  body.innerHTML = `
    <div class="wm-instructions">
      <h3>Almost there!</h3>
      <p>Your order <strong>${order.id}</strong> is reserved. Send the amount below via Wish Money, then tap <strong>Done</strong>. We only receive your order once you tap Done.</p>
      <div class="wm-box">
        <div class="wm-row">
          <span class="wm-row-label">Amount to Send</span>
          <span class="wm-row-val">${formatPrice(order.total_cents)}</span>
        </div>
        <div class="wm-row">
          <span class="wm-row-label">Wish Money Number</span>
          ${number
            ? `<div class="wm-number-copy"><span id="wmNumberVal">${number}</span><button type="button" class="wm-copy-btn" onclick="copyWishMoneyNumber()">Copy</button></div>`
            : `<span class="wm-row-val" style="font-size:.82rem;color:var(--danger)">Not set yet — contact us on WhatsApp</span>`}
        </div>
      </div>
      ${paymentProofFormHTML(order.id, phone)}
      <p>Once we check your payment, your order moves to processing. You can follow it on <a href="track-order.html?id=${order.id}">Track My Order</a>. Questions? Message us on WhatsApp with your order ID.</p>
      <div class="proof-status error" id="wmDoneError" role="alert"></div>
      <button type="button" class="checkout-submit-btn" id="wmDoneBtn" onclick="finishWishMoneyOrder()">Done, I've paid</button>
    </div>`;
}
let wishMoneyPending = null; // the Wish Money order on screen, sent to the admin on Done

/* ── Wish Money payment proof: one upload box, used at checkout, on Track My Order and in My Account ── */
// submit: true outside checkout (Track My Order / My Account), where there is no Done button:
// sending the proof then also sends an order whose Done was never tapped.
function paymentProofFormHTML(orderId, phone, alreadySent, submit) {
  return `
    <form class="proof-form" data-proof-order="${escapeAttr(orderId)}" data-proof-phone="${escapeAttr(phone || '')}"${submit ? ' data-proof-submit' : ''}>
      <div class="proof-title">Payment proof</div>
      <p class="proof-hint">${alreadySent
        ? 'We have your proof and will check it soon. Sent the wrong picture? Upload a new one.'
        : 'After sending the money, upload a screenshot of the Wish Money transfer so we can confirm your payment faster.'}</p>
      <label class="proof-btn">
        <input type="file" accept="image/*" data-proof-file hidden>
        <span>${alreadySent ? 'Upload a new screenshot' : 'Upload screenshot'}</span>
      </label>
      <div class="proof-status" role="status" aria-live="polite"></div>
    </form>`;
}
document.addEventListener('change', async e => {
  const input = e.target.closest && e.target.closest('[data-proof-file]');
  if (!input || !input.files || !input.files[0]) return;
  const form = input.closest('[data-proof-order]');
  const status = form.querySelector('.proof-status');
  const btn = form.querySelector('.proof-btn');
  btn.classList.add('busy');
  status.className = 'proof-status';
  status.textContent = 'Uploading…';
  try {
    await Orders.uploadPaymentProof(form.dataset.proofOrder, input.files[0], form.dataset.proofPhone, form.hasAttribute('data-proof-submit'));
    status.className = 'proof-status ok';
    status.textContent = 'Thank you! We received your payment proof and will confirm your payment soon.';
    btn.querySelector('span').textContent = 'Upload a new screenshot';
    form.dispatchEvent(new CustomEvent('payment-proof:sent', { bubbles: true, detail: { id: form.dataset.proofOrder } }));
  } catch (err) {
    status.className = 'proof-status error';
    status.textContent = err.message || 'Could not upload the payment proof.';
  } finally {
    btn.classList.remove('busy');
    input.value = '';
  }
});
function copyWishMoneyNumber() {
  const el = document.getElementById('wmNumberVal');
  if (!el) return;
  navigator.clipboard.writeText(el.textContent.trim())
    .then(() => showToast('Number copied ✓', 'success'))
    .catch(() => showToast('Could not copy — please copy it manually', 'error'));
}
async function finishWishMoneyOrder() {
  const btn = document.getElementById('wmDoneBtn');
  const err = document.getElementById('wmDoneError');
  if (wishMoneyPending) {
    if (btn) { btn.disabled = true; btn.textContent = 'Sending your order…'; }
    if (err) err.textContent = '';
    try {
      await Orders.submitOrder(wishMoneyPending.id, wishMoneyPending.phone);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = "Done, I've paid"; }
      if (err) err.textContent = e.message;
      return;
    }
    showToast(`Thank you! We received order ${wishMoneyPending.id} and will confirm your payment soon.`, 'success');
    wishMoneyPending = null;
  }
  renderCartDrawer();
  closeCart();
}

// "Done, I've paid" on Track My Order / My Account, for a Wish Money order left without Done.
document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('[data-submit-order]');
  if (!btn) return;
  const box = btn.closest('.wm-done');
  const status = box && box.querySelector('.proof-status');
  btn.disabled = true;
  try {
    await Orders.submitOrder(btn.dataset.submitOrder, btn.dataset.submitPhone);
    if (box) box.innerHTML = '<div class="proof-status ok">Thank you! We received your order and will confirm your payment soon.</div>';
  } catch (err) {
    btn.disabled = false;
    if (status) { status.className = 'proof-status error'; status.textContent = err.message; }
  }
});