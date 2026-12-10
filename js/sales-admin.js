/**
 * ABS FRAGRANCES — sales-admin.js
 * Admin "Sales & Bundles" page: put perfumes on sale (new price per perfume) and
 * manage bundle offers. Relies on dashboard.js helpers (esc, showToast, getBrandName,
 * getBrandEmoji, loadProductsData) and products.js (PRODUCTS, formatPrice).
 */
(function injectSalesCss() {
  const st = document.createElement('style');
  st.textContent = `
    .sl-card { background:var(--white); box-shadow:0 1px 8px rgba(22,56,70,.05); margin-bottom:1.8rem; }
    .sl-head { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:.8rem; padding:1.1rem 1.3rem; border-bottom:1px solid rgba(22,56,70,.08); }
    .sl-head h3 { margin:0; font-family:var(--serif); font-size:1.15rem; color:var(--navy); font-weight:500; }
    .sl-sub { font-family:var(--sans); font-size:.75rem; color:var(--muted); }
    .sl-bar { display:flex; gap:.7rem; align-items:center; flex-wrap:wrap; padding:1rem 1.3rem; }
    .sl-search { flex:1 1 220px; max-width:320px; padding:.65rem .9rem; border:1px solid rgba(22,56,70,.18); font-family:var(--sans); font-size:.82rem; outline:none; background:var(--white); color:var(--navy); }
    .sl-search:focus { border-color:var(--gold); }
    .sl-chips { display:flex; gap:.5rem; flex-wrap:wrap; }
    .sl-chip { padding:.5rem .95rem; border:1px solid rgba(22,56,70,.18); background:var(--white); color:var(--muted); font-family:var(--sans); font-size:.68rem; letter-spacing:.12em; text-transform:uppercase; cursor:pointer; }
    .sl-chip.active { background:var(--bg); color:var(--navy); border-color:var(--gold); }
    .sl-price { width:96px; padding:.45rem .6rem; border:1px solid rgba(22,56,70,.18); font-family:var(--sans); font-size:.82rem; outline:none; }
    .sl-price:disabled { background:rgba(22,56,70,.04); color:var(--muted); }
    .sl-old { text-decoration:line-through; color:var(--muted); }
    .sl-tag { font-family:var(--sans); font-size:.62rem; letter-spacing:.08em; text-transform:uppercase; padding:.2rem .5rem; background:#b3372f; color:#fff; }
    .sl-tag.off { background:rgba(22,56,70,.1); color:var(--muted); }
    .sl-scroll { max-height:560px; overflow:auto; }
    .sl-form { padding:1.3rem; display:grid; grid-template-columns:1fr 1fr; gap:1rem; border-bottom:1px solid rgba(22,56,70,.08); background:rgba(196,162,112,.06); }
    .sl-form .full { grid-column:1/-1; }
    .sl-form label { display:block; font-family:var(--sans); font-size:.7rem; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); margin-bottom:.35rem; }
    .sl-items { display:flex; flex-direction:column; gap:.4rem; margin-top:.6rem; }
    .sl-item { display:flex; align-items:center; gap:.7rem; background:var(--white); padding:.45rem .7rem; border:1px solid rgba(22,56,70,.1); font-family:var(--sans); font-size:.82rem; }
    .sl-item span:first-child { flex:1; }
    .sl-qty { width:60px; padding:.3rem .4rem; border:1px solid rgba(22,56,70,.18); }
    .sl-photo { display:flex; align-items:center; gap:1rem; flex-wrap:wrap; }
    .sl-photo-prev { width:200px; height:120px; background:var(--white); border:1px dashed rgba(22,56,70,.2); display:flex; align-items:center; justify-content:center; text-align:center; padding:.4rem; overflow:hidden; }
    .sl-photo-prev img { width:100%; height:100%; object-fit:cover; }
    @media (max-width:700px){ .sl-form{grid-template-columns:1fr;} }`;
  document.head.appendChild(st);
})();

const SL = { search: '', filter: '', draft: {}, bundles: [], form: null,
  flash: { name: '', percent: '', start: '', end: '', scope: '', round: 'cent', picked: [], pickSearch: '', preview: null, list: null, busy: false },
  bulk: { percent: '', scope: '', round: 'cent', includeSale: true, preview: null, last: null, busy: false } };

