// Motion layer: adds behaviour only (ripples, magnetic buttons, sliding tab indicator, staggered
// list entrances, cursor spotlight coordinates). How each one looks is decided by theme.css, so
// the three designs share this file and differ only in their CSS.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(pointer: fine)').matches;

  // 1. Ripple from the exact press point on anything clickable.
  const RIPPLE = '.btn, .tab, .menu-item, .icon-btn, .seg button, .range-seg button, .acc-card, .tx, .banner';
  document.addEventListener('pointerdown', e => {
    if (reduced) return;
    const el = e.target.closest(RIPPLE);
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const s = document.createElement('span');
    s.className = 'm-rip';
    s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.classList.add('m-host');
    el.appendChild(s);
    setTimeout(() => s.remove(), 700);
  }, { passive: true });

  // 2. Magnetic pull: primary actions lean a few pixels toward the cursor.
  if (fine && !reduced) {
    const MAG = '.fab, .btn.primary, .icon-btn';
    let current = null;
    document.addEventListener('pointermove', e => {
      const el = e.target.closest(MAG);
      if (current && current !== el) { current.style.translate = ''; current = null; }
      if (!el) return;
      current = el;
      const r = el.getBoundingClientRect();
      const k = el.classList.contains('fab') ? 0.22 : 0.12;
      el.style.translate = `${(e.clientX - (r.left + r.width / 2)) * k}px ${(e.clientY - (r.top + r.height / 2)) * k}px`;
    }, { passive: true });
  }

  // 3. Spotlight coordinates for panels/cards (themes may draw a soft light that follows the cursor).
  // Only for a theme that asks for it with `--spotlight: 1` on :root: setting these on every mouse
  // move makes the browser recalculate the whole panel, which is waste when nothing draws them.
  const wantsSpot = getComputedStyle(document.documentElement).getPropertyValue('--spotlight').trim() === '1';
  if (fine && wantsSpot) {
    document.addEventListener('pointermove', e => {
      const el = e.target.closest('.panel, .acc-card, .lock-card, .modal');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--sx', `${e.clientX - r.left}px`);
      el.style.setProperty('--sy', `${e.clientY - r.top}px`);
    }, { passive: true });
  }

  // 4. Sliding indicator under the active tab (spring-moves between tabs instead of jumping).
  function tabIndicator() {
    const tabs = document.querySelector('.tabs');
    if (!tabs) return;
    let ind = tabs.querySelector('.m-tab-ind');
    if (!ind) { ind = document.createElement('span'); ind.className = 'm-tab-ind'; tabs.prepend(ind); }
    // Between two tabs the pill stretches like a drop of liquid: its front edge runs ahead to the new
    // tab (the pill thins a little as it stretches), then the back edge catches up with a small bounce.
    // A resize or the first placement just puts it there.
    ind.style.transition = 'none';
    let last = null, run = null;
    const css = r => ({ width: r.w + 'px', height: r.h + 'px', transform: `translate(${r.x}px, ${r.y}px)` });
    const move = () => {
      const a = tabs.querySelector('.tab.active');
      if (!a || !a.offsetWidth) return;
      const to = { x: a.offsetLeft, y: a.offsetTop, w: a.offsetWidth, h: a.offsetHeight };
      const from = last;
      last = to;
      Object.assign(ind.style, css(to));
      if (!from || (from.x === to.x && from.y === to.y)) return;
      if (run) run.cancel();
      if (reduced || from.y !== to.y || from.w === 0) return;
      const x0 = Math.min(from.x, to.x), x1 = Math.max(from.x + from.w, to.x + to.w), h = to.h * 0.84;
      run = ind.animate([
        { ...css(from), easing: 'cubic-bezier(.6, 0, .4, 1)' },
        { ...css({ x: x0, y: to.y + (to.h - h) / 2, w: x1 - x0, h }), offset: 0.42, easing: 'cubic-bezier(.22, 1.4, .4, 1)' },
        css(to),
      ], { duration: 640 });
      run.finished.then(() => { run = null; }, () => {});
    };
    new MutationObserver(move).observe(tabs, { subtree: true, attributes: true, attributeFilter: ['class'] });
    addEventListener('resize', () => { last = null; move(); });
    new MutationObserver(move).observe(document.getElementById('app'), { attributes: true, attributeFilter: ['hidden'] });
    setTimeout(move, 60);
  }

  // 5. Staggered entrance for list rows, stat tiles and legend items whenever a view re-renders.
  function stagger() {
    const content = document.querySelector('.content');
    if (!content || reduced) return;
    new MutationObserver(muts => {
      if (!muts.some(m => m.addedNodes.length)) return;
      const items = content.querySelectorAll('.view:not([hidden]) .tx:not(.m-in), .view:not([hidden]) .stats > div:not(.m-in), .view:not([hidden]) .legend li:not(.m-in), .view:not([hidden]) .cat-chip:not(.m-in)');
      items.forEach((el, i) => { el.style.setProperty('--d', `${Math.min(i, 24) * 32}ms`); el.classList.add('m-in'); });
    }).observe(content, { childList: true, subtree: true });
  }

  // 6. A soft "settle" when a modal or dialog opens, and a pressed state for the eye button.
  document.addEventListener('click', e => {
    const eye = e.target.closest('#eyeBtn');
    if (eye) { eye.classList.remove('m-blink'); void eye.offsetWidth; eye.classList.add('m-blink'); }
  });

  document.addEventListener('DOMContentLoaded', () => { tabIndicator(); stagger(); });
  if (document.readyState !== 'loading') { tabIndicator(); stagger(); }
})();
