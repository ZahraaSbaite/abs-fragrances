/**
 * ABS FRAGRANCES — product-page.js
 * The perfume detail page: /perfume/<id> on the live site (rewritten to product.html by
 * vercel.json) or product.html?id=<id>. Shows the saved catalog instantly, then live data.
 * Fills in the page title, description, canonical link and Product structured data, so
 * every perfume can be found on Google and shared as its own link.
 * Load after products.js, cart.js, main.js and engagement.js.
 */
(function () {
  const SITE = 'https://www.abs-fragrances.com';
  const id = new URLSearchParams(location.search).get('id')
    || decodeURIComponent((location.pathname.match(/\/perfume\/([^/?#]+)/) || [])[1] || '');
  const $ = s => document.getElementById(s);
  let reviews = null;   // this perfume's reviews, once loaded
  let rendered = '';    // last rendered state, to skip identical re-renders

  function setMeta(selector, attr, value) {
    let el = document.head.querySelector(selector);
    if (!el) {
      el = document.createElement(selector.startsWith('link') ? 'link' : 'meta');
      const m = selector.match(/\[(\w+)="([^"]+)"\]/);
      if (m) el.setAttribute(m[1], m[2]);
      document.head.appendChild(el);
    }
    el.setAttribute(attr, value);
  }

  function absoluteImage(p) {
    if (!p.image) return `${SITE}/images/logo.png`;
    try { return new URL(p.image, SITE + '/').href; } catch { return `${SITE}/images/logo.png`; }
  }

  // A perfume listed twice (same name and brand) points at its oldest listing, the same
  // rule api/perfume.js uses, so Google treats the two pages as one.
  function canonicalId(p) {
    const key = x => `${String(x.name || '').trim().toLowerCase()}|${String(x.brand || '').toLowerCase()}`;
    const twins = Object.values(PRODUCTS).filter(x => key(x) === key(p));
    twins.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
      || String(a.id).localeCompare(String(b.id)));
    return twins.length ? twins[0].id : p.id;
  }

  function updateHead(p, brandName) {
    const url = `${SITE}/perfume/${encodeURIComponent(canonicalId(p))}`;
    const title = `${p.name}${brandName ? ' by ' + brandName : ''} — Abs Fragrances`;
    const desc = (p.shortDesc || p.fullDesc || `${p.name} — ${p.gender} fragrance`).slice(0, 155)
      + (p.notes && p.notes.length ? ` Notes: ${p.notes.slice(0, 4).join(', ')}.` : '');
    document.title = title;
    setMeta('meta[name="description"]', 'content', desc);
    setMeta('link[rel="canonical"]', 'href', url);
    setMeta('meta[property="og:type"]', 'content', 'product');
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', desc);
    setMeta('meta[property="og:url"]', 'content', url);
    setMeta('meta[property="og:image"]', 'content', absoluteImage(p));
    setMeta('meta[name="twitter:title"]', 'content', title);
    setMeta('meta[name="twitter:description"]', 'content', desc);
    setMeta('meta[name="twitter:image"]', 'content', absoluteImage(p));

    // Structured data: price/availability for Google Shopping-style results + breadcrumbs.
    const product = {
      '@context': 'https://schema.org', '@type': 'Product',
      name: p.name, sku: p.id, image: absoluteImage(p),
      description: p.fullDesc || p.shortDesc || undefined,
      brand: brandName ? { '@type': 'Brand', name: brandName } : undefined,
      category: `${p.gender} fragrance`,
    };
    if (p.finalCents != null) {
      product.offers = {
        '@type': 'Offer', url, priceCurrency: 'USD', price: (p.finalCents / 100).toFixed(2),
        availability: p.stock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition',
        seller: { '@type': 'Organization', name: 'Abs Fragrances' },
      };
    }
    if (reviews && reviews.length) {
      product.aggregateRating = {
        '@type': 'AggregateRating', reviewCount: reviews.length,
        ratingValue: (reviews.reduce((s, r) => s + r.stars, 0) / reviews.length).toFixed(1),
      };
    }
    const crumbs = {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
        { '@type': 'ListItem', position: 2, name: 'All Perfumes', item: SITE + '/all-perfumes.html' },
        { '@type': 'ListItem', position: 3, name: p.name, item: url },
      ],
    };
    document.getElementById('pdpJsonLdStatic')?.remove(); // server-filled copy from api/perfume.js
    let ld = $('pdpJsonLd');
    if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.id = 'pdpJsonLd'; document.head.appendChild(ld); }
    ld.textContent = JSON.stringify([product, crumbs]);
  }

  // Store information from Admin → Social & Contact. Blank fields are simply not shown;
  // payment falls back to the two methods checkout actually offers.
  function trustHTML() {
    const s = window.SITE_SETTINGS || {};
    const rows = [
      ['🚚', 'Delivery', s.delivery_info],
      ['💳', 'Payment', s.payment_info || 'Cash on delivery or Wish Money.'],
      ['↩︎', 'Returns & exchanges', s.returns_info],
      ['✓', 'Authenticity', s.authenticity_info],
    ].filter(r => r[2]);
    return `<div class="pdp-trust">${rows.map(([icon, label, text]) => `
      <details class="pdp-trust-item">
        <summary><span class="pdp-trust-icon" aria-hidden="true">${icon}</span>${label}</summary>
        <p>${escapeHtml(text)}</p>
      </details>`).join('')}
      <a class="pdp-help" href="${buildWaLink('Hi! I have a question about an order.')}" target="_blank" rel="noopener">Questions? Chat with us on WhatsApp →</a>
    </div>`;
  }

  function factsHTML(p) {
    const rows = [
      ['Scent family', p.family],
      ['Best for', p.occasions.join(', ')],
      ['Seasons', p.seasons.join(', ')],
      ['Strength', p.intensity],
      ['For', p.gender],
    ].filter(r => r[1]);
    return `<dl class="pdp-facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>`;
  }

  function reviewsHTML() {
    if (!reviews || !reviews.length) return '';
    const avg = reviews.reduce((s, r) => s + r.stars, 0) / reviews.length;
    return `
      <section class="pdp-reviews" aria-labelledby="pdpReviewsTitle">
        <h2 class="pdp-section-title" id="pdpReviewsTitle">Customer reviews
          <span class="pdp-rating">${'★'.repeat(Math.round(avg))}${'☆'.repeat(5 - Math.round(avg))} ${avg.toFixed(1)} · ${reviews.length}</span></h2>
        ${reviews.slice(0, 6).map(r => `
          <article class="pdp-review">
            <div class="review-stars" aria-label="${r.stars} out of 5">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</div>
            <p>${escapeHtml(r.review_text)}</p>
            <div class="pdp-review-by">${escapeHtml(r.author_name)}${r.author_location ? ' · ' + escapeHtml(r.author_location) : ''}</div>
          </article>`).join('')}
      </section>`;
  }

  function render() {
    const p = PRODUCTS[id];
    if (!p) return false;
    const brandName = getBrandName(p.brand);
    const key = JSON.stringify([p, reviews && reviews.length, (window.SITE_SETTINGS || {}).delivery_info]);
    if (key === rendered) return true;
    rendered = key;

    updateHead(p, brandName);
    $('crumbName').textContent = p.name;
    const pct = p.onSale ? Math.round((1 - p.saleCents / p.priceCents) * 100) : 0;
    const visual = productVisualHTML(p, 'font-size:6rem', 'width:100%;height:100%;object-fit:contain');
    $('pdpBody').innerHTML = `
      <div class="pdp-grid">
        <div class="pdp-media ${genderBgClass(p.gender)}">
          <button type="button" class="pdp-zoom" ${p.image ? '' : 'disabled'} aria-label="Enlarge photo" onclick="openPdpLightbox()">${visual}</button>
          ${wishHeartHTML(p.id)}
          ${p.onSale ? `<div class="product-badge badge-sale">${p.saleEndsAt ? 'Flash Sale' : 'Sale'} −${pct}%</div>` : (p.badge ? `<div class="product-badge ${p.badgeClass || ''}">${escapeHtml(p.badge)}</div>` : '')}
        </div>
        <div class="pdp-info">
          <div class="pdp-brand">${p.brand ? `<a href="categories.html?gender=${encodeURIComponent(p.gender)}&brand=${encodeURIComponent(p.brand)}">${escapeHtml(brandName)}</a>` : escapeHtml(brandName)}</div>
          <h1 class="pdp-name">${escapeHtml(p.name)}</h1>
          ${p.isInspired ? `<span class="inspired-tag">✦ Inspired By ${p.inspiredBy ? escapeHtml(p.inspiredBy) + ' — not the original' : '— not the original brand-name fragrance'}</span>` : ''}
          <div class="pdp-price">${priceHTML(p)}</div>
          ${p.saleEndsAt ? `<div class="flash-note" data-ends="${p.saleEndsAt}" data-seconds="1" data-prefix="Flash sale ends in ">Flash sale ends in ${timeLeftText(p.saleEndsAt, true)}</div>` : ''}
          <div class="pdp-stock ${p.stock === false ? 'out' : p.lowStock ? 'low' : 'in'}">${p.stock === false ? 'Out of stock' : p.lowStock ? 'Only a few left — order soon' : 'In stock — ready to deliver'}</div>
          ${p.fullDesc || p.shortDesc ? `<p class="pdp-desc">${escapeHtml(p.fullDesc || p.shortDesc)}</p>` : ''}
          ${p.notes && p.notes.length ? `<div class="modal-notes-label">Fragrance notes</div>
            <div class="modal-notes">${p.notes.map(n => `<a class="note-chip" href="all-perfumes.html?note=${encodeURIComponent(n)}">${escapeHtml(n)}</a>`).join('')}</div>` : ''}
          ${factsHTML(p)}
          <div class="modal-actions-row pdp-actions">
            <button class="btn btn-navy" style="flex:1;justify-content:center"${p.stock === false ? ' disabled' : ''} onclick="addToCart('${escapeAttr(p.id)}')">
              ${p.stock === false ? 'Out of Stock' : 'Add to Cart'}
            </button>
            ${wishHeartHTML(p.id, 'wish-btn-modal')}
            <a href="${buildWaLink(`Hi! I'm interested in ${p.name}${brandName ? ' by ' + brandName : ''}. ${SITE}/perfume/${p.id}`)}" target="_blank" rel="noopener" class="btn btn-wa" style="flex:1;justify-content:center">WhatsApp Order</a>
          </div>
          ${p.stock === false ? restockFormHTML(p) : ''}
          <div class="pdp-secondary">
            ${typeof compareBtnHTML === 'function' ? compareBtnHTML(p.id) : ''}
            <button type="button" class="pdp-share" onclick="sharePerfume()">Share this perfume</button>
          </div>
          ${trustHTML()}
        </div>
      </div>
      ${reviewsHTML()}`;

    // "If you like this, you'll love…"
    // Each suggestion says why it was picked (shared notes, same character, similar price).
    const related = typeof ScentProfile !== 'undefined'
      ? ScentProfile.similar(p, { limit: 4 })
      : getRelatedProducts(p.id, 4).map(x => ({ p: x, reasons: [] }));
    $('pdpRelated').hidden = !related.length;
    $('pdpRelatedGrid').innerHTML = related.map(r => productCardHTML(r.p, r.reasons.slice(0, 2).join(' · '))).join('');
    $('pdpRelatedGrid').querySelectorAll('.fade-up').forEach(el => el.classList.add('visible'));
    renderAlsoBought(related.map(r => r.p.id));
    return true;
  }

  // "Customers also bought" — from real orders (the server only sends perfume ids).
  // Asked once per page; skips perfumes already shown under "You'll also love".
  let alsoBought = null;
  let alsoAsked = false;
  function renderAlsoBought(shownIds) {
    if (!alsoAsked) {
      alsoAsked = true;
      fetchJson(`/products/${encodeURIComponent(id)}/also-bought`, { retries: 0 })
        .then(d => { alsoBought = d.product_ids || []; renderAlsoBought(shownIds); })
        .catch(() => { alsoBought = []; });
      return;
    }
    if (!alsoBought) return;
    const list = alsoBought.filter(x => x !== id && !shownIds.includes(x)).map(x => PRODUCTS[x])
      .filter(x => x && x.stock !== false).slice(0, 4);
    $('pdpAlsoBought').hidden = !list.length;
    $('pdpAlsoBoughtGrid').innerHTML = list.map(x => productCardHTML(x, 'Often bought together with this one')).join('');
    $('pdpAlsoBoughtGrid').querySelectorAll('.fade-up').forEach(el => el.classList.add('visible'));
  }

  function renderMissing() {
    document.title = 'Perfume not found — Abs Fragrances';
    setMeta('meta[name="robots"]', 'content', 'noindex');
    $('crumbName').textContent = 'Not found';
    $('pdpBody').innerHTML = `<div class="catalog-status" role="alert">
      <div class="catalog-status-title">This perfume isn't available</div>
      <p>It may have been renamed or removed from our collection.</p>
      <a class="btn btn-gold" href="all-perfumes.html">Browse all perfumes</a></div>`;
  }

  window.sharePerfume = async function () {
    const p = PRODUCTS[id];
    const url = `${SITE}/perfume/${encodeURIComponent(id)}`;
    try {
      if (navigator.share) { await navigator.share({ title: p ? p.name : 'Abs Fragrances', url }); return; }
      await navigator.clipboard.writeText(url);
      showToast('Link copied ✓', 'success');
    } catch (err) {
      if (err && err.name !== 'AbortError') showToast('Could not share — copy the address bar instead', 'error');
    }
  };

  window.openPdpLightbox = function () {
    const p = PRODUCTS[id];
    if (!p || !p.image) return;
    const box = document.createElement('div');
    box.className = 'pdp-lightbox';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', p.name + ' photo');
    box.innerHTML = `<img src="${escapeAttr(p.image)}" alt="${escapeAttr(p.name)}" /><button type="button" class="pdp-lightbox-close" aria-label="Close">✕</button>`;
    const close = () => { box.remove(); document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
    const onKey = e => { if (e.key === 'Escape') close(); };
    box.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box);
    document.body.style.overflow = 'hidden';
    box.querySelector('button').focus();
  };

  // Desktop: the photo follows the pointer while zoomed in.
  document.addEventListener('mousemove', e => {
    const img = e.target.closest && e.target.closest('.pdp-zoom') && e.target.closest('.pdp-zoom').querySelector('img');
    if (!img) return;
    const r = img.getBoundingClientRect();
    img.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
  }, { passive: true });

  async function loadReviews() {
    try {
      const all = await Reviews.fetchAll();
      const p = PRODUCTS[id];
      if (!p) return;
      const label = `${p.name} · ${getBrandName(p.brand)}`;
      reviews = all.filter(r => r.product_label === label);
      render();
    } catch { /* reviews are optional */ }
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (!id) { renderMissing(); return; }
    $('pdpBody').innerHTML = catalogStatusHTML().replace('catalog-status-loading', 'catalog-status-loading pdp-loading');
    if (render()) recordProductView(id);
    let viewed = !!PRODUCTS[id];
    const onCatalog = () => { if (render() && !viewed) { viewed = true; recordProductView(id); } };
    document.addEventListener('catalog:updated', onCatalog);
    document.addEventListener('settings:updated', () => { rendered = ''; render(); });

    initProducts().then(async () => {
      onCatalog();
      // Not in the saved/cached catalog (e.g. added minutes ago): ask the API directly.
      if (!PRODUCTS[id]) {
        try {
          const d = await fetchJson(`/products/${encodeURIComponent(id)}`, { retries: 1 });
          if (d.product) { PRODUCTS[id] = mapProduct(d.product); onCatalog(); }
        } catch { /* falls through to "not found" */ }
      }
      if (!PRODUCTS[id]) renderMissing();
      else loadReviews();
    });
  });
})();