function slToken() { return { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` }; }
function slCents(v) { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 100) : null; }

/* ── entry point (called by the view router) ── */
async function renderSalesView() {
  // Draft starts from what is saved: checked = currently on sale.
  SL.draft = {};
  Object.values(PRODUCTS).forEach(p => {
    SL.draft[p.id] = { on: p.onSale, value: p.onSale ? (p.saleCents / 100).toFixed(2) : '' };
  });
  SL.form = null;
  SL.bulk.preview = null;
  SL.flash.preview = null;
  slLoadLastPriceChange();
  slLoadFlashSales();
  try {
    const r = await fetch(`${API_BASE}/bundles/all`, { headers: slToken() });
    const d = await r.json();
    SL.bundles = r.ok ? d.bundles : [];
  } catch { SL.bundles = []; }
  slRender();
}

function slRender() {
  document.getElementById('dashContent').innerHTML = `
    <div class="sl-card" id="slFlash">${slFlashHTML()}</div>
    <div class="sl-card" id="slBulk">${slBulkHTML()}</div>
    <div class="sl-card" id="slSales">
      <div class="sl-head">
        <div>
          <h3>Perfume sales</h3>
          <div class="sl-sub">Tick the perfumes to put on sale, type the new price, then save. Sale perfumes appear in the “Sale” tab of All Perfumes.</div>
        </div>
        <div style="display:flex;gap:.6rem;flex-wrap:wrap">
          <button class="btn btn-outline btn-sm" onclick="slEndAll()">End all sales</button>
          <button class="btn btn-gold btn-sm" onclick="slSaveSales()">Save sales</button>
        </div>
      </div>
      <div class="sl-bar">
        <input class="sl-search" id="slSearch" placeholder="Search perfumes…" value="${esc(SL.search)}" oninput="SL.search=this.value;slRows()" />
        <div class="sl-chips">
          ${['', 'Men', 'Women', 'Unisex', 'Musk', 'OnSale'].map(g => `<button class="sl-chip ${SL.filter === g ? 'active' : ''}" onclick="SL.filter='${g}';slChips();slRows()">${g === '' ? 'All' : g === 'OnSale' ? 'On sale' : g}</button>`).join('')}
        </div>
        <div style="margin-left:auto;display:flex;gap:.4rem;align-items:center">
          <input class="sl-price" id="slPct" type="number" min="1" max="99" placeholder="% off" />
          <button class="btn btn-outline btn-sm" onclick="slApplyPct()">Apply to ticked</button>
        </div>
      </div>
      <div class="sl-scroll">
        <table class="data-table">
          <thead><tr><th style="width:40px"></th><th style="width:60px">Photo</th><th>Perfume</th><th>Brand</th><th>Regular price</th><th>Sale price ($)</th><th>Status</th></tr></thead>
          <tbody id="slBody"></tbody>
        </table>
      </div>
    </div>

    <div class="sl-card" id="slBundles">
      <div class="sl-head">
        <div>
          <h3>Bundle offers</h3>
          <div class="sl-sub">Bundles are shown on the home page only. Switch a bundle off to hide it.</div>
        </div>
        <button class="btn btn-gold btn-sm" onclick="slOpenBundle()">+ New bundle</button>
      </div>
      <div id="slBundleForm"></div>
      <table class="data-table">
        <thead><tr><th>Bundle</th><th>Perfumes</th><th>Regular total</th><th>Bundle price</th><th>Visible</th><th>Actions</th></tr></thead>
        <tbody id="slBundleBody"></tbody>
      </table>
    </div>`;
  slRows();
  slBundleRows();
}

function slChips() {
  document.querySelectorAll('.sl-chip').forEach((c, i) => c.classList.toggle('active', ['', 'Men', 'Women', 'Unisex', 'Musk', 'OnSale'][i] === SL.filter));
}

function slVisibleProducts() {
  const q = SL.search.toLowerCase().trim();
  return Object.values(PRODUCTS).filter(p => {
    if (SL.filter === 'OnSale') { if (!SL.draft[p.id]?.on) return false; }
    else if (SL.filter && p.gender !== SL.filter) return false;
    return !q || p.name.toLowerCase().includes(q) || getBrandName(p.brand).toLowerCase().includes(q);
  });
}

function slRows() {
  const body = document.getElementById('slBody');
  if (!body) return;
  const list = slVisibleProducts();
  if (!list.length) { body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:2rem;color:var(--muted)">No perfumes found.</td></tr>'; return; }
  body.innerHTML = list.map(p => {
    const d = SL.draft[p.id] || { on: false, value: '' };
    const thumb = p.image ? `<img src="${esc(p.image)}" style="width:100%;height:100%;object-fit:contain">` : `<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font-size:1.2rem">${getBrandEmoji(p.brand)}</span>`;
    return `<tr>
      <td><input type="checkbox" ${d.on ? 'checked' : ''} onchange="slToggle('${p.id}',this.checked)" /></td>
      <td><div style="width:40px;height:48px;overflow:hidden;background:var(--bg)">${thumb}</div></td>
      <td style="font-size:.85rem;color:var(--navy)">${esc(p.name)}</td>
      <td style="font-size:.78rem">${esc(getBrandName(p.brand))}</td>
      <td style="font-size:.82rem" id="slo-${p.id}" class="${d.on ? 'sl-old' : ''}">${p.regularPrice}</td>
      <td><input class="sl-price" type="number" min="0" step="0.01" id="slp-${p.id}" value="${esc(d.value)}" ${d.on ? '' : 'disabled'} oninput="SL.draft['${p.id}'].value=this.value;slStatus('${p.id}')" /></td>
      <td id="sls-${p.id}">${slStatusTag(p)}</td>
    </tr>`;
  }).join('');
}

// Status = what customers see right now vs. what the admin has changed but not saved yet.
function slStatusTag(p) {
  const d = SL.draft[p.id] || { on: false, value: '' };
  const savedValue = p.onSale ? (p.saleCents / 100).toFixed(2) : '';
  const changed = d.on !== p.onSale || (d.on && slCents(d.value) !== slCents(savedValue));
  if (changed) return '<span class="sl-tag off" style="background:rgba(196,162,112,.2);color:var(--gold)">Not saved</span>';
  if (p.onSale && p.saleEndsAt) return `<span class="sl-tag" title="Part of a flash sale. Changing its price here makes it an ordinary sale.">Flash · ends ${slWhen(p.saleEndsAt)}</span>`;
  return p.onSale ? '<span class="sl-tag">On sale</span>' : '<span class="sl-tag off">Regular</span>';
}

function slStatus(id) {
  const cell = document.getElementById('sls-' + id);
  if (cell) cell.innerHTML = slStatusTag(PRODUCTS[id]);
}

