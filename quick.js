// "Say it in one line": turns a sentence such as "paid 300 cash for transport" (English or French)
// into the fields of the add form. It runs on the device, with plain rules and no AI, and it only
// fills the form: nothing is saved until you check it and tap Add.
// What it is not sure about it leaves alone, above all the amount.
const QuickEntry = (() => {
  // lower case, no accents, so "Espèces" and "especes" are the same word
  const flat = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/’/g, "'");
  const has = (text, words) => new RegExp(`(^|[^a-z0-9])(?:${words})(?![a-z0-9])`).test(text);

  const TRANSFER = "transfer(?:red)?|moved?|withdr[ae]w[n]?|withdraw|atm|virement|vire|retrait|retire|transfere";
  const IN = "received|receive|got|earned|salary|income|refund(?:ed)?|paid me|recu|gagne|salaire|revenu|rembourse(?:ment)?|encaisse";
  const CASH = 'cash|especes?|liquide';
  const BANK = 'bank|card|carte|banque';
  // words for the usual kinds of spending, matched to your categories by their names
  const KINDS = [
    [/transport|fuel/, 'transport|taxi|cab|bus|tram|train|fuel|petrol|gas|essence|carburant|gasoil|parking|peage'],
    [/grocer|courses|food/, 'grocer(?:y|ies)|supermarket|market|courses|epicerie|supermarche|souk|hanout|bread|milk|eggs|corn ?flakes|cereals?|fruits?|vegetables'],
    [/restaurant|cafe|eating/, 'restaurant|cafe|coffee|lunch|dinner|breakfast|pizza|dejeuner|diner|tea'],
    [/rent|home|loyer|logement/, 'rent|loyer'],
    [/bill|phone|facture|utilit/, 'bills?|internet|electricity|water|phone|recharge|electricite|eau|telephone|facture|wifi'],
    [/shopping|clothes|achats/, 'shopping|clothes|shoes|vetements|chaussures|habits'],
    [/health|sante/, 'pharmacy|doctor|medicine|pharmacie|medecin|docteur|medicaments?|dentist'],
    [/salary|salaire/, 'salary|salaire|paie|wage']
  ];

  // "three hundred" becomes 300 and "nine thousand five hundred" 9500. Words that do not make one
  // clear number ("twelve fifty") are left as they are, so the amount stays empty.
  const N = {};
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').forEach((w, i) => { N[w] = i + 1; });
  'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').forEach((w, i) => { N[w] = (i + 2) * 10; });
  const MONEY = 'dhs?|mad|dirhams?';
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
      return total < 10 && !new RegExp(`^\\s*(?:${MONEY})\\b`, 'i').test(all.slice(at + run.length)) ? run : String(total);
    });
  }

  // The number said with the currency, or else the first number that is clearly an amount. "1 200,50" and "12.5" are clear; "1.500" could be
  // two different amounts, so it is not guessed.
  function amountOf(text) {
    if (/\d[\s-]+(?:hundred|thousand)\b/i.test(text)) return null;
    const NUMBER = /(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?![\d.,]*\d)|(?<![\d.,])\d+(?:[.,]\d+)*/;
    const m = text.match(new RegExp(`(?:${NUMBER.source})(?=\\s*(?:${MONEY})\\b)`, 'i')) || text.match(NUMBER);
    if (!m) return null;
    let s = m[0].replace(/[\s\u00a0\u202f]/g, '');
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(s)) return null;
    const cents = Math.round(parseFloat(s.replace(',', '.')) * 100);
    return cents > 0 && Number.isSafeInteger(cents) ? { cents, raw: m[0] } : null;
  }

  const dayBefore = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

  function read(sentence, { accounts = [], categories = [], today }) {
    const original = digits(String(sentence || '').trim());
    const t = flat(original.normalize('NFC').replace(/(^|\s)thé(?![\p{L}\d])/giu, '$1tea'));   // "thé" is a drink, "the" is not
    if (!t) return null;
    const amount = amountOf(original);
    const out = { amount: amount ? amount.cents : null };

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

    out.type = has(t, TRANSFER) && accounts.length > 1 ? 'transfer' : has(t, IN) ? 'in' : 'out';
    if (out.type === 'transfer') {
      const cash = accounts.find(a => has(flat(a.name), CASH + '|wallet'));
      // money taken out of the machine goes from the bank to the cash
      if (has(t, 'withdr[ae]w[n]?|withdraw|atm|retrait|retire') && cash) {
        out.toAccountId = cash.id;
        out.accountId = (accounts.find(a => a.id !== cash.id) || {}).id;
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

    if (out.type !== 'transfer') {
      const usable = categories.filter(c => c.type === out.type || c.type === 'both');
      // a category called by its own name first, then the usual words for it
      let cat = usable.find(c => flat(c.name).split(/[^a-z0-9]+/).filter(w => w.length > 3).some(w => has(t, w)));
      if (!cat) {
        const kind = KINDS.find(([, words]) => has(t, words));
        if (kind) cat = usable.find(c => kind[0].test(flat(c.name)));
      }
      if (cat) out.categoryId = cat.id;
    }

    out.date = has(t, 'day before yesterday|avant[- ]hier') ? dayBefore(today, 2) : has(t, 'yesterday|hier') ? dayBefore(today, 1) : today;

    // the note: what follows "for" or "pour", otherwise the whole sentence
    const after = original.match(/(?:^|\s)(?:for|pour)\s+(.+)$/i);
    let note = (after ? after[1] : original)
      .replace(/\b(yesterday|today|the day before|avant[- ]hier|hier|aujourd['’]hui)\b/gi, '')
      .replace(/\b(in|by|with|en|par)\s+(cash|card|esp[eè]ces|carte|liquide)\b/gi, '')
      .replace(/^(my|the|a|an|mon|ma|le|la|les|un|une|des)\s+/i, '')
      .replace(/\s{2,}/g, ' ').trim();
    if (after && amount) note = note.replace(amount.raw, '').replace(/\b(dh|dhs|mad|dirhams?)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
    out.note = note.slice(0, 120);
    return out;
  }

  return { read, amountOf, digits };
})();
