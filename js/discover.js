/**
 * ABS FRAGRANCES — discover.js (discover.html)
 * Three ways to find a perfume, all powered by js/scent-profile.js:
 *   #quiz  — Find Your Signature Scent: 7 short questions → 5 best matches, each with reasons
 *   #match — "I love this perfume": pick one of ours (or type any name) → similar perfumes here;
 *            unknown names fall back to describing it with families and notes
 *   #gift  — Gift Finder: who it's for, their style, occasion, budget → perfumes + gift sets
 * Answers live in the URL, so results can be shared or reloaded.
 */
(function () {
  const $ = id => document.getElementById(id);
  const TABS = [
    { id: 'quiz', label: 'Signature Scent Quiz' },
    { id: 'match', label: 'Match a Perfume I Love' },
    { id: 'gift', label: 'Gift Finder' },
  ];
  const FAMILY_INFO = {
    Woody: ['🌲', 'cedar, sandalwood, vetiver'], Floral: ['🌸', 'rose, jasmine, orange blossom'],
    Oriental: ['🕯️', 'amber, incense, resins'], Fresh: ['🌿', 'green, aromatic, lavender'],
    Citrus: ['🍋', 'bergamot, lemon, mandarin'], Aquatic: ['🌊', 'sea breeze, salt, marine'],
    Gourmand: ['🍮', 'vanilla, caramel, praline'], Fruity: ['🍑', 'peach, berries, apple'],
    Spicy: ['🌶️', 'pepper, cinnamon, saffron'], Oud: ['🪵', 'rich oud, agarwood'],
    Musky: ['☁️', 'soft, clean musk'], Leather: ['🧥', 'smooth leather, suede'],
  };
  const BUDGETS = [
    { v: '2000', label: 'Up to $20' }, { v: '3000', label: 'Up to $30' },
    { v: '4500', label: 'Up to $45' }, { v: 'any', label: 'No limit' },
  ];

  // ───────── Questions ─────────
  // key = URL parameter. multi = several answers (max). optional = can be skipped.
  function quizQuestions() {
    return [
      { key: 'g', q: 'Who will wear it?', options: [
        { v: 'Men', label: "Men's scents" }, { v: 'Women', label: "Women's scents" }, { v: 'Any', label: 'Either — I like both' }] },
      { key: 'p', q: 'Sweet or fresh?', sub: 'Your usual direction — there are no wrong answers.', options: [
        { v: 'sweet', label: 'Sweet & warm', hint: 'vanilla, amber, cosy' }, { v: 'fresh', label: 'Fresh & clean', hint: 'citrus, green, airy' },
        { v: 'balanced', label: 'A bit of both' }] },
      { key: 'f', q: 'Which scent families do you enjoy?', sub: 'Pick up to 3.', multi: 3, optional: true,
        options: ScentProfile.FAMILIES.map(f => ({ v: f, label: ScentProfile.label(f), icon: FAMILY_INFO[f][0], hint: FAMILY_INFO[f][1] })) },
      { key: 'n', q: 'Any notes you love?', sub: 'Pick up to 3 — or skip.', multi: 3, optional: true, small: true,
        options: ScentProfile.popularNotes(20).map(n => ({ v: n, label: ScentProfile.pretty(n) })) },
      { key: 's', q: 'How strong do you like it?', optional: true, options: [
        { v: 'light', label: 'Soft', hint: 'close to the skin' }, { v: 'medium', label: 'Noticeable', hint: 'present but polite' },
        { v: 'bold', label: 'Bold', hint: 'I want it noticed' }] },
      { key: 'o', q: 'When will you wear it most?', sub: 'Pick any that apply.', multi: 4, optional: true, options: [
        { v: 'Everyday', label: 'Everyday' }, { v: 'Office', label: 'Office' }, { v: 'Evening', label: 'Evenings out' }, { v: 'Special Occasion', label: 'Special occasions' }] },
      { key: 'b', q: "What's your budget?", options: BUDGETS },
    ];
  }
  const GIFT_STYLES = {
    fresh: { label: 'Fresh & sporty', hint: 'clean, energetic', prefs: { profile: 'fresh', families: ['Citrus', 'Fresh', 'Aquatic'] } },
    elegant: { label: 'Elegant & romantic', hint: 'soft florals, musk', prefs: { profile: 'balanced', families: ['Floral', 'Musky'] } },
    warm: { label: 'Warm & cosy', hint: 'vanilla, amber, sweet', prefs: { profile: 'sweet', families: ['Gourmand', 'Oriental'] } },
    bold: { label: 'Bold & confident', hint: 'oud, spice, woods', prefs: { families: ['Oud', 'Spicy', 'Woody', 'Leather'], strength: 'bold' } },
    unsure: { label: "I'm not sure", hint: 'show crowd-pleasers', prefs: { popular: true } },
  };
  const GIFT_OCCASIONS = {
    birthday: { label: 'Birthday', occ: ['Everyday', 'Special Occasion'] },
    romantic: { label: 'Anniversary or date night', occ: ['Evening', 'Special Occasion'] },
    thanks: { label: 'Thank you / just because', occ: ['Everyday'] },
    holiday: { label: 'Eid, holidays & celebrations', occ: ['Special Occasion', 'Evening'] },
  };
  function giftQuestions() {
    return [
      { key: 'g', q: 'Who is the gift for?', options: [{ v: 'Men', label: 'Him' }, { v: 'Women', label: 'Her' }, { v: 'Any', label: 'Anyone — keep it unisex' }] },
      { key: 'st', q: 'How would you describe their style?', options: Object.entries(GIFT_STYLES).map(([v, s]) => ({ v, label: s.label, hint: s.hint })) },
      { key: 'oc', q: "What's the occasion?", options: Object.entries(GIFT_OCCASIONS).map(([v, s]) => ({ v, label: s.label })) },
      { key: 'b', q: "What's your budget?", options: BUDGETS },
    ];
  }

  // 'any' / missing = no limit
  const budgetCents = v => (v && v !== 'any' ? Number(v) || 0 : 0);

  // ───────── URL state ─────────
  const params = () => new URLSearchParams(location.search);
  function currentTab() {
    const h = location.hash.replace('#', '');
    return TABS.some(t => t.id === h) ? h : 'quiz';
  }
  function setUrl(tab, answers) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(answers || {})) {
      const val = Array.isArray(v) ? v.join(',') : v;
      if (val) qs.set(k, val);
    }
    const s = qs.toString();
    history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + '#' + tab);
  }
  function answersFromUrl(questions) {
    const ps = params();
    const a = {};
    for (const q of questions) {
      if (!ps.has(q.key)) continue;
      const allowed = new Set(q.options.map(o => o.v));
      const raw = ps.get(q.key).split(',').filter(v => allowed.has(v));
      if (q.multi) a[q.key] = raw.slice(0, q.multi);
      else if (raw.length) a[q.key] = raw[0];
    }
    return a;
  }

  // ───────── Stepper (quiz + gift) ─────────
  let state = { tab: 'quiz', step: 0, answers: {} };

  function renderStepper(questions, onDone) {
    const box = $('discoverPanel');
    const q = questions[state.step];
    const sel = state.answers[q.key];
    const chosen = v => (q.multi ? (sel || []).includes(v) : sel === v);
    const pct = Math.round((state.step / questions.length) * 100);
    box.innerHTML = `
      <div class="quiz-card">
        <div class="quiz-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
        <div class="quiz-step">Question ${state.step + 1} of ${questions.length}</div>
        <h2 class="quiz-q" id="quizQ" tabindex="-1">${escapeHtml(q.q)}</h2>
        ${q.sub ? `<p class="quiz-sub">${escapeHtml(q.sub)}</p>` : ''}
        <div class="quiz-options${q.small ? ' small' : ''}" role="${q.multi ? 'group' : 'radiogroup'}" aria-labelledby="quizQ">
          ${q.options.map(o => `
            <button type="button" class="quiz-option${chosen(o.v) ? ' on' : ''}" data-v="${escapeAttr(o.v)}"
              role="${q.multi ? 'checkbox' : 'radio'}" aria-checked="${chosen(o.v)}">
              ${o.icon ? `<span class="quiz-option-icon" aria-hidden="true">${o.icon}</span>` : ''}
              <span class="quiz-option-label">${escapeHtml(o.label)}</span>
              ${o.hint ? `<span class="quiz-option-hint">${escapeHtml(o.hint)}</span>` : ''}
            </button>`).join('')}
        </div>
        <div class="quiz-nav">
          <button type="button" class="btn btn-outline btn-sm" id="quizBack"${state.step === 0 ? ' hidden' : ''}>← Back</button>
          <span class="quiz-nav-spacer"></span>
          ${q.optional ? `<button type="button" class="account-link" id="quizSkip">Skip</button>` : ''}
          ${q.multi ? `<button type="button" class="btn btn-gold btn-sm" id="quizNext"${(sel || []).length || q.optional ? '' : ' disabled'}>${state.step === questions.length - 1 ? 'See my matches' : 'Next →'}</button>` : ''}
        </div>
      </div>`;

    const next = () => {
      if (state.step < questions.length - 1) { state.step++; renderStepper(questions, onDone); focusQ(); }
      else onDone();
    };
    box.querySelectorAll('.quiz-option').forEach(btn => btn.addEventListener('click', () => {
      const v = btn.dataset.v;
      if (q.multi) {
        const list = [...(state.answers[q.key] || [])];
        const i = list.indexOf(v);
        if (i !== -1) list.splice(i, 1);
        else if (list.length < q.multi) list.push(v);
        else { showToast(`Pick up to ${q.multi}.`); return; }
        state.answers[q.key] = list;
        renderStepper(questions, onDone);
        box.querySelector(`.quiz-option[data-v="${CSS.escape(v)}"]`)?.focus();
      } else {
        state.answers[q.key] = v;
        next();
      }
    }));
    $('quizBack').onclick = () => { state.step--; renderStepper(questions, onDone); focusQ(); };
    if ($('quizSkip')) $('quizSkip').onclick = () => { delete state.answers[q.key]; next(); };
    if ($('quizNext')) $('quizNext').onclick = next;
  }
  const focusQ = () => { const h = $('quizQ'); if (h) h.focus({ preventScroll: false }); };

  // ───────── Results ─────────
  function resultCardHTML(r, i) {
    const p = r.p;
    const visual = productVisualHTML(p, 'font-size:2.6rem', 'width:100%;height:100%;object-fit:contain');
    const desc = ScentProfile.describe(p);
    return `
      <article class="match-card">
        <a class="match-card-img ${genderBgClass(p.gender)}" href="${productUrl(p.id)}" aria-label="${escapeAttr(p.name)}">${visual}</a>
        <div class="match-card-body">
          <div class="match-card-top">
            <span class="match-rank">${i + 1}</span>
            ${r.level ? `<span class="match-level ${r.level === 'Great match' ? 'great' : ''}">${r.level}</span>` : ''}
            ${r.overBudget ? '<span class="match-level over">Slightly over budget</span>' : ''}
          </div>
          <div class="mini-card-brand">${escapeHtml(getBrandName(p.brand))}</div>
          <a class="match-card-name" href="${productUrl(p.id)}">${escapeHtml(p.name)}</a>
          <div class="match-card-meta">${escapeHtml(p.gender)}${desc ? ' · ' + escapeHtml(desc) : ''}</div>
          ${r.reasons.length ? `<ul class="match-why">${r.reasons.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}
          <div class="match-card-foot">
            <span class="match-price">${priceHTML(p)}</span>
            <div class="match-actions">
              ${wishHeartHTML(p.id, 'wish-btn-modal')}
              ${compareBtnHTML(p.id, 'icon')}
              <button type="button" class="btn btn-navy btn-sm" onclick="addToCart('${escapeAttr(p.id)}')">Add to cart</button>
            </div>
          </div>
        </div>
      </article>`;
  }

  function resultsHTML(results, { title, sub, retakeLabel, extra = '' }) {
    if (!results.length) {
      return `<div class="account-empty"><p>We couldn't find a good match with those answers. Try a different budget or fewer filters.</p>
        <button type="button" class="btn btn-outline" data-retake>${retakeLabel}</button></div>`;
    }
    const ids = results.slice(0, 3).map(r => r.p.id);
    return `
      <div class="match-head">
        <div>
          <h2 class="account-h2">${title}</h2>
          ${sub ? `<p class="account-muted">${sub}</p>` : ''}
        </div>
        <div class="match-head-actions">
          ${results.length >= 2 ? `<a class="btn btn-outline btn-sm" href="${compareUrl(ids)}" data-compare-top>Compare top ${ids.length}</a>` : ''}
          <button type="button" class="btn btn-outline btn-sm" data-share>Copy link</button>
          <button type="button" class="account-link" data-retake>${retakeLabel}</button>
        </div>
      </div>
      <div class="match-list">${results.map(resultCardHTML).join('')}</div>
      ${extra}
      <p class="account-muted match-note">Suggestions are based on each perfume's listed notes and our product details. Scent is personal — if you'd like a second opinion,
        <a href="${buildWaLink('Hi! I took the scent quiz on your website and would love a recommendation.')}" target="_blank" rel="noopener">ask us on WhatsApp</a>.</p>`;
  }

  function wireResults(retake, scroll = true) {
    const box = $('discoverPanel');
    box.querySelectorAll('[data-retake]').forEach(b => b.onclick = retake);
    const share = box.querySelector('[data-share]');
    if (share) share.onclick = () => {
      navigator.clipboard.writeText(location.href)
        .then(() => showToast('Link copied ✓', 'success'))
        .catch(() => showToast('Could not copy — copy the address bar instead', 'error'));
    };
    const top = box.querySelector('[data-compare-top]');
    if (top) top.onclick = () => {
      const ids = new URL(top.href).searchParams.get('ids').split(',');
      setCompare(ids);
    };
    if (scroll) box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  /* Quiz */
  function quizPrefs(a) {
    return {
      gender: a.g || 'Any', profile: a.p || '', families: a.f || [], notes: a.n || [],
      strength: a.s || '', occasions: a.o || [], maxCents: budgetCents(a.b),
    };
  }
  function showQuizResults() {
    setUrl('quiz', state.answers);
    const results = ScentProfile.recommend(quizPrefs(state.answers), { limit: 5 });
    $('discoverPanel').innerHTML = resultsHTML(results, {
      title: 'Your signature scent matches',
      sub: 'The five closest matches we have in stock, and why each one was picked.',
      retakeLabel: 'Retake the quiz',
    });
    wireResults(() => { state.step = 0; state.answers = {}; setUrl('quiz', {}); renderQuiz(); });
    try { localStorage.setItem('abs_quiz_answers', JSON.stringify(state.answers)); } catch { /* storage blocked */ }
  }
  function renderQuiz() {
    const qs = quizQuestions();
    if (state.fromUrl && qs.every(q => q.optional || state.answers[q.key] !== undefined)) { state.fromUrl = false; return showQuizResults(); }
    renderStepper(qs, showQuizResults);
  }

  /* Gift finder */
  function showGiftResults(scroll = true) {
    setUrl('gift', state.answers);
    const a = state.answers;
    const style = GIFT_STYLES[a.st] || GIFT_STYLES.unsure;
    const occ = GIFT_OCCASIONS[a.oc];
    const max = budgetCents(a.b);
    const results = ScentProfile.recommend({ gender: a.g || 'Any', ...style.prefs, occasions: occ ? occ.occ : [], maxCents: max }, { limit: 5 });
    const sets = (typeof getBundles === 'function' ? getBundles() : []).filter(b => !max || b.price_cents <= max).slice(0, 3);
    const extra = `
      ${sets.length ? `<h2 class="account-h2" style="margin-top:2.5rem">Gift sets in your budget</h2>
        <div class="gift-sets">${sets.map(b => `
          <div class="gift-set">
            <div class="gift-set-name">${escapeHtml(b.name)}</div>
            ${b.description ? `<p class="account-muted">${escapeHtml(b.description)}</p>` : ''}
            <div class="match-card-foot"><span class="match-price">${formatPrice(b.price_cents)}</span>
              <button type="button" class="btn btn-navy btn-sm" onclick="addBundleToCart('${escapeAttr(b.id)}')">Add set to cart</button></div>
          </div>`).join('')}</div>` : ''}
      <div class="gift-tip">🎁 At checkout, tick <strong>“This order is a gift”</strong> to add a card message, gift wrapping and the recipient's details.</div>`;
    const who = { Men: 'him', Women: 'her' }[a.g] || 'them';
    $('discoverPanel').innerHTML = resultsHTML(results, {
      title: `Gift ideas for ${who}`,
      sub: `${style.label}${occ ? ' · ' + occ.label : ''}${max ? ' · up to ' + formatPrice(max) : ''}`,
      retakeLabel: 'Start over', extra,
    });
    wireResults(() => { state.step = 0; state.answers = {}; setUrl('gift', {}); renderGift(); }, scroll);
  }
  function renderGift() {
    const qs = giftQuestions();
    if (state.fromUrl && qs.every(q => state.answers[q.key] !== undefined)) { state.fromUrl = false; return showGiftResults(); }
    renderStepper(qs, showGiftResults);
  }

  /* Match a perfume I love */
  function renderMatch(prefill = '') {
    $('discoverPanel').innerHTML = `
      <form class="track-form match-form" id="matchForm" autocomplete="off">
        <h2 class="account-h2">Which perfume do you love?</h2>
        <p class="track-hint">Type one of ours — or any perfume you already wear. We'll find the closest scents we carry.</p>
        <div class="match-search">
          <label class="sr-only" for="matchInput">Perfume name</label>
          <input id="matchInput" class="match-input" placeholder="e.g. Khamrah, Hawas, vanilla…" value="${escapeAttr(prefill)}" />
          <div class="match-dropdown" id="matchDropdown" role="listbox" aria-label="Matching perfumes"></div>
        </div>
        <button type="submit" class="btn btn-gold">Find similar perfumes</button>
      </form>
      <div id="matchResults"></div>`;
    const input = $('matchInput'), dd = $('matchDropdown');
    const suggest = () => {
      const q = input.value.trim();
      if (q.length < 2) { dd.classList.remove('open'); dd.innerHTML = ''; return; }
      const list = searchProducts(q).slice(0, 6);
      dd.innerHTML = list.map(p => `<button type="button" class="match-option" role="option" data-id="${escapeAttr(p.id)}">
        <strong>${escapeHtml(p.name)}</strong><span>${escapeHtml(getBrandName(p.brand))}${p.inspiredBy ? ' · inspired by ' + escapeHtml(p.inspiredBy) : ''}</span></button>`).join('');
      dd.classList.toggle('open', list.length > 0);
      dd.querySelectorAll('.match-option').forEach(b => b.onclick = () => { dd.classList.remove('open'); matchProduct(PRODUCTS[b.dataset.id]); });
    };
    input.addEventListener('input', suggest);
    input.addEventListener('keydown', e => { if (e.key === 'Escape') dd.classList.remove('open'); });
    $('matchForm').addEventListener('submit', e => {
      e.preventDefault();
      dd.classList.remove('open');
      const q = input.value.trim();
      if (!q) { input.focus(); return; }
      const nq = normalizeSearch(q);
      // An exact-ish hit on one of ours (by name or the original it's inspired by) → match on it.
      const hit = Object.values(PRODUCTS).find(p => normalizeSearch(p.name) === nq || (p.inspiredBy && normalizeSearch(p.inspiredBy) === nq))
        || searchProducts(q).find(p => normalizeSearch(p.name).includes(nq) || normalizeSearch(p.inspiredBy).includes(nq));
      if (hit) matchProduct(hit, q);
      else matchUnknown(q);
    });
    if (prefill) $('matchForm').requestSubmit();
    else input.focus();
  }

  function matchProduct(p, typed) {
    $('matchInput').value = p.name;
    history.replaceState(null, '', location.pathname + '?like=' + encodeURIComponent(p.id) + '#match');
    const inspiredHit = typed && p.inspiredBy && normalizeSearch(p.inspiredBy).includes(normalizeSearch(typed));
    const results = ScentProfile.similar(p, { limit: 6 });
    const intro = inspiredHit
      ? `<div class="gift-tip">✦ We carry <strong>${escapeHtml(p.name)}</strong>, inspired by ${escapeHtml(p.inspiredBy)} (not the original brand-name fragrance). <a href="${productUrl(p.id)}">View it →</a></div>`
      : '';
    $('matchResults').innerHTML = intro + (results.length
      ? `<div class="match-head"><div><h2 class="account-h2">If you love ${escapeHtml(p.name)}</h2>
          <p class="account-muted">${ScentProfile.describe(p) ? `It reads as ${escapeHtml(ScentProfile.describe(p).toLowerCase())}. ` : ''}These share its notes and character.</p></div>
          <div class="match-head-actions"><a class="btn btn-outline btn-sm" href="${compareUrl([p.id, ...results.slice(0, 2).map(r => r.p.id)])}">Compare with top 2</a></div></div>
         <div class="match-list">${results.map(resultCardHTML).join('')}</div>`
      : `<div class="account-empty"><p>We don't have enough note details for ${escapeHtml(p.name)} to find close matches yet.</p>
         <a class="btn btn-outline" href="${buildWaLink(`Hi! I love ${p.name} — what else would you recommend?`)}" target="_blank" rel="noopener">Ask us on WhatsApp</a></div>`);
  }

  // Not one of ours: describe it instead (families + notes), with a WhatsApp fallback.
  function matchUnknown(name) {
    const fams = [];
    const notes = [];
    const draw = () => {
      $('matchResults').innerHTML = `
        <div class="quiz-card">
          <h2 class="quiz-q">We don't know “${escapeHtml(name)}” yet</h2>
          <p class="quiz-sub">Tell us what it smells like and we'll find the closest perfumes we carry.</p>
          <div class="quiz-step">Its scent family (up to 2)</div>
          <div class="quiz-options">${ScentProfile.FAMILIES.map(f => `<button type="button" class="quiz-option${fams.includes(f) ? ' on' : ''}" data-fam="${f}" aria-pressed="${fams.includes(f)}">
            <span class="quiz-option-icon" aria-hidden="true">${FAMILY_INFO[f][0]}</span><span class="quiz-option-label">${ScentProfile.label(f)}</span></button>`).join('')}</div>
          <div class="quiz-step" style="margin-top:1.4rem">Notes you can smell (optional, up to 4)</div>
          <div class="quiz-options small">${ScentProfile.popularNotes(20).map(n => `<button type="button" class="quiz-option${notes.includes(n) ? ' on' : ''}" data-note="${escapeAttr(n)}" aria-pressed="${notes.includes(n)}"><span class="quiz-option-label">${escapeHtml(ScentProfile.pretty(n))}</span></button>`).join('')}</div>
          <div class="quiz-nav">
            <a class="account-link" href="${buildWaLink(`Hi! I love ${name} — do you have something similar?`)}" target="_blank" rel="noopener">Or ask us on WhatsApp</a>
            <span class="quiz-nav-spacer"></span>
            <button type="button" class="btn btn-gold btn-sm" id="unknownGo"${fams.length || notes.length ? '' : ' disabled'}>Show similar perfumes</button>
          </div>
        </div>
        <div id="unknownResults"></div>`;
      $('matchResults').querySelectorAll('[data-fam]').forEach(b => b.onclick = () => {
        const f = b.dataset.fam, i = fams.indexOf(f);
        if (i !== -1) fams.splice(i, 1); else if (fams.length < 2) fams.push(f); else return showToast('Pick up to 2.');
        draw();
      });
      $('matchResults').querySelectorAll('[data-note]').forEach(b => b.onclick = () => {
        const n = b.dataset.note, i = notes.indexOf(n);
        if (i !== -1) notes.splice(i, 1); else if (notes.length < 4) notes.push(n); else return showToast('Pick up to 4.');
        draw();
      });
      $('unknownGo').onclick = () => {
        // Same engine as the quiz, steered only by what they described.
        const results = ScentProfile.recommend({ gender: 'Any', families: fams, notes }, { limit: 5 });
        $('unknownResults').innerHTML = results.length
          ? `<div class="match-head"><div><h2 class="account-h2">Closest to ${escapeHtml(name)}</h2>
              <p class="account-muted">Based on the families and notes you picked.</p></div></div>
             <div class="match-list">${results.map(resultCardHTML).join('')}</div>`
          : '<div class="account-empty"><p>No close matches — try other families or notes.</p></div>';
        $('unknownResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    };
    draw();
  }

  // ───────── Page ─────────
  function render() {
    const tab = currentTab();
    $('discoverTabs').innerHTML = TABS.map(t =>
      `<a href="#${t.id}" class="${t.id === tab ? 'active' : ''}"${t.id === tab ? ' aria-current="page"' : ''}>${t.label}</a>`).join('');
    if (!Object.keys(PRODUCTS).length) {
      $('discoverPanel').innerHTML = '<div class="account-loading">Loading perfumes…</div>';
      return;
    }
    if (state.tab !== tab) { state = { tab, step: 0, answers: {} }; }
    if (tab === 'quiz') renderQuiz();
    else if (tab === 'gift') renderGift();
    else renderMatch(state.matchPrefill || '');
    state.matchPrefill = '';
  }

  function loadFromUrl() {
    const tab = currentTab();
    state = { tab, step: 0, answers: {}, fromUrl: false };
    if (tab === 'quiz') { state.answers = answersFromUrl(quizQuestions()); state.fromUrl = Object.keys(state.answers).length > 0; }
    if (tab === 'gift') { state.answers = answersFromUrl(giftQuestions()); state.fromUrl = Object.keys(state.answers).length > 0; }
    if (tab === 'match') {
      const like = params().get('like');
      state.matchPrefill = like && PRODUCTS[like] ? PRODUCTS[like].name : '';
    }
  }

  let booted = false;
  function boot() {
    if (!Object.keys(PRODUCTS).length) { render(); return; }
    if (!booted) { booted = true; loadFromUrl(); }
    render();
  }
  window.addEventListener('hashchange', () => {
    // Switching tabs starts that tool fresh.
    history.replaceState(null, '', location.pathname + location.hash);
    state = { tab: currentTab(), step: 0, answers: {} };
    render();
  });
  document.addEventListener('catalog:updated', () => { if (!booted) boot(); });
  document.addEventListener('DOMContentLoaded', boot);
  document.addEventListener('bundles:updated', () => {
    if (currentTab() === 'gift' && document.querySelector('.match-list')) showGiftResults(false);
  });
})();
