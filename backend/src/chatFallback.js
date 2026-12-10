/**
 * Backup brain for the chat assistant — no AI, no cost, always available.
 *
 * Used by chat.routes.js whenever Claude can't answer: no API key set, API
 * credits used up, Anthropic busy/down, or a network error. It answers from the
 * same store data with simple rules:
 *   - Finder results ([Gift finder] / [Perfume finder] messages): scores every
 *     in-stock perfume on gender, scent notes, occasion and budget → top 3.
 *   - Store questions (delivery, payment, returns, gifts, authenticity, orders,
 *     contact) → the matching Store information text from the admin dashboard.
 *   - Anything else → searches names, brands, "inspired by" and notes.
 * Replies use the same format as the AI ([[product-id]] tags, <<quick|replies>>),
 * so the widget shows them exactly the same way.
 */

const SCENTS = {
  fresh: ['citrus', 'bergamot', 'lemon', 'lime', 'grapefruit', 'mandarin', 'orange', 'aquatic', 'marine', 'sea', 'ocean', 'mint',
    'lavender', 'green', 'fresh', 'cucumber', 'neroli', 'ginger', 'tea', 'aldehyde', 'ozonic', 'water'],
  sweet: ['vanilla', 'amber', 'caramel', 'tonka', 'praline', 'honey', 'sweet', 'gourmand', 'chocolate', 'coconut', 'sugar',
    'benzoin', 'cotton candy', 'toffee', 'cacao', 'almond', 'coffee', 'fruity', 'peach', 'berr', 'pear', 'apple'],
  floral: ['rose', 'jasmine', 'floral', 'flower', 'peony', 'lily', 'orange blossom', 'tuberose', 'iris', 'violet', 'gardenia',
    'magnolia', 'freesia', 'ylang', 'orchid', 'lotus', 'neroli'],
  woody: ['oud', 'wood', 'cedar', 'sandal', 'vetiver', 'patchouli', 'agarwood', 'leather', 'smok', 'incense', 'tobacco',
    'saffron', 'musk', 'spice', 'pepper', 'cinnamon', 'cardamom', 'birch', 'resin'],
};
// Free-text words (English + Arabic) that point to a scent style.
const SCENT_WORDS = {
  fresh: ['fresh', 'clean', 'citrus', 'light', 'summer', 'aquatic', 'منعش', 'نظيف', 'خفيف', 'صيفي', 'حمضيات'],
  sweet: ['sweet', 'vanilla', 'warm', 'gourmand', 'caramel', 'حلو', 'فانيلا', 'دافي', 'سكري'],
  floral: ['floral', 'flower', 'rose', 'jasmine', 'ورد', 'زهري', 'ياسمين'],
  woody: ['woody', 'oud', 'wood', 'smoky', 'leather', 'musk', 'عود', 'خشب', 'خشبي', 'مسك', 'بخور'],
};

const has = (text, words) => words.some(w => text.includes(w));
const money = c => '$' + (c / 100).toFixed(2).replace(/\.00$/, '');
const priceOf = p => (p.sale_price_cents != null && p.sale_price_cents < p.price_cents ? p.sale_price_cents : p.price_cents);
const notesText = p => (Array.isArray(p.notes) ? p.notes.join(', ') : String(p.notes || ''));
const haystack = p => [notesText(p), p.family, p.short_desc, p.name].filter(Boolean).join(' ').toLowerCase();

function topNotes(p, n = 3) {
  return notesText(p)
    .replace(/\b(top|heart|middle|base)(\s+notes?)?\s*[:\t]\s*/gi, ',')
    .split(/[,;|]/).map(s => s.trim()).filter(s => s && s.length < 30).slice(0, n).join(', ');
}

