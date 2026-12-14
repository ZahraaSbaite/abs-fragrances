/**
 * ABS FRAGRANCES — chat.js
 * AI shopping assistant widget. Add to a page with:
 *   <script src="js/chat.js" defer></script>   (after config.js)
 * It injects its own stylesheet (css/chat.css), launcher button and panel,
 * talks to POST {API_BASE}/chat and streams the reply as it is written.
 *
 * Opens on a menu: Find a gift · Find my perfume · Delivery & payment · Track order.
 * The two finders ask 4 tap-to-answer questions right here in the browser (no
 * AI call until the end), then send the answers to the assistant, which picks
 * matching perfumes from the catalog. The assistant's replies can end with
 * tap-able follow-ups, written by the model as a last line: <<Option A|Option B>>.
 *
 * English + Arabic (RTL). The conversation survives page changes for the
 * current tab (sessionStorage).
 */
(function () {
  if (window.__absChat) return;
  window.__absChat = true;

  const API = (window.API_BASE || 'https://abs-fragrances.onrender.com/api') + '/chat';
  const STORE_KEY = 'absChat.v2';

  // ── Copy ──
  const T = {
    en: {
      title: 'Abs Assistant', sub: 'Perfume advice & store help', open: 'Chat with our perfume assistant',
      close: 'Close chat', langBtn: 'ع', langLabel: 'التبديل إلى العربية', reset: 'Start over',
      hello: "Hi! I'm the Abs Fragrances assistant 👋 I can help you find a perfume you'll love, or the perfect gift for someone special. What would you like to do?",
      placeholder: 'Or type your question…', send: 'Send',
      menu: { gift: '🎁 Find a gift', self: '✨ Find my perfume', info: 'Delivery & payment', track: 'Track my order' },
      infoQ: 'What are your delivery, payment and return options?',
      wake: 'Waking the server up — this can take up to a minute the first time…',
      fail: "Sorry, I couldn't reach the assistant. Please try again, or message us on WhatsApp.",
      foot: 'AI can make mistakes', human: 'Talk to a person',
      quiz: 'Full scent quiz →', giftPage: 'More gift ideas →',
    },
    ar: {
      title: 'مساعد Abs', sub: 'نصائح عطور ومساعدة بالطلب', open: 'تحدّث مع مساعد العطور',
      close: 'إغلاق', langBtn: 'EN', langLabel: 'Switch to English', reset: 'ابدأ من جديد',
      hello: 'أهلا! 👋 أنا مساعد Abs Fragrances. فيني ساعدك تلاقي عطر بتحبه، أو أحلى هدية لحدا غالي. شو بتحب نعمل؟',
      placeholder: 'أو اكتب سؤالك…', send: 'إرسال',
      menu: { gift: '🎁 دوّر على هدية', self: '✨ لاقيلي عطري', info: 'التوصيل والدفع', track: 'تتبّع طلبي' },
      infoQ: 'شو خيارات التوصيل والدفع والإرجاع عندكن؟',
      wake: 'عم نشغّل السيرفر — أول مرة ممكن تاخد لحد دقيقة…',
      fail: 'عذراً، ما قدرت وصل للمساعد. جرّب مرة تانية أو راسلنا على واتساب.',
      foot: 'الذكاء الاصطناعي ممكن يغلط', human: 'تواصل مع شخص',
      quiz: 'اختبار العطر الكامل ←', giftPage: 'أفكار هدايا أكتر ←',
    },
  };

  // ── Guided finders ──
  // Each option: [value sent to the AI (English), English label, Arabic label]
  const STEPS = {
    for: {
      en: 'Lovely! Who is the gift for?', ar: 'حلو! لمين الهدية؟',
      opts: [['a woman', 'For her', 'إلها'], ['a man', 'For him', 'إلو'], ['anyone (unisex is fine)', "Doesn't matter", 'ما بتفرق']],
    },
    occasion: {
      en: "What's the occasion?", ar: 'شو المناسبة؟',
      opts: [['a birthday', 'Birthday', 'عيد ميلاد'], ['an anniversary / someone special', 'Anniversary', 'ذكرى / حدا مميز'],
        ['Eid or the holidays', 'Eid / holidays', 'العيد / الأعياد'], ['just because', 'Just because', 'بلا مناسبة']],
    },
    gender: {
      en: "Great, let's find your scent. Which do you usually wear?", ar: 'يلا نلاقي ريحتك. شو بتلبس عادةً؟',
      opts: [["men's perfumes", "Men's", 'رجالي'], ["women's perfumes", "Women's", 'نسائي'], ['unisex perfumes', 'Unisex', 'للجنسين'], ['any', 'Show me all', 'كلّن']],
    },
    scent: {
      en: 'Which kind of scent do they love?', ar: 'شو نوع الريحة يلي بيحبها؟',
      self: { en: 'Which kind of scent do you love?', ar: 'شو نوع الريحة يلي بتحبها؟' },
      opts: [['fresh & clean (citrus, aquatic)', 'Fresh & clean', 'منعش ونظيف'], ['sweet & warm (vanilla, amber)', 'Sweet & warm', 'حلو ودافي'],
        ['floral', 'Floral', 'ورود'], ['woody & oud', 'Woody & oud', 'خشبي وعود'], ['not sure — suggest crowd-pleasers', 'Not sure', 'مش متأكد']],
    },
    when: {
      en: 'When will you wear it most?', ar: 'إيمتى رح تلبسه أكتر شي؟',
      opts: [['every day', 'Every day', 'كل يوم'], ['at work / the office', 'Work', 'الشغل'], ['evenings & nights out', 'Evenings out', 'السهرات'], ['special occasions', 'Special occasions', 'المناسبات']],
    },
    budget: {
      en: "Last one — what's your budget?", ar: 'آخر سؤال — قديش الميزانية؟',
      opts: [['under $25', 'Under $25', 'أقل من ٢٥$'], ['$25 to $40', '$25 – $40', '٢٥$ – ٤٠$'], ['$40 or more', '$40+', '٤٠$ وأكتر'], ['no fixed budget', 'Any budget', 'ما في حدود']],
    },
  };
  const FLOWS = {
    gift: ['for', 'occasion', 'scent', 'budget'],
    self: ['gender', 'scent', 'when', 'budget'],
  };
  function summary(kind, a, partial) {
    const parts = kind === 'gift'
      ? [a.for && `It's for ${a.for}`, a.occasion && `the occasion is ${a.occasion}`, a.scent && `they like ${a.scent} scents`, a.budget && `budget: ${a.budget}`]
      : [a.gender && `I wear ${a.gender}`, a.scent && `I like ${a.scent} scents`, a.when && `I'll wear it ${a.when}`, a.budget && `budget: ${a.budget}`];
    const head = kind === 'gift' ? '[Gift finder] I want to buy a perfume as a gift.' : '[Perfume finder] I want to find a perfume for myself.';
    const body = parts.filter(Boolean).join('; ');
    const lang = state.lang === 'ar' ? ' (Reply in Arabic.)' : '';
    return (partial ? `${head} So far: ${body || 'no answers yet'}.` : `${head} ${body}. Please suggest the best matches.`) + lang;
  }

  // ── State ──
  // messages: { role, content, products?, shown? }  — shown: text to display instead of content ('' = hidden)
  //           local: true → UI-only (finder questions/answers), never sent to the AI
  let state = { lang: document.documentElement.lang === 'ar' ? 'ar' : 'en', open: false, messages: [], flow: null };
  try { Object.assign(state, JSON.parse(sessionStorage.getItem(STORE_KEY)) || {}); } catch (_) {}
  const save = () => { try { sessionStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (_) {} };
  let busy = false;
  let controller = null;
  let gen = 0; // bumped by "Start over" so a reply still streaming is thrown away

  // ── Helpers ──
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Remove [[product-id]] tags and the <<quick|replies>> line (also half-streamed ones).
  const clean = s => s
    .replace(/\s*\[\[[^\]\s]*\]\]?/g, '').replace(/\s*\[\[?[^\]\s]*$/, '')
    .replace(/\s*<<[^<>]*>>\s*$/, '').replace(/\s*<<?[^<>]*$/, '');
  const quickReplies = s => {
    const m = /<<([^<>]+)>>\s*$/.exec(s || '');
    return m ? m[1].split('|').map(x => x.trim()).filter(x => x && x.length <= 60).slice(0, 4) : [];
  };
  function md(text) {
    // Tiny, safe markdown: escape first, then **bold** and "- " lists.
    const lines = esc(clean(text)).split('\n');
    let html = '', list = false, para = [];
    const flush = () => { if (para.length) { html += '<p>' + para.join('<br>') + '</p>'; para = []; } };
    for (const raw of lines) {
      const line = raw.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      const m = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
      if (m) { flush(); if (!list) { html += '<ul>'; list = true; } html += '<li>' + m[1] + '</li>'; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (line.trim()) para.push(line); else flush();
    }
    flush(); if (list) html += '</ul>';
    return html;
  }
  const price = c => (typeof formatPrice === 'function' ? formatPrice(c) : '$' + (c / 100).toFixed(2));
  const link = id => (typeof productUrl === 'function' ? productUrl(id) : 'product.html?id=' + encodeURIComponent(id));
  const waLink = () => (typeof buildWaLink === 'function' ? buildWaLink('Hi! I have a question') : 'https://wa.me/96181636235');
  const trackUrl = () => 'track-order.html';

  // ── DOM ──
  if (!document.querySelector('link[href$="css/chat.css"]')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = (document.currentScript?.src || '').replace(/js\/chat\.js.*$/, 'css/chat.css') || 'css/chat.css';
    document.head.appendChild(css);
  }

  const root = document.createElement('div');
  root.className = 'abs-chat-root';
  root.innerHTML = `
    <button class="abs-chat-launcher" type="button" aria-haspopup="dialog">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01" stroke-width="2.4"/>
      </svg><span class="abs-chat-dot" aria-hidden="true"></span>
    </button>
    <section class="abs-chat" role="dialog" aria-modal="false">
      <header class="abs-chat-head">
        <div class="abs-chat-avatar" aria-hidden="true">A</div>
        <div class="abs-chat-title"><strong></strong><span></span></div>
        <button type="button" class="abs-chat-reset"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button>
        <button type="button" class="abs-chat-lang"></button>
        <button type="button" class="abs-chat-close">×</button>
      </header>
      <div class="abs-chat-log" aria-live="polite"></div>
      <form class="abs-chat-form">
        <textarea rows="1" maxlength="1000"></textarea>
        <button class="abs-chat-send" type="submit">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
        </button>
      </form>
      <div class="abs-chat-foot"><span></span> · <a target="_blank" rel="noopener"></a></div>
    </section>`;
  document.body.appendChild(root);

  const $ = s => root.querySelector(s);
  const launcher = $('.abs-chat-launcher'), panel = $('.abs-chat'), log = $('.abs-chat-log');
  const form = $('.abs-chat-form'), input = $('textarea'), sendBtn = $('.abs-chat-send');

  function applyLang() {
    const t = T[state.lang];
    panel.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    panel.lang = state.lang;
    panel.setAttribute('aria-label', t.title);
    launcher.setAttribute('aria-label', t.open);
    $('.abs-chat-title strong').textContent = t.title;
    $('.abs-chat-title span').textContent = t.sub;
    $('.abs-chat-lang').textContent = t.langBtn;
    $('.abs-chat-lang').setAttribute('aria-label', t.langLabel);
    $('.abs-chat-reset').setAttribute('aria-label', t.reset);
    $('.abs-chat-reset').title = t.reset;
    $('.abs-chat-close').setAttribute('aria-label', t.close);
    input.placeholder = t.placeholder;
    sendBtn.setAttribute('aria-label', t.send);
    $('.abs-chat-foot span').textContent = t.foot;
    const a = $('.abs-chat-foot a'); a.textContent = t.human; a.href = waLink();
    render();
  }

  function bubble(role, html, extra = '') {
    const el = document.createElement('div');
    el.className = `abs-chat-msg ${role} ${extra}`.trim();
    el.innerHTML = html;
    log.appendChild(el);
    return el;
  }

  function cards(products) {
    if (!products?.length) return null;
    const wrap = document.createElement('div');
    wrap.className = 'abs-chat-cards';
    wrap.innerHTML = products.map(p => {
      const sale = p.sale_price_cents != null && p.sale_price_cents < p.price_cents;
      return `<a class="abs-chat-card" href="${esc(link(p.id))}">
        ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : ''}
        <div><small>${esc(p.brand_name || '')}</small><b>${esc(p.name)}</b>
        <span>${sale ? `${price(p.sale_price_cents)}<s>${price(p.price_cents)}</s>` : price(p.price_cents)}</span></div></a>`;
    }).join('');
    log.appendChild(wrap);
    return wrap;
  }

  // A row of tap-able answers. items: [{ label, onPick, href?, primary? }]
  function options(items, cls = '') {
    const wrap = document.createElement('div');
    wrap.className = `abs-chat-opts ${cls}`.trim();
    for (const it of items) {
      const el = document.createElement(it.href ? 'a' : 'button');
      if (it.href) el.href = it.href; else { el.type = 'button'; el.onclick = it.onPick; }
      if (it.primary) el.className = 'primary';
      el.textContent = it.label;
      wrap.appendChild(el);
    }
    log.appendChild(wrap);
    return wrap;
  }

  function render() {
    const t = T[state.lang];
    log.innerHTML = '';
    bubble('bot', md(t.hello));
    const visible = state.messages.filter(m => m.shown !== '');

    if (!state.messages.length && !state.flow) {
      options([
        { label: t.menu.gift, onPick: () => startFlow('gift', t.menu.gift), primary: true },
        { label: t.menu.self, onPick: () => startFlow('self', t.menu.self), primary: true },
        { label: t.menu.info, onPick: () => ask(t.infoQ) },
        { label: t.menu.track, href: trackUrl() },
      ], 'menu');
    }

    for (const m of visible) {
      if (m.role === 'user') bubble('user', esc(m.shown ?? m.content).replace(/\n/g, '<br>'));
      else { bubble('bot', md(m.content)); cards(m.products); }
    }

    if (busy) { /* the streaming bubble is added by ask() */ }
    else if (state.flow) {
      const key = FLOWS[state.flow.kind][state.flow.step];
      options(STEPS[key].opts.map(([v, en, ar]) => ({ label: state.lang === 'ar' ? ar : en, onPick: () => pick(v, state.lang === 'ar' ? ar : en) })));
    } else {
      const last = state.messages[state.messages.length - 1];
      if (last?.role === 'assistant' && !last.local) {
        const qr = quickReplies(last.content);
        // The AI's own follow-ups, plus a shortcut to the finder they haven't just used.
        const other = state.lastFlow === 'gift' ? 'self' : 'gift';
        // …and, after a finder, a link to the full quiz / gift finder on the Discover page.
        const page = state.lastFlow && { label: state.lastFlow === 'gift' ? t.giftPage : t.quiz, href: 'discover.html#' + (state.lastFlow === 'gift' ? 'gift' : 'quiz') };
        options([
          ...qr.map(q => ({ label: q, onPick: () => ask(q) })),
          { label: t.menu[other], onPick: () => startFlow(other, t.menu[other]) },
          page,
        ].filter(Boolean));
      }
    }
    log.scrollTop = log.scrollHeight;
  }

  // ── Finder flow ──
  function question(kind, key) {
    const s = STEPS[key];
    const q = kind === 'self' && s.self ? s.self : s;
    return q[state.lang];
  }
  function startFlow(kind, label) {
    if (busy) return;
    state.flow = { kind, step: 0, answers: {} };
    state.lastFlow = kind;
    state.prefs = null; // a new finder replaces the previous answers
    state.messages.push({ role: 'user', content: label, local: true });
    state.messages.push({ role: 'assistant', content: question(kind, FLOWS[kind][0]), local: true });
    save(); render();
  }
  function pick(value, label) {
    const f = state.flow;
    if (!f || busy) return;
    const steps = FLOWS[f.kind];
    f.answers[steps[f.step]] = value;
    state.messages.push({ role: 'user', content: label, local: true });
    f.step++;
    if (f.step < steps.length) {
      state.messages.push({ role: 'assistant', content: question(f.kind, steps[f.step]), local: true });
      save(); render();
    } else {
      state.flow = null;
      // Sent with every later message too, so follow-ups keep the same gender and budget.
      state.prefs = { gender: f.answers.gender || f.answers.for || null, budget: f.answers.budget || null };
      ask(summary(f.kind, f.answers), '');  // hidden: the answers are already on screen
    }
  }

  // ── Talking to the AI ──
  async function ask(text, shown) {
    text = text.trim();
    if (!text || busy) return;
    // Typing mid-finder: keep what they've answered so far as context.
    if (state.flow && shown === undefined) {
      const f = state.flow; state.flow = null;
      state.messages.push({ role: 'user', content: summary(f.kind, f.answers, true) + '\n\n' + text, shown: text });
    } else {
      state.flow = null;
      state.messages.push(shown === undefined ? { role: 'user', content: text } : { role: 'user', content: text, shown });
    }
    busy = true; sendBtn.disabled = true;
    save(); render();
    input.value = ''; autosize();

    const t = T[state.lang];
    const el = bubble('bot', '<span class="abs-chat-typing" aria-label="…"><i></i><i></i><i></i></span>');
    log.scrollTop = log.scrollHeight;
    // Render's free tier sleeps; tell people why the first reply is slow.
    const wakeTimer = setTimeout(() => el.insertAdjacentHTML('beforeend', `<div class="abs-chat-wake">${esc(t.wake)}</div>`), 6000);

    const myGen = gen;
    let reply = '', products = null, failed = null;
    controller = new AbortController();
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          lang: state.lang,
          prefs: state.prefs || null,
          messages: state.messages.filter(m => !m.local).map(({ role, content }) => ({ role, content })),
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        let msg = null;
        try { msg = (await res.json()).error; } catch (_) {}
        throw new Error(msg || 'HTTP ' + res.status);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(chunk)?.[1];
          const data = /^data: (.*)$/m.exec(chunk)?.[1];
          if (!ev || data == null) continue;
          const d = JSON.parse(data);
          if (ev === 'text') {
            clearTimeout(wakeTimer);
            reply += d.t;
            el.innerHTML = md(reply);
            log.scrollTop = log.scrollHeight;
          } else if (ev === 'products') products = d.products;
          else if (ev === 'error') failed = d.error;
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') failed = /^HTTP|fetch|network/i.test(err.message) ? null : err.message;
      if (!reply) failed = failed || t.fail;
    } finally {
      clearTimeout(wakeTimer);
      controller = null;
    }

    busy = false; sendBtn.disabled = false;
    if (myGen !== gen) return;
    if (reply) {
      state.messages.push({ role: 'assistant', content: reply, products });
      save(); render();
    } else {
      const lastUser = state.messages.pop(); // let them resend the same question
      save(); render();
      bubble('bot', esc(failed || t.fail), 'error');
      if (lastUser?.shown === '') {
        // A finished finder failed: offer a one-tap retry instead of a blank box.
        options([{ label: state.lang === 'ar' ? 'جرّب مرة تانية' : 'Try again', onPick: () => ask(lastUser.content, ''), primary: true }]);
      } else input.value = lastUser?.shown ?? text;
      log.scrollTop = log.scrollHeight;
    }
    if (state.open) input.focus({ preventScroll: true });
  }

  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 110) + 'px'; }

  function setOpen(open) {
    state.open = open; save();
    root.classList.toggle('abs-chat-open', open);
    launcher.setAttribute('aria-expanded', String(open));
    if (open) { setTimeout(() => input.focus({ preventScroll: true }), 50); log.scrollTop = log.scrollHeight; }
    else launcher.focus({ preventScroll: true });
  }

  // ── Events ──
  launcher.addEventListener('click', () => setOpen(true));
  $('.abs-chat-close').addEventListener('click', () => setOpen(false));
  $('.abs-chat-lang').addEventListener('click', () => { state.lang = state.lang === 'ar' ? 'en' : 'ar'; save(); applyLang(); });
  $('.abs-chat-reset').addEventListener('click', () => {
    gen++; controller?.abort(); busy = false; sendBtn.disabled = false;
    state.messages = []; state.flow = null; state.lastFlow = null; state.prefs = null; save(); render();
  });
  form.addEventListener('submit', e => { e.preventDefault(); ask(input.value); });
  input.addEventListener('input', autosize);
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(input.value); } });
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(false); });
  // Keep the "talk to a person" link in sync once settings.js loads the real number.
  window.addEventListener('load', () => { $('.abs-chat-foot a').href = waLink(); });
  // The saved WhatsApp number can arrive after load (the API may be waking up).
  document.addEventListener('settings:updated', () => { $('.abs-chat-foot a').href = waLink(); });

  applyLang();
  if (state.open) setOpen(true);
})();
