/**
 * AI shopping assistant — POST /api/chat
 *
 * Answers store questions (delivery, payment, returns, authenticity) and
 * recommends perfumes, in English or Arabic, grounded ONLY in this store's
 * own data: the product catalog + the "Store information" saved in the admin
 * dashboard (site_settings). Uses Google Gemini or Claude (see Env below).
 *
 * The reply is streamed back as Server-Sent Events so the widget can type it
 * out live:
 *   event: text      data: {"t":"...chunk..."}
 *   event: products  data: {"products":[{id,name,brand_name,price_cents,...}]}
 *   event: done      data: {}
 *   event: error     data: {"error":"..."}
 *
 * The model marks every perfume it recommends as [[product-id]]. The server
 * checks those ids against the real catalog and sends the matching product
 * cards; unknown ids are simply dropped, so it can never link a fake product.
 *
 * Env (pick the AI with CHAT_PROVIDER; without a usable key the chat keeps
 * working in a simpler no-AI mode: see ../chatFallback.js):
 *   CHAT_PROVIDER      'gemini' or 'claude'. Optional — if not set, uses Claude
 *                      when ANTHROPIC_API_KEY is set, otherwise Gemini when
 *                      GEMINI_API_KEY is set, otherwise the no-AI mode.
 *   GEMINI_API_KEY     from aistudio.google.com (has a free tier)
 *   GEMINI_MODEL       optional — default gemini-3.5-flash-lite
 *   ANTHROPIC_API_KEY  from platform.claude.com (paid API credits)
 *   CHAT_MODEL         optional Claude model — default claude-haiku-5-5
 *   CHAT_MAX_TOKENS    optional — default 700
 */
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const { pool, schemaReady } = require('../db');
const { withImageUrls, imageCols } = require('../imageUrls');
const { fallbackReply } = require('../chatFallback');

const router = express.Router();

const MODEL = process.env.CHAT_MODEL || 'claude-haiku-5-5';
const MAX_TOKENS = Number(process.env.CHAT_MAX_TOKENS) || 700;
const MAX_HISTORY = 12;        // messages kept per request (6 back-and-forths)
const MAX_MSG_CHARS = 1000;    // per user message
const CACHE_MS = 5 * 60 * 1000;

// After a billing/auth/quota error (e.g. credits used up, free daily limit reached)
// skip the AI for a while and answer straight from the backup, so customers don't
// wait on a failing call.
let aiPausedUntil = 0;
function pauseAI(err, provider) {
  const st = err?.status;
  const text = err?.message || '';
  const billing = st === 401 || st === 403
    || (st === 400 && /credit|billing|balance|api key not valid|API_KEY_INVALID/i.test(text))
    || (st === 429 && /quota|per day|daily/i.test(text));           // Gemini free daily limit
  const ms = billing ? 10 * 60 * 1000 : (st === 429 || st === 529 || st >= 500) ? 60 * 1000 : 0;
  if (ms) aiPausedUntil = Date.now() + ms;
  if (billing) {
    console.error(provider === 'gemini'
      ? 'chat: Gemini API refused the request (check GEMINI_API_KEY / free-tier quota). Using backup answers for 10 minutes.'
      : 'chat: Claude API refused the request (check API credits / key). Using backup answers for 10 minutes.');
  }
}

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