function slToggle(id, on) {
  SL.draft[id].on = on;
  if (!on) SL.draft[id].value = '';
  const inp = document.getElementById('slp-' + id);
  if (inp) { inp.disabled = !on; if (!on) inp.value = ''; if (on) inp.focus(); }
  document.getElementById('slo-' + id)?.classList.toggle('sl-old', on);
  slStatus(id);
}

function slApplyPct() {
  const pct = parseFloat(document.getElementById('slPct').value);
  if (!(pct > 0 && pct < 100)) { showToast('Enter a percentage between 1 and 99', 'error'); return; }
  let n = 0;
  Object.values(PRODUCTS).forEach(p => {
    const d = SL.draft[p.id];
    if (d && d.on) { d.value = (p.priceCents * (1 - pct / 100) / 100).toFixed(2); n++; }
  });
  if (!n) { showToast('Tick at least one perfume first', 'error'); return; }
  slRows();
  showToast(`${pct}% off applied to ${n} perfume${n > 1 ? 's' : ''} — press Save sales`);
}

async function slSaveSales() {
  const items = [];
  for (const p of Object.values(PRODUCTS)) {
    const d = SL.draft[p.id];
    if (!d) continue;
    if (d.on) {
      const cents = slCents(d.value);
      if (cents === null || cents < 0) { showToast(`Enter a sale price for "${p.name}"`, 'error'); return; }
      if (cents >= p.priceCents) { showToast(`Sale price for "${p.name}" must be lower than ${p.regularPrice}`, 'error'); return; }
      items.push({ product_id: p.id, sale_price_cents: cents });
    } else if (p.onSale) {
      items.push({ product_id: p.id, sale_price_cents: null }); // unticked → sale ends
    }
  }
  if (!items.length) { showToast('Nothing to save — tick a perfume and enter a price', 'error'); return; }
  try {
    const r = await fetch(`${API_BASE}/sales`, { method: 'PUT', headers: slToken(), body: JSON.stringify({ items }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed to save sales');
    showToast('Sales saved ✓', 'success');
    await loadProductsData();
    renderSalesView();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

async function slEndAll() {
  if (!confirm('End every sale? All perfumes go back to their regular price.')) return;
  // Clear ticks and typed prices straight away, saved or not.
  Object.keys(SL.draft).forEach(id => { SL.draft[id] = { on: false, value: '' }; });
  const pct = document.getElementById('slPct');
  if (pct) pct.value = '';
  slRows();
  if (!Object.values(PRODUCTS).some(p => p.onSale)) { showToast('All sales ended'); return; }
  try {
    const r = await fetch(`${API_BASE}/sales`, { method: 'DELETE', headers: slToken() });
    if (!r.ok) throw new Error((await r.json()).error || 'Failed');
    showToast('All sales ended');
    await loadProductsData();
    renderSalesView();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

/* ── bundles ── */
function slBundleRows() {
  const body = document.getElementById('slBundleBody');
  if (!body) return;
  if (!SL.bundles.length) { body.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--muted)">No bundle offers yet. Click “+ New bundle”.</td></tr>'; return; }
  body.innerHTML = SL.bundles.map(b => {
    const regular = b.items.reduce((s, i) => s + i.price_cents * i.quantity, 0);
    return `<tr>
      <td style="font-size:.85rem;color:var(--navy)">${esc(b.name)}</td>
      <td style="font-size:.78rem">${b.items.map(i => `${i.quantity > 1 ? i.quantity + '× ' : ''}${esc(i.name)}`).join(', ')}</td>
      <td class="sl-old" style="font-size:.82rem">${formatPrice(regular)}</td>
      <td style="font-size:.85rem;font-weight:500">${formatPrice(b.price_cents)}</td>
      <td><input type="checkbox" ${b.is_active ? 'checked' : ''} onchange="slBundleActive('${b.id}',this.checked)" /></td>
      <td style="white-space:nowrap">
        <button class="btn btn-outline btn-sm" onclick="slOpenBundle('${b.id}')">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="slDeleteBundle('${b.id}')">Delete</button>
      </td>
    </tr>`;
  }).join('');
}

function slOpenBundle(id) {
  const b = id ? SL.bundles.find(x => x.id === id) : null;
  SL.form = b
    ? { id: b.id, name: b.name, description: b.description || '', image_url: b.image_url || '', price: (b.price_cents / 100).toFixed(2), is_active: b.is_active, items: b.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })) }
    : { id: null, name: '', description: '', image_url: '', price: '', is_active: true, items: [] };
  slFormRender();
  document.getElementById('slBundleForm').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function slFormRender() {
  const box = document.getElementById('slBundleForm');
  const f = SL.form;
  if (!f) { box.innerHTML = ''; return; }
  const regular = f.items.reduce((s, i) => s + (PRODUCTS[i.product_id]?.priceCents || 0) * i.quantity, 0);
  const price = slCents(f.price);
  const save = price != null ? regular - price : 0;
  const options = Object.values(PRODUCTS).filter(p => !f.items.some(i => i.product_id === p.id))
    .map(p => `<option value="${p.id}">${esc(p.name)} — ${esc(getBrandName(p.brand))} (${p.regularPrice})</option>`).join('');
  box.innerHTML = `<div class="sl-form">
    <div><label>Bundle name</label><input class="form-input" value="${esc(f.name)}" oninput="SL.form.name=this.value" placeholder="e.g. Gift set for him" /></div>
    <div><label>Bundle price ($)</label><input class="form-input" type="number" min="0" step="0.01" value="${esc(f.price)}" oninput="SL.form.price=this.value;slSummary()" /></div>
    <div class="full"><label>Description (optional)</label><input class="form-input" value="${esc(f.description)}" oninput="SL.form.description=this.value" /></div>
    <div class="full">
      <label>Bundle photo (shown on the right of the offer)</label>
      <div class="sl-photo">
        <div class="sl-photo-prev">${f.image_url ? `<img src="${esc(f.image_url)}" alt="">` : '<span class="sl-sub">No photo yet — upload one to show on the right of the offer</span>'}</div>
        <div style="display:flex;gap:.5rem;flex-wrap:wrap">
          <label class="btn btn-outline btn-sm" style="margin:0;cursor:pointer;text-transform:none;letter-spacing:0">${f.image_url ? 'Change photo' : 'Upload photo'}<input type="file" accept="image/*" hidden onchange="slBundlePhoto(this)" /></label>
          ${f.image_url ? '<button class="btn btn-danger btn-sm" onclick="SL.form.image_url=\'\';slFormRender()">Remove</button>' : ''}
        </div>
      </div>
    </div>
    <div class="full">
      <label>Perfumes in this bundle</label>
      <div style="display:flex;gap:.6rem;flex-wrap:wrap">
        <select class="form-select" id="slAddPerfume" style="flex:1;min-width:220px"><option value="">Add a perfume…</option>${options}</select>
        <button class="btn btn-outline btn-sm" onclick="slAddItem()">+ Add</button>
      </div>
      <div class="sl-items">${f.items.map((i, idx) => `<div class="sl-item"><span>${esc(PRODUCTS[i.product_id]?.name || i.product_id)}</span><span class="sl-sub">${PRODUCTS[i.product_id]?.regularPrice || ''}</span>
        <input class="sl-qty" type="number" min="1" value="${i.quantity}" onchange="SL.form.items[${idx}].quantity=Math.max(1,parseInt(this.value)||1);slFormRender()" />
        <button class="btn btn-danger btn-sm" onclick="SL.form.items.splice(${idx},1);slFormRender()">✕</button></div>`).join('') || '<div class="sl-sub">No perfumes added yet.</div>'}</div>
      <div class="sl-sub" id="slSummary" style="margin-top:.6rem"></div>
    </div>
    <div><label style="display:flex;gap:.5rem;align-items:center;text-transform:none;letter-spacing:0;font-size:.82rem"><input type="checkbox" ${f.is_active ? 'checked' : ''} onchange="SL.form.is_active=this.checked" /> Show on the home page</label></div>
    <div style="display:flex;gap:.6rem;justify-content:flex-end">
      <button class="btn btn-outline btn-sm" onclick="SL.form=null;slFormRender()">Cancel</button>
      <button class="btn btn-gold btn-sm" onclick="slSaveBundle()">${f.id ? 'Save changes' : 'Create bundle'}</button>
    </div>
  </div>`;
  slSummary();
}

function slSummary() {
  const el = document.getElementById('slSummary');
  if (!el || !SL.form) return;
  const regular = SL.form.items.reduce((s, i) => s + (PRODUCTS[i.product_id]?.priceCents || 0) * i.quantity, 0);
  const price = slCents(SL.form.price);
  el.textContent = `Regular total ${formatPrice(regular)}` + (price != null ? ` · customer saves ${formatPrice(Math.max(0, regular - price))}` : '');
}

async function slBundlePhoto(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    SL.form.image_url = await compressImage(file, 1200, 0.82);
    slFormRender();
  } catch (err) { showToast(err.message || 'Could not read that image', 'error'); }
}

function slAddItem() {
  const id = document.getElementById('slAddPerfume').value;
  if (!id) return;
  SL.form.items.push({ product_id: id, quantity: 1 });
  slFormRender();
}

async function slSaveBundle() {
  const f = SL.form;
  const price = slCents(f.price);
  if (!f.name.trim()) { showToast('Give the bundle a name', 'error'); return; }
  if (price === null || price < 0) { showToast('Enter the bundle price', 'error'); return; }
  if (!f.items.length) { showToast('Add at least one perfume', 'error'); return; }
  if (!f.image_url) { showToast('Upload a photo for the bundle', 'error'); return; }
  const body = { name: f.name.trim(), description: f.description.trim(), image_url: f.image_url.trim(), price_cents: price, is_active: f.is_active, items: f.items };
  try {
    const r = await fetch(`${API_BASE}/bundles${f.id ? '/' + f.id : ''}`, { method: f.id ? 'PUT' : 'POST', headers: slToken(), body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed to save bundle');
    showToast(f.id ? 'Bundle updated ✓' : 'Bundle created ✓', 'success');
    SL.form = null;
    const all = await fetch(`${API_BASE}/bundles/all`, { headers: slToken() });
    SL.bundles = (await all.json()).bundles || [];
    slFormRender(); slBundleRows();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}

async function slBundleActive(id, on) {
  const b = SL.bundles.find(x => x.id === id);
  if (!b) return;
  try {
    const r = await fetch(`${API_BASE}/bundles/${id}`, { method: 'PUT', headers: slToken(), body: JSON.stringify({ name: b.name, description: b.description, image_url: b.image_url, price_cents: b.price_cents, is_active: on, items: b.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })) }) });
    if (!r.ok) throw new Error((await r.json()).error || 'Failed');
    b.is_active = on;
    showToast(on ? 'Bundle is now on the home page' : 'Bundle hidden from the home page');
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); slBundleRows(); }
}

async function slDeleteBundle(id) {
  if (!confirm('Delete this bundle offer?')) return;
  try {
    const r = await fetch(`${API_BASE}/bundles/${id}`, { method: 'DELETE', headers: slToken() });
    if (!r.ok) throw new Error((await r.json()).error || 'Failed');
    SL.bundles = SL.bundles.filter(b => b.id !== id);
    showToast('Bundle deleted');
    slBundleRows();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}


/* ── Change all prices (raise or lower many regular prices by a percentage) ──
   Preview first, then apply. Every change is logged on the server so the last one can be undone. */
function slBulkScopes() {
  const brands = Object.values(BRANDS || {}).sort((a, b) => a.name.localeCompare(b.name));
  return [['', 'All perfumes'], ['g:Men', "Men's perfumes"], ['g:Women', "Women's perfumes"], ['g:Unisex', 'Unisex perfumes'], ['g:Musk', 'Musk']]
    .concat(brands.map(b => ['b:' + b.id, 'Brand: ' + b.name]));
}
function slBulkHTML() {
  const B = SL.bulk;
  const pv = B.preview;
  const money = c => formatPrice(c);
  const pct = Number(B.percent);
  return `
    <div class="sl-head">
      <div>
        <h3>Change all prices</h3>
        <div class="sl-sub">Raise (or lower) regular prices by a percentage — e.g. <strong>10</strong> raises every price by 10%, <strong>-5</strong> lowers it by 5%. You'll see every new price before anything is saved, and you can undo the last change.</div>
      </div>
    </div>
    <div class="sl-bar">
      <label class="sl-sub" style="display:flex;align-items:center;gap:.4rem">Change by
        <input class="sl-price" id="slBulkPct" type="number" step="0.5" min="-50" max="200" placeholder="+10" value="${esc(B.percent)}" oninput="slBulkPctInput(this.value)" style="width:80px"/> %</label>
      <select class="sl-search" style="max-width:220px" onchange="SL.bulk.scope=this.value;SL.bulk.preview=null;slBulkRefresh()">
        ${slBulkScopes().map(([v, l]) => `<option value="${esc(v)}" ${B.scope === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select>
      <select class="sl-search" style="max-width:190px" onchange="SL.bulk.round=this.value;SL.bulk.preview=null;slBulkRefresh()">
        ${[['cent', 'Exact (to the cent)'], ['half', 'Round to $0.50'], ['dollar', 'Round to $1']].map(([v, l]) => `<option value="${v}" ${B.round === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <label class="sl-sub" style="display:flex;align-items:center;gap:.4rem;cursor:pointer"><input type="checkbox" ${B.includeSale ? 'checked' : ''} onchange="SL.bulk.includeSale=this.checked;SL.bulk.preview=null;slBulkRefresh()"/> Also change sale prices (keeps the same discount)</label>
      <button class="btn btn-outline btn-sm" onclick="slBulkPreview()" ${B.busy ? 'disabled' : ''}>Preview</button>
    </div>
    ${pv ? `
      <div style="padding:0 1.3rem 1.2rem">
        <div class="sl-sub" style="margin-bottom:.6rem;color:var(--navy)"><strong>${pv.count}</strong> of ${pv.matched} perfume${pv.matched === 1 ? '' : 's'} will change by ${pct > 0 ? '+' : ''}${pct}%.</div>
        ${pv.count ? `
        <div class="sl-scroll" style="max-height:260px">
          <table class="data-table"><thead><tr><th>Perfume</th><th>Price now</th><th>New price</th><th>Sale now</th><th>New sale</th></tr></thead>
          <tbody>${pv.changes.map(c => `<tr>
            <td>${esc(c.name)}</td><td>${money(c.old_price_cents)}</td><td><strong>${money(c.new_price_cents)}</strong></td>
            <td>${c.old_sale_cents == null ? '—' : money(c.old_sale_cents)}</td>
            <td>${c.new_sale_cents == null ? (c.old_sale_cents != null ? '<span style="color:var(--danger)">sale ends</span>' : '—') : money(c.new_sale_cents)}</td></tr>`).join('')}</tbody></table>
        </div>
        <div style="display:flex;gap:.6rem;margin-top:.9rem;flex-wrap:wrap">
          <button class="btn btn-gold btn-sm" onclick="slBulkApply()" ${B.busy ? 'disabled' : ''}>Apply to ${pv.count} perfume${pv.count === 1 ? '' : 's'}</button>
          <button class="btn btn-outline btn-sm" onclick="SL.bulk.preview=null;slBulkRefresh()">Cancel</button>
        </div>` : ''}
      </div>` : ''}
    ${B.last ? `
      <div class="sl-bar" style="border-top:1px solid rgba(22,56,70,.08)">
        <span class="sl-sub">Last change: <strong>${Number(B.last.percent) > 0 ? '+' : ''}${Number(B.last.percent)}%</strong> on ${B.last.count} perfume${B.last.count === 1 ? '' : 's'}, ${new Date(B.last.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        <button class="btn btn-outline btn-sm" onclick="slBulkUndo()" ${B.busy ? 'disabled' : ''}>Undo this change</button>
      </div>` : ''}`;
}
function slBulkRefresh(keepFocus) {
  const box = document.getElementById('slBulk');
  if (!box) return;
  box.innerHTML = slBulkHTML();
  if (keepFocus) { const i = document.getElementById('slBulkPct'); if (i) i.focus(); }
}
// Typing the percentage only updates the value; the card is redrawn just once, to hide an
// old preview (redrawing on every key would lose what is being typed).
function slBulkPctInput(v) {
  SL.bulk.percent = v;
  if (SL.bulk.preview) { SL.bulk.preview = null; slBulkRefresh(true); }
}
function slBulkBody(dryRun) {
  const B = SL.bulk;
  const body = { percent: Number(B.percent), round: B.round, include_sale: B.includeSale, dry_run: dryRun };
  if (B.scope.startsWith('g:')) body.gender = B.scope.slice(2);
  if (B.scope.startsWith('b:')) body.brand_id = B.scope.slice(2);
  return body;
}
async function slBulkPreview() {
  const pct = Number(SL.bulk.percent);
  if (!Number.isFinite(pct) || pct === 0 || pct < -50 || pct > 200) { showToast('Enter a percentage between -50 and 200, e.g. 10', 'error'); return; }
  SL.bulk.busy = true; slBulkRefresh();
  try {
    const r = await fetch(`${API_BASE}/products/bulk-price`, { method: 'POST', headers: slToken(), body: JSON.stringify(slBulkBody(true)) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Preview failed');
    SL.bulk.preview = d;
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
  SL.bulk.busy = false; slBulkRefresh();
}
async function slBulkApply() {
  const pv = SL.bulk.preview;
  if (!pv || !pv.count) return;
  const pct = Number(SL.bulk.percent);
  if (!confirm(`Change ${pv.count} price${pv.count === 1 ? '' : 's'} by ${pct > 0 ? '+' : ''}${pct}%? You can undo this afterwards.`)) return;
  SL.bulk.busy = true; slBulkRefresh();
  try {
    const r = await fetch(`${API_BASE}/products/bulk-price`, { method: 'POST', headers: slToken(), body: JSON.stringify(slBulkBody(false)) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not change the prices');
    showToast(`Prices changed for ${d.count} perfume${d.count === 1 ? '' : 's'} ✓`, 'success');
    SL.bulk.percent = ''; SL.bulk.preview = null; SL.bulk.busy = false;
    await loadProductsData();
    await renderSalesView();
    return;
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
  SL.bulk.busy = false; slBulkRefresh();
}
async function slLoadLastPriceChange() {
  try {
    const r = await fetch(`${API_BASE}/products/bulk-price/last`, { headers: slToken(), cache: 'no-store' });
    const d = await r.json();
    SL.bulk.last = r.ok ? d.last : null;
  } catch { SL.bulk.last = null; }
  slBulkRefresh();
}
async function slBulkUndo() {
  const L = SL.bulk.last;
  if (!L || !confirm(`Undo the ${Number(L.percent) > 0 ? '+' : ''}${Number(L.percent)}% change and put the old prices back?`)) return;
  SL.bulk.busy = true; slBulkRefresh();
  try {
    const r = await fetch(`${API_BASE}/products/bulk-price/undo`, { method: 'POST', headers: slToken() });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Undo failed');
    showToast(d.skipped ? `${d.restored} prices restored; ${d.skipped} skipped because they were edited since` : `${d.restored} prices restored ✓`, d.skipped ? '' : 'success');
    SL.bulk.busy = false;
    await loadProductsData();
    await renderSalesView();
    return;
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
  SL.bulk.busy = false; slBulkRefresh();
}

/* ───────────── Flash sales (start and end by themselves) ───────────── */
function slWhen(iso) {
  return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
// <input type="datetime-local"> value for a Date, in the admin's own time zone.
function slLocalInput(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const SL_FLASH_STATUS = {
  live: ['Running', 'background:#b3372f;color:#fff'],
  scheduled: ['Scheduled', 'background:rgba(196,162,112,.2);color:var(--gold)'],
  ended: ['Finished', ''],
  cancelled: ['Cancelled', ''],
};
function slFlashHTML() {
  const F = SL.flash;
  const pv = F.preview;
  const money = c => formatPrice(c);
  const scopes = slBulkScopes().map(([v, l]) => [v, v === '' ? 'All perfumes' : l]).concat([['pick', 'Choose perfumes…']]);
  const q = normalizeSearch(F.pickSearch);
  const matches = F.scope === 'pick' && q ? Object.values(PRODUCTS).filter(p => productMatchesQuery(p, q)).slice(0, 25) : [];
  const list = F.list;
  return `
    <div class="sl-head">
      <div>
        <h3>Flash sales</h3>
        <div class="sl-sub">A discount that <strong>starts and ends by itself</strong>. While it runs, customers see a countdown on the perfumes and on the home page.
          When it ends, each perfume goes back to its usual price (or the sale it had before). Sales you set in the table below stay on until you end them.</div>
      </div>
    </div>
    <div class="sl-form" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">
      <div><label for="slfName">Name customers see</label><input class="sl-search" style="max-width:none;width:100%" id="slfName" maxlength="80" placeholder="Weekend Flash Sale" value="${esc(F.name)}" oninput="SL.flash.name=this.value"/></div>
      <div><label for="slfPct">% off</label><input class="sl-price" style="width:100%" id="slfPct" type="number" min="1" max="90" step="1" placeholder="20" value="${esc(F.percent)}" oninput="SL.flash.percent=this.value;slFlashDirty()"/></div>
      <div><label for="slfStart">Starts (empty = now)</label><input class="sl-search" style="max-width:none;width:100%" id="slfStart" type="datetime-local" value="${esc(F.start)}" onchange="SL.flash.start=this.value;slFlashDirty()"/></div>
      <div><label for="slfEnd">Ends</label><input class="sl-search" style="max-width:none;width:100%" id="slfEnd" type="datetime-local" value="${esc(F.end)}" onchange="SL.flash.end=this.value;slFlashDirty()"/>
        <div style="display:flex;gap:.35rem;margin-top:.4rem;flex-wrap:wrap">
          ${[[24, '24 hours'], [48, '2 days'], [72, '3 days'], [168, '1 week']].map(([h, l]) => `<button type="button" class="sl-chip" style="padding:.3rem .55rem" onclick="slFlashLength(${h})">${l}</button>`).join('')}
        </div></div>
      <div><label for="slfScope">Perfumes</label><select class="sl-search" style="max-width:none;width:100%" id="slfScope" onchange="SL.flash.scope=this.value;slFlashDirty(true)">
        ${scopes.map(([v, l]) => `<option value="${esc(v)}" ${F.scope === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      <div><label for="slfRound">Prices</label><select class="sl-search" style="max-width:none;width:100%" id="slfRound" onchange="SL.flash.round=this.value;slFlashDirty()">
        ${[['cent', 'Exact (to the cent)'], ['half', 'Round to $0.50'], ['dollar', 'Round to $1']].map(([v, l]) => `<option value="${v}" ${F.round === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${F.scope === 'pick' ? `
      <div class="full">
        <label for="slfPick">Add perfumes (${F.picked.length} chosen)</label>
        <input class="sl-search" style="max-width:none;width:100%" id="slfPick" placeholder="Type a perfume or brand name…" value="${esc(F.pickSearch)}" oninput="SL.flash.pickSearch=this.value;slFlashRefresh('slfPick')"/>
        ${matches.length ? `<div class="sl-items" style="max-height:220px;overflow:auto">${matches.map(p => `
          <label class="sl-item" style="cursor:pointer"><span>${esc(p.name)} <span style="color:var(--muted)">· ${esc(getBrandName(p.brand))} · ${p.regularPrice}</span></span>
            <input type="checkbox" ${F.picked.includes(p.id) ? 'checked' : ''} onchange="slFlashPick('${p.id}',this.checked)"/></label>`).join('')}</div>` : ''}
        ${F.picked.length ? `<div style="display:flex;gap:.35rem;flex-wrap:wrap;margin-top:.6rem">${F.picked.map(id => PRODUCTS[id] ? `<button type="button" class="sl-chip active" title="Remove" onclick="slFlashPick('${id}',false)">${esc(PRODUCTS[id].name)} ✕</button>` : '').join('')}</div>` : ''}
      </div>` : ''}
      <div class="full" style="display:flex;gap:.6rem;flex-wrap:wrap">
        <button class="btn btn-outline btn-sm" onclick="slFlashSubmit(true)" ${F.busy ? 'disabled' : ''}>Preview</button>
        <button class="btn btn-gold btn-sm" onclick="slFlashSubmit(false)" ${F.busy ? 'disabled' : ''}>Schedule flash sale</button>
      </div>
      ${pv ? `<div class="full">
        <div class="sl-sub" style="color:var(--navy);margin-bottom:.5rem"><strong>${pv.count}</strong> of ${pv.matched} perfume${pv.matched === 1 ? '' : 's'} would get ${Number(F.percent)}% off at today's prices.
          ${pv.skipped.cheaper ? `${pv.skipped.cheaper} already cost less on their own sale and keep it.` : ''}
          ${pv.skipped.other_flash ? `${pv.skipped.other_flash} are in another running flash sale.` : ''}</div>
        ${pv.sample.length ? `<table class="data-table"><thead><tr><th>Perfume</th><th>Usual price</th><th>Flash price</th></tr></thead><tbody>
          ${pv.sample.map(x => `<tr><td>${esc(x.name)}</td><td>${money(x.price_cents)}</td><td><strong>${money(x.sale_price_cents)}</strong></td></tr>`).join('')}
          ${pv.count > pv.sample.length ? `<tr><td colspan="3" class="sl-sub">…and ${pv.count - pv.sample.length} more</td></tr>` : ''}</tbody></table>` : ''}
      </div>` : ''}
    </div>
    ${!list ? '<div class="sl-bar sl-sub">Loading flash sales…</div>' : !list.length ? '<div class="sl-bar sl-sub">No flash sales yet.</div>' : `
    <div class="sl-scroll" style="max-height:320px">
      <table class="data-table"><thead><tr><th>Name</th><th>Discount</th><th>Runs</th><th>Perfumes</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(f => {
        const [label, style] = SL_FLASH_STATUS[f.status] || [f.status, ''];
        const clock = f.status === 'live' ? `<div class="sl-sub" data-ends="${esc(f.ends_at)}" data-prefix="ends in ">ends in ${timeLeftText(f.ends_at)}</div>`
          : f.status === 'scheduled' ? `<div class="sl-sub" data-ends="${esc(f.starts_at)}" data-prefix="starts in ">starts in ${timeLeftText(f.starts_at)}</div>` : '';
        const action = f.status === 'live' ? `<button class="btn btn-outline btn-sm" onclick="slFlashEnd(${f.id},'end')">End now</button>`
          : f.status === 'scheduled' ? `<button class="btn btn-outline btn-sm" onclick="slFlashEnd(${f.id},'cancel')">Cancel</button>`
            : `<button class="btn btn-outline btn-sm" onclick="slFlashRemove(${f.id})">Remove</button>`;
        return `<tr>
          <td style="color:var(--navy)">${esc(f.name)}</td><td>${Number(f.percent)}%</td>
          <td style="font-size:.78rem">${slWhen(f.starts_at)} →<br>${slWhen(f.ends_at)}</td>
          <td>${f.status === 'scheduled' ? '—' : f.perfumes}</td>
          <td><span class="sl-tag off" style="${style}">${label}</span>${clock}</td>
          <td>${action}</td></tr>`;
      }).join('')}</tbody></table>
    </div>`}`;
}
function slFlashRefresh(focusId) {
  const box = document.getElementById('slFlash');
  if (!box) return;
  const pos = focusId && document.getElementById(focusId) ? document.getElementById(focusId).selectionStart : null;
  box.innerHTML = slFlashHTML();
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch { /* not a text box */ } }
  }
}
// A changed choice hides an old preview (redraw only when needed, so typing isn't lost).
function slFlashDirty(redraw) {
  if (SL.flash.preview || redraw) { SL.flash.preview = null; slFlashRefresh(); }
}
function slFlashLength(hours) {
  const F = SL.flash;
  const start = F.start ? new Date(F.start) : new Date();
  F.end = slLocalInput(new Date(start.getTime() + hours * 3600 * 1000));
  F.preview = null;
  slFlashRefresh();
}
function slFlashPick(id, on) {
  const F = SL.flash;
  F.picked = on ? [...new Set([...F.picked, id])] : F.picked.filter(x => x !== id);
  F.preview = null;
  slFlashRefresh(on || F.pickSearch ? 'slfPick' : null);
}
function slFlashBody(dryRun) {
  const F = SL.flash;
  const body = { name: F.name.trim(), percent: Number(F.percent), round: F.round, dry_run: dryRun,
    starts_at: F.start ? new Date(F.start).toISOString() : null, ends_at: F.end ? new Date(F.end).toISOString() : null };
  if (F.scope.startsWith('g:')) body.gender = F.scope.slice(2);
  if (F.scope.startsWith('b:')) body.brand_id = F.scope.slice(2);
  if (F.scope === 'pick') body.product_ids = F.picked;
  return body;
}
async function slFlashSubmit(dryRun) {
  const F = SL.flash;
  const body = slFlashBody(dryRun);
  if (!body.name) return showToast('Give the flash sale a name.', 'error');
  if (!(body.percent >= 1 && body.percent <= 90)) return showToast('Enter a discount between 1% and 90%.', 'error');
  if (!body.ends_at) return showToast('Choose when the flash sale ends.', 'error');
  if (F.scope === 'pick' && !F.picked.length) return showToast('Choose at least one perfume.', 'error');
  if (!dryRun) {
    const startsNow = !F.start || new Date(F.start) <= new Date();
    const what = F.scope === 'pick' ? `${F.picked.length} perfume${F.picked.length === 1 ? '' : 's'}` : (slBulkScopes().find(([v]) => v === F.scope) || ['', 'all perfumes'])[1].toLowerCase();
    if (!confirm(`${startsNow ? 'Start' : 'Schedule'} "${body.name}": ${body.percent}% off ${what}${startsNow ? ' now' : ' from ' + slWhen(body.starts_at)} until ${slWhen(body.ends_at)}?`)) return;
  }
  F.busy = true; slFlashRefresh();
  try {
    const r = await fetch(`${API_BASE}/sales/flash`, { method: 'POST', headers: slToken(), body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not save the flash sale');
    if (dryRun) { F.preview = d; }
    else {
      const fs = d.flash_sale;
      showToast(fs.status === 'live' ? `Flash sale is running on ${fs.perfumes} perfume${fs.perfumes === 1 ? '' : 's'} ✓` : `Flash sale scheduled for ${slWhen(fs.starts_at)} ✓`, 'success');
      SL.flash = { ...SL.flash, name: '', percent: '', start: '', end: '', picked: [], pickSearch: '', preview: null, busy: false };
      await loadProductsData();
      await renderSalesView();
      return;
    }
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
  F.busy = false; slFlashRefresh();
}
async function slLoadFlashSales() {
  try {
    const r = await fetch(`${API_BASE}/sales/flash/all`, { headers: slToken(), cache: 'no-store' });
    const d = await r.json();
    SL.flash.list = r.ok ? d.flash_sales : [];
  } catch { SL.flash.list = []; }
  slFlashRefresh();
}
async function slFlashEnd(id, kind) {
  const f = (SL.flash.list || []).find(x => x.id === id);
  if (!f || !confirm(kind === 'end' ? `End "${f.name}" now? Its perfumes go back to their usual prices.` : `Cancel "${f.name}"? It won't start.`)) return;
  try {
    const r = await fetch(`${API_BASE}/sales/flash/${id}/end`, { method: 'POST', headers: slToken() });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not end it');
    showToast(d.status === 'cancelled' ? 'Flash sale cancelled ✓' : `Flash sale ended — ${d.restored} price${d.restored === 1 ? '' : 's'} back to normal ✓`, 'success');
    await loadProductsData();
    await renderSalesView();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}
async function slFlashRemove(id) {
  try {
    const r = await fetch(`${API_BASE}/sales/flash/${id}`, { method: 'DELETE', headers: slToken() });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not remove it');
    SL.flash.list = SL.flash.list.filter(x => x.id !== id);
    slFlashRefresh();
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
}
