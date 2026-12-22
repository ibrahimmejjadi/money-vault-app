// "Say it in one line": turns a sentence such as "paid 300 cash for transport" (English or French)
// into the fields of the add form. It runs on the device, with plain rules and no AI, and it only
// fills the form: nothing is saved until you check it and tap Add.
// What it is not sure about it leaves alone, above all the amount.
const QuickEntry = (() => {
  // lower case, no accents, so "Espèces" and "especes" are the same word
  const flat = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/’/g, "'");
  const has = (text, words) => new RegExp(`(^|[^a-z0-9])(?:${words})(?![a-z0-9])`).test(text);

  const CASH = 'cash|especes?|liquide';
  const BANK = 'bank|card|carte|banque';
  const TAKE_OUT = 'withdr[ae]w[n]?|withdraw|withdrawal|took out|atm|cash machine|retrait|retire|guichet';
  const PUT_IN = "(?:deposited|deposit|put|verse|depose)(?=.*(?:bank|account|banque|compte))";
  const MOVE = 'transfer(?:red|s)?|moved?|virement|vire|transfere';
  // money coming to you, whatever else is in the sentence
  const TO_ME = "(?:paid|gave|give|sent|send|transferred|lent|owed|reimbursed|refunded|returned|tipped|handed|pays|gives|sends) me|got paid|got my (?:salary|pay|wage|bonus|refund|scholarship|pension|money back)|got \\d[\\d., ]*\\S* ?\\w* (?:from|for my birthday|as a)|m'a (?:donne|paye|envoye|rembourse|verse|prete)|on m'a";
  const SPENT = "paid|pay|bought|buy|spent|spend|gave|give|sent|send|lent|loaned|donated|cost|ordered|rented|repaired|fixed|recharged|purchased|treated|owe|repaid|repay|invested|paye|achete|depense|donne|envoye|prete|offert|commande|regle";
  const IN = "received|receive|get|got|earned|earn|made|salary|income|refund(?:ed)?|sold|won|borrowed|scholarship|pension|cashback|bonus|collected|recu|gagne|salaire|revenu|rembourse(?:ment)?|encaisse|vendu|touche|emprunte";
  // what people call each currency; the ones the converter knows can be converted
  const CURRENCIES = [
    ['AED', 'aed|(?:emirati|uae|dubai) dirhams?'], ['CAD', 'cad|canadian dollars?|dollars? canadiens?'], ['CHF', 'chf|swiss francs?|francs? suisses?'],
    ['SAR', 'sar|saudi riyals?|riyals? saoudiens?'], ['TRY', 'turkish liras?|liras?'], ['TND', 'tunisian dinars?|tnd'], ['DZD', 'algerian dinars?|dzd'], ['JPY', 'yens?|jpy'], ['CNY', 'yuans?|cny'],
    ['EUR', 'euros?|eur|€'], ['USD', 'dollars?|usd|us dollars?|bucks?|\\$'], ['GBP', 'pounds?(?! of)|gbp|quid|sterling|livres? sterling|£'], ['MAD', 'dhs?|mad|dirhams?']
  ];

  // "three hundred" becomes 300 and "nine thousand five hundred" 9500. Words that do not make one
  // clear number ("twelve fifty") are left as they are, so the amount stays empty.
  const N = {};
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').forEach((w, i) => { N[w] = i + 1; });
  'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((w, i) => { N[w] = (i + 2) * 10; });
  const MONEY = CURRENCIES.map(c => c[1]).join('|');
  const nine = Object.keys(N).slice(0, 9).join('|'), teen = Object.keys(N).slice(0, 19).join('|'), tens = Object.keys(N).slice(19).join('|');
  const num = '(?<![\\d.,])\\d{1,3}(?![\\d.,]*\\d)';
  const sub100 = `(?:(?:${tens})(?:[\\s-]+(?:${nine}))?|(?:${teen})|${num})`;
  const sub1000 = `(?:(?:${teen}|a|${num})\\s+hundred(?:\\s+(?:and\\s+)?${sub100})?|${sub100})`;
  const WHOLE = new RegExp(`^(?:(?:a|${sub1000})\\s+thousand(?:\\s+(?:and\\s+)?${sub1000})?|${sub1000})$`, 'i');
  const WORD = `(?:${Object.keys(N).join('|')}|hundred|thousand|${num})`;
  const RUN = new RegExp(`\\b(?:a\\s+(?=hundred|thousand))?${WORD}(?:[\\s-]+(?:and\\s+)?${WORD})*\\b`, 'gi');
  function digits(text) {
    return String(text || '').replace(RUN, (run, at, all) => {
      if (/^\d+$/.test(run) || !WHOLE.test(run)) return run;
      let total = 0, part = 0;
      for (const w of run.toLowerCase().split(/[\s-]+/)) {
        if (w === 'and') continue;
        if (w === 'hundred') part *= 100;
        else if (w === 'thousand') { total += part * 1000; part = 0; }
        else part += w === 'a' ? 1 : N[w] || Number(w);
      }
      total += part;
      // "one coffee" is not an amount; "five dirham" is
      return total < 10 && !new RegExp(`^\\s*(?:${MONEY})(?![a-z])`, 'i').test(all.slice(at + run.length)) ? run : String(total);
    });
  }

  // The number said with a currency, or else the first number that is clearly an amount. "1 200,50"
  // and "12.5" are clear; "1.500" could be two different amounts, so it is not guessed. `code` is
  // the currency said with it, if any; your own currency wins when two are named.
  const NUMBER = /(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?![\d.,]*\d)|(?<![\d.,])\d+(?:[.,]\d+)*/;
  function amountOf(text, home = 'MAD') {
    // 2k is 2000; "3 euros 50" is 3.50
    text = text.replace(/(?<![\d.,])(\d{1,3})(?:[.,](\d))?\s?k\b/gi, (_, n, d) => n + (d || '0') + '00')
      .replace(new RegExp(`(?<![\\d.,])(\\d+)\\s*(${MONEY})\\s+(\\d\\d)(?=\\s*(?:$|[,.;]|(?:centimes?|cents?|cash|for|pour|in|en|by|with|avec|on)(?![a-z])))(?:\\s*(?:centimes?|cents?))?`, 'i'), '$1.$3 $2');
    if (/\d[\s-]+(?:hundred|thousand|million)\b/i.test(text)) return null;
    let m = null, code = null;
    const mine = home === 'AED' ? 'AED|MAD' : home;
    for (const [c, names] of [...CURRENCIES.filter(x => mine.includes(x[0])), ...CURRENCIES.filter(x => !mine.includes(x[0]))]) {
      m = text.match(new RegExp(`(?:${NUMBER.source})(?=\\s*(?:${names})(?![a-z]))`, 'i')) || text.match(new RegExp(`(?<=(?:^|[^a-z])(?:${names})\\s?)(?:${NUMBER.source})`, 'i'));
      if (m) { code = mine.includes(c) ? home : c; break; }
    }
    m = m || text.match(NUMBER);
    if (!m) return null;
    const s = m[0].replace(/[\s\u00a0\u202f]/g, '');
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(s)) return null;
    const cents = Math.round(parseFloat(s.replace(',', '.')) * 100);
    return cents > 0 && Number.isSafeInteger(cents) ? { cents, raw: m[0], code: code || home } : null;
  }

  // ---------- what it was for ----------
  // Every known word becomes one search, longest first, so "gas bill" is found before "gas".
  const DULL = new Set('home other others money spending income side work bank card cash account difference untracked and the for with my from general misc paid life day days new free big small'.split(' '));
  const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ -]/g, '[ -]');
  const known = {};
  for (const type of ['out', 'in']) {
    const of = new Map();
    for (const kind of WORDS[type]) for (const [ws, strong] of [[kind.words, true], [kind.weak || [], false]]) for (const w of ws.map(x => x.replace(/-/g, ' '))) if (!of.has(w)) of.set(w, { kind, strong });
    const all = [...of.keys()].sort((a, b) => b.length - a.length);
    known[type] = { of, find: new RegExp(`(?<![a-z0-9])(${all.map(esc).join('|')})(?:e?s)?(?![a-z0-9])`, 'g') };
  }
  const near = (a, b) => {   // one letter wrong, missing, extra or swapped (two in long words)
    const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
    if (Math.abs(a.length - b.length) > max) return false;
    let p2 = null, p1 = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(p1[j] + 1, row[j - 1] + 1, p1[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (p2 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], p2[j - 2] + 1);
      }
      p2 = p1; p1 = row;
    }
    return p1[b.length] <= max;
  };
  const PLAIN = new Set('about after again before bought brought could every first found going gonna great having maybe money month morning night other people place please spent street thing things think third today tonight total under wanted where which while would yesterday dirham dirhams euros dollar dollars pounds amount received withdrew hundred thousand twenty thirty forty fifty sixty seventy eighty ninety eleven twelve fifteen something someone anything nothing there their these those because really little small large price'.split(' '));

  function categoryFor(t, type, categories, past, note) {
    const usable = categories.filter(c => c.type === type || c.type === 'both');
    const alive = id => usable.some(c => c.id === id);
    // you have used this very note before: the same category again
    const same = past.filter(p => p.type === type && alive(p.categoryId) && flat(p.note).trim() === flat(note).trim() && flat(note).trim()).pop();
    if (same) return { categoryId: same.categoryId };
    // the first clear word wins; people and places count only when nothing clearer is said
    const hits = [];
    for (const c of usable) for (const w of flat(c.name).split(/[^a-z0-9]+/)) {
      if (w.length < 3 || DULL.has(w)) continue;
      const m = t.match(new RegExp(`(?<![a-z0-9])${w}(?![a-z0-9])`));
      if (m) hits.push({ at: m.index - 0.5, strong: !known[type].of.has(w) || known[type].of.get(w).strong, id: c.id });
    }
    for (const m of t.matchAll(known[type].find)) hits.push({ at: m.index, ...known[type].of.get(m[1].replace(/-/g, ' ')) });
    if (!hits.some(h => h.kind || h.id)) {
      for (const m of t.matchAll(/[a-z]{5,}/g)) {
        if (PLAIN.has(m[0])) continue;
        const w = [...known[type].of.keys()].find(k => k.length >= 5 && k[0].replace('p', 'f') === m[0][0].replace('p', 'f') && near(m[0].replace(/^ph/, 'f'), k.replace(/^ph/, 'f')));
        if (w) hits.push({ at: m.index, ...known[type].of.get(w) });
      }
    }
    const hit = hits.filter(h => h.kind || h.id).sort((a, b) => (b.strong ? 1 : 0) - (a.strong ? 1 : 0) || a.at - b.at)[0];
    if (hit) {
      if (hit.id) return { categoryId: hit.id };
      for (const name of hit.kind.to) { const c = usable.find(x => name.test(flat(x.name))); if (c) return { categoryId: c.id }; }
      return { newCategory: hit.kind.name };
    }
    // a word you used before, nearly always in one category ("Marjane", the name of a shop)
    let best = null;
    for (const w of new Set(t.match(/[a-z]{4,}/g) || [])) {
      if (PLAIN.has(w) || DULL.has(w) || has(w, `${CASH}|${BANK}|${SPENT}|${IN}|with|from|this|that|took|went`)) continue;
      const by = {}; let n = 0;
      for (const p of past) if (p.type === type && alive(p.categoryId) && has(flat(p.note), w)) { by[p.categoryId] = (by[p.categoryId] || 0) + 1; n++; }
      const [id, top] = Object.entries(by).sort((a, b) => b[1] - a[1])[0] || [];
      if (top >= 2 && top / n >= 0.8 && (!best || top > best.top)) best = { id, top };
    }
    if (best) return { categoryId: best.id };
    const other = usable.find(c => /^(other|autre|misc|divers)/.test(flat(c.name)));
    return other ? { categoryId: other.id, unsure: true } : { newCategory: type === 'in' ? 'Other income' : 'Other spending', unsure: true };
  }

  const dayBefore = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

  function read(sentence, { accounts = [], categories = [], past = [], currency = 'MAD', today }) {
    const original = digits(String(sentence || '').trim());
    const t = flat(original.normalize('NFC').replace(/(^|\s)thé(?![\p{L}\d])/giu, '$1tea'));   // "thé" is a drink, "the" is not
    if (!t) return null;
    const amount = amountOf(original, currency);
    const out = { amount: amount && amount.code === currency ? amount.cents : null };
    // said in another currency: never put it in the amount as it is
    if (amount && amount.code !== currency) out.foreign = { amount: amount.cents, currency: amount.code };

    // the accounts named in the sentence, in the order they are said
    const named = [];
    for (const a of accounts) {
      const n = flat(a.name);
      let at = t.indexOf(n);
      const kind = has(n, CASH + '|wallet') ? CASH : has(n, BANK + '|account|compte') ? BANK : null;
      if (at < 0 && kind) { const m = t.match(new RegExp(`(^|[^a-z0-9])(?:${kind})(?![a-z0-9])`)); if (m) at = m.index; }
      if (at >= 0) named.push({ id: a.id, at, cash: kind === CASH });
    }
    named.sort((x, y) => x.at - y.at);

    const fee = has(t, 'fees?|commission|frais');
    const takeOut = has(t, TAKE_OUT), putIn = has(t, PUT_IN);
    // "transfer 200 to my brother" leaves your accounts; "to savings" or "cash to bank" does not
    const between = !fee && !has(t, TO_ME) && (takeOut || putIn || (has(t, MOVE) && (named.length > 0 && (named.length > 1 || !has(t, `to my \\w+|to the \\w+|a mon \\w+|a ma \\w+`) || named.some(n => n.at > t.search(/(?<![a-z])(?:to|vers|into|a)(?![a-z])/))))));
    out.type = between && accounts.length > 1 ? 'transfer' : has(t, TO_ME) ? 'in' : has(t, SPENT) || has(t, `${TAKE_OUT}|${MOVE}`) ? 'out' : has(t, 'got|get') && !has(t, IN.replace('|get|got', '')) ? 'out' : has(t, IN) ? 'in' : 'out';
    if (out.type === 'transfer') {
      const cash = accounts.find(a => has(flat(a.name), CASH + '|wallet'));
      // money taken out of the machine goes from the bank to the cash
      if (putIn && !takeOut && cash) {
        out.accountId = cash.id;
        out.toAccountId = (named.find(n => n.id !== cash.id) || accounts.find(a => a.id !== cash.id) || {}).id;
      } else if (takeOut && cash) {
        out.toAccountId = cash.id;
        out.accountId = (named.find(n => n.id !== cash.id) || accounts.find(a => a.id !== cash.id) || {}).id;
      } else {
        const to = t.search(/(^|[^a-z0-9])(to|vers|into)(?![a-z0-9])/);
        const dest = named.find(n => to >= 0 && n.at >= to);
        const src = named.find(n => n !== dest);
        if (dest) out.toAccountId = dest.id;
        if (src) out.accountId = src.id;
        if (dest && !src) out.accountId = (accounts.find(a => a.id !== dest.id) || {}).id;
        if (src && !dest) out.toAccountId = (accounts.find(a => a.id !== src.id) || {}).id;
      }
    } else if (named.length) out.accountId = named[0].id;

    out.date = has(t, 'day before yesterday|avant[- ]hier') ? dayBefore(today, 2) : has(t, 'yesterday|hier') ? dayBefore(today, 1) : today;

    // the note: what follows "for" or "pour", or what was bought, otherwise the whole sentence
    const money = `(?:${MONEY})(?![a-z])`;
    const after = original.match(/(?:^|\s)(?:for|pour)\s+(?!\d|[€$£])(.+)$/i) || original.match(/(?:^|\s)(?:bought|buy|purchased|ordered|acheté|achete|commandé)\s+(?!\d)(.+)$/i);
    let note = (after ? after[1] : original)
      .replace(/\b(yesterday|today|the day before|avant[- ]hier|hier|aujourd['’]hui)\b/gi, '')
      .replace(/\b(in|by|with|en|par)\s+(cash|card|esp[eè]ces|carte|liquide)\b/gi, '');
    if (after && amount) note = note.replace(new RegExp(`(?:\\s(?:with|for|at|of|in|à|avec|pour))?\\s*(?:${money}\\s*)?${amount.raw.replace(/[.]/g, '\\.')}\\s*(?:${money})?(?:\\s+(?:cash|card))?`, 'i'), ' ');
    note = note.replace(/\s{2,}/g, ' ').trim().replace(/^(my|the|a|an|some|mon|ma|mes|le|la|les|un|une|des|du)\s+/i, '').replace(/[\s,.;]+$/, '');
    out.note = (note || original).slice(0, 120);
    if (out.type !== 'transfer') Object.assign(out, categoryFor(t, out.type, categories, past, out.note));
    return out;
  }

  return { read, amountOf, digits };
})();
