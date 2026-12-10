/**
 * AI shopping assistant — POST /api/chat
 *
 * Answers store questions (delivery, payment, returns, authenticity) and
 * recommends perfumes, in English or Arabic, grounded ONLY in this store's
 * own data: the product catalog + the "Store information" saved in the admin
 * dashboard (site_settings). Uses Claude through the Anthropic API.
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
 * Env:
 *   ANTHROPIC_API_KEY  from console.anthropic.com. Without it (or when the API
 *                      credits run out / Claude is down), the chat keeps working
 *                      in a simpler no-AI mode: see ../chatFallback.js
 *   CHAT_MODEL         optional — default claude-haiku-5-5 (fast + cheap)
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

// After a billing/auth error (e.g. credits used up) skip Claude for a while and
// answer straight from the backup, so customers don't wait on a failing call.
let aiPausedUntil = 0;
function pauseAI(err) {
  const st = err?.status;
  const billing = st === 401 || st === 403 || (st === 400 && /credit|billing|balance/i.test(err?.message || ''));
  const ms = billing ? 10 * 60 * 1000 : (st === 429 || st === 529 || st >= 500) ? 60 * 1000 : 0;
  if (ms) aiPausedUntil = Date.now() + ms;
  if (billing) console.error('chat: Claude API refused the request (check API credits / key). Using backup answers for 10 minutes.');
}

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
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
    const text = fallbackReply(messages, kb, lang);
    send('text', { t: text });
    sendProducts(text);
    send('done', {});
  };
  const sendProducts = (text) => {
    const ids = [...new Set([...text.matchAll(/\[\[([^\]\s]+)\]\]/g)].map(m => m[1]))];
    const products = ids.map(id => kb.byId.get(id)).filter(Boolean).slice(0, 4).map(p => ({
      id: p.id, name: p.name, brand_name: p.brand_name, gender: p.gender,
      price_cents: p.price_cents, sale_price_cents: p.sale_price_cents,
      in_stock: p.in_stock, image_url: p.image_url,
    }));
    if (products.length) send('products', { products });
  };

  const anthropic = getClient();
  if (!anthropic || Date.now() < aiPausedUntil) {
    sendFallback();
    return res.end();
  }

  const stream = anthropic.messages.stream({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: [
      { type: 'text', text: RULES },
      // The catalog is identical across chats, so it's cached: later messages
      // re-read it at ~10% of the normal input price.
      { type: 'text', text: kb.text, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: `The website is currently shown in ${lang === 'ar' ? 'Arabic' : 'English'}; if unsure which language to use, use that one.` },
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
      pauseAI(err);
      // Nothing streamed yet (credits out, API down, network…) → answer with the backup instead.
      if (!full) sendFallback();
      else send('error', { error: 'The reply was cut off. Please try again.' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

module.exports = router;
