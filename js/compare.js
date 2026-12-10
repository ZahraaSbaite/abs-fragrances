/**
 * ABS FRAGRANCES — compare.js
 * "Compare" picks (up to 3 perfumes), kept in this browser. A small tray at the
 * bottom of the page links to compare.html once something is picked.
 * Load after products.js and main.js.
 */
const COMPARE_KEY = 'abs_compare';
const COMPARE_MAX = 3;

function getCompare() {
  try {
    const v = JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, COMPARE_MAX) : [];
  } catch { return []; }
}
function setCompare(list) {
  try { localStorage.setItem(COMPARE_KEY, JSON.stringify(list.slice(0, COMPARE_MAX))); } catch { /* storage blocked */ }
  syncCompareUI();
  document.dispatchEvent(new CustomEvent('compare:updated'));
}
function isComparing(id) { return getCompare().includes(id); }

function toggleCompare(id) {
  const list = getCompare();
  const i = list.indexOf(id);
  if (i !== -1) { list.splice(i, 1); setCompare(list); return; }
  if (list.length >= COMPARE_MAX) {
    if (typeof showToast === 'function') showToast(`You can compare up to ${COMPARE_MAX} perfumes — remove one first.`, 'error');
    return;
  }
  list.push(id);
  setCompare(list);
}
function compareUrl(ids) {
  return 'compare.html' + (ids && ids.length ? '?ids=' + ids.map(encodeURIComponent).join(',') : '');
}

const COMPARE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M16 3h5v5"/><path d="M21 3l-7 7"/><path d="M8 21H3v-5"/><path d="M3 21l7-7"/></svg>';

// `variant`: 'icon' (small square on cards) or 'text' (button with a label).
function compareBtnHTML(id, variant = 'text') {
  const on = isComparing(id);
  const label = on ? 'Comparing' : 'Compare';
  return `<button type="button" class="compare-btn compare-btn-${variant}${on ? ' on' : ''}" data-compare="${escapeAttr(id)}"
    aria-pressed="${on}" title="${on ? 'Remove from comparison' : 'Add to comparison'}"
    onclick="event.stopPropagation();toggleCompare(this.dataset.compare)">${COMPARE_SVG}${variant === 'text' ? `<span>${label}</span>` : `<span class="sr-only">${label}</span>`}</button>`;
}

function syncCompareUI() {
  const list = getCompare();
  const set = new Set(list);
  document.querySelectorAll('[data-compare]').forEach(b => {
    const on = set.has(b.dataset.compare);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    b.title = on ? 'Remove from comparison' : 'Add to comparison';
    const span = b.querySelector('span');
    if (span) span.textContent = on ? 'Comparing' : 'Compare';
  });
  renderCompareTray(list);
}

function renderCompareTray(list) {
  if (document.body.dataset.page === 'compare') return; // the compare page is the destination
  let tray = document.getElementById('compareTray');
  if (!list.length) { if (tray) tray.hidden = true; return; }
  if (!tray) {
    tray = document.createElement('div');
    tray.id = 'compareTray';
    tray.className = 'compare-tray';
    tray.setAttribute('role', 'region');
    tray.setAttribute('aria-label', 'Perfumes to compare');
    document.body.appendChild(tray);
  }
  const known = typeof PRODUCTS !== 'undefined' ? PRODUCTS : {};
  tray.hidden = false;
  tray.innerHTML = `
    <div class="compare-tray-items">
      ${list.map(id => {
        const p = known[id];
        return `<span class="compare-tray-item"><span class="compare-tray-name">${p ? escapeHtml(p.name) : 'Perfume'}</span>
          <button type="button" aria-label="Remove ${p ? escapeAttr(p.name) : ''}" onclick="toggleCompare('${escapeAttr(id)}')">✕</button></span>`;
      }).join('')}
      ${list.length < COMPARE_MAX ? `<span class="compare-tray-hint">Add ${list.length === 1 ? 'one or two more' : 'one more'} to compare</span>` : ''}
    </div>
    <div class="compare-tray-actions">
      <a class="btn btn-gold btn-sm" href="${compareUrl(list)}"${list.length < 2 ? ' aria-disabled="true" tabindex="-1"' : ''}>Compare (${list.length})</a>
      <button type="button" class="compare-tray-clear" onclick="setCompare([])">Clear</button>
    </div>`;
}

document.addEventListener('DOMContentLoaded', syncCompareUI);
document.addEventListener('catalog:updated', syncCompareUI);
window.addEventListener('storage', e => { if (e.key === COMPARE_KEY) syncCompareUI(); });