// Reads what the customer wants from the finder summary or from free text.
function readWishes(text) {
  const t = text.toLowerCase();
  const w = { gender: null, scents: [], budgetMax: null, budgetMin: null, evening: false, daily: false, gift: false };

  if (/\b(a woman|women'?s|for her|her\b|wife|mom|mother|sister|girlfriend|lady)/.test(t) || has(t, ['إلها', 'نسائي', 'لإلها', 'مرتي', 'أمي', 'اختي', 'أختي', 'لإختي'])) w.gender = 'Women';
  if (/\b(a man|men'?s|for him|him\b|husband|dad|father|brother|boyfriend)/.test(t) || has(t, ['إلو', 'رجالي', 'لإلو', 'زوجي', 'بيي', 'خيي'])) w.gender = w.gender ? null : 'Men';
  if (/\bunisex\b/.test(t) || has(t, ['للجنسين'])) w.gender = 'Unisex';

  for (const [k, words] of Object.entries(SCENT_WORDS)) if (has(t, words)) w.scents.push(k);
  if (/not sure|crowd-pleasers/.test(t)) w.scents = [];

  // Finder budgets first, then free text like "under $50" / "less than 40" / "أقل من 30".
  if (/under \$25/.test(t)) w.budgetMax = 2500;
  else if (/\$25 to \$40/.test(t)) { w.budgetMin = 2500; w.budgetMax = 4000; }
  else if (/\$40 or more/.test(t)) w.budgetMin = 4000;
  else {
    const m = /(?:under|below|less than|max(?:imum)?|up to|budget(?: is|:)?|أقل من|أقل|حدود|ب)\s*\$?\s*(\d{2,3})/.exec(t)
      || /\$\s*(\d{2,3})|(\d{2,3})\s*(?:\$|dollars?|دولار)/.exec(t);
    if (m) w.budgetMax = Number(m[1] || m[2]) * 100;
  }

  w.evening = /evening|night|special occasion|anniversary|سهر|مناسب/.test(t);
  w.daily = /every ?day|work|office|daily|يوم|شغل/.test(t);
  w.gift = /gift finder|gift|present/.test(t) || has(t, ['هدية', 'هدايا']);
  return w;
}

function rank(rows, w, query = '') {
  const q = query.toLowerCase();
  const words = q.split(/[^\p{L}\p{N}]+/u).filter(x => x.length >= 3 && !STOP.has(x));
  const scored = [];
  for (const p of rows) {
    if (!p.in_stock) continue;
    const price = priceOf(p);
    if (w.budgetMax && price > w.budgetMax) continue;
    if (w.budgetMin && price < w.budgetMin) continue;
    // The name wins when it disagrees with the gender field (some products are tagged loosely).
    const nameFor = /\b(women|woman|femme|for her|pour femme|lady|ladies)\b/i.test(p.name) ? 'Women'
      : /\b(men|homme|for him|pour homme)\b/i.test(p.name) ? 'Men' : null;
    const g = nameFor || p.gender;
    if (w.gender === 'Women' && g === 'Men') continue;
    if (w.gender === 'Men' && g === 'Women') continue;

    let score = 0;
    if (w.gender && g === w.gender) score += 3;
    else if (w.gender && g === 'Unisex') score += 1.5;
    const h = haystack(p);
    let scentHits = 0;
    for (const s of w.scents) scentHits += Math.min(3, SCENTS[s].filter(k => h.includes(k)).length);
    score += scentHits * 1.5;
    if (w.scents.length && !scentHits) score -= 1; // asked for a scent style, this one shows no sign of it
    const strong = /strong|intense|heavy/i.test(p.intensity || '');
    if (w.evening && strong) score += 1;
    if (w.daily && !strong) score += 1;
    if (w.gift && /gift|set|collection/i.test(p.name)) score += 1.5;
    // Free-text search: names, brands and "inspired by" count most.
    const named = [p.name, p.brand_name, p.inspired_by].filter(Boolean).join(' ').toLowerCase();
    for (const x of words) { if (named.includes(x)) score += 4; else if (h.includes(x)) score += 1; }
    if (p.is_featured) score += 0.5;
    scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.p.is_featured === true) - (a.p.is_featured === true) || priceOf(b.p) - priceOf(a.p));
  // A name search ("khamrah") should only list real matches, not filler.
  if (words.length && scored[0] && scored[0].score >= 4) return scored.filter(x => x.score >= Math.max(4, scored[0].score * 0.5));
  return scored;
}
const STOP = new Set(['the', 'and', 'for', 'with', 'want', 'need', 'perfume', 'perfumes', 'scent', 'scents', 'like', 'something',
  'please', 'suggest', 'best', 'matches', 'buy', 'gift', 'finder', 'find', 'myself', 'wear', 'they', 'budget', 'occasion',
  'its', "it's", 'woman', 'man', 'women', 'men', 'unisex', 'fixed', 'reply', 'arabic', 'answers', 'far', 'have', 'you',
  'عطر', 'بدي', 'شي', 'ريحة', 'هدية', 'عندكن', 'بدّي']);

function pickList(list, ar) {
  return list.map(({ p }) => {
    const sale = priceOf(p) < p.price_cents;
    const price = sale ? `${money(priceOf(p))} (${ar ? 'بدل' : 'was'} ${money(p.price_cents)})` : money(p.price_cents);
    const notes = topNotes(p);
    return `- **${p.name}** [[${p.id}]] — ${price}${notes ? ` · ${notes}` : ''}`;
  }).join('\n');
}

/**
 * @param {Array} messages  validated chat history (last one is the user's)
 * @param {{rows: Array, settings: object}} kb
 * @param {'en'|'ar'} lang
 * @param {{gender: string|null, budget: [number|null, number|null]|null}|null} [prefs]
 *   finder answers that still apply (see chat.routes.js); used when this message doesn't say otherwise
 * @returns {string} reply text in the assistant's format
 */
function fallbackReply(messages, kb, lang, prefs = null) {
  const last = messages[messages.length - 1].content;
  const t = last.toLowerCase();
  const ar = lang === 'ar' || /[؀-ۿ]/.test(last) || /reply in arabic/i.test(last);
  const s = kb.settings || {};
  const wa = s.whatsapp_number ? '+' + String(s.whatsapp_number).replace(/\D/g, '') : null;
  const qrInfo = ar ? '<<التوصيل والدفع|تواصل مع شخص>>' : '<<Delivery & payment|Talk to a person>>';
  const human = ar
    ? `بتقدر تحكي مع فريقنا مباشرة على واتساب${wa ? ` (${wa})` : ''} — بيردّوا عليك بأسرع وقت.`
    : `You can chat with our team directly on WhatsApp${wa ? ` (${wa})` : ''} — they'll get back to you as soon as possible.`;

  const finder = /^\[(gift|perfume) finder\]/i.exec(last);

  // ── 1. Store questions ──
  if (!finder) {
    const info = [];
    if (/deliver|shipping|\bship\b|arrive|توصيل|ديليفري|شحن/.test(t)) info.push(s.delivery_info);
    if (/\bpay|cash|whish|\bcard|visa|دفع|كاش|ويش/.test(t)) info.push(s.payment_info);
    if (/return|exchange|refund|إرجاع|ارجاع|تبديل|رجّع|رجع/.test(t)) {
      info.push(s.returns_info);
      if (s.return_days != null) info.push(ar ? `مدة الإرجاع: ${s.return_days} أيام.` : `Return window: ${s.return_days} days.`);
    }
    if (/original|authentic|fake|\breal\b|أصلي|اصلي|تقليد/.test(t)) info.push(s.authenticity_info);
    if (/wrap|gift card|card message|gift message|تغليف|كرت|بطاقة/.test(t) || (/gift|هدية/.test(t) && /checkout|order|send|deliver|طلب|بعت/.test(t))) {
      const wrap = Number(s.gift_wrap_cents) > 0 ? money(Number(s.gift_wrap_cents)) : null;
      info.push(ar
        ? `عند الدفع، علّم على "This order is a gift" لتبعتها مباشرة للشخص (اسمه ورقمه)، وزيد رسالة منطبعها على كرت، واختار التغليف${wrap ? ` (+${wrap})` : ' (مجاني)'}.`
        : `At checkout, tick "This order is a gift" to send it straight to them (add their name and phone), add a message we print on a card, and choose gift wrapping${wrap ? ` (+${wrap})` : ' (free)'}.`);
    }
    const parts = info.filter(Boolean);
    if (parts.length) return parts.join('\n\n') + '\n' + qrInfo;

    if (/track|my order|order status|where is|تتبع|طلبي|وين الطلب/.test(t)) {
      return (ar
        ? 'بتقدر تتبّع طلبك من صفحة "Track Order" برقم الطلب ورقم تلفونك. إذا في مشكلة، فريقنا جاهز يساعدك.\n'
        : 'You can follow your order on the Track Order page with your order number and phone number. If something looks wrong, our team can help.\n')
        + (ar ? '<<تواصل مع شخص>>' : '<<Talk to a person>>');
    }
    if (/human|person|someone|agent|whatsapp|call|contact|phone|شخص|حدا|واتساب|اتصل|رقم/.test(t)) return human + '\n' + qrInfo;
    if (/^(hi|hello|hey|salam|marhaba|good (morning|evening))\b|^(مرحبا|أهلا|اهلا|سلام|هاي)/.test(t)) {
      return (ar ? 'أهلا وسهلا! 👋 بدك تدوّر على هدية، ولا على عطر إلك؟' : 'Hi there! 👋 Are you looking for a gift, or a perfume for yourself?')
        + '\n' + qrInfo;
    }
  }

  // ── 2. Recommendations ──
  const w = readWishes(last);
  if (prefs) {
    if (!w.gender && prefs.gender) w.gender = prefs.gender;
    if (!w.budgetMax && !w.budgetMin && prefs.budget) [w.budgetMin, w.budgetMax] = prefs.budget;
  }
  let ranked = rank(kb.rows, w, finder ? '' : last);
  let relaxed = false;
  if (ranked.length < 3 && (w.budgetMax || w.budgetMin)) {
    // Nothing (or too little) in budget: show the closest prices instead.
    const target = w.budgetMax || w.budgetMin;
    ranked = rank(kb.rows, { ...w, budgetMax: null, budgetMin: null }, finder ? '' : last)
      .sort((a, b) => Math.abs(priceOf(a.p) - target) - Math.abs(priceOf(b.p) - target));
    relaxed = true;
  }
  const asked = finder ? [] : last.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(x => x.length >= 4 && !STOP.has(x));
  const looksLikeName = !finder && /like|similar|متل|مثل|inspired|dupe/.test(t);
  if (looksLikeName && !(ranked[0] && ranked[0].score >= 4)) {
    return (ar
      ? 'ما لقيت هالعطر بالكتالوج عنّا 🙏 قلّي شو بتحب فيه (منعش، حلو، ورد، عود) ومنلاقيلك شي قريب منه، أو اسأل فريقنا على واتساب.'
      : "I couldn't find that one in our catalog 🙏 Tell me what you like about it (fresh, sweet, floral, oud…) and I'll find something close, or ask our team on WhatsApp.")
      + '\n' + (ar ? '<<منعش|حلو|عود|تواصل مع شخص>>' : '<<Fresh|Sweet|Oud|Talk to a person>>');
  }
  const meaningful = finder || w.gender || w.scents.length || w.budgetMax || w.budgetMin || w.gift || (ranked[0] && ranked[0].score >= 4);
  if (!meaningful || !ranked.length) {
    return (ar
      ? 'ما فهمت تماماً شو بدك 😊 جرّب "دوّر على هدية" أو "لاقيلي عطري" من الأزرار، أو اكتبلي اسم عطر، نوع ريحة (منعش، حلو، ورد، عود) أو ميزانيتك.'
      : "I'm not quite sure what you're after 😊 Try the gift or perfume finder buttons, or tell me a perfume name, a scent you like (fresh, sweet, floral, oud) or your budget.")
      + '\n' + qrInfo;
  }

  const top = ranked.slice(0, 3);
  const isGift = w.gift || (finder && finder[1].toLowerCase() === 'gift');
  let intro = ar
    ? (isGift ? 'هيدي أحلى اختيارات للهدية:' : 'هيدي أفضل الخيارات إلك:')
    : (isGift ? 'Here are some lovely gift ideas:' : 'Here are my top picks for you:');
  if (relaxed) intro = ar ? 'ما لقيت شي بالميزانية بالضبط، هيدي أقرب الخيارات:' : "I couldn't find an exact match in that budget — here are the closest options:";
  let out = intro + '\n' + pickList(top, ar);
  if (isGift) {
    out += ar
      ? '\n\nعند الدفع بتقدر تعلّم إنو الطلب هدية، تزيد رسالة على كرت وتغليف.'
      : '\n\nAt checkout you can mark the order as a gift, add a card message and gift wrapping.';
  }
  return out + '\n' + qrInfo;
}

module.exports = { fallbackReply };