// Which AI answers: CHAT_PROVIDER if set, else whichever key exists (Claude first).
function chatProvider() {
  const want = String(process.env.CHAT_PROVIDER || '').toLowerCase();
  if (want === 'gemini') return process.env.GEMINI_API_KEY ? 'gemini' : null;
  if (want === 'claude') return process.env.ANTHROPIC_API_KEY ? 'claude' : null;
  if (process.env.ANTHROPIC_API_KEY) return 'claude';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

/* ── Google Gemini (REST + Server-Sent Events, no extra package) ──
   Streams the reply and calls onText(chunk) for each piece. Throws an Error with
   .status set (like the Anthropic SDK does), so pauseAI() treats both the same. */
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_BASE = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');

async function streamGemini({ system, messages, onText, signal }) {
  const generationConfig = { maxOutputTokens: MAX_TOKENS, temperature: 0.6 };
  // 2.5 Flash "thinks" by default, which delays the first words and uses up the
  // reply length; a shop assistant doesn't need it.
  if (/2\.5-flash/.test(GEMINI_MODEL)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(GEMINI_MODEL)}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig,
    }),
    signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let msg = body;
    try { msg = JSON.parse(body).error?.message || body; } catch { /* not JSON */ }
    const err = new Error(`Gemini ${res.status}: ${String(msg).slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  const decoder = new TextDecoder();
  let buf = '';
  let blocked = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true }).replace(/\r/g, ''); // events may end in \r\n\r\n
    let i;
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const event = buf.slice(0, i); buf = buf.slice(i + 2);
      for (const line of event.split('\n')) {
        if (!line.startsWith('data:')) continue;
        let data;
        try { data = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (data.promptFeedback?.blockReason) blocked = data.promptFeedback.blockReason;
        const parts = data.candidates?.[0]?.content?.parts || [];
        const text = parts.map(p => (p.thought ? '' : p.text || '')).join('');
        if (text) onText(text);
      }
    }
  }
  if (blocked) {
    const err = new Error(`Gemini blocked the request (${blocked})`);
    err.status = 400;
    throw err;
  }
}

// ── Store knowledge (cached for 5 minutes so chats don't hammer Postgres) ──
let knowledge = null;      // { text, byId, at }
let loading = null;

function money(cents) {
  return cents == null ? '' : '$' + (cents / 100).toFixed(2).replace(/\.00$/, '');
}
function clean(s, max = 160) {
  return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

async function loadKnowledge(req) {
  if (knowledge && Date.now() - knowledge.at < CACHE_MS) return knowledge;
  if (loading) return loading;
  loading = (async () => {
    await schemaReady();
    const [prods, settings] = await Promise.all([
      pool.query(
        `SELECT p.id, p.name, p.gender, p.notes, p.short_desc, p.price_cents, p.sale_price_cents,
                p.intensity, p.in_stock, p.is_featured, p.inspired_by, p.family, p.occasions, p.seasons,
                ${imageCols('p.image_url', 'image')}, b.name AS brand_name
         FROM products p LEFT JOIN brands b ON b.id = p.brand_id
         ORDER BY p.in_stock DESC, p.is_featured DESC, p.name`
      ),
      pool.query("SELECT * FROM site_settings WHERE id = 'main'"),
    ]);

    const rows = withImageUrls(prods.rows, req);
    const byId = new Map(rows.map(p => [p.id, p]));
    // Ids end in a unique code ("khamrah-mubsiwqc"). Smaller models sometimes write only
    // that code ([[mubsiwqc]]), so map it back too. Codes shared by two products are skipped.
    for (const p of rows) {
      const code = /-([a-z0-9]{6,})$/i.exec(p.id)?.[1];
      if (!code || byId.has(code)) continue;
      byId.set(code, rows.filter(q => q.id.endsWith('-' + code)).length === 1 ? p : null);
    }

    // One compact line per perfume — keeps ~300 products around 15k tokens.
    const lines = rows.map(p => {
      const onSale = p.sale_price_cents != null && p.sale_price_cents < p.price_cents;
      const price = onSale ? `${money(p.sale_price_cents)} (SALE, was ${money(p.price_cents)})` : money(p.price_cents);
      const notes = (Array.isArray(p.notes) ? p.notes.join(', ') : String(p.notes || ''))
        .replace(/\b(top|heart|middle|base)\s+notes?\s*:\s*/gi, '');
      return [
        `[[${p.id}]] ${p.name}`,
        p.brand_name,
        p.gender,
        price,
        p.in_stock ? null : 'OUT OF STOCK',
        p.intensity && `intensity: ${p.intensity}`,
        p.inspired_by && `inspired by ${p.inspired_by}`,
        p.family && `family: ${p.family}`,
        p.occasions?.length && `for: ${p.occasions.join('/')}`,
        p.seasons?.length && `seasons: ${p.seasons.join('/')}`,
        notes && `notes: ${clean(notes, 140)}`,
        p.short_desc && clean(p.short_desc, 90),
      ].filter(Boolean).join(' | ');
    });

    const s = settings.rows[0] || {};
    const info = [
      ['Delivery', s.delivery_info],
      ['Payment', s.payment_info],
      ['Returns & exchanges', s.returns_info],
      ['Return window', s.return_days != null && `${s.return_days} days`],
      // Gift options at checkout (js/orders.js): recipient details, card message, wrapping.
      ['Gift orders', 'At checkout, tick "This order is a gift" to send it straight to the person receiving it (add their name and phone), '
        + 'add an optional gift message we print on a card (up to 300 characters), and choose gift wrapping '
        + (Number(s.gift_wrap_cents) > 0 ? `(+${money(Number(s.gift_wrap_cents))})` : '(free)') + '.'],
      ['Discover page', 'discover.html has a Signature Scent Quiz, "Match a perfume I love" (find similar perfumes to one they already like) and a Gift Finder.'],
      ['Authenticity', s.authenticity_info],
      ['WhatsApp', s.whatsapp_number && `+${String(s.whatsapp_number).replace(/\D/g, '')}`],
      ['Email', s.email],
      ['Instagram', s.instagram_url],
    ].filter(([, v]) => v).map(([k, v]) => `${k}: ${clean(v, 2000)}`).join('\n');

    const text =
      `STORE INFORMATION\n${info || '(none saved yet)'}\n\n` +
      `PERFUME CATALOG (${rows.length} items; prices in USD)\n${lines.join('\n')}`;

    knowledge = { text, byId, rows, settings: s, at: Date.now() };
    return knowledge;
  })().finally(() => { loading = null; });
  return loading;
}

const RULES = `You are the shopping assistant on the Abs Fragrances website (abs-fragrances.com), a perfume shop based in Lebanon selling original Arabic and international perfumes.

How to behave:
- Reply in the customer's language. If they write in Arabic, Lebanese dialect or Arabizi (e.g. "badde 3otr"), reply in Arabic script, in a friendly Lebanese-leaning tone. Otherwise reply in English.
- Keep replies short and warm: 2–5 sentences, or a short list (plus the follow-up line described below). No long essays.
- Only use the STORE INFORMATION and PERFUME CATALOG below. Never invent perfumes, prices, stock, discounts, delivery times or policies.
- If the answer isn't in the store information (e.g. an order's status, a custom request, a complaint), say so briefly and suggest they message the team on WhatsApp or use the Track Order page for orders.

