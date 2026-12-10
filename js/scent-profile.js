/**
 * ABS FRAGRANCES — scent-profile.js
 * The recommendation engine behind the quiz, the match finder, the gift finder and
 * "You may also like". Rule-based and explainable: every suggestion comes with the
 * reasons it was picked.
 *
 * Each perfume gets a scent profile:
 *  - families   e.g. { Woody: 0.5, Oriental: 0.3, Spicy: 0.2 } — the admin's "Scent family"
 *               when set, otherwise worked out from the perfume's notes (vanilla → Gourmand…)
 *  - sweet / fresh  0..1, from the families
 *  - occasions / seasons — the admin's tags when set, otherwise suggested from the families
 *  - notes      cleaned note names ("Top notes: Bergamot" → "bergamot")
 * Load after products.js.
 */
const ScentProfile = (() => {
  const FAMILIES = ['Woody', 'Floral', 'Oriental', 'Fresh', 'Gourmand', 'Citrus', 'Aquatic', 'Fruity', 'Spicy', 'Musky', 'Leather', 'Oud'];
  // Friendly names for customers ("Oriental" is the admin's name for warm amber scents).
  const LABEL = { Oriental: 'Amber & warm', Musky: 'Musky', Oud: 'Oud' };
  const label = f => LABEL[f] || f;

  // Note keyword → family. Matched at the start of a word, so "wood" also finds "woody".
  const KEYWORDS = {
    Citrus: ['bergamot', 'lemon', 'lime', 'grapefruit', 'mandarin', 'tangerine', 'yuzu', 'citrus', 'citron', 'petitgrain', 'clementine', 'orange(?! blossom)'],
    Fresh: ['fresh', 'green', 'mint', 'lavender', 'aromatic', 'sage', 'basil', 'tea', 'cucumber', 'rosemary', 'galbanum', 'bamboo', 'grass', 'fern'],
    Aquatic: ['marine', 'sea(?!son)', 'aquatic', 'water(?!melon)', 'calone', 'ozon', 'salt', 'oceanic', 'rain'],
    Floral: ['rose', 'jasmin', 'tuberose', 'orange blossom', 'neroli', 'ylang', 'iris', 'violet', 'peony', 'lily', 'magnolia', 'gardenia', 'freesia', 'lilac', 'heliotrope', 'orchid', 'mimosa', 'geranium', 'floral', 'lotus', 'osmanthus', 'carnation', 'flower', 'blossom', 'frangipani', 'champaca', 'honeysuckle'],
    Fruity: ['apple', 'pear', 'peach', 'plum', 'blackcurrant', 'cassis', 'berr', 'raspberr', 'strawberr', 'cherr', 'pineapple', 'mango', 'lychee', 'litchi', 'fig', 'apricot', 'melon', 'fruit', 'passion', 'pomegranate', 'quince', 'grape(?!fruit)', 'red fruits', 'banana'],
    Gourmand: ['vanilla', 'vanille', 'praline', 'caramel', 'tonka', 'coconut', 'honey', 'chocolate', 'cocoa', 'cacao', 'coffee', 'almond', 'sugar', 'sweet', 'toffee', 'candy', 'marshmallow', 'milk', 'cream', 'pistachio', 'hazelnut', 'rum', 'cookie', 'butter', 'dulce', 'meringue', 'biscuit', 'nougat'],
    Oriental: ['amber', 'labdanum', 'incense', 'frankincense', 'olibanum', 'benzoin', 'myrrh', 'resin', 'opopona', 'tobacco', 'styrax', 'balsam', 'ambroxan', 'ambergris', 'oriental', 'elemi', 'tolu'],
    Spicy: ['pepper', 'cinnamon', 'cardamom', 'ginger', 'clove', 'nutmeg', 'saffron', 'cumin', 'spic', 'anise', 'coriander', 'baie rose', 'chili', 'paprika'],
    Woody: ['cedar', 'sandalwood', 'vetiver', 'guaiac', 'patchouli', 'wood', 'birch', 'cypress', 'pine(?!apple)', 'moss', 'cashmeran', 'papyrus', 'akigalawood', 'cashmere wood', 'driftwood', 'teak', 'ebony'],
    Oud: ['oud', 'agarwood', 'aoud'],
    Musky: ['musk', 'ambrette', 'cashmere', 'powder', 'aldehyde', 'clean'],
    Leather: ['leather', 'suede', 'castoreum', 'birch tar'],
  };
  // Global: every recognised note in a piece counts ("vanilla tonka bean myrrh" → 3 hits).
  // Group 1 is the whole word that matched ("jasmin" → "jasmine"), used as the note's name.
  const MATCHERS = Object.entries(KEYWORDS).map(([fam, words]) => [fam, new RegExp(`(?:^|[^a-z])((?:${words.join('|')})[a-z-]*)`, 'g')]);
  // Words that tell us the family but aren't worth naming as a shared note.
  const GENERIC = /^(woody|woods?|fresh|sweet|spicy|spices|floral|florals|flowers?|fruity|fruits?|aromatic|citrus|citrusy|citruses|green|clean|powdery|creamy|musky|oriental|ambery|resinous|leathery|aquatic|marine|balsamic|white flowers|blossoms?)$/;

  // What a family usually suits — used only when the admin hasn't tagged the perfume.
  const FAMILY_SEASONS = {
    Citrus: ['Spring', 'Summer'], Fresh: ['Spring', 'Summer'], Aquatic: ['Summer'], Fruity: ['Spring', 'Summer'],
    Floral: ['Spring', 'Summer'], Woody: ['Autumn', 'Winter', 'Spring'], Musky: ['Spring', 'Autumn'],
    Oriental: ['Autumn', 'Winter'], Gourmand: ['Autumn', 'Winter'], Spicy: ['Autumn', 'Winter'], Oud: ['Autumn', 'Winter'], Leather: ['Autumn', 'Winter'],
  };
  const FAMILY_OCCASIONS = {
    Citrus: ['Everyday', 'Office'], Fresh: ['Everyday', 'Office'], Aquatic: ['Everyday', 'Office'], Fruity: ['Everyday'],
    Floral: ['Everyday', 'Special Occasion'], Woody: ['Office', 'Everyday', 'Evening'], Musky: ['Everyday', 'Office'],
    Oriental: ['Evening', 'Special Occasion'], Gourmand: ['Evening'], Spicy: ['Evening'], Oud: ['Evening', 'Special Occasion'], Leather: ['Evening'],
  };
  const SWEET = { Gourmand: 1, Fruity: 0.6, Oriental: 0.5, Floral: 0.3 };
  const FRESH = { Citrus: 1, Fresh: 1, Aquatic: 1, Fruity: 0.3, Floral: 0.2 };

  // "Top notes: Bergamot" / "and Musk." → "bergamot" / "musk"
  function cleanNote(n) {
    return normalizeSearch(n)
      .replace(/^(top|middle|heart|base)(\s+notes?)?\s*(are|is)?\s*[:\-]?\s*/, '')
      .replace(/^(and|with|of|a|an|the|soft|rich|warm|fresh opening with)\s+/, '')
      .replace(/\s+(notes?|accords?)$/, '')
      .replace(/^[^a-z]+|[^a-z]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  // Words that appear in note text but aren't notes.
  const NOT_NOTES = /^(notes?|accords?|type|gender|character|best seasons?|seasons?|unisex|men|women|for (him|her)|fall|spring|summer|winter|autumn|day|night|eau de parfum|edp|trail|blend|heart|base|top|middle|opening|dry ?down)$/;

  // Note lists are often whole sentences ("Top Notes: Bergamot, lemon and apple • Heart Notes: …").
  // Split them into single notes.
  function splitNotes(list) {
    const out = [];
    for (const raw of list || []) {
      String(raw)
        .replace(/\b(top|middle|heart|base)\s*(notes?)?\s*(are|is)?\s*[:\-]?/gi, '|')
        .split(/[|,;•\n\t·:.()]|\s&\s|\s\+\s|\band\b|\bwith\b|\bof\b/i)
        .map(cleanNote)
        .filter(n => n.length >= 3 && !NOT_NOTES.test(n))
        .forEach(n => out.push(n));
    }
    return [...new Set(out)];
  }
  const pretty = n => n.replace(/\b\w/g, c => c.toUpperCase());

  let cache = {};
  document.addEventListener('catalog:updated', () => { cache = {}; });

  function profile(p) {
    if (cache[p.id] && !String(p.id).startsWith('__')) return cache[p.id];
    const notes = splitNotes(p.notes);
    const raw = {};
    const terms = new Set(); // recognised notes by name, e.g. "vanilla", "bergamot"
    for (const n of notes) {
      for (const [fam, re] of MATCHERS) {
        for (const m of n.matchAll(re)) {
          raw[fam] = (raw[fam] || 0) + 1;
          if (!GENERIC.test(m[1])) terms.add(m[1]);
        }
      }
    }
    // The admin's family counts as much as all the notes together.
    const explicitFamily = FAMILIES.includes(p.family) ? p.family : '';
    if (explicitFamily) {
      const total = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
      raw[explicitFamily] = (raw[explicitFamily] || 0) + total;
    }
    const sum = Object.values(raw).reduce((a, b) => a + b, 0);
    const families = {};
    for (const [f, v] of Object.entries(raw)) families[f] = v / sum;
    const top = Object.entries(families).sort((a, b) => b[1] - a[1]).map(([f]) => f);
    const axis = map => Math.min(1, Object.entries(families).reduce((s, [f, w]) => s + w * (map[f] || 0), 0) * 1.4);

    const fromFamilies = table => {
      const out = new Set();
      for (const f of top.slice(0, 2)) (table[f] || []).forEach(x => out.add(x));
      return [...out];
    };
    const occasions = p.occasions && p.occasions.length ? p.occasions : fromFamilies(FAMILY_OCCASIONS);
    const seasons = p.seasons && p.seasons.length ? p.seasons : fromFamilies(FAMILY_SEASONS);

    const result = {
      notes, terms: [...terms], families, top, explicitFamily,
      known: sum > 0,                        // false = no notes/family to go on
      sweet: axis(SWEET), fresh: axis(FRESH),
      occasions, occasionsTagged: !!(p.occasions && p.occasions.length),
      seasons, seasonsTagged: !!(p.seasons && p.seasons.length),
      strength: { Light: 1, Moderate: 2, Strong: 3, Intense: 4 }[p.intensity] || 0,
    };
    if (!String(p.id).startsWith('__')) cache[p.id] = result; // typed-in profiles aren't cached
    return result;
  }

  // Short description, e.g. "Woody · Amber & warm"
  function describe(p) {
    const pr = profile(p);
    return pr.top.slice(0, 2).map(label).join(' · ');
  }

  function genderOk(p, want) {
    if (!want || want === 'Any') return true;
    return p.gender === want || p.gender === 'Unisex' || p.gender === 'Musk';
  }

  const listWords = arr => arr.length <= 1 ? (arr[0] || '') : arr.slice(0, -1).join(', ') + ' & ' + arr[arr.length - 1];

  /**
   * Ranks in-stock perfumes against quiz-style preferences.
   * prefs: { gender: 'Men'|'Women'|'Any', families: [..], notes: [cleaned..], profile: 'sweet'|'fresh'|'balanced'|'',
   *          strength: 'light'|'medium'|'bold'|'', occasions: [..], seasons: [..], maxCents, minCents }
   * Returns [{ p, score, reasons: [..], level: 'Great match'|'Good match'|'Worth a try', overBudget }]
   */
  function recommend(prefs, { limit = 5, exclude = [] } = {}) {
    const wantFam = prefs.families || [];
    const wantNotes = (prefs.notes || []).map(cleanNote).filter(Boolean);
    const out = [];
    for (const p of Object.values(PRODUCTS)) {
      if (p.stock === false || exclude.includes(p.id) || !genderOk(p, prefs.gender)) continue;
      const pr = profile(p);
      let score = 0;
      const reasons = [];

      if (wantFam.length) {
        const hits = wantFam.filter(f => (pr.families[f] || 0) >= 0.15);
        score += wantFam.reduce((s, f) => s + 40 * (pr.families[f] || 0), 0);
        if (hits.length) score += 8 * hits.length;
        if (hits.length) reasons.push(`${listWords(hits.map(label))} — ${hits.length > 1 ? 'families' : 'a family'} you like`);
      }
      if (prefs.profile === 'sweet') {
        score += 18 * pr.sweet - 8 * pr.fresh;
        if (pr.sweet >= 0.45) reasons.push('Sweet and warm, the way you like it');
      } else if (prefs.profile === 'fresh') {
        score += 18 * pr.fresh - 8 * pr.sweet;
        if (pr.fresh >= 0.45) reasons.push('Fresh and clean, the way you like it');
      } else if (prefs.profile === 'balanced') {
        const bal = 1 - Math.abs(pr.sweet - pr.fresh);
        score += 8 * bal;
        if (pr.sweet > 0.2 && pr.fresh > 0.2) reasons.push('Balances fresh and sweet');
      }
      if (wantNotes.length) {
        // A wanted note counts when it's one of the perfume's notes or appears inside one ("vanilla" in "vanilla absolute").
        const shared = wantNotes.filter(n => pr.terms.includes(n) || pr.notes.some(x => (' ' + x + ' ').includes(' ' + n)));
        score += 12 * Math.min(3, shared.length);
        if (shared.length) reasons.push(`Has ${listWords(shared.slice(0, 3).map(pretty))}`);
      }
      if (prefs.strength && pr.strength) {
        const target = { light: 1.5, medium: 2.5, bold: 3.5 }[prefs.strength];
        const diff = Math.abs(pr.strength - target);
        score += diff < 1 ? 10 : diff < 2 ? 3 : -6;
        if (diff < 1) reasons.push(`Strength: ${p.intensity.toLowerCase()}`);
      }
      if (prefs.occasions && prefs.occasions.length) {
        const hits = prefs.occasions.filter(o => pr.occasions.includes(o));
        score += (pr.occasionsTagged ? 8 : 5) * hits.length;
        if (hits.length) reasons.push(`Suits ${listWords(hits.map(o => o === 'Everyday' ? 'everyday wear' : o.toLowerCase()))}`);
      }
      if (prefs.seasons && prefs.seasons.length) {
        const hits = prefs.seasons.filter(s => pr.seasons.includes(s));
        score += (pr.seasonsTagged ? 6 : 4) * hits.length;
        if (hits.length) reasons.push(`Good for ${listWords(hits.map(s => s.toLowerCase()))}`);
      }
      // Nothing to go on (no notes / family) → it can only match on price and gender.
      if (!pr.known && (wantFam.length || wantNotes.length || prefs.profile)) score -= 15;
      if (prefs.gender && prefs.gender !== 'Any' && p.gender === prefs.gender) score += 3;

      let overBudget = false;
      if (prefs.maxCents && p.finalCents > prefs.maxCents) { overBudget = true; score -= 30 + (p.finalCents - prefs.maxCents) / 100; }
      else if (prefs.maxCents) reasons.push(`${formatPrice(p.finalCents)} — within your budget`);
      if (prefs.minCents && p.finalCents < prefs.minCents) score -= 6;
      if (p.onSale) { score += 2; reasons.push('On sale now'); }
      if (p.badge === 'Bestseller') score += 2;
      // "Not sure what they like" → lean on the shop's own favourites.
      if (prefs.popular && (p.badge === 'Bestseller' || p.isFeatured)) {
        score += 10;
        reasons.unshift(p.badge === 'Bestseller' ? 'One of our bestsellers' : 'A shop favourite');
      }

      out.push({ p, score, reasons: reasons.slice(0, 4), overBudget });
    }
    out.sort((a, b) => b.score - a.score || a.p.finalCents - b.p.finalCents);
    // Prefer perfumes inside the budget; only fall back to slightly-over ones if too few fit.
    const within = out.filter(r => !r.overBudget);
    const picked = (within.length >= Math.min(limit, 3) ? within : out).slice(0, limit);
    const best = picked.length ? picked[0].score : 0;
    picked.forEach(r => { r.level = r.score >= best * 0.85 && r.score > 30 ? 'Great match' : r.score > 15 ? 'Good match' : 'Worth a try'; });
    return picked;
  }

  // Family similarity 0..1 (overlap of the two family mixes).
  function familyOverlap(a, b) {
    let s = 0;
    for (const f of Object.keys(a)) s += Math.min(a[f], b[f] || 0);
    return s;
  }

  /**
   * Perfumes similar to `base` (a product, or { notes, family } typed in by the customer).
   * options: { limit, gender ('Any' to ignore), inStockOnly }
   * Returns [{ p, score, reasons }].
   */
  function similar(base, { limit = 4, gender, inStockOnly = true } = {}) {
    const isProduct = !!(base && base.id && PRODUCTS[base.id]);
    const bp = isProduct ? profile(base) : profile({ id: '__custom__', notes: base.notes || [], family: base.family || '' });
    const wantGender = gender || (isProduct ? (base.gender === 'Unisex' || base.gender === 'Musk' ? 'Any' : base.gender) : 'Any');
    const out = [];
    for (const p of Object.values(PRODUCTS)) {
      if (isProduct && p.id === base.id) continue;
      if (inStockOnly && p.stock === false) continue;
      if (!genderOk(p, wantGender)) continue;
      const pr = profile(p);
      const reasons = [];
      let score = 0;
      const shared = bp.terms.filter(n => pr.terms.includes(n));
      score += 4 * Math.min(4, shared.length);
      if (shared.length) reasons.push(`Also has ${listWords(shared.slice(0, 3).map(pretty))}`);
      const fam = bp.known && pr.known ? familyOverlap(bp.families, pr.families) : 0;
      score += 25 * fam;
      if (fam >= 0.45 && pr.top[0]) reasons.push(`Same ${label(pr.top[0]).toLowerCase()} character`);
      if (bp.known && pr.known) score += 6 * (1 - Math.abs(bp.sweet - pr.sweet)) + 4 * (1 - Math.abs(bp.fresh - pr.fresh));
      if (isProduct) {
        if (p.gender === base.gender) score += 2;
        const ratio = p.finalCents / (base.finalCents || p.finalCents || 1);
        if (ratio > 0.75 && ratio < 1.33) { score += 3; reasons.push('Similar price'); }
        if (p.brand && p.brand === base.brand) score += 1;
      }
      if (p.onSale) score += 0.5;
      if (score > 4) out.push({ p, score, reasons: reasons.slice(0, 3) });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  // Most common notes across the catalog (for the quiz's "notes you love" chips).
  function popularNotes(limit = 24) {
    const count = {};
    for (const p of Object.values(PRODUCTS)) for (const n of profile(p).terms) {
      count[n] = (count[n] || 0) + 1;
    }
    return Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([n]) => n);
  }

  // Suggest a family for the admin form: the strongest family found in the notes.
  function suggestFamily(notes) {
    const pr = profile({ id: '__suggest__', notes, family: '' });
    return pr.top[0] || '';
  }

  return { FAMILIES, label, profile, describe, recommend, similar, popularNotes, suggestFamily, cleanNote, splitNotes, pretty };
})();
window.ScentProfile = ScentProfile;
