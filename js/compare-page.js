/**
 * ABS FRAGRANCES — compare-page.js (compare.html)
 * Up to 3 perfumes side by side. Perfumes come from ?ids=a,b,c (shareable) or the
 * visitor's compare picks. Only facts we hold are shown: price, notes, strength as
 * listed, and the scent character worked out from the notes (labelled as such) —
 * no longevity/projection claims.
 */
(function () {
  const $ = id => document.getElementById(id);

  function ids() {
    const fromUrl = (new URLSearchParams(location.search).get('ids') || '').split(',').map(s => s.trim()).filter(Boolean);
    return (fromUrl.length ? fromUrl : getCompare()).slice(0, COMPARE_MAX);
  }

  function render() {
    const box = $('compareApp');
    if (!Object.keys(PRODUCTS).length) { box.innerHTML = '<div class="account-loading">Loading perfumes…</div>'; return; }
    const list = ids().map(id => PRODUCTS[id]).filter(Boolean);
    // Keep the picks and the URL in step, so a shared link becomes this visitor's picks.
    if (list.length && list.map(p => p.id).join() !== getCompare().join()) setCompare(list.map(p => p.id));
    if (list.length < 2) {
      box.innerHTML = `<div class="account-empty">
        <p>${list.length ? `Add one or two more perfumes to compare with <strong>${escapeHtml(list[0].name)}</strong>.` : 'Pick two or three perfumes to see them side by side.'}</p>
        <p class="account-muted">Tap <strong>Compare</strong> on any perfume — in the catalog, a perfume's page, or your quiz results.</p>
        <div style="display:flex;gap:.8rem;flex-wrap:wrap"><a class="btn btn-gold" href="all-perfumes.html">Browse perfumes</a>
        <a class="btn btn-outline" href="discover.html#quiz">Take the scent quiz</a></div></div>`;
      return;
    }

    const profiles = list.map(p => ScentProfile.profile(p));
    // Notes every compared perfume has → highlighted.
    const shared = profiles[0].terms.filter(t => profiles.every(pr => pr.terms.includes(t)));
    const cell = fn => list.map((p, i) => `<td>${fn(p, profiles[i])}</td>`).join('');
    const dash = '<span class="cmp-none">—</span>';
    const tags = (arr, tagged) => arr.length ? arr.map(x => `<span class="cmp-tag">${escapeHtml(x)}</span>`).join('') + (tagged ? '' : '<div class="cmp-hint">suggested from its notes</div>') : dash;

    const rows = [
      ['Price', p => `<span class="cmp-price">${priceHTML(p)}</span>`],
      ['For', p => escapeHtml(p.gender)],
      ['Brand', p => escapeHtml(getBrandName(p.brand))],
      ['Scent character', (p, pr) => pr.known
        ? `${pr.top.slice(0, 3).map(f => `<span class="cmp-tag">${escapeHtml(ScentProfile.label(f))}</span>`).join('')}${pr.explicitFamily ? '' : '<div class="cmp-hint">worked out from its notes</div>'}`
        : dash],
      ['Sweet ↔ fresh', (p, pr) => pr.known ? `<div class="cmp-axis" title="Sweet ${Math.round(pr.sweet * 100)}%, fresh ${Math.round(pr.fresh * 100)}%">
          <span>Sweet</span><div class="cmp-axis-bar"><i style="left:${Math.round(50 + (pr.fresh - pr.sweet) * 50)}%"></i></div><span>Fresh</span></div>` : dash],
      ['Notes', (p, pr) => pr.terms.length
        ? pr.terms.slice(0, 12).map(t => `<span class="cmp-note${shared.includes(t) ? ' shared' : ''}">${escapeHtml(ScentProfile.pretty(t))}</span>`).join('')
        : ((p.notes || []).length ? (p.notes || []).slice(0, 6).map(n => `<span class="cmp-note">${escapeHtml(n)}</span>`).join('') : dash)],
      ['Strength (as listed)', p => p.intensity ? escapeHtml(p.intensity) : dash],
      ['Suits', (p, pr) => tags(pr.occasions, pr.occasionsTagged)],
      ['Seasons', (p, pr) => tags(pr.seasons, pr.seasonsTagged)],
      ['Inspired by', p => p.inspiredBy ? `${escapeHtml(p.inspiredBy)}<div class="cmp-hint">not the original</div>` : dash],
      ['Availability', p => p.stock === false ? '<span class="cmp-out">Out of stock</span>' : '<span class="cmp-in">In stock</span>'],
    ];

    box.innerHTML = `
      ${shared.length ? `<p class="account-muted cmp-shared">All ${list.length} share: <strong>${shared.map(ScentProfile.pretty).map(escapeHtml).join(', ')}</strong> (highlighted below).</p>` : ''}
      <div class="cmp-wrap" role="region" aria-label="Perfume comparison" tabindex="0">
        <table class="cmp-table">
          <thead><tr><th scope="col"><span class="sr-only">Detail</span></th>${list.map(p => `
            <th scope="col">
              <a class="cmp-img ${genderBgClass(p.gender)}" href="${productUrl(p.id)}">${productVisualHTML(p, 'font-size:2.4rem', 'width:100%;height:100%;object-fit:contain')}</a>
              <a class="cmp-name" href="${productUrl(p.id)}">${escapeHtml(p.name)}</a>
              <button type="button" class="account-link cmp-remove" data-remove="${escapeAttr(p.id)}">Remove</button>
            </th>`).join('')}</tr></thead>
          <tbody>
            ${rows.map(([label, fn]) => `<tr><th scope="row">${label}</th>${cell(fn)}</tr>`).join('')}
            <tr><th scope="row"><span class="sr-only">Actions</span></th>${cell(p => p.stock === false
              ? `<a class="btn btn-outline btn-sm" href="${productUrl(p.id)}">Get notified</a>`
              : `<button type="button" class="btn btn-navy btn-sm" onclick="addToCart('${escapeAttr(p.id)}')">Add to cart</button>`)}</tr>
          </tbody>
        </table>
      </div>
      ${list.length < COMPARE_MAX ? '<p class="account-muted" style="margin-top:1rem">You can add one more perfume — tap <strong>Compare</strong> on it.</p>' : ''}
      <p class="account-muted match-note">We only show details we hold for each perfume. Scent character and suggested seasons are worked out from the listed notes; how long a perfume lasts depends on skin and weather, so we don't rate it here.</p>`;

    box.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => {
      const next = list.map(p => p.id).filter(id => id !== b.dataset.remove);
      history.replaceState(null, '', location.pathname + (next.length ? '?ids=' + next.join(',') : ''));
      setCompare(next);
      render();
    });
  }

  document.addEventListener('DOMContentLoaded', render);
  document.addEventListener('catalog:updated', render);
  document.addEventListener('compare:updated', () => {
    // Picks changed elsewhere (e.g. another tab) → follow them.
    const cur = (new URLSearchParams(location.search).get('ids') || '');
    if (cur !== getCompare().join(',')) { history.replaceState(null, '', location.pathname + (getCompare().length ? '?ids=' + getCompare().join(',') : '')); render(); }
  });
})();
