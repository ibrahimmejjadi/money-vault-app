// UI: hand-made controls that replace the browser's plain ones, styled like the rest of the vault.
//   UI.datePicker(button, hiddenInput, { marks })  a calendar: quick days, month slide, month grid,
//                                                    keyboard, dots on days that already have money
//   dropdowns                                        every <select class="input"> becomes a themed
//                                                    list (colour dots, search when long, keyboard);
//                                                    the real <select> stays underneath for the form
//   UI.shred(element)                                the delete animation: a scan line, then the
//                                                    element falls apart in paper strips
// Popovers are portalled to <body> with position: fixed, so no panel or modal can clip them.
// On phones they open as a bottom sheet.
const UI = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isPhone = () => matchMedia('(max-width: 640px)').matches;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const CHEVRON = '<svg class="ui-chev" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>';
  const CAL = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';

  // ---------- popover shell ----------
  let current = null;
  function closePop(instant) {
    if (!current) return;
    const { el, back, anchor, onClose } = current;
    current = null;
    anchor.setAttribute('aria-expanded', 'false');
    anchor.classList.remove('ui-open');
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', reposition);
    removeEventListener('scroll', reposition, true);
    el.classList.remove('in');
    back && back.classList.remove('in');
    setTimeout(() => { el.remove(); back && back.remove(); }, instant ? 0 : 220);
    onClose && onClose();
  }
  function outside(e) {
    if (!current) return;
    if (current.el.contains(e.target) || current.anchor.contains(e.target)) return;
    closePop();
  }
  function reposition(e) {
    if (!current || current.sheet) return;
    if (e && e.type === 'scroll' && current.el.contains(e.target)) return;
    const { el, anchor } = current;
    const r = anchor.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return closePop();
    const w = Math.max(r.width, current.minW || 0), h = el.offsetHeight;
    let left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    // below the field if it fits, else above it, else wherever it fits best on a short screen
    let top = r.bottom + 8;
    const flip = top + h > innerHeight - 8 && r.top - 8 - h > 8;
    if (flip) top = r.top - 8 - h;
    else if (top + h > innerHeight - 8) top = innerHeight - 8 - h;
    el.style.left = left + 'px'; el.style.top = Math.max(8, top) + 'px'; el.style.width = w + 'px';
    el.style.maxHeight = (innerHeight - 16) + 'px';
    el.style.transformOrigin = flip ? '50% 100%' : '50% 0';
  }
  function openPop(anchor, el, { minW = 0, onClose } = {}) {
    if (current && current.anchor === anchor) { closePop(); return null; }
    closePop(true);
    const sheet = isPhone();
    let back = null;
    if (sheet) {
      back = document.createElement('div'); back.className = 'ui-back';
      back.addEventListener('pointerdown', () => closePop());
      document.body.appendChild(back);
      el.classList.add('ui-sheet');
      el.insertAdjacentHTML('afterbegin', '<div class="ui-grab" aria-hidden="true"></div>');
    }
    el.classList.add('ui-pop');
    document.body.appendChild(el);
    current = { el, back, anchor, minW, sheet, onClose };
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('ui-open');
    reposition();
    requestAnimationFrame(() => { el.classList.add('in'); back && back.classList.add('in'); });
    setTimeout(() => addEventListener('pointerdown', outside, true));
    addEventListener('resize', reposition);
    addEventListener('scroll', reposition, true);
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closePop(); anchor.focus(); } });
    return el;
  }

  // ---------- date picker ----------
  const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString('en-GB', { month: 'long' }));
  function label(value) {
    const d = parse(value), today = new Date(); today.setHours(0, 0, 0, 0);
    const diff = Math.round((d - today) / 864e5);
    const rel = diff === 0 ? 'Today' : diff === -1 ? 'Yesterday' : diff === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'long' });
    const full = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    return `${CAL}<b>${rel}</b><span>${full}</span>${CHEVRON}`;
  }
  function datePicker(btn, input, { marks } = {}) {
    btn.classList.add('ui-date');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    const paint = () => { btn.innerHTML = label(input.value); };
    paint();
    const set = v => {
      input.value = v; paint();
      input.dispatchEvent(new Event('change', { bubbles: true }));
      btn.classList.remove('ui-bump'); void btn.offsetWidth; btn.classList.add('ui-bump');
    };
    btn.addEventListener('click', () => {
      const el = document.createElement('div');
      el.className = 'dp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Pick a date');
      let view = parse(input.value || iso(new Date())); view.setDate(1);
      let focus = parse(input.value || iso(new Date()));
      let mode = 'days';
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const quick = [0, 1, 2].map(n => addDays(today, -n));
      el.innerHTML = `
        <div class="dp-quick">${quick.map((d, i) => `<button type="button" data-q="${iso(d)}"><b>${['Today', 'Yesterday', '2 days ago'][i]}</b><small>${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</small></button>`).join('')}</div>
        <div class="dp-head">
          <button type="button" class="dp-nav" data-nav="-1" aria-label="Previous"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg></button>
          <button type="button" class="dp-title" aria-live="polite"></button>
          <button type="button" class="dp-nav" data-nav="1" aria-label="Next"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
        </div>
        <div class="dp-stage"></div>
        <div class="dp-foot"><span class="dp-sel"></span><button type="button" class="dp-today">Jump to today</button></div>`;
      const stage = el.querySelector('.dp-stage'), title = el.querySelector('.dp-title');
      const render = dir => {
        const page = document.createElement('div');
        page.className = 'dp-page' + (dir ? (dir > 0 ? ' from-r' : ' from-l') : '');
        if (mode === 'days') {
          title.innerHTML = `${MONTHS[view.getMonth()]} <b>${view.getFullYear()}</b>`;
          const start = addDays(view, -((view.getDay() + 6) % 7));
          let cells = '';
          for (let i = 0; i < 42; i++) {
            const d = addDays(start, i), k = iso(d), m = marks ? marks(k) : null;
            const cls = ['dp-day', d.getMonth() !== view.getMonth() && 'out', +d === +today && 'today', k === input.value && 'sel', d > today && 'future', (i % 7) > 4 && 'wkd'].filter(Boolean).join(' ');
            const dots = m && (m.in || m.out) ? `<i class="dp-dots">${m.in ? '<em class="in"></em>' : ''}${m.out ? '<em class="out"></em>' : ''}</i>` : '';
            cells += `<button type="button" class="${cls}" data-d="${k}" tabindex="${k === iso(focus) ? 0 : -1}" aria-label="${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${m && (m.in || m.out) ? `, ${(m.in || 0) + (m.out || 0)} transaction(s)` : ''}" ${k === input.value ? 'aria-pressed="true"' : ''}><span>${d.getDate()}</span>${dots}</button>`;
          }
          page.innerHTML = `<div class="dp-week">${WEEK.map(w => `<span>${w}</span>`).join('')}</div><div class="dp-grid">${cells}</div>`;
        } else {
          title.innerHTML = `<b>${view.getFullYear()}</b>`;
          const sel = parse(input.value);
          page.innerHTML = `<div class="dp-months">${MONTHS.map((m, i) => `<button type="button" class="dp-month${i === sel.getMonth() && view.getFullYear() === sel.getFullYear() ? ' sel' : ''}${i === today.getMonth() && view.getFullYear() === today.getFullYear() ? ' today' : ''}" data-m="${i}">${m.slice(0, 3)}</button>`).join('')}</div>`;
        }
        const old = stage.firstElementChild;
        if (old && dir && !reduced()) {
          old.classList.add(dir > 0 ? 'to-l' : 'to-r');
          old.style.position = 'absolute';
          setTimeout(() => old.remove(), 260);
        } else if (old) old.remove();
        stage.appendChild(page);
        el.querySelector('.dp-sel').textContent = parse(input.value).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
        el.querySelectorAll('.dp-quick button').forEach(b => b.classList.toggle('on', b.dataset.q === input.value));
      };
      const move = (dir) => {
        if (mode === 'days') view = new Date(view.getFullYear(), view.getMonth() + dir, 1);
        else view = new Date(view.getFullYear() + dir, view.getMonth(), 1);
        render(dir);
      };
      const choose = k => {
        set(k);
        const cell = el.querySelector(`[data-d="${k}"]`);
        if (cell) { el.querySelectorAll('.dp-day.sel').forEach(c => c.classList.remove('sel')); cell.classList.add('sel', 'pop'); }
        setTimeout(() => { closePop(); btn.focus(); }, reduced() ? 0 : 230);
      };
      el.addEventListener('click', e => {
        const t = e.target.closest('button');
        if (!t) return;
        if (t.dataset.nav) move(+t.dataset.nav);
        else if (t.classList.contains('dp-title')) { mode = mode === 'days' ? 'months' : 'days'; render(0); }
        else if (t.dataset.m) { view = new Date(view.getFullYear(), +t.dataset.m, 1); mode = 'days'; render(0); }
        else if (t.dataset.d) choose(t.dataset.d);
        else if (t.dataset.q) choose(t.dataset.q);
        else if (t.classList.contains('dp-today')) { const k = iso(today); view = new Date(today.getFullYear(), today.getMonth(), 1); focus = today; render(0); choose(k); }
      });
      el.addEventListener('keydown', e => {
        if (mode !== 'days') return;
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (step || e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          focus = step ? addDays(focus, step) : new Date(focus.getFullYear(), focus.getMonth() + (e.key === 'PageUp' ? -1 : 1), focus.getDate());
          if (focus.getMonth() !== view.getMonth() || focus.getFullYear() !== view.getFullYear()) {
            const dir = focus > view ? 1 : -1;
            view = new Date(focus.getFullYear(), focus.getMonth(), 1); render(dir);
          } else render(0);
          const c = el.querySelector(`[data-d="${iso(focus)}"]`); c && c.focus();
        }
      });
      el.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > 20) { e.preventDefault(); move(e.deltaY > 0 ? 1 : -1); } }, { passive: false });
      render(0);
      if (openPop(btn, el, { minW: 340 })) setTimeout(() => { const c = el.querySelector('.dp-day.sel') || el.querySelector('.dp-day.today'); c && c.focus({ preventScroll: true }); }, 60);
    });
    return { set, paint };
  }

  // ---------- dropdowns ----------
  function dotFor(o) { const c = o && o.dataset.color; return c ? `<i class="ui-dot" style="--c:${esc(c)}"></i>` : ''; }
  function enhanceSelect(sel) {
    if (sel.dataset.ui) return;
    sel.dataset.ui = '1';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'input ui-sel' + (sel.classList.contains('pw') ? ' pw' : '');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.id) btn.dataset.for = sel.id;
    sel.classList.add('ui-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.after(btn);
    const sync = () => {
      const o = sel.options[sel.selectedIndex];
      btn.innerHTML = `${dotFor(o)}<span>${esc(o ? o.text : '')}</span>${CHEVRON}`;
      btn.disabled = sel.disabled;
    };
    sync();
    new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    sel.addEventListener('change', sync);
    sel.addEventListener('input', sync);
    const label = sel.closest('label');
    if (label) label.addEventListener('click', e => { if (e.target === label || e.target.tagName === 'SPAN' && e.target.parentElement === label) { e.preventDefault(); btn.click(); } });

    const open = () => {
      const opts = [...sel.options];
      const el = document.createElement('div');
      el.className = 'ui-list';
      const many = opts.length > 8;
      el.innerHTML = `${many ? '<div class="ui-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="text" placeholder="Search…" aria-label="Search the list"></div>' : ''}
        <div class="ui-opts" role="listbox">${opts.map((o, i) => `<button type="button" role="option" class="ui-opt${i === sel.selectedIndex ? ' on' : ''}" data-i="${i}" aria-selected="${i === sel.selectedIndex}" ${o.disabled ? 'disabled' : ''} style="--i:${Math.min(i, 12)}">${dotFor(o)}<span>${esc(o.text)}</span><svg class="ui-check" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg></button>`).join('')}<p class="ui-none" hidden>Nothing matches.</p></div>`;
      const list = el.querySelector('.ui-opts');
      const items = () => [...list.querySelectorAll('.ui-opt:not([hidden]):not([disabled])')];
      let hot = sel.selectedIndex;
      const light = i => {
        list.querySelectorAll('.ui-opt.hot').forEach(x => x.classList.remove('hot'));
        const b = list.querySelector(`.ui-opt[data-i="${i}"]`);
        if (b) { b.classList.add('hot'); b.scrollIntoView({ block: 'nearest' }); hot = i; }
      };
      const pick = i => {
        if (sel.selectedIndex !== i) {
          sel.selectedIndex = i;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          sel.dispatchEvent(new Event('input', { bubbles: true }));
        }
        sync();
        closePop(); btn.focus();
      };
      list.addEventListener('click', e => { const b = e.target.closest('.ui-opt'); if (b && !b.disabled) pick(+b.dataset.i); });
      list.addEventListener('pointermove', e => { const b = e.target.closest('.ui-opt'); if (b && +b.dataset.i !== hot) light(+b.dataset.i); });
      let typed = '', typedAt = 0;
      el.addEventListener('keydown', e => {
        const vis = items(), pos = vis.findIndex(b => +b.dataset.i === hot);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const n = vis[Math.max(0, Math.min(vis.length - 1, (pos < 0 ? -1 : pos) + (e.key === 'ArrowDown' ? 1 : -1)))];
          n && light(+n.dataset.i);
        } else if (e.key === 'Enter') { e.preventDefault(); if (pos >= 0) pick(hot); }
        else if (e.key === 'Tab') closePop();
        else if (!many && e.key.length === 1) {
          const now = Date.now(); typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase(); typedAt = now;
          const m = vis.find(b => b.textContent.trim().toLowerCase().startsWith(typed)); m && light(+m.dataset.i);
        }
      });
      const search = el.querySelector('.ui-search input');
      if (search) search.addEventListener('input', () => {
        const q = search.value.trim().toLowerCase();
        list.querySelectorAll('.ui-opt').forEach(b => (b.hidden = !!q && !b.textContent.toLowerCase().includes(q)));
        list.querySelector('.ui-none').hidden = items().length > 0;
        const f = items()[0]; f && light(+f.dataset.i);
      });
      if (openPop(btn, el, { minW: 200 })) {
        light(hot);
        setTimeout(() => (search && !isPhone() ? search : el.querySelector('.ui-opt.hot') || el.querySelector('.ui-opt')).focus({ preventScroll: true }), 40);
      }
    };
    btn.addEventListener('click', open);
    btn.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); } });
  }
  function enhanceAll(root = document) {
    root.querySelectorAll('select.input:not([data-ui])').forEach(enhanceSelect);
  }
  // every select.input that appears anywhere (views re-render, modals open) is upgraded on the spot
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches && n.matches('select.input')) enhanceSelect(n);
      else if (n.querySelector) enhanceAll(n);
    }
    // a popover whose anchor left the page closes with it
    if (current && !document.body.contains(current.anchor)) closePop(true);
  }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState !== 'loading') enhanceAll(); else document.addEventListener('DOMContentLoaded', () => enhanceAll());

  // ---------- delete: the shredder ----------
  // A red scan line runs down the element, then it falls apart in paper strips with a little
  // gravity and spin. With { collapse: true } the gap it leaves in a list closes up smoothly.
  function shred(el, { strips = 10, collapse = false } = {}) {
    return new Promise(resolve => {
      if (!el || reduced()) { if (el) el.style.visibility = 'hidden'; return resolve(); }
      const r = el.getBoundingClientRect();
      const host = document.createElement('div');
      host.className = 'ui-shred';
      host.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
      const cs = getComputedStyle(el);
      for (let i = 0; i < strips; i++) {
        const a = (i / strips) * 100, b = ((i + 1) / strips) * 100;
        const strip = document.createElement('div');
        strip.className = 'ui-strip';
        strip.style.clipPath = `inset(0 ${100 - b}% 0 ${a}%)`;
        const c = el.cloneNode(true);
        c.removeAttribute('id'); c.querySelectorAll('[id]').forEach(x => x.removeAttribute('id'));
        c.style.cssText += `;position:absolute;inset:0;margin:0;width:${r.width}px;height:${r.height}px;transform:none;animation:none;transition:none;opacity:1;box-sizing:border-box;background:${cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'var(--glass-strong)' : cs.backgroundColor};border-radius:${cs.borderRadius}`;
        strip.appendChild(c);
        host.appendChild(strip);
        const dir = i < strips / 2 ? -1 : 1, spread = (i - strips / 2 + 0.5);
        strip.animate([
          { transform: 'translate(0,0) rotate(0)', opacity: 1, filter: 'brightness(1)' },
          { transform: `translate(${spread * 1.5}px, 3px) rotate(0)`, opacity: 1, filter: 'brightness(1.15)', offset: 0.22 },
          { transform: `translate(${spread * 7 + dir * Math.random() * 30}px, ${innerHeight * 0.35 + Math.random() * 160}px) rotate(${dir * (8 + Math.random() * 26)}deg)`, opacity: 0, filter: 'brightness(.6)' }
        ], { duration: 820 + Math.random() * 260, delay: 240 + Math.abs(spread) * 14, easing: 'cubic-bezier(.45,0,.8,.45)', fill: 'forwards' });
      }
      const scan = document.createElement('i');
      scan.className = 'ui-scan';
      host.appendChild(scan);
      document.body.appendChild(host);
      el.style.visibility = 'hidden';
      try { if (typeof PayFX !== 'undefined' && PayFX.sfx) setTimeout(() => PayFX.sfx.tear(), 230); } catch {}
      if (collapse) {
        el.style.overflow = 'hidden';
        el.animate([{ height: r.height + 'px', marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom },
          { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' }],
          { duration: 380, delay: 520, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
      }
      setTimeout(() => { host.remove(); resolve(); }, 1180);
    });
  }

  // ---------- money flow between the account cards ----------
  // Little coins fly along an arc from one card to another (or in from the top / out to the
  // side when there is no second card), then the card that receives them glows.
  function flow(fromEl, toEl, { color = '#ffcf6b', count = 12 } = {}) {
    if (reduced() || (!fromEl && !toEl)) return Promise.resolve();
    const c = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const a = fromEl ? c(fromEl) : { x: c(toEl).x - 60, y: -40 };
    const b = toEl ? c(toEl) : { x: innerWidth + 40, y: Math.max(40, a.y - 140) };
    fromEl && fromEl.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(1.25)', offset: 0.3 }, { filter: 'brightness(1)' }], { duration: 600 });
    const lift = Math.min(220, Math.hypot(b.x - a.x, b.y - a.y) * 0.45 + 60);
    let last;
    for (let i = 0; i < count; i++) {
      const coin = document.createElement('i');
      coin.className = 'ui-coin'; coin.style.setProperty('--c', color);
      document.body.appendChild(coin);
      const jx = (Math.random() - 0.5) * 60, jy = (Math.random() - 0.5) * 30;
      const cx = (a.x + b.x) / 2 + jx, cy = Math.min(a.y, b.y) - lift + jy;
      const frames = [];
      for (let k = 0; k <= 12; k++) {
        const t = k / 12, u = 1 - t;
        const x = u * u * a.x + 2 * u * t * cx + t * t * b.x, y = u * u * a.y + 2 * u * t * cy + t * t * b.y;
        frames.push({ transform: `translate(${x}px, ${y}px) scale(${0.5 + Math.sin(Math.PI * t) * 0.8}) rotateY(${t * 540}deg)`, opacity: t < 0.08 ? t / 0.08 : t > 0.92 ? (1 - t) / 0.08 : 1 });
      }
      last = coin.animate(frames, { duration: 760 + Math.random() * 240, delay: i * 55, easing: 'cubic-bezier(.45,.05,.4,1)', fill: 'both' });
      last.onfinish = () => coin.remove();
    }
    return new Promise(res => {
      last.addEventListener('finish', () => {
        if (toEl) toEl.animate([{ boxShadow: '0 0 0 0 transparent', filter: 'brightness(1)' }, { boxShadow: `0 0 0 2px ${color}, 0 0 60px -6px ${color}`, filter: 'brightness(1.2)', offset: 0.3 }, { boxShadow: '0 0 0 0 transparent', filter: 'brightness(1)' }], { duration: 900, easing: 'ease-out' });
        res();
      });
    });
  }

  return { datePicker, enhanceSelect, enhanceAll, shred, flow, closePop: () => closePop() };
})();
