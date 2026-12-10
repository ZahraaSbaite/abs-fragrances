/**
 * ABS FRAGRANCES — marketing-admin.js
 * Admin "Email Campaigns" page: write an offers / new-arrivals email, pick up to 8 perfumes,
 * send a test to yourself, then send it to customers who agreed to receive offers.
 * Relies on dashboard.js (esc, showToast, getBrandName) and products.js (PRODUCTS, formatPrice).
 */
const MK = { subject: '', heading: '', message: '', picked: [], search: '', audience: 'all',
  info: null, campaigns: null, busy: false, poll: null };

function mkHeaders() { return { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` }; }

async function renderMarketingView() {
  MK.info = null; MK.campaigns = null;
  mkRender();
  await Promise.all([mkLoadInfo(), mkLoadCampaigns()]);
  mkRender();
}

async function mkLoadInfo() {
  try {
    const r = await fetch(`${API_BASE}/marketing/audience`, { headers: mkHeaders(), cache: 'no-store' });
    MK.info = r.ok ? await r.json() : { counts: {}, labels: {}, email_ready: false, error: true };
  } catch { MK.info = { counts: {}, labels: {}, email_ready: false, error: true }; }
}
async function mkLoadCampaigns() {
  try {
    const r = await fetch(`${API_BASE}/marketing/campaigns`, { headers: mkHeaders(), cache: 'no-store' });
    MK.campaigns = r.ok ? (await r.json()).campaigns : [];
  } catch { MK.campaigns = []; }
  // While one is being sent, refresh its counts every few seconds.
  clearTimeout(MK.poll);
  if (MK.campaigns.some(c => c.status === 'sending' && !c.interrupted)) {
    MK.poll = setTimeout(async () => { if (currentView !== 'marketing') return; await mkLoadCampaigns(); mkRenderHistory(); }, 4000);
  }
}

// Quick picks for the email.
function mkQuick(kind) {
  const all = Object.values(PRODUCTS).filter(p => p.stock !== false);
  let list = [];
  if (kind === 'sale') list = all.filter(p => p.onSale).sort((a, b) => (a.finalCents / a.priceCents) - (b.finalCents / b.priceCents));
  if (kind === 'new') list = all.filter(p => p.badge === 'New Arrival').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (kind === 'best') list = all.filter(p => p.badge === 'Bestseller').sort((a, b) => (a.bestRank || 99) - (b.bestRank || 99));
  if (!list.length) return showToast({ sale: 'No perfumes are on sale right now.', new: 'No new arrivals right now.', best: 'No best sellers yet.' }[kind], 'error');
  MK.picked = list.slice(0, 8).map(p => p.id);
  mkRender();
}
function mkPick(id, on) {
  if (on && MK.picked.length >= 8 && !MK.picked.includes(id)) return showToast('Up to 8 perfumes per email.', 'error');
  MK.picked = on ? [...new Set([...MK.picked, id])] : MK.picked.filter(x => x !== id);
  mkRender('mkSearch');
}

function mkRender(focusId) {
  const box = document.getElementById('dashContent');
  if (!box || currentView !== 'marketing') return;
  const pos = focusId && document.getElementById(focusId) ? document.getElementById(focusId).selectionStart : null;
  const I = MK.info;
  const counts = (I && I.counts) || {};
  const labels = (I && I.labels) || { all: 'All subscribers', buyers: 'Subscribers who have ordered', new: 'Subscribers who have not ordered yet' };
  const q = normalizeSearch(MK.search);
  const matches = q ? Object.values(PRODUCTS).filter(p => productMatchesQuery(p, q)).slice(0, 20) : [];
  const n = counts[MK.audience];
  box.innerHTML = `
    ${I && !I.email_ready ? `<div class="sl-card" style="padding:1rem 1.3rem;border-left:3px solid var(--danger)">
      <strong style="color:var(--danger);font-family:var(--sans);font-size:.85rem">Email isn't set up on the server yet.</strong>
      <div class="sl-sub">Add EMAIL_PROVIDER, EMAIL_FROM and the provider key (e.g. BREVO_API_KEY) in Render → Environment. Until then nothing can be sent.</div></div>` : ''}
    <div class="sl-card">
      <div class="sl-head"><div>
        <h3>Email campaigns</h3>
        <div class="sl-sub">Only customers who ticked “Email me about new arrivals and offers” receive these, and every email has an unsubscribe link.
          ${I ? `Subscribers now: <strong>${counts.all || 0}</strong> (${counts.buyers || 0} have ordered).` : 'Counting subscribers…'}</div>
      </div></div>
      <div class="sl-form" style="grid-template-columns:1fr 1fr">
        <div class="full"><label for="mkSubject">Subject</label><input class="sl-search" style="max-width:none;width:100%" id="mkSubject" maxlength="150" placeholder="⚡ 20% off this weekend only" value="${esc(MK.subject)}" oninput="MK.subject=this.value"/></div>
        <div class="full"><label for="mkHeading">Heading in the email (optional)</label><input class="sl-search" style="max-width:none;width:100%" id="mkHeading" maxlength="150" placeholder="Our Weekend Flash Sale is on" value="${esc(MK.heading)}" oninput="MK.heading=this.value"/></div>
        <div class="full"><label for="mkMessage">Message</label><textarea class="sl-search" style="max-width:none;width:100%;min-height:130px;font-family:var(--sans)" id="mkMessage" maxlength="5000" placeholder="Each customer is greeted by first name automatically. Leave an empty line between paragraphs." oninput="MK.message=this.value">${esc(MK.message)}</textarea></div>
        <div class="full">
          <label>Perfumes in the email (${MK.picked.length}/8)</label>
          <div style="display:flex;gap:.4rem;flex-wrap:wrap;margin-bottom:.5rem">
            <button type="button" class="sl-chip" onclick="mkQuick('sale')">Current sales</button>
            <button type="button" class="sl-chip" onclick="mkQuick('new')">New arrivals</button>
            <button type="button" class="sl-chip" onclick="mkQuick('best')">Best sellers</button>
            ${MK.picked.length ? `<button type="button" class="sl-chip" onclick="MK.picked=[];mkRender()">Clear</button>` : ''}
          </div>
          <input class="sl-search" style="max-width:none;width:100%" id="mkSearch" placeholder="…or search a perfume to add" value="${esc(MK.search)}" oninput="MK.search=this.value;mkRender('mkSearch')"/>
          ${matches.length ? `<div class="sl-items" style="max-height:200px;overflow:auto">${matches.map(p => `
            <label class="sl-item" style="cursor:pointer"><span>${esc(p.name)} <span style="color:var(--muted)">· ${esc(getBrandName(p.brand))} · ${p.price}</span></span>
              <input type="checkbox" ${MK.picked.includes(p.id) ? 'checked' : ''} onchange="mkPick('${p.id}',this.checked)"/></label>`).join('')}</div>` : ''}
          ${MK.picked.length ? `<div style="display:flex;gap:.35rem;flex-wrap:wrap;margin-top:.6rem">${MK.picked.map(id => PRODUCTS[id] ? `<button type="button" class="sl-chip active" title="Remove" onclick="mkPick('${id}',false)">${esc(PRODUCTS[id].name)} ✕</button>` : '').join('')}</div>` : ''}
        </div>
        <div><label for="mkAudience">Send to</label><select class="sl-search" style="max-width:none;width:100%" id="mkAudience" onchange="MK.audience=this.value;mkRender()">
          ${Object.keys(labels).map(k => `<option value="${k}" ${MK.audience === k ? 'selected' : ''}>${esc(labels[k])}${counts[k] != null ? ` (${counts[k]})` : ''}</option>`).join('')}</select></div>
        <div style="display:flex;gap:.6rem;align-items:flex-end;flex-wrap:wrap">
          <button class="btn btn-outline btn-sm" onclick="mkSend(true)" ${MK.busy ? 'disabled' : ''}>Send me a test</button>
          <button class="btn btn-gold btn-sm" onclick="mkSend(false)" ${MK.busy || !n ? 'disabled' : ''}>Send to ${n || 0} subscriber${n === 1 ? '' : 's'}</button>
        </div>
      </div>
    </div>
    <div class="sl-card" id="mkHistory">${mkHistoryHTML()}</div>`;
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) { el.focus(); try { if (pos != null) el.setSelectionRange(pos, pos); } catch { /* ignore */ } }
  }
}

function mkHistoryHTML() {
  const list = MK.campaigns;
  const labels = (MK.info && MK.info.labels) || {};
  return `<div class="sl-head"><div><h3>Sent campaigns</h3></div></div>
    ${!list ? '<div class="sl-bar sl-sub">Loading…</div>' : !list.length ? '<div class="sl-bar sl-sub">Nothing sent yet.</div>' : `
    <table class="data-table"><thead><tr><th>Date</th><th>Subject</th><th>Audience</th><th>Delivered</th><th>Status</th></tr></thead>
    <tbody>${list.map(c => `<tr>
      <td style="font-size:.78rem">${new Date(c.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
      <td style="color:var(--navy)">${esc(c.subject)}</td>
      <td style="font-size:.78rem">${esc(labels[c.audience] || c.audience)}</td>
      <td>${c.sent_count} / ${c.recipients}${c.failed_count ? ` <span style="color:var(--danger)">(${c.failed_count} failed)</span>` : ''}</td>
      <td><span class="sl-tag off">${c.interrupted ? 'Interrupted' : c.status === 'sending' ? 'Sending…' : c.status === 'failed' ? 'Failed' : 'Sent'}</span></td></tr>`).join('')}</tbody></table>`}`;
}
function mkRenderHistory() { const b = document.getElementById('mkHistory'); if (b) b.innerHTML = mkHistoryHTML(); }

async function mkSend(test) {
  const body = { subject: MK.subject.trim(), heading: MK.heading.trim(), message: MK.message.trim(), product_ids: MK.picked, audience: MK.audience };
  if (!body.subject) return showToast('Write a subject line.', 'error');
  if (!body.message && !body.product_ids.length) return showToast('Write a message or pick some perfumes.', 'error');
  const n = MK.info && MK.info.counts[MK.audience];
  if (!test && !confirm(`Send "${body.subject}" to ${n} subscriber${n === 1 ? '' : 's'} now? This can't be undone.`)) return;
  MK.busy = true; mkRender();
  try {
    const r = await fetch(`${API_BASE}/marketing/campaigns${test ? '/test' : ''}`, { method: 'POST', headers: mkHeaders(), body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not send');
    if (test) showToast(`Test sent to ${d.sent_to} ✓`, 'success');
    else {
      showToast(`Sending to ${d.campaign.recipients} subscriber${d.campaign.recipients === 1 ? '' : 's'}… ✓`, 'success');
      Object.assign(MK, { subject: '', heading: '', message: '', picked: [], search: '' });
      await mkLoadCampaigns();
    }
  } catch (err) { showToast(err.message || 'Could not reach the server.', 'error'); }
  MK.busy = false; mkRender();
}
