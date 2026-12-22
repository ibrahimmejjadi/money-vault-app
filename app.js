(() => {
  // The plain storage keys: one vault per browser.
  const DEMO_MODE = !!window.DEMO_MODE;
  const CACHE_KEY = 'money-vault:v1';
  const PRIVACY_KEY = 'money-vault:privacy';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const isoLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayISO = () => isoLocal(new Date());
  const monthKey = iso => iso.slice(0, 7);

  // Amounts start hidden on every unlock, whatever happened last time; only the PIN shows them.
  let state = null, session = null, pendingFile = null, view = 'overview', hidden = true, shapes = false;   // shapes: amounts hidden, percentages and chart shapes shown
  // A backup file opened while this browser already holds a vault lives only here, in memory:
  // it never overwrites the vault saved in this browser (see onLockSubmit). Changes made to it
  // exist only in this window until the file is downloaded again (visitDirty), so locking, opening
  // another file or closing the tab ask first, and an auto-lock keeps them in visitStash so they
  // can be reopened from the lock screen.
  let visitPkg = null, visitName = '', visitDirty = false, visitStash = null, visitSeq = 0;
  let lastActivity = Date.now(), shownTotal = 0, saveChain = Promise.resolve();
  const filters = { q: '', account: '', type: '', month: '', category: '' };
  // Opens Transactions with exactly these filters; everything not named is cleared.
  function showTxns(f) {
    Object.assign(filters, { q: '', account: '', type: '', month: '', category: '' }, f);
    view = 'txns';
    render();
  }

  const PALETTE = ['#2fe6b0', '#7c6cff', '#ffc95a', '#37b7ff', '#ff6b9a', '#ff9f43', '#a3e635', '#f472b6', '#22d3ee', '#c084fc', '#fb7185', '#94a3b8'];
  // Categories get a colour of their own, never one another category already has: the usual
  // names keep a fixed colour, any other category takes the first free one of the extras.
  const CAT_COLOR = {
    'Salary': '#2fe6b0', 'Freelance / side work': '#4f7dff', 'Gift': '#e879f9', 'Refund': '#0ea5a4', 'Other income': '#d4a373',
    'Groceries': '#4ade80', 'Restaurants & cafés': '#ff9f43', 'Transport & fuel': '#37b7ff', 'Rent & home': '#7c6cff',
    'Bills & phone': '#22d3ee', 'Shopping': '#f472b6', 'Health': '#a3e635', 'Going out & fun': '#c084fc',
    'Subscriptions': '#fda4af', 'Family & gifts': '#ffc95a', 'Untracked (bank difference)': '#ff5d5d', 'Other spending': '#94a3b8'
  };
  const CAT_EXTRA = ['#eab308', '#c2773a', '#e2e8f0', '#5eead4', '#9d7bff', '#ff8fb1', '#7dd3fc', '#bef264', '#f59e0b', '#a8a29e'];
  function catColor(name, used) {
    const want = CAT_COLOR[name];
    if (want && !used.includes(want)) return want;
    // any other name takes an extra first, so the usual names keep theirs
    const all = [...CAT_EXTRA, ...Object.values(CAT_COLOR)];
    const free = all.find(c => !used.includes(c));
    if (free) return free;
    // more categories than colours: reuse the one used the fewest times
    const n = c => used.filter(u => u === c).length;
    return all.reduce((x, y) => (n(y) < n(x) ? y : x));
  }
  function colourCategories(list) {
    const used = [];
    for (const c of list) { c.color = catColor(c.name, used); used.push(c.color); }
    return list;
  }

  function freshState(currency) {
    const cat = (name, type) => ({ id: uid(), name, type });
    return {
      v: 1, currency, created: new Date().toISOString(), lastBackup: null, changesSinceBackup: 0,
      settings: { autoLockMin: 10, pinFails: 0, alertEmail: '', catColors: 2 },   // the alert address is typed in Settings and lives only in the encrypted vault
      accounts: [
        { id: uid(), name: 'Bank account', start: 0, color: '#2fe6b0', matched: null },
        { id: uid(), name: 'Cash', start: 0, color: '#ffc95a', matched: null }
      ],
      categories: colourCategories([
        cat('Salary', 'in'), cat('Freelance / side work', 'in'), cat('Gift', 'in'), cat('Refund', 'in'), cat('Other income', 'in'),
        cat('Groceries', 'out'), cat('Restaurants & cafés', 'out'), cat('Transport & fuel', 'out'), cat('Rent & home', 'out'),
        cat('Bills & phone', 'out'), cat('Shopping', 'out'), cat('Health', 'out'), cat('Going out & fun', 'out'),
        cat('Subscriptions', 'out'), cat('Family & gifts', 'out'), cat('Untracked (bank difference)', 'both'), cat('Other spending', 'out')
      ]),
      txns: [],
      scheduled: [],
      goals: [],
      debts: []
    };
  }

  // ---------- money ----------
  // Strict on purpose: an amount we can't read unambiguously is refused, never guessed.
  // The last "." or "," is the centimes separator only if 1-2 digits follow it and it
  // appears once; every other separator must split clean groups of 3 digits, and the first
  // group cannot start with 0 ("0.500" is half a dirham typed wrong, never 500.00).
  function parseAmount(str) {
    let s = String(str || '').trim().replace(/[\s  ']/g, '').replace(/(dhs?|mad|eur|usd|gbp|€|\$|£)$/i, '');
    if (!/^-?[\d.,]+$/.test(s)) return NaN;
    const neg = s.startsWith('-');
    if (neg) s = s.slice(1);
    let intPart = s, dec = '';
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    if (last > -1) {
      const after = s.slice(last + 1);
      const sameCount = s.split(s[last]).length - 1;
      if (sameCount === 1 && after.length <= 2) {
        intPart = s.slice(0, last);
        dec = after;
      }
    }
    const tseps = intPart.match(/[.,]/g) || [];
    if (tseps.length) {
      if (new Set(tseps).size > 1) return NaN;
      // "1.500" could mean 1.5 or 1500, so it is refused; "1.500,25" is clear and accepted
      if (tseps[0] === '.' && !dec) return NaN;
      const groups = intPart.split(/[.,]/);
      if (!/^[1-9]\d{0,2}$/.test(groups[0]) || groups.slice(1).some(g => !/^\d{3}$/.test(g))) return NaN;
      intPart = groups.join('');
    }
    if (intPart === '' && dec) intPart = '0';
    if (!/^\d+$/.test(intPart) || !/^\d{0,2}$/.test(dec)) return NaN;
    const cents = Number(intPart) * 100 + Number((dec + '00').slice(0, 2));
    if (!Number.isSafeInteger(cents)) return NaN;
    return neg ? -cents : cents;
  }
  const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nfShort = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

  function amountHint(input) {
    const hint = document.createElement('div');
    hint.className = 'amount-hint';
    const host = input.closest('.amount-field');
    host ? host.after(hint) : input.parentElement.appendChild(hint);
    const update = () => {
      const v = input.value.trim();
      const c = parseAmount(v);
      hint.className = 'amount-hint' + (v ? (Number.isNaN(c) ? ' bad' : ' ok') : '');
      hint.textContent = !v ? '' : Number.isNaN(c)
        ? 'Not a valid amount. Use a dot for centimes, like 1250.50 (max 2 digits after the dot).'
        : `Read as ${fmt(c, false, true)}`;
    };
    input.addEventListener('input', update);
    update();
  }
  // Privacy mode swaps every amount for a fixed-length mask, so neither size nor digit count leaks.
  const MASK = '••••••';
  const fmt = (cents, sign = false, reveal = false) => {
    if (hidden && !reveal) return `${MASK} ${state.currency}`;
    const s = nf.format(Math.abs(cents) / 100);
    const pre = cents < 0 ? '−' : sign && cents > 0 ? '+' : '';
    return `${pre}${s} ${state.currency}`;
  };
  const fmtShort = units => hidden ? MASK : `${nfShort.format(units)} ${state.currency}`;
  const money = (cents, cls = '', sign = false) => `<span class="money ${cls}">${fmt(cents, sign)}</span>`;

  function balanceOf(acc, upTo) {
    let b = acc.start;
    for (const t of state.txns) {
      if (upTo && t.date > upTo) continue;
      if (t.type === 'in' && t.accountId === acc.id) b += t.amount;
      else if (t.type === 'out' && t.accountId === acc.id) b -= t.amount;
      else if (t.type === 'transfer') {
        if (t.accountId === acc.id) b -= t.amount;
        if (t.toAccountId === acc.id) b += t.amount;
      }
    }
    return b;
  }
  const totalBalance = upTo => state.accounts.reduce((s, a) => s + balanceOf(a, upTo), 0);
  const acc = id => state.accounts.find(a => a.id === id);
  const cat = id => state.categories.find(c => c.id === id);

  // The month a transaction counts in: its own, unless it was marked "count it in the next month"
  // (a salary paid on the 28th is next month's money). Its balance still moves on its real date.
  // For "up to the same day" comparisons it counts from the 1st of the month it counts in.
  const txMonth = t => t.forMonth || monthKey(t.date);
  const txDay = t => (t.forMonth && t.forMonth !== monthKey(t.date) ? t.forMonth + '-01' : t.date);

  // Money in and out for a month ("2026-10"), optionally only up to a date ("2026-10-05").
  function monthTotals(mk, upTo) {
    let inc = 0, out = 0;
    for (const t of state.txns) {
      if (txMonth(t) !== mk || (upTo && txDay(t) > upTo)) continue;
      if (t.type === 'in') inc += t.amount;
      else if (t.type === 'out') out += t.amount;
    }
    return { inc, out };
  }

  // ---------- persistence ----------
  // What to save and where is decided when persist() is called, not when the encryption ends:
  // the vault can lock in between (an auto-lock right after a scheduled entry was added). Then
  // the save still lands, and an opened file still never overwrites this browser's own vault.
  // The chain never rejects, so one failed save cannot stop the ones after it.
  function persist() {
    if (!session || !state) return;
    const key = session, data = state, visit = visitPkg ? visitSeq : 0;
    if (visit) visitDirty = true;
    setSaveStatus('saving');
    saveChain = saveChain.then(async () => {
      try {
        const pkg = await Vault.seal(key, data);
        // never put a package that does not read back in place of the one that works
        if (!(await Vault.check(key, pkg))) throw new Error('the saved copy did not read back');
        if (visit) {
          if (visitPkg && visitSeq === visit) { visitPkg = pkg; setSaveStatus('visit-unsaved'); }
          else if (visitStash && visitStash.seq === visit) visitStash.text = pkg;
          return;
        }
        localStorage.setItem(CACHE_KEY, pkg);
        if (state === data) setSaveStatus('saved');
      } catch (err) {
        console.error(err);
        setSaveStatus('error');
        toast('Could not save in this browser. Download a backup now so nothing is lost.', 'out');
      }
    });
    return saveChain;
  }

  function commit(msg, kind) {
    state.changesSinceBackup = (state.changesSinceBackup || 0) + 1;
    const goals = state.goals ? checkGoals() : { won: [] };
    persist();
    render();
    if (msg) toast(msg, kind);
    // once the money scene of a new transaction (if one plays) is closed
    if (goals.won.length) {
      let waited = 0;
      const go = () => { if ($('#payfx') && !$('#payfx').hidden && (waited += 400) < 90000) return setTimeout(go, 400); goals.won.forEach((g, i) => setTimeout(() => celebrateGoal(g), i * 900)); };
      setTimeout(go, 600);
    }
  }

  function readCache() {
    try { return localStorage.getItem(CACHE_KEY); } catch { return null; }
  }
  // The package the open vault was unlocked from, for password re-checks.
  const currentPkg = () => visitPkg || readCache();

  async function downloadBackup() {
    if (DEMO_MODE) return toast('This is a demo - there is nothing real to back up.');
    await saveChain;
    const was = [state.lastBackup, state.changesSinceBackup];
    state.lastBackup = new Date().toISOString();
    state.changesSinceBackup = 0;
    const snap = JSON.stringify(state);
    const pkg = await Vault.seal(session, state);
    // the file is read back before it is handed over: it must open and hold exactly this vault
    if (!(await Vault.check(session, pkg, snap))) {
      [state.lastBackup, state.changesSinceBackup] = was;
      return toast('This backup did not pass its check, so it was not saved. Nothing changed: try again.', 'out');
    }
    if (visitPkg) { visitPkg = pkg; visitDirty = false; setSaveStatus('visit'); }
    else try { localStorage.setItem(CACHE_KEY, pkg); } catch {}
    const blob = new Blob([pkg], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `money-vault-${todayISO()}.vault`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    render();
    toast('Backup checked and downloaded. Keep it somewhere safe.', 'in');
  }

  function setSaveStatus(s) {
    const el = $('#saveStatus');
    if (!el) return;
    el.dataset.s = s;
    el.querySelector('span').textContent = { saving: 'Saving…', saved: 'Saved · encrypted', error: 'Not saved!', visit: 'Opened from file', 'visit-unsaved': 'File changed · download to keep' }[s];
  }

  // ---------- lock screen ----------
  function showLock(modeName) {
    const cached = readCache();
    const m = modeName || (pendingFile ? 'file' : cached ? 'unlock' : 'create');
    const L = $('#lock');
    resetPrep();
    L.dataset.mode = m;
    $('#lockTitle').textContent = { unlock: 'Welcome back', create: 'Create your vault', file: 'Open backup file' }[m];
    if (m !== 'unlock') quickAdd = null;
    $('#lockSub').textContent = {
      unlock: quickAdd && m === 'unlock' ? `Enter your password, then add your ${{ out: 'money out', in: 'money in', transfer: 'transfer' }[quickAdd]}.` : 'Enter your password to unlock your money.',
      create: 'Choose a strong password. It encrypts everything, and nobody can recover it for you.',
      file: `File: ${pendingFile ? pendingFile.name : ''}. Enter the password it was saved with.`
    }[m];
    $('#lockBtn span').textContent = { unlock: 'Unlock', create: 'Create vault', file: 'Open file' }[m];
    $('#pw').autocomplete = m === 'create' ? 'new-password' : 'current-password';
    $('#lockErr').textContent = '';
    $('#pw').value = '';
    $('#pw2').value = '';
    $('#ack').checked = false;
    updateStrength();
    $('#newVaultBtn').hidden = m === 'create';
    $('#backToUnlock').hidden = !(m !== 'unlock' && cached);
    $('#reopenVisit').hidden = !(visitStash && m === 'unlock');
    if (visitStash) $('#reopenVisit').textContent = `Reopen ${visitStash.name} (unsaved changes)`;
    $('#app').hidden = true;
    L.hidden = false;
    L.classList.remove('leaving');
    document.body.classList.add('locked');
    Scene3D.setMode('lock');
    anchorCoin();
    setTimeout(() => $('#pw').focus(), 350);
  }

  function anchorCoin() {
    const card = $('.lock-card');
    // offsetTop ignores the card's entrance animation offset.
    if (card && !$('#lock').hidden) Scene3D.setLockTop((card.offsetTop - window.scrollY) / innerHeight);
  }

  function strength(pw) {
    let s = 0;
    if (pw.length >= 8) s++;
    if (pw.length >= 12) s++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++;
    if (/\d/.test(pw)) s++;
    if (/[^A-Za-z0-9]/.test(pw)) s++;
    if (pw.length >= 16) s++;
    return Math.min(4, Math.floor(s * 0.75));
  }
  // Passwords that are guessed first by anyone trying: the most used ones in the world (English,
  // French, Arabic in Latin letters), and words tied to this app. Compared without digits, symbols,
  // spaces or capitals, so "Password123!" and "p@ssword" count too.
  const COMMON_PW = new Set(('password passw0rd motdepasse azerty qwerty qwertyuiop azertyuiop iloveyou jetaime admin administrator welcome bienvenue ' +
    'letmein monkey dragon football soccer baseball sunshine princess master shadow superman batman starwars trustno abc abcdef abcdefgh ' +
    'secret secure security login user guest test changeme default hello bonjour salut soleil chocolat loveyou marrakech casablanca rabat ' +
    'maroc morocco maghreb allah bismillah habibi hamdoulah money vault moneyvault banque bank cash dirham euro dollar wallet portefeuille ' +
    'mohamed mohammed ahmed youssef fatima').split(' '));
  // Pure: why a new password is refused, or '' when it is fine.
  function passwordProblem(pw) {
    pw = String(pw || '');
    if (pw.length < 8) return 'Use at least 8 characters.';
    const letters = pw.toLowerCase().replace(/[^a-z]/g, '').replace(/^(.)\1+$/, '$1');
    if (/^\d+$/.test(pw)) return 'Numbers only are guessed in seconds. Use a short sentence of your own instead.';
    if (/^(.)\1+$/.test(pw)) return 'One character repeated is guessed at once. Use a short sentence of your own instead.';
    const seqs = '0123456789 abcdefghijklmnopqrstuvwxyz qwertyuiop azertyuiop asdfghjkl qsdfghjklm zxcvbnm';
    const low = pw.toLowerCase();
    if (low.length <= 12 && (seqs.includes(low) || seqs.includes([...low].reverse().join('')))) return 'A run of keys or letters is guessed at once. Use a short sentence of your own instead.';
    // the word itself, with look-alike signs read as letters ("p@ssw0rd" is "password")
    const LEET = { '@': 'a', '4': 'a', '$': 's', '5': 's', '0': 'o', '1': 'i', '!': 'i', '3': 'e', '7': 't', '8': 'b' };
    const core = low.replace(/^[^a-z@$]+|[^a-z]+$/g, '').replace(/[@$!0134578]/g, c => LEET[c]).replace(/[^a-z]/g, '');
    if (COMMON_PW.has(letters) || COMMON_PW.has(core)) return 'This is one of the first passwords anyone tries. Use a short sentence of your own instead.';
    if (strength(pw) < 1) return 'Too easy to guess. A short sentence of your own (four words or more) works well.';
    return '';
  }
  function updateStrength() {
    const s = $('#pw').value ? strength($('#pw').value) : -1;
    const bar = $('#strength');
    bar.dataset.s = s;
    // while a new password is typed, say at once why it would be refused
    const why = s >= 0 && $('#lock').dataset.mode === 'create' && $('#pw').value.length >= 8 ? passwordProblem($('#pw').value) : '';
    if (why) bar.dataset.s = 0;
    $('#strengthLabel').textContent = s < 0 ? 'At least 8 characters. A short sentence works well.' : why ? `Not accepted: ${why}` : ['Very weak', 'Weak', 'Okay', 'Strong', 'Very strong'][s];
  }

  function shake(msg) {
    $('#lockErr').textContent = msg;
    const card = $('.lock-card');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }

  let upgradeSeal = false, recoveryUsed = null;
  async function onLockSubmit(e) {
    e.preventDefault();
    const m = $('#lock').dataset.mode;
    const pw = $('#pw').value;
    const btn = $('#lockBtn');
    if (m === 'create') {
      const why = passwordProblem(pw);
      if (why) return shake(why);
      if (pw !== $('#pw2').value) return shake('The two passwords are different.');
      if (!$('#ack').checked) return shake('Tick the box to confirm you understand.');
    } else if (!pw) return shake('Type your password.');

    btn.classList.add('busy');
    btn.disabled = true;
    try {
      if (m === 'create') {
        session = await Vault.createSession(pw);
        state = freshState($('#currencyPick').value);
        await persist();
      } else {
        const pkg = m === 'file' ? pendingFile.text : readCache();
        const res = await Vault.open(pw, pkg);
        // two-step unlock, when it is on: nothing is shown until the code is right
        const two = res.data.settings && res.data.settings.totp;
        let usedRecovery = false;
        if (two) {
          const how = await askSecondStep(two);
          if (!how) return shake('Two-step unlock was not passed. The vault stays locked.');
          usedRecovery = how === 'recovery';
        }
        state = migrate(res.data);
        session = res.session;
        if (usedRecovery) recoveryUsed = state.settings.totp.recovery.length;
        if (Vault.needsUpgrade(session)) { session = await Vault.createSession(pw); upgradeSeal = true; }
        visitPkg = null;
        if (m === 'file') {
          // Never overwrite the vault this browser already holds: the file opens on its own.
          // An empty browser (a new PC) keeps the file as its vault, as before.
          if (readCache() && readCache() !== pkg) {
            visitPkg = pkg;
            visitName = pendingFile.name;
            visitSeq++;
            // reopened after an auto-lock: its changes are still not downloaded
            visitDirty = !!pendingFile.unsaved;
          } else try { localStorage.setItem(CACHE_KEY, pkg); } catch {}
          if (pendingFile.unsaved) visitStash = null;
          pendingFile = null;
        }
      }
      await openVault(m === 'create');
      // saved again at once with the stronger key (an opened backup file is saved when you download it)
      if (upgradeSeal) { upgradeSeal = false; if (!visitPkg) persist(); }
      // a recovery code works once: save that it is used up, and say how many are left
      if (recoveryUsed !== null) {
        const left = recoveryUsed; recoveryUsed = null;
        persist();
        toast(left ? `Recovery code used. ${left} left. Check your authenticator in Settings.` : 'That was your last recovery code. Turn two-step unlock off and on again for new ones.', 'out');
      }
    } catch (err) {
      resetPrep();   // bring the form back if the padlock was showing
      clearDoors();
      if (err.message === 'WRONG_PASSWORD') shake('Wrong password. Try again.');
      else if (err.message === 'NOT_A_VAULT') shake('That file is not a Money Vault backup.');
      else { console.error(err); shake('Something went wrong opening the vault.'); }
    } finally {
      btn.classList.remove('busy');
      btn.disabled = false;
    }
  }

  // ---------- two-step unlock (authenticator app) ----------
  // Asked after the password, when it is on. Resolves 'code', 'recovery', or null (given up, or
  // too many wrong tries). A used recovery code is taken off the list it was passed.
  function askSecondStep(two) {
    return new Promise(resolve => {
      let settled = false, tries = 0;
      const finish = v => { if (settled) return; settled = true; closeModal('dialog-root'); resolve(v); };
      openModal(`
        <h2>Two-step unlock</h2>
        <p class="muted small">Type the 6-digit code from your authenticator app. Lost your phone? Type one of your recovery codes.</p>
        <form id="tsForm" class="form" autocomplete="off">
          <label class="field"><span>Code</span><input class="input" id="tsCode" inputmode="numeric" autocomplete="one-time-code" maxlength="13" autofocus></label>
          <p class="error" id="tsErr" role="alert"></p>
          <div class="row-btns end"><button type="button" class="btn" id="tsNo">Cancel</button><button class="btn primary">Unlock</button></div>
        </form>`, m => {
        $('#tsNo', m).addEventListener('click', () => finish(null));
        $('#tsForm', m).addEventListener('submit', async e => {
          e.preventDefault();
          const typed = $('#tsCode', m).value;
          if (await TOTP.verify(two.secret, typed)) return finish('code');
          const i = await TOTP.findRecovery(two.recovery, typed);
          if (i > -1) { two.recovery.splice(i, 1); return finish('recovery'); }
          if (++tries >= 5) return finish(null);
          $('#tsErr', m).textContent = 'That code is not right. Wait for the next one and try again. Check that your phone clock is on automatic.';
          $('#tsCode', m).value = '';
        });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(null));
    });
  }

  // Turning it on: your password, then the setup key into the authenticator, then a code from it
  // to prove it works, then the recovery codes. Nothing is saved until the last step.
  async function setUpTwoStep() {
    if (!(await confirmVaultPassword('Turn on two-step unlock'))) return;
    await new Promise(r => setTimeout(r, 300));
    const secret = TOTP.newSecret();
    const codes = TOTP.newRecoveryCodes();
    openModal(`
      <h2>Set up your authenticator</h2>
      <p class="muted small">In Google Authenticator, Microsoft Authenticator or a similar app, choose <b>Enter a setup key</b>. Name: Money Vault. Type: time based.</p>
      <div class="ts-key" id="tsKey">${secret.match(/.{4}/g).join(' ')}</div>
      <div class="row-btns"><button type="button" class="btn" id="tsCopy">Copy the key</button><a class="btn support-link" href="${esc(TOTP.uri(secret))}">Open in my authenticator</a></div>
      <form id="tsSetup" class="form" autocomplete="off">
        <label class="field"><span>Then type the 6-digit code it shows</span><input class="input" id="tsFirst" inputmode="numeric" autocomplete="one-time-code" maxlength="7"></label>
        <p class="error" id="tsSetErr" role="alert"></p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Check the code</button></div>
      </form>`, m => {
      $('#tsCopy', m).addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(secret); toast('Key copied. Clear your clipboard after pasting it.'); }
        catch { toast('Could not copy. Type the key by hand.'); }
      });
      $('#tsSetup', m).addEventListener('submit', async e => {
        e.preventDefault();
        if (!(await TOTP.verify(secret, $('#tsFirst', m).value))) return ($('#tsSetErr', m).textContent = 'That code does not match. Check the key you typed and your phone clock.');
        closeModal();
        setTimeout(() => showRecoveryCodes(secret, codes), 320);
      });
    });
  }
  function showRecoveryCodes(secret, codes) {
    if (!state) return;
    openModal(`
      <h2>Save your recovery codes</h2>
      <p class="muted small">If you lose your phone, each code opens the vault once. Write them on paper. They are shown only now. Without your phone and these codes you cannot get in.</p>
      <ol class="ts-codes">${codes.map(c => `<li>${c}</li>`).join('')}</ol>
      <label class="ts-saved"><input type="checkbox" id="tsSaved"> I have written them down</label>
      <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn primary" id="tsDone" disabled>Turn on</button></div>`, m => {
      $('#tsSaved', m).addEventListener('change', e => ($('#tsDone', m).disabled = !e.target.checked));
      $('#tsDone', m).addEventListener('click', async () => {
        const recovery = await Promise.all(codes.map(TOTP.hashCode));
        if (!state) return;
        state.settings.totp = { secret, recovery };
        closeModal();
        commit('Two-step unlock is on', 'in');
      });
    });
  }
  // Turning it off needs a current code (or a recovery code), so an open vault left alone is not enough
  async function turnOffTwoStep() {
    const two = state.settings.totp;
    if (!two || !(await askSecondStep({ secret: two.secret, recovery: [...two.recovery] })) || !state) return;
    delete state.settings.totp;
    commit('Two-step unlock is off', 'out');
  }

  function migrate(d) {
    d.settings = d.settings || { autoLockMin: 10 };
    if (d.settings.pinFails == null) d.settings.pinFails = 0;
    if (d.settings.alertEmail == null) d.settings.alertEmail = '';
    d.txns = d.txns || [];
    d.accounts = d.accounts || [];
    d.categories = d.categories || [];
    d.scheduled = d.scheduled || [];
    d.goals = d.goals || [];
    d.debts = d.debts || [];
    // once per vault: older vaults gave several categories the same colour
    if (!d.settings.catColors) { colourCategories(d.categories); d.settings.catColors = 2; }
    return d;
  }

  // ---------- scheduled money in / out ----------
  // On its day (the first time the vault is open on or after it) a scheduled entry asks first:
  // Approve adds it as planned, Adjust changes this one's amount or date, Drop skips this one.
  // "Decide later" asks again next time. A missed day is asked with its own date. "Every month"
  // keeps the day it was set on: the 31st becomes the 30th in April, then the 31st again in May.
  // An entry marked "count it in the next month" makes transactions that count in the month after
  // their date (see txMonth).
  const REPEATS = [['once', 'Only once'], ['week', 'Every week'], ['month', 'Every month'], ['year', 'Every year']];
  const repeatLabel = r => (REPEATS.find(x => x[0] === r) || REPEATS[0])[1];
  function nextDate(s) {
    const [y, m, d] = s.next.split('-').map(Number);
    if (s.repeat === 'week') return isoLocal(new Date(y, m - 1, d + 7, 12));
    if (s.repeat !== 'month' && s.repeat !== 'year') return null;
    const t = new Date(y, m - 1 + (s.repeat === 'year' ? 12 : 1), 1, 12);
    t.setDate(Math.min(s.day || d, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()));
    return isoLocal(t);
  }
  // Pure: what is due up to `today`. Returns the transactions to add and the entries still waiting.
  function dueScheduled(list, today) {
    const added = [], keep = [];
    for (const s0 of list) {
      const s = { ...s0 };
      for (let n = 0; s.next && s.next <= today && n < 1000; n++) {
        added.push(occurrenceTx(s));
        s.next = nextDate(s);
      }
      if (s.next) keep.push(s);
    }
    return { added, keep };
  }
  // the transaction one occurrence becomes (over: this one's adjusted amount or date)
  function occurrenceTx(s, over = {}) {
    const date = over.date || s.next;
    const t = { id: uid(), type: s.type, amount: over.amount ?? s.amount, accountId: s.accountId, categoryId: s.categoryId,
      date, note: s.note, created: new Date().toISOString(), scheduled: s.id };
    if (s.nextMonth) t.forMonth = shiftMonth(monthKey(date), 1);
    return t;
  }
  // the occurrences waiting for a decision, oldest first
  const dueNow = () => state.scheduled.filter(s => s.next && s.next <= todayISO()).sort((a, b) => a.next.localeCompare(b.next));
  let reviewing = false, decideLater = false;
  // fresh: right after unlocking (anything put off with "Decide later" is asked again)
  function runScheduled(fresh) {
    if (!state) return;
    if (fresh) decideLater = false;
    const live = state.scheduled.filter(s => acc(s.accountId));   // an entry whose account was removed is dropped
    if (live.length !== state.scheduled.length) { state.scheduled = live; commit(); }
    if (reviewing || decideLater || !dueNow().length) return;
    // never on top of a form, a dialog or a money scene: the 10-second check asks once they close
    const busy = () => !$('#modal-root').hidden || !$('#dialog-root').hidden || ($('#payfx') && !$('#payfx').hidden) || $('#eyeMenu');
    if (busy()) return;
    reviewing = true;
    setTimeout(() => { reviewing = false; if (state && !busy()) reviewDue(dueNow()[0]); }, fresh ? 1100 : 0);
  }
  function advanceScheduled(s) {
    const n = nextDate(s);
    if (n) s.next = n;
    else state.scheduled = state.scheduled.filter(x => x !== s);
  }
  function reviewDue(s) {
    if (!s || !state.scheduled.includes(s) || $('#dialog-root .due')) return;
    const waiting = dueScheduled(dueNow(), todayISO()).added.length;   // every waiting date, not just entries
    const c = cat(s.categoryId), a = acc(s.accountId), name = s.note || c?.name || 'Scheduled entry';
    const sign = s.type === 'in' ? 1 : -1;
    const counts = s.nextMonth ? monthLong(shiftMonth(monthKey(s.next), 1)) : null;
    let decided = false;   // Approve, Save or Drop; any other way of closing is "decide later"
    openModal(`
      <div class="due" data-t="${s.type}">
        <p class="due-eyebrow">${s.type === 'in' ? 'Money in' : 'Money out'} is due${waiting > 1 ? ` · 1 of ${waiting}` : ''}</p>
        <div class="due-head">
          <div class="tx-badge" style="--c:${c?.color || '#8a93a8'}">${esc((c?.name || '?').slice(0, 1))}</div>
          <div><h2>${esc(name)}</h2><p class="muted small">${esc(niceDate(s.next))} · ${esc(a?.name || '?')} · ${esc(repeatLabel(s.repeat))}</p></div>
        </div>
        <div class="due-amt money ${s.type === 'in' ? 'pos' : 'neg'}">${fmt(sign * s.amount, s.type === 'in')}</div>
        ${counts ? `<p class="due-month">Counts in <b>${esc(counts)}</b></p>` : ''}
        <form class="due-adjust form" id="dueForm" hidden>
          <div class="two">
            <label class="field"><span>Amount this time</span><input class="input" id="dueAmount" inputmode="decimal" autocomplete="off" placeholder="${hidden ? 'Same as planned' : (s.amount / 100).toFixed(2)}"></label>
            <label class="field"><span>Date</span><input type="hidden" id="dueDate" value="${s.next}"><button type="button" class="input" id="dueDateBtn" aria-label="Date"></button></label>
          </div>
          ${s.repeat !== 'once' ? '<label class="sw-card mini"><input type="checkbox" role="switch" id="dueKeep"><span class="sw-txt"><b>Use this amount from now on</b><small>For a raise or a new price</small></span><span class="sw-track" aria-hidden="true"><i></i></span></label>' : ''}
          <p class="error" id="dueErr"></p>
        </form>
        <div class="row-btns due-btns">
          <button type="button" class="btn danger" data-due="drop">Drop</button>
          <button type="button" class="btn" data-due="adjust">Adjust</button>
          <button type="button" class="btn primary" data-due="ok">Approve</button>
        </div>
        <button type="button" class="link due-later" data-due="later">Decide later</button>
      </div>`, m => {
      amountHint($('#dueAmount', m));
      if (typeof UI !== 'undefined') UI.datePicker($('#dueDateBtn', m), $('#dueDate', m));
      let adjusting = false;
      const next = () => setTimeout(() => runScheduled(), 650);
      const done = (msg, tone) => { closeModal('dialog-root'); commit(msg, tone); };
      m.addEventListener('click', e => {
        const b = e.target.closest('[data-due]');
        if (!b || decided) return;   // a second tap while it closes must not add it twice
        const act = b.dataset.due;
        if (act === 'later') { decideLater = true; closeModal('dialog-root'); return toast('It will ask again next time you open the vault'); }
        if (act === 'drop') {
          decided = true;
          const when = niceDate(s.next);
          advanceScheduled(s);
          // the card is torn into strips (the same shredder as a deleted transaction)
          if (typeof UI !== 'undefined' && !calm) UI.shred(m, { strips: 12 });
          done(`Dropped: ${name}, ${when}`, 'out');
          return next();
        }
        if (act === 'adjust' && !adjusting) {
          adjusting = true;
          $('#dueForm', m).hidden = false;
          b.hidden = true;
          $('[data-due="ok"]', m).textContent = 'Save';
          return $('#dueAmount', m).focus();
        }
        if (act === 'ok') {
          let amount = s.amount, date = s.next;
          if (adjusting) {
            const raw = $('#dueAmount', m).value.trim();
            if (raw) {
              amount = parseAmount(raw);
              if (Number.isNaN(amount)) return ($('#dueErr', m).textContent = 'Fix the amount first: use a dot for centimes, like 1250.50.');
              if (!(amount > 0)) return ($('#dueErr', m).textContent = 'Type an amount above zero, like 125.50');
            }
            date = $('#dueDate', m).value || s.next;
            if ($('#dueKeep', m)?.checked) s.amount = amount;
          }
          decided = true;
          const tx = occurrenceTx(s, { amount, date });
          state.txns.push(tx);
          advanceScheduled(s);
          // saved at once; the card keeps a moment to take an "Approved" stamp, then the coins go
          commit(s.type === 'in' ? `+${fmt(amount)} added` : `${fmt(-amount)} recorded`, s.type === 'in' ? 'in' : 'out');
          const stamp = document.createElement('div');
          stamp.className = 'due-stamp';
          stamp.textContent = adjusting ? 'Saved' : 'Approved';
          $('.due', m).appendChild(stamp);
          const hold = calm ? 0 : 700;
          setTimeout(() => {
            closeModal('dialog-root');
            const flow = flowOnCards(tx);
            setTimeout(flow.run, 350);
          }, hold);
          setTimeout(() => runScheduled(), hold + 2600);
        }
      });
    }, 'dialog-root');
    // closing with the x or a tap outside is "decide later"
    watchDismiss('dialog-root', () => { if (!decided) decideLater = true; });
  }

  // The 3D money animations are prepared once per page load, before the vault opens, so every one
  // plays whole and smooth from its first frame. (Chrome keeps what it prepared: after the first
  // visit this takes about 2 seconds.) The floating 3D background holds still meanwhile, so the
  // graphics chip does one job. onProgress(0..1) moves the ring around the seal (or the padlock).
  const needsFx = () => typeof PayFX !== 'undefined' && PayFX.warm && state.settings.payFx !== false && !PayFX.warmed;
  async function warmFx(onProgress) {
    if (Scene3D.hold) Scene3D.hold('fx-prep', true);
    // an animation problem must never stop the vault from opening
    try { await PayFX.warm((done, total) => onProgress(done / total)); }
    catch (err) { console.warn('Money animations could not be prepared', err); }
    finally { if (Scene3D.hold) Scene3D.hold('fx-prep', false); }
    onProgress(1);
  }

  // Opening the vault with the right password: the vault doors close over the lock screen and stay
  // shut while the scenes are prepared (the gold ring around the seal fills one step per scene),
  // the vault opens behind them, then the doors open onto the Overview.
  async function openVault(isNew) {
    await openVaultDoors(isNew);
    quickAddGo(isNew);
  }
  async function openVaultDoors(isNew) {
    if (!doorsAllowed()) { await prepareFx(); return enterApp(isNew); }
    let sh;
    try { sh = await doorsShut(); } catch { clearDoors(); await prepareFx(); return enterApp(isNew); }
    sh.classList.add('waiting');
    if (needsFx()) {
      const cap = sh.querySelector('.vs-cap');
      cap.textContent = 'Getting your vault ready';
      sh.classList.add('preparing');
      await warmFx(p => sh.style.setProperty('--p', p));
      cap.textContent = 'Ready';
      await new Promise(r => setTimeout(r, 300));   // the full ring is seen for a moment
    }
    await enterApp(isNew, true);   // behind the closed doors, at once
    await doorsOpen(sh);
  }

  // When the doors cannot play (reduced motion, a hidden tab), the scenes are prepared quietly.
  async function prepareFx() {
    if (needsFx()) await warmFx(() => {});
  }
  function resetPrep() {
    $('.lock-card')?.classList.remove('preparing');   // (the old padlock; kept harmless)
  }

  // instant: behind the closed vault doors, without the lock card's own exit
  async function enterApp(isNew, instant) {
    $('#pw').value = '';
    $('#pw2').value = '';
    const L = $('#lock');
    if (!instant) {
      L.classList.add('leaving');
      Scene3D.setMode('unlocking');
      await new Promise(r => setTimeout(r, 750));
    }
    resetPrep();
    L.hidden = true;
    document.body.classList.remove('locked');
    $('#app').hidden = false;
    Scene3D.setMode('dash');
    shownTotal = 0;
    lastActivity = Date.now();
    view = 'overview';
    shownView = null;   // opening the vault is not a tab change: nothing slides out
    hidden = true;
    shapes = false;
    syncEye();
    render(true);
    if (state.goals && checkGoals().changed) persist();   // already reached before: marked, not celebrated
    setSaveStatus(visitPkg ? (visitDirty ? 'visit-unsaved' : 'visit') : 'saved');
    if (quickAdd && !isNew) decideLater = false; else runScheduled(true);
    if (isNew) setTimeout(() => openAccountsSetup(), 900);
  }

  // ---------- quick add from the home screen ----------
  // The installed app's icon has shortcuts (long-press on a phone, right-click on a laptop):
  // "Money out", "Money in", "Transfer". Each opens the app at ./?add=out|in|transfer. The vault
  // still asks for its password first; the add form then opens by itself, once.
  // Pure: the kind asked for in an address's query, or null for anything else.
  function quickAddType(search) {
    const v = (/[?&]add=([^&#]*)/.exec(String(search || '')) || [])[1];
    return v === 'out' || v === 'in' || v === 'transfer' ? v : null;
  }
  let quickAdd = null;
  function readQuickAdd() {
    quickAdd = quickAddType(location.search);
    // the mark is used once: a reload or a re-lock must not open the form again
    if (location.search) { try { history.replaceState(null, '', location.pathname + location.hash); } catch {} }
  }
  function quickAddGo(isNew) {
    const q = quickAdd;
    quickAdd = null;
    if (!q || isNew || !state) return;
    setTimeout(() => {
      if (!state || !$('#modal-root').hidden) return;
      openTx(null, q === 'transfer' && state.accounts.length < 2 ? 'out' : q);
    }, 350);
  }

  // ---------- the vault doors ----------
  // Two heavy brushed-metal doors that slam shut from the top and the bottom, with a gold seam and
  // a gold seal that turns into place; then they open again. Locking closes them over your money
  // and opens them onto the lock screen. Unlocking closes them over the lock screen, keeps them
  // shut while the 3D scenes are prepared (a thin gold ring around the seal fills one step per
  // scene; nothing spins, so nothing can stutter while the graphics chip is busy), then opens
  // them onto the Overview.
  const DOOR_SHUT = 'cubic-bezier(.7, 0, .84, .3)', DOOR_OPEN = 'cubic-bezier(.16, 1, .3, 1)';
  async function doorsShut() {
    const sh = document.createElement('div');
    sh.className = 'vault-shutter';
    sh.setAttribute('aria-hidden', 'true');
    sh.innerHTML = '<i class="vs-door vs-top"></i><i class="vs-door vs-bot"></i>'
      + '<b class="vs-seal"><svg class="vs-prog" viewBox="0 0 120 120"><circle class="vs-track" cx="60" cy="60" r="56" pathLength="100"/><circle class="vs-bar" cx="60" cy="60" r="56" pathLength="100"/></svg>'
      + '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="21"/><circle cx="32" cy="32" r="6"/><path d="M36 28l11-11M28 28 17 17M28 36 17 47M36 36l11 11"/></svg></b>'
      + '<p class="vs-cap"></p>';
    document.body.appendChild(sh);
    const [top, bot, seal] = sh.children;
    await Promise.all([
      top.animate([{ transform: 'translateY(-101%)' }, { transform: 'translateY(0)' }], { duration: 360, easing: DOOR_SHUT, fill: 'forwards' }).finished,
      bot.animate([{ transform: 'translateY(101%)' }, { transform: 'translateY(0)' }], { duration: 360, easing: DOOR_SHUT, fill: 'forwards' }).finished,
    ]);
    sh.classList.add('shut');   // the thud: a quick shake and a gold line along the seam
    await seal.animate([
      { opacity: 0, transform: 'translate(-50%, -50%) scale(.3) rotate(-120deg)' },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1.08) rotate(10deg)', offset: .65 },
      { opacity: 1, transform: 'translate(-50%, -50%) scale(1) rotate(0deg)' },
    ], { duration: 440, easing: 'ease-out', fill: 'forwards' }).finished;
    return sh;
  }
  async function doorsOpen(sh) {
    const [top, bot, seal] = sh.children;
    sh.classList.remove('waiting');
    seal.animate([{ opacity: 1 }, { opacity: 0, transform: 'translate(-50%, -50%) scale(.85)' }], { duration: 260, fill: 'forwards' });
    await Promise.all([
      top.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-101%)' }], { duration: 640, delay: 40, easing: DOOR_OPEN, fill: 'forwards' }).finished,
      bot.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(101%)' }], { duration: 640, delay: 40, easing: DOOR_OPEN, fill: 'forwards' }).finished,
    ]);
    sh.remove();
  }
  const doorsAllowed = () => !calm && document.visibilityState === 'visible' && !$('.vault-shutter');
  const clearDoors = () => $$('.vault-shutter').forEach(x => x.remove());

  // Locking: the doors close over your money, which leaves the screen as they meet.
  function lock() {
    if (!state || !doorsAllowed() || $('#app').hidden) return lockNow();
    let locked = false;
    const doLock = () => { if (!locked) { locked = true; lockNow(); } };
    const backstop = setTimeout(() => { doLock(); clearDoors(); }, 4000);   // never stuck half-shut
    doorsShut().then(async sh => {
      doLock();
      await new Promise(r => setTimeout(r, 110));
      await doorsOpen(sh);
      clearTimeout(backstop);
    }).catch(() => { clearTimeout(backstop); doLock(); clearDoors(); });
  }

  // Locks right away. An opened file whose changes were never downloaded is kept in memory, so the
  // lock screen can reopen it instead of losing them.
  function lockNow() {
    if (visitPkg && visitDirty) visitStash = { name: visitName, text: visitPkg, seq: visitSeq };
    state = null;
    session = null;
    visitPkg = null;
    visitDirty = false;
    hidden = true;
    shapes = false;
    if ($('#eyeMenu')) $('#eyeMenu')._close();
    Object.keys(cardMonth).forEach(k => (cardMonth[k] = null));
    $$('.view').forEach(v => (v.innerHTML = ''));
    closeModal();
    closeModal('dialog-root');   // a PIN pad, a due entry or a question left open must not stay over the lock screen
    showLock('unlock');
  }

  // ---------- rendering ----------
  // Tab changes: the page you leave slides out toward where you came from while the new one sweeps in
  // from the side you are going to (Overview, Transactions, Accounts, Settings, left to right).
  const VIEW_ORDER = ['overview', 'txns', 'accounts', 'settings'];
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shownView = null;
  function viewOut(old, dir) {
    const box = $('.content').getBoundingClientRect(), r = old.getBoundingClientRect();
    old.hidden = false;
    old.classList.remove('enter');
    Object.assign(old.style, { position: 'absolute', top: `${r.top - box.top}px`, left: `${r.left - box.left}px`, width: `${r.width}px`, pointerEvents: 'none', zIndex: '0' });
    old.setAttribute('aria-hidden', 'true');
    const a = old.animate([
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: `translateX(${-dir * 70}px) scale(.965)` },
    ], { duration: 300, easing: 'cubic-bezier(.5, 0, .9, .4)', fill: 'forwards' });
    const done = () => {
      if (old._out !== done) return;
      clearTimeout(backstop);
      a.cancel();
      old._out = null;
      ['position', 'top', 'left', 'width', 'pointerEvents', 'zIndex'].forEach(k => (old.style[k] = ''));
      old.removeAttribute('aria-hidden');
      if (shownView !== old.id.slice(5)) old.hidden = true;
    };
    old._out = done;
    a.finished.then(done, () => {});
    const backstop = setTimeout(done, 420);   // a slow or covered window never keeps the old page
  }

  function render(entrance) {
    if (!state) return;
    const was = shownView;
    shownView = view;
    const leaving = was && was !== view && !calm && document.visibilityState === 'visible' ? $(`#view-${was}`) : null;
    const dir = leaving ? (VIEW_ORDER.indexOf(view) > VIEW_ORDER.indexOf(was) ? 1 : -1) : 0;
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === view));
    const el = $(`#view-${view}`);
    $$('.view').forEach(v => v._out && v._out());   // tabs clicked quickly: what was still leaving is gone at once
    if (leaving) viewOut(leaving, dir);
    $$('.view').forEach(v => { if (v !== leaving) v.hidden = v.id !== `view-${view}`; });
    document.body.classList.toggle('privacy', hidden);
    document.body.classList.toggle('shapes', hidden && shapes);
    el.innerHTML = { overview: viewOverview, txns: viewTxns, accounts: viewAccounts, settings: viewSettings }[view]();
    el.style.setProperty('--dx', `${dir * 46}px`);
    el.classList.toggle('side', !!dir);
    el.classList.remove('enter');
    clearTimeout(el._enterDone);
    // once the entrance has played, the panels hand over to the scroll effect (style.css)
    if (entrance !== false) { void el.offsetWidth; el.classList.add('enter'); el._enterDone = setTimeout(() => el.classList.remove('enter'), 2000); }
    after(view);
    bindTilt(el);
    updateBackupNudge();
    // Optional hook for 3D scenes that draw the accounts themselves .
    // In privacy mode only the colours go out, so the 3D can't leak relative balances.
    if (Scene3D.setAccounts) Scene3D.setAccounts(state.accounts.map(a => ({ id: a.id, color: a.color, bal: hidden ? 1 : Math.max(0, balanceOf(a)) })));
  }

  function updateBackupNudge() {
    const n = state.changesSinceBackup || 0;
    const b = $('#backupBtn');
    b.classList.toggle('nudge', n >= 5);
    b.title = state.lastBackup ? `Last backup: ${new Date(state.lastBackup).toLocaleString()} (${n} changes since)` : 'No backup file downloaded yet';
  }

  function stagger(i) { return `style="--i:${i}"`; }

  // "2026-10" when today is in November
  function prevMonthKey() {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
    return isoLocal(d).slice(0, 7);
  }
  // Last month up to the same day as today, so "vs last month" compares like with like
  // (on the 5th, the first 5 days of last month, not all of it).
  function prevMonthToDay() {
    const pk = prevMonthKey();
    return monthTotals(pk, `${pk}-${String(new Date().getDate()).padStart(2, '0')}`);
  }
  // ▲/▼ with the percentage, so the direction never depends on colour alone
  // against a tiny amount last month (a few centimes) the percent is meaningless: 744 vs 0.13
  // would read +572,208%, so anything past 999% shows as "999%+"
  const pctText = p => (Math.abs(p) > 999 ? '999%+' : Math.abs(p) + '%');
  function deltaChip(cur, prev, badWhenUp) {
    if ((hidden && !shapes) || !prev) return '';
    const pct = Math.round(((cur - prev) / prev) * 100);
    if (!pct) return '<em class="delta flat" title="Same as last month by this day">=</em>';
    const up = pct > 0;
    return `<em class="delta ${up === badWhenUp ? 'bad' : 'good'}" title="Compared with last month up to the same day">${up ? '▲' : '▼'} ${pctText(pct)}</em>`;
  }
  const RANGES = [['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['1y', '1Y'], ['all', 'All']];
  let lineRange = '3m';

  // ---------- month switcher on the Overview's month cards ----------
  // "Where it went", the month flow and the numbers card can each step back through past months
  // on their own. null means this month.
  const cardMonth = { donut: null, flow: null, stats: null };
  const curMonth = () => monthKey(todayISO());
  const cmk = k => cardMonth[k] || curMonth();
  const shiftMonth = (mk, n) => { const d = new Date(mk + '-15T12:00:00'); d.setMonth(d.getMonth() + n); return isoLocal(d).slice(0, 7); };
  const monthLong = mk => new Date(mk + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  // the month a card talks about, in words: "this month" or "October 2026"
  const monthWords = mk => (mk === curMonth() ? 'this month' : `in ${monthLong(mk)}`);
  function firstMonth() {
    let m = curMonth();
    for (const t of state.txns) if (txMonth(t) < m) m = txMonth(t);
    return m;
  }
  function monthStep(k) {
    const mk = cmk(k), cur = mk === curMonth();
    return `<div class="month-step" id="ms-${k}" role="group" aria-label="Month">
      <button type="button" data-act="month-prev" data-id="${k}" aria-label="Previous month" ${mk <= firstMonth() ? 'disabled' : ''}>‹</button>
      <button type="button" class="ms-label" data-act="month-now" data-id="${k}" ${cur ? 'disabled' : 'title="Back to this month"'}>${cur ? 'This month' : esc(monthLong(mk))}</button>
      <button type="button" data-act="month-next" data-id="${k}" aria-label="Next month" ${cur ? 'disabled' : ''}>›</button>
    </div>`;
  }
  // only the card that changed month is redrawn
  // Stepping through months slides the card's contents in from the side you step to (earlier
  // months come from the left, like turning back a page), and the month name slides with them.
  function setCardMonth(k, mk) {
    const was = cmk(k);
    cardMonth[k] = mk >= curMonth() ? null : mk;
    const step = $('#ms-' + k);
    if (!step) return;
    const card = step.closest('.panel');
    step.outerHTML = monthStep(k);
    if (k === 'donut') drawDonut();
    else if (k === 'flow') drawFlow();
    else { const box = $('#statsBox'); box.innerHTML = statsHTML(); box.classList.remove('flip'); void box.offsetWidth; box.classList.add('flip'); }
    const dir = cmk(k) > was ? 1 : cmk(k) < was ? -1 : 0;
    if (!dir || calm || !card) return;
    const label = $(`#ms-${k} .ms-label`);
    if (label) label.animate([{ opacity: 0, transform: `translateX(${dir * 14}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    if (k === 'stats') return;   // the numbers card has its own flip
    [...card.children].filter(c => !c.contains($('#ms-' + k))).forEach((c, i) => c.animate(
      [{ opacity: 0, transform: `translateX(${dir * 34}px)` }, { opacity: 1, transform: 'none' }],
      { duration: 520, delay: i * 45, easing: 'cubic-bezier(.16, 1, .3, 1)', fill: 'backwards' }));
  }

  function statsHTML() {
    const mk = cmk('stats'), cur = mk === curMonth();
    const { out } = monthTotals(mk), prev = monthTotals(shiftMonth(mk, -1));
    // this month: per day so far; a past month: over all its days
    const days = cur ? new Date().getDate() : new Date(+mk.slice(0, 4), +mk.slice(5, 7), 0).getDate();
    const avg = days ? Math.round(out / days) : 0;
    const delta = prev.out ? Math.round(((out - prev.out) / prev.out) * 100) : null;
    return `
      <div><span class="muted">Average spent per day</span>${money(avg)}</div>
      <div><span class="muted">Vs the month before</span>${hidden && !shapes ? '<span class="money">•••</span>' : `<span class="money ${delta == null ? '' : delta > 0 ? 'neg' : 'pos'}">${delta == null ? 'No data yet' : (delta > 0 ? '+' : delta < 0 ? '-' : '') + pctText(delta) + ' spending'}</span>`}</div>
      <div><span class="muted">Transactions</span><span class="money">${state.txns.filter(t => txMonth(t) === mk).length}</span></div>
      <div><span class="muted">Biggest expense</span>${biggestOut(mk)}</div>`;
  }

  // Scheduled money still to come this month (also one that is due but not approved yet): it is
  // counted in this month's top numbers right away, marked as planned, but stays off the account
  // cards, the charts and the transaction list until it really happens. Every occurrence counts
  // (a weekly entry, four times). Its "count it in next month" switch does not move it here:
  // these numbers say what this month brings.
  function plannedThisMonth() {
    const mk = curMonth(), out = { inc: 0, out: 0, inDays: [], outDays: [] };
    for (const s0 of state.scheduled) {
      if (!acc(s0.accountId) || (s0.type !== 'in' && s0.type !== 'out')) continue;
      const s = { ...s0 };
      for (let n = 0; s.next && monthKey(s.next) <= mk && n < 62; n++) {
        if (monthKey(s.next) === mk) {
          if (s.type === 'in') { out.inc += s.amount; out.inDays.push(s.next); }
          else { out.out += s.amount; out.outDays.push(s.next); }
        }
        s.next = nextDate(s);
      }
    }
    return out;
  }
  const shortDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const planWhen = days => (days.length === 1 ? shortDay(days[0]) : `${days.length} dates, next ${shortDay(days.slice().sort()[0])}`);
  const planLine = text => `<span class="plan"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>${text}</span>`;

  // ---------- money lent and borrowed ----------
  // A debt: a person, a direction ('lent': they owe you, 'borrowed': you owe them), an amount
  // (centimes), its date, an optional due date, a note, and the payments back so far
  // (paid: [{ amount, date }]). Pure: where a debt stands.
  function debtState(amount, paid, due, today) {
    const back = Math.min(amount, (paid || []).reduce((n, x) => n + x.amount, 0));
    const left = amount - back, done = left <= 0;
    return { back, left, done, late: !done && !!due && due < today, share: amount > 0 ? back / amount : 0 };
  }
  // the real movements go under one category per direction, made the first time it is needed
  function debtCat(type) {
    let c = state.categories.find(x => x.name === 'Lending & debts' && x.type === type);
    if (!c) { c = { id: uid(), name: 'Lending & debts', type, color: catColor('Lending & debts ' + type, state.categories.map(x => x.color)) }; state.categories.push(c); }
    return c.id;
  }
  let showSettled = false;
  function debtsHTML() {
    const today = todayISO();
    const all = state.debts.map(d => ({ d, ...debtState(d.amount, d.paid, d.due, today) }));
    const open = all.filter(x => !x.done).sort((a, b) => (b.late - a.late) || (a.d.due || '9999').localeCompare(b.d.due || '9999') || a.d.date.localeCompare(b.d.date));
    const settled = all.filter(x => x.done);
    const head = `<div class="panel-head"><h3>Lent and borrowed</h3><button type="button" class="link" data-act="debt-new">New →</button></div>`;
    if (!all.length) return `${head}<p class="muted small bud-empty">Lent money to someone, or borrowed some? Note it here, with who and how much, and tick it off as it comes back.</p>`;
    const owed = open.filter(x => x.d.dir === 'lent').reduce((n, x) => n + x.left, 0), owe = open.filter(x => x.d.dir !== 'lent').reduce((n, x) => n + x.left, 0);
    const row = (x, i) => {
      const d = x.d, lent = d.dir === 'lent';
      const due = d.due ? `${x.late ? 'Was due' : 'Due'} ${esc(niceDate(d.due))}` : '';
      return `
      <li class="debt ${lent ? 'lent' : 'owed'} ${x.late ? 'late' : ''} ${x.done ? 'done' : ''}" style="--i:${i}">
        <button type="button" class="debt-main" data-act="debt-edit" data-id="${d.id}" title="Change or delete">
          <span class="debt-av" aria-hidden="true">${esc((d.person || '?').trim().slice(0, 1).toUpperCase())}</span>
          <span class="debt-txt"><b>${esc(d.person)}</b>
            <small>${x.done ? 'Settled' : lent ? 'owes you' : 'you owe'}${d.note ? ` · ${esc(d.note)}` : ''}${due && !x.done ? ` · <i class="debt-due">${due}</i>` : ''}</small>
            <span class="debt-bar"><span style="--w:${(x.share * 100).toFixed(1)}%"></span></span></span>
          <span class="debt-nums">${money(x.done ? d.amount : x.left, lent ? 'pos' : 'neg')}${x.back && !x.done ? `<small>of ${esc(fmt(d.amount))}</small>` : ''}</span>
        </button>
        ${x.done ? '' : `<button type="button" class="btn debt-pay" data-act="debt-pay" data-id="${d.id}">${lent ? 'Paid back' : 'Pay back'}</button>`}
      </li>`;
    };
    return `${head}
      <div class="debt-sum">
        <div class="lent"><span>They owe you</span>${money(owed, 'pos')}</div>
        <div class="owed"><span>You owe</span>${money(owe, 'neg')}</div>
      </div>
      ${open.length ? `<ul class="debt-list">${open.map(row).join('')}</ul>` : '<p class="muted small">Everything is settled.</p>'}
      ${settled.length ? `<button type="button" class="link debt-more" data-act="debt-settled">${showSettled ? 'Hide' : 'Show'} settled (${settled.length})</button>${showSettled ? `<ul class="debt-list">${settled.map(row).join('')}</ul>` : ''}` : ''}`;
  }
  const recordOptions = sel => state.accounts.map(a => `<option value="${a.id}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  function openDebtForm(existing) {
    const d = existing || { person: '', dir: 'lent', amount: 0, date: todayISO(), due: '', note: '' };
    openModal(`
      <h2>${existing ? 'Change' : 'Lent or borrowed'}</h2>
      <form id="debtForm" class="form">
        <div class="seg debt-seg" id="debtDir" role="group" aria-label="Direction">
          <button type="button" data-d="lent" class="${d.dir === 'lent' ? 'on' : ''}">I lent money</button>
          <button type="button" data-d="borrowed" class="${d.dir !== 'lent' ? 'on' : ''}">I borrowed money</button>
        </div>
        <div class="two">
          <label class="field"><span id="debtWho">${d.dir === 'lent' ? 'To whom?' : 'From whom?'}</span><input class="input" id="debtPerson" maxlength="40" placeholder="e.g. Yassine" value="${esc(d.person)}" autofocus required></label>
          <label class="field"><span>Amount</span><input class="input" id="debtAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${d.amount ? (d.amount / 100).toFixed(2) : ''}"></label>
        </div>
        <div class="two">
          <label class="field"><span>Date</span><input type="hidden" id="debtDate" value="${d.date}"><button type="button" class="input" id="debtDateBtn" aria-label="Date"></button></label>
          <label class="field"><span>Due (optional)</span><input class="input" id="debtDue" type="date" value="${esc(d.due || '')}"></label>
        </div>
        <label class="field"><span>Note</span><input class="input" id="debtNote" maxlength="80" placeholder="e.g. for the car repair" value="${esc(d.note || '')}"></label>
        ${existing ? '' : `<label class="sw-card mini"><input type="checkbox" role="switch" id="debtRec" checked>
          <span class="sw-txt"><b id="debtRecT"></b><small>So your balance still matches your bank. Turn it off if it is already in your transactions.</small></span>
          <span class="sw-track" aria-hidden="true"><i></i></span></label>
        <label class="field" id="debtAccWrap"><span>Account</span><select class="input" id="debtAcc">${recordOptions()}</select></label>`}
        <p class="error" id="debtErr"></p>
        <div class="row-btns end">
          ${existing ? '<button type="button" class="btn danger" id="debtDel">Delete</button><span class="grow"></span>' : ''}
          <button type="button" class="btn" data-close>Cancel</button>
          <button class="btn primary">${existing ? 'Save' : 'Add'}</button>
        </div>
      </form>`, m => {
      let dir = d.dir;
      amountHint($('#debtAmount', m));
      if (typeof UI !== 'undefined') UI.datePicker($('#debtDateBtn', m), $('#debtDate', m));
      const sync = () => {
        $('#debtWho', m).textContent = dir === 'lent' ? 'To whom?' : 'From whom?';
        if ($('#debtRecT', m)) { $('#debtRecT', m).textContent = dir === 'lent' ? 'Also take it out of an account now' : 'Also add it to an account now'; $('#debtAccWrap', m).hidden = !$('#debtRec', m).checked; }
      };
      $$('#debtDir button', m).forEach(b => b.addEventListener('click', () => { dir = b.dataset.d; $$('#debtDir button', m).forEach(x => x.classList.toggle('on', x === b)); sync(); }));
      if ($('#debtRec', m)) $('#debtRec', m).addEventListener('change', sync);
      sync();
      $('#debtForm', m).addEventListener('submit', e => {
        e.preventDefault();
        const person = $('#debtPerson', m).value.trim(), amount = parseAmount($('#debtAmount', m).value);
        if (!person) return ($('#debtErr', m).textContent = 'Who is it with?');
        if (Number.isNaN(amount) || !(amount > 0)) return ($('#debtErr', m).textContent = 'Type an amount above zero, like 500.00 (a dot for centimes).');
        const rec = { id: existing?.id || uid(), person, dir, amount, date: $('#debtDate', m).value || todayISO(), due: $('#debtDue', m).value || '',
          note: $('#debtNote', m).value.trim(), paid: existing?.paid || [], created: existing?.created || new Date().toISOString() };
        if (existing && debtState(amount, rec.paid, '', todayISO()).back < rec.paid.reduce((n, x) => n + x.amount, 0)) return ($('#debtErr', m).textContent = 'More than that was already paid back.');
        if (existing) state.debts[state.debts.findIndex(x => x.id === existing.id)] = rec; else state.debts.push(rec);
        if (!existing && $('#debtRec', m).checked) {
          const type = dir === 'lent' ? 'out' : 'in';
          state.txns.push({ id: uid(), type, amount, accountId: $('#debtAcc', m).value, categoryId: debtCat(type), date: rec.date, note: dir === 'lent' ? `Lent to ${person}` : `Borrowed from ${person}`, created: rec.created, debt: rec.id });
        }
        closeModal();
        commit(existing ? 'Saved' : dir === 'lent' ? `Lent to ${person}` : `Borrowed from ${person}`, dir === 'lent' ? 'out' : 'in');
      });
      if (existing) $('#debtDel', m).addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete this ${existing.dir === 'lent' ? 'loan to' : 'debt with'} ${existing.person}? The transactions already recorded stay.`, { danger: true, confirmLabel: 'Delete' }))) return;
        closeModal();
        undoable('debts', existing, `${existing.dir === 'lent' ? 'Loan to' : 'Debt with'} ${existing.person} deleted`);
      });
    });
  }
  // money coming back (or going back): all of what is left, or a part of it
  function openDebtPay(d) {
    const st = debtState(d.amount, d.paid, d.due, todayISO()), lent = d.dir === 'lent';
    openModal(`
      <h2>${lent ? `${esc(d.person)} paid you back` : `Pay ${esc(d.person)} back`}</h2>
      <p class="muted small">Still ${lent ? 'owed to you' : 'to pay'}: <b>${esc(fmt(st.left))}</b>${st.back ? ` of ${esc(fmt(d.amount))}` : ''}. Type less for a part of it.</p>
      <form id="dpForm" class="form">
        <label class="field"><span>Amount</span><input class="input" id="dpAmount" inputmode="decimal" autocomplete="off" value="${hidden ? '' : (st.left / 100).toFixed(2)}" placeholder="${hidden ? 'All of it' : '0.00'}" autofocus></label>
        <label class="sw-card mini"><input type="checkbox" role="switch" id="dpRec" checked>
          <span class="sw-txt"><b>${lent ? 'Also add it to an account now' : 'Also take it out of an account now'}</b><small>So your balance still matches your bank.</small></span>
          <span class="sw-track" aria-hidden="true"><i></i></span></label>
        <label class="field" id="dpAccWrap"><span>Account</span><select class="input" id="dpAcc">${recordOptions()}</select></label>
        <p class="error" id="dpErr"></p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${lent ? 'Got it back' : 'Paid'}</button></div>
      </form>`, m => {
      amountHint($('#dpAmount', m));
      $('#dpRec', m).addEventListener('change', () => ($('#dpAccWrap', m).hidden = !$('#dpRec', m).checked));
      $('#dpForm', m).addEventListener('submit', e => {
        e.preventDefault();
        const raw = $('#dpAmount', m).value.trim();
        const v = raw ? parseAmount(raw) : st.left;
        if (Number.isNaN(v) || !(v > 0)) return ($('#dpErr', m).textContent = 'Type an amount above zero, like 200.00 (a dot for centimes).');
        if (v > st.left) return ($('#dpErr', m).textContent = `Only ${fmt(st.left)} is left.`);
        d.paid = [...(d.paid || []), { amount: v, date: todayISO() }];
        if ($('#dpRec', m).checked) {
          const type = lent ? 'in' : 'out';
          state.txns.push({ id: uid(), type, amount: v, accountId: $('#dpAcc', m).value, categoryId: debtCat(type), date: todayISO(), note: lent ? `Paid back by ${d.person}` : `Paid back to ${d.person}`, created: new Date().toISOString(), debt: d.id });
        }
        const done = v >= st.left;
        closeModal();
        commit(done ? `Settled with ${d.person}` : lent ? `+${fmt(v)} back from ${d.person}` : `${fmt(-v)} back to ${d.person}`, lent ? 'in' : 'out');
      });
    });
  }

  // ---------- savings goals ----------
  // A goal: a name, a target (centimes), optionally a target month ("2027-06"), and how it is
  // tracked: by the balance of an account (accountId), or by hand (saved, changed with Add / Take
  // out; a marker only, it moves no money). Pure: where a goal stands.
  //   perMonth: what to put aside each month from now to reach it in its target month
  //   (months left counts this month; null without a target month, or once it is reached)
  function goalState(saved, target, due, today) {
    const have = Math.max(0, saved), left = Math.max(0, target - have);
    const pct = target > 0 ? Math.min(100, Math.floor((have / target) * 100)) : 0;
    const done = target > 0 && have >= target;
    let months = null, perMonth = null, late = false;
    if (due && !done) {
      const [y1, m1] = today.slice(0, 7).split('-').map(Number), [y2, m2] = due.split('-').map(Number);
      const n = (y2 - y1) * 12 + (m2 - m1) + 1;
      late = n < 1;
      months = Math.max(1, n);
      perMonth = Math.ceil(left / months);
    }
    return { have, left, pct, done, months, perMonth, late, share: target > 0 ? Math.min(1, have / target) : 0 };
  }
  const goalSaved = g => (g.accountId && acc(g.accountId) ? balanceOf(acc(g.accountId)) : g.saved || 0);
  // Pure: from each goal's { id, done, reachedAt }, the ones just reached (done, never marked) and
  // the ones that fell back under their target (marked, not done any more: they can be celebrated
  // again when reached again).
  function goalChanges(list) {
    return { reached: list.filter(x => x.done && !x.reachedAt).map(x => x.id), lost: list.filter(x => !x.done && x.reachedAt).map(x => x.id) };
  }
  // Marks goals reached or not; returns the ones reached just now. quiet: on unlock, goals that
  // were already reached are only marked, never celebrated.
  function checkGoals() {
    const today = todayISO();
    const ch = goalChanges(state.goals.map(g => ({ id: g.id, done: goalState(goalSaved(g), g.target, g.due, today).done, reachedAt: g.reachedAt })));
    for (const g of state.goals) {
      if (ch.reached.includes(g.id)) g.reachedAt = today;
      if (ch.lost.includes(g.id)) delete g.reachedAt;
    }
    return { won: state.goals.filter(g => ch.reached.includes(g.id)), changed: ch.reached.length + ch.lost.length > 0 };
  }
  // A gold burst for a reached goal: over its card when it is on screen, else in the middle.
  function celebrateGoal(g) {
    const text = `Goal reached: ${g.name}`;
    if (![...document.querySelectorAll('#toasts .toast')].some(t => t.textContent === text)) toast(text, 'in');
    if (calm) return;
    const card = $(`.goal[data-id="${g.id}"]`) || $(`[data-act="goal-edit"][data-id="${g.id}"]`);
    const r = card && card.getBoundingClientRect();
    const onScreen = r && r.bottom > 0 && r.top < innerHeight && !$('#app').hidden;
    const x = onScreen ? r.left + Math.min(60, r.width / 2) : innerWidth / 2, y = onScreen ? r.top + r.height / 2 : innerHeight / 2;
    const b = document.createElement('div');
    b.className = 'goal-burst';
    b.setAttribute('aria-hidden', 'true');
    b.style.left = x + 'px'; b.style.top = y + 'px';
    for (let i = 0; i < 26; i++) {
      const p = document.createElement('i'), a = (i / 26) * Math.PI * 2 + Math.random() * .4, d = 70 + Math.random() * 90;
      p.style.setProperty('--dx', (Math.cos(a) * d).toFixed(1) + 'px');
      p.style.setProperty('--dy', (Math.sin(a) * d - 30).toFixed(1) + 'px');
      p.style.setProperty('--r', Math.round(Math.random() * 360) + 'deg');
      p.style.setProperty('--t', (900 + Math.random() * 600).toFixed(0) + 'ms');
      if (i % 3 === 0) p.className = 'ring';
      b.appendChild(p);
    }
    document.body.appendChild(b);
    setTimeout(() => b.remove(), 1800);
  }
  const GOAL_R = 30, GOAL_C = 2 * Math.PI * GOAL_R;
  function goalsHTML() {
    const head = `<div class="panel-head"><h3>Goals</h3><button type="button" class="link" data-act="goal-new">New goal →</button></div>`;
    if (!state.goals.length) return `${head}<p class="muted small bud-empty">Saving for something? A trip, a car, an emergency fund: set a target and watch it fill up.</p>`;
    const open = !hidden || shapes, today = todayISO();
    return `${head}<ul class="goal-list">${state.goals.map((g, i) => {
      const st = goalState(goalSaved(g), g.target, g.due, today), a = g.accountId && acc(g.accountId);
      const dueText = g.due ? new Date(g.due + '-15T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '';
      const hint = st.done ? 'Reached. Well done.'
        : st.perMonth != null ? (st.late ? `Past ${esc(dueText)} · ${esc(fmt(st.left))} to go` : `${esc(fmt(st.perMonth))} a month until ${esc(dueText)}`)
          : `${esc(fmt(st.left))} to go`;
      return `
      <li class="goal ${st.done ? 'done' : ''}" style="--c:${esc(g.color || '#2fe6b0')};--i:${i}">
        <button type="button" class="goal-main" data-act="goal-edit" data-id="${g.id}" title="Edit this goal">
          <span class="goal-ring ${open ? '' : 'veil'}" aria-hidden="true"><svg viewBox="0 0 72 72">
            <circle class="gr-track" cx="36" cy="36" r="${GOAL_R}"/>
            <circle class="gr-bar" cx="36" cy="36" r="${GOAL_R}" style="--len:${(GOAL_C * st.share).toFixed(1)};--all:${GOAL_C.toFixed(1)}"/>
          </svg><b>${open ? (st.done ? '✓' : st.pct + '%') : '•'}</b></span>
          <span class="goal-txt"><b>${esc(g.name)}</b>
            <span class="goal-nums">${money(st.have)} <span class="muted">of ${esc(fmt(g.target))}</span></span>
            <small>${hint}${a ? ` · from ${esc(a.name)}` : ''}</small></span>
        </button>
        ${g.accountId ? '' : `<button type="button" class="btn goal-add" data-act="goal-add" data-id="${g.id}">Add</button>`}
      </li>`;
    }).join('')}</ul>`;
  }
  function openGoalForm(existing) {
    const g = existing || { name: '', target: 0, accountId: '', due: '' };
    openModal(`
      <h2>${existing ? 'Edit goal' : 'New goal'}</h2>
      <form id="goalForm" class="form">
        <label class="field"><span>What are you saving for?</span><input class="input" id="goalName" maxlength="40" placeholder="e.g. Summer trip, Car, Emergency fund" value="${esc(g.name)}" autofocus required></label>
        <div class="two">
          <label class="field"><span>Target</span><input class="input" id="goalTarget" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${g.target ? (g.target / 100).toFixed(2) : ''}"></label>
          <label class="field"><span>By (optional)</span><input class="input" id="goalDue" type="month" min="${todayISO().slice(0, 7)}" value="${esc(g.due || '')}"></label>
        </div>
        <label class="field"><span>Counted from</span><select class="input" id="goalAcc">
          <option value="" ${g.accountId ? '' : 'selected'}>What I add by hand</option>
          ${state.accounts.map(a => `<option value="${a.id}" ${a.id === g.accountId ? 'selected' : ''}>The balance of ${esc(a.name)}</option>`).join('')}
        </select></label>
        <p class="muted small" id="goalHow"></p>
        <p class="error" id="goalErr"></p>
        <div class="row-btns end">
          ${existing ? '<button type="button" class="btn danger" id="goalDel">Delete</button><span class="grow"></span>' : ''}
          <button type="button" class="btn" data-close>Cancel</button>
          <button class="btn primary">${existing ? 'Save' : 'Add goal'}</button>
        </div>
      </form>`, m => {
      amountHint($('#goalTarget', m));
      const how = () => { $('#goalHow', m).textContent = $('#goalAcc', m).value ? 'The goal follows that account by itself: every transfer into it moves the goal.' : 'Tap Add on the goal each time you put money aside. It is a marker: it moves no money.'; };
      $('#goalAcc', m).addEventListener('change', how); how();
      $('#goalForm', m).addEventListener('submit', e => {
        e.preventDefault();
        const name = $('#goalName', m).value.trim(), target = parseAmount($('#goalTarget', m).value);
        if (!name) return ($('#goalErr', m).textContent = 'Give the goal a name.');
        if (Number.isNaN(target) || !(target > 0)) return ($('#goalErr', m).textContent = 'Type a target above zero, like 15000.00 (a dot for centimes).');
        const rec = { id: existing?.id || uid(), name, target, accountId: $('#goalAcc', m).value || '', due: $('#goalDue', m).value || '',
          saved: existing?.saved || 0, color: existing?.color || PALETTE[state.goals.length % PALETTE.length], created: existing?.created || new Date().toISOString() };
        if (existing) state.goals[state.goals.findIndex(x => x.id === existing.id)] = rec; else state.goals.push(rec);
        closeModal();
        commit(existing ? 'Goal saved' : 'Goal added', 'in');
      });
      if (existing) $('#goalDel', m).addEventListener('click', async () => {
        if (!(await confirmDialog(`Delete the goal "${existing.name}"? Your money and transactions are not touched.`, { danger: true, confirmLabel: 'Delete' }))) return;
        closeModal();
        undoable('goals', existing, 'Goal deleted');
      });
    });
  }
  // a goal tracked by hand: add what was put aside, or take some back out
  function openGoalAdd(g) {
    openModal(`
      <h2>${esc(g.name)}</h2>
      <p class="muted small">Put aside so far: <b>${esc(fmt(g.saved || 0))}</b> of ${esc(fmt(g.target))}. This is a marker: it moves no money.</p>
      <form id="gaForm" class="form">
        <label class="field"><span>Amount</span><input class="input" id="gaAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" autofocus></label>
        <p class="error" id="gaErr"></p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn" id="gaOut">Take out</button><button class="btn primary">Add</button></div>
      </form>`, m => {
      amountHint($('#gaAmount', m));
      const apply = sign => {
        const v = parseAmount($('#gaAmount', m).value);
        if (Number.isNaN(v) || !(v > 0)) return ($('#gaErr', m).textContent = 'Type an amount above zero, like 500.00 (a dot for centimes).');
        const was = g.saved || 0;
        if (sign < 0 && v > was) return ($('#gaErr', m).textContent = `Only ${fmt(was)} is set aside.`);
        g.saved = was + sign * v;
        const reached = was < g.target && g.saved >= g.target;
        closeModal();
        commit(reached ? `Goal reached: ${g.name}` : sign > 0 ? `+${fmt(v)} for ${g.name}` : `${fmt(-v)} taken from ${g.name}`, sign > 0 ? 'in' : 'out');
      };
      $('#gaForm', m).addEventListener('submit', e => { e.preventDefault(); apply(1); });
      $('#gaOut', m).addEventListener('click', () => apply(-1));
    });
  }

  // ---------- monthly budgets per category ----------
  // A category can have a monthly limit (category.budget, in centimes). The Overview shows, for
  // this month: what was spent, what is still planned (scheduled bills to come), and how that sits
  // against the limit. Pure: where a budget stands.
  //   state: 'ok' under 75 %, 'near' from 75 %, 'over' above the limit (spent + planned counts)
  function budgetState(spent, planned, limit) {
    const used = spent + planned;
    const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
    return { used, left: limit - used, pct, state: used > limit ? 'over' : pct >= 75 ? 'near' : 'ok',
      spentShare: limit > 0 ? Math.min(1, spent / limit) : 0, plannedShare: limit > 0 ? Math.max(0, Math.min(1, used / limit) - Math.min(1, spent / limit)) : 0 };
  }
  function budgetRows() {
    const mk = curMonth(), spent = {}, planned = {};
    for (const t of state.txns) if (t.type === 'out' && txMonth(t) === mk) spent[t.categoryId] = (spent[t.categoryId] || 0) + t.amount;
    for (const s0 of state.scheduled) {
      if (s0.type !== 'out' || !acc(s0.accountId)) continue;
      const sc = { ...s0 };
      for (let n = 0; sc.next && monthKey(sc.next) <= mk && n < 62; n++) { if (monthKey(sc.next) === mk) planned[sc.categoryId] = (planned[sc.categoryId] || 0) + sc.amount; sc.next = nextDate(sc); }
    }
    return state.categories.filter(c => c.budget > 0 && c.type !== 'in')
      .map(c => ({ c, spent: spent[c.id] || 0, planned: planned[c.id] || 0, ...budgetState(spent[c.id] || 0, planned[c.id] || 0, c.budget) }))
      .sort((a, b) => b.pct - a.pct);
  }
  // A new expense that takes its category past 75 % of this month's budget, or over it: a message
  // to show once its scene is over (null when nothing changes). Worked out before it is counted.
  // With amounts hidden it gives no number; with percentages only, the percentage.
  function budgetHeadsUp(rec) {
    const c = cat(rec.categoryId);
    if (rec.type !== 'out' || !c || !(c.budget > 0) || txMonth(rec) !== curMonth()) return null;
    let before = 0;
    for (const t of state.txns) if (t.type === 'out' && t.categoryId === c.id && txMonth(t) === curMonth()) before += t.amount;
    const was = budgetState(before, 0, c.budget), now = budgetState(before + rec.amount, 0, c.budget);
    if (was.state === now.state || now.state === 'ok') return null;
    return () => {
      const name = c.name;
      if (now.state === 'over') return hidden && !shapes ? `${name} is now over this month's budget` : hidden ? `${name}: ${pctText(now.pct)} of this month's budget` : `${name}: over this month's budget by ${fmt(-now.left)}`;
      return hidden && !shapes ? `${name} has used most of this month's budget` : `${name}: ${pctText(now.pct)} of this month's budget used${hidden ? '' : `, ${fmt(now.left)} left`}`;
    };
  }
  function budgetsHTML() {
    const rows = budgetRows();
    const head = `<div class="panel-head"><h3>Budgets</h3><button type="button" class="link" data-act="budgets">${rows.length ? 'Edit' : 'Set budgets'} →</button></div>`;
    if (!rows.length) return `${head}<p class="muted small bud-empty">Give a category a monthly limit (Groceries, Cafés, Transport…) and watch how the month is going.</p>`;
    // where an even month would be today: the tick on each bar
    const now = new Date(), pace = now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const open = !hidden || shapes;
    return `${head}<ul class="bud-list">${rows.map((r, i) => `
      <li class="bud ${r.state}" style="--c:${esc(r.c.color)};--i:${i}" data-act="budget-go" data-id="${r.c.id}" title="See this month's ${esc(r.c.name)}">
        <div class="bud-top"><span class="bud-name"><i></i>${esc(r.c.name)}</span>
          <span class="bud-nums">${money(r.spent)} <span class="muted">of ${esc(fmt(r.c.budget))}</span></span></div>
        <div class="bud-bar ${open ? '' : 'veil'}" role="img" aria-label="${open ? `${r.pct}% of the budget used` : 'Hidden'}">
          <span class="bud-fill" style="--w:${(r.spentShare * 100).toFixed(1)}%"></span>
          ${r.plannedShare > 0 ? `<span class="bud-plan" style="--x:${(r.spentShare * 100).toFixed(1)}%;--w:${(r.plannedShare * 100).toFixed(1)}%"></span>` : ''}
          <span class="bud-pace" style="--x:${(pace * 100).toFixed(1)}%"></span>
        </div>
        <div class="bud-foot">
          <span class="bud-left">${r.left >= 0 ? `${esc(fmt(r.left))} left` : `Over by ${esc(fmt(-r.left))}`}${r.planned ? ` <span class="muted">· ${esc(fmt(r.planned))} planned</span>` : ''}</span>
          ${open ? `<b class="bud-pct">${pctText(r.pct)}</b>` : ''}
        </div>
      </li>`).join('')}</ul>`;
  }
  function openBudgets() {
    const outs = state.categories.filter(c => c.type !== 'in');
    openModal(`
      <h2>Monthly budgets</h2>
      <p class="muted small">A limit per category, per month. Leave one empty for no limit.</p>
      <form id="budForm" class="form">
        <div class="bud-form">${outs.map(c => `
          <label class="bud-set" style="--c:${esc(c.color)}"><span><i></i>${esc(c.name)}</span>
            <input class="input" inputmode="decimal" autocomplete="off" data-cat="${c.id}" placeholder="No limit" value="${c.budget > 0 ? (c.budget / 100).toFixed(2) : ''}"></label>`).join('')}
        </div>
        <p class="error" id="budErr"></p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save budgets</button></div>
      </form>`, m => {
      $('#budForm', m).addEventListener('submit', e => {
        e.preventDefault();
        const next = [];
        for (const inp of $$('input[data-cat]', m)) {
          const raw = inp.value.trim();
          if (!raw) { next.push([inp.dataset.cat, 0]); continue; }
          const v = parseAmount(raw);
          if (Number.isNaN(v) || v < 0) { inp.focus(); return ($('#budErr', m).textContent = `Fix the amount for ${cat(inp.dataset.cat)?.name || 'this category'}: use a dot for centimes, like 1500.00.`); }
          next.push([inp.dataset.cat, v]);
        }
        next.forEach(([id, v]) => { const c = cat(id); if (!c) return; if (v > 0) c.budget = v; else delete c.budget; });
        closeModal();
        commit('Budgets saved');
      });
    });
  }

  function viewOverview() {
    const now = todayISO(), mk = monthKey(now);
    const { inc, out } = monthTotals(mk);
    const plan = plannedThisMonth();
    const p2d = prevMonthToDay();
    const recent = [...state.txns].sort(sortTx).slice(0, 6);
    const unmatched = state.accounts.filter(a => !a.matched || (Date.now() - new Date(a.matched).getTime()) > 7 * 864e5);

    return `
      <section class="hero reveal" ${stagger(0)}>
        <div class="hero-label">What you really have</div>
        <div class="hero-total"><span id="heroTotal" class="money big">${fmt(shownTotal)}</span></div>
        <div class="hero-meta">
          <button class="chip in live ${plan.inc ? 'has-plan' : ''}" data-act="kpi" data-id="in" title="See this month's money in"><i></i>In this month <b>${money(inc + plan.inc)}</b>${deltaChip(inc, p2d.inc, false)}${plan.inc ? planLine(`${esc(fmt(plan.inc))} planned · ${esc(planWhen(plan.inDays))}`) : ''}</button>
          <button class="chip out live ${plan.out ? 'has-plan' : ''}" data-act="kpi" data-id="out" title="See this month's spending"><i></i>Out this month <b>${money(out + plan.out)}</b>${deltaChip(out, p2d.out, true)}${plan.out ? planLine(`${esc(fmt(plan.out))} planned · ${esc(planWhen(plan.outDays))}`) : ''}</button>
          <button class="chip ${inc + plan.inc - out - plan.out >= 0 ? 'in' : 'out'} live ${plan.inc || plan.out ? 'has-plan' : ''}" data-act="kpi" data-id="" title="See all of this month"><i></i>Net <b>${money(inc + plan.inc - out - plan.out, '', true)}</b>${plan.inc || plan.out ? planLine(`incl. ${esc(fmt(plan.inc - plan.out, true))} planned`) : ''}</button>
        </div>
      </section>

      ${unmatched.length && state.txns.length ? `
      <button class="banner reveal" ${stagger(1)} data-act="match" data-id="${unmatched[0].id}">
        <div class="banner-icon">⟳</div>
        <div><b>Check against your bank</b><span>Type what your bank app shows for ${esc(unmatched[0].name)} and see if anything is missing.</span></div>
        <div class="banner-go">Match →</div>
      </button>` : ''}

      <section class="acc-row">
        ${state.accounts.map((a, i) => accountCard(a, i + 2)).join('')}
        <button class="acc-card add tilt reveal" ${stagger(state.accounts.length + 2)} data-act="add-account">
          <div class="plus">+</div><div>Add account</div>
        </button>
      </section>

      <section class="grid2">
        <div class="panel reveal" ${stagger(6)}>
          <div class="panel-head"><h3>Balance over time</h3>
            <div class="range-seg" role="group" aria-label="Range">${RANGES.map(([k, l]) => `<button type="button" class="${k === lineRange ? 'on' : ''}" data-act="range" data-id="${k}">${l}</button>`).join('')}</div>
          </div>
          <canvas id="lineChart" class="chart tall"></canvas>
          <p class="take" id="lineTake"></p>
        </div>
        <div class="panel reveal" ${stagger(7)}>
          <div class="panel-head"><h3>Where it went</h3>${monthStep('donut')}</div>
          <div class="donut-wrap">
            <canvas id="donutChart" class="chart donut"></canvas>
            <div class="legend-col"><ul class="legend" id="donutLegend"></ul><button type="button" class="link lg-go" id="donutGo" hidden></button></div>
          </div>
          <p class="take" id="donutTake"></p>
        </div>
      </section>

      <section class="grid2">
        <div class="panel reveal bud-panel" ${stagger(8)}>${budgetsHTML()}</div>
        <div class="panel reveal goal-panel" ${stagger(9)}>${goalsHTML()}</div>
      </section>

      <section class="panel reveal debt-panel" ${stagger(9)}>${debtsHTML()}</section>

      <section class="panel reveal" ${stagger(8)}>
        <div class="panel-head"><h3>Month flow</h3>${monthStep('flow')}</div>
        <canvas id="flowChart" class="chart"></canvas>
        <p class="take" id="flowTake"></p>
      </section>

      <section class="grid2">
        <div class="panel reveal" ${stagger(9)}>
          <div class="panel-head"><h3>In vs out</h3><span class="legend-inline"><i class="in"></i>in <i class="out"></i>out</span></div>
          <canvas id="barChart" class="chart"></canvas>
          <p class="take" id="barTake"></p>
        </div>
        <div class="panel reveal" ${stagger(10)}>
          <div class="panel-head"><h3>In numbers</h3>${monthStep('stats')}</div>
          <div class="stats" id="statsBox">${statsHTML()}</div>
          <button type="button" class="link rep-open" data-act="report">The full monthly report →</button>
        </div>
      </section>

      <section class="panel reveal" ${stagger(11)}>
        <div class="panel-head"><h3>Latest</h3><button class="link" data-goto="txns">See all →</button></div>
        ${recent.length ? `<ul class="tx-list">${recent.map(txRow).join('')}</ul>` : emptyTx()}
      </section>`;
  }

  // ---------- the monthly report ----------
  // One month on one page: what came in, what went out, what was kept, against the month before;
  // where it went, category by category; the biggest expenses; the budgets. Pure: everything is
  // worked out from the lists passed in and from "today" (an ISO date), nothing else.
  // The month in progress is compared with last month up to the same day, like the Overview does.
  // Planned (scheduled, not yet due) money is not in a report: only what really happened.
  const LEND_CAT = 'Lending & debts';
  function monthReport(txns, categories, mk, today) {
    const cur = monthKey(today) === mk, pk = shiftMonth(mk, -1);
    const upTo = cur ? `${pk}-${today.slice(8, 10)}` : null;   // last month, to the same day
    const days = cur ? +today.slice(8, 10) : new Date(+mk.slice(0, 4), +mk.slice(5, 7), 0).getDate();
    const byId = {};
    for (const c of categories) byId[c.id] = c;
    const r = { mk, pk, cur, days, inc: 0, out: 0, prev: { inc: 0, out: 0 }, count: 0, lend: { inc: 0, out: 0 } };
    const outBy = {}, inBy = {}, prevOutBy = {}, perDay = {}, outs = [];
    for (const t of txns) {
      if (t.type !== 'in' && t.type !== 'out') continue;   // a transfer is neither earned nor spent
      const m = txMonth(t);
      if (m === mk) {
        r.count++;
        if (t.type === 'in') { r.inc += t.amount; inBy[t.categoryId] = (inBy[t.categoryId] || 0) + t.amount; }
        else {
          r.out += t.amount;
          outBy[t.categoryId] = (outBy[t.categoryId] || 0) + t.amount;
          perDay[txDay(t)] = (perDay[txDay(t)] || 0) + t.amount;
          outs.push(t);
        }
        if (byId[t.categoryId]?.name === LEND_CAT) r.lend[t.type === 'in' ? 'inc' : 'out'] += t.amount;
      } else if (m === pk && (!upTo || txDay(t) <= upTo)) {
        if (t.type === 'in') r.prev.inc += t.amount;
        else { r.prev.out += t.amount; prevOutBy[t.categoryId] = (prevOutBy[t.categoryId] || 0) + t.amount; }
      }
    }
    r.net = r.inc - r.out;
    r.prev.net = r.prev.inc - r.prev.out;
    r.avgDay = days ? Math.round(r.out / days) : 0;
    const change = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);   // nothing before: no percentage
    r.change = { inc: change(r.inc, r.prev.inc), out: change(r.out, r.prev.out) };
    const named = id => byId[id] || { id: id || '', name: 'No category', color: '#8e9bbb' };
    const rows = (by, total, before) => Object.keys(by).map(id => {
      const c = named(id);
      return { id: c.id, name: c.name, color: c.color, amount: by[id], share: total ? by[id] / total : 0, prev: before ? before[id] || 0 : 0, change: before ? change(by[id], before[id] || 0) : null };
    }).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    r.cats = rows(outBy, r.out, prevOutBy);
    r.incCats = rows(inBy, r.inc, null);
    r.biggest = outs.sort((a, b) => b.amount - a.amount || a.date.localeCompare(b.date)).slice(0, 5)
      .map(t => ({ id: t.id, amount: t.amount, date: t.date, note: t.note || '', cat: named(t.categoryId).name }));
    const top = Object.keys(perDay).sort((a, b) => perDay[b] - perDay[a] || a.localeCompare(b))[0];
    r.topDay = top ? { date: top, amount: perDay[top] } : null;
    let quiet = 0;
    for (let d = 1; d <= days; d++) if (!perDay[`${mk}-${String(d).padStart(2, '0')}`]) quiet++;
    r.quietDays = quiet;
    // against the limits as they are set today (a limit has no history)
    r.budgets = categories.filter(c => c.budget > 0 && c.type !== 'in')
      .map(c => ({ id: c.id, name: c.name, color: c.color, budget: c.budget, spent: outBy[c.id] || 0, over: (outBy[c.id] || 0) > c.budget, share: Math.min(1, (outBy[c.id] || 0) / c.budget) }))
      .sort((a, b) => b.spent / b.budget - a.spent / a.budget);
    return r;
  }

  // A year ("2026") the same way: its twelve months, the year before (to the same day while the
  // year is running), the best and the most expensive month, and where the year's money went.
  // Pure, like monthReport. Months after today are left out of the averages.
  function yearReport(txns, categories, y, today) {
    const cur = today.slice(0, 4) === y, lastM = cur ? +today.slice(5, 7) : 12;
    const prevUpTo = cur ? `${+y - 1}${today.slice(4, 10)}` : null;
    const byId = {};
    for (const c of categories) byId[c.id] = c;
    const months = Array.from({ length: 12 }, (_, i) => ({ mk: `${y}-${String(i + 1).padStart(2, '0')}`, inc: 0, out: 0, count: 0 }));
    const r = { y, cur, inc: 0, out: 0, count: 0, prev: { inc: 0, out: 0 }, lend: { inc: 0, out: 0 } };
    const outBy = {};
    for (const t of txns) {
      if (t.type !== 'in' && t.type !== 'out') continue;
      const m = txMonth(t);
      if (m.slice(0, 4) === y) {
        const row = months[+m.slice(5, 7) - 1];
        row.count++; r.count++;
        if (t.type === 'in') { row.inc += t.amount; r.inc += t.amount; }
        else { row.out += t.amount; r.out += t.amount; outBy[t.categoryId] = (outBy[t.categoryId] || 0) + t.amount; }
        if (byId[t.categoryId]?.name === LEND_CAT) r.lend[t.type === 'in' ? 'inc' : 'out'] += t.amount;
      } else if (m.slice(0, 4) === String(+y - 1) && (!prevUpTo || txDay(t) <= prevUpTo)) {
        r.prev[t.type === 'in' ? 'inc' : 'out'] += t.amount;
      }
    }
    for (const row of months) row.net = row.inc - row.out;
    r.months = months;
    r.net = r.inc - r.out;
    r.prev.net = r.prev.inc - r.prev.out;
    const change = (now, before) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
    r.change = { inc: change(r.inc, r.prev.inc), out: change(r.out, r.prev.out) };
    const live = months.slice(0, lastM).filter(x => x.count);   // months with something in them
    r.monthsCounted = live.length;
    r.avgOut = live.length ? Math.round(r.out / live.length) : 0;
    r.best = live.length ? live.reduce((a, b) => (b.net > a.net ? b : a)).mk : null;
    r.dearest = live.length ? live.reduce((a, b) => (b.out > a.out ? b : a)).mk : null;
    r.maxFlow = Math.max(0, ...months.map(x => Math.max(x.inc, x.out)));
    r.cats = Object.keys(outBy).map(id => {
      const c = byId[id] || { id: id || '', name: 'No category', color: '#8e9bbb' };
      return { id: c.id, name: c.name, color: c.color, amount: outBy[id], share: r.out ? outBy[id] / r.out : 0 };
    }).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
    return r;
  }
  const monthShort = mk => new Date(mk + '-15T12:00:00').toLocaleDateString(undefined, { month: 'short' });
  const monthOnlyName = mk => new Date(mk + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long' });
  const repModes = mode => `<div class="rep-modes rep-noprint" role="group" aria-label="Report for">
      <button type="button" data-rep="mode-month" class="${mode === 'month' ? 'on' : ''}">Month</button>
      <button type="button" data-rep="mode-year" class="${mode === 'year' ? 'on' : ''}">Year</button></div>`;
  function yearHTML(y) {
    const r = yearReport(state.txns, state.categories, y, todayISO());
    const open = !hidden || shapes;
    const py = String(+y - 1), vs = r.cur ? `${py} to the same day` : py;
    const arrow = (pct, badWhenUp) => {
      if (!open || pct == null) return '';
      if (!pct) return '<em class="delta flat">=</em>';
      return `<em class="delta ${(pct > 0) === badWhenUp ? 'bad' : 'good'}">${pct > 0 ? '▲' : '▼'} ${pctText(pct)}</em>`;
    };
    const bar = (share, color) => `<span class="rep-bar ${open ? '' : 'veil'}"><i style="--w:${open ? (share * 100).toFixed(1) : 100}%;--c:${esc(color)}"></i></span>`;
    const first = firstMonth().slice(0, 4), nowY = todayISO().slice(0, 4);
    const empty = !r.count;
    const notes = [];
    if (r.cur) notes.push(`${y} is not over: compared with ${esc(vs)}. Months still to come are left out of the averages.`);
    if (r.lend.inc || r.lend.out) notes.push(`Money lent or borrowed is in these numbers: ${esc(fmt(r.lend.out))} out and ${esc(fmt(r.lend.inc))} in under ${LEND_CAT}.`);
    const w = v => (open && r.maxFlow ? (v / r.maxFlow * 100).toFixed(1) : 0);
    return `
      <div class="rep-head">
        <div><span class="rep-kicker">Year report</span><h2 class="rep-title">${esc(y)}${r.cur ? ' <small>so far</small>' : ''}</h2></div>
        <div class="rep-ctl">${repModes('year')}
          <div class="month-step rep-noprint" role="group" aria-label="Year">
            <button type="button" data-rep="prev" aria-label="Previous year" ${y <= first ? 'disabled' : ''}>‹</button>
            <button type="button" class="ms-label" data-rep="now" ${r.cur ? 'disabled' : 'title="Back to this year"'}>${r.cur ? 'This year' : esc(y)}</button>
            <button type="button" data-rep="next" aria-label="Next year" ${y >= nowY ? 'disabled' : ''}>›</button>
          </div></div>
      </div>
      ${empty ? `<p class="muted rep-empty">Nothing was recorded in ${esc(y)}.</p>` : `
      <div class="rep-top">
        <div class="in"><span>Money in</span>${money(r.inc, 'pos')}${arrow(r.change.inc, false)}</div>
        <div class="out"><span>Money out</span>${money(r.out, 'neg')}${arrow(r.change.out, true)}</div>
        <div class="${r.net >= 0 ? 'in' : 'out'}"><span>${r.net >= 0 ? 'Kept' : 'Short by'}</span>${money(Math.abs(r.net), r.net >= 0 ? 'pos' : 'neg')}${open && r.inc > 0 && r.net > 0 ? `<em class="delta flat">${Math.round((r.net / r.inc) * 100)}% of what came in</em>` : ''}</div>
      </div>
      <p class="rep-vs muted">${r.prev.inc || r.prev.out ? `${esc(vs[0].toUpperCase() + vs.slice(1))}: ${esc(fmt(r.prev.inc))} in, ${esc(fmt(r.prev.out))} out.` : `Nothing recorded in ${esc(py)} to compare with.`}</p>

      <h3 class="rep-h">Month by month</h3>
      <ul class="rep-year ${open ? '' : 'veil'}">${r.months.map(x => {
        const future = r.cur && x.mk > curMonth();
        return `<li class="${future ? 'future' : ''} ${x.mk === r.best ? 'best' : ''}">
          <span class="ry-m">${esc(monthShort(x.mk))}</span>
          <span class="ry-bars">${x.count ? `${x.inc ? `<i class="in" style="--w:${w(x.inc)}%"></i>` : ''}${x.out ? `<i class="out" style="--w:${w(x.out)}%"></i>` : ''}` : ''}</span>
          <span class="ry-n">${future ? '<span class="muted">-</span>' : x.count ? `${money(x.net, x.net >= 0 ? 'pos' : 'neg', true)}` : '<span class="muted">nothing</span>'}</span>
        </li>`; }).join('')}</ul>
      <p class="rep-legend muted rep-noprint"><i class="in"></i>in <i class="out"></i>out, each month; on the right, what was kept</p>

      <div class="rep-facts">
        <div><span>Spent per month, on average</span>${money(r.avgOut)}<small>over ${r.monthsCounted} month${r.monthsCounted === 1 ? '' : 's'}</small></div>
        <div><span>Best month</span><b>${r.best ? esc(monthOnlyName(r.best)) : 'None'}</b><small>most kept</small></div>
        <div><span>Most spent</span><b>${r.dearest ? esc(monthOnlyName(r.dearest)) : 'None'}</b>${r.dearest ? money(r.months.find(x => x.mk === r.dearest).out) : ''}</div>
        <div><span>Transactions</span><b>${r.count}</b></div>
      </div>

      ${r.cats.length ? `<h3 class="rep-h">Where it went</h3>
      <ul class="rep-cats">${r.cats.slice(0, 10).map(c => `
        <li><span class="rep-name"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>
          ${bar(c.share, c.color)}
          <span class="rep-num">${money(c.amount)}${open ? `<small>${Math.round(c.share * 100)}%</small>` : ''}</span></li>`).join('')}</ul>
      ${r.cats.length > 10 ? `<p class="muted small">And ${r.cats.length - 10} more categor${r.cats.length - 10 === 1 ? 'y' : 'ies'}.</p>` : ''}` : ''}`}
      ${notes.length ? `<ul class="rep-notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
      <div class="row-btns end rep-noprint">
        <button type="button" class="btn" data-close>Close</button>
        ${empty ? '' : '<button type="button" class="btn primary" data-rep="print">Print or save as PDF</button>'}
      </div>`;
  }

  // Pure: where this month's spending is heading. Spending typed by hand so far, spread over the
  // days left at the same daily rate, plus what scheduled entries still take out this month, plus
  // what they already took. Nothing before the 3rd (too early to say), and nothing once it is over.
  function monthPace(outSoFar, outFromSchedules, day, daysInMonth, plannedLeft) {
    if (day < 3 || day >= daysInMonth || outSoFar <= 0) return null;
    const byHand = Math.max(0, outSoFar - outFromSchedules);
    return outSoFar + Math.round((byHand / day) * (daysInMonth - day)) + (plannedLeft || 0);
  }
  function reportHTML(mk) {
    const r = monthReport(state.txns, state.categories, mk, todayISO());
    const open = !hidden || shapes;   // percentages and bar lengths may show
    const before = monthLong(r.pk), vs = r.cur ? `${before} to the same day` : before;
    const arrow = (pct, badWhenUp) => {
      if (!open || pct == null) return '';
      if (!pct) return '<em class="delta flat">=</em>';
      return `<em class="delta ${(pct > 0) === badWhenUp ? 'bad' : 'good'}">${pct > 0 ? '▲' : '▼'} ${pctText(pct)}</em>`;
    };
    const bar = (share, color) => `<span class="rep-bar ${open ? '' : 'veil'}"><i style="--w:${open ? (share * 100).toFixed(1) : 100}%;--c:${esc(color)}"></i></span>`;
    const empty = !r.count;
    const plan = r.cur ? plannedThisMonth() : { inc: 0, out: 0 };
    const notes = [];
    if (r.cur) notes.push(`${esc(monthLong(mk))} is not over: these are the first ${r.days} day${r.days === 1 ? '' : 's'}, compared with ${esc(vs)}.`);
    if (plan.inc || plan.out) notes.push('Planned money that is not due yet is not counted here. The Overview counts it, so its top numbers can be higher.');
    if (r.lend.inc || r.lend.out) notes.push(`Money lent or borrowed is in these numbers: ${esc(fmt(r.lend.out))} out and ${esc(fmt(r.lend.inc))} in under ${LEND_CAT}.`);
    if (r.budgets.length && !r.cur) notes.push('Budgets are measured against the limits as they are set today.');
    const kept = r.budgets.filter(b => !b.over).length;
    return `
      <div class="rep-head">
        <div><span class="rep-kicker">Monthly report</span><h2 class="rep-title">${esc(monthLong(mk))}${r.cur ? ' <small>so far</small>' : ''}</h2></div>
        <div class="rep-ctl">${repModes('month')}
        <div class="month-step rep-noprint" role="group" aria-label="Month">
          <button type="button" data-rep="prev" aria-label="Previous month" ${mk <= firstMonth() ? 'disabled' : ''}>‹</button>
          <button type="button" class="ms-label" data-rep="now" ${r.cur ? 'disabled' : 'title="Back to this month"'}>${r.cur ? 'This month' : esc(monthLong(mk))}</button>
          <button type="button" data-rep="next" aria-label="Next month" ${r.cur ? 'disabled' : ''}>›</button>
        </div></div>
      </div>
      ${empty ? `<p class="muted rep-empty">Nothing was recorded in ${esc(monthLong(mk))}.</p>` : `
      <div class="rep-top">
        <div class="in"><span>Money in</span>${money(r.inc, 'pos')}${arrow(r.change.inc, false)}</div>
        <div class="out"><span>Money out</span>${money(r.out, 'neg')}${arrow(r.change.out, true)}</div>
        <div class="${r.net >= 0 ? 'in' : 'out'}"><span>${r.net >= 0 ? 'Kept' : 'Short by'}</span>${money(Math.abs(r.net), r.net >= 0 ? 'pos' : 'neg')}${open && r.inc > 0 && r.net > 0 ? `<em class="delta flat">${Math.round((r.net / r.inc) * 100)}% of what came in</em>` : ''}</div>
      </div>
      <p class="rep-vs muted">${r.prev.inc || r.prev.out ? `${esc(vs[0].toUpperCase() + vs.slice(1))}: ${esc(fmt(r.prev.inc))} in, ${esc(fmt(r.prev.out))} out.` : `Nothing recorded in ${esc(before)} to compare with.`}</p>
      ${(() => { if (!r.cur) return '';
        const fromSch = state.txns.filter(t => t.type === 'out' && t.scheduled && txMonth(t) === mk).reduce((n, t) => n + t.amount, 0);
        const dim = new Date(+mk.slice(0, 4), +mk.slice(5, 7), 0).getDate();
        const pace = monthPace(r.out, fromSch, r.days, dim, plan.out);
        return pace ? `<p class="rep-vs muted rep-pace">At this pace: about <b>${esc(fmt(pace))}</b> out by ${esc(new Date(+mk.slice(0, 4), +mk.slice(5, 7) - 1, dim, 12).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }))}${plan.out ? ', with what is scheduled' : ''}.</p>` : ''; })()}

      ${r.cats.length ? `<h3 class="rep-h">Where it went</h3>
      <ul class="rep-cats">${r.cats.map(c => `
        <li><span class="rep-name"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>
          ${bar(c.share, c.color)}
          <span class="rep-num">${money(c.amount)}${open ? `<small>${Math.round(c.share * 100)}%</small>` : ''}${arrow(c.change, true)}</span></li>`).join('')}</ul>` : ''}

      ${r.incCats.length ? `<h3 class="rep-h">Where it came from</h3>
      <ul class="rep-cats">${r.incCats.map(c => `
        <li><span class="rep-name"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>
          ${bar(c.share, c.color)}
          <span class="rep-num">${money(c.amount)}${open ? `<small>${Math.round(c.share * 100)}%</small>` : ''}</span></li>`).join('')}</ul>` : ''}

      ${r.biggest.length ? `<h3 class="rep-h">Biggest expenses</h3>
      <ol class="rep-big">${r.biggest.map(t => `
        <li><span class="rep-what"><b>${esc(t.note || t.cat)}</b><small>${esc(t.note ? t.cat + ' · ' : '')}${esc(reportDate(t.date))}</small></span>${money(t.amount, 'neg')}</li>`).join('')}</ol>` : ''}

      <h3 class="rep-h">In numbers</h3>
      <div class="rep-facts">
        <div><span>Spent per day, on average</span>${money(r.avgDay)}</div>
        <div><span>Transactions</span><b>${r.count}</b></div>
        <div><span>Days without spending</span><b>${r.quietDays} of ${r.days}</b></div>
        <div><span>Most spent in one day</span>${r.topDay ? `${money(r.topDay.amount)}<small>${esc(reportDate(r.topDay.date))}</small>` : '<b>None</b>'}</div>
      </div>

      ${r.budgets.length ? `<h3 class="rep-h">Budgets <small>${kept} of ${r.budgets.length} kept${r.cur ? ' so far' : ''}</small></h3>
      <ul class="rep-cats rep-buds">${r.budgets.map(b => `
        <li class="${b.over ? 'over' : ''}"><span class="rep-name"><i style="background:${esc(b.color)}"></i>${esc(b.name)}</span>
          ${bar(b.share, b.over ? 'var(--out)' : b.color)}
          <span class="rep-num">${money(b.spent)}<small>of ${esc(fmt(b.budget))}</small>${b.over ? `<em class="delta bad">Over by ${esc(fmt(b.spent - b.budget))}</em>` : ''}</span></li>`).join('')}</ul>` : ''}`}
      ${notes.length ? `<ul class="rep-notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
      <div class="row-btns end rep-noprint">
        <button type="button" class="btn" data-close>Close</button>
        ${empty ? '' : '<button type="button" class="btn primary" data-rep="print">Print or save as PDF</button>'}
      </div>`;
  }
  // a date inside a report: always the day and month, never "Today" (a printed page gets old)
  const reportDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  function openReport(mk0) {
    let mk = mk0 || curMonth(), mode = 'month', y = mk.slice(0, 4);
    openModal('<div class="rep" id="repBody"></div>', m => {
      m.classList.add('report');
      const body = $('#repBody', m);
      const draw = dir => {
        body.innerHTML = mode === 'year' ? yearHTML(y) : reportHTML(mk);
        $$('[data-close]', body).forEach(b => b.addEventListener('click', () => closeModal()));
        if (dir && !calm) body.animate([{ opacity: 0, transform: `translateX(${dir * 26}px)` }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.16, 1, .3, 1)' });
        m.scrollTop = 0;
      };
      body.addEventListener('click', e => {
        const b = e.target.closest('[data-rep]');
        if (!b || b.disabled) return;
        const k = b.dataset.rep;
        if (k === 'print') return printReport();
        if (k === 'mode-month' || k === 'mode-year') {
          const next = k === 'mode-year' ? 'year' : 'month';
          if (next === mode) return;
          mode = next;
          if (mode === 'year') y = mk.slice(0, 4);
          else if (mk.slice(0, 4) !== y) mk = y === curMonth().slice(0, 4) ? curMonth() : `${y}-12`;
          if (mk < firstMonth()) mk = firstMonth();
          return draw(0);
        }
        if (mode === 'year') {
          const wasY = y, nowY = curMonth().slice(0, 4), firstY = firstMonth().slice(0, 4);
          y = k === 'now' ? nowY : String(+y + (k === 'prev' ? -1 : 1));
          if (y > nowY) y = nowY;
          if (y < firstY) y = firstY;
          if (y !== wasY) draw(y > wasY ? 1 : -1);
          return;
        }
        const was = mk;
        mk = k === 'now' ? curMonth() : shiftMonth(mk, k === 'prev' ? -1 : 1);
        if (mk > curMonth()) mk = curMonth();
        if (mk < firstMonth()) mk = firstMonth();
        if (mk !== was) draw(mk > was ? 1 : -1);
      });
      draw(0);
    });
  }
  // The printed page (or the PDF saved from the print window) holds the report alone, dark on
  // white. It shows exactly what the screen shows: with amounts hidden, the page has dots too.
  function printReport() {
    document.body.classList.add('print-report');
    const done = () => { document.body.classList.remove('print-report'); removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    setTimeout(done, 60000);   // a browser that never says "afterprint"
    window.print();
  }

  function biggestOut(mk) {
    const t = state.txns.filter(t => t.type === 'out' && txMonth(t) === mk).sort((a, b) => b.amount - a.amount)[0];
    return t ? `<span class="money neg">${fmt(t.amount)}</span><small class="muted">${esc(t.note || cat(t.categoryId)?.name || '')}</small>` : '<span class="money">None yet</span>';
  }

  function emptyTx() {
    return `<div class="empty"><div class="empty-orb"></div><p>No money tracked yet.</p><button class="btn primary" data-act="new-tx">Add your first transaction</button></div>`;
  }

  function accountCard(a, i) {
    const b = balanceOf(a);
    const days = [];
    for (let d = 29; d >= 0; d -= 3) {
      const dt = new Date(); dt.setDate(dt.getDate() - d);
      days.push(isoLocal(dt).slice(0, 10));
    }
    const matched = a.matched ? `Matched ${relDay(a.matched)}` : 'Never matched with bank';
    const ch = b - balanceOf(a, days[0]);
    const delta = hidden || !ch ? '' : `<span class="acc-delta ${ch > 0 ? 'good' : 'bad'}">${ch > 0 ? '▲' : '▼'} ${fmt(Math.abs(ch))} <small>in 30 days</small></span>`;
    return `
      <div class="acc-card tilt reveal" style="--i:${i};--c:${a.color}" data-act="account-menu" data-id="${a.id}">
        <div class="glare"></div>
        <div class="acc-top"><span class="dot"></span>${esc(a.name)}</div>
        <div class="acc-bal money ${b < 0 ? 'neg' : ''}">${fmt(b)}</div>
        ${delta}
        <canvas class="spark" data-spark="${a.id}" data-days="${days.join(',')}"></canvas>
        <div class="acc-foot muted">${matched}</div>
      </div>`;
  }

  function relDay(iso) {
    const d = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
    return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  }

  const sortTx = (a, b) => (b.date.localeCompare(a.date)) || ((b.created || '').localeCompare(a.created || ''));

  function txRow(t) {
    const c = cat(t.categoryId);
    const a = acc(t.accountId), to = acc(t.toAccountId);
    const title = t.type === 'transfer' ? `Transfer to ${esc(to?.name || '?')}` : esc(t.note || c?.name || 'Transaction');
    const sub = t.type === 'transfer' ? `${esc(a?.name || '?')} → ${esc(to?.name || '?')}${t.note ? ' · ' + esc(t.note) : ''}` : `${esc(c?.name || 'No category')} · ${esc(a?.name || '?')}`;
    const color = t.type === 'transfer' ? '#8a93a8' : c?.color || '#8a93a8';
    const letter = t.type === 'transfer' ? '⇄' : esc((c?.name || '?').slice(0, 1));
    const amt = t.type === 'in' ? money(t.amount, 'pos', true) : t.type === 'out' ? money(-t.amount, 'neg') : money(t.amount, 'muted-money');
    return `
      <li class="tx" data-act="edit-tx" data-id="${t.id}">
        <div class="tx-badge" style="--c:${color}">${letter}</div>
        <div class="tx-main"><div class="tx-title">${title}</div><div class="tx-sub">${sub}</div></div>
        <div class="tx-amt">${amt}<div class="tx-date">${niceDate(t.date)}</div></div>
      </li>`;
  }

  // ---------- regular payments not scheduled yet ----------
  // The same note, once a month, three months in a row up to now, at about the same amount (within
  // 15 %): a subscription, rent, a phone bill, a salary. Shopping several times a month is not
  // regular in this sense. Pure: from the transactions, the scheduled entries, the suggestions
  // already turned down ("out:netflix") and today. At most 5, biggest first.
  function regularCandidates(txns, scheduled, dismissed, today) {
    const since = isoLocal(new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10) - 200, 12));
    const recent = isoLocal(new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10) - 45, 12));
    const planned = new Set(scheduled.map(x => `${x.type}:${noteKey(x.note)}`));
    const no = new Set(dismissed || []);
    const groups = new Map();
    for (const t of txns) {
      if ((t.type !== 'in' && t.type !== 'out') || t.date < since || t.date > today) continue;
      const k = noteKey(t.note);
      if (!k) continue;
      const key = `${t.type}:${k}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const out = [];
    for (const [key, list] of groups) {
      if (planned.has(key) || no.has(key)) continue;
      list.sort((a, b) => a.date.localeCompare(b.date) || (a.created || '').localeCompare(b.created || ''));
      const byMonth = new Map();
      for (const t of list) byMonth.set(monthKey(t.date), t);   // the last one of each month
      const months = [...byMonth.keys()].sort();
      if (months.length < 3 || list.length > months.length * 1.5) continue;
      const last3 = months.slice(-3);
      if (shiftMonth(last3[0], 1) !== last3[1] || shiftMonth(last3[1], 1) !== last3[2]) continue;
      const last = byMonth.get(last3[2]);
      if (last.date < recent) continue;   // stopped coming
      const amts = last3.map(mk => byMonth.get(mk).amount).sort((a, b) => a - b), mid = amts[1];
      if (!mid || amts.some(a => Math.abs(a - mid) > mid * 0.15)) continue;
      out.push({ key, type: last.type, note: last.note.trim(), amount: last.amount, categoryId: last.categoryId, accountId: last.accountId,
        day: +last.date.slice(8, 10), months: months.length, last: last.date, next: nextDate({ next: last.date, repeat: 'month' }) });
    }
    return out.sort((a, b) => b.amount - a.amount || a.note.localeCompare(b.note)).slice(0, 5);
  }
  const regularNow = () => regularCandidates(state.txns, state.scheduled, state.settings.regularDismissed, todayISO());
  function regularRow(c) {
    const k = cat(c.categoryId);
    return `
      <li class="tx reg">
        <div class="tx-badge" style="--c:${esc(k?.color || '#8a93a8')}">${esc((k?.name || '?').slice(0, 1))}</div>
        <div class="tx-main"><div class="tx-title">${esc(c.note)}</div><div class="tx-sub">${c.months} months in a row · around the ${c.day}${['th', 'st', 'nd', 'rd'][(c.day % 100 > 10 && c.day % 100 < 14) || c.day % 10 > 3 ? 0 : c.day % 10]} · ${esc(k?.name || 'No category')}</div></div>
        <div class="tx-amt">${c.type === 'in' ? money(c.amount, 'pos', true) : money(-c.amount, 'neg')}<div class="tx-date">Next: ${esc(niceDate(c.next))}</div></div>
        <div class="reg-btns">
          <button type="button" class="btn reg-go" data-act="reg-schedule" data-id="${esc(c.key)}">Schedule it</button>
          <button type="button" class="icon-btn" data-act="reg-dismiss" data-id="${esc(c.key)}" title="Not this one: never suggest it again" aria-label="Not this one">×</button>
        </div>
      </li>`;
  }

  function schRow(s) {
    const c = cat(s.categoryId), a = acc(s.accountId);
    const amt = s.type === 'in' ? money(s.amount, 'pos', true) : money(-s.amount, 'neg');
    return `
      <li class="tx sch">
        <div class="tx-badge" style="--c:${c?.color || '#8a93a8'}">${esc((c?.name || '?').slice(0, 1))}</div>
        <div class="tx-main"><div class="tx-title">${esc(s.note || c?.name || 'Scheduled')}</div><div class="tx-sub">${esc(repeatLabel(s.repeat))} · ${esc(c?.name || 'No category')} · ${esc(a?.name || '?')}${s.nextMonth ? ' · counts in the next month' : ''}</div></div>
        <div class="tx-amt">${amt}<div class="tx-date">${s.next <= todayISO() ? `<button type="button" class="chip due-chip" data-act="review-sch" data-id="${s.id}">Waiting · review</button>` : `Next: ${niceDate(s.next)}`}</div></div>
        <button type="button" class="icon-btn sch-del" data-act="del-sch" data-id="${s.id}" title="Stop this scheduled entry" aria-label="Stop this scheduled entry">×</button>
      </li>`;
  }

  function niceDate(iso) {
    const t = todayISO();
    if (iso === t) return 'Today';
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (iso === isoLocal(y).slice(0, 10)) return 'Yesterday';
    return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: iso.slice(0, 4) === t.slice(0, 4) ? undefined : 'numeric' });
  }

  // Pure: an amount range typed in the search box, in centimes, or null for a plain search.
  // ">500" more than, "<100" less than, ">=500" / "<=100" with the limit itself, "100-250" between
  // (both included). A comma works as the decimal point too.
  function amountQuery(q) {
    const n = v => Math.round(parseFloat(v.replace(',', '.')) * 100);
    const num = '([0-9]+(?:[.,][0-9]{1,2})?)';
    let m = String(q || '').trim().match(new RegExp(`^([<>]=?) *${num}$`));
    if (m) {
      const v = n(m[2]);
      return m[1] === '>' ? { min: v + 1, max: Infinity } : m[1] === '>=' ? { min: v, max: Infinity } : m[1] === '<' ? { min: 0, max: v - 1 } : { min: 0, max: v };
    }
    m = String(q || '').trim().match(new RegExp(`^${num} *- *${num}$`));
    if (m) { const a = n(m[1]), b = n(m[2]); return { min: Math.min(a, b), max: Math.max(a, b) }; }
    return null;
  }
  function viewTxns() {
    // the month being filtered on is always in the list, even with no transactions yet (the
    // Overview can open an empty month), so the menu shows it and "All months" can clear it
    const months = [...new Set(state.txns.map(txMonth).concat(filters.month ? [filters.month] : []))].sort().reverse();
    // while amounts are hidden, searching never looks at them: a count that changes with ">150"
    // or "99.00" would give the amounts away without the PIN
    const q = filters.q.toLowerCase(), aq = hidden ? null : amountQuery(filters.q);
    const fc = filters.category ? cat(filters.category) : null;
    const list = state.txns.filter(t => {
      if (filters.account && t.accountId !== filters.account && t.toAccountId !== filters.account) return false;
      if (filters.type && t.type !== filters.type) return false;
      if (filters.month && txMonth(t) !== filters.month) return false;
      if (filters.category && t.categoryId !== filters.category) return false;
      if (aq) { if (t.amount < aq.min || t.amount > aq.max) return false; }
      else if (q) {
        const hay = `${t.note || ''} ${cat(t.categoryId)?.name || ''} ${acc(t.accountId)?.name || ''}${hidden ? '' : ' ' + (t.amount / 100).toFixed(2)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort(sortTx);
    let inc = 0, out = 0;
    list.forEach(t => { if (t.type === 'in') inc += t.amount; else if (t.type === 'out') out += t.amount; });
    const groups = {};
    list.forEach(t => (groups[t.date] = groups[t.date] || []).push(t));
    const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label)}</option>`;
    return `
      <section class="panel reveal" ${stagger(0)}>
        <div class="filters">
          <input class="input" id="fq" placeholder="${hidden ? 'Search notes, categories, accounts…' : 'Search notes, categories, amounts… or >500, 100-250'}" value="${esc(filters.q)}">
          <select class="input" id="fa">${opt('', 'All accounts', filters.account)}${state.accounts.map(a => opt(a.id, a.name, filters.account)).join('')}</select>
          <select class="input" id="ft">${opt('', 'All types', filters.type)}${opt('in', 'Money in', filters.type)}${opt('out', 'Money out', filters.type)}${opt('transfer', 'Transfers', filters.type)}</select>
          <select class="input" id="fm">${opt('', 'All months', filters.month)}${months.map(m => opt(m, new Date(m + '-15').toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), filters.month)).join('')}</select>
        </div>
        <div class="filter-sum">
          ${filters.category ? `<button type="button" class="chip cat-filter" data-act="clear-cat" title="Show every category" style="--c:${esc(fc?.color || '#94a3b8')}"><i></i>${esc(fc?.name || 'Category')}<b aria-hidden="true">×</b></button>` : ''}
          <span>${list.length} transaction${list.length === 1 ? '' : 's'}</span>
          <span class="pos">${fmt(inc, true)}</span><span class="neg">${fmt(-out)}</span>
        </div>
      </section>
      ${state.scheduled.length ? `<section class="panel reveal" ${stagger(1)}>
        <div class="day-head">Scheduled</div>
        <ul class="tx-list">${[...state.scheduled].sort((a, b) => a.next.localeCompare(b.next)).map(schRow).join('')}</ul>
      </section>` : ''}
      ${(() => { const regs = filters.q || filters.account || filters.type || filters.month || filters.category ? [] : regularNow();
        return regs.length ? `<section class="panel reveal reg-panel" ${stagger(1)}>
        <div class="day-head">Comes back every month</div>
        <p class="muted small reg-why">Not scheduled yet. Schedule one and it is planned ahead each month, and asked about on its day.</p>
        <ul class="tx-list">${regs.map(regularRow).join('')}</ul>
      </section>` : ''; })()}
      <section class="panel reveal" ${stagger(1)}>
        ${list.length ? Object.keys(groups).map(d => `
          <div class="day-head">${niceDate(d)}</div>
          <ul class="tx-list">${groups[d].map(txRow).join('')}</ul>`).join('') : state.txns.length ? '<div class="empty"><p>Nothing matches these filters.</p></div>' : emptyTx()}
      </section>`;
  }

  // Pure: an account's month (in, out, and transfers in/out of it), from the transactions.
  function accountMonth(txns, accountId, mk) {
    const r = { inc: 0, out: 0, tin: 0, tout: 0, n: 0 };
    for (const t of txns) {
      if (txMonth(t) !== mk) continue;
      if (t.type === 'in' && t.accountId === accountId) { r.inc += t.amount; r.n++; }
      else if (t.type === 'out' && t.accountId === accountId) { r.out += t.amount; r.n++; }
      else if (t.type === 'transfer') {
        if (t.accountId === accountId) { r.tout += t.amount; r.n++; }
        if (t.toAccountId === accountId) { r.tin += t.amount; r.n++; }
      }
    }
    return r;
  }
  function viewAccounts() {
    const mk = curMonth(), total = totalBalance();
    const days = [];
    for (let d = 29; d >= 0; d -= 3) { const dt = new Date(); dt.setDate(dt.getDate() - d); days.push(isoLocal(dt).slice(0, 10)); }
    const oldest = state.accounts.filter(a => a.matched).map(a => a.matched).sort()[0];
    const never = state.accounts.filter(a => !a.matched).length;
    return `
      <section class="panel acc-sum reveal" ${stagger(0)}>
        <div class="acc-sum-main">
          <span class="acc-sum-label">Across ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}</span>
          <span class="acc-sum-total money ${total < 0 ? 'neg' : ''}">${fmt(total)}</span>
          <span class="muted small">${never ? `${never} never matched with the bank` : oldest ? `Every account matched with the bank · the oldest ${esc(relDay(oldest))}` : ''}</span>
        </div>
        <div class="acc-sum-btns">
          <button class="btn" data-act="new-transfer">⇄ Move money</button>
          <button class="btn primary" data-act="add-account">+ Add account</button>
        </div>
      </section>
      <section class="acc-big">
        ${state.accounts.map((a, i) => {
          const b = balanceOf(a), m = accountMonth(state.txns, a.id, mk);
          const n = state.txns.filter(t => t.accountId === a.id || t.toAccountId === a.id).length;
          const flowIn = m.inc + m.tin, flowOut = m.out + m.tout, big = Math.max(flowIn, flowOut, 1);
          const open = !hidden || shapes;
          return `
          <div class="panel acc-panel reveal tilt-soft" style="--i:${i + 1};--c:${a.color}">
            <div class="acc-panel-top"><span class="dot"></span><h3>${esc(a.name)}</h3><span class="acc-matched ${a.matched ? '' : 'never'}">${a.matched ? 'Matched ' + esc(relDay(a.matched)) : 'Never matched'}</span></div>
            <div class="acc-bal money ${b < 0 ? 'neg' : ''}">${fmt(b)}</div>
            <canvas class="spark acc-spark" data-spark="${a.id}" data-days="${days.join(',')}" aria-hidden="true"></canvas>
            <div class="acc-month">
              <span class="acc-month-h">This month</span>
              <div class="acc-flow in"><span>In</span><i class="${open ? '' : 'veil'}" style="--w:${open ? (flowIn / big * 100).toFixed(1) : 60}%"></i>${money(flowIn, 'pos')}</div>
              <div class="acc-flow out"><span>Out</span><i class="${open ? '' : 'veil'}" style="--w:${open ? (flowOut / big * 100).toFixed(1) : 60}%"></i>${money(flowOut, 'neg')}</div>
            </div>
            <div class="muted small acc-meta">Started at ${fmt(a.start)} · ${n} transaction${n === 1 ? '' : 's'} in all${m.tin || m.tout ? ' · transfers included above' : ''}</div>
            <div class="row-btns acc-btns">
              <button class="btn primary" data-act="match" data-id="${a.id}">Match with bank</button>
              <button class="btn" data-act="filter-account" data-id="${a.id}">Transactions</button>
              <button class="btn" data-act="edit-account" data-id="${a.id}">Edit</button>
            </div>
          </div>`;
        }).join('')}
      </section>`;
  }

  // Pure: how safe the backup is, from when it was last made (ISO or empty), the changes since,
  // and now. 'good' (recent, few changes), 'due' (5+ changes or over a week), 'risk' (never, or
  // over a month, or 30+ changes). share: how full the ring is (time and changes since).
  function backupHealth(lastIso, changes, nowMs) {
    if (!lastIso) return { level: 'risk', days: null, changes: changes || 0, share: 1 };
    const days = Math.max(0, Math.floor((nowMs - Date.parse(lastIso)) / 864e5));
    const c = changes || 0;
    const level = days > 30 || c >= 30 ? 'risk' : days > 7 || c >= 5 ? 'due' : 'good';
    return { level, days, changes: c, share: Math.min(1, Math.max(days / 30, c / 30)) };
  }
  function backupHealthHTML() {
    const h = backupHealth(state.lastBackup, state.changesSinceBackup, Date.now());
    const title = { good: 'Backup is up to date', due: 'A new backup is due', risk: h.days == null ? 'No backup yet' : 'Backup is old' }[h.level];
    const when = h.days == null ? 'If this browser is cleared, your data is gone. Download a backup and keep it somewhere safe, away from this device.'
      : `Last one ${h.days === 0 ? 'today' : h.days === 1 ? 'yesterday' : h.days + ' days ago'}${h.changes ? ` · ${h.changes} change${h.changes === 1 ? '' : 's'} since` : ' · nothing changed since'}`;
    const R = 26, C = 2 * Math.PI * R, fill = h.level === 'good' ? Math.max(.08, 1 - h.share) : h.share;
    return `
      <div class="bk-health ${h.level}">
        <svg class="bk-ring" viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="${R}" class="bk-track"/>
          <circle cx="32" cy="32" r="${R}" class="bk-fill" style="--c:${C.toFixed(1)};--o:${(C * (1 - fill)).toFixed(1)}"/>
          <path class="bk-icon" d="${h.level === 'good' ? 'm24 33 6 6 11-13' : 'M32 21v14m0 6.5v.5'}"/>
        </svg>
        <div><b>${title}</b><span>${esc(when)}</span></div>
      </div>`;
  }
  function viewSettings() {
    const s = state.settings;
    const cats = t => state.categories.filter(c => c.type === t || c.type === 'both');
    const catChips = list => list.map(c => `<span class="cat-chip" style="--c:${c.color}">${esc(c.name)}<button title="Remove" data-act="del-cat" data-id="${c.id}">×</button></span>`).join('');
    return `
      <section class="grid2">
        <div class="panel reveal" ${stagger(0)}>
          <h3>Backup &amp; files</h3>
          <p class="muted small">Your data is saved automatically, encrypted, inside this browser. A <b>backup file</b> is a copy you keep somewhere safe, for another computer or if this browser is cleared.</p>
          ${backupHealthHTML()}
          <div class="row-btns">
            <button class="btn primary" data-act="backup">Download backup file</button>
            <button class="btn" data-act="import">Open a backup file</button>
            <button class="btn" data-act="export-csv">Export CSV (not encrypted)</button>
          </div>
        </div>
        <div class="panel reveal" ${stagger(1)}>
          <h3>Security</h3>
          <label class="field"><span>Lock automatically after</span>
            <select class="input" id="autoLock">${[2, 5, 10, 15, 30, 60, 0].map(m => `<option value="${m}" ${m === s.autoLockMin ? 'selected' : ''}>${m ? m + ' minutes without activity' : 'Never (not recommended)'}</option>`).join('')}</select>
          </label>
          <div class="row-btns">
            <button class="btn" data-act="change-pw">Change password</button>
            <button class="btn" data-act="lock">Lock now</button>
          </div>
          <div class="field"><span>Two-step unlock (authenticator app)</span>
            <div class="row-btns">${s.totp
              ? '<button class="btn" data-act="two-off">Turn off</button>'
              : '<button class="btn" data-act="two-on">Turn on</button>'}</div>
            <p class="muted small">${s.totp
              ? `On. Opening the vault asks for your password, then a code. Recovery codes left: ${s.totp.recovery.length}.`
              : 'Off. Optional: after your password, also ask for a code from your phone. It is a second screen lock, not extra encryption: a long password still protects your backup files.'}</p>
          </div>
          <div class="field"><span>PIN to reveal hidden amounts</span>
            <div class="row-btns">
              <button type="button" class="btn" id="pinSave">${s.pin ? 'Change PIN' : 'Set PIN'}</button>
              ${s.pin ? '<button type="button" class="btn danger" id="pinRemove">Remove</button>' : ''}
            </div>
          </div>
          <p class="muted small">Amounts are hidden when you open the vault. Showing them asks for this PIN (with no PIN set, for your vault password and a new PIN). It is a quick lock for when people see your screen; your vault password is what actually protects the data.</p>
          <label class="field"><span>Alert after 3 wrong PINs, sent to</span>
            <input class="input" id="alertEmail" type="email" placeholder="you@example.com" value="${esc(s.alertEmail || '')}"></label>
          <details class="how" ${s.emailjs ? 'open' : ''}><summary>${s.emailjs ? 'Email alerts are set up' : 'Set up email alerts (optional)'}</summary>
            <p class="small muted">This app normally makes no network connection at all - this is the one exception, and only fires after 3 wrong PINs. It needs your own free <a class="link" href="https://www.emailjs.com" target="_blank" rel="noopener">EmailJS</a> account: create a service and a template with a <code>{{code}}</code> and <code>{{to_email}}</code> variable, then paste the three IDs below. Nobody but you ever sees them; they live only inside this encrypted vault.</p>
            <div class="two">
              <label class="field"><span>Service ID</span><input class="input" type="password" id="ejsService" placeholder="${s.emailjs ? '••••••••' : 'service_xxxxxxx'}"></label>
              <label class="field"><span>Template ID</span><input class="input" type="password" id="ejsTemplate" placeholder="${s.emailjs ? '••••••••' : 'template_xxxxxxx'}"></label>
            </div>
            <label class="field"><span>Public key</span><input class="input" type="password" id="ejsKey" placeholder="${s.emailjs ? '••••••••' : 'your public key'}"></label>
            ${s.emailjs ? '<p class="muted small">Already saved - hidden here, visible only inside your EmailJS account. Leave a field blank to keep what\'s saved, or type a new value to replace it.</p>' : ''}
            <div class="row-btns">
              <button type="button" class="btn" id="ejsSave">Save</button>
              ${s.emailjs ? '<button type="button" class="btn danger" id="ejsRemove">Remove</button>' : ''}
            </div>
          </details>
          <details class="how"><summary>How is my data protected?</summary>
            <p class="small muted">Everything is encrypted with AES-256-GCM. The key comes from your password through 310,000 rounds of PBKDF2-SHA256, which makes guessing passwords very slow. The password itself is never stored anywhere. Without it, the backup file is unreadable, by anyone, including you. That is why there is no "forgot password".</p>
          </details>
        </div>
      </section>
      <section class="grid2">
        <div class="panel reveal" ${stagger(2)}>
          <h3>Currency</h3>
          <label class="field"><span>Shown next to every amount</span>
            <input class="input" id="currency" maxlength="5" value="${esc(state.currency)}"></label>
          <p class="muted small">Just a label (MAD, EUR, USD…). Changing it does not convert amounts.</p>
        </div>
        <div class="panel reveal" ${stagger(3)}>
          <h3>Categories</h3>
          <div class="muted small">Money in</div><div class="cat-wrap">${catChips(cats('in'))}</div>
          <div class="muted small">Money out</div><div class="cat-wrap">${catChips(cats('out'))}</div>
          <form class="inline-form" id="catForm">
            <input class="input" id="catName" placeholder="New category" maxlength="40" required>
            <select class="input" id="catType"><option value="out">Money out</option><option value="in">Money in</option></select>
            <button class="btn">Add</button>
          </form>
        </div>
      </section>
      <section class="panel reveal" ${stagger(4)}>
        <h3>Money animations</h3>
        <p class="muted small">After you save a new transaction, a short 3D scene plays and ends on a printed receipt with your details (amount, category, reason, date) that waits for you to approve it. Expenses: a card on the payment terminal, or cash on a tray. Bank to cash: an ATM withdrawal into your wallet. Cash to bank: a deposit. Money in: a bank credit, or cash into your wallet.</p>
        <div class="two">
          <label class="field"><span>After each new transaction</span>
            <select class="input" id="payFx"><option value="on" ${s.payFx !== false ? 'selected' : ''}>Play the animation</option><option value="off" ${s.payFx === false ? 'selected' : ''}>Off</option></select></label>
          <label class="field"><span>Card style</span>
            <select class="input" id="payFxCard">${[['alternate', 'Alternate chip and contactless'], ['insert', 'Always insert the chip'], ['tap', 'Always contactless']].map(([v, l]) => `<option value="${v}" ${(s.payFxCard || 'alternate') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        </div>
        <div class="fx-previews">
          ${[['card', 'Card', 'Payment terminal'], ['notes', 'Notes', 'Cash over 50'], ['coins', 'Coins', 'Cash under 50'], ['withdraw', 'Withdraw', 'Bank to cash'], ['deposit', 'Deposit', 'Cash to bank'], ['income', 'Salary', 'Money in, bank'], ['cashin', 'Cash in', 'Money in, cash']]
            .map(([v, l, d]) => `<button type="button" class="fx-prev" data-act="payfx-preview" data-id="${v}"><b>${l}</b><span>${d}</span><i aria-hidden="true">▶</i></button>`).join('')}
        </div>
      </section>
      <section class="panel reveal" ${stagger(5)}>
        <h3>Support</h3>
        <p class="muted small">Need help, found a bug or have an idea? This opens a Google Form in your browser. The app sends nothing: only what you type there. Never include your password, PIN, vault file or real amounts.</p>
        <div class="row-btns"><a class="btn support-link" href="https://docs.google.com/forms/d/e/1FAIpQLSeeVULaJye1FRSffpbTX2n8JGhH7mQegcDjyj3gHah8Uv9ebg/viewform" target="_blank" rel="noopener noreferrer">Support</a></div>
      </section>
      <section class="panel danger reveal" ${stagger(5)}>
        <h3>Danger zone</h3>
        <p class="muted small">Removes the vault from this browser only. Your backup files are not touched.</p>
        <button class="btn danger" data-act="erase">Erase vault from this browser</button>
      </section>`;
  }

  function after(v) {
    if (v === 'accounts') $$('#view-accounts [data-spark]').forEach(c => { const a = acc(c.dataset.spark); if (a) Charts.spark(c, c.dataset.days.split(',').map(d => balanceOf(a, d)), a.color, hidden); });
    if (v === 'overview') {
      countUp($('#heroTotal'), totalBalance());
      drawOverviewCharts();
    }
    if (v === 'txns') {
      const deb = fn => { let t; return e => { clearTimeout(t); t = setTimeout(() => fn(e), 160); }; };
      $('#fq').addEventListener('input', deb(e => { filters.q = e.target.value; renderKeepFocus(); }));
      $('#fa').addEventListener('change', e => { filters.account = e.target.value; render(false); });
      $('#ft').addEventListener('change', e => { filters.type = e.target.value; render(false); });
      $('#fm').addEventListener('change', e => { filters.month = e.target.value; render(false); });
    }
    if (v === 'settings') {
      $('#autoLock').addEventListener('change', e => { state.settings.autoLockMin = +e.target.value; commit('Auto-lock updated'); });
      $('#payFx').addEventListener('change', e => { state.settings.payFx = e.target.value === 'on'; commit(state.settings.payFx ? 'Money animations on' : 'Money animations off'); });
      $('#payFxCard').addEventListener('change', e => { state.settings.payFxCard = e.target.value; commit('Card style saved'); });
      $('#pinSave').addEventListener('click', async () => {
        if (await choosePin(state.settings.pin ? 'Change PIN' : 'Set PIN', 'Ready for the next time you show amounts.')) commit('PIN saved');
      });
      $('#pinRemove')?.addEventListener('click', async () => {
        if (!(await confirmVaultPassword('Remove PIN'))) return;
        if (!(await confirmDialog('Remove the PIN? The next time you show the amounts, you choose a new one (after your vault password).'))) return;
        delete state.settings.pin;
        state.settings.pinFails = 0;
        commit('PIN removed');
      });
      $('#alertEmail').addEventListener('change', e => {
        state.settings.alertEmail = e.target.value.trim();
        commit('Alert email saved');
      });
      $('#ejsSave').addEventListener('click', async () => {
        // Blank field = keep what's already saved (the field shows no value to type over by
        // design); only a non-blank field replaces that part.
        const prev = state.settings.emailjs || {};
        const service = $('#ejsService').value.trim() || prev.service;
        const template = $('#ejsTemplate').value.trim() || prev.template;
        const key = $('#ejsKey').value.trim() || prev.key;
        if (!service || !template || !key) return alertDialog('Fill in all three EmailJS fields.');
        if (!(await confirmVaultPassword('Save email alert settings'))) return;
        state.settings.emailjs = { service, template, key };
        commit('Email alerts set up');
      });
      $('#ejsRemove')?.addEventListener('click', async () => {
        if (!(await confirmDialog('Turn off email alerts? A wrong-PIN lockout will then just ask for your vault password.'))) return;
        if (!(await confirmVaultPassword('Turn off email alerts'))) return;
        delete state.settings.emailjs;
        commit('Email alerts turned off');
      });
      $('#currency').addEventListener('change', e => {
        const c = e.target.value.trim().toUpperCase().slice(0, 5);
        if (c) { state.currency = c; commit('Currency label updated'); }
      });
      $('#catForm').addEventListener('submit', e => {
        e.preventDefault();
        const name = $('#catName').value.trim();
        if (!name) return;
        state.categories.push({ id: uid(), name, type: $('#catType').value, color: catColor(name, state.categories.map(c => c.color)) });
        commit('Category added');
      });
    }
  }

  function renderKeepFocus() {
    const pos = $('#fq').selectionStart;
    render(false);
    const f = $('#fq');
    f.focus();
    f.setSelectionRange(pos, pos);
  }

  // The total rolls to its new value like a mechanical counter. Only when the number really changes
  // and can be seen: hidden amounts stay dots, and a background tab just gets the number.
  function countUp(el, target) {
    if (!el) return;
    el.classList.toggle('neg', target < 0);
    const a = fmt(shownTotal), b = fmt(target);
    const up = target > shownTotal;
    // taken at once: a redraw during the roll then shows the new total instead of starting over
    shownTotal = target;
    if (hidden || calm || a === b || document.visibilityState !== 'visible') { el.textContent = b; return; }
    rollDigits(el, a, b, up);
  }
  function rollDigits(el, a, b, up) {
    const H = 1.05;   // em, one row of the drum (the total's line height)
    const src = (' '.repeat(Math.max(0, b.length - a.length)) + a).slice(-b.length);
    const isD = c => c >= '0' && c <= '9';
    const nDigits = [...b].filter(isD).length;
    const cols = [];
    let html = '', di = 0, differs = false;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (src[i] !== c) differs = true;
      if (!isD(c)) { html += `<span class="odo-k">${esc(c)}</span>`; continue; }
      const s0 = isD(src[i]) ? +src[i] : 0, s1 = +c, fromRight = nDigits - 1 - di++;
      // every digit from the first one that differs spins; the lower the place, the more turns
      const laps = differs ? Math.max(1, 3 - Math.floor(fromRight / 2)) : 0;
      let i0, i1;
      if (up) { i0 = s0; i1 = s1 + 10 * laps; if (i1 < i0) i1 += 10; }
      else { i0 = s0 + 40; i1 = s1 + 40 - 10 * laps; if (i1 > i0) i1 -= 10; }
      cols.push({ i0, i1 });
      html += `<span class="odo-c"><span class="odo-s">${Array.from({ length: 50 }, (_, r) => `<i>${r % 10}</i>`).join('')}</span></span>`;
    }
    el.setAttribute('aria-label', b);
    el.classList.add('odo-run');
    el.innerHTML = html;
    const strips = $$('.odo-s', el);
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (!el.isConnected) return;
      el.classList.remove('odo-run');
      el.removeAttribute('aria-label');
      el.textContent = b;
    };
    const anims = strips.map((s, k) => {
      const { i0, i1 } = cols[k];
      // the drums settle one after another from left to right, each with a small mechanical bounce
      return s.animate([{ transform: `translateY(${-i0 * H}em)` }, { transform: `translateY(${-i1 * H}em)` }],
        { duration: 1000 + k * 85, delay: 40, easing: 'cubic-bezier(.2, .85, .3, 1.08)', fill: 'forwards' });
    });
    Promise.all(anims.map(x => x.finished)).then(finish, finish);
    setTimeout(finish, 1300 + strips.length * 85 + 400);   // never leave the drums on screen
  }


  // ---------- overview charts ----------
  // Each chart is live (hover or tap for exact values) and has a one-line takeaway under it,
  // computed from the real numbers only. Amounts in tooltips and takeaways go through fmt(), so
  // they show as dots while amounts are hidden. While hidden the charts are blurred by CSS, so
  // they are drawn once without their intro (animating behind a blur only costs frames).
  const units = v => fmt(Math.round(v * 100));   // chart values are in currency units
  // While amounts are hidden the takeaways stay empty: their words alone ("Up", "kept", "spent
  // more") would tell an onlooker how the money is going.
  const setTake = (id, html) => { const el = $(id); if (el) el.innerHTML = hidden ? '' : html; };

  function drawOverviewCharts() {
    // a resize can land while the vault is opening, before the Overview's cards exist
    if (!$('#donutLegend')) return;
    drawLine();
    drawFlow();
    drawBars();
    drawDonut();
    $$('[data-spark]').forEach(c => {
      const a = acc(c.dataset.spark);
      Charts.spark(c, c.dataset.days.split(',').map(d => balanceOf(a, d)), a.color, hidden);
    });
  }

  function drawLine() {
    const today = todayISO();
    const dates = state.txns.map(t => t.date).sort();
    const back = n => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d); };
    const days = { '1m': 30, '3m': 91, '6m': 182, '1y': 365 }[lineRange];
    let startISO = days ? back(days) : (dates[0] && dates[0] < back(14) ? dates[0] : back(14));
    if (!days && dates[0]) { const d = new Date(dates[0] + 'T12:00:00'); d.setDate(d.getDate() - 1); startISO = isoLocal(d); }
    const pts = [];
    const d0 = new Date(startISO + 'T12:00:00');
    const span = Math.max(1, Math.round((new Date(today + 'T12:00:00') - d0) / 864e5));
    const step = Math.max(1, Math.floor(span / 90));
    for (let i = 0; i <= span; i += step) {
      const d = new Date(d0); d.setDate(d.getDate() + i);
      const iso = isoLocal(d).slice(0, 10);
      pts.push({ label: niceDate(iso), value: totalBalance(iso) / 100 });
    }
    if (pts.length && pts[pts.length - 1].label !== 'Today') pts.push({ label: 'Today', value: totalBalance(today) / 100 });
    const list = dates.length ? pts : [];
    Charts.line($('#lineChart'), list, { short: v => fmtShort(v), full: units, key: `line-${lineRange}-${hidden}-${shapes}`, still: hidden && !shapes });
    if (list.length > 1) {
      const ch = list[list.length - 1].value - list[0].value;
      setTake('#lineTake', ch ? `<b class="${ch > 0 ? 'good' : 'bad'}">${ch > 0 ? '▲ Up' : '▼ Down'} ${esc(units(Math.abs(ch)))}</b> since ${esc(list[0].label)}.` : `No change since ${esc(list[0].label)}.`);
    } else setTake('#lineTake', '');
  }

  function drawBars() {
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i);
      const mk = isoLocal(d).slice(0, 7);
      const m = monthTotals(mk);
      months.push({ key: mk, label: d.toLocaleDateString(undefined, { month: 'short' }), long: d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), inc: m.inc / 100, out: m.out / 100 });
    }
    Charts.bars($('#barChart'), months, {
      full: units, key: `bars-${hidden}-${shapes}`, still: hidden && !shapes,
      // a tap on a month opens its transactions
      onPick: i => { if (i != null) showTxns({ month: months[i].key }); }
    });
    const cur = months[months.length - 1], net = cur.inc - cur.out;
    const kept = months.filter(m => m.inc || m.out).filter(m => m.inc >= m.out).length, active = months.filter(m => m.inc || m.out).length;
    setTake('#barTake', !cur.inc && !cur.out ? 'Nothing moved this month yet. Tap a month to see its transactions.'
      : `This month you ${net >= 0 ? `<b class="good">kept ${esc(units(net))}</b>` : `<b class="bad">spent ${esc(units(-net))} more</b> than came in`}${active > 1 ? `. ${kept} of the last ${active} months ended with money kept.` : '.'}`);
  }

  function categorySpend(mk) {
    const by = {};
    state.txns.filter(t => t.type === 'out' && txMonth(t) === mk).forEach(t => { by[t.categoryId] = (by[t.categoryId] || 0) + t.amount; });
    return by;
  }

  function drawDonut() {
    const mk = cmk('donut'), by = categorySpend(mk);
    let slices = Object.entries(by).map(([id, v]) => ({ id, label: cat(id)?.name || 'Other', value: v, color: cat(id)?.color || '#94a3b8' })).sort((a, b) => b.value - a.value);
    if (slices.length > 6) {
      const rest = slices.slice(5).reduce((s, x) => s + x.value, 0);
      slices = [...slices.slice(0, 5), { id: '', label: 'Everything else', value: rest, color: '#64748b' }];
    }
    const total = slices.reduce((s, x) => s + x.value, 0);
    const canvas = $('#donutChart'), legend = $('#donutLegend'), go = $('#donutGo');
    // picking a category (on the ring or in the list) highlights it everywhere and offers its transactions
    const sync = sel => {
      $$('.lg', legend).forEach((b, i) => b.classList.toggle('on', i === sel));
      const s = slices[sel];
      go.hidden = !(s && s.id);
      if (s && s.id) go.textContent = `See ${s.label} transactions →`;
      // by category id, not by searching its name (a name can appear in notes or other categories)
      go.onclick = () => { if (s && s.id) showTxns({ type: 'out', month: mk, category: s.id }); };
    };
    Charts.donut(canvas, slices, { full: v => fmt(v), center: hidden ? '•••' : fmtShort(total / 100), sub: 'spent', key: `donut-${mk}-${total}-${hidden}-${shapes}`, onPick: sync, still: hidden && !shapes,
      onHover: i => $$('.lg', legend).forEach((b, j) => b.classList.toggle('hot', j === i)) });
    legend.innerHTML = slices.map((s, i) => `
      <li><button type="button" class="lg" data-i="${i}" style="--c:${s.color};--f:${total ? (s.value / slices[0].value).toFixed(3) : 0}">
        <i></i><span>${esc(s.label)}</span><b class="money">${fmt(s.value)}</b><em>${s.value / total < 0.005 ? '<1' : Math.round((s.value / total) * 100)}%</em><u></u>
      </button></li>`).join('');
    $$('.lg', legend).forEach(b => {
      const i = +b.dataset.i;
      b.addEventListener('mouseenter', () => canvas._setActive && canvas._setActive(i, false));
      b.addEventListener('mouseleave', () => canvas._setActive && canvas._setActive(null, false));
      b.addEventListener('click', () => { if (canvas._setActive) sync(canvas._setActive(i, true)); });
    });
    sync(canvas._s ? canvas._s.sel : null);
    if (!total) return setTake('#donutTake', '');
    // the top category, and how its share compares with last month
    const top = slices[0], share = Math.round((top.value / total) * 100);
    const lastBy = categorySpend(shiftMonth(mk, -1)), lastTotal = Object.values(lastBy).reduce((s, v) => s + v, 0);
    const lastShare = top.id && lastTotal ? Math.round(((lastBy[top.id] || 0) / lastTotal) * 100) : null;
    setTake('#donutTake', `<b style="color:${top.color}">${esc(top.label)}</b> is your biggest spend: ${share}% ${monthWords(mk)}${lastShare != null ? ` (${lastShare}% the month before)` : ''}. Tap a category to see its total.`);
  }

  // Start of the month, plus money in, minus each big category, equals where you are now.
  // Transfers between your own accounts cancel out, so they are not steps.
  function drawFlow() {
    const mk = cmk('flow'), cur = mk === curMonth();
    const d = new Date(mk + '-01T12:00:00'); d.setDate(0);   // the day before the month starts
    const start = totalBalance(isoLocal(d).slice(0, 10)) / 100;
    const { inc, out } = monthTotals(mk);
    const by = Object.entries(categorySpend(mk)).map(([id, v]) => ({ id, v })).sort((a, b) => b.v - a.v);
    const top = by.slice(0, 4), rest = by.slice(4).reduce((s, x) => s + x.v, 0);
    const steps = [{ label: 'Start', value: start, color: '#37b7ff', total: true }];
    if (inc) steps.push({ label: 'Money in', value: inc / 100, color: '#2fe6b0' });
    top.forEach(x => steps.push({ label: cat(x.id)?.name || 'Other', value: -x.v / 100, color: cat(x.id)?.color || '#94a3b8' }));
    if (rest) steps.push({ label: 'Everything else', value: -rest / 100, color: '#64748b' });
    steps.push({ label: cur ? 'Now' : 'End', value: start + (inc - out) / 100, color: '#7c6cff', total: true });
    Charts.waterfall($('#flowChart'), inc || out ? steps : [], { full: units, key: `flow-${mk}-${inc}-${out}-${hidden}-${shapes}`, still: hidden && !shapes });
    if (!inc && !out) return setTake('#flowTake', '');
    const drain = top[0];
    setTake('#flowTake', `${drain ? `Biggest drain: <b style="color:${cat(drain.id)?.color || '#94a3b8'}">${esc(cat(drain.id)?.name || 'Other')}</b> (−${esc(fmt(drain.v))}). ` : ''}`
      + `The month started at ${esc(units(start))} and ${cur ? 'is now at' : 'ended at'} <b class="${inc >= out ? 'good' : 'bad'}">${esc(units(start + (inc - out) / 100))}</b>.`);
  }

  // ---------- 3D tilt ----------
  const fine = window.matchMedia('(pointer: fine)').matches;
  function bindTilt(root) {
    if (!fine) return;
    $$('.tilt, .tilt-soft', root).forEach(el => {
      const max = el.classList.contains('tilt') ? 10 : 3;
      el.addEventListener('pointermove', e => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        el.style.setProperty('--rx', `${(0.5 - y) * max}deg`);
        el.style.setProperty('--ry', `${(x - 0.5) * max}deg`);
        el.style.setProperty('--gx', `${x * 100}%`);
        el.style.setProperty('--gy', `${y * 100}%`);
      });
      el.addEventListener('pointerleave', () => {
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      });
    });
  }

  // ---------- modals ----------
  // rootId defaults to '#modal-root' (the normal forms: new transaction, edit account, etc).
  // Dialogs (confirm/alert/prompt replacements, below) use '#dialog-root' instead, a separate
  // stacking layer, so a dialog can open on top of a modal that is already open without closing it.
  function openModal(html, onMount, rootId = 'modal-root') {
    const root = $('#' + rootId);
    root.innerHTML = `<div class="modal-bg"></div><div class="modal" role="dialog" aria-modal="true"><button class="modal-x" data-close aria-label="Close">×</button>${html}</div>`;
    root.hidden = false;
    // the 3D background is behind a dark, blurred backdrop now: let it rest until the form closes
    if (Scene3D.hold) Scene3D.hold('modal:' + rootId, true);
    requestAnimationFrame(() => root.classList.add('open'));
    $$('[data-close]', root).forEach(b => b.addEventListener('click', () => closeModal(rootId)));
    $('.modal-bg', root).addEventListener('click', () => closeModal(rootId));
    onMount && onMount($('.modal', root));
    const f = $('.modal [autofocus]', root);
    if (f) setTimeout(() => f.focus(), 80);
  }
  function closeModal(rootId = 'modal-root') {
    const root = $('#' + rootId);
    if (root.hidden) return;
    root.classList.remove('open');
    setTimeout(() => { root.hidden = true; root.innerHTML = ''; if (Scene3D.hold) Scene3D.hold('modal:' + rootId, false); }, 250);
  }

  // ---------- in-app dialogs (replace the browser's native confirm()/alert()/prompt()) ----------
  // Terminology: confirm()/alert()/prompt() are "native dialogs" (a.k.a. browser-chrome dialogs) -
  // synchronous, rendered by the browser itself outside the page ("This page says…"), unstyled and
  // un-skinnable, and they block the whole tab's JS while open. These three below are "in-app
  // dialogs" (a.k.a. custom/app-native modals) - built from the same openModal() HTML/CSS everything
  // else uses, fully themed, non-blocking (they return a Promise you await instead of freezing the
  // page), and stackable on top of another open modal via '#dialog-root'.
  function confirmDialog(message, opts = {}) {
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      openModal(`
        <h2>${esc(opts.title || 'Are you sure?')}</h2>
        <p>${esc(message)}</p>
        <div class="row-btns end">
          <button type="button" class="btn" id="dlgNo">${esc(opts.cancelLabel || 'Cancel')}</button>
          <button type="button" class="btn ${opts.danger ? 'danger' : 'primary'}" id="dlgYes" autofocus>${esc(opts.confirmLabel || 'Confirm')}</button>
        </div>`, m => {
        $('#dlgYes', m).addEventListener('click', () => { finish(true); closeModal('dialog-root'); });
        $('#dlgNo', m).addEventListener('click', () => finish(false));
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }
  function alertDialog(message, opts = {}) {
    return new Promise(resolve => {
      let settled = false;
      const finish = () => { if (settled) return; settled = true; resolve(); };
      openModal(`
        <h2>${esc(opts.title || 'Note')}</h2>
        <p>${esc(message)}</p>
        <div class="row-btns end"><button type="button" class="btn primary" id="dlgOk" autofocus>OK</button></div>`, m => {
        $('#dlgOk', m).addEventListener('click', () => closeModal('dialog-root'));
      }, 'dialog-root');
      watchDismiss('dialog-root', finish);
    });
  }
  function promptTextDialog(message, { match, title = 'Confirm', confirmLabel = 'Confirm', danger = true } = {}) {
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      openModal(`
        <h2>${esc(title)}</h2>
        <p>${esc(message)}</p>
        <form id="dlgForm" class="form">
          <input class="input" id="dlgInput" autocomplete="off" autofocus placeholder="${esc(match)}">
          <div class="row-btns end">
            <button type="button" class="btn" data-close>Cancel</button>
            <button class="btn ${danger ? 'danger' : 'primary'}">${esc(confirmLabel)}</button>
          </div>
        </form>`, m => {
        $('#dlgForm', m).addEventListener('submit', e => {
          e.preventDefault();
          if ($('#dlgInput', m).value !== match) return;
          finish(true);
          closeModal('dialog-root');
        });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }
  // Resolves a dialog Promise as "dismissed" (X, backdrop click, Escape) without duplicating
  // that close logic three times - fires once when the given root goes from open to hidden.
  function watchDismiss(rootId, onDismiss) {
    const root = $('#' + rootId);
    const obs = new MutationObserver(() => { if (root.hidden) { onDismiss(); obs.disconnect(); } });
    obs.observe(root, { attributes: true, attributeFilter: ['hidden'] });
  }

  // ---------- privacy PIN ----------
  // Separate from the vault password on purpose: this only gates re-revealing amounts after the
  // eye icon hid them (a quick "someone's looking at my screen" deterrent), not the data itself -
  // the data is already decrypted in memory either way. So it's a fast salted SHA-256, not the
  // slow 310k-round PBKDF2 the vault password uses; forgetting it just means removing it again
  // from Settings (you're already authenticated into the vault to get there).
  async function pinHash(pin, saltB64) {
    const salt = saltB64 ? Vault.fromB64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
    const enc = new TextEncoder().encode(pin);
    const buf = new Uint8Array(salt.length + enc.length);
    buf.set(salt);
    buf.set(enc, salt.length);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return { hash: Vault.toB64(digest), salt: Vault.toB64(salt) };
  }
  // Re-asks for the vault password before letting anyone touch the PIN itself. Without this,
  // anyone holding an already-unlocked vault could set/change/remove the PIN from Settings and
  // walk straight past the "someone glanced at my screen" gate it exists to stop.
  function confirmVaultPassword(title) {
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      openModal(`
        <h2>${esc(title)}</h2>
        <p class="muted">Enter your vault password to continue.</p>
        <form id="vpwForm" class="form">
          <input class="input" type="password" id="vpwInput" autocomplete="current-password" autofocus>
          <p class="error" id="vpwErr"></p>
          <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Continue</button></div>
        </form>`, m => {
        $('#vpwForm', m).addEventListener('submit', async e => {
          e.preventDefault();
          const err = $('#vpwErr', m);
          err.textContent = 'Checking…';
          try { await saveChain; await Vault.open($('#vpwInput', m).value, currentPkg()); }
          catch { err.textContent = 'Wrong password.'; return; }
          finish(true);
          closeModal('dialog-root');
        });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }
  async function verifyPin(pin) {
    const p = state.settings.pin;
    if (!p) return true;
    const { hash } = await pinHash(pin, p.salt);
    return hash === p.hash;
  }
  // ---------- PIN lockout + email recovery ----------
  // After 3 wrong PINs in a row, the PIN itself is locked (no more guesses accepted) and the
  // only way back in is a one-time code emailed via EmailJS (state.settings.emailjs, pasted in
  // by the user - we never hold that key) plus the vault password. The code lives only in
  // memory (never persisted, never logged) and expires in 10 minutes. This is the one place
  // this otherwise fully-offline app makes a network call, and only when configured.
  let lockoutCode = null, lockoutExpires = 0;
  // Every call this app makes to another site: no cookies or saved logins sent, no address of
  // this page sent, nothing kept in the browser's cache, a redirect to anywhere else refused, and
  // given up after 12 seconds.
  const SAFE_FETCH = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', mode: 'cors' };
  const timeLimit = ms => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {});

  async function sendAlertEmail(code) {
    const e = state.settings.emailjs;
    if (!e || !e.service || !e.template || !e.key || !state.settings.alertEmail) return { sent: false, reason: 'not configured' };
    try {
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        ...SAFE_FETCH, ...timeLimit(12000), method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id: e.service, template_id: e.template, user_id: e.key,
          // Sent under both naming styles (your template's own {{email}}/{{passcode}} plus
          // to_email/code) so it works whether you keep the stock template or edit it later -
          // EmailJS just ignores variables a template doesn't use.
          template_params: { email: state.settings.alertEmail, to_email: state.settings.alertEmail, passcode: code, code, time: new Date().toLocaleString() }
        })
      });
      return { sent: res.ok, reason: res.ok ? '' : `EmailJS responded ${res.status}` };
    } catch (err) {
      return { sent: false, reason: err.message || 'network error' };
    }
  }

  // ---------- PIN pad ----------
  // Glass boxes for typing a PIN. One hidden field takes the typing (keyboard, phone keypad,
  // paste) and the boxes draw it: a dot per digit, never the digit itself, since the PIN is there
  // to hide things from whoever is looking at the screen. While it is checked, the boxes gather
  // into a ring, circle once and close into one box, which turns into a tick; a wrong PIN sends
  // them back into the row, red, and clears them.
  const PG_ICONS = '<svg class="pg-key" viewBox="0 0 24 24"><circle cx="8" cy="15.5" r="4"/><path d="m11 12.5 8.5-8.5M16 7l2.5 2.5M13.5 9.5 16 12"/></svg>' +
    '<svg class="pg-ok" viewBox="0 0 24 24"><path d="M12 3 5 6v5.5c0 4.4 3 8.1 7 9.5 4-1.4 7-5.1 7-9.5V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>';
  const PG_SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5.5c0 4.4 3 8.1 7 9.5 4-1.4 7-5.1 7-9.5V6l-7-3Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>';
  // title and button are the app's own text (a title may hold one <em> for the coloured word)
  function pinPadHTML(p) {
    return `
      <div class="pg" data-s="idle">
        <div class="pg-icon" aria-hidden="true">${PG_ICONS}</div>
        <h2 class="pg-title">${p.title}</h2>
        <p class="muted pg-sub">${esc(p.sub)}</p>
        <div class="pg-stage"><i class="pg-ring"></i><div class="pg-orbit"></div>
          <input class="pg-input" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" aria-label="PIN" autofocus></div>
        <p class="error pg-err" role="alert"></p>
        <button type="button" class="btn gold big pg-go"><i class="spin"></i><span>${p.button}</span></button>
      </div>`;
  }
  // o.len: the PIN's length (0 = not known: 4 to 6 boxes, checked on Enter); o.quick: no ring
  // animation (the first step of choosing a PIN); o.submit(value) resolves to { ok } or
  // { ok: false, msg, lockout } or { next }; o.ok: the title, sub and button shown on success.
  function pinPad(m, o) {
    const root = $('.pg', m), stage = $('.pg-stage', m), orbit = $('.pg-orbit', m), input = $('.pg-input', m);
    const go = $('.pg-go', m), err = $('.pg-err', m);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const SPRING = 'cubic-bezier(.34, 1.5, .55, 1)', SWING = 'cubic-bezier(.65, 0, .35, 1)';
    let boxes = [], busy = false, close = null;
    const alive = () => m.isConnected && m.parentElement.classList.contains('open');
    const count = () => o.len || Math.min(6, Math.max(4, input.value.length + 1));
    const dims = () => (boxes[0] ? [boxes[0].offsetWidth, boxes[0].offsetHeight] : [54, 62]);
    const rowAt = (k, n) => [(k - (n - 1) / 2) * (dims()[0] + 12), 0];
    const ringAt = (k, n) => {
      const [w, h] = dims(), a = (k * 360 / n - 90) * Math.PI / 180;
      const r = Math.min((n === 4 ? 0.56 : 0.66) * (w + h), (stage.clientHeight - h) / 2 + 12);   // stays near the stage
      return [r * Math.cos(a), r * Math.sin(a)];
    };
    // 6 boxes on a narrow phone: smaller boxes, so the row still fits in the dialog
    function fit(n) {
      stage.style.removeProperty('--bw');
      stage.style.removeProperty('--bh');
      const cs = getComputedStyle(stage), w = parseFloat(cs.getPropertyValue('--bw')), h = parseFloat(cs.getPropertyValue('--bh'));
      const k = Math.min(1, (stage.clientWidth - (n - 1) * 12) / (n * w));
      if (k < 1) { stage.style.setProperty('--bw', Math.floor(w * k) + 'px'); stage.style.setProperty('--bh', Math.floor(h * k) + 'px'); }
    }
    const tf = ([x, y], r = 0, sc = 1) => `translate(${x}px, ${y}px) rotate(${r}deg) scale(${sc})`;
    const run = (el, frames, t) => el.animate(frames, { duration: still ? 1 : t.d, delay: still ? 0 : t.delay || 0, easing: t.e || 'ease', fill: 'forwards' }).finished;
    const wait = ms => new Promise(r => setTimeout(r, still ? 0 : ms));
    const settle = () => [orbit, ...boxes].forEach(el => el.getAnimations().forEach(a => a.cancel()));
    const label = (text, icon) => { $('span', go).innerHTML = (icon || '') + esc(text); };

    function draw(entering) {
      const n = count(), v = input.value;
      fit(n);
      while (boxes.length < n) {
        const b = document.createElement('span');
        b.className = 'pg-box';
        b.innerHTML = '<i class="pg-dot"></i><svg class="pg-check" viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9"/></svg>';
        orbit.appendChild(b);
        boxes.push(b);
        b.style.transform = tf(rowAt(boxes.length - 1, n));
        if (!entering) run(b, [{ opacity: 0, scale: '.6' }, { opacity: 1, scale: '1' }], { d: 320, e: SPRING });
      }
      while (boxes.length > n) boxes.pop().remove();
      boxes.forEach((b, k) => {
        b.style.transform = tf(rowAt(k, n));
        b.classList.toggle('on', k < v.length);
        b.classList.toggle('cur', k === v.length);
      });
      if (entering) boxes.forEach((b, k) => run(b, [{ opacity: 0, translate: '0 14px' }, { opacity: 1, translate: '0 0' }], { d: 420, delay: 60 + k * 55, e: SPRING }));
      go.disabled = v.length < 4;
    }

    async function check() {
      const value = input.value;
      if (busy || value.length < 4 || !alive()) return;
      busy = true;
      err.textContent = '';
      input.readOnly = true;
      if (o.quick) {
        const r = await o.submit(value);
        busy = false;
        input.readOnly = false;
        if (r && r.msg) err.textContent = r.msg;
        return;
      }
      input.blur();   // a phone keyboard would hide the boxes while they move
      const n = boxes.length, rows = boxes.map((b, k) => rowAt(k, n)), rings = boxes.map((b, k) => ringAt(k, n));
      const stack = boxes.map((b, k) => [(k - (n - 1) / 2) * 3, (k - (n - 1) / 2) * -3]);
      root.dataset.s = 'busy';
      go.disabled = true;
      go.classList.add('busy');
      label(o.busyLabel || 'Checking…');
      const result = Promise.resolve(o.submit(value));   // checked while the boxes move
      settle();
      // 1. the row gathers into a ring
      await Promise.all(boxes.map((b, k) => run(b, [{ transform: tf(rows[k]) }, { transform: tf(rings[k], 0, .9) }], { d: 460, delay: k * 40, e: SPRING })));
      // 2. the ring circles once, each box turning on itself as it goes
      await Promise.all([
        run(orbit, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { d: 900, e: SWING }),
        ...boxes.map((b, k) => run(b, [{ transform: tf(rings[k], 0, .9) }, { transform: tf(rings[k], -270, .9) }], { d: 900, e: SWING }))
      ]);
      // 3. and closes into one box
      await Promise.all(boxes.map((b, k) => run(b, [{ transform: tf(rings[k], -270, .9) }, { transform: tf(stack[k], -360, 1) }], { d: 320, delay: k * 35, e: 'cubic-bezier(.5, 0, .75, .2)' })));
      const r = await result;
      if (!alive()) return;
      go.classList.remove('busy');
      if (r && r.ok) {
        const top = boxes[n - 1];
        boxes.forEach((b, k) => { if (b !== top) run(b, [{ opacity: 1 }, { opacity: 0 }], { d: 160, delay: k * 20 }); });
        run(top, [{ transform: tf(stack[n - 1], -360, 1) }, { transform: tf([0, 0], -360, 1.16) }, { transform: tf([0, 0], -360, 1) }], { d: 520, e: SPRING });
        top.classList.add('ok');
        root.dataset.s = 'ok';
        $('.pg-title', m).innerHTML = o.ok.title;
        $('.pg-sub', m).textContent = o.ok.sub;
        label(o.ok.button, PG_SHIELD);
        // it closes by itself, or straight away with a tap on the button
        close = () => { if (close && alive()) { close = null; o.done(value); } };
        go.disabled = false;
        await wait(850);
        if (close) close();
        return;
      }
      // wrong: back into the row, red, a shake, then the dots go
      boxes.forEach(b => b.classList.add('bad'));
      await Promise.all(boxes.map((b, k) => run(b, [{ transform: tf(stack[k], -360, 1) }, { transform: tf(rows[k], -360, 1) }], { d: 560, delay: k * 35, e: SPRING })));
      settle();
      boxes.forEach((b, k) => (b.style.transform = tf(rows[k])));
      root.dataset.s = 'idle';
      stage.classList.remove('shake');
      void stage.offsetWidth;
      stage.classList.add('shake');
      err.textContent = (r && r.msg) || 'Wrong PIN.';
      label(o.button);
      if (r && r.lockout) { await wait(700); if (alive()) o.lockout(); return; }
      await wait(300);
      boxes.forEach((b, k) => setTimeout(() => b.classList.remove('on'), still ? 0 : k * 45));
      await wait(boxes.length * 45 + 120);
      boxes.forEach(b => b.classList.remove('bad'));
      input.value = '';
      input.readOnly = false;
      busy = false;
      draw();
      input.focus();
    }

    input.addEventListener('input', () => {
      if (busy) return;
      const clean = input.value.replace(/\D/g, '').slice(0, o.len || 6);
      if (clean !== input.value) input.value = clean;
      err.textContent = '';
      draw();
      if (o.len && clean.length === o.len) setTimeout(check, still ? 0 : 160);   // the last dot lands first
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
    go.addEventListener('click', () => (close ? close() : check()));
    new ResizeObserver(() => { if (!busy) draw(); }).observe(stage);
    draw(true);

    return {
      // next step in the same dialog (choosing a PIN: type it, then type it again)
      step(next) {
        Object.assign(o, next);
        busy = false;
        input.value = '';
        input.readOnly = false;
        input.maxLength = o.len || 6;
        err.textContent = '';
        $('.pg-title', m).innerHTML = o.title;
        $('.pg-sub', m).textContent = o.sub;
        label(o.button);
        boxes.forEach(b => b.remove());
        boxes = [];
        draw(true);
        input.focus();
      }
    };
  }

  function openPinCheck() {
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };

      function startLockout() {
        lockoutCode = String(Math.floor(100000 + Math.random() * 900000));
        lockoutExpires = Date.now() + 10 * 60000;
        openModal(`<h2>Sending alert…</h2><p class="muted">One moment.</p>`, () => {}, 'dialog-root');
        sendAlertEmail(lockoutCode).then(renderLockout);
      }

      function renderLockout(sendResult) {
        openModal(`
          <h2>Too many wrong PINs</h2>
          <p class="muted">${sendResult?.sent
            ? `A code was emailed to ${esc(state.settings.alertEmail)}. Enter it below with your vault password to unlock.`
            : state.settings.emailjs
              ? `Could not send the email (${esc(sendResult?.reason || 'unknown error')}). Enter your vault password to unlock - fix the email setup in Settings afterwards.`
              : `Email alerts aren't set up yet (Settings &gt; Security). Enter your vault password to unlock.`}</p>
          <form id="recForm" class="form">
            ${sendResult?.sent ? '<label class="field"><span>Code from the email</span><input class="input pin-input" id="recCode" inputmode="numeric" maxlength="6" autofocus autocomplete="off"></label>' : ''}
            <label class="field"><span>Vault password</span><input class="input" type="password" id="recPw" autocomplete="current-password" ${sendResult?.sent ? '' : 'autofocus'}></label>
            <p class="error" id="recErr"></p>
            <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Unlock</button></div>
          </form>`, m => {
          $('#recForm', m).addEventListener('submit', async e2 => {
            e2.preventDefault();
            const err = $('#recErr', m);
            if (sendResult?.sent) {
              const typed = $('#recCode', m).value.trim();
              if (Date.now() > lockoutExpires) { err.textContent = 'That code expired. Close this and try again to get a new one.'; return; }
              if (typed !== lockoutCode) { err.textContent = 'Wrong code.'; return; }
            }
            err.textContent = 'Checking…';
            try { await saveChain; await Vault.open($('#recPw', m).value, currentPkg()); }
            catch { err.textContent = 'Wrong vault password.'; return; }
            lockoutCode = null;
            state.settings.pinFails = 0;
            persist();
            finish(true);
            closeModal('dialog-root');
            toast('Unlocked. Consider setting a new PIN in Settings.', 'in');
          });
        }, 'dialog-root');
        watchDismiss('dialog-root', () => finish(false));
      }

      if ((state.settings.pinFails || 0) >= 3) { startLockout(); return; }

      // A PIN set before the boxes existed has no length saved: it is checked on Enter once,
      // then its length is kept and later it is checked as soon as the last digit is typed.
      const len = state.settings.pin.len || 0;
      openModal(pinPadHTML({ title: 'Enter your <em>PIN</em>', sub: len ? `Type your ${len}-digit PIN to show the amounts.` : 'Type your PIN, then press Enter.', button: 'Show amounts' }), m => {
        pinPad(m, {
          len, button: 'Show amounts',
          ok: { title: 'PIN <em>accepted</em>', sub: 'Showing your amounts.', button: 'Amounts shown' },
          submit: async v => {
            const s = state.settings;
            if (!(await verifyPin(v))) {
              s.pinFails = (s.pinFails || 0) + 1;
              persist();
              const left = 3 - s.pinFails;
              return { ok: false, lockout: left <= 0, msg: left <= 0 ? 'Too many wrong PINs.' : `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.` };
            }
            // saved only when something changed, so showing amounts in an opened file does not mark it as changed
            if (s.pinFails || !s.pin.len) { s.pinFails = 0; s.pin.len = v.length; persist(); }
            return { ok: true };
          },
          done: () => { finish(true); closeModal('dialog-root'); },
          lockout: () => startLockout()
        });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }

  function catOptions(type, sel) {
    return state.categories.filter(c => c.type === type || c.type === 'both').map(c => `<option value="${c.id}" data-color="${esc(c.color)}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  }
  function accOptions(sel, except) {
    return state.accounts.filter(a => a.id !== except).map(a => `<option value="${a.id}" data-color="${esc(a.color)}" ${a.id === sel ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
  }

  // ---------- money animations (payfx.js) ----------
  // An account counts as cash when its name says so (Cash, Espèces, Liquide, Wallet...);
  // everything else is a bank account. What plays depends on where the money goes:
  //   expense from a bank account  -> card on the payment terminal (chip + PIN or contactless)
  //   expense in cash              -> notes (50 or more) or coins (under 50) on a tray
  //   transfer bank -> cash        -> ATM withdrawal, the notes go into the wallet
  //   transfer cash -> bank        -> the wallet opens, the notes go into the ATM's deposit drawer
  //   transfer bank -> bank        -> transfer at the ATM; money in on a bank account: credit on screen
  //   money in on cash             -> notes handed into the wallet
  // Every scene ends on the printed receipt with the real details, which waits for Approve.
  // In privacy mode the amount is masked everywhere and cash always shows notes.
  const isCashAccount = a => !!a && /\bcash\b|esp[eè]ces?|liquide|wallet|portefeuille/i.test(a.name);
  const longDate = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  function fxFor(rec) {
    const a = acc(rec.accountId), to = acc(rec.toAccountId), c = cat(rec.categoryId);
    const base = {
      amount: hidden ? 100 : rec.amount / 100, amountText: fmt(rec.amount), date: rec.date,
      title: rec.note || c?.name || (rec.type === 'transfer' ? 'Transfer' : 'Payment'),
      account: a?.name || '', from: a?.name || '', to: (to || a)?.name || '', cardStyle: state.settings.payFxCard || 'alternate'
    };
    const reason = ['Reason', rec.note || 'No note'];
    const when = ['Date', longDate(rec.date)];
    if (rec.type === 'transfer') {
      const kind = isCashAccount(a) && isCashAccount(to) ? 'wallet' : !isCashAccount(a) && isCashAccount(to) ? 'withdraw' : isCashAccount(a) ? 'deposit' : 'transfer';
      return { ...base, kind, typeLabel: 'Transfer', color: '#7c6cff', sign: '', rows: [['From', a?.name, a?.color], ['To', to?.name, to?.color], reason, when] };
    }
    const rows = [['Category', c?.name || 'No category', c?.color], reason, ['Account', a?.name, a?.color], when];
    if (rec.type === 'in') return { ...base, kind: isCashAccount(a) ? 'wallet' : 'credit', from: rec.note || c?.name || 'Virement', typeLabel: 'Money in', color: '#2fe6b0', sign: '+', rows };
    return { ...base, kind: 'pay', method: isCashAccount(a) ? 'cash' : 'card', typeLabel: 'Expense', color: '#ff5d7a', sign: '-', rows };
  }
  async function playMoneyFx(rec, force) {
    if (typeof PayFX === 'undefined' || (!force && state.settings.payFx === false)) return;   // PayFX is a top-level const, not window.PayFX
    const result = await PayFX.play(fxFor(rec));
    // "Edit" on the receipt reopens the saved transaction, so a typo is one tap away
    if (result === 'edit' && !force) { const fresh = state.txns.find(x => x.id === rec.id); if (fresh) openTx(fresh); }
    return result;
  }
  // On the Overview the money then visibly moves between the account cards, and their balances
  // tick from what they were to what they are now: the paying card as the coins leave, the
  // receiving card when they land. Called right after the save has redrawn the cards: the
  // touched cards go back to their old balance at once (under the money animation, so the new
  // one is never seen first), then run() sends the coins and cancel() just shows the new balance.
  function flowOnCards(rec) {
    const none = { run() {}, cancel() {} };
    if (view !== 'overview' || typeof UI === 'undefined') return none;
    const card = id => id && $(`#view-overview .acc-card[data-id="${id}"]`);
    const from = card(rec.accountId), to = card(rec.toAccountId);
    const tick = !hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const held = [];
    const hold = (el, a, delta) => {
      const bal = tick && el && a && $('.acc-bal', el);
      if (!bal) return () => {};
      const now = balanceOf(a), before = now - delta;
      bal.textContent = fmt(before);
      bal.classList.toggle('neg', before < 0);
      let go = () => { go = () => {}; tickBalance(bal, before, now); };
      held.push(() => go());
      return () => go();
    };
    const out = rec.type !== 'in' ? hold(from, acc(rec.accountId), -rec.amount) : null;
    const land = rec.type === 'in' ? hold(from, acc(rec.accountId), rec.amount) : rec.type === 'transfer' && to ? hold(to, acc(rec.toAccountId), rec.amount) : null;
    const all = () => held.forEach(f => f());
    const safety = setTimeout(all, 30000);   // nothing ran it: never leave an old balance for long
    return {
      run() {
        clearTimeout(safety);
        if (out) out();
        setTimeout(all, 2600);   // the coins may never land (a background tab): count anyway
        if (rec.type === 'transfer' && from && to) UI.flow(from, to, { color: '#ffcf6b' }).then(land);
        else if (rec.type === 'in' && from) UI.flow(null, from, { color: '#2fe6b0' }).then(land);
        else if (rec.type === 'out' && from) UI.flow(from, null, { color: '#ff5d7a', count: 8 });
      },
      cancel() { clearTimeout(safety); all(); }
    };
  }
  function tickBalance(el, before, after) {
    const start = performance.now(), dur = 900;
    const done = () => { if (el.isConnected && !hidden) { el.textContent = fmt(after); el.classList.toggle('neg', after < 0); } };
    // the card's 3D tilt keeps the balance lifted (translateZ), so the pop keeps that lift too
    el.animate([{ transform: 'translateZ(40px) scale(1)' }, { transform: 'translateZ(40px) scale(1.06)', offset: 0.25 }, { transform: 'translateZ(40px) scale(1)' }], { duration: 700, easing: 'cubic-bezier(.34, 1.4, .5, 1)' });
    // and the card's edge light runs once around it
    const cardEl = el.closest('.acc-card');
    if (cardEl) { cardEl.classList.remove('lit'); void cardEl.offsetWidth; cardEl.classList.add('lit'); setTimeout(() => cardEl.classList.remove('lit'), 1200); }
    const step = now => {
      if (!el.isConnected || hidden) return;
      const t = Math.min(1, (now - start) / dur);
      if (t >= 1) return done();
      const v = Math.round(before + (after - before) * (1 - Math.pow(1 - t, 3)));
      el.textContent = fmt(v);
      el.classList.toggle('neg', v < 0);   // a balance crossing zero turns red only when it does
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(done, dur + 400);   // rAF pauses in a background tab: never leave an old balance on screen
  }

  const FX_CODES = ['MAD', 'EUR', 'USD', 'GBP', 'CAD', 'AED', 'CHF', 'SAR'];
  // ---------- notes you have used before ----------
  // The same note means the same kind of spending: "Marjane" was Groceries last time, so it is
  // Groceries again. Pure: from the transactions, the categories that still exist, a note and a
  // type ('in' or 'out'), the category of the most recent transaction with that note (case and
  // spaces do not matter), or null.
  const noteKey = n => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
  function suggestCategory(txns, categories, note, type) {
    const k = noteKey(note);
    if (!k) return null;
    const alive = new Set(categories.filter(c => c.type === type || (type === 'out' && c.type !== 'in')).map(c => c.id));
    let best = null;
    for (const t of txns) {
      if (t.type !== type || !alive.has(t.categoryId) || noteKey(t.note) !== k) continue;
      if (!best || t.date > best.date || (t.date === best.date && (t.created || '') > (best.created || ''))) best = t;
    }
    return best ? best.categoryId : null;
  }
  // The notes to offer while typing: most used first (then most recent), each once, as last typed.
  function pastNotes(txns, type, limit = 40) {
    const by = new Map();
    for (const t of txns) {
      if (t.type !== type) continue;
      const k = noteKey(t.note);
      if (!k) continue;
      const e = by.get(k);
      if (!e) by.set(k, { note: t.note.trim(), n: 1, last: t.date });
      else { e.n++; if (t.date >= e.last) { e.last = t.date; e.note = t.note.trim(); } }
    }
    return [...by.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last) || a.note.localeCompare(b.note)).slice(0, limit).map(e => e.note);
  }
  function openTx(existing, presetType, draft) {
    if (!state.accounts.length) return openAccountForm();
    const t = existing || { type: presetType || 'out', amount: 0, accountId: state.accounts[0].id, toAccountId: state.accounts[1]?.id, date: todayISO(), note: '', ...(draft || {}) };
    if (!existing && draft && !acc(t.accountId)) t.accountId = state.accounts[0].id;
    openModal(`
      <h2>${existing ? 'Edit transaction' : 'New transaction'}</h2>
      <form id="txForm" class="form">
        ${existing ? '' : `<div class="say">
          <input class="input" id="sayText" maxlength="160" autocomplete="off" aria-label="Say it in one line" placeholder="Say it in one line: paid 30 cash for taxi">
          <button type="button" class="btn" id="sayGo">Fill</button>
        </div>
        <p class="muted small" id="sayNote" aria-live="polite"></p>`}
        <div class="seg" id="txType">
          <button type="button" data-t="out" class="${t.type === 'out' ? 'on' : ''}">Money out</button>
          <button type="button" data-t="in" class="${t.type === 'in' ? 'on' : ''}">Money in</button>
          <button type="button" data-t="transfer" class="${t.type === 'transfer' ? 'on' : ''}" ${state.accounts.length < 2 ? 'disabled title="Add a second account first"' : ''}>Transfer</button>
          <span class="seg-ind"></span>
        </div>
        <label class="amount-field"><span class="cur">${esc(state.currency)}</span>
          <input id="txAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${t.amount ? (t.amount / 100).toFixed(2) : ''}" autofocus required></label>
        <div class="amount-meta"><button type="button" class="link" id="fxToggle">Paid in another currency? Convert →</button></div>
        <div class="fx-row" id="fxRow" hidden>
          <input class="input" id="fxAmount" inputmode="decimal" placeholder="e.g. 200">
          <select class="input" id="fxCur">${FX_CODES.filter(c => c !== state.currency).map(c => `<option>${c}</option>`).join('')}</select>
          <button type="button" class="btn" id="fxGo">Convert</button>
        </div>
        <p class="muted small" id="fxNote"></p>
        <div class="two">
          <label class="field"><span id="accLabel">${t.type === 'transfer' ? 'From' : 'Account'}</span><select class="input" id="txAcc">${accOptions(t.accountId)}</select></label>
          <label class="field" id="toWrap" ${t.type === 'transfer' ? '' : 'hidden'}><span>To</span><select class="input" id="txTo">${accOptions(t.toAccountId)}</select></label>
          <label class="field" id="catWrap" ${t.type === 'transfer' ? 'hidden' : ''}><span>Category</span><select class="input" id="txCat">${catOptions(t.type === 'transfer' ? 'out' : t.type, t.categoryId)}</select></label>
        </div>
        <div class="two">
          <label class="field"><span>Date</span><input type="hidden" id="txDate" value="${t.date}"><button type="button" class="input" id="txDateBtn" aria-label="Date"></button></label>
          <label class="field"><span>Note (what was it?)</span><input class="input" id="txNote" maxlength="120" placeholder="e.g. Marjane, taxi, Netflix" value="${esc(t.note)}" list="txNotes" autocomplete="off"><datalist id="txNotes"></datalist></label>
        </div>
        <div class="nm" id="nmWrap" ${t.type === 'transfer' ? 'hidden' : ''}>
          <label class="sw-card">
            <input type="checkbox" role="switch" id="txNextMonth" ${t.forMonth && t.forMonth !== monthKey(t.date) ? 'checked' : ''}>
            <span class="sw-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="13" height="15" rx="2.5"/><path d="M3 10h13M7 3v4M12 3v4"/><path class="sw-arrow" d="M15 15h6m-2.5-2.5L21 15l-2.5 2.5"/></svg></span>
            <span class="sw-txt"><b>Count it in next month</b><small id="nmSub">For money paid at the end of a month, like a salary</small></span>
            <span class="sw-track" aria-hidden="true"><i></i></span>
          </label>
          ${existing ? '' : `<label class="sw-card mini" id="nmAlso" hidden>
            <input type="checkbox" role="switch" id="txAlsoPrev">
            <span class="sw-txt"><b id="nmAlsoTitle">Also add last month's one now</b><small id="nmAlsoSub"></small></span>
            <span class="sw-track" aria-hidden="true"><i></i></span>
          </label>`}
        </div>
        ${existing ? '' : `<div class="two" id="repWrap" ${t.type === 'transfer' ? 'hidden' : ''}>
          <label class="field"><span>Repeat</span><select class="input" id="txRepeat">${REPEATS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <p class="rep-when" id="txWhen"></p>
        </div>`}
        <p class="error" id="txErr"></p>
        <div class="row-btns end">
          ${existing ? '<button type="button" class="btn danger" id="txDel">Delete</button><span class="grow"></span>' : ''}
          <button type="button" class="btn" data-close>Cancel</button>
          <button class="btn primary">${existing ? 'Save changes' : 'Add'}</button>
        </div>
      </form>`, m => {
      let type = t.type;
      amountHint($('#txAmount', m));
      $('.amount-meta', m).prepend($('.amount-hint', m));   // the "Read as …" hint and the converter link share one line
      // days that already have money on them get a small green (in) / red (out) dot in the calendar
      const perDay = {};
      state.txns.forEach(x => { if (x.type === 'transfer') return; const d = (perDay[x.date] = perDay[x.date] || { in: 0, out: 0 }); d[x.type]++; });
      const dateCtl = typeof UI !== 'undefined' ? UI.datePicker($('#txDateBtn', m), $('#txDate', m), { marks: k => perDay[k] }) : null;
      // Everything below the date says in words what will happen: which month the money counts in,
      // when it asks to be approved, and (for a monthly entry that counts in the next month and
      // starts later) whether last month's one, already paid, should be added now.
      const dayShort = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      const dayLong = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
      const monthOnly = mk => new Date(mk + '-15T12:00:00').toLocaleDateString(undefined, { month: 'long' });
      const prevSameDay = d => { const [y, mo, dd] = d.split('-').map(Number); const p = new Date(y, mo - 2, 1, 12); p.setDate(Math.min(dd, new Date(p.getFullYear(), p.getMonth() + 1, 0).getDate())); return isoLocal(p); };
      let alsoTouched = false;
      const when = () => {
        const d = $('#txDate', m).value || todayISO(), next = $('#txNextMonth', m).checked;
        const r = $('#txRepeat', m)?.value || 'once', later = d > todayISO();
        const counts = next ? shiftMonth(monthKey(d), 1) : monthKey(d);
        $('#nmSub', m).innerHTML = next ? `Paid ${esc(dayShort(d))} · counts in <b>${esc(monthLong(counts))}</b>` : 'For money paid at the end of a month, like a salary';
        // last month's one: due before today, counting in this month, and nothing like it in this month yet
        const also = $('#nmAlso', m);
        if (also) {
          const prev = prevSameDay(d), cat = $('#txCat', m).value;
          const fits = next && later && r === 'month' && type !== 'transfer' && prev <= todayISO() && shiftMonth(monthKey(prev), 1) === curMonth();
          const have = fits && state.txns.some(x => x.type === type && x.categoryId === cat && txMonth(x) === curMonth());
          also.hidden = !fits || have;
          if (!also.hidden) {
            $('#nmAlsoTitle', m).textContent = `Also add the one paid on ${dayShort(prev)}`;
            $('#nmAlsoSub', m).innerHTML = `Added now, so <b>${esc(monthOnly(curMonth()))}</b> has it too`;
            if (!alsoTouched) $('#txAlsoPrev', m).checked = true;
          }
        }
        const w = $('#txWhen', m);
        if (!w) return;
        const repeating = r !== 'once';
        if (!later && !repeating) { w.innerHTML = ''; $('.row-btns .primary', m).textContent = 'Add'; return; }
        const bell = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9Z"/><path d="M10 19a2 2 0 0 0 4 0"/></svg>';
        const head = later ? `Asks you on <b>${esc(dayLong(d))}</b>` : '<b>Added now</b>';
        const tail = `${next ? `Counts in ${esc(monthLong(counts))}. ` : ''}${repeating ? `Then ${esc(repeatLabel(r).toLowerCase())}, asking each time.` : ''}`;
        w.innerHTML = `${bell}<span>${head}<small>${tail}</small></span>`;
        $('.row-btns .primary', m).textContent = later ? 'Schedule' : 'Add';
      };
      $('#txDate', m).addEventListener('change', when);
      $('#txNextMonth', m).addEventListener('change', when);
      $('#txCat', m).addEventListener('change', when);
      if ($('#txRepeat', m)) $('#txRepeat', m).addEventListener('change', when);
      if ($('#txAlsoPrev', m)) $('#txAlsoPrev', m).addEventListener('change', () => (alsoTouched = true));
      when();
      $('#fxToggle', m).addEventListener('click', () => {
        const row = $('#fxRow', m);
        row.hidden = !row.hidden;
        $('#fxToggle', m).textContent = row.hidden ? 'Paid in another currency? Convert →' : 'Hide converter';
        if (!row.hidden) $('#fxAmount', m).focus();
      });
      let fxAsk = 0;
      const convert = async () => {
        const ask = ++fxAsk;   // a newer sentence or amount makes an older answer worthless
        const amt = parseFloat($('#fxAmount', m).value.replace(',', '.'));
        const from = $('#fxCur', m).value;
        const note = $('#fxNote', m);
        if (!(amt > 0)) { note.textContent = 'Type an amount above zero first.'; note.className = 'error small'; return false; }
        note.textContent = 'Fetching the live rate…'; note.className = 'muted small';
        try {
          // open.er-api.com (exchangerate-api.com's free, no-key, CORS-open endpoint) - picked
          // because it actually covers MAD; several ECB-only services (frankfurter.app included)
          // don't publish a Moroccan dirham rate at all.
          if (!FX_CODES.includes(from) || !/^[A-Z]{3}$/.test(state.currency)) throw new Error('unknown currency');
          const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, { ...SAFE_FETCH, ...timeLimit(12000) });
          if (!res.ok) throw new Error('rate service responded ' + res.status);
          if ((+res.headers.get('content-length') || 0) > 200000) throw new Error('unexpected answer');
          const data = await res.json();
          if (ask !== fxAsk || !m.isConnected || !state) return false;
          const rate = data?.rates?.[state.currency];
          // a rate is a plain positive number; anything else (or absurd) is refused, never typed in
          if (data?.result !== 'success' || typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > 1e6) throw new Error('no usable rate returned');
          const converted = amt * rate;
          $('#txAmount', m).value = converted.toFixed(2);
          $('#txAmount', m).dispatchEvent(new Event('input', { bubbles: true }));
          note.textContent = `${nf.format(amt)} ${from} → ${nf.format(converted)} ${state.currency} (rate ${rate.toFixed(4)}, fetched just now). Check the amount before saving.`;
          note.className = 'muted small';
          return true;
        } catch (err) {
          if (ask !== fxAsk) return false;
          note.textContent = `Could not fetch a live rate (${err.message}). No internet, or the rate service is down - enter the ${state.currency} amount yourself.`;
          note.className = 'error small';
          return false;
        }
      };
      $('#fxGo', m).addEventListener('click', convert);
      const seg = $('#txType', m);
      const moveInd = () => {
        const on = $('.on', seg);
        const ind = $('.seg-ind', seg);
        ind.style.width = on.offsetWidth + 'px';
        ind.style.transform = `translateX(${on.offsetLeft - 4}px)`;
        ind.dataset.t = type;
      };
      requestAnimationFrame(moveInd);
      $$('button[data-t]', seg).forEach(b => b.addEventListener('click', () => {
        if (b.disabled) return;
        type = b.dataset.t;
        $$('button[data-t]', seg).forEach(x => x.classList.toggle('on', x === b));
        moveInd();
        $('#toWrap', m).hidden = type !== 'transfer';
        $('#catWrap', m).hidden = type === 'transfer';
        $('#accLabel', m).textContent = type === 'transfer' ? 'From' : 'Account';
        if (type !== 'transfer') $('#txCat', m).innerHTML = catOptions(type, t.categoryId);
        if ($('#repWrap', m)) $('#repWrap', m).hidden = type === 'transfer';
        $('#nmWrap', m).hidden = type === 'transfer';
        when();
      }));
      // a note used before picks its category, unless you chose one yourself
      let catTouched = !!existing;
      const catSel = $('#txCat', m), noteIn = $('#txNote', m);
      catSel.addEventListener('change', () => { if (!catSel.dataset.autoing) catTouched = true; });
      const fillNotes = () => { $('#txNotes', m).innerHTML = type === 'transfer' ? '' : pastNotes(state.txns, type).map(n => `<option value="${esc(n)}"></option>`).join(''); };
      const autoCat = () => {
        if (catTouched || type === 'transfer') return;
        const c = suggestCategory(state.txns, state.categories, noteIn.value, type);
        if (!c || c === catSel.value || ![...catSel.options].some(o => o.value === c)) return;
        catSel.dataset.autoing = '1';
        catSel.value = c;
        catSel.setAttribute('data-auto', c);   // the styled dropdown redraws on an attribute change
        delete catSel.dataset.autoing;
        when();
        const shown = catSel.nextElementSibling;
        if (shown && shown.classList.contains('ui-sel') && !calm) { shown.classList.remove('auto-pick'); void shown.offsetWidth; shown.classList.add('auto-pick'); }
      };
      fillNotes();
      if (draft?.repeat && $('#txRepeat', m)) { const r = $('#txRepeat', m); r.value = draft.repeat; r.setAttribute('data-v', draft.repeat); when(); }
      noteIn.addEventListener('input', autoCat);
      noteIn.addEventListener('change', autoCat);
      $$('button[data-t]', seg).forEach(b => b.addEventListener('click', () => { fillNotes(); autoCat(); }));

      // "Say it in one line": fills the form from a sentence (quick.js). It never saves.
      if ($('#sayText', m)) {
        const pick = (sel, value) => {
          const s = $(sel, m);
          if (!s || !value || ![...s.options].some(o => o.value === value)) return;
          s.value = value;
          s.setAttribute('data-auto', value);   // the styled dropdown redraws on an attribute change
        };
        const fill = async () => {
          const r = QuickEntry.read($('#sayText', m).value, { accounts: state.accounts, categories: state.categories, past: state.txns, currency: state.currency, today: todayISO() });
          if (!r) return;
          fxAsk++;
          $('#fxNote', m).textContent = '';
          const tab = $(`#txType button[data-t="${r.type}"]`, m);
          if (tab && !tab.disabled) tab.click();
          const amt = $('#txAmount', m);
          amt.value = r.amount ? (r.amount / 100).toFixed(2) : '';
          amt.dispatchEvent(new Event('input', { bubbles: true }));
          noteIn.value = r.note;
          pick('#txAcc', r.accountId);
          pick('#txTo', r.toAccountId);
          const cats = $('#txCat', m);
          cats.querySelectorAll('option[data-new]').forEach(o => o.remove());
          if (r.newCategory) {   // nothing in this vault fits: offered here, made only when you tap Add
            const o = new Option(r.newCategory, 'new:' + r.newCategory);
            o.dataset.new = '1';
            o.dataset.color = catColor(r.newCategory, state.categories.map(c => c.color));
            cats.append(o);
          }
          pick('#txCat', r.categoryId || (r.newCategory ? 'new:' + r.newCategory : ''));
          catTouched = r.type !== 'transfer' && !r.unsure;
          if (dateCtl) dateCtl.set(r.date); else $('#txDate', m).value = r.date;
          when();
          const about = r.type === 'transfer' ? '' : r.newCategory && !r.unsure ? ` "${r.newCategory}" is a new category, made when you tap Add.` : r.unsure ? ' I did not know the category, so check it.' : '';
          const tell = text => { $('#sayNote', m).textContent = text + about; };
          let ok = !!r.amount;
          if (r.foreign) {
            const said = `${nf.format(r.foreign.amount / 100)} ${r.foreign.currency}`;
            if (!FX_CODES.includes(r.foreign.currency)) tell(`You said ${said}, which the converter does not know. Type the ${state.currency} amount below.`);
            else {
              tell(`Converting ${said}…`);
              if ($('#fxRow', m).hidden) $('#fxToggle', m).click();
              $('#fxAmount', m).value = (r.foreign.amount / 100).toFixed(2);
              pick('#fxCur', r.foreign.currency);
              ok = await convert();
              if (!m.isConnected || !state) return;
              tell(ok ? `Converted from ${said}. Check it, then tap Add.` : `You said ${said}, but there is no rate right now. Type the ${state.currency} amount below.`);
            }
          } else tell(ok ? 'Filled in. Check it, then tap Add.' : 'I could not read a clear amount. Type it in the box below.');
          if (!ok) amt.focus(); else $('#txForm .btn.primary', m).focus();
          $('#sayText', m).dispatchEvent(new CustomEvent('filled', { detail: { ok, foreign: r.foreign || null } }));
        };
        $('#sayGo', m).addEventListener('click', fill);
        // Enter in this box fills the form; it must not send it
        $('#sayText', m).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fill(); } });
      }
      $('#txForm', m).addEventListener('submit', e => {
        e.preventDefault();
        const amount = parseAmount($('#txAmount', m).value);
        if (Number.isNaN(amount)) return ($('#txErr', m).textContent = 'Fix the amount first: use a dot for centimes, like 1250.50.');
        if (!(amount > 0)) return ($('#txErr', m).textContent = 'Type an amount above zero, like 125.50');
        const rec = {
          id: existing?.id || uid(), type, amount,
          accountId: $('#txAcc', m).value,
          date: $('#txDate', m).value || todayISO(),
          note: $('#txNote', m).value.trim(),
          created: existing?.created || new Date().toISOString()
        };
        if (type === 'transfer') {
          rec.toAccountId = $('#txTo', m).value;
          if (rec.toAccountId === rec.accountId) return ($('#txErr', m).textContent = 'Pick two different accounts.');
        } else {
          rec.categoryId = $('#txCat', m).value;
          if (rec.categoryId.startsWith('new:')) {
            const name = rec.categoryId.slice(4);
            let c = state.categories.find(x => x.name === name && (x.type === type || x.type === 'both'));
            if (!c) { c = { id: uid(), name, type, color: catColor(name, state.categories.map(x => x.color)) }; state.categories.push(c); }
            rec.categoryId = c.id;
          }
          if ($('#txNextMonth', m).checked) rec.forMonth = shiftMonth(monthKey(rec.date), 1);
        }
        const repeat = type === 'transfer' ? 'once' : $('#txRepeat', m)?.value || 'once';
        if (!existing && type !== 'transfer' && (repeat !== 'once' || rec.date > todayISO())) {
          const sch = { id: uid(), type, amount, accountId: rec.accountId, categoryId: rec.categoryId, note: rec.note,
            repeat, day: +rec.date.slice(8, 10), next: rec.date, created: rec.created };
          if (rec.forMonth) sch.nextMonth = true;
          state.scheduled.push(sch);
          if (rec.date > todayISO()) {
            // last month's one, already paid, goes in now and counts in this month
            const also = $('#nmAlso', m) && !$('#nmAlso', m).hidden && $('#txAlsoPrev', m).checked;
            const prev = also ? occurrenceTx(sch, { date: prevSameDay(rec.date) }) : null;
            if (prev) state.txns.push(prev);
            closeModal();
            commit(`Scheduled for ${niceDate(rec.date)}${repeat === 'once' ? '' : ', ' + repeatLabel(repeat).toLowerCase()}${prev ? ` · ${monthOnly(curMonth())}'s added now` : ''}`, type === 'out' ? 'out' : 'in');
            if (prev) { const flow = flowOnCards(prev); setTimeout(flow.run, 300); }
            return;
          }
          // starts today or earlier: this one is added now as usual, the schedule waits for the next
          sch.next = nextDate(sch);
          rec.scheduled = sch.id;
        }
        const heads = !existing ? budgetHeadsUp(rec) : null;   // before it is counted
        if (existing) state.txns[state.txns.findIndex(x => x.id === existing.id)] = rec;
        else state.txns.push(rec);
        closeModal();
        Scene3D.pulse(type === 'out' ? 'out' : 'in');
        commit(existing ? 'Saved' : type === 'in' ? `+${fmt(amount)} added` : type === 'out' ? `${fmt(-amount)} recorded` : 'Transfer recorded', type === 'out' ? 'out' : 'in');
        if (!existing) {
          const flow = flowOnCards(rec);
          playMoneyFx(rec).then(r => { if (r === 'edit') flow.cancel(); else { setTimeout(flow.run, 150); if (heads) setTimeout(() => toast(heads()), 700); } });
        }
      });
      if (existing) $('#txDel', m).addEventListener('click', async () => {
        if (!(await confirmDialog('Delete this transaction?', { danger: true, confirmLabel: 'Delete' }))) return;
        await shredAway(m, $(`#view-${view} .tx[data-id="${existing.id}"]`));
        undoable('txns', existing, 'Transaction deleted');
      });
    });
  }

  // The delete animation. When the row being deleted is on screen behind the form, the form
  // steps aside and the row itself is shredded out of the list; otherwise the form is shredded.
  async function shredAway(modalEl, row) {
    if (typeof UI === 'undefined') { closeModal(); return; }
    const r = row && row.getBoundingClientRect();
    if (r && r.height && r.bottom > 0 && r.top < innerHeight) {
      closeModal();
      await new Promise(res => setTimeout(res, 260));
      await UI.shred(row, { collapse: true });
    } else {
      const done = UI.shred(modalEl, { strips: 14 });
      closeModal();
      await done;
    }
  }

  function openAccountForm(existing) {
    const a = existing || { name: '', start: 0, color: PALETTE[state.accounts.length % PALETTE.length] };
    openModal(`
      <h2>${existing ? 'Edit account' : 'New account'}</h2>
      <form id="accForm" class="form">
        <label class="field"><span>Name</span><input class="input" id="accName" maxlength="40" placeholder="e.g. Bank, Cash, Savings" value="${esc(a.name)}" autofocus required></label>
        <label class="field"><span>Balance before you started tracking</span>
          <input class="input" id="accStart" inputmode="decimal" placeholder="0.00" value="${a.start ? (a.start / 100).toFixed(2) : ''}"></label>
        <p class="muted small">Tip: put what your bank shows today, then track every new movement from today on. For a credit card or debt, use a minus, like -2500.</p>
        <div class="field"><span>Colour</span><div class="swatches">${PALETTE.map(c => `<button type="button" class="sw ${c === a.color ? 'on' : ''}" style="--c:${c}" data-c="${c}"></button>`).join('')}</div></div>
        <div class="row-btns end">
          ${existing ? '<button type="button" class="btn danger" id="accDel">Delete</button><span class="grow"></span>' : ''}
          <button type="button" class="btn" data-close>Cancel</button>
          <button class="btn primary">${existing ? 'Save' : 'Add account'}</button>
        </div>
      </form>`, m => {
      let color = a.color;
      amountHint($('#accStart', m));
      $$('.sw', m).forEach(s => s.addEventListener('click', () => { color = s.dataset.c; $$('.sw', m).forEach(x => x.classList.toggle('on', x === s)); }));
      $('#accForm', m).addEventListener('submit', async e => {
        e.preventDefault();
        const raw = $('#accStart', m).value.trim();
        const start = raw ? parseAmount(raw) : 0;
        if (Number.isNaN(start)) return alertDialog('The starting balance is not a valid amount. Use a dot for centimes, like 1250.50.');
        const rec = { ...(existing || { id: uid(), matched: null }), name: $('#accName', m).value.trim(), start, color };
        if (existing) state.accounts[state.accounts.findIndex(x => x.id === existing.id)] = rec;
        else state.accounts.push(rec);
        closeModal();
        commit(existing ? 'Account saved' : 'Account added', 'in');
      });
      if (existing) $('#accDel', m).addEventListener('click', async () => {
        const n = state.txns.filter(t => t.accountId === existing.id || t.toAccountId === existing.id).length;
        if (!(await confirmDialog(n ? `Delete "${existing.name}" and its ${n} transaction(s)? This cannot be undone.` : `Delete "${existing.name}"?`, { danger: true, confirmLabel: 'Delete' }))) return;
        await shredAway(m);
        state.accounts = state.accounts.filter(x => x.id !== existing.id);
        state.txns = state.txns.filter(t => t.accountId !== existing.id && t.toAccountId !== existing.id);
        commit('Account deleted', 'out');
      });
    });
  }

  function openAccountsSetup() {
    openModal(`
      <h2>Let's set your starting point</h2>
      <p class="muted">Open your bank app and type what it shows <b>right now</b>. Do the same for cash in your wallet. From here, everything that comes in or goes out gets tracked.</p>
      <form id="setupForm" class="form">
        ${state.accounts.map(a => `
          <label class="field"><span><i class="dot" style="--c:${a.color}"></i> ${esc(a.name)}</span>
            <input class="input" data-acc="${a.id}" inputmode="decimal" placeholder="0.00"></label>`).join('')}
        <p class="muted small">You can rename these, or add more accounts (savings, a second bank), at any time.</p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Later</button><button class="btn primary">Start tracking</button></div>
      </form>`, m => {
      $$('[data-acc]', m).forEach(inp => amountHint(inp));
      $('#setupForm', m).addEventListener('submit', async e => {
        e.preventDefault();
        for (const inp of $$('[data-acc]', m)) {
          const v = inp.value.trim() ? parseAmount(inp.value) : 0;
          if (Number.isNaN(v)) return alertDialog(`"${inp.value}" is not a valid amount. Use a dot for centimes, like 1250.50.`);
          acc(inp.dataset.acc).start = v;
          acc(inp.dataset.acc).matched = new Date().toISOString();
        }
        closeModal();
        shownTotal = 0;
        commit('Your vault is ready', 'in');
      });
    });
  }

  function openMatch(id) {
    const a = acc(id) || state.accounts[0];
    openModal(`
      <h2>Match with your bank</h2>
      <p class="muted">Open your bank app. What does it show for this account <b>right now</b>?</p>
      <form id="matchForm" class="form">
        <label class="field"><span>Account</span><select class="input" id="mAcc">${accOptions(a.id)}</select></label>
        <label class="amount-field"><span class="cur">${esc(state.currency)}</span><input id="mBank" inputmode="decimal" placeholder="Bank balance" autofocus></label>
        <div class="match-box" id="mBox"></div>
        <div class="row-btns end" id="mBtns"></div>
      </form>`, m => {
      amountHint($('#mBank', m));
      const update = () => {
        const acct = acc($('#mAcc', m).value);
        const app = balanceOf(acct);
        const bank = parseAmount($('#mBank', m).value);
        const box = $('#mBox', m), btns = $('#mBtns', m);
        if (Number.isNaN(bank)) {
          box.innerHTML = `<div class="mrow"><span>This app says</span>${money(app)}</div>`;
          btns.innerHTML = '<button type="button" class="btn" data-close>Close</button>';
        } else {
          const diff = bank - app;
          box.innerHTML = `
            <div class="mrow"><span>This app says</span>${money(app)}</div>
            <div class="mrow"><span>Your bank says</span>${money(bank)}</div>
            <div class="mrow big ${diff === 0 ? 'ok' : 'bad'}"><span>${diff === 0 ? 'Perfect match' : diff > 0 ? 'Bank has more than tracked' : 'Missing (spent but not tracked)'}</span>${diff === 0 ? '<span class="money pos">✓</span>' : money(diff, diff > 0 ? 'pos' : 'neg', true)}</div>
            ${diff ? `<p class="muted small">${diff < 0 ? 'Something left your account that you did not record. Look in your bank app for payments since you last matched, add the ones you find, then match again. What is left over can be booked as "Untracked".' : 'Money came in that you did not record (a refund, a transfer…). Add it, or book the difference.'}</p>` : ''}`;
          btns.innerHTML = diff === 0
            ? '<button class="btn primary" id="mDone">Mark as matched</button>'
            : `<button type="button" class="btn" id="mLater">I'll find it first</button><button class="btn primary" id="mBook">Book ${fmt(Math.abs(diff))} as untracked</button>`;
          const done = () => { acct.matched = new Date().toISOString(); };
          $('#mDone', m)?.addEventListener('click', e => { e.preventDefault(); done(); closeModal(); commit('Matched. Your numbers are right.', 'in'); });
          $('#mLater', m)?.addEventListener('click', () => { closeModal(); showTxns({ account: acct.id }); });
          $('#mBook', m)?.addEventListener('click', e => {
            e.preventDefault();
            const unk = state.categories.find(c => c.type === 'both') || state.categories[0];
            state.txns.push({ id: uid(), type: diff > 0 ? 'in' : 'out', amount: Math.abs(diff), accountId: acct.id, categoryId: unk.id, date: todayISO(), note: 'Bank match adjustment', created: new Date().toISOString() });
            done();
            closeModal();
            Scene3D.pulse(diff > 0 ? 'in' : 'out');
            commit('Difference booked. App now equals your bank.', diff > 0 ? 'in' : 'out');
          });
        }
      };
      $('#mBank', m).addEventListener('input', update);
      $('#mAcc', m).addEventListener('change', update);
      $('#matchForm', m).addEventListener('submit', e => e.preventDefault());
      update();
    });
  }

  function openAccountMenu(id) {
    const a = acc(id);
    openModal(`
      <h2><i class="dot big" style="--c:${a.color}"></i> ${esc(a.name)}</h2>
      <div class="menu-bal money">${fmt(balanceOf(a))}</div>
      <div class="menu-grid">
        <button class="menu-item" data-m="in"><b>+</b>Money in</button>
        <button class="menu-item" data-m="out"><b>−</b>Money out</button>
        <button class="menu-item" data-m="match"><b>⟳</b>Match with bank</button>
        <button class="menu-item" data-m="list"><b>≡</b>Transactions</button>
        <button class="menu-item" data-m="transfer" ${state.accounts.length < 2 ? 'disabled' : ''}><b>⇄</b>Transfer</button>
        <button class="menu-item" data-m="edit"><b>✎</b>Edit account</button>
      </div>`, m => {
      $$('.menu-item', m).forEach(b => b.addEventListener('click', () => {
        const k = b.dataset.m;
        closeModal();
        setTimeout(() => {
          if (k === 'in' || k === 'out' || k === 'transfer') { openTx(null, k); presetAccount(a.id); }
          if (k === 'match') openMatch(a.id);
          if (k === 'edit') openAccountForm(a);
          if (k === 'list') showTxns({ account: a.id });
        }, 260);
      }));
    });
  }
  function presetAccount(id) {
    const s = $('#txAcc');
    if (s) s.value = id;
    const to = $('#txTo');
    if (to && to.value === id) {
      const other = state.accounts.find(a => a.id !== id);
      if (other) to.value = other.id;
    }
  }

  function openChangePw() {
    if (DEMO_MODE) return toast('This is a demo - there is no real password to change.');
    openModal(`
      <h2>Change password</h2>
      <form id="cpForm" class="form">
        <label class="field"><span>Current password</span><input class="input" type="password" id="cpOld" autocomplete="current-password" autofocus required></label>
        <label class="field"><span>New password</span><input class="input" type="password" id="cpNew" autocomplete="new-password" required minlength="8"></label>
        <label class="field"><span>New password again</span><input class="input" type="password" id="cpNew2" autocomplete="new-password" required></label>
        <p class="muted small">Old backup files keep the old password. Download a new backup after changing it.</p>
        <p class="error" id="cpErr"></p>
        <div class="row-btns end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Change password</button></div>
      </form>`, m => {
      $('#cpForm', m).addEventListener('submit', async e => {
        e.preventDefault();
        const err = $('#cpErr', m);
        const nw = $('#cpNew', m).value;
        const why = passwordProblem(nw);
        if (why) return (err.textContent = why);
        if (nw !== $('#cpNew2', m).value) return (err.textContent = 'The new passwords are different.');
        err.textContent = 'Checking…';
        try {
          await saveChain;
          await Vault.open($('#cpOld', m).value, currentPkg());
        } catch { return (err.textContent = 'Current password is wrong.'); }
        session = await Vault.createSession(nw);
        state.changesSinceBackup = (state.changesSinceBackup || 0) + 1;
        await persist();
        closeModal();
        render();
        toast('Password changed. Download a new backup now.', 'in');
      });
    });
  }

  async function exportCSV() {
    if (!(await confirmDialog('A CSV file is NOT encrypted. Anyone who opens it can read your numbers. Continue?', { confirmLabel: 'Export anyway' }))) return;
    const rows = [['date', 'type', 'amount', 'currency', 'account', 'to_account', 'category', 'note']];
    [...state.txns].sort((a, b) => a.date.localeCompare(b.date)).forEach(t => rows.push([
      t.date, t.type, (t.amount / 100).toFixed(2), state.currency, acc(t.accountId)?.name || '', acc(t.toAccountId)?.name || '', cat(t.categoryId)?.name || '', t.note || ''
    ]));
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = `money-vault-${todayISO()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- changes to an opened file ----------
  // Resolves true when it is fine to drop the opened file now: nothing changed, the person
  // downloaded it with the changes, or chose to drop them. False means keep it open.
  function keepVisitChanges(labels) {
    if (!visitPkg || !visitDirty) return Promise.resolve(true);
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      openModal(`
        <h2>Keep your changes?</h2>
        <p class="muted">You changed ${esc(visitName || 'the opened file')}. Those changes are only in this window, not in the vault saved in this browser. Download the file to keep them.</p>
        <div class="row-btns end">
          <button type="button" class="btn" data-k="stay">Keep it open</button>
          <button type="button" class="btn" data-k="drop">${esc(labels.drop)}</button>
          <button type="button" class="btn primary" data-k="save" autofocus>${esc(labels.save)}</button>
        </div>`, m => {
        $('[data-k="stay"]', m).addEventListener('click', () => { finish(false); closeModal('dialog-root'); });
        $('[data-k="drop"]', m).addEventListener('click', () => { visitDirty = false; finish(true); closeModal('dialog-root'); });
        $('[data-k="save"]', m).addEventListener('click', async () => { await downloadBackup(); finish(true); closeModal('dialog-root'); });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }
  async function requestLock() {
    if (await keepVisitChanges({ drop: 'Lock without saving', save: 'Download, then lock' })) lock();
  }

  // ---------- files ----------
  function pickFile() { $('#fileInput').click(); }
  async function receiveFile(file) {
    if (DEMO_MODE) return toast('This is a demo - it only shows sample data, not real backup files.');
    if (!file) return;
    const text = await file.text();
    if (!Vault.looksLikeVault(text)) return toast('That file is not a Money Vault backup.', 'out');
    // The vault saved in this browser is never replaced by an opened file; only the changes to an
    // already opened file can be lost, so those are asked about.
    if (state && !(await keepVisitChanges({ drop: 'Open it without saving', save: 'Download, then open it' }))) return;
    pendingFile = { name: file.name, text };
    if (state) { state = null; session = null; visitPkg = null; $$('.view').forEach(v => (v.innerHTML = '')); }
    showLock('file');
  }

  // ---------- toasts ----------
  // action: { label, run } adds a button (Undo); such a message stays 8 seconds and can be tapped
  function toast(msg, kind = '', action) {
    const t = document.createElement('div');
    t.className = `toast ${kind}${action ? ' has-act' : ''}`;
    const text = document.createElement('span');
    text.textContent = msg;
    t.appendChild(text);
    const gone = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); };
    if (action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = action.label;
      b.addEventListener('click', () => { if (b.disabled) return; b.disabled = true; gone(); action.run(); });
      t.appendChild(b);
      const bar = document.createElement('i');
      bar.className = 'toast-time';
      t.appendChild(bar);
    }
    $('#toasts').appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(gone, action ? 8000 : 3200);
  }
  // Something deleted can be put back for 8 seconds: the same item, at the same place in its list.
  // Only while the same vault is open (locking, or opening another one, ends the offer).
  function undoable(listName, item, msg) {
    const list = state[listName], at = list.findIndex(x => x.id === item.id), vault = state;
    if (at < 0) return;
    list.splice(at, 1);
    commit(null);
    toast(msg, 'out', { label: 'Undo', run: () => {
      if (state !== vault || state[listName].some(x => x.id === item.id)) return;
      state[listName].splice(Math.min(at, state[listName].length), 0, item);
      commit('Put back', 'in');
    } });
  }

  // ---------- events ----------
  function onClick(e) {
    const g = e.target.closest('[data-goto]');
    if (g) { view = g.dataset.goto; render(); return; }
    const t = e.target.closest('[data-act]');
    if (!t || !state) return;
    const id = t.dataset.id;
    switch (t.dataset.act) {
      case 'new-tx': openTx(); break;
      case 'new-transfer': openTx(null, 'transfer'); break;
      case 'edit-tx': openTx(state.txns.find(x => x.id === id)); break;
      case 'add-account': openAccountForm(); break;
      case 'edit-account': openAccountForm(acc(id)); break;
      case 'account-menu': openAccountMenu(id); break;
      case 'match': openMatch(id); break;
      case 'filter-account': showTxns({ account: id }); break;
      case 'clear-cat': filters.category = ''; render(false); break;
      case 'backup': downloadBackup(); break;
      case 'import': pickFile(); break;
      case 'export-csv': exportCSV(); break;
      case 'two-on': setUpTwoStep(); break;
      case 'two-off': turnOffTwoStep(); break;
      case 'change-pw': openChangePw(); break;
      case 'lock': requestLock(); break;
      case 'del-cat': deleteCategory(id); break;
      case 'del-sch': stopScheduled(id); break;
      case 'budgets': openBudgets(); break;
      case 'goal-new': openGoalForm(); break;
      case 'debt-new': openDebtForm(); break;
      case 'debt-edit': openDebtForm(state.debts.find(x => x.id === id)); break;
      case 'debt-pay': { const d = state.debts.find(x => x.id === id); if (d) openDebtPay(d); break; }
      case 'debt-settled': showSettled = !showSettled; render(false); break;
      case 'goal-edit': openGoalForm(state.goals.find(g => g.id === id)); break;
      case 'goal-add': { const g = state.goals.find(x => x.id === id); if (g) openGoalAdd(g); break; }
      case 'report': openReport(cmk('stats')); break;
      case 'reg-schedule': { const c = regularNow().find(x => x.key === id); if (c) openTx(null, c.type, { amount: c.amount, categoryId: c.categoryId, accountId: c.accountId, note: c.note, date: c.next, repeat: 'month' }); break; }
      case 'reg-dismiss': state.settings.regularDismissed = [...new Set([...(state.settings.regularDismissed || []), id])].slice(-200); commit('Not suggested again'); break;
      case 'budget-go': showTxns({ category: id, month: curMonth(), type: 'out' }); break;
      case 'review-sch': decideLater = false; reviewDue(state.scheduled.find(s => s.id === id)); break;
      case 'erase': eraseVault(); break;
      case 'range':
        lineRange = id;
        $$('.range-seg [data-act="range"]').forEach(b => b.classList.toggle('on', b.dataset.id === id));
        drawLine();
        break;
      case 'kpi': showTxns({ type: id, month: monthKey(todayISO()) }); break;
      case 'month-prev': setCardMonth(id, shiftMonth(cmk(id), -1)); break;
      case 'month-next': setCardMonth(id, shiftMonth(cmk(id), 1)); break;
      case 'month-now': setCardMonth(id, curMonth()); break;
      case 'payfx-preview': {
        // Sample transactions only, nothing is saved. Uses your own account and category names.
        const bank = state.accounts.find(a => !isCashAccount(a)) || state.accounts[0], cash = state.accounts.find(isCashAccount) || state.accounts[0];
        const pick = (type, name) => state.categories.find(c => c.name === name) || state.categories.find(c => c.type === type);
        const sample = {
          card: { type: 'out', amount: 24580, accountId: bank?.id, categoryId: pick('out', 'Groceries')?.id, note: 'Marjane' },
          notes: { type: 'out', amount: 12000, accountId: cash?.id, categoryId: pick('out', 'Restaurants & cafés')?.id, note: 'Dinner' },
          coins: { type: 'out', amount: 2750, accountId: cash?.id, categoryId: pick('out', 'Transport & fuel')?.id, note: 'Petit taxi' },
          withdraw: { type: 'transfer', amount: 100000, accountId: bank?.id, toAccountId: cash?.id, note: 'Cash for the week' },
          deposit: { type: 'transfer', amount: 50000, accountId: cash?.id, toAccountId: bank?.id, note: 'Back to the bank' },
          income: { type: 'in', amount: 950000, accountId: bank?.id, categoryId: pick('in', 'Salary')?.id, note: 'October salary' },
          cashin: { type: 'in', amount: 40000, accountId: cash?.id, categoryId: pick('in', 'Gift')?.id, note: 'Gift from family' }
        }[id];
        if (sample) playMoneyFx({ id: 'preview', date: todayISO(), ...sample }, true);
        break;
      }
    }
  }

  // Both extracted so onClick() can stay a plain sync function while still using the
  // Promise-based in-app dialogs (confirmDialog / promptTextDialog) above.
  async function stopScheduled(id) {
    if (!(await confirmDialog('Stop this scheduled entry? What it already added stays.', { danger: true, confirmLabel: 'Stop it' }))) return;
    const sc = state.scheduled.find(s => s.id === id);
    if (sc) undoable('scheduled', sc, 'Scheduled entry stopped');
  }

  // Where the transactions (and scheduled entries) of a category being removed should go: you pick.
  function moveToDialog(c, nTx, nSch) {
    const others = state.categories.filter(x => x.id !== c.id && (x.type === c.type || x.type === 'both' || c.type === 'both'));
    if (!others.length) return alertDialog(`"${c.name}" is still used. Add another ${c.type === 'in' ? 'money in' : 'money out'} category first, then remove this one.`, { title: 'Nowhere to move them' }).then(() => null);
    const what = [nTx ? `${nTx} transaction${nTx === 1 ? '' : 's'}` : '', nSch ? `${nSch} scheduled entr${nSch === 1 ? 'y' : 'ies'}` : ''].filter(Boolean).join(' and ');
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      openModal(`
        <h2>Remove "${esc(c.name)}"</h2>
        <p>${esc(what)} use it. Move ${nTx + nSch === 1 ? 'it' : 'them'} to:</p>
        <label class="field"><span>Category</span><select class="input" id="dlgCat">${others.map(x => `<option value="${x.id}" data-color="${esc(x.color || '')}">${esc(x.name)}</option>`).join('')}</select></label>
        <div class="row-btns end">
          <button type="button" class="btn" id="dlgNo">Cancel</button>
          <button type="button" class="btn danger" id="dlgYes">Move and remove</button>
        </div>`, m => {
        $('#dlgYes', m).addEventListener('click', () => { finish($('#dlgCat', m).value); closeModal('dialog-root'); });
        $('#dlgNo', m).addEventListener('click', () => { finish(null); closeModal('dialog-root'); });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(null));
    });
  }
  async function deleteCategory(id) {
    const c = cat(id);
    const used = state.txns.filter(x => x.categoryId === id), sch = state.scheduled.filter(x => x.categoryId === id);
    if (used.length || sch.length) {
      const to = await moveToDialog(c, used.length, sch.length);
      if (!to || !cat(to)) return;
      used.forEach(x => (x.categoryId = to));
      sch.forEach(x => (x.categoryId = to));
    }
    const chip = $(`.cat-chip [data-id="${id}"]`)?.closest('.cat-chip');
    if (chip && typeof UI !== 'undefined') await UI.shred(chip, { strips: 6, collapse: true });
    state.categories = state.categories.filter(x => x.id !== id);
    commit('Category removed', 'out');
  }
  // ---------- hidden amounts ----------
  // Amounts are hidden when the vault opens. Once shown they stay shown until the eye icon hides
  // them or the vault locks. Showing them always takes the PIN; with no PIN yet, the vault
  // password is asked first and a PIN is chosen, so nobody at an open vault can skip the gate.
  // "Percentages only" (shapes) keeps every amount as dots but shows the charts and the % of each
  // category, so the trend can be followed with people around. It takes the PIN too.
  function syncEye() {
    const b = $('#eyeBtn');
    b.classList.toggle('on', hidden && !shapes);
    b.classList.toggle('half', hidden && shapes);
    b.title = hidden && !shapes ? 'Show amounts or percentages (PIN)' : 'Hide again';
  }
  // The charts come into focus like a camera when amounts or percentages are shown, and drift out
  // of focus when they are hidden again (only while that change happens, never on a plain redraw).
  function focusPull(cls) {
    if (calm) return;
    document.body.classList.remove('focus-in', 'blur-in');
    document.body.classList.add(cls);
    clearTimeout(focusPull.t);
    focusPull.t = setTimeout(() => document.body.classList.remove(cls), 1100);
  }
  function hideAmounts(quiet) {
    if (hidden && !shapes) return;
    hidden = true;
    shapes = false;
    syncEye();
    if (!quiet) focusPull('blur-in');
    if (state) render(false);
    if (!quiet) toast('Amounts hidden');
  }
  function eyeClick() {
    if (!state) return;
    if (!hidden || shapes) return hideAmounts();
    const open = $('#eyeMenu');
    if (open) return open._close();
    const b = $('#eyeBtn'), r = b.getBoundingClientRect();
    const m = document.createElement('div');
    m.id = 'eyeMenu';
    m.className = 'eye-menu';
    m.setAttribute('role', 'menu');
    m.innerHTML = `
      <button type="button" role="menuitem" data-m="all"><i class="em-ic">123</i><span><b>Show amounts</b><small>Every number</small></span></button>
      <button type="button" role="menuitem" data-m="shapes"><i class="em-ic">%</i><span><b>Percentages only</b><small>Charts and % of each category, amounts stay hidden</small></span></button>`;
    m.style.top = `${Math.round(r.bottom + 8)}px`;
    m.style.right = `${Math.max(12, Math.round(innerWidth - r.right))}px`;
    document.body.appendChild(m);
    const away = e => { if (!m.contains(e.target) && !b.contains(e.target)) close(); };
    const key = e => { if (e.key === 'Escape') { close(); b.focus(); } };
    const close = () => { m.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key); };
    m._close = close;
    setTimeout(() => document.addEventListener('pointerdown', away, true));
    document.addEventListener('keydown', key);
    m.addEventListener('click', e => {
      const it = e.target.closest('[data-m]');
      if (!it) return;
      close();
      revealAmounts(it.dataset.m === 'shapes');
    });
    $('button', m).focus();
  }
  async function revealAmounts(onlyShapes) {
    if (!state || !hidden) return;
    if (state.settings.pin) { if (!(await openPinCheck())) return; }
    else if (!(await choosePin())) return;
    if (onlyShapes) {
      shapes = true;
      lastActivity = Date.now();
      syncEye();
      focusPull('focus-in');
      render(false);
      toast('Percentages shown · amounts still hidden');
      return;
    }
    hidden = false;
    shapes = false;
    lastActivity = Date.now();
    syncEye();
    shownTotal = 0;   // the total counts up again, as when the vault opens
    focusPull('focus-in');
    render(false);
    decodeAmounts();
    toast('Amounts visible');
  }
  // Every other amount on screen "decodes": random digits that settle into the real ones, from
  // the left. Only the text changes (the digits all have the same width), so nothing moves.
  function decodeAmounts() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const items = $$('.view:not([hidden]) .money').filter(el => {
      if (el.id === 'heroTotal') return false;
      const r = el.getBoundingClientRect();
      return r.width && r.bottom > 0 && r.top < innerHeight;
    }).slice(0, 80).map(el => ({ el, real: el.textContent }));
    if (!items.length) return;
    const start = performance.now(), dur = 560;
    const end = () => items.forEach(it => { if (it.el.isConnected && !hidden) it.el.textContent = it.real; });
    const step = now => {
      if (hidden) return;
      const t = Math.min(1, (now - start) / dur);
      if (t >= 1) return end();
      for (const it of items) {
        if (!it.el.isConnected) continue;
        const keep = Math.floor(it.real.length * t * t);
        it.el.textContent = it.real.slice(0, keep) + it.real.slice(keep).replace(/\d/g, () => Math.floor(Math.random() * 10));
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    setTimeout(end, dur + 400);   // rAF pauses in a background tab: never leave a decoding number on screen
  }
  async function choosePin(title = 'Choose a PIN to show amounts', okSub = 'Showing your amounts.') {
    if (!(await confirmVaultPassword(title))) return false;
    await new Promise(r => setTimeout(r, 300)); // let the password dialog finish closing first
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (settled) return; settled = true; resolve(v); };
      // type it (4 to 6 digits, then Next), then type it again: that one is checked by itself
      openModal(pinPadHTML({ title: 'Choose a <em>PIN</em>', sub: '4 to 6 digits. Amounts stay hidden until it is typed.', button: 'Next' }), m => {
        const pad = pinPad(m, {
          len: 0, quick: true, button: 'Next',
          ok: { title: 'PIN <em>saved</em>', sub: okSub, button: 'PIN saved' },
          submit: first => {
            pad.step({
              title: 'Type it <em>again</em>', sub: `The same ${first.length} digits, to be sure.`, button: 'Save PIN', len: first.length, quick: false,
              submit: async again => {
                if (again !== first) return { ok: false, msg: 'Not the same PIN. Type it again.' };
                state.settings.pin = { ...(await pinHash(again)), len: again.length };
                state.settings.pinFails = 0;
                persist();
                return { ok: true };
              }
            });
            return { next: true };
          },
          done: () => { finish(true); closeModal('dialog-root'); }
        });
      }, 'dialog-root');
      watchDismiss('dialog-root', () => finish(false));
    });
  }

  async function eraseVault() {
    if (DEMO_MODE) return toast('This is a demo - there is nothing to erase. Reload the page for fresh sample data.');
    if (visitPkg) return toast('This vault was opened from a file. Nothing of it is saved in this browser, so there is nothing to erase.');
    const ok = await promptTextDialog('This erases the vault from this browser. Backup files are not touched. Type ERASE to confirm.', { match: 'ERASE', title: 'Erase vault from this browser', confirmLabel: 'Erase' });
    if (!ok) return;
    try { localStorage.removeItem(CACHE_KEY); } catch {}
    state = null; session = null;
    showLock('create');
  }

  function boot() {
    readQuickAdd();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
    const has3D = Scene3D.init($('#bg3d'));
    document.body.classList.toggle('no3d', !has3D);

    $('#lockForm').addEventListener('submit', onLockSubmit);
    $('#pw').addEventListener('input', updateStrength);
    $('#openFileBtn').addEventListener('click', pickFile);
    $('#newVaultBtn').addEventListener('click', async () => {
      if (readCache() && !(await confirmDialog('A vault already exists in this browser. Creating a new one will replace it (backup files are not touched). Continue?'))) return;
      pendingFile = null;
      showLock('create');
    });
    $('#backToUnlock').addEventListener('click', () => { pendingFile = null; showLock('unlock'); });
    $('#togglePw').addEventListener('click', () => {
      const show = $('#pw').type === 'password';
      $('#pw').type = $('#pw2').type = show ? 'text' : 'password';
      $('#togglePw').classList.toggle('on', show);
    });
    $('#fileInput').addEventListener('change', e => { receiveFile(e.target.files[0]); e.target.value = ''; });

    ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); document.body.classList.add('dragging'); }));
    ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) document.body.classList.remove('dragging'); }));
    document.addEventListener('drop', e => receiveFile(e.dataTransfer.files[0]));

    $$('.tab').forEach(t => t.addEventListener('click', () => { view = t.dataset.view; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
    $('#fab').addEventListener('click', () => openTx());
    $('#lockBtnTop').addEventListener('click', requestLock);
    $('#reopenVisit').addEventListener('click', () => {
      if (!visitStash) return;
      pendingFile = { name: visitStash.name, text: visitStash.text, unsaved: true };
      showLock('file');
    });
    $('#backupBtn').addEventListener('click', downloadBackup);
    try { localStorage.removeItem(PRIVACY_KEY); } catch {} // old "remember shown/hidden" setting, no longer used
    syncEye();
    $('#eyeBtn').addEventListener('click', eyeClick);
    document.addEventListener('click', onClick);
    // Cards and rows that open something when clicked (an account card, a budget row...) can be
    // reached with Tab and opened with Enter or Space, like a button. Any that appear later are
    // made so too.
    const keyActs = root => root.querySelectorAll && root.querySelectorAll('div[data-act], li[data-act], span[data-act], article[data-act]').forEach(e => {
      if (!e.hasAttribute('tabindex')) e.tabIndex = 0;
      if (!e.getAttribute('role')) e.setAttribute('role', 'button');
    });
    keyActs(document);
    new MutationObserver(list => list.forEach(r => r.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('[data-act]')) keyActs(n.parentElement || n); keyActs(n); } }))).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('keydown', e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"][data-act]:not(button)')) { e.preventDefault(); e.target.click(); }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeModal('dialog-root'); closeModal('modal-root'); }
      if (!state || !$('#modal-root').hidden) return;
      const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName);
      if (!typing && (e.key === 'n' || e.key === '+')) { e.preventDefault(); openTx(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); downloadBackup(); }
    });

    ['pointerdown', 'keydown', 'pointermove', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, () => (lastActivity = Date.now()), { passive: true }));
    setInterval(() => {
      if (!state) return;
      runScheduled();
      const m = state.settings.autoLockMin;
      if (m && Date.now() - lastActivity > m * 60000) {
        const kept = visitPkg && visitDirty;
        lock();
        toast(kept ? 'Locked after inactivity. Your changes to the opened file are kept: reopen it from this screen.' : 'Locked after inactivity');
      }
    }, 10000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !state) return;
      const m = state.settings.autoLockMin;
      if (m && Date.now() - lastActivity > m * 60000) { const kept = visitPkg && visitDirty; lock(); toast(kept ? 'Locked after inactivity. Your changes to the opened file are kept: reopen it from this screen.' : 'Locked after inactivity'); }
    });

    let rt;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => { anchorCoin(); if (state && view === 'overview') drawOverviewCharts(); }, 150);
    });
    window.addEventListener('beforeunload', e => {
      // still saving, or an opened file holds changes that were never downloaded
      const unsaved = (state && ($('#saveStatus')?.dataset.s === 'saving' || (visitPkg && visitDirty))) || visitStash;
      if (unsaved) { e.preventDefault(); e.returnValue = ''; }
    });

    if (!window.crypto?.subtle) {
      $('#lockErr').textContent = 'This browser cannot encrypt. Open the file in Chrome, Edge, Safari or Firefox.';
      $('#lockBtn').disabled = true;
    }
    // no password or PIN is ever written in this file
    showLock();
  }

  document.addEventListener('DOMContentLoaded', boot);
  // Test hook: does nothing unless a test set window.__MV_TEST__ before loading this file.
  if (window.__MV_TEST__) window.__MV_TEST__.app = { parseAmount, monthTotals, prevMonthKey, prevMonthToDay, shiftMonth, nextDate, dueScheduled, budgetState, goalState, debtState, quickAddType, monthReport, yearReport, regularCandidates, passwordProblem, amountQuery, monthPace, goalChanges, accountMonth, backupHealth, suggestCategory, pastNotes, setState: s => { state = s; } };
})();