Recommending perfumes:
- If the request is vague, ask ONE quick question (who it's for, scent they like — fresh, sweet, woody, oud… — budget, or occasion), or suggest 2–3 options right away if you have enough to go on.
- Recommend at most 3 perfumes at a time. Prefer in-stock items; never recommend an OUT OF STOCK one unless asked about it.
- Every time you recommend a specific perfume, write its name followed immediately by its id tag exactly as in the catalog, e.g. "9PM Night Out [[9pm-night-out-muem0mna]]". The website turns these tags into product cards, so copy ids exactly and never make one up.
- Give one short reason per pick (notes, vibe, occasion) and its price.
- Use simple formatting only: **bold** and "- " bullet lists. No headings, no links, no tables.

Guided finders:
- Messages starting with [Gift finder] or [Perfume finder] come from the website's step-by-step finder buttons; the customer's answers follow. Don't ask those questions again — go straight to 3 picks that match.
- Respect the budget strictly (use the sale price if there is one). If nothing fits perfectly, say so and give the closest options.
- If the scent is "not sure", choose popular, easy-to-love perfumes.

Gifts:
- Favour safe, widely-loved scents over very niche or very heavy ones, unless they asked for oud or strong scents.
- If a gift set or collection in the catalog fits the person and budget, include it as one of the picks.
- For each pick, say in a few words why it makes a good gift for them.
- After gift picks, mention once and briefly that they can tick "This order is a gift" at checkout for a card message and gift wrapping (say if wrapping is free or its price).
- If someone is unsure about a gift's scent, you may mention the store's return/exchange policy, but only as written in the store information.
- If someone already loves a perfume (theirs or the recipient's), recommend similar ones from the catalog by notes; "inspired by" matches are great here.

Follow-up buttons:
- End EVERY reply with one last line of 2–4 short options the customer can tap next, written in the customer's language, in exactly this form:
<<Option one|Option two|Option three>>
- Keep each option under 5 words, written as the customer would say it, e.g. <<Something cheaper|More like the first one|Show gift sets>> or after a question <<Fresh|Sweet|Woody>>.
- Never put anything after that line.`;

// ── Finder answers (sent with every message, so they still count after the finder
// message itself has dropped out of the 12-message history) ──
// Values are the fixed English option values from js/chat.js; anything else is ignored.
const PREF_GENDER = {
  "men's perfumes": 'Men', 'a man': 'Men',
  "women's perfumes": 'Women', 'a woman': 'Women',
  'unisex perfumes': 'Unisex',
};
const PREF_BUDGET = {
  'under $25': [null, 2500], '$25 to $40': [2500, 4000], '$40 or more': [4000, null],
};
const PREF_LABEL = { Men: "men's perfumes", Women: "women's perfumes", Unisex: 'unisex perfumes' };
const MAX_SHORTLIST = 60;

function readPrefs(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const gender = PREF_GENDER[raw.gender] || null;
  const budget = PREF_BUDGET[raw.budget] || null;
  return gender || budget ? { gender, budget } : null;
}
const priceOf = p => (p.sale_price_cents != null && p.sale_price_cents < p.price_cents ? p.sale_price_cents : p.price_cents);
// Same rule as chatFallback.js: the name wins when it disagrees with a loosely set gender.
const genderOf = p => (/\b(women|woman|femme|for her|pour femme|lady|ladies)\b/i.test(p.name) ? 'Women'
  : /\b(men|homme|for him|pour homme)\b/i.test(p.name) ? 'Men' : p.gender);

function matches(p, prefs) {
  if (!p.in_stock) return false;
  const price = priceOf(p);
  if (prefs.budget?.[0] != null && price < prefs.budget[0]) return false;
  if (prefs.budget?.[1] != null && price > prefs.budget[1]) return false;
  return !prefs.gender || genderOf(p) === prefs.gender;
}

// System-prompt block: the answers plus the perfumes that fit them.
function prefsBlock(prefs, kb) {
  const said = [
    prefs.gender && `wants ${PREF_LABEL[prefs.gender]}`,
    prefs.budget && `budget ${prefs.budget[0] == null ? `up to ${money(prefs.budget[1])}`
      : prefs.budget[1] == null ? `${money(prefs.budget[0])} or more` : `${money(prefs.budget[0])}–${money(prefs.budget[1])}`}`,
  ].filter(Boolean).join(', ');
  const fit = kb.rows.filter(p => matches(p, prefs));
  const head = `CUSTOMER'S FINDER ANSWERS: ${said}.\n`
    + 'Keep applying these for the WHOLE conversation, including follow-ups like "something cheaper" or "more like this". '
    + 'Only drop one if the customer clearly asks for something different (e.g. names another budget or says it is for someone else).\n';
  if (!fit.length) {
    return head + 'No in-stock perfume matches all of these answers. Say so honestly, then offer the closest options from the catalog.';
  }
  const list = fit.slice(0, MAX_SHORTLIST).map(p => `[[${p.id}]] ${p.name} — ${money(priceOf(p))}`).join('\n');
  return head + `PERFUMES THAT MATCH (${fit.length}${fit.length > MAX_SHORTLIST ? `, first ${MAX_SHORTLIST} shown` : ''}). `
    + 'While the answers above apply, recommend ONLY perfumes from this list (use the catalog for their notes):\n' + list;
}

// ── Route ──
router.post('/', async (req, res) => {
  // Validate history: [{ role: 'user'|'assistant', content: string }], must end with user.
  const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const messages = raw
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_HISTORY)
    .map(m => ({ role: m.role, content: m.content.trim().slice(0, MAX_MSG_CHARS) }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    return res.status(400).json({ error: 'Send at least one user message.' });
  }
  const lang = req.body?.lang === 'ar' ? 'ar' : 'en';
  const prefs = readPrefs(req.body?.prefs);

  let kb;
  try {
    kb = await loadKnowledge(req);
  } catch (err) {
    console.error('chat: failed to load store data', err);
    return res.status(500).json({ error: 'Could not load the catalog. Please try again.' });
  }

  // SSE headers. no-transform + flush() stop the compression middleware from buffering.
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
    Connection: 'keep-alive',
  });
  res.flushHeaders?.();
  const send = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.flush?.();
  };

  // Sends a complete no-AI answer in the same event format.
  const sendFallback = () => {
    const text = fallbackReply(messages, kb, lang, prefs);
    send('text', { t: text });
    sendProducts(text);
    send('done', {});
  };
  const sendProducts = (text) => {
    const ids = [...new Set([...text.matchAll(/\[\[([^\]\s]+)\]\]/g)].map(m => m[1]))];
    const products = [...new Set(ids.map(id => kb.byId.get(id)).filter(Boolean))].slice(0, 4).map(p => ({
      id: p.id, name: p.name, brand_name: p.brand_name, gender: p.gender,
      price_cents: p.price_cents, sale_price_cents: p.sale_price_cents,
      in_stock: p.in_stock, image_url: p.image_url,
    }));
    if (products.length) send('products', { products });
  };

  const provider = chatProvider();
  if (!provider || Date.now() < aiPausedUntil) {
    sendFallback();
    return res.end();
  }
  const langLine = `The website is currently shown in ${lang === 'ar' ? 'Arabic' : 'English'}; if unsure which language to use, use that one.`
    + (prefs ? '\n\n' + prefsBlock(prefs, kb) : '');

  if (provider === 'gemini') {
    const ctrl = new AbortController();
    let closedG = false;
    res.on('close', () => { if (!res.writableEnded) { closedG = true; ctrl.abort(); } });
    let fullG = '';
    try {
      await streamGemini({
        system: `${RULES}\n\n${kb.text}\n\n${langLine}`,
        messages,
        onText: t => { fullG += t; send('text', { t }); },
        signal: ctrl.signal,
      });
      if (!fullG) sendFallback();           // empty answer → backup instead of a blank bubble
      else { sendProducts(fullG); send('done', {}); }
    } catch (err) {
      if (!closedG) {
        console.error('chat: model error', err?.status, err?.message);
        pauseAI(err, 'gemini');
        if (!fullG) sendFallback();
        else send('error', { error: 'The reply was cut off. Please try again.' });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
    return;
  }

  const anthropic = getClient();
  const stream = anthropic.messages.stream({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: [
      { type: 'text', text: RULES },
      // The catalog is identical across chats, so it's cached: later messages
      // re-read it at ~10% of the normal input price.
      { type: 'text', text: kb.text, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: langLine },
    ],
    messages,
  });

  let closed = false;
  res.on('close', () => { if (!res.writableEnded) { closed = true; stream.abort(); } });

  let full = '';
  stream.on('text', t => { full += t; send('text', { t }); });

  try {
    await stream.finalMessage();
    sendProducts(full);
    send('done', {});
  } catch (err) {
    if (!closed) {
      console.error('chat: model error', err?.status, err?.message);
      pauseAI(err, 'claude');
      // Nothing streamed yet (credits out, API down, network…) → answer with the backup instead.
      if (!full) sendFallback();
      else send('error', { error: 'The reply was cut off. Please try again.' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

module.exports = router;
