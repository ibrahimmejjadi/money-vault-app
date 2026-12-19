const Charts = (() => {
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const clamp01 = v => Math.max(0, Math.min(1, v));

  // Sizes the canvas from its layout box (clientWidth), not its on-screen box: an entrance
  // animation (scale) or a tilt must not change the drawing. The backing store is only resized
  // when that box really changed, so hover redraws stay cheap.
  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h, dpr };
  }

  // The theme colours, read once (reading styles every frame forces the browser to recalculate them).
  let PAL = null;
  function pal() {
    if (PAL) return PAL;
    const cs = getComputedStyle(document.documentElement), v = n => cs.getPropertyValue(n).trim();
    return (PAL = { accent: v('--accent'), fill: v('--accent-fill'), muted: v('--muted'), text: v('--text'), line: v('--line'), in: v('--in'), out: v('--out') });
  }

  function empty(ctx, w, h, text) {
    ctx.fillStyle = pal().muted;
    ctx.font = '13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(text, w / 2, h / 2);
  }

  // ---------- live chart engine ----------
  // Every chart is a draw function called each frame with the intro progress p (0..1) and a hover
  // state: s.hover (the item under the pointer), s.sel (an item picked with a click or tap, stays),
  // s.w[i] (each item's eased highlight, 0..1) and s.any (eased "something is highlighted").
  // Frames only run while something is still moving, then the canvas sits still.
  // cfg.still skips the intro (used while amounts are hidden: the chart is blurred anyway).
  function chart(canvas, cfg) {
    if (!canvas) return;
    if (canvas._raf) { cancelAnimationFrame(canvas._raf); canvas._raf = 0; }
    const prev = canvas._s;
    const keep = prev && prev.cfg.key && prev.cfg.key === cfg.key;   // a redraw of the same data keeps the pick
    const done = keep || cfg.still;
    const s = { cfg, p: done ? 1 : 0, start: performance.now() - (done ? cfg.intro : 0), hover: null, sel: keep ? prev.sel : null,
      w: Array.from({ length: cfg.n || 0 }, (_, i) => (keep && prev.w[i]) || 0), any: keep ? prev.any : 0, px: -1, py: -1 };
    canvas._s = s;
    if (!canvas._bound) bind(canvas);
    kick(canvas);
  }
  function kick(canvas) {
    if (canvas._raf) return;
    const step = now => {
      canvas._raf = 0;
      const s = canvas._s;
      if (!canvas.isConnected || canvas.clientWidth < 20) return;
      s.p = clamp01((now - s.start) / s.cfg.intro);
      const active = s.hover ?? s.sel;
      let moving = s.p < 1;
      for (let i = 0; i < s.w.length; i++) {
        const t = i === active ? 1 : 0, v = s.w[i] + (t - s.w[i]) * 0.2;
        if (Math.abs(t - v) > 0.003) { s.w[i] = v; moving = true; } else s.w[i] = t;
      }
      const ta = active != null ? 1 : 0, va = s.any + (ta - s.any) * 0.2;
      if (Math.abs(ta - va) > 0.003) { s.any = va; moving = true; } else s.any = ta;
      const { ctx, w, h, dpr } = setup(canvas);
      ctx.clearRect(0, 0, w, h);
      s.cfg.draw(ctx, w, h, easeOut(s.p), s, dpr);
      if (moving) canvas._raf = requestAnimationFrame(step);
    };
    canvas._raf = requestAnimationFrame(step);
  }
  function bind(canvas) {
    canvas._bound = true;
    // pointer position in the canvas's own (layout) pixels, even while it is scaled on screen
    const local = e => {
      const r = canvas.getBoundingClientRect(), k = r.width ? canvas.clientWidth / r.width : 1;
      return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
    };
    const move = e => {
      const s = canvas._s; if (!s || !s.cfg.hit) return;
      [s.px, s.py] = local(e);
      const i = s.cfg.hit(s.px, s.py);
      canvas.style.cursor = i != null && s.cfg.onPick ? 'pointer' : '';
      if (i !== s.hover && s.cfg.onHover) s.cfg.onHover(i);
      if (i !== s.hover || s.cfg.track) { s.hover = i; kick(canvas); }
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', move);
    canvas.addEventListener('pointerleave', e => {
      // A finger "leaves" as soon as it lifts, which would wipe the readout it just asked for.
      // On touch the readout stays until the next tap somewhere else (see clearTouch below).
      if (e.pointerType === 'touch') { touchHeld = canvas; return; }
      unhover(canvas);
    });
    canvas.addEventListener('click', e => {
      const s = canvas._s; if (!s || !s.cfg.hit) return;
      const [x, y] = local(e), i = s.cfg.hit(x, y);
      if (s.cfg.sticky) { s.sel = i === s.sel ? null : i; kick(canvas); }
      if (s.cfg.onPick) s.cfg.onPick(s.cfg.sticky ? s.sel : i);
    });
    // set from outside (the legend): i = item or null, sticky = a click rather than a hover
    canvas._setActive = (i, sticky) => {
      const s = canvas._s; if (!s) return;
      if (sticky) s.sel = i === s.sel ? null : i; else s.hover = i;
      kick(canvas);
      return s.sel;
    };
  }

  function unhover(canvas) {
    const s = canvas._s;
    if (!s) return;
    if (s.hover != null && s.cfg.onHover) s.cfg.onHover(null);
    s.hover = null; s.px = -1;
    kick(canvas);
  }
  // the chart whose readout a finger left on screen; any tap elsewhere clears it
  let touchHeld = null;
  document.addEventListener('pointerdown', e => {
    if (touchHeld && e.target !== touchHeld) { const c = touchHeld; touchHeld = null; unhover(c); }
  }, true);

  // a small dark label box, kept inside the canvas
  function tip(ctx, w, h, x, y, rows) {
    const C = pal();
    const tw = Math.max(...rows.map(r => { ctx.font = r.font || '600 12px system-ui, sans-serif'; return ctx.measureText(r.text).width + (r.color ? 14 : 0); })) + 20;
    const th = rows.length * 18 + 12;
    let bx = x + 12, by = y - th - 10;
    if (bx + tw > w - 2) bx = x - tw - 12;
    if (bx < 2) bx = 2;
    if (by < 2) by = Math.min(h - th - 2, y + 12);
    ctx.save();
    ctx.fillStyle = 'rgba(9, 13, 28, .94)';
    ctx.strokeStyle = 'rgba(255, 255, 255, .14)';
    ctx.lineWidth = 1;
    rr(ctx, bx, by, tw, th, 9); ctx.fill(); ctx.stroke();
    rows.forEach((r, i) => {
      const ty = by + 20 + i * 18;
      let tx = bx + 10;
      if (r.color) { ctx.fillStyle = r.color; ctx.beginPath(); ctx.arc(tx + 4, ty - 4, 4, 0, Math.PI * 2); ctx.fill(); tx += 14; }
      ctx.font = r.font || '600 12px system-ui, sans-serif';
      ctx.fillStyle = r.dim ? C.muted : C.text;
      ctx.textAlign = 'left';
      ctx.fillText(r.text, tx, ty);
    });
    ctx.restore();
  }
  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function cut(ctx, text, max) {
    let s = text;
    while (s.length > 1 && ctx.measureText(s).width > max) s = s.slice(0, -2) + '…';
    return s;
  }
  // A soft glow under a line: a wide, faint stroke of the same path. Looks like a blur glow but
  // costs one extra stroke instead of a shadow blur (which was the slow part of every frame).
  function glowStroke(ctx, path, color, width) {
    ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    path(); ctx.globalAlpha = 0.16; ctx.lineWidth = width * 3.2; ctx.stroke();
    ctx.globalAlpha = 1; path(); ctx.lineWidth = width; ctx.stroke();
  }

  // ---------- balance over time ----------
  // points: [{label, value}] in currency units; o.short for the axis, o.full for the readout
  function line(canvas, points, o) {
    const pad = { l: 8, r: 8, t: 18, b: 22 };
    const vals = points.map(d => d.value);
    let min = Math.min(...vals), max = Math.max(...vals);
    const room = Math.max((max - min) * 0.25, Math.abs(max) * 0.06, 1);
    min -= room; max += room * 0.35;
    const X = w => i => pad.l + (i / (points.length - 1)) * (w - pad.l - pad.r);
    const Y = h => v => pad.t + (1 - (v - min) / (max - min)) * (h - pad.t - pad.b);
    // the curve itself; once fully drawn it is kept as a picture, so moving the pointer only
    // redraws the readout on top of it
    function base(ctx, w, h, p) {
      const C = pal(), x = X(w), y = Y(h);
      const reach = p * (points.length - 1);
      const path = () => {
        ctx.beginPath();
        for (let i = 0; i <= Math.floor(reach); i++) i ? ctx.lineTo(x(i), y(vals[i])) : ctx.moveTo(x(i), y(vals[i]));
        const f = reach % 1, i0 = Math.floor(reach);
        if (f > 0 && i0 + 1 < points.length) ctx.lineTo(x(i0) + (x(i0 + 1) - x(i0)) * f, y(vals[i0] + (vals[i0 + 1] - vals[i0]) * f));
      };
      const i0 = Math.floor(reach);
      const endX = x(i0) + (i0 + 1 < points.length ? (x(i0 + 1) - x(i0)) * (reach % 1) : 0);
      const grad = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
      grad.addColorStop(0, C.fill); grad.addColorStop(1, 'transparent');
      path(); ctx.lineTo(endX, h - pad.b); ctx.lineTo(x(0), h - pad.b); ctx.closePath();
      ctx.fillStyle = grad; ctx.fill();
      glowStroke(ctx, path, C.accent, 2.5);
      if (p >= 1) {
        const li = points.length - 1;
        ctx.beginPath(); ctx.arc(x(li), y(vals[li]), 4.5, 0, Math.PI * 2); ctx.fillStyle = C.accent; ctx.fill();
      }
      ctx.fillStyle = C.muted; ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'left'; ctx.fillText(points[0].label, pad.l, h - 6);
      ctx.textAlign = 'right'; ctx.fillText(points[points.length - 1].label, w - pad.r, h - 6);
      ctx.fillText(o.short(max), w - pad.r, 12);
    }
    chart(canvas, {
      n: 0, intro: 1100, track: true, key: o.key, still: o.still,
      hit: (x) => {
        if (points.length < 2) return null;
        const w = canvas.clientWidth;
        return Math.max(0, Math.min(points.length - 1, Math.round(((x - pad.l) / (w - pad.l - pad.r)) * (points.length - 1))));
      },
      draw(ctx, w, h, p, s, dpr) {
        if (points.length < 2) return empty(ctx, w, h, 'Add a few transactions to see your balance over time');
        if (p < 1) return base(ctx, w, h, p);
        const key = `${w}x${h}x${dpr}`;
        if (!s.pic || s.pic.key !== key) {
          const c = document.createElement('canvas');
          c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
          const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
          base(g, w, h, 1);
          s.pic = { key, c };
        }
        ctx.drawImage(s.pic.c, 0, 0, w, h);
        // the readout: a guide line, a ring on the curve and the exact balance that day
        const i = s.hover;
        if (i == null) return;
        const C = pal(), x = X(w), y = Y(h), hx = x(i), hy = y(vals[i]);
        ctx.save();
        ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(hx, pad.t - 6); ctx.lineTo(hx, h - pad.b); ctx.stroke();
        ctx.restore();
        ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.fillStyle = C.fill; ctx.fill();
        ctx.beginPath(); ctx.arc(hx, hy, 4.5, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = C.accent; ctx.stroke();
        const ch = vals[i] - vals[0];
        tip(ctx, w, h, hx, hy, [
          { text: points[i].label, dim: true, font: '500 11.5px system-ui, sans-serif' },
          { text: o.full(vals[i]), font: '700 13px system-ui, sans-serif' },
          i ? { text: `${ch >= 0 ? '▲' : '▼'} ${o.full(Math.abs(ch))} since ${points[0].label}`, dim: true, font: '500 11px system-ui, sans-serif' } : null
        ].filter(Boolean));
      }
    });
  }

  // ---------- in vs out per month ----------
  // months: [{label, inc, out}] in currency units
  function bars(canvas, months, o) {
    const pad = { l: 6, r: 6, t: 10, b: 22 };
    const slotOf = w => (w - pad.l - pad.r) / months.length;
    chart(canvas, {
      n: months.length, intro: 1200, key: o.key, onPick: o.onPick, still: o.still,
      hit: (x) => {
        const i = Math.floor((x - pad.l) / slotOf(canvas.clientWidth));
        return i >= 0 && i < months.length ? i : null;
      },
      draw(ctx, w, h, p, s) {
        if (!months.length || months.every(m => !m.inc && !m.out)) return empty(ctx, w, h, 'No money moved yet');
        const C = pal();
        const max = Math.max(1, ...months.flatMap(m => [m.inc, m.out]));
        const slot = slotOf(w), bw = Math.min(16, slot * 0.3), base = h - pad.b;
        months.forEach((m, i) => {
          const cx = pad.l + slot * i + slot / 2, wi = s.w[i];
          // the bars rise one month after another
          const pi = easeOut(clamp01(p * 1.6 - i * 0.12));
          if (wi > 0.01) { ctx.fillStyle = `rgba(255,255,255,${0.06 * wi})`; rr(ctx, cx - slot / 2 + 3, pad.t - 4, slot - 6, base - pad.t + 4, 10); ctx.fill(); }
          ctx.globalAlpha = 1 - 0.5 * s.any * (1 - wi);
          const grow = 1 + 0.25 * wi;
          bar(ctx, cx - bw * grow - 2, base, bw * grow, ((m.inc / max) * (base - pad.t)) * pi, C.in);
          bar(ctx, cx + 2, base, bw * grow, ((m.out / max) * (base - pad.t)) * pi, C.out);
          ctx.globalAlpha = 1;
          ctx.fillStyle = wi > 0.5 ? C.text : C.muted;
          ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(m.label, cx, h - 6);
        });
        const i = s.hover ?? s.sel;
        if (i != null && p >= 1) {
          const m = months[i], cx = pad.l + slot * i + slot / 2, net = m.inc - m.out;
          tip(ctx, w, h, cx, pad.t + 30, [
            { text: m.long || m.label, dim: true, font: '500 11.5px system-ui, sans-serif' },
            { text: `In ${o.full(m.inc)}`, color: C.in },
            { text: `Out ${o.full(m.out)}`, color: C.out },
            { text: `${net >= 0 ? '▲ Kept' : '▼ Over by'} ${o.full(Math.abs(net))}`, font: '700 12px system-ui, sans-serif' }
          ]);
        }
      }
    });
  }
  function bar(ctx, x, base, w, h, color) {
    if (h <= 0.5) return;
    const r = Math.min(4, h / 2, w / 2);
    ctx.beginPath();
    ctx.moveTo(x, base); ctx.lineTo(x, base - h + r); ctx.quadraticCurveTo(x, base - h, x + r, base - h);
    ctx.lineTo(x + w - r, base - h); ctx.quadraticCurveTo(x + w, base - h, x + w, base - h + r); ctx.lineTo(x + w, base);
    ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  }

  // ---------- where it went (ring) ----------
  // slices: [{label, value, color}]; the hovered or picked category grows thicker, lifts out and
  // shows its own total in the middle
  function donut(canvas, slices, o) {
    const total = slices.reduce((s, d) => s + d.value, 0);
    const geo = () => ({ cx: canvas.clientWidth / 2, cy: canvas.clientHeight / 2, r0: Math.max(4, Math.min(canvas.clientWidth, canvas.clientHeight) / 2 - 27) });   // room for the picked slice: 6 out, 2 wider, 14 thick, 4 of halo, 1 spare
    chart(canvas, {
      n: slices.length, intro: 1200, sticky: true, key: o.key, onPick: o.onPick, onHover: o.onHover, still: o.still,
      hit: (x, y) => {
        if (!total) return null;
        const { cx, cy, r0 } = geo(), d = Math.hypot(x - cx, y - cy);
        if (d < r0 - 26 || d > r0 + 22) return null;
        const f = ((Math.atan2(y - cy, x - cx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2);
        let acc = 0;
        for (let i = 0; i < slices.length; i++) { acc += slices[i].value / total; if (f <= acc) return i; }
        return slices.length - 1;
      },
      draw(ctx, w, h, p, s) {
        const C = pal(), { cx, cy, r0 } = geo();
        if (!total) {
          ctx.beginPath(); ctx.arc(cx, cy, r0, 0, Math.PI * 2); ctx.strokeStyle = C.line; ctx.lineWidth = 14; ctx.stroke();
          return empty(ctx, w, h, 'No spending yet');
        }
        let a = -Math.PI / 2;
        const sweep = Math.PI * 2 * p, gap = slices.length > 1 ? 0.035 : 0;
        slices.forEach((sl, i) => {
          const da = (sl.value / total) * sweep, wi = s.w[i], mid = a + da / 2;
          const ox = Math.cos(mid) * 6 * wi, oy = Math.sin(mid) * 6 * wi;
          const a0 = a + gap / 2, a1 = a + Math.max(gap / 2 + 0.001, da - gap / 2);
          ctx.save();
          ctx.globalAlpha = 1 - 0.6 * s.any * (1 - wi);
          ctx.strokeStyle = sl.color; ctx.lineCap = 'butt';
          // the picked slice gets a soft halo (a wide faint arc, cheaper than a shadow blur)
          if (wi > 0.01) { ctx.globalAlpha = 0.22 * wi; ctx.lineWidth = 16 + 12 * wi + 8; ctx.beginPath(); ctx.arc(cx + ox, cy + oy, r0 + 2 * wi, a0, a1); ctx.stroke(); ctx.globalAlpha = 1; }
          ctx.beginPath();
          ctx.arc(cx + ox, cy + oy, r0 + 2 * wi, a0, a1);
          ctx.lineWidth = 16 + 12 * wi;
          ctx.stroke();
          ctx.restore();
          a += da;
        });
        const i = s.hover ?? s.sel;
        ctx.textAlign = 'center';
        if (i != null && p >= 1) {
          const sl = slices[i];
          ctx.fillStyle = sl.color; ctx.font = '600 11.5px system-ui, sans-serif';
          ctx.fillText(cut(ctx, sl.label, r0 * 1.45), cx, cy - 14);
          ctx.fillStyle = C.text; ctx.font = '700 17px system-ui, sans-serif';
          ctx.fillText(cut(ctx, o.full(sl.value), r0 * 1.6), cx, cy + 6);
          ctx.fillStyle = C.muted; ctx.font = '11px system-ui, sans-serif';
          ctx.fillText(`${Math.round((sl.value / total) * 100)}% of spending`, cx, cy + 23);
        } else {
          ctx.fillStyle = C.text; ctx.font = '600 17px system-ui, sans-serif';
          ctx.fillText(o.center, cx, cy + 2);
          ctx.fillStyle = C.muted; ctx.font = '11px system-ui, sans-serif';
          ctx.fillText(o.sub, cx, cy + 20);
        }
      }
    });
  }

  // ---------- this month's flow (waterfall) ----------
  // steps: [{label, value, color, total}] in currency units. A total bar stands on the floor;
  // every other step floats from the running level, up for money in, down for money out.
  function waterfall(canvas, steps, o) {
    const pad = { l: 6, r: 6, t: 14, b: 26 };
    const slotOf = w => (w - pad.l - pad.r) / steps.length;
    chart(canvas, {
      n: steps.length, intro: 1500, key: o.key, still: o.still,
      hit: (x) => {
        const i = Math.floor((x - pad.l) / slotOf(canvas.clientWidth));
        return i >= 0 && i < steps.length ? i : null;
      },
      draw(ctx, w, h, p, s) {
        if (steps.length < 2) return empty(ctx, w, h, 'No money moved this month yet');
        const C = pal();
        let run = 0;
        const spans = steps.map(st => { const from = st.total ? null : run; const to = st.total ? st.value : run + st.value; run = to; return { from, to }; });
        // The scale is zoomed onto where the month actually moves (like a bank statement chart):
        // start and end bars rise from the floor, so a small month still reads clearly.
        const levels = spans.flatMap(sp => (sp.from == null ? [sp.to] : [sp.from, sp.to]));
        const mn = Math.min(...levels), mx = Math.max(...levels), range = Math.max(mx - mn, Math.abs(mx) * 0.02, 1);
        const lo = mn - range * 0.7, hi = mx + range * 0.12;
        spans.forEach(sp => { if (sp.from == null) sp.from = lo; });
        const y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
        const slot = slotOf(w), bw = Math.min(46, slot * 0.62);
        steps.forEach((st, i) => {
          const cx = pad.l + slot * i + slot / 2, wi = s.w[i];
          const pi = easeOut(clamp01(p * 2.2 - i * 0.16));
          const { from, to } = spans[i];
          const y0 = y(from), y1 = y(from + (to - from) * pi);
          const gw = bw * (1 + 0.12 * wi), top = Math.min(y0, y1), hh = Math.max(2, Math.abs(y1 - y0));
          ctx.save();
          ctx.globalAlpha = 1 - 0.5 * s.any * (1 - wi);
          ctx.fillStyle = st.color;
          if (wi > 0.01) { ctx.globalAlpha = 0.2 * wi; rr(ctx, cx - gw / 2 - 5, top - 5, gw + 10, hh + 10, 9); ctx.fill(); ctx.globalAlpha = 1; }
          rr(ctx, cx - gw / 2, top, gw, hh, 5); ctx.fill();
          ctx.restore();
          // a dashed step line to the next bar
          if (i < steps.length - 1 && pi >= 1) {
            ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(cx + gw / 2, y(to)); ctx.lineTo(cx + slot - bw / 2, y(to)); ctx.stroke(); ctx.restore();
          }
          ctx.fillStyle = wi > 0.5 ? C.text : C.muted; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(cut(ctx, st.label, slot - 6), cx, h - 8);
        });
        const i = s.hover;
        if (i != null && p >= 1) {
          const st = steps[i], cx = pad.l + slot * i + slot / 2;
          tip(ctx, w, h, cx, y(spans[i].to), [
            { text: st.label, color: st.color, font: '500 11.5px system-ui, sans-serif' },
            { text: st.total ? o.full(st.value) : `${st.value >= 0 ? '+' : '−'} ${o.full(Math.abs(st.value))}`, font: '700 13px system-ui, sans-serif' },
            st.total ? null : { text: `Then ${o.full(spans[i].to)}`, dim: true, font: '500 11px system-ui, sans-serif' }
          ].filter(Boolean));
        }
      }
    });
  }

  // a small line on each account card that draws itself in
  function spark(canvas, values, color, still) {
    if (canvas.clientWidth < 20) return;
    chart(canvas, {
      n: 0, intro: 900, still,
      draw(ctx, w, h, p) {
        if (values.length < 2) return;
        let min = Math.min(...values), max = Math.max(...values);
        if (min === max) { min -= 1; max += 1; }
        const X = i => (i / (values.length - 1)) * w, Y = v => 3 + (1 - (v - min) / (max - min)) * (h - 6);
        const reach = p * (values.length - 1), i0 = Math.floor(reach), f = reach % 1;
        glowStroke(ctx, () => {
          ctx.beginPath();
          for (let i = 0; i <= i0; i++) i ? ctx.lineTo(X(i), Y(values[i])) : ctx.moveTo(X(i), Y(values[i]));
          if (f > 0 && i0 + 1 < values.length) ctx.lineTo(X(i0) + (X(i0 + 1) - X(i0)) * f, Y(values[i0] + (values[i0 + 1] - values[i0]) * f));
        }, color, 2);
      }
    });
  }

  return { line, bars, donut, waterfall, spark };
})();
