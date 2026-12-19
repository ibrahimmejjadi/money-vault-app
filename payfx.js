// PayFX: the payment moment after you save an expense. A real-time 3D scene on its own canvas,
// laid over the app for a few seconds, then gone. Tap anywhere to skip.
// Everything happens on a black marble shop counter, filmed by a moving camera:
//   Bank account, chip    -> the card slides into the terminal, you type a 4-digit PIN on the real
//                            keys (they press down and beep), green OK, "Paiement accepté", the
//                            receipt prints, gets torn off and falls onto the counter.
//   Bank account, tap     -> the card hovers over the screen, 4 green lights, beep, receipt.
//   Cash                  -> the exact Moroccan notes (200/100/50/20) peel off a hand-held wad onto
//                            a tray, then the exact coins (10/5/1/0.5) are tossed on and spin down flat.
//   Bank -> cash, cash -> bank, bank -> bank, money in: the ATM and the leather wallet (see below).
// After every scene the receipt becomes a readable paper ticket that waits for Approve (or Edit).
// Usage: PayFX.play({ kind, method, amount, amountText, account, from, to, title, date, rows, ... })
//        -> Promise resolving 'approve' or 'edit'
const PayFX = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const seg = (t, a, b) => clamp01((t - a) / (b - a));
  const E = {
    out: t => 1 - Math.pow(1 - t, 3),
    in: t => t * t * t,
    inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    back: t => { const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    smooth: t => t * t * (3 - 2 * t)
  };

  let R, scene, camera, stage, overlay, capTitle, capSub, capCash, ready = false, raf = 0, active = null;
  let counter, tpe, top, screen, screenLight, glow, paper, card, tray, wad, slip, keyLight, review;
  let atm, wall, wallet, lid, atmScreen, atmScreenLight, readerGlow, cashGlow, shutter;
  const keys = {}, notes = [], coins = [], wadNotes = [], atmKeys = {}, sideKeys = { L: [], R: [] }, atmNotes = [];
  const LMAX = 1.5, PAPER_W = 0.56, PAPER_N = 80;

  function supported() {
    try { const c = document.createElement('canvas'); return !!(window.THREE && window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))); } catch { return false; }
  }

  // ---------- geometry + texture helpers ----------
  function roundRect(w, h, r) {
    const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
    s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
    s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
    s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
    return s;
  }
  function roundedPoly(pts, r) {
    const s = new THREE.Shape(), n = pts.length;
    const at = (a, b, d) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return [a[0] + dx / l * d, a[1] + dy / l * d]; };
    const start = at(pts[0], pts[1], r);
    s.moveTo(start[0], start[1]);
    for (let i = 1; i <= n; i++) {
      const p = pts[i % n], a = at(p, pts[i - 1], r), b = at(p, pts[(i + 1) % n], r);
      s.lineTo(a[0], a[1]); s.quadraticCurveTo(p[0], p[1], b[0], b[1]);
    }
    return s;
  }
  function flatSlab(w, h, r, depth, bevel = 0.01) {
    const g = new THREE.ExtrudeGeometry(roundRect(w, h, r), { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
    g.rotateX(-Math.PI / 2);
    return g;
  }
  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    draw(g, w, h);
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.anisotropy = R.capabilities.getMaxAnisotropy();
    return { c, g, tex };
  }
  function rrPath(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function softEnv(base, blobs) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = base; g.fillRect(0, 0, 1024, 512);
    blobs.forEach(([col, u, v, rad]) => {
      for (const off of [-1024, 0, 1024]) {
        const x = u * 1024 + off, y = v * 512, Rr = rad * 512;
        const gr = g.createRadialGradient(x, y, 0, x, y, Rr);
        gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x - Rr, y - Rr, Rr * 2, Rr * 2);
      }
    });
    const tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.mapping = THREE.EquirectangularReflectionMapping;
    const pm = new THREE.PMREMGenerator(R);
    const out = pm.fromEquirectangular(tex).texture;
    pm.dispose(); tex.dispose();
    return out;
  }
  const frAmount = s => (/•/.test(s) ? s : s.replace(/,/g, ' ').replace(/\.(\d\d)/, ',$1'));
  const nfFr = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // ---------- sound: everything synthesized, nothing loaded, kept quiet ----------
  let actx, noiseBuf;
  function ac() {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return actx;
  }
  let muted = false; // silent while warm() renders the scenes ahead of time
  function tone(freq, dur, type = 'sine', vol = 0.05, when = 0) {
    if (muted) return;
    try {
      const a = ac(), o = a.createOscillator(), g = a.createGain(), t0 = a.currentTime + when;
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(vol, t0 + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.03);
    } catch {}
  }
  // Filtered noise: clicks, swishes and the thermal printer's buzz.
  function noise({ dur = 0.05, vol = 0.05, freq = 2000, q = 1, type = 'bandpass', sweep = 0, steps = 0, when = 0 }) {
    if (muted) return;
    try {
      const a = ac(), src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(), t0 = a.currentTime + when;
      src.buffer = noiseBuf; src.loop = true;
      f.type = type; f.frequency.setValueAtTime(freq, t0); f.Q.value = q;
      if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      if (steps) {
        // a stepper motor: short pulses of noise, the sound of a receipt being printed line by line
        for (let i = 0; i < steps; i++) { const s = t0 + (i / steps) * dur; g.gain.setValueAtTime(vol, s); g.gain.setValueAtTime(vol * 0.15, s + (dur / steps) * 0.55); }
        g.gain.setValueAtTime(0.0001, t0 + dur);
      } else {
        g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.01, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      }
      src.connect(f).connect(g).connect(a.destination); src.start(t0); src.stop(t0 + dur + 0.05);
    } catch {}
  }
  const sfx = {
    key: () => { noise({ dur: 0.03, vol: 0.05, freq: 3200, q: 2 }); tone(1650, 0.07, 'square', 0.012, 0.01); },
    insert: () => { noise({ dur: 0.22, vol: 0.025, freq: 1400, q: 0.8, sweep: 600 }); noise({ dur: 0.03, vol: 0.07, freq: 2600, q: 3, when: 0.2 }); },
    beep: () => tone(2050, 0.18, 'sine', 0.05),
    swish: () => noise({ dur: 0.28, vol: 0.035, freq: 500, q: 0.7, type: 'highpass', sweep: 4500 }),
    tear: () => { noise({ dur: 0.16, vol: 0.06, freq: 2400, q: 0.6, type: 'highpass', sweep: 6000 }); },
    printer: dur => noise({ dur, vol: 0.03, freq: 1800, q: 1.4, steps: Math.round(dur * 34) }),
    clink: () => { const f = 2600 + Math.random() * 1600; tone(f, 0.16, 'triangle', 0.022); tone(f * 1.89, 0.1, 'sine', 0.014); tone(f * 2.76, 0.06, 'sine', 0.008); },
    chime: () => { tone(988, 0.25, 'sine', 0.032); tone(1318, 0.42, 'sine', 0.028, 0.11); },
    // a wallet folding shut: a soft leather thud
    thump: () => { tone(92, 0.16, 'sine', 0.07); noise({ dur: 0.09, vol: 0.05, freq: 380, q: 0.7, type: 'lowpass' }); },
    // the APPROVED stamp landing on the paper
    stamp: () => { tone(140, 0.12, 'sine', 0.08); noise({ dur: 0.06, vol: 0.07, freq: 900, q: 0.8, type: 'lowpass' }); tone(1760, 0.2, 'sine', 0.02, 0.09); }
  };

  // ---------- textures ----------
  function drawScreen(g, w, h, d) {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0e1524'); bg.addColorStop(1, '#070a12');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      const x = w / 2 - 105 + i * 70, on = i < d.leds;
      g.beginPath(); g.arc(x, 34, 13, 0, Math.PI * 2);
      g.fillStyle = on ? '#3dff8e' : '#1c2533'; g.shadowColor = on ? '#3dff8e' : 'transparent'; g.shadowBlur = on ? 22 : 0; g.fill();
    }
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(24, 64, w - 48, 2);
    g.font = '600 22px system-ui, sans-serif'; g.fillStyle = '#7f8aa6'; g.textAlign = 'left';
    g.fillText('MONEY VAULT PAY', 26, 98);
    g.textAlign = 'right'; g.fillText(d.clock, w - 26, 98);
    g.textAlign = 'center';
    if (d.phase === 'approved') {
      const k = E.back(clamp01(d.since / 0.35));
      g.fillStyle = '#1fd17a'; g.beginPath(); g.arc(w / 2, 230, 74 * k, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#06210f'; g.lineWidth = 16; g.lineCap = 'round'; g.lineJoin = 'round';
      const c = clamp01((d.since - 0.12) / 0.25);
      g.beginPath(); g.moveTo(w / 2 - 34, 232);
      if (c > 0) g.lineTo(w / 2 - 34 + 26 * Math.min(1, c * 2), 232 + 26 * Math.min(1, c * 2));
      if (c > 0.5) g.lineTo(w / 2 - 8 + 46 * (c - 0.5) * 2, 258 - 52 * (c - 0.5) * 2);
      g.stroke();
      g.fillStyle = '#3dff8e'; g.font = '700 40px system-ui, sans-serif'; g.fillText('Paiement accepté', w / 2, 360);
      g.fillStyle = '#ffffff'; fitText(g, d.amount, w - 60, 54, 700); g.fillText(d.amount, w / 2, 430);
      g.fillStyle = '#7f8aa6'; g.font = '500 24px system-ui, sans-serif'; g.fillText(d.mode === 'tap' ? 'Sans contact' : 'Retirez votre carte', w / 2, 478);
      return;
    }
    g.fillStyle = '#8f9bb8'; g.font = '600 28px system-ui, sans-serif'; g.fillText('PAIEMENT', w / 2, 158);
    g.fillStyle = '#ffffff'; fitText(g, d.amount, w - 60, 76, 800); g.fillText(d.amount, w / 2, 240);
    if (d.phase === 'present') {
      const k = 0.55 + 0.45 * Math.sin(d.t * 5);
      g.strokeStyle = `rgba(61,255,142,${0.35 + 0.65 * k})`; g.lineWidth = 7; g.lineCap = 'round';
      for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(w / 2 - 34, 360, 18 + i * 18, -0.75, 0.75); g.stroke(); }
      g.fillStyle = '#c9d3ea'; g.font = '500 25px system-ui, sans-serif';
      g.fillText('Présentez ou insérez la carte', w / 2, 452);
    } else if (d.phase === 'reading') {
      g.fillStyle = '#c9d3ea'; g.font = '500 27px system-ui, sans-serif'; g.fillText('Lecture de la carte…', w / 2, 352);
      g.fillStyle = '#1c2533'; g.fillRect(96, 396, w - 192, 10);
      g.fillStyle = '#3dff8e'; g.fillRect(96, 396, (w - 192) * Math.min(1, d.p), 10);
    } else if (d.phase === 'pin') {
      g.fillStyle = '#c9d3ea'; g.font = '600 27px system-ui, sans-serif'; g.fillText('Code confidentiel', w / 2, 320);
      for (let i = 0; i < 4; i++) {
        const x = w / 2 - 96 + i * 64;
        rrPath(g, x - 24, 352, 48, 56, 10); g.fillStyle = i < d.pin ? '#22304a' : '#141c2b'; g.fill();
        if (i < d.pin) { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, 380, 9, 0, Math.PI * 2); g.fill(); }
      }
      g.fillStyle = '#7f8aa6'; g.font = '500 22px system-ui, sans-serif';
      g.fillText(d.pin >= 4 ? 'Validez avec la touche verte' : 'Saisissez votre code', w / 2, 462);
    } else if (d.phase === 'processing') {
      g.strokeStyle = '#1c2533'; g.lineWidth = 10; g.beginPath(); g.arc(w / 2, 360, 40, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = '#3dff8e'; g.lineCap = 'round'; g.beginPath(); g.arc(w / 2, 360, 40, d.t * 7, d.t * 7 + 1.7); g.stroke();
      g.fillStyle = '#c9d3ea'; g.font = '500 26px system-ui, sans-serif'; g.fillText('Autorisation en cours', w / 2, 452);
    }
  }
  function fitText(g, text, maxW, size, weight) {
    let s = size;
    do { g.font = `${weight} ${s}px system-ui, sans-serif`; s -= 2; } while (g.measureText(text).width > maxW && s > 20);
  }

  // The printed receipt carries the real transaction: what it was, its category, the reason you
  // typed, the account and the date you picked. Long values are cut to fit the paper.
  function drawReceipt(g, w, h, d) {
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#f7f5ef'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2200; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.025})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    const ink = '#262626', mono = s => `${s}px "Courier New", Courier, monospace`;
    let y = 70;
    const cut = (txt, maxW) => { let s = txt; while (s.length > 1 && g.measureText(s).width > maxW) s = s.slice(0, -2) + '…'; return s; };
    const center = (txt, size, bold) => { g.font = (bold ? 'bold ' : '') + mono(size); g.textAlign = 'center'; g.fillStyle = ink; g.fillText(cut(txt, w - 60), w / 2, y); y += size * 1.35; };
    const row = (l, r, size = 26, bold) => {
      g.font = (bold ? 'bold ' : '') + mono(size); g.fillStyle = ink; g.textAlign = 'left'; g.fillText(l, 34, y);
      g.textAlign = 'right'; g.fillText(cut(r, w - 68 - g.measureText(l).width - 24), w - 34, y); y += size * 1.45;
    };
    const dash = () => { g.fillStyle = ink; for (let x = 30; x < w - 30; x += 18) g.fillRect(x, y - 16, 10, 3); y += 26; };
    center('MONEY VAULT', 44, true);
    center((d.title || 'PAYMENT').toUpperCase(), 28, false);
    center(d.dateLine, 24, false);
    y += 8; dash();
    center('CUSTOMER COPY', 28, true);
    y += 6;
    (d.lines || []).forEach(([l, v]) => row(l.toUpperCase(), String(v || '-').toUpperCase()));
    if (d.auth) row('AUTH', d.auth);
    dash();
    row('AMOUNT', d.amount, 30, true);
    dash();
    center(d.status || 'APPROVED', 26, true);
    y += 10;
    center('KEEP THIS RECEIPT', 24, false);
    center('THANK YOU', 24, false);
    y += 16;
    g.fillStyle = ink;
    for (let x = 60; x < w - 60;) { const bw = 2 + Math.floor(Math.random() * 6); if (Math.random() > 0.35) g.fillRect(x, y, bw, 96); x += bw + 2 + Math.floor(Math.random() * 4); }
    // the torn edge at the top of a receipt that was ripped off the roll
    g.fillStyle = 'rgba(0,0,0,0)';
    g.globalCompositeOperation = 'destination-out';
    g.beginPath(); g.moveTo(0, 0);
    for (let x = 0; x <= w; x += 12) g.lineTo(x, 4 + Math.random() * 9);
    g.lineTo(w, 0); g.closePath(); g.fill();
    g.globalCompositeOperation = 'source-over';
  }

  function drawCard(g, w, h, d) {
    g.clearRect(0, 0, w, h);
    rrPath(g, 0, 0, w, h, 44); g.save(); g.clip();
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0f1b2d'); bg.addColorStop(0.55, '#11383c'); bg.addColorStop(1, '#0a2740');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(80,255,200,.10)'; g.lineWidth = 2;
    for (let i = 0; i < 26; i++) { g.beginPath(); for (let x = 0; x <= w; x += 16) g.lineTo(x, 120 + i * 22 + Math.sin(x / 90 + i * 0.6) * 26); g.stroke(); }
    const sheen = g.createLinearGradient(0, h, w, 0);
    sheen.addColorStop(0.35, 'rgba(255,255,255,0)'); sheen.addColorStop(0.5, 'rgba(160,255,230,.16)'); sheen.addColorStop(0.65, 'rgba(255,255,255,0)');
    g.fillStyle = sheen; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.font = 'bold 46px system-ui, sans-serif'; g.textAlign = 'left';
    g.fillText((d.account || 'BANK').toUpperCase().slice(0, 20), 64, 92);
    g.font = '600 28px system-ui, sans-serif'; g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText('DEBIT', w - 60, 92);
    const cg = g.createLinearGradient(110, 230, 260, 340); cg.addColorStop(0, '#f3d27a'); cg.addColorStop(0.5, '#c99a3a'); cg.addColorStop(1, '#f0cd74');
    rrPath(g, 110, 232, 150, 114, 20); g.fillStyle = cg; g.fill();
    g.strokeStyle = 'rgba(90,60,10,.55)'; g.lineWidth = 3;
    [[110, 270, 185, 270], [110, 308, 185, 308], [185, 232, 185, 346], [185, 289, 260, 289], [222, 232, 222, 270], [222, 308, 222, 346]].forEach(([a, b, c2, d2]) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c2, d2); g.stroke(); });
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 6; g.lineCap = 'round';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(300, 289, 14 + i * 13, -0.8, 0.8); g.stroke(); }
    g.fillStyle = '#e8ecf2'; g.font = 'bold 58px "Courier New", Courier, monospace'; g.textAlign = 'left';
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowOffsetY = 3; g.shadowBlur = 2;
    // the hidden digits are drawn as round dots, not the "•" character: Courier has no such glyph,
    // and looking for one in the other fonts took the browser 1.8 s, at the start of every card scene
    const cw = g.measureText('0').width;
    for (let grp = 0; grp < 3; grp++) for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(66 + (grp * 6 + k + 0.5) * cw, 470 - 19, 7.5, 0, Math.PI * 2); g.fill(); }
    g.fillText('4821', 66 + 18 * cw, 470);
    g.font = 'bold 24px "Courier New", Courier, monospace'; g.fillText('VALID THRU  12/29', 420, 528);
    g.font = 'bold 40px "Courier New", Courier, monospace'; g.fillText('MONEY VAULT', 66, 592);
    g.shadowBlur = 0; g.shadowOffsetY = 0;
    rrPath(g, w - 190, h - 140, 128, 86, 18); g.fillStyle = 'rgba(255,255,255,.14)'; g.fill();
    g.fillStyle = '#ffffff'; g.font = 'bold 44px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('MV', w - 126, h - 82);
    g.restore();
  }
  function drawCardBack(g, w, h) {
    rrPath(g, 0, 0, w, h, 44); g.save(); g.clip();
    g.fillStyle = '#0d1a28'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#050505'; g.fillRect(0, 70, w, 120);
    g.fillStyle = '#e9e6dc'; g.fillRect(60, 250, 560, 80);
    g.fillStyle = '#9aa4b2'; g.font = '22px system-ui, sans-serif'; g.fillText('AUTHORIZED SIGNATURE', 64, 360);
    g.restore();
  }

  // ---------- Moroccan cash: the exact notes and coins for an amount ----------
  // Notes 200, 100, 50, 20 DH; coins 10, 5, 1 and 0.5 DH. Greedy is exact for this set, and it is
  // how a person pays: biggest first. What is left under 0.5 DH (centimes) has no piece here.
  const NOTE_VALUES = [200, 100, 50, 20], COIN_VALUES = [10, 5, 1, 0.5];
  function breakdown(amount) {
    let c = Math.round(Math.abs(amount) * 100);
    const parts = [];
    for (const v of NOTE_VALUES.concat(COIN_VALUES)) {
      const n = Math.floor(c / Math.round(v * 100));
      if (n) parts.push({ v, n, coin: v < 20 });
      c -= n * Math.round(v * 100);
    }
    return { parts, rest: c / 100 };
  }
  const dhLabel = v => (v === 0.5 ? '0.50' : String(v));
  function breakdownText(bd) {
    const s = bd.parts.map(p => `${p.n} × ${dhLabel(p.v)}`).join(' + ');
    return (s || '0') + ' DH' + (bd.rest ? ` + ${bd.rest.toFixed(2)} in centimes` : '');
  }
  // Which pieces get drawn: every coin, every note, except that a long run of 200s is capped so the
  // tray never overflows (the chips under the caption still give the exact count).
  const NOTE_POOL = 10;
  function cashPlan(amount) {
    const bd = breakdown(amount);
    const notesBd = bd.parts.filter(p => !p.coin), coinsBd = bd.parts.filter(p => p.coin);
    const others = notesBd.filter(p => p.v !== 200).reduce((s, p) => s + p.n, 0);
    const noteItems = [], coinItems = [];
    notesBd.forEach((p, j) => { const shown = p.v === 200 ? Math.min(p.n, NOTE_POOL - others) : p.n; for (let k = 0; k < shown; k++) noteItems.push({ v: p.v, pile: j, k }); });
    coinsBd.forEach(p => { for (let k = 0; k < p.n; k++) coinItems.push({ v: p.v }); });
    return { bd, noteItems, coinItems };
  }

  // Stylised notes (clearly not real currency): colour, guilloche, an abstract rosette and the value.
  // Colours follow the real series: 200 blue, 100 brown, 50 green, 20 violet.
  const NOTE_COLORS = { 200: ['#1f5f96', '#9cc9ee', '#0e3355'], 100: ['#9a5a22', '#f2c793', '#5a3210'], 50: ['#2f7a45', '#b9e6c4', '#174226'], 20: ['#6a3f93', '#d5bdf0', '#371c55'] };
  // The notes are fictional ("Money Vault · demo note"), drawn like real banknotes: a tinted paper
  // with fibres, fine engraved line work (guilloche) with its moire, a spirograph rosette, a border
  // of microtext, a soft watermark with a monogram, a windowed security thread, a foil patch, red
  // serial numbers and engraved figures. Everything is laid out on a 1000 x 500 grid and scaled
  // to the canvas, so a phone can use a smaller texture with the same look.
  const NOTE_WORDS = { 200: 'TWO HUNDRED DIRHAMS', 100: 'ONE HUNDRED DIRHAMS', 50: 'FIFTY DIRHAMS', 20: 'TWENTY DIRHAMS' };
  const NOTE_SERIAL = { 200: 'MV 0418273', 100: 'MV 1730592', 50: 'MV 2265104', 20: 'MV 3091846' };
  // where the shiny parts sit (shared by the picture and its shine map)
  const NOTE_FOIL = { x: 880, y: 330, rx: 40, ry: 52 }, NOTE_THREAD = 610;
  function drawNote(g, w, h, value) {
    const [base, light, dark] = NOTE_COLORS[value];
    const k = w / 1000;
    g.save(); g.scale(k, k);
    const W = 1000, H = 500;
    // paper: the light tint in the middle, the strong colour toward the ends
    const bg = g.createLinearGradient(0, 0, W, 0);
    bg.addColorStop(0, base); bg.addColorStop(0.3, light); bg.addColorStop(0.62, light); bg.addColorStop(1, base);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // paper fibres: short random hairs, a few tinted
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * W, y = Math.random() * H, a = Math.random() * Math.PI, l = 4 + Math.random() * 9;
      g.strokeStyle = i % 9 === 0 ? 'rgba(200,40,60,.18)' : i % 7 === 0 ? 'rgba(40,80,200,.16)' : 'rgba(255,255,255,.22)';
      g.lineWidth = 0.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    // guilloche: two crossing sets of fine waves (their moire is what engraving looks like)
    g.lineWidth = 0.7;
    for (let set = 0; set < 2; set++) {
      g.strokeStyle = set ? 'rgba(255,255,255,.28)' : `${dark}2e`;
      for (let i = -4; i < 78; i++) {
        g.beginPath();
        for (let x = 0; x <= W; x += 6) {
          const y = i * 6.6 + (set ? Math.cos(x / 27 + i * 0.21) : Math.sin(x / 23 + i * 0.3)) * 6 + Math.sin(x / 71 + i * 0.05) * 4;
          x ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      }
    }
    // frame: a strong outer line, a fine inner one, and microtext running between them
    g.strokeStyle = dark; g.lineWidth = 5; rrPath(g, 14, 14, W - 28, H - 28, 16); g.stroke();
    g.lineWidth = 1.2; rrPath(g, 30, 30, W - 60, H - 60, 10); g.stroke();
    g.fillStyle = dark; g.font = '700 8.5px system-ui, sans-serif'; g.textBaseline = 'middle';
    const micro = 'MONEY VAULT · '.repeat(40);
    g.fillText(micro, 34, 22, W - 68); g.fillText(micro, 34, H - 22, W - 68);
    g.save(); g.translate(22, H - 34); g.rotate(-Math.PI / 2); g.fillText(micro, 0, 0, H - 68); g.restore();
    g.save(); g.translate(W - 22, 34); g.rotate(Math.PI / 2); g.fillText(micro, 0, 0, H - 68); g.restore();
    // corner rosettes
    const mini = (cx, cy, r) => {
      g.lineWidth = 0.8; g.strokeStyle = dark;
      for (let j = 0; j < 12; j++) { const a = (j / 12) * Math.PI * 2; g.beginPath(); g.ellipse(cx + Math.cos(a) * r * 0.45, cy + Math.sin(a) * r * 0.45, r * 0.55, r * 0.2, a, 0, Math.PI * 2); g.stroke(); }
    };
    [[62, 62], [W - 62, H - 62]].forEach(([x, y]) => mini(x, y, 22));
    // the big rosette: spirograph curves in three layers
    const cx = 270, cy = 262, R0 = 168;
    // a tinted disc under it, so the emblem reads from afar
    const radial = g.createRadialGradient(cx, cy, 6, cx, cy, R0 * 0.72);
    radial.addColorStop(0, light); radial.addColorStop(0.55, `${base}55`); radial.addColorStop(1, `${base}00`);
    g.fillStyle = radial; g.beginPath(); g.arc(cx, cy, R0 * 0.72, 0, Math.PI * 2); g.fill();
    [[0.62, 0.18, 0.7, dark, 2.4], [0.55, 0.23, 0.52, base, 1.9], [0.4, 0.13, 0.9, 'rgba(255,255,255,.85)', 1.5]].forEach(([Rr, r, d, col, lw]) => {
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
      const turns = Math.round(1 / r) * 2;
      for (let i = 0; i <= 2400; i++) {
        const t = (i / 2400) * Math.PI * 2 * turns, q = (Rr - r) / r;
        const x = cx + R0 * ((Rr - r) * Math.cos(t) + r * d * Math.cos(q * t));
        const y = cy + R0 * ((Rr - r) * Math.sin(t) - r * d * Math.sin(q * t));
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    });
    g.fillStyle = dark; g.beginPath(); g.arc(cx, cy, 7, 0, Math.PI * 2); g.fill();
    // watermark: a soft lighter oval with a faint embossed monogram (where real notes have a portrait)
    const wx = 780, wy = 250;
    const wm = g.createRadialGradient(wx, wy, 8, wx, wy, 110);
    wm.addColorStop(0, 'rgba(255,255,255,.62)'); wm.addColorStop(0.65, 'rgba(255,255,255,.3)'); wm.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = wm; g.beginPath(); g.ellipse(wx, wy, 92, 118, 0, 0, Math.PI * 2); g.fill();
    g.font = 'bold 86px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,.45)'; g.fillText('MV', wx - 2, wy - 2);
    g.fillStyle = `${dark}24`; g.fillText('MV', wx + 2, wy + 2);
    // windowed security thread: metal dashes, each with a tiny "MV"
    for (let y = 40; y < H - 40; y += 46) {
      const tg = g.createLinearGradient(NOTE_THREAD - 6, 0, NOTE_THREAD + 6, 0);
      tg.addColorStop(0, '#6f757d'); tg.addColorStop(0.5, '#eef2f6'); tg.addColorStop(1, '#5d636b');
      g.fillStyle = tg; g.fillRect(NOTE_THREAD - 6, y, 12, 26);
      g.save(); g.translate(NOTE_THREAD, y + 13); g.rotate(-Math.PI / 2); g.fillStyle = 'rgba(40,44,50,.8)'; g.font = '700 7px system-ui, sans-serif'; g.fillText('MV', 0, 0); g.restore();
    }
    // foil patch: a rainbow oval with fine rings (its shine map makes it really glint)
    const F = NOTE_FOIL;
    const fg = g.createLinearGradient(F.x - F.rx, F.y - F.ry, F.x + F.rx, F.y + F.ry);
    ['#f7d36b', '#9ef0d0', '#8fb6ff', '#e8a3ff', '#ffd08a'].forEach((c, i, a) => fg.addColorStop(i / (a.length - 1), c));
    g.fillStyle = fg; g.beginPath(); g.ellipse(F.x, F.y, F.rx, F.ry, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 0.8;
    for (let r = 6; r < F.ry; r += 6) { g.beginPath(); g.ellipse(F.x, F.y, r * F.rx / F.ry, r, 0, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = 'rgba(60,40,10,.55)'; g.font = 'bold 30px Georgia, "Times New Roman", serif'; g.fillText(String(value), F.x, F.y + 2);
    // figures: engraved look (a light edge above, the dark ink)
    const engrave = (txt, x, y, size, align) => {
      g.font = `bold ${size}px Georgia, "Times New Roman", serif`; g.textAlign = align; g.textBaseline = 'alphabetic';
      g.fillStyle = 'rgba(255,255,255,.6)'; g.fillText(txt, x - 2, y - 2);
      g.fillStyle = dark; g.fillText(txt, x, y);
    };
    engrave(String(value), W - 58, 140, 112, 'right');
    engrave(String(value), 56, H - 50, 80, 'left');
    g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = dark;
    g.font = '800 23px system-ui, sans-serif'; g.fillText('MONEY VAULT', 52, 72);
    g.font = '600 12.5px system-ui, sans-serif'; g.fillText('DEMO NOTE · NOT LEGAL TENDER', 52, 92);
    g.font = '800 30px system-ui, sans-serif'; g.textAlign = 'right'; g.fillText('DIRHAMS', W - 60, H - 72);
    g.font = '700 13px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(NOTE_WORDS[value], 470, H - 44);
    // serial numbers, in red, top left and bottom right
    g.fillStyle = '#b3261e'; g.font = 'bold 21px "Courier New", Courier, monospace';
    g.textAlign = 'left'; g.fillText(NOTE_SERIAL[value], 168, 130);
    g.textAlign = 'right'; g.fillText(NOTE_SERIAL[value], W - 168, H - 106);
    // a slight darkening toward the edges, as on handled paper
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.4, W / 2, H / 2, W * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.14)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    g.restore();
  }
  // The shine map of a note (green = roughness, blue = metal): matte paper, but the foil patch
  // and the thread's windows are glossy and a little metallic, so they catch the light when the
  // note moves (fully metal would look dark in this dim scene).
  function drawNoteShine(g, w, h) {
    const k = w / 1000;
    g.save(); g.scale(k, k);
    g.fillStyle = 'rgb(0,214,0)'; g.fillRect(0, 0, 1000, 500);
    g.fillStyle = 'rgb(0,40,60)'; g.beginPath(); g.ellipse(NOTE_FOIL.x, NOTE_FOIL.y, NOTE_FOIL.rx, NOTE_FOIL.ry, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgb(0,55,90)'; for (let y = 40; y < 460; y += 46) g.fillRect(NOTE_THREAD - 6, y, 12, 26);
    g.restore();
  }
  function coinBump(label) {
    return canvasTex(256, 256, (g, w) => {
      g.fillStyle = '#808080'; g.fillRect(0, 0, w, w);
      g.translate(w / 2, w / 2);
      g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.beginPath(); g.arc(0, 0, 120, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = '#b4b4b4'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 96, 0, Math.PI * 2); g.stroke();
      for (let i = 0; i < 48; i++) { g.save(); g.rotate((i / 48) * Math.PI * 2); g.fillStyle = '#e6e6e6'; g.beginPath(); g.arc(0, -107, 3.4, 0, Math.PI * 2); g.fill(); g.restore(); }
      // a five-point star above the value
      g.fillStyle = '#f2f2f2'; g.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 6 : 14; g.lineTo(Math.cos(a) * r, -70 + Math.sin(a) * r); }
      g.closePath(); g.fill();
      g.fillStyle = '#ffffff'; g.font = `bold ${label.length > 1 ? 80 : 92}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 0, -6);
      g.font = 'bold 26px system-ui, sans-serif'; g.fillText('DH', 0, 62);
    }).tex;
  }
  // Black "Nero Marquina" marble: dark base, soft cloudy depth, a few bold flowing white veins
  // that branch, plus faint hairlines. Drawn once, large, never tiled (see buildCounter).
  // Drawn as if 2048 pixels wide, whatever the real size: on a smaller canvas everything is scaled
  // down (blur included), so the stone looks the same, only with less detail.
  function drawMarble(g, w0, h0) {
    const k = w0 / 2048, w = 2048, h = 2048 * h0 / w0;
    g.scale(k, k);
    g.fillStyle = '#17191e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 120 + Math.random() * 420;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${40 + Math.random() * 22},${42 + Math.random() * 22},${50 + Math.random() * 24},.45)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    // one vein: a slowly turning line that runs mostly in one direction and sometimes branches;
    // it simply stops at the canvas edge (no wrapping, so no stray straight lines)
    // Each vein is drawn twice: a wide, faint, blurred halo (the mineral bleeding into the stone)
    // and a thin brighter core whose width breathes along its length.
    const vein = (x0, y0, a, steps, width, alpha, depth) => {
      const pts = [[x0, y0]];
      let x = x0, y = y0, turn = 0;
      for (let i = 0; i < steps; i++) {
        turn += (Math.random() - 0.5) * 0.035; turn *= 0.96; a += turn;
        x += Math.cos(a) * 8; y += Math.sin(a) * 8;
        if (x < 0 || y < 0 || x > w || y > h) break;
        pts.push([x, y]);
        if (depth < 1 && Math.random() < 0.008) vein(x, y, a + (Math.random() < 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.5), steps * 0.35, width * 0.6, alpha * 0.75, depth + 1);
      }
      if (pts.length < 3) return;
      g.shadowColor = 'rgba(210,215,225,.6)'; g.shadowBlur = 14 * k;
      g.strokeStyle = `rgba(200,205,215,${alpha * 0.22})`; g.lineWidth = width * 6;
      g.beginPath(); pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py))); g.stroke();
      g.shadowBlur = 3 * k;
      for (let i = 1; i < pts.length; i++) {
        g.strokeStyle = `rgba(236,238,244,${alpha})`;
        g.lineWidth = Math.max(0.4, width * (0.55 + 0.45 * Math.sin(i * 0.09 + x0)));
        g.beginPath(); g.moveTo(pts[i - 1][0], pts[i - 1][1]); g.lineTo(pts[i][0], pts[i][1]); g.stroke();
      }
    };
    const flow = Math.random() * Math.PI;
    for (let v = 0; v < 5; v++) vein(Math.random() * w, Math.random() * h, flow + (Math.random() - 0.5) * 0.5, 320 + Math.random() * 220, 1.4 + Math.random() * 1.6, 0.42 + Math.random() * 0.3, 0);
    for (let v = 0; v < 18; v++) vein(Math.random() * w, Math.random() * h, flow + (Math.random() - 0.5) * 1.0, 90 + Math.random() * 160, 0.6 + Math.random() * 0.5, 0.1 + Math.random() * 0.12, 1);
    g.shadowBlur = 0;
    // fine sparkle: as many grains per area at any size, in 8 shades made once (not a new colour
    // string for each of thousands of grains)
    const shades = Array.from({ length: 8 }, (_, i) => `rgba(255,255,255,${((i + 0.5) / 8 * 0.03).toFixed(4)})`);
    for (const sh of shades) { g.fillStyle = sh; for (let i = 0; i < 30000 * k * k / 8; i++) g.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
  }

  // ---------- models ----------
  function buildCounter() {
    // One big marble texture, not tiled: in r128 the alpha mask shares the colour map's UV
    // repeat, so tiling the marble would also tile (and break) the edge fade below.
    // 2048 on a big screen with plenty of memory; 1024 elsewhere (a phone never shows more, and it
    // is four times less to draw and to send to the graphics chip)
    const big = (navigator.deviceMemory || 8) >= 8 && Math.min(window.screen.width, window.screen.height) >= 700;   // window.: "screen" here is the terminal's display
    const mt = canvasTex(big ? 2048 : 1024, big ? 2048 : 1024, drawMarble);
    // the counter melts into the darkness at its edges, so it never looks like a floating slab
    const fade = canvasTex(256, 256, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, w * 0.12, w / 2, w / 2, w / 2);
      gr.addColorStop(0, '#fff'); gr.addColorStop(0.55, '#bbb'); gr.addColorStop(1, '#000');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    });
    fade.tex.encoding = THREE.LinearEncoding;
    counter = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshPhysicalMaterial({
      map: mt.tex, alphaMap: fade.tex, transparent: true, depthWrite: true,
      roughness: 0.32, metalness: 0.0, clearcoat: 0.55, clearcoatRoughness: 0.32, envMapIntensity: 0.8
    }));
    counter.rotation.x = -Math.PI / 2; counter.position.y = -0.031; counter.receiveShadow = true; counter.renderOrder = -1;
    stage.add(counter);
  }

  function buildTPE() {
    tpe = new THREE.Group();
    const F = 0.95, B = -0.95, hF = 0.14, hB = 0.4, W = 0.78;
    const body = new THREE.ExtrudeGeometry(roundedPoly([[F, 0], [F, hF], [B, hB], [B, 0]], 0.06), { depth: W, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 5, curveSegments: 12 });
    body.rotateY(-Math.PI / 2); body.translate(W / 2, 0, 0);
    const plastic = new THREE.MeshPhysicalMaterial({ color: 0x060709, roughness: 0.42, metalness: 0.05, clearcoat: 0.5, clearcoatRoughness: 0.35, envMapIntensity: 0.45 });
    const bodyM = new THREE.Mesh(body, plastic); bodyM.castShadow = true; bodyM.receiveShadow = true;
    tpe.add(bodyM);
    const trim = new THREE.ExtrudeGeometry(roundRect(1.92, 0.024, 0.01), { depth: W + 0.07, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
    trim.rotateY(-Math.PI / 2); trim.translate((W + 0.07) / 2, 0.062, 0);
    tpe.add(new THREE.Mesh(trim, new THREE.MeshStandardMaterial({ color: 0xd6dbe2, metalness: 1, roughness: 0.22 })));
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.02, 0.05), new THREE.MeshStandardMaterial({ color: 0x020203, roughness: 0.9 }));
    slot.position.set(0, 0.1, F + 0.012); tpe.add(slot);
    tpe.userData.slot = V3(0, 0.1, F + 0.035);

    const slope = Math.atan2(hB - hF, F - B);
    top = new THREE.Group();
    top.position.set(0, hF + (F / (F - B)) * (hB - hF) + 0.032, 0);
    top.rotation.x = slope;
    tpe.add(top);
    tpe.userData.slope = slope;

    const bezel = new THREE.Mesh(flatSlab(0.7, 0.74, 0.05, 0.008, 0.004), new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }));
    bezel.position.set(0, 0, -0.47); top.add(bezel);
    screen = canvasTex(512, 512, () => {});
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ map: screen.tex, toneMapped: false }));
    scr.rotation.x = -Math.PI / 2; scr.position.set(0, 0.0135, -0.47); top.add(scr);
    top.userData.screenCenter = V3(0, 0.014, -0.47);
    // the screen actually lights its surroundings: cool blue while working, green on approval
    screenLight = new THREE.PointLight(0x6fa8ff, 0.35, 1.6, 2);
    screenLight.position.set(0, 0.18, -0.4); roamLight(screenLight, top);
    const glowTex = canvasTex(128, 128, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
    glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex.tex, color: 0x3dff8e, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));   // no depth test: up close the billboard would cut into the screen
    glow.position.set(0, 0.06, -0.47); glow.scale.setScalar(1.2); glow.renderOrder = 10; top.add(glow);

    const keyGeo = new THREE.ExtrudeGeometry(roundRect(0.19, 0.105, 0.03), { depth: 0.022, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3 });
    keyGeo.rotateX(-Math.PI / 2);
    const keyM = new THREE.MeshPhysicalMaterial({ color: 0x111317, roughness: 0.5, clearcoat: 0.3, envMapIntensity: 0.32 });
    const fnM = [0xc21f1f, 0xd9a114, 0x13994a].map(c => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.42, clearcoat: 0.3, envMapIntensity: 0.4 }));
    const labels = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['*', '0', '#'], ['X', '<', 'OK']];
    // labels are printed on each key's own top face, so they move with the key when it is pressed
    const labelTex = {};
    labels.flat().forEach(l => {
      labelTex[l] = canvasTex(96, 64, (g, w, h) => {
        g.clearRect(0, 0, w, h); g.fillStyle = '#eef1f6'; g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.lineCap = 'round';
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 40px system-ui, sans-serif';
        if (l === 'X') { g.beginPath(); g.moveTo(36, 20); g.lineTo(60, 44); g.moveTo(60, 20); g.lineTo(36, 44); g.stroke(); }
        else if (l === '<') { g.beginPath(); g.moveTo(58, 20); g.lineTo(38, 32); g.lineTo(58, 44); g.stroke(); }
        else if (l === 'OK') { g.beginPath(); g.arc(48, 32, 12, 0, Math.PI * 2); g.stroke(); }
        else g.fillText(l, w / 2, h / 2 + 2);
      });
    });
    labels.forEach((rowL, ri) => rowL.forEach((l, ci) => {
      const k = new THREE.Group();
      const body = new THREE.Mesh(keyGeo, ri === 4 ? fnM[ci] : keyM); body.castShadow = true;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.1), new THREE.MeshBasicMaterial({ map: labelTex[l].tex, transparent: true }));
      face.rotation.x = -Math.PI / 2; face.position.y = 0.0315;
      k.add(body, face);
      k.position.set((ci - 1) * 0.225, 0, 0.1 + ri * 0.145);
      top.add(k);
      keys[l] = k;
    }));
    const brand = canvasTex(256, 48, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(200,210,225,.55)'; g.font = '600 26px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText('MONEY VAULT', w / 2, 33); });
    const brandM = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.064), new THREE.MeshBasicMaterial({ map: brand.tex, transparent: true }));
    brandM.rotation.x = -Math.PI / 2; brandM.position.set(0, 0.002, -0.06); top.add(brandM);
    const pslot = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.012, 0.03), new THREE.MeshStandardMaterial({ color: 0x020203, roughness: 0.9 }));
    pslot.position.set(0, 0.0, -0.885); top.add(pslot);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((PAPER_N + 1) * 2 * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((PAPER_N + 1) * 2 * 2), 2));
    const idx = [];
    for (let j = 0; j < PAPER_N; j++) { const a = j * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
    geo.setIndex(idx);
    paper = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide, transparent: true, alphaTest: 0.5 }));
    paper.castShadow = true;
    paper.userData.tex = canvasTex(512, 1372, () => {});
    paper.material.map = paper.userData.tex.tex;
    top.add(paper);
    stage.add(tpe);
  }

  // Lay the receipt strip out along its printing curve: up out of the slot, curling back.
  function setPaper(L, t) {
    const pos = paper.geometry.attributes.position, uv = paper.geometry.attributes.uv;
    const ds = L / PAPER_N;
    let y = 0.004, z = -0.885;
    for (let j = 0; j <= PAPER_N; j++) {
      const s = j * ds;
      for (let side = 0; side < 2; side++) {
        const i = j * 2 + side;
        pos.setXYZ(i, side ? PAPER_W / 2 : -PAPER_W / 2, y, z);
        uv.setXY(i, side, 1 - (L - s) / LMAX);
      }
      const th = 0.22 + 1.05 * s + 0.05 * Math.sin(s * 7 - t * 3) * s;
      y += Math.cos(th) * ds; z -= Math.sin(th) * ds;
    }
    pos.needsUpdate = true; uv.needsUpdate = true;
    paper.geometry.computeVertexNormals();
    paper.visible = L > 0.004;
  }
  // After the tear: blend every vertex from where it hung to where it lies on the counter,
  // arcing up and fluttering on the way, like a receipt dropped from the hand.
  function paperDrop(k, t) {
    const u = paper.userData, pos = paper.geometry.attributes.position;
    const arc = Math.sin(Math.PI * Math.min(1, k * 1.05)) * 0.45, kk = E.inOut(k);
    for (let i = 0; i < pos.count; i++) {
      const fx = u.from[i * 3], fy = u.from[i * 3 + 1], fz = u.from[i * 3 + 2];
      const tx = u.to[i * 3], ty = u.to[i * 3 + 1], tz = u.to[i * 3 + 2];
      const j = Math.floor(i / 2), flutter = 0.05 * Math.sin(j * 0.25 + t * 13) * Math.sin(Math.PI * k);
      pos.setXYZ(i,
        fx + (tx - fx) * kk + u.up.x * (arc + flutter),
        fy + (ty - fy) * kk + u.up.y * (arc + flutter),
        fz + (tz - fz) * kk + u.up.z * (arc + flutter));
    }
    pos.needsUpdate = true; paper.geometry.computeVertexNormals();
  }
  function preparePaperDrop() {
    const pos = paper.geometry.attributes.position;
    paper.userData.from = Float32Array.from(pos.array);
    top.updateMatrix();
    const inv = top.matrix.clone().invert();
    const slope = tpe.userData.slope;
    paper.userData.up = V3(0, Math.cos(slope), -Math.sin(slope));
    // resting place on the counter: in front-right of the terminal, header away from you
    const c = V3(1.05, 0.006, 0.6), yaw = -0.38;
    const along = V3(Math.sin(yaw), 0, -Math.cos(yaw)), right = V3(Math.cos(yaw), 0, Math.sin(yaw));
    const to = new Float32Array(pos.array.length);
    for (let j = 0; j <= PAPER_N; j++) {
      const s = (j / PAPER_N) * LMAX, a = s - LMAX / 2;
      for (let side = 0; side < 2; side++) {
        const x = side ? PAPER_W / 2 : -PAPER_W / 2;
        const p = c.clone().add(along.clone().multiplyScalar(a)).add(right.clone().multiplyScalar(x));
        p.y += 0.035 * Math.pow(a / (LMAX / 2), 2) + 0.012 * Math.abs(x / (PAPER_W / 2));   // it keeps a bit of its roll curl
        p.applyMatrix4(inv);
        const i = j * 2 + side;
        to[i * 3] = p.x; to[i * 3 + 1] = p.y; to[i * 3 + 2] = p.z;
      }
    }
    paper.userData.to = to;
  }

  function buildCard() {
    card = new THREE.Group();
    const w = 0.9, h = 0.567;
    const body = new THREE.Mesh(flatSlab(w, h, 0.035, 0.006, 0.0025), new THREE.MeshPhysicalMaterial({ color: 0x0f2230, roughness: 0.35, clearcoat: 1 }));
    body.position.y = -0.0055; body.castShadow = true; card.add(body);
    card.userData.front = canvasTex(1024, 645, () => {});
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshPhysicalMaterial({ map: card.userData.front.tex, transparent: true, alphaTest: 0.5, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, metalness: 0.1 }));
    front.rotation.x = -Math.PI / 2; front.position.y = 0.0044; card.add(front);
    const backT = canvasTex(1024, 645, drawCardBack);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: backT.tex, transparent: true, alphaTest: 0.5, roughness: 0.5 }));
    back.rotation.x = Math.PI / 2; back.position.y = -0.0115; card.add(back);
    stage.add(card);
  }

  function buildTray() {
    tray = new THREE.Group();
    const leather = new THREE.MeshPhysicalMaterial({ color: 0x0b0908, roughness: 0.62, sheen: new THREE.Color(0x1a140f), clearcoat: 0.18, clearcoatRoughness: 0.5, envMapIntensity: 0.25 });
    const tGrain = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 1800; i++) { g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${Math.random() * 0.14})` : `rgba(255,255,255,${Math.random() * 0.06})`; g.beginPath(); g.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, Math.PI * 2); g.fill(); }
    }).tex;
    tGrain.wrapS = tGrain.wrapT = THREE.RepeatWrapping; tGrain.repeat.set(3, 2); tGrain.encoding = THREE.LinearEncoding;
    leather.bumpMap = tGrain; leather.bumpScale = 0.003;
    const base = new THREE.Mesh(flatSlab(2.3, 1.5, 0.14, 0.03, 0.02), leather); base.receiveShadow = true; base.castShadow = true;
    // a stitched line around the floor of the tray, and a small embossed mark
    const stitched = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.3), new THREE.MeshStandardMaterial({ map: canvasTex(1024, 634, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.save(); g.setLineDash([12, 8]); g.lineWidth = 3; g.strokeStyle = 'rgba(214,186,140,.55)'; rrPath(g, 22, 22, w - 44, h - 44, 44); g.stroke(); g.restore();
      g.font = '600 20px Georgia, "Times New Roman", serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(214,186,140,.4)';
      if ('letterSpacing' in g) g.letterSpacing = '8px';
      g.fillText('MONEY VAULT', w / 2, h - 46);
    }).tex, transparent: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }));
    stitched.rotation.x = -Math.PI / 2; stitched.position.y = 0.0515; stitched.receiveShadow = true;
    const ring = roundRect(2.3, 1.5, 0.14); ring.holes.push(roundRect(2.14, 1.34, 0.1));
    const rimG = new THREE.ExtrudeGeometry(ring, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 4, curveSegments: 10 });
    rimG.rotateX(-Math.PI / 2);
    const rim = new THREE.Mesh(rimG, leather); rim.castShadow = true; rim.receiveShadow = true;
    tray.add(base, rim, stitched);
    tray.userData.top = 0.052;
    stage.add(tray);
  }

  // one texture per denomination, shared; a note mesh changes value by swapping its map
  const noteTex = {}, noteShine = {};
  const bigScreen = () => (navigator.deviceMemory || 8) >= 8 && Math.min(window.screen.width, window.screen.height) >= 700;
  const noteMap = v => noteTex[v] || (noteTex[v] = canvasTex(bigScreen() ? 2400 : 1400, bigScreen() ? 1200 : 700, (g, w, h) => drawNote(g, w, h, v)).tex);
  const noteShineMap = v => noteShine[v] || (noteShine[v] = (() => { const t = canvasTex(512, 256, drawNoteShine).tex; t.encoding = THREE.LinearEncoding; return t; })());
  function setNote(m, v) { if (m.userData.v !== v) { m.userData.v = v; m.material.map = noteMap(v); } }
  function noteMesh(v) {
    const geo = new THREE.PlaneGeometry(1.2, 0.6, 32, 2); geo.rotateX(-Math.PI / 2);
    const shine = noteShineMap(0);   // the same layout for every value
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: noteMap(v), roughnessMap: shine, metalnessMap: shine, roughness: 1, metalness: 1, envMapIntensity: 0.9, side: THREE.DoubleSide }));
    m.castShadow = true; m.receiveShadow = true;
    m.userData.base = Float32Array.from(geo.attributes.position.array);
    m.userData.v = v;
    return m;
  }
  function buildNotes() {
    NOTE_VALUES.forEach(noteMap);
    for (let i = 0; i < NOTE_POOL; i++) { const m = noteMesh(200); notes.push(m); stage.add(m); }
    // the wad the notes are counted from: a held, slightly fanned stack that rests on the hand
    wad = new THREE.Group();
    [100, 200, 50, 100, 200].forEach((v, i) => {
      const m = noteMesh(v);
      m.position.set(i * 0.012, -0.012 * (i + 1), i * 0.008); m.rotation.y = (i - 2) * 0.03;
      wad.add(m); wadNotes.push(m);
    });
    stage.add(wad);
  }
  function bendNote(m, amp, phase, curl) {
    const p = m.geometry.attributes.position, b = m.userData.base;
    for (let i = 0; i < p.count; i++) {
      const x = b[i * 3], z = b[i * 3 + 2];
      p.setY(i, amp * Math.sin(x * 4.2 + phase) + curl * (x * x) + 0.004 * Math.sin(z * 9));
    }
    p.needsUpdate = true; m.geometry.computeVertexNormals();
  }

  function buildCoins() {
    const prof = [[0, 0.013], [0.43, 0.013], [0.45, 0.018], [0.49, 0.017], [0.5, 0.01], [0.5, -0.01], [0.49, -0.017], [0.45, -0.018], [0.43, -0.013], [0, -0.013]].map(([x, y]) => new THREE.Vector2(x, y));
    const outerG = new THREE.LatheGeometry(prof, 96);
    const gold = new THREE.MeshStandardMaterial({ color: 0xd9ad4f, metalness: 1, roughness: 0.3, envMapIntensity: 0.8 });
    const silver = new THREE.MeshStandardMaterial({ color: 0xd2d7de, metalness: 1, roughness: 0.42, envMapIntensity: 1.15 });
    // the most coins an exact amount can need: one 10, one 5, four 1s and one 0.5 (9.5 DH + change)
    const brass = new THREE.MeshStandardMaterial({ color: 0xd8b25a, metalness: 1, roughness: 0.34, envMapIntensity: 0.85 });
    const bumps = {};
    const bumpOf = l => bumps[l] || (bumps[l] = coinBump(l));
    [[10, '10', 0.38, gold, silver], [5, '5', 0.36, silver, gold], [1, '1', 0.34, silver, null], [1, '1', 0.34, silver, null], [1, '1', 0.34, silver, null], [1, '1', 0.34, silver, null], [0.5, '½', 0.3, brass, null]].forEach(([v, label, d, ringM, coreM]) => {
      const g = new THREE.Group();
      const bump = bumpOf(label);
      // The body (rim and edge) is plain metal: its texture coordinates run around the coin, so a
      // stamp put on it smears into a crescent. The value is stamped on flat faces instead: the
      // centre piece of a two-metal coin, or a full face disc on a one-metal coin.
      const outer = new THREE.Mesh(outerG, ringM.clone()); outer.castShadow = true;
      g.add(outer);
      const face = new THREE.Mesh(new THREE.CylinderGeometry(coreM ? 0.3 : 0.43, coreM ? 0.3 : 0.43, coreM ? 0.028 : 0.0268, 64), (coreM || ringM).clone());
      face.material.bumpMap = bump; face.material.bumpScale = 0.005; g.add(face);
      g.scale.setScalar(d);
      g.userData = { v, d, r: d / 2, half: 0.018 * d };
      coins.push(g); stage.add(g);
    });
  }

  // ---------- light effects: success sparks and contactless waves ----------
  // Sparks: a short burst of light points when something succeeds (payment accepted, money
  // received, cash in the wallet). Waves: rings that pulse from the terminal while a contactless
  // card is read. Both are worked out from the scene's clock alone (the same picture for the same
  // moment), so they pause, resume and replay with the scene.
  const SPARKS = 44, sparkPool = [], wavePool = [];
  let sparkUsed = 0;
  function buildEffects() {
    const dot = canvasTex(64, 64, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }).tex;
    for (let n = 0; n < 2; n++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: dot, size: 0.07, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 20;
      // fixed directions, evenly spread over a sphere (golden angle), each with its own speed
      pts.userData.dir = Array.from({ length: SPARKS }, (_, i) => {
        const y = 1 - (i + 0.5) * 2 / SPARKS, r = Math.sqrt(1 - y * y), a = i * 2.39996 + n;
        return [Math.cos(a) * r, y * 0.8 + 0.35, Math.sin(a) * r, 0.55 + ((i * 7919) % 100) / 100 * 0.7];
      });
      scene.add(pts); sparkPool.push(pts);
    }
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 72), new THREE.MeshBasicMaterial({ color: 0x3dff8e, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }));
      ring.visible = false; ring.renderOrder = 19; scene.add(ring); wavePool.push(ring);
    }
  }
  // called before every drawn moment: nothing glows unless that moment asks for it
  function effectsBegin() { sparkUsed = 0; sparkPool.forEach(x => (x.visible = false)); wavePool.forEach(x => (x.visible = false)); }
  function spark(t, t0, pos, color, size = 1) {
    const a = t - t0;
    if (a < 0 || a > 1.15 || sparkUsed >= sparkPool.length) return;
    const pts = sparkPool[sparkUsed++], arr = pts.geometry.attributes.position.array, k = a / 1.15, out = 1 - Math.pow(1 - k, 3);
    pts.userData.dir.forEach(([x, y, z, sp], i) => {
      arr[i * 3] = pos.x + x * sp * out * 0.5 * size;
      arr[i * 3 + 1] = pos.y + y * sp * out * 0.5 * size - 0.32 * a * a * size;   // they fall a little as they fade
      arr[i * 3 + 2] = pos.z + z * sp * out * 0.5 * size;
    });
    pts.geometry.attributes.position.needsUpdate = true;
    pts.material.color.set(color);
    pts.material.opacity = Math.pow(1 - k, 1.4);
    pts.material.size = 0.075 * size * (1 - 0.45 * k);
    pts.visible = true;
  }
  const _z = new THREE.Vector3(0, 0, 1);
  function nfcWaves(t, t0, t1, at, normal) {
    if (t < t0 || t > t1 + 0.25) return;
    const fade = Math.min(1, (t - t0) / 0.15) * (1 - Math.max(0, (t - t1) / 0.25));
    wavePool.forEach((ring, i) => {
      const ph = ((t - t0) * 1.9 + i / 3) % 1;
      ring.position.copy(at).add(normal.clone().multiplyScalar(0.02 + 0.03 * ph));
      ring.quaternion.setFromUnitVectors(_z, normal);
      ring.scale.setScalar(0.05 + 0.2 * ph);
      ring.material.opacity = (1 - ph) * 0.85 * fade;
      ring.visible = true;
    });
  }

  function buildSlip() {
    slip = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.92, 1, 12), new THREE.MeshStandardMaterial({ roughness: 0.92, side: THREE.DoubleSide, transparent: true, alphaTest: 0.5 }));
    slip.geometry.rotateX(-Math.PI / 2);
    const p = slip.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, 0.03 * Math.pow(p.getZ(i) / 0.46, 2));
    slip.geometry.computeVertexNormals();
    slip.castShadow = true;
    slip.userData.tex = canvasTex(512, 942, () => {});
    slip.material.map = slip.userData.tex.tex;
    stage.add(slip);
  }

  // Lights that belong to one machine (the terminal's screen, the ATM's screen and hood) live at
  // the root of the scene, never inside the machine. three.js builds every material's graphics
  // program for the exact number of lights it can see, and a light inside a hidden machine does
  // not count: so each switch between terminal, ATM and wallet scenes rebuilt every material
  // (seconds of frozen screen, on the first ATM withdrawal after a cash payment for example). Here
  // the light count never changes: each light follows an invisible anchor in its machine and goes
  // dark (intensity 0, still counted) while its machine is hidden.
  const roaming = [];
  function roamLight(light, parent, keep = null) {
    const anchor = new THREE.Object3D();
    anchor.position.copy(light.position);
    parent.add(anchor);
    light.position.set(0, 0, 0);
    scene.add(light);
    roaming.push({ light, anchor, keep });
    return light;
  }
  function syncLights() {
    for (const r of roaming) {
      let shown = true;
      for (let o = r.anchor; o; o = o.parent) if (!o.visible) { shown = false; break; }
      r.anchor.updateWorldMatrix(true, false);
      r.anchor.getWorldPosition(r.light.position);
      if (!shown) r.light.intensity = 0;
      else if (r.keep != null) r.light.intensity = r.keep;   // a steady light; the screens set theirs every frame
    }
  }

  // Starting the 3D engine is done in steps: the renderer, then the reflections (a heavy graphics
  // job), then each machine. init() runs them all at once (when a scene must play now);
  // initQuietly() runs one per quiet moment (the background preparation after unlocking), so the
  // start never freezes the page for seconds in one go.
  let initAt = 0;
  const initSteps = [startRenderer, () => { scene.environment = softEnv('#14161d', [['rgba(255,255,255,1)', 0.5, 0.06, 0.34], ['rgba(255,236,210,.9)', 0.15, 0.38, 0.26], ['rgba(110,255,210,.4)', 0.82, 0.45, 0.24], ['rgba(255,255,255,.3)', 0.5, 0.92, 0.36]]); },
    () => buildCounter(), () => buildTPE(), () => buildCard(), () => buildTray(), () => buildNotes(), () => buildCoins(), () => buildSlip(), () => buildWall(), () => buildATM(), () => buildWallet(), () => buildEffects(),
    () => {
      scene.traverse(o => { if (o.isLight) o.layers.enable(1); });   // see warm(): one-object draws on layer 1
      addEventListener('resize', size);
      ready = true;
    }];
  function init() {
    if (ready) return true;
    if (!supported()) return false;
    while (initAt < initSteps.length) initSteps[initAt++]();
    return true;
  }
  async function initQuietly() {
    if (ready) return true;
    if (broken || !supported()) return false;
    try {
      while (!ready && initAt < initSteps.length) {
        if (initAt) await quietMoment(250);
        if (!ready && initAt < initSteps.length) { const t = performance.now(), n = initAt; initSteps[initAt++](); try { performance.measure('payfx-start-' + n, { start: t }); } catch {} }
      }
      return ready;
    } catch (err) { broken = true; console.warn('PayFX: 3D scenes unavailable', err); return false; }
  }
  function startRenderer() {
    overlay = document.createElement('div');
    overlay.id = 'payfx'; overlay.hidden = true;
    overlay.innerHTML = '<canvas class="payfx-canvas"></canvas><div class="payfx-cap"><b></b><span></span><div class="payfx-cash"></div></div><div class="payfx-skip">Tap to skip</div><div class="payfx-review" hidden></div>';
    document.body.appendChild(overlay);
    capTitle = overlay.querySelector('.payfx-cap b'); capSub = overlay.querySelector('.payfx-cap span'); capCash = overlay.querySelector('.payfx-cash');
    review = overlay.querySelector('.payfx-review');
    // tapping the scene skips straight to the receipt; the receipt itself only answers its buttons
    overlay.addEventListener('pointerdown', e => { if (active && active.phase === 'play' && !review.contains(e.target)) toReview(); });

    R = new THREE.WebGLRenderer({ canvas: overlay.querySelector('canvas'), antialias: true, alpha: true });
    // three.js asks the graphics driver "did this program build?" after every one it makes, which
    // makes the page wait for the driver each time (most of the seconds a new scene took). Not
    // asking lets the driver build them in the background. Only error reporting is lost.
    R.debug.checkShaderErrors = false;
    try { R.getContext().getExtension('KHR_parallel_shader_compile'); } catch {}
    R.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    R.outputEncoding = THREE.sRGBEncoding;
    R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.12;
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x16110d, 0.28));
    // a warm overhead shop light (with soft shadows) and a cool kicker from behind
    keyLight = new THREE.SpotLight(0xfff1dc, 2.1, 14, 0.62, 0.55, 1.2);
    keyLight.position.set(-1.6, 4.6, 2.4); keyLight.castShadow = true;
    // 1024 is plenty for soft counter shadows and is a quarter of the work of 2048 every frame
    keyLight.shadow.mapSize.set(1024, 1024); keyLight.shadow.radius = 5; keyLight.shadow.bias = -0.0003;
    keyLight.shadow.camera.near = 1; keyLight.shadow.camera.far = 12;
    scene.add(keyLight); scene.add(keyLight.target);
    const rim = new THREE.DirectionalLight(0x9fe9d6, 0.32); rim.position.set(2.5, 1.6, -2.8); scene.add(rim);
    stage = new THREE.Group(); scene.add(stage);
  }
  let portrait = false;
  function size() {
    if (!R) return;
    R.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    portrait = innerWidth < innerHeight;
    camera.fov = portrait ? 44 : 32;
    camera.updateProjectionMatrix();
  }

  // ---------- camera: smooth Catmull-Rom path through timed keyframes ----------
  function shotPath(keysArr) {
    const cr = (p0, p1, p2, p3, u) => {
      const u2 = u * u, u3 = u2 * u;
      return 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
    };
    return t => {
      let i = 0;
      while (i < keysArr.length - 2 && t > keysArr[i + 1].t) i++;
      const a = keysArr[Math.max(0, i - 1)], b = keysArr[i], c = keysArr[i + 1], d = keysArr[Math.min(keysArr.length - 1, i + 2)];
      const u = E.smooth(clamp01((t - b.t) / (c.t - b.t)));
      const f = k => [0, 1, 2].map(n => cr(a[k][n], b[k][n], c[k][n], d[k][n], u));
      return { pos: f('pos'), look: f('look') };
    };
  }
  let portraitPull = 1.22;
  function applyCam(shot, t) {
    const { pos, look } = shot(t);
    const p = V3(...pos), l = V3(...look);
    if (portrait) p.sub(l).multiplyScalar(portraitPull).add(l);     // pull back on phones (more for the wide ATM scenes)
    p.x += Math.sin(t * 0.6) * 0.04; p.y += Math.sin(t * 0.45) * 0.025;   // a hand-held breath
    camera.position.copy(p); camera.lookAt(l);
  }

  // ---------- timeline helpers ----------
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  const quat = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
  function bez(a, c, b, t) { const u = 1 - t; return V3(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z); }
  function place(obj, p, qq) { obj.position.copy(p); obj.quaternion.copy(qq); }
  function screenAt(d) { drawScreen(screen.g, 512, 512, d); screen.tex.needsUpdate = true; }
  function introStage(t, groupObj) {
    const k = E.back(seg(t, 0, 0.7));
    groupObj.scale.setScalar(0.9 + 0.1 * k);
    groupObj.rotation.y = 0.3 * (1 - k);
    groupObj.position.y = -0.2 * (1 - E.out(seg(t, 0, 0.7)));
  }
  // key travel: down 13 mm in 60 ms, back up in 140 ms
  const keyDepth = (t, t0) => (t < t0 ? 0 : t < t0 + 0.06 ? (t - t0) / 0.06 : Math.max(0, 1 - (t - t0 - 0.06) / 0.14)) * 0.014;
  function screenLighting(d, t, approvedAt) {
    if (d.phase === 'approved') {
      const s = t - approvedAt;
      screenLight.color.set(0x3dff8e); screenLight.intensity = 0.55 + 1.6 * Math.exp(-s * 2.2);
      glow.material.opacity = 0.18 + 0.75 * Math.exp(-s * 2.4);
      glow.scale.setScalar(1.0 + 0.5 * (1 - Math.exp(-s * 4)));
    } else {
      screenLight.color.set(0x6fa8ff); screenLight.intensity = 0.32 + (d.phase === 'processing' ? 0.08 * Math.sin(t * 9) : 0);
      glow.material.opacity = 0;
    }
  }

  function cardScript(o) {
    const mode = o.mode, slope = tpe.userData.slope, slot = tpe.userData.slot;
    const n = V3(0, Math.cos(slope), Math.sin(slope));
    top.updateMatrix();
    const sc = top.userData.screenCenter.clone().applyMatrix4(top.matrix);
    const start = V3(2.9, 1.25, 0.6), startQ = quat(-1.0, 1.3, 0.4);
    const d = { phase: 'present', leds: 0, pin: 0, amount: o.amountFr, clock: o.clock, mode, t: 0, p: 0, since: 0 };
    const pinKeys = Array.from({ length: 4 }, () => String(Math.floor(Math.random() * 10)));
    const tap = mode === 'tap';
    // timings (seconds)
    const A = tap
      ? { approved: 2.15, leave: 2.3, printStart: 2.5, printEnd: 4.2, tear: 4.45, landed: 5.35, T: 6.6 }
      : { insert: 1.3, inDone: 1.72, pinStart: 2.15, pinTimes: [2.45, 2.78, 3.05, 3.36], ok: 3.75, approved: 4.85, eject: 5.15, printStart: 5.3, printEnd: 7.0, tear: 7.25, landed: 8.15, T: 9.3 };
    const shot = shotPath(tap ? [
      { t: 0, pos: [1.7, 2.7, 4.8], look: [0, 0.35, 0] },
      { t: 1.2, pos: [0.45, 1.75, 2.2], look: [0, 0.36, -0.25] },
      { t: 2.3, pos: [0.25, 1.55, 1.85], look: [0, 0.38, -0.38] },
      { t: 3.3, pos: [0.45, 2.1, 2.9], look: [0, 0.8, -0.65] },
      { t: 4.45, pos: [0.55, 2.4, 3.3], look: [0, 0.95, -0.9] },
      { t: 5.3, pos: [0.9, 2.5, 3.6], look: [0.55, 0.2, 0.25] },
      { t: 6.6, pos: [1.0, 2.75, 3.9], look: [0.55, 0.12, 0.3] }
    ] : [
      { t: 0, pos: [1.8, 2.8, 4.9], look: [0, 0.35, 0] },
      { t: 1.0, pos: [1.25, 1.35, 3.25], look: [0, 0.2, 0.55] },
      { t: 1.72, pos: [0.85, 0.8, 2.55], look: [0, 0.13, 0.85] },
      { t: 2.35, pos: [0.15, 2.05, 2.15], look: [0, 0.24, 0.3] },
      { t: 3.75, pos: [0.08, 2.15, 1.95], look: [0, 0.25, 0.2] },
      { t: 4.85, pos: [0.05, 1.7, 1.75], look: [0, 0.36, -0.35] },
      { t: 5.7, pos: [0.4, 2.0, 2.85], look: [0, 0.72, -0.6] },
      { t: 7.25, pos: [0.55, 2.45, 3.3], look: [0, 0.95, -0.9] },
      { t: 8.15, pos: [0.9, 2.5, 3.6], look: [0.55, 0.2, 0.25] },
      { t: 9.3, pos: [1.0, 2.75, 3.95], look: [0.55, 0.12, 0.3] }
    ]);
    return {
      T: A.T, shot,
      update(t) {
        introStage(t, tpe);
        d.t = t;
        if (tap) nfcWaves(t, 1.45, A.approved, sc, n);
        spark(t, A.approved, sc.clone().add(n.clone().multiplyScalar(0.1)), 0x3dff8e, 0.8);
        let cardP, cardQ;
        Object.values(keys).forEach(k => (k.position.y = 0));
        if (tap) {
          const hoverQ = quat(slope - 0.18, 0.05, 0);
          const far = sc.clone().add(n.clone().multiplyScalar(0.34)).add(V3(0, -0.03, 0.24));
          const near = sc.clone().add(n.clone().multiplyScalar(0.075)).add(V3(0, -0.025, 0.19));
          if (t < 1.2) { const k = E.inOut(seg(t, 0.25, 1.2)); cardP = bez(start, V3(1.3, 2.0, 1.2), far, k); cardQ = qa.copy(startQ).slerp(hoverQ, k).clone(); }
          else if (t < A.leave) { const k = E.inOut(seg(t, 1.2, 1.45)); cardP = far.clone().lerp(near, k); cardP.y += Math.sin(t * 9) * 0.004 * seg(t, 1.45, 1.6); cardQ = hoverQ; }
          else { const k = E.inOut(seg(t, A.leave, A.leave + 0.65)); cardP = bez(near, V3(0.9, 1.6, 0.4), V3(2.6, 2.2, 0.6), k); cardQ = qa.copy(hoverQ).slerp(quat(-0.6, -0.8, 0.4), k).clone(); }
          d.leds = t < 1.45 ? 0 : Math.min(4, 1 + Math.floor((t - 1.45) / 0.17));
          d.phase = t < 1.45 ? 'present' : t < A.approved ? 'reading' : 'approved';
          d.p = seg(t, 1.45, A.approved);
          if (t >= 1.45) o.once('led1', () => tone(1200, 0.04, 'sine', 0.015));
          if (t >= A.approved) o.once('beep', () => { sfx.beep(); o.caption('Payment accepted', `${o.amountText} · Contactless · ${o.account}`, true); });
        } else {
          const insQ = quat(0, -Math.PI / 2, 0);
          const pre = V3(0, slot.y, slot.z + 0.09 + 0.72), inn = V3(0, slot.y, slot.z + 0.09);
          if (t < A.insert) {
            // carried in by a hand: a gentle arc with a little natural wobble
            const k = E.inOut(seg(t, 0.25, A.insert));
            cardP = bez(start, V3(1.7, 0.75, 1.9), pre, k);
            cardQ = qa.copy(startQ).slerp(insQ, k).clone().multiply(quat(Math.sin(t * 7) * 0.05 * (1 - k), 0, Math.sin(t * 5) * 0.04 * (1 - k)));
          } else if (t < A.eject) {
            // pushed in, a 3 mm overshoot, then it settles against the contacts
            const k = seg(t, A.insert, A.inDone), push = E.inOut(k) + Math.sin(Math.PI * k) * 0.04;
            cardP = pre.clone().lerp(inn, push); cardQ = insQ;
          } else if (t < A.eject + 0.4) { const k = E.inOut(seg(t, A.eject, A.eject + 0.4)); cardP = inn.clone().lerp(pre, k); cardQ = insQ; }
          else { const k = E.inOut(seg(t, A.eject + 0.4, A.eject + 1.05)); cardP = bez(pre, V3(1.0, 0.9, 2.2), V3(2.5, 1.3, 2.7), k); cardQ = qa.copy(insQ).slerp(quat(-0.9, -1.4, 0.6), k).clone(); }
          if (t >= A.insert) o.once('insert', () => sfx.insert());
          // the terminal answers the push of the card with a tiny nudge
          const nudge = t > A.inDone ? Math.exp(-(t - A.inDone) * 9) * Math.sin((t - A.inDone) * 40) * 0.006 : 0;
          tpe.rotation.x = nudge;
          // PIN: four digits, each key really goes down, one beep each; then the green key
          pinKeys.forEach((l, i) => { keys[l].position.y = -Math.max(-keys[l].position.y, keyDepth(t, A.pinTimes[i])); if (t >= A.pinTimes[i]) o.once('k' + i, () => sfx.key()); });
          keys.OK.position.y = -keyDepth(t, A.ok);
          if (t >= A.ok) o.once('ok', () => sfx.key());
          d.pin = A.pinTimes.filter(x => t >= x + 0.03).length;
          d.phase = t < A.inDone ? 'present' : t < A.pinStart ? 'reading' : t < A.ok + 0.1 ? 'pin' : t < A.approved ? 'processing' : 'approved';
          d.p = seg(t, A.inDone, A.pinStart);
          if (t >= A.pinStart) o.once('cap-pin', () => o.caption('Enter your PIN', `${o.amountText} · Chip · ${o.account}`, false));
          if (t >= A.approved) o.once('beep', () => { sfx.beep(); o.caption('Payment accepted', `${o.amountText} · Chip + PIN · ${o.account}`, true); });
        }
        d.since = t - A.approved;
        place(card, cardP, cardQ);
        card.visible = !(cardP.x > 2.45);
        screenAt(d);
        screenLighting(d, t, A.approved);
        // receipt: print (stepper jitter + motor sound), tear off, fall onto the counter
        if (t < A.tear) {
          const L = LMAX * E.out(seg(t, A.printStart, A.printEnd));
          setPaper(Math.max(0, L - (t > A.printStart && t < A.printEnd ? (t * 31 % 1) * 0.008 : 0)), t);
          if (t >= A.printStart) o.once('print', () => sfx.printer(A.printEnd - A.printStart));
          if (t > A.printEnd) { const j = t - A.printEnd; paper.position.y = Math.sin(j * 30) * 0.004 * Math.exp(-j * 6); }
        } else {
          o.once('tear', () => { paper.position.set(0, 0, 0); setPaper(LMAX, A.tear); preparePaperDrop(); sfx.tear(); });   // full strip even if frames were skipped
          paperDrop(seg(t, A.tear, A.landed), t);
          if (t >= A.landed) o.once('land', () => sfx.swish());
        }
      }
    };
  }

  // the coin meshes for a list of coin values (the pool holds exactly what any amount can need)
  function pickCoins(items) {
    const free = coins.slice();
    return items.map(it => free.splice(free.findIndex(c => c.userData.v === it.v), 1)[0]);
  }

  function cashScript(o) {
    const plan = cashPlan(o.amount), topY = tray.userData.top;
    const nN = plan.noteItems.length, nC = plan.coinItems.length;
    const hand = V3(1.5, 0.55, 0.45);
    // one pile per denomination, fanned across the tray; later notes of a pile land on top
    const pileAt = [V3(-0.32, 0, 0.02), V3(-0.12, 0, 0.1), V3(0.06, 0, -0.03), V3(-0.22, 0, -0.12)];
    const pileYaw = [-0.16, 0.05, 0.22, -0.3];
    const dealGap = nN ? Math.min(0.42, 1.7 / nN) : 0;
    const noteState = plan.noteItems.map((it, i) => {
      const jit = V3(Math.sin(i * 7.1) * 0.02, topY + 0.004 + i * 0.0035, Math.cos(i * 5.3) * 0.02);
      return { v: it.v, t0: 0.75 + i * dealGap, land: pileAt[it.pile].clone().add(jit), yaw: pileYaw[it.pile] + Math.sin(i * 3.7) * 0.05 };
    });
    const notesEnd = nN ? noteState[nN - 1].t0 + 0.7 : 0;
    notes.forEach((m, i) => { m.visible = false; if (noteState[i]) setNote(m, noteState[i].v); });
    // the wad shows the denominations being paid, biggest on top
    const wadVals = plan.noteItems.map(it => it.v).concat(NOTE_VALUES, NOTE_VALUES).slice(0, wadNotes.length).reverse();
    wadNotes.forEach((m, i) => setNote(m, wadVals[i]));
    const wadQ = quat(0.18, -0.35, -0.16);
    // coins come after the notes; on top of notes they rest a little higher
    const coinMeshes = pickCoins(plan.coinItems);
    // 0.4 apart, so even two 10 DH coins never touch; all left of where the receipt lands
    const coinLand = [V3(-0.45, 0, 0.42), V3(-0.05, 0, 0.45), V3(-0.85, 0, 0.42), V3(-0.25, 0, 0.05), V3(-0.65, 0, 0.05), V3(0.15, 0, 0.05), V3(-0.45, 0, -0.35)];
    const coinRaise = nN ? 0.006 + nN * 0.0035 : 0;
    const coinStart = nN ? notesEnd - 0.2 : 0.6;
    const coinState = coinMeshes.map((c, i) => ({ c, t0: coinStart + i * 0.16, axis: V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(), psi0: Math.random() * 6, phi0: 0.55 + Math.random() * 0.25 }));
    const coinsEnd = nC ? coinState[nC - 1].t0 + 1.2 : 0;
    const slipStart = V3(2.1, 1.9, 1.3), slipLand = V3(0.62, topY + 0.02, 0.24);
    const slipT = Math.max(notesEnd + 0.4, coinsEnd, 2.4);
    const T = slipT + 3.1;
    const shot = shotPath([
      { t: 0, pos: [-0.9, 1.5, 3.9], look: [0.2, 0.15, 0] },
      { t: 1.4, pos: [-0.2, 2.35, 3.1], look: [0.15, 0.05, 0.05] },
      { t: slipT + 0.6, pos: [0.15, 2.9, 2.7], look: [0.05, 0, 0.05] },
      { t: T, pos: [0.3, 3.15, 2.55], look: [0.05, 0, 0.05] }
    ]);
    return {
      T, shot,
      update(t) {
        introStage(t, tray);
        wad.visible = false;
        notes.forEach(m => (m.visible = false));
        coins.forEach(c => (c.visible = false));
        if (nN) {
          // the wad comes in held at the right, notes peel off its top one by one, then it leaves
          const lastOff = noteState[nN - 1].t0 + 0.3;
          const inK = E.out(seg(t, 0.1, 0.65)), outK = E.inOut(seg(t, lastOff, lastOff + 0.6));
          const wp = hand.clone().add(V3(1.6 * (1 - inK) + 1.8 * outK, 0.3 * (1 - inK) + 0.25 * outK, 0));
          wp.y += Math.sin(t * 3) * 0.01;
          place(wad, wp, wadQ);
          wad.visible = t < lastOff + 0.65;
          noteState.forEach((s, i) => {
            const m = notes[i];
            const t0 = s.t0, k = seg(t, t0, t0 + 0.7), ke = E.inOut(k);
            const startP = wp.clone().add(V3(0, 0.03, 0));
            const p = bez(startP, V3(0.75 - (i % 3) * 0.1, 0.95, 0.45), s.land, ke);
            const after = t - (t0 + 0.7);
            if (k > 0) o.once('swish' + i, () => sfx.swish());
            if (after > 0) p.y += Math.sin(after * 20) * 0.01 * Math.exp(-after * 9);
            const lift = k > 0 && k < 0.25 ? Math.sin((k / 0.25) * Math.PI) * 0.25 : 0;   // the flick as it leaves the wad
            place(m, p, qa.copy(wadQ).slerp(quat(-lift, s.yaw, 0), ke).clone());
            const air = k > 0 && k < 1 ? 1 : 0;
            bendNote(m, 0.05 * air * Math.sin(k * Math.PI) + (after > 0 ? 0.014 * Math.exp(-after * 7) : 0), t * 14, air ? 0.05 : 0.008);
            m.visible = t >= t0;
          });
        }
        {
          coinState.forEach((s, i) => {
            const c = s.c, u = c.userData, rest = topY + u.half + coinRaise;
            c.scale.setScalar(u.d);
            const tf = 0.55, tl = t - s.t0;
            c.visible = tl > 0;
            if (tl <= 0) return;
            const land = coinLand[i];
            if (tl < tf) {
              // tossed from the hand: an arc out of the right, tumbling toward the tilt it lands with
              const k = tl / tf;
              const p = bez(hand.clone().add(V3(0, 0.3, -0.25)), V3(0.7, 0.95, -0.1), V3(land.x, rest + u.r * Math.sin(s.phi0), land.z), k * k);
              c.position.copy(p);
              qa.setFromAxisAngle(s.axis, (1 - k) * 11);
              qb.setFromEuler(new THREE.Euler(s.phi0, s.psi0, 0, 'YXZ'));
              c.quaternion.copy(qa.multiply(qb));
            } else {
              const tau = tl - tf;
              const phi = s.phi0 * Math.exp(-tau / 0.42);
              const psi = s.psi0 + 5 * tau + 14 * (tau - 0.42 * (1 - Math.exp(-tau / 0.42)));
              const hop = 0.17 * Math.exp(-tau / 0.13) * Math.abs(Math.sin(tau * Math.PI / 0.21));
              c.position.set(land.x, rest + u.r * Math.sin(phi) + hop, land.z);
              c.quaternion.setFromEuler(new THREE.Euler(phi, psi, 0, 'YXZ'));
              o.once('clink' + i, () => sfx.clink());
              if (tau > 0.21) o.once('clink2' + i, () => sfx.clink());
              if (tau > 0.9) o.once('clink3' + i, () => tone(5200, 0.05, 'sine', 0.006));
            }
          });
        }
        if (t >= slipT - 0.2) o.once('cash', () => o.showCash());
        const k = E.out(seg(t, slipT, slipT + 0.75));
        slip.visible = t >= slipT;
        const sp = bez(slipStart, V3(1.0, 1.4, 0.8), slipLand, k);
        sp.y += Math.sin(k * Math.PI * 3) * 0.04 * (1 - k);
        place(slip, sp, qa.copy(quat(-0.5, -0.9, 0.4)).slerp(quat(0, -0.25, 0), k).clone());
        if (t >= slipT) o.once('slip', () => sfx.swish());
        if (t >= slipT + 0.6) o.once('ok', () => { sfx.chime(); o.caption('Paid in cash', `${o.amountText} · ${o.account}`, true); });
        spark(t, slipT + 0.6, tray.position.clone().add(V3(0, 0.22, 0)), 0xffcf6b, 1.2);
      }
    };
  }

  // ---------- ATM + wallet: money moving between the bank and your pocket ----------
  // The ATM is set into a marble wall behind the counter; a leather wallet lies open in front.
  //   Bank -> cash   withdrawal: card in, PIN, "Retrait", notes come out and go into the wallet.
  //   Cash -> bank   deposit: the wallet opens, the notes go into the cash drawer and are counted.
  //   Bank -> bank   transfer at the ATM; money in on a bank account: the credit shows on screen.
  //   Money in cash  notes are handed over into the open wallet, which folds shut.
  const ATM = { W: 2.1, H: 2.75, DEP: 0.5, Z: -1.25 };
  ATM.F = ATM.DEP + 0.03;                          // local z of the fascia's front face
  const atmW = (x, y, z) => V3(x, y, ATM.Z + z);   // ATM-local point -> world (the ATM never turns)
  const SIDE_OFF = [0.21, 0.07, -0.07, -0.21];     // side keys, relative to the screen centre

  function drawATMScreen(g, w, h, d) {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0f1f3d'); bg.addColorStop(1, '#050a16');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120,170,255,.045)'; g.lineWidth = 1;
    for (let x = 0; x < w; x += 32) { g.beginPath(); g.moveTo(x, 72); g.lineTo(x, h); g.stroke(); }
    for (let y = 72; y < h; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(0, 0, w, 72);
    g.fillStyle = 'rgba(47,230,176,.5)'; g.fillRect(0, 71, w, 2);
    g.fillStyle = '#2fe6b0'; g.beginPath(); g.arc(44, 36, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#0d1a33'; g.beginPath(); g.arc(44, 36, 7, 0, Math.PI * 2); g.fill();
    g.textAlign = 'left'; g.font = '700 26px system-ui, sans-serif'; g.fillStyle = '#e8eefc'; g.fillText('MONEY VAULT BANK', 74, 45);
    g.textAlign = 'right'; g.fillStyle = '#8fa0c4'; g.font = '600 24px system-ui, sans-serif'; g.fillText(d.clock, w - 30, 45);
    g.textAlign = 'center';
    const title = (txt, y, size = 50, col = '#ffffff') => { g.fillStyle = col; fitText(g, txt, w - 120, size, 700); g.fillText(txt, w / 2, y); };
    const sub = (txt, y, col = '#9fb0d4') => { g.fillStyle = col; g.font = '500 28px system-ui, sans-serif'; g.fillText(txt, w / 2, y); };
    const check = (cy, s) => {
      const k = E.back(clamp01(s / 0.35));
      g.fillStyle = '#1fd17a'; g.shadowColor = '#3dff8e'; g.shadowBlur = 30 * k;
      g.beginPath(); g.arc(w / 2, cy, Math.max(0.1, 62 * k), 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
      const c = clamp01((s - 0.12) / 0.25);
      g.strokeStyle = '#06210f'; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(w / 2 - 28, cy + 2);
      if (c > 0) g.lineTo(w / 2 - 28 + 22 * Math.min(1, c * 2), cy + 2 + 22 * Math.min(1, c * 2));
      if (c > 0.5) g.lineTo(w / 2 - 6 + 40 * (c - 0.5) * 2, cy + 24 - 46 * (c - 0.5) * 2);
      g.stroke();
    };
    const spinner = cy => {
      g.strokeStyle = '#1c2a44'; g.lineWidth = 10; g.beginPath(); g.arc(w / 2, cy, 44, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = '#2fe6b0'; g.lineCap = 'round'; g.beginPath(); g.arc(w / 2, cy, 44, d.t * 7, d.t * 7 + 1.8); g.stroke();
    };
    const bar = (y, p) => { rrPath(g, 220, y, w - 440, 12, 6); g.fillStyle = '#1c2a44'; g.fill(); if (p > 0.01) { rrPath(g, 220, y, Math.max(12, (w - 440) * Math.min(1, p)), 12, 6); g.fillStyle = '#2fe6b0'; g.fill(); } };
    // options printed next to the physical side keys, like a real cash machine
    const options = (left, right, chosen) => {
      SIDE_OFF.forEach((off, i) => {
        const y = h / 2 - (off / 0.7) * h;
        [[left[i], 'L', 26], [right[i], 'R', w - 26]].forEach(([label, side, x]) => {
          if (!label) return;
          const on = chosen === side + i, bw = 270;
          const bx = side === 'L' ? x : x - bw;
          rrPath(g, bx, y - 32, bw, 64, 14);
          g.fillStyle = on ? `rgba(47,230,176,${0.25 + 0.2 * Math.sin(d.t * 10)})` : 'rgba(255,255,255,.06)'; g.fill();
          g.strokeStyle = on ? '#2fe6b0' : 'rgba(160,190,255,.18)'; g.lineWidth = on ? 3 : 1.5; g.stroke();
          g.fillStyle = on ? '#ffffff' : '#c9d3ea'; g.font = `${on ? 700 : 600} 27px system-ui, sans-serif`;
          g.textAlign = side === 'L' ? 'left' : 'right'; g.fillText(label, side === 'L' ? bx + 24 : bx + bw - 24, y + 10);
        });
      });
      g.textAlign = 'center';
    };
    const noteIcon = (cx, cy, k) => {
      for (let i = 0; i < 3; i++) {
        const off = (2 - i) * 14 * k;
        rrPath(g, cx - 80 + off, cy - 40 - off * 0.6, 160, 80, 10); g.fillStyle = ['#2f7a45', '#9a5a22', '#1f5f96'][i]; g.fill();
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2; g.stroke();
      }
    };
    switch (d.phase) {
      case 'welcome': {
        title('Bienvenue', 210); sub('Insérez votre carte', 262);
        const k = (Math.sin(d.t * 3) + 1) / 2;
        rrPath(g, w / 2 - 70, 370 - 50 * k, 140, 88, 12); g.fillStyle = '#1b5d55'; g.fill();
        g.fillStyle = '#e2b84f'; g.fillRect(w / 2 - 44, 390 - 50 * k, 34, 26);
        g.fillStyle = '#0a1222'; g.fillRect(w / 2 - 100, 470, 200, 12);
        g.fillStyle = '#2fe6b0'; g.fillRect(w / 2 - 100, 482, 200, 3);
        sub('Français  ·  English  ·  العربية', 580, '#5f6f93');
        break;
      }
      case 'reading': title('Lecture de la carte…', 260, 44); bar(320, d.p); break;
      case 'pin': {
        title('Composez votre code secret', 210, 42);
        for (let i = 0; i < 4; i++) {
          const x = w / 2 - 150 + i * 100;
          rrPath(g, x - 38, 270, 76, 86, 14); g.fillStyle = i < d.pin ? '#1d3150' : '#111b30'; g.fill();
          g.strokeStyle = i === d.pin ? '#2fe6b0' : 'rgba(160,190,255,.2)'; g.lineWidth = 2; g.stroke();
          if (i < d.pin) { g.fillStyle = '#fff'; g.beginPath(); g.arc(x, 313, 12, 0, Math.PI * 2); g.fill(); }
        }
        sub(d.pin >= 4 ? 'Validez avec la touche verte' : 'Votre code reste secret', 440);
        break;
      }
      case 'menu':
        g.fillStyle = '#ffffff'; fitText(g, 'Choisissez une opération', 380, 32, 700); g.fillText('Choisissez une opération', w / 2, h / 2 + 12);
        options(['Retrait', 'Dépôt', 'Virement', 'Solde'], ['Relevé', 'Recharge', 'Changer le code', 'Quitter'], d.choice);
        break;
      case 'processing': title('Opération en cours', 230, 44); sub(d.amount, 282); spinner(400); break;
      case 'takecard': {
        title('Reprenez votre carte', 220, 46); sub('Vos billets arrivent', 272);
        const k = (Math.sin(d.t * 6) + 1) / 2;
        g.fillStyle = '#2fe6b0';
        g.beginPath(); g.moveTo(w / 2, 340 - 14 * k); g.lineTo(w / 2 - 34, 390 - 14 * k); g.lineTo(w / 2 + 34, 390 - 14 * k); g.fill();
        g.fillRect(w / 2 - 12, 388 - 14 * k, 24, 60);
        break;
      }
      case 'counting': title('Préparation de vos billets', 220, 44); noteIcon(w / 2, 380, 0.5 + 0.5 * Math.sin(d.t * 18)); break;
      case 'takecash': title('Prenez vos billets', 200, 50); title(d.amount, 290, 64, '#2fe6b0'); noteIcon(w / 2, 430, 1); break;
      case 'thanks': check(230, d.since); title('Merci', 370, 50); sub(`Retrait de ${d.amount}`, 420); break;
      case 'deposit-open': title('Dépôt d\'espèces', 200, 48); sub('Placez vos billets dans le tiroir', 252); noteIcon(w / 2, 400, 0.6 + 0.4 * Math.sin(d.t * 4)); break;
      case 'deposit-count': title('Comptage des billets…', 210, 44); title(d.counted, 320, 70); bar(380, d.p); break;
      case 'deposit-ok': check(220, d.since); title('Dépôt accepté', 360, 48); title('+' + d.amount, 440, 56, '#2fe6b0'); break;
      case 'credit': {
        title('Virement reçu', 160, 40, '#9fb0d4');
        g.fillStyle = '#c9d3ea'; fitText(g, d.from, w - 160, 30, 600); g.fillText(d.from, w / 2, 212);
        title('+' + d.counted, 330, 76, '#2fe6b0');
        const k = (d.t * 1.4) % 1;
        g.globalAlpha = 1 - k; g.fillStyle = '#2fe6b0';
        g.beginPath(); g.moveTo(w / 2, 470 + 30 * k); g.lineTo(w / 2 - 30, 430 + 30 * k); g.lineTo(w / 2 + 30, 430 + 30 * k); g.fill();
        g.globalAlpha = 1;
        sub('Crédité sur ' + d.to, 560);
        break;
      }
      case 'credit-ok': check(220, d.since); title('Compte crédité', 360, 46); title('+' + d.amount, 440, 56, '#2fe6b0'); break;
      case 'transfer-ok': check(210, d.since); title('Virement effectué', 345, 46); sub(`${d.from}  →  ${d.to}`, 400); title(d.amount, 470, 50, '#2fe6b0'); sub('Reprenez votre carte', 560, '#5f6f93'); break;
    }
  }
  function drawSign(g, w, h) {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d1424'); bg.addColorStop(1, '#05080f');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const gl = g.createLinearGradient(0, 0, w, 0);
    gl.addColorStop(0, 'rgba(47,230,176,0)'); gl.addColorStop(0.5, 'rgba(47,230,176,.9)'); gl.addColorStop(1, 'rgba(47,230,176,0)');
    g.fillStyle = gl; g.fillRect(0, h - 5, w, 3);
    g.fillStyle = '#2fe6b0'; g.shadowColor = '#2fe6b0'; g.shadowBlur = 18;
    g.beginPath(); g.arc(150, h / 2, 34, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0; g.fillStyle = '#05080f'; g.beginPath(); g.arc(150, h / 2, 15, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.font = '800 58px system-ui, sans-serif'; g.textAlign = 'left';
    if ('letterSpacing' in g) g.letterSpacing = '10px';
    g.fillText('MONEY VAULT', 210, h / 2 + 22);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    rrPath(g, w - 170, h / 2 - 26, 110, 52, 26); g.strokeStyle = '#2fe6b0'; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#2fe6b0'; g.font = '700 28px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('24/7', w - 115, h / 2 + 10);
  }
  function brushedTex() {
    const t = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#8b9099'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) {
        const y = Math.random() * h, l = 40 + Math.random() * 260, x = Math.random() * w, c = Math.round(110 + Math.random() * 100);
        g.fillStyle = `rgba(${c},${c + 4},${c + 10},${0.08 + Math.random() * 0.18})`; g.fillRect(x, y, l, 1); g.fillRect(x - w, y, l, 1);
      }
    });
    t.tex.wrapS = t.tex.wrapT = THREE.RepeatWrapping;
    return t.tex;
  }
  function keyLabel(l, light) {
    return canvasTex(128, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.fillStyle = light ? '#ffffff' : '#1b1e24';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = l.length > 1 ? 'bold 26px system-ui, sans-serif' : 'bold 42px system-ui, sans-serif';
      g.fillText(l, w / 2, h / 2 + 2);
    });
  }

  function buildWall() {
    wall = new THREE.Mesh(new THREE.PlaneGeometry(8, 5.6), counter.material.clone());
    wall.material.clearcoat = 0.25; wall.material.roughness = 0.42;
    wall.position.set(0, 2.77, ATM.Z + 0.26); wall.receiveShadow = true; wall.renderOrder = -1;
    stage.add(wall);
  }

  function buildATM() {
    atm = new THREE.Group();
    const { W, H, DEP, F } = ATM;
    const brushed = brushedTex();
    const steel = new THREE.MeshPhysicalMaterial({ color: 0xc9ced6, map: brushed, metalness: 0.85, roughness: 0.36, clearcoat: 0.15, envMapIntensity: 1.1 });
    const graphite = new THREE.MeshPhysicalMaterial({ color: 0x15171c, roughness: 0.35, metalness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.18, envMapIntensity: 0.6 });
    const black = new THREE.MeshStandardMaterial({ color: 0x020203, roughness: 0.9 });
    const vslab = (w, h, r, depth, mat, x, y, z, bevel = 0.01) => {
      const geo = new THREE.ExtrudeGeometry(roundRect(w, h, r), { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8 });
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; atm.add(m); return m;
    };
    vslab(W, H, 0.08, DEP, steel, 0, H / 2, 0, 0.03);

    // screen: recessed behind a graphite surround, under a sheet of glass
    const ringS = roundRect(1.56, 1.0, 0.07); ringS.holes.push(roundRect(1.2, 0.76, 0.035));
    const ring = new THREE.Mesh(new THREE.ExtrudeGeometry(ringS, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 8 }), graphite);
    ring.position.set(0, 1.9, F - 0.01); ring.castShadow = true; atm.add(ring);
    vslab(1.22, 0.78, 0.035, 0.008, black, 0, 1.9, F - 0.01, 0.002);
    atmScreen = canvasTex(1024, 640, () => {});
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.7), new THREE.MeshBasicMaterial({ map: atmScreen.tex, toneMapped: false }));
    scr.position.set(0, 1.9, F + 0.004); atm.add(scr);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.76), new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.04, clearcoat: 1, transparent: true, opacity: 0.16, envMapIntensity: 1.5, depthWrite: false }));
    glass.position.set(0, 1.9, F + 0.03); atm.add(glass);
    atmScreenLight = new THREE.PointLight(0x6fa8ff, 0.4, 2.2, 2); atmScreenLight.position.set(0, 1.85, F + 0.35); roamLight(atmScreenLight, atm);
    const skGeo = new THREE.ExtrudeGeometry(roundRect(0.1, 0.07, 0.016), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 });
    const skM = new THREE.MeshPhysicalMaterial({ color: 0xd5d9df, map: brushed, metalness: 0.8, roughness: 0.3 });
    [-1, 1].forEach(side => SIDE_OFF.forEach(off => {
      const k = new THREE.Mesh(skGeo, skM); k.position.set(side * 0.69, 1.9 + off, F + 0.062); k.castShadow = true; atm.add(k);
      k.userData.z = k.position.z;
      sideKeys[side < 0 ? 'L' : 'R'].push(k);
    }));

    // hood with a warm LED strip, and the backlit sign above it
    const hood = new THREE.Mesh(flatSlab(1.7, 0.22, 0.03, 0.03, 0.01), steel); hood.position.set(0, 2.43, F + 0.08); hood.castShadow = true; atm.add(hood);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.02), new THREE.MeshBasicMaterial({ color: 0xfff1d6, toneMapped: false }));
    strip.rotation.x = Math.PI / 2; strip.position.set(0, 2.414, F + 0.15); atm.add(strip);
    const hoodLight = new THREE.PointLight(0xfff1dc, 0.55, 1.5, 2); hoodLight.position.set(0, 2.3, F + 0.22); roamLight(hoodLight, atm, 0.55);
    const sign = canvasTex(1024, 160, drawSign);
    const signM = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.28), new THREE.MeshBasicMaterial({ map: sign.tex, toneMapped: false }));
    signM.position.set(0, 2.6, F + 0.002); atm.add(signM);

    // Card reader on the right: a housing with a real opening, a raised graphite mouth around it
    // with a green-lit rim, and a dark throat behind, so the card visibly goes INTO a hole a
    // little wider than itself (a card is 0.35 wide here; the opening 0.40 x 0.06).
    const RX = 0.62, RY = 1.2, OW = 0.4, OH = 0.06;
    const holed = (w, h, r, hw, hh, hr) => { const sh = roundRect(w, h, r); sh.holes.push(roundRect(hw, hh, hr)); return sh; };
    const housing = new THREE.Mesh(new THREE.ExtrudeGeometry(holed(0.5, 0.24, 0.04, OW, OH, 0.014), { depth: 0.08, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 8 }), graphite);
    housing.position.set(RX, RY, F - 0.01); housing.castShadow = housing.receiveShadow = true; atm.add(housing);
    const mouth = new THREE.Mesh(new THREE.ExtrudeGeometry(holed(0.47, 0.115, 0.04, OW, OH, 0.014), { depth: 0.045, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 4, curveSegments: 10 }),
      new THREE.MeshPhysicalMaterial({ color: 0x1b1e24, roughness: 0.22, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.9 }));
    mouth.position.set(RX, RY, F + 0.075); mouth.castShadow = true; atm.add(mouth);
    // the throat: only its inside walls are drawn (the open front faces you), dark, a faint green
    // light deep inside
    const throat = new THREE.Mesh(new THREE.BoxGeometry(OW - 0.002, OH - 0.002, 0.124), new THREE.MeshStandardMaterial({ color: 0x030405, roughness: 0.95, side: THREE.BackSide }));
    throat.position.set(RX, RY, F + 0.066); atm.add(throat);
    // its back: an opaque dark plate just in front of the fascia, with a faint green glow, so the
    // hole looks deep and the card vanishes into the dark (not into bright steel)
    const deep = new THREE.Mesh(new THREE.PlaneGeometry(OW - 0.004, OH - 0.004), new THREE.MeshBasicMaterial({ map: canvasTex(128, 32, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); gr.addColorStop(0, '#0d3a27'); gr.addColorStop(1, '#010303'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }).tex, toneMapped: false }));
    deep.position.set(RX, RY, F + 0.005); atm.add(deep);
    // the lit rim around the opening (pulses while waiting for the card)
    readerGlow = new THREE.Mesh(new THREE.ShapeGeometry(holed(OW + 0.026, OH + 0.022, 0.02, OW, OH, 0.014), 6), new THREE.MeshBasicMaterial({ color: 0x2bff9a, transparent: true, opacity: 0.5, toneMapped: false, depthWrite: false }));
    readerGlow.position.set(RX, RY, F + 0.1295); atm.add(readerGlow);
    // a card symbol with an arrow above the mouth, as on a real reader
    const cardSign = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.05), new THREE.MeshBasicMaterial({ map: canvasTex(256, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(160,255,210,.85)'; g.fillStyle = 'rgba(160,255,210,.85)'; g.lineWidth = 4;
      rrPath(g, 70, 12, 70, 42, 6); g.stroke(); g.fillRect(80, 22, 14, 10);
      g.beginPath(); g.moveTo(160, 33); g.lineTo(196, 33); g.stroke(); g.beginPath(); g.moveTo(196, 22); g.lineTo(196, 44); g.lineTo(186, 33); g.closePath(); g.fill();
    }).tex, transparent: true, toneMapped: false, depthWrite: false }));
    cardSign.position.set(RX, RY + 0.088, F + 0.081); atm.add(cardSign);
    vslab(0.44, 0.22, 0.04, 0.05, graphite, -0.62, 1.2, F - 0.01);
    const rslot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.012, 0.02), black); rslot.position.set(-0.62, 1.2, F + 0.05); atm.add(rslot);
    ATM.slot = atmW(RX, RY, F + 0.13); ATM.rslot = atmW(-0.62, 1.2, F + 0.05);

    // keypad on a sloped shelf: steel digits, red / yellow / green function keys
    const pad = new THREE.Group(); pad.position.set(0, 0.98, F); pad.rotation.x = 0.5; atm.add(pad);
    const shelf = new THREE.Mesh(flatSlab(0.98, 0.5, 0.04, 0.04, 0.012), graphite); shelf.position.set(0, -0.052, 0.25); shelf.castShadow = shelf.receiveShadow = true; pad.add(shelf);
    const kGeo = new THREE.ExtrudeGeometry(roundRect(0.17, 0.085, 0.02), { depth: 0.018, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 });
    kGeo.rotateX(-Math.PI / 2);
    const kM = new THREE.MeshPhysicalMaterial({ color: 0xdfe3e8, map: brushed, metalness: 0.75, roughness: 0.28 });
    const fCol = { ANNUL: 0xb3261e, CORR: 0xd4a017, VALID: 0x149447 };
    [['1', '2', '3', 'ANNUL'], ['4', '5', '6', 'CORR'], ['7', '8', '9', 'VALID'], ['', '0', '', '']].forEach((r, ri) => r.forEach((l, ci) => {
      const k = new THREE.Group();
      const body = new THREE.Mesh(kGeo, fCol[l] ? new THREE.MeshPhysicalMaterial({ color: fCol[l], roughness: 0.4, clearcoat: 0.4 }) : kM); body.castShadow = true;
      k.add(body);
      if (l) {
        const face = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.075), new THREE.MeshBasicMaterial({ map: keyLabel(l, !!fCol[l]).tex, transparent: true }));
        face.rotation.x = -Math.PI / 2; face.position.y = 0.0245; k.add(face);
        atmKeys[l] = k;
      }
      k.position.set(-0.3 + ci * 0.2, 0, 0.08 + ri * 0.11);
      pad.add(k);
    }));

    // Cash drawer, built like the card reader: a housing with a real opening, a raised mouth with
    // a lit rim, a dark throat, and the steel shutter sliding down INSIDE the mouth. The notes come
    // out of (and go into) a hole, not through a flat panel.
    const DW = 0.8, DH = 0.09, DY = 0.5;
    const dHousing = new THREE.Mesh(new THREE.ExtrudeGeometry(holed(1.04, 0.36, 0.05, DW, DH, 0.016), { depth: 0.05, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 8 }), graphite);
    dHousing.position.set(0, DY, F - 0.01); dHousing.castShadow = dHousing.receiveShadow = true; atm.add(dHousing);
    const dMouth = new THREE.Mesh(new THREE.ExtrudeGeometry(holed(0.92, 0.3, 0.05, DW, DH, 0.016), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 4, curveSegments: 10 }),
      new THREE.MeshPhysicalMaterial({ color: 0x1b1e24, roughness: 0.22, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.9 }));
    dMouth.position.set(0, DY, F + 0.05); dMouth.castShadow = true; atm.add(dMouth);
    const dThroat = new THREE.Mesh(new THREE.BoxGeometry(DW - 0.002, DH - 0.002, 0.094), new THREE.MeshStandardMaterial({ color: 0x030405, roughness: 0.95, side: THREE.BackSide }));
    dThroat.position.set(0, DY, F + 0.052); atm.add(dThroat);
    const dDeep = new THREE.Mesh(new THREE.PlaneGeometry(DW - 0.004, DH - 0.004), new THREE.MeshBasicMaterial({ map: canvasTex(128, 32, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); gr.addColorStop(0, '#0c3a2c'); gr.addColorStop(1, '#010303'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }).tex, toneMapped: false }));
    dDeep.position.set(0, DY, F + 0.005); atm.add(dDeep);
    cashGlow = new THREE.Mesh(new THREE.ShapeGeometry(holed(DW + 0.03, DH + 0.026, 0.022, DW, DH, 0.016), 6), new THREE.MeshBasicMaterial({ color: 0x2fe6b0, transparent: true, opacity: 0.12, toneMapped: false, depthWrite: false }));
    cashGlow.position.set(0, DY, F + 0.0995); atm.add(cashGlow);
    shutter = new THREE.Mesh(new THREE.BoxGeometry(DW - 0.006, DH + 0.004, 0.008), new THREE.MeshPhysicalMaterial({ color: 0x9aa0a8, map: brushed, metalness: 0.9, roughness: 0.3 }));
    shutter.position.set(0, DY, F + 0.072); atm.add(shutter);
    ATM.disp = atmW(0, 0.5, F + 0.05);

    atm.position.set(0, 0, ATM.Z);
    stage.add(atm);
    for (let i = 0; i < NOTE_POOL; i++) { const m = noteMesh(200); atmNotes.push(m); stage.add(m); }
  }

  function drawLeather(g, w, h, base, grain) {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < grain; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 1 + Math.random() * 3;
      g.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${Math.random() * 0.12})` : `rgba(255,220,180,${Math.random() * 0.05})`;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
  }
  function stitch(g, x, y, w, h, r, col = 'rgba(236,206,160,.85)') {
    g.save(); g.setLineDash([10, 7]); g.lineWidth = 3; g.strokeStyle = col; rrPath(g, x, y, w, h, r); g.stroke(); g.restore();
  }
  function buildWallet() {
    wallet = new THREE.Group();
    const Wd = 1.36, D = 0.72, TH = 0.035, GAP = 0.052;
    const grain = canvasTex(256, 256, (g, w, h) => drawLeather(g, w, h, '#808080', 1600)).tex;
    grain.wrapS = grain.wrapT = THREE.RepeatWrapping; grain.encoding = THREE.LinearEncoding;
    const leather = new THREE.MeshPhysicalMaterial({ color: 0x3f1d0c, roughness: 0.64, bumpMap: grain, bumpScale: 0.002, sheen: new THREE.Color(0x24140a), clearcoat: 0.22, clearcoatRoughness: 0.5, envMapIntensity: 0.45 });
    const decal = (draw, flip) => {
      const t = canvasTex(1024, 542, draw);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(Wd - 0.03, D - 0.03), new THREE.MeshPhysicalMaterial({ map: t.tex, transparent: true, roughness: 0.6, clearcoat: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.rotation.x = flip ? Math.PI / 2 : -Math.PI / 2; m.receiveShadow = true;
      return m;
    };
    const base = new THREE.Mesh(flatSlab(Wd, D, 0.07, TH, 0.01), leather); base.castShadow = base.receiveShadow = true; wallet.add(base);
    // inside, bottom: the bill compartment
    const inB = decal((g, w, h) => {
      drawLeather(g, w, h, '#74401f', 5000);
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(0,0,0,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      stitch(g, 18, 18, w - 36, h - 36, 34);
    });
    inB.position.y = TH + 0.0112; wallet.add(inB);
    // The bill pocket: a real leather panel over the front part of the inside, closed at the sides,
    // open toward the fold. Notes slide in under it and only their back part stays visible, as in a
    // real wallet (they used to lie on top of the leather, and showed at the sides once closed).
    const inside = TH + 0.012, zLine = -D / 2 + 0.62 * D, PD = D / 2 - zLine, PY = inside + 0.024, PT = 0.012;
    const pocket = new THREE.Mesh(flatSlab(Wd - 0.03, PD, 0.05, PT, 0.004), leather);
    pocket.position.set(0, PY, zLine + PD / 2); pocket.castShadow = pocket.receiveShadow = true; wallet.add(pocket);
    const pocketTop = (() => {
      const t = canvasTex(1024, Math.round(1024 * PD / (Wd - 0.03)), (g, w, h) => {
        drawLeather(g, w, h, '#6f3d1d', 2600);
        const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,220,170,.10)'); gr.addColorStop(0.12, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.12)');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
        g.save(); g.setLineDash([10, 7]); g.lineWidth = 3; g.strokeStyle = 'rgba(236,206,160,.75)';
        g.beginPath(); g.moveTo(26, 22); g.lineTo(w - 26, 22); g.stroke();
        g.beginPath(); g.moveTo(26, 22); g.lineTo(26, h - 22); g.lineTo(w - 26, h - 22); g.lineTo(w - 26, 22); g.stroke(); g.restore();
        g.fillStyle = 'rgba(232,196,120,.75)'; g.font = '600 22px Georgia, serif'; g.textAlign = 'center';
        if ('letterSpacing' in g) g.letterSpacing = '6px';
        g.fillText('MONEY VAULT · GENUINE LEATHER', w / 2, h * 0.6);
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(Wd - 0.035, PD - 0.006), new THREE.MeshPhysicalMaterial({ map: t.tex, roughness: 0.6, clearcoat: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.rotation.x = -Math.PI / 2; m.receiveShadow = true; return m;
    })();
    pocketTop.position.set(0, PY + PT + 0.0102, zLine + PD / 2); wallet.add(pocketTop);
    // the sides: thin leather gussets along the whole depth, up to the pocket, so the cash never
    // shows at the sides, open or closed
    [-1, 1].forEach(side => {
      const gs = new THREE.Mesh(new THREE.BoxGeometry(0.03, PY + PT - TH, D - 0.05), leather);
      gs.position.set(side * (Wd / 2 - 0.03), TH + (PY + PT - TH) / 2, 0); gs.castShadow = true; wallet.add(gs);
    });
    lid = new THREE.Group(); lid.position.set(0, TH + GAP, -D / 2); wallet.add(lid);
    const top = new THREE.Mesh(flatSlab(Wd, D, 0.07, TH, 0.01), leather); top.position.z = D / 2; top.castShadow = top.receiveShadow = true; lid.add(top);
    const outer = decal((g, w, h) => {
      g.clearRect(0, 0, w, h);
      stitch(g, 18, 18, w - 36, h - 36, 34);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 120px Georgia, serif';
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillText('MV', w / 2 + 3, h / 2 + 4);
      g.fillStyle = 'rgba(255,214,160,.16)'; g.fillText('MV', w / 2 - 2, h / 2 - 2);
    });
    outer.position.set(0, TH + 0.0112, D / 2); lid.add(outer);
    // inside of the lid: three card pockets with cards peeking out
    const inL = decal((g, w, h) => {
      drawLeather(g, w, h, '#7a4524', 5000);
      stitch(g, 18, 18, w - 36, h - 36, 34);
      [['#1b5d55', 70], ['#c99a3a', 400], ['#26304a', 730]].forEach(([c, x]) => {
        rrPath(g, x, 70, 230, 150, 14); g.fillStyle = c; g.fill();
        g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(x + 20, 100, 70, 10);
      });
      for (let i = 0; i < 3; i++) {
        const y = 150 + i * 46;
        g.fillStyle = '#6a3b1e'; g.fillRect(40, y, w - 80, h - y - 40);
        g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(40, y, w - 80, 4);
        g.save(); g.setLineDash([10, 7]); g.lineWidth = 3; g.strokeStyle = 'rgba(236,206,160,.6)'; g.beginPath(); g.moveTo(52, y + 16); g.lineTo(w - 52, y + 16); g.stroke(); g.restore();
      }
    }, true);
    inL.position.set(0, -0.0112, D / 2); lid.add(inL);
    // the fold: a rounded leather spine along the hinge
    const r = (TH + GAP) / 2 + 0.014;
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Wd - 0.05, 24, 1, false, Math.PI, Math.PI), leather);
    spine.rotation.z = Math.PI / 2; spine.position.set(0, (TH + GAP) / 2, -D / 2 + 0.004); spine.castShadow = true;
    wallet.add(spine);
    wallet.userData = { inside, back: 0.36 };
    stage.add(wallet);
  }

  const LID_OPEN = -2.0;
  function lidAngle(t, closeAt, closeEnd) {
    if (t < closeAt) return LID_OPEN;
    const k = seg(t, closeAt, closeEnd), after = t - closeEnd;
    return LID_OPEN * (1 - E.inOut(k)) + (after > 0 ? -0.05 * Math.exp(-after * 9) * Math.abs(Math.sin(after * 22)) : 0);
  }
  // where note i lies inside the wallet (world space)
  function walletSpot(i) {
    wallet.updateMatrixWorld(true);
    return wallet.localToWorld(V3([-0.03, 0.04, -0.02, 0.02][i % 4] + 0.01 * Math.sin(i * 2.3), wallet.userData.inside + 0.0016 * i, [0.03, -0.01, 0.02, 0][i % 4] + 0.008 * Math.cos(i * 1.7)));
  }
  // A note's way into the wallet ends with a slide: it comes in flat, a little above the cash and
  // back toward the fold, then slides forward under the pocket's leather (it never passes through).
  const TUCK = 0.78;   // share of the way spent reaching that point; the rest is the slide
  function walletTuck(spot) {
    wallet.updateMatrixWorld(true);
    const back = V3(0, 0, -1).applyQuaternion(wallet.quaternion).multiplyScalar(wallet.userData.back * wallet.scale.x);
    return spot.clone().add(back).add(V3(0, 0.03 * wallet.scale.x, 0));
  }
  function intoWallet(from, ctrl, spot, k) {
    if (k < TUCK) return bez(from, ctrl, walletTuck(spot), k / TUCK);
    return walletTuck(spot).lerp(spot, E.inOut((k - TUCK) / (1 - TUCK)));
  }
  function outOfWallet(spot, ctrl, to, k) {
    if (k < 1 - TUCK) return spot.clone().lerp(walletTuck(spot), E.inOut(k / (1 - TUCK)));
    return bez(walletTuck(spot), ctrl, to, (k - (1 - TUCK)) / TUCK);
  }
  // where coin i rests inside the wallet, on top of n notes
  function walletCoinSpot(i, n) {
    wallet.updateMatrixWorld(true);
    return wallet.localToWorld(V3([-0.42, -0.12, 0.18, 0.46, -0.27, 0.03, 0.33][i], wallet.userData.inside + 0.0016 * n + 0.014, [-0.07, -0.09, -0.07, -0.09, -0.22, -0.2, -0.22][i]));
  }
  // the notes an ATM or wallet scene moves: the exact notes of the amount, on the first pool meshes
  function useAtmNotes(plan) {
    atmNotes.forEach((m, i) => { if (plan.noteItems[i]) setNote(m, plan.noteItems[i].v); });
    return atmNotes.slice(0, plan.noteItems.length);
  }
  const atmScreenAt = d => { drawATMScreen(atmScreen.g, 1024, 640, d); atmScreen.tex.needsUpdate = true; };
  const sideDepth = (t, t0) => (t < t0 ? 0 : t < t0 + 0.06 ? (t - t0) / 0.06 : Math.max(0, 1 - (t - t0 - 0.06) / 0.14)) * 0.012;
  function atmLighting(okPhase, since, t) {
    atmScreenLight.color.set(okPhase ? 0x3dff8e : 0x6fa8ff);
    atmScreenLight.intensity = okPhase ? 0.5 + 1.4 * Math.exp(-since * 2.2) : 0.4 + 0.05 * Math.sin(t * 3);
  }
  let noteScale = 1;
  function noteFlight(m, p, yaw, k, t, air) {
    m.scale.setScalar(noteScale);
    m.position.copy(p);
    m.quaternion.copy(quat(0, yaw, 0));
    bendNote(m, air ? 0.045 * Math.sin(k * Math.PI) : 0, t * 14, air ? 0.04 : 0);
  }
  // the ATM's printed receipt slides out of the slot on the left
  function atmReceipt(t, t0, t1) {
    slip.visible = t >= t0;
    slip.scale.setScalar(0.5);
    const k = E.out(seg(t, t0, t1)), jit = t > t0 && t < t1 ? (t * 31 % 1) * 0.004 : 0;
    place(slip, ATM.rslot.clone().add(V3(0, -0.012 - 0.03 * k, -0.24 + 0.47 * k - jit)), quat(0.18 + 0.12 * k, 0, 0));
  }
  const countUp = (o, p) => o.masked ? o.amountFr : frAmount(nfFr.format(Math.round(o.amount * E.out(p) * 100) / 100)) + (o.cur ? ' ' + o.cur : '');

  const ATM_CARD = 0.62;
  function atmScript(o, kind) {
    atm.scale.setScalar(1); atm.rotation.set(0, 0, 0); atm.position.set(0, 0, ATM.Z);
    const usesCard = kind === 'withdraw' || kind === 'transfer';
    const d = { phase: 'welcome', clock: o.clock, amount: o.amountFr, counted: o.amountFr, t: 0, p: 0, pin: 0, since: 0, choice: '', from: o.from, to: o.to };
    const pinKeys = Array.from({ length: 4 }, () => String(Math.floor(Math.random() * 10)));
    const A = kind === 'withdraw'
      ? { insert: 1.3, inDone: 1.62, pinStart: 2.1, pinTimes: [2.35, 2.6, 2.85, 3.1], ok: 3.4, menu: 3.45, choose: 3.8, proc: 4.05, eject: 4.6, count: 5.3, open: 5.9, out: 6.05, lift: 6.8, landed: 7.6, close: 7.75, closed: 8.25, print: 8.3, T: 9.6 }
      : kind === 'transfer'
        ? { insert: 1.3, inDone: 1.62, pinStart: 2.1, pinTimes: [2.35, 2.6, 2.85, 3.1], ok: 3.4, menu: 3.45, choose: 3.8, proc: 4.05, done: 4.7, eject: 5.0, print: 5.3, T: 7.0 }
        : kind === 'deposit'
          ? { open: 0.4, opened: 1.0, shutter: 0.9, lift: 1.4, arrive: 2.3, inside: 2.85, shut: 2.95, count: 3.15, ok: 4.35, close: 4.7, closed: 5.2, print: 4.8, T: 6.8 }
          : { count: 0.9, counted: 2.6, ok: 2.9, print: 3.3, T: 5.4 };
    const choice = kind === 'withdraw' ? 'L0' : 'L2';
    const startC = V3(2.6, 1.7, 1.6), startQ = quat(-1.0, 1.3, 0.4), insQ = quat(0, Math.PI / 2, 0);
    const pre = ATM.slot.clone().add(V3(0, 0, 0.62)), inn = ATM.slot.clone().add(V3(0, 0, -0.31));
    const shot = shotPath(
      kind === 'withdraw' ? [
        { t: 0, pos: [0.9, 2.3, 5.8], look: [0, 1.35, -0.7] },
        { t: 1.2, pos: [1.15, 1.6, 2.2], look: [0.45, 1.2, -0.6] },
        { t: 2.1, pos: [0.1, 2.25, 2.05], look: [0, 1.38, -0.6] },
        { t: 3.3, pos: [0.08, 2.2, 1.95], look: [0, 1.42, -0.62] },
        { t: 3.9, pos: [0.05, 2.0, 1.65], look: [0, 1.75, -0.75] },
        { t: 4.6, pos: [0.5, 1.75, 2.3], look: [0.25, 1.2, -0.65] },
        { t: 5.9, pos: [0.1, 1.25, 2.2], look: [-0.1, 0.45, -0.4] },
        { t: 7.3, pos: [0.05, 1.55, 2.35], look: [-0.35, 0.15, 0.0] },
        { t: 9.6, pos: [0.25, 1.95, 3.0], look: [-0.3, 0.45, -0.25] }
      ] : kind === 'transfer' ? [
        { t: 0, pos: [0.9, 2.3, 5.8], look: [0, 1.35, -0.7] },
        { t: 1.2, pos: [1.15, 1.6, 2.2], look: [0.45, 1.2, -0.6] },
        { t: 2.1, pos: [0.1, 2.15, 1.95], look: [0, 1.3, -0.6] },
        { t: 3.3, pos: [0.08, 2.1, 1.85], look: [0, 1.35, -0.62] },
        { t: 3.9, pos: [0.05, 2.0, 1.65], look: [0, 1.75, -0.75] },
        { t: 5.0, pos: [0.1, 2.0, 1.95], look: [0, 1.75, -0.75] },
        { t: 7.0, pos: [0.3, 1.9, 2.6], look: [-0.15, 1.45, -0.7] }
      ] : kind === 'deposit' ? [
        { t: 0, pos: [0.5, 1.9, 3.6], look: [-0.35, 0.3, 0.0] },
        { t: 1.3, pos: [0.2, 1.4, 2.5], look: [-0.3, 0.25, 0.05] },
        { t: 2.8, pos: [0.1, 1.25, 2.25], look: [-0.1, 0.45, -0.45] },
        { t: 3.4, pos: [0.1, 2.0, 2.0], look: [0, 1.75, -0.72] },
        { t: 5.0, pos: [0.15, 2.0, 2.3], look: [0, 1.6, -0.72] },
        { t: 6.8, pos: [0.4, 1.95, 2.9], look: [-0.15, 1.3, -0.6] }
      ] : [
        { t: 0, pos: [0.9, 2.3, 5.4], look: [0, 1.45, -0.7] },
        { t: 1.0, pos: [0.15, 2.0, 2.0], look: [0, 1.85, -0.72] },
        { t: 3.2, pos: [0.05, 1.98, 1.8], look: [0, 1.85, -0.72] },
        { t: 5.4, pos: [0.3, 1.9, 2.6], look: [-0.15, 1.45, -0.6] }
      ]);
    // the wallet waits in front of the machine: open for a withdrawal, closed for a deposit
    wallet.visible = kind === 'withdraw' || kind === 'deposit';
    wallet.position.set(-0.5, 0, 0.3); wallet.rotation.set(0, 0.32, 0); wallet.scale.setScalar(0.62);
    noteScale = 0.62;
    lid.rotation.x = kind === 'withdraw' ? LID_OPEN : 0;
    // an ATM only handles notes; the coins of an odd amount still show in the chips
    const moved = useAtmNotes(cashPlan(o.amount));
    const stackIn = moved.map((m, i) => walletSpot(i));
    const yawIn = moved.map((m, i) => 0.32 + [0.04, -0.05, 0.08, -0.02][i % 4] + 0.03 * Math.sin(i * 2.9));
    const NL = 0.6 * noteScale;   // half the length of a note
    const printAt = t => { if (t >= A.print) { atmReceipt(t, A.print, A.print + 0.9); o.once('pr', () => sfx.printer(0.9)); } };
    return {
      T: A.T, shot,
      anchor: () => (slip.visible ? slip.position.clone() : ATM.rslot.clone()),
      update(t) {
        introStage(t, atm);
        d.t = t;
        Object.values(atmKeys).forEach(k => (k.position.y = 0));
        sideKeys.L.concat(sideKeys.R).forEach(k => (k.position.z = k.userData.z));
        let ok = false, okSince = 0;
        readerGlow.material.opacity = 0.18;
        cashGlow.material.opacity = 0.1;
        shutter.position.y = 0.5;
        atmNotes.forEach(m => (m.visible = false));
        slip.visible = false;
        card.visible = false;
        if (usesCard) {
          let p, q;
          if (t < A.insert) { const k = E.inOut(seg(t, 0.25, A.insert)); p = bez(startC, V3(1.6, 1.3, 1.8), pre, k); q = qa.copy(startQ).slerp(insQ, k).clone().multiply(quat(Math.sin(t * 7) * 0.05 * (1 - k), 0, Math.sin(t * 5) * 0.04 * (1 - k))); }
          else if (t < A.eject) { const k = seg(t, A.insert, A.inDone); p = pre.clone().lerp(inn, E.inOut(k) + Math.sin(Math.PI * k) * 0.03); q = insQ; }
          else if (t < A.eject + 0.35) { p = inn.clone().lerp(pre, E.out(seg(t, A.eject, A.eject + 0.35))); q = insQ; }
          else { const k = E.inOut(seg(t, A.eject + 0.35, A.eject + 1.0)); p = bez(pre, V3(1.3, 1.6, 1.6), V3(2.8, 1.9, 1.8), k); q = qa.copy(insQ).slerp(quat(-0.9, -1.4, 0.6), k).clone(); }
          card.visible = t > 0.2 && t < A.eject + 1.0;
          card.scale.setScalar(ATM_CARD);   // true to the reader: a little narrower than its opening
          place(card, p, q);
          if (t >= A.insert) o.once('insert', () => sfx.insert());
          if (t >= A.eject) o.once('eject', () => { sfx.insert(); o.caption('Take your card', `${o.amountText} · ${o.from}`, false); });
          readerGlow.material.opacity = t < A.insert || (t > A.eject - 0.2 && t < A.eject + 0.6) ? 0.35 + 0.35 * Math.sin(t * 9) : 0.12;
          A.pinTimes.forEach((tt, i) => { atmKeys[pinKeys[i]].position.y = -Math.max(-atmKeys[pinKeys[i]].position.y, keyDepth(t, tt)); if (t >= tt) o.once('k' + i, () => sfx.key()); });
          atmKeys.VALID.position.y = -keyDepth(t, A.ok);
          if (t >= A.ok) o.once('ok', () => sfx.key());
          const sk = sideKeys.L[choice === 'L0' ? 0 : 2];
          sk.position.z = sk.userData.z - sideDepth(t, A.choose);
          if (t >= A.choose) o.once('side', () => sfx.key());
          d.pin = A.pinTimes.filter(x => t >= x + 0.03).length;
          d.p = seg(t, A.inDone, A.pinStart);
          d.choice = t >= A.choose ? choice : '';
          if (t >= A.pinStart) o.once('cap-pin', () => o.caption('Enter your PIN', `${o.amountText} · ${o.from}`, false));
        }
        if (kind === 'withdraw') {
          d.phase = t < A.inDone ? 'welcome' : t < A.pinStart ? 'reading' : t < A.menu ? 'pin' : t < A.proc ? 'menu' : t < A.eject ? 'processing' : t < A.count ? 'takecard' : t < A.open ? 'counting' : t < A.landed ? 'takecash' : 'thanks';
          if (t >= A.count) o.once('count', () => noise({ dur: 0.55, vol: 0.035, freq: 2600, q: 0.8, steps: 20 }));
          if (t >= A.open) o.once('open', () => { noise({ dur: 0.18, vol: 0.03, freq: 900, q: 1.2, sweep: 400 }); o.caption('Take your cash', `${o.amountText} · ${o.from} → ${o.to}`, false); });
          const so = E.inOut(seg(t, A.open, A.open + 0.18)) * (1 - E.inOut(seg(t, A.landed, A.landed + 0.2)));
          shutter.position.y = 0.5 - 0.097 * so;
          cashGlow.material.opacity = 0.1 + so * (0.45 + 0.25 * Math.sin(t * 8));
          if (t >= A.landed) o.once('cash', () => o.showCash());
          const disp = ATM.disp;
          moved.forEach((m, i) => {
            const t0 = A.lift + i * 0.08, k = seg(t, t0, A.landed + i * 0.05);
            m.visible = t >= A.out;
            const outK = E.out(seg(t, A.out, A.out + 0.45));
            const stuck = V3(0.004 * i, disp.y + 0.005 * i, disp.z - NL - 0.05 + 0.42 * outK);
            if (k <= 0) { noteFlight(m, stuck, Math.PI / 2, 0, t, false); return; }
            // pulled straight out of the drawer, then carried in an arc down into the wallet
            const pull = E.inOut(clamp01(k / 0.3)), pulled = stuck.clone().add(V3(0, 0.02, 0.45 * pull));
            const arcK = E.inOut(clamp01((k - 0.3) / 0.7));
            const p = arcK > 0 ? intoWallet(pulled, V3(-0.15, 0.85, 0.25), stackIn[i], arcK) : pulled;
            if (k >= 1) { const after = t - (A.landed + i * 0.05); p.y += Math.sin(after * 22) * 0.008 * Math.exp(-after * 9); }
            noteFlight(m, p, Math.PI / 2 + (yawIn[i] - Math.PI / 2) * arcK, arcK, t, k < 1);
            if (k > 0.3) o.once('sw' + i, () => sfx.swish());
          });
          lid.rotation.x = lidAngle(t, A.close, A.closed);
          if (t >= A.closed) o.once('thump', () => sfx.thump());
          if (t >= A.closed + 0.1) o.once('done', () => { sfx.chime(); o.caption('Cash in your wallet', `${o.amountText} · ${o.from} → ${o.to}`, true); });
          spark(t, A.closed + 0.1, wallet.position.clone().add(V3(0, 0.14, 0)), 0xffcf6b, 0.9);
          ok = d.phase === 'thanks'; okSince = t - A.landed;
          d.since = okSince;
          printAt(t);
        } else if (kind === 'transfer') {
          d.phase = t < A.inDone ? 'welcome' : t < A.pinStart ? 'reading' : t < A.menu ? 'pin' : t < A.proc ? 'menu' : t < A.done ? 'processing' : 'transfer-ok';
          d.since = t - A.done; ok = t >= A.done; okSince = d.since;
          if (t >= A.done) o.once('done', () => { sfx.beep(); o.caption('Transfer done', `${o.amountText} · ${o.from} → ${o.to}`, true); });
          spark(t, A.done, atmW(0, 1.9, ATM.F + 0.1), 0x3dff8e, 1.3);
          printAt(t);
        } else if (kind === 'deposit') {
          d.phase = t < A.count ? 'deposit-open' : t < A.ok ? 'deposit-count' : 'deposit-ok';
          d.p = seg(t, A.count, A.ok - 0.15);
          d.counted = countUp(o, d.p);
          d.since = t - A.ok; ok = t >= A.ok; okSince = d.since;
          lid.rotation.x = t < A.close ? LID_OPEN * E.inOut(seg(t, A.open, A.opened)) : lidAngle(t, A.close, A.closed);
          if (t >= A.open) o.once('wopen', () => noise({ dur: 0.25, vol: 0.02, freq: 700, q: 0.6, sweep: 1500 }));
          const so = E.inOut(seg(t, A.shutter, A.shutter + 0.2)) * (1 - E.inOut(seg(t, A.shut, A.shut + 0.2)));
          shutter.position.y = 0.5 - 0.097 * so;
          cashGlow.material.opacity = 0.1 + so * (0.45 + 0.25 * Math.sin(t * 8));
          if (t >= A.shutter) o.once('sh', () => noise({ dur: 0.18, vol: 0.03, freq: 900, q: 1.2, sweep: 400 }));
          if (t >= A.lift) o.once('cash', () => o.showCash());
          const disp = ATM.disp;
          moved.forEach((m, i) => {
            const t0 = A.lift + i * 0.08, k = seg(t, t0, A.arrive + i * 0.05), kin = E.inOut(seg(t, A.arrive + i * 0.05, A.inside));
            m.visible = t < A.inside + 0.05;
            const mouth = V3(0.004 * i, disp.y + 0.005 * i, disp.z + NL + 0.02);
            if (k <= 0) { noteFlight(m, stackIn[i], yawIn[i], 0, t, false); return; }
            if (k < 1) {
              const ke = E.inOut(k);
              noteFlight(m, outOfWallet(stackIn[i], V3(-0.15, 0.9, 0.2), mouth, ke), yawIn[i] + (Math.PI / 2 - yawIn[i]) * ke, ke, t, true);
              o.once('sw' + i, () => sfx.swish());
              return;
            }
            noteFlight(m, mouth.clone().add(V3(0, 0, -(2 * NL + 0.1) * kin)), Math.PI / 2, 0, t, false);
          });
          if (t >= A.count) o.once('count', () => noise({ dur: 1.0, vol: 0.035, freq: 2600, q: 0.8, steps: 34 }));
          if (t >= A.ok) o.once('okd', () => { sfx.chime(); o.caption('Deposit accepted', `${o.amountText} · ${o.from} → ${o.to}`, true); });
          spark(t, A.ok, atmW(0, 1.9, ATM.F + 0.1), 0x3dff8e, 1.3);
          if (t >= A.closed) o.once('thump', () => sfx.thump());
          printAt(t);
        } else {
          d.p = seg(t, A.count, A.counted);
          d.counted = countUp(o, d.p);
          d.phase = t < A.ok ? 'credit' : 'credit-ok';
          d.since = t - A.ok; ok = t >= A.ok; okSince = d.since;
          if (t >= A.count) o.once('tick', () => noise({ dur: 1.6, vol: 0.012, freq: 3800, q: 2, steps: 26 }));
          if (t >= A.ok) o.once('okc', () => { sfx.chime(); o.caption('Money received', `${o.amountText} · ${o.to}`, true); });
          spark(t, A.ok, atmW(0, 1.9, ATM.F + 0.1), 0x3dff8e, 1.3);
          printAt(t);
        }
        atmLighting(ok, okSince, t);
        atmScreenAt(d);
      }
    };
  }

  // Money in on a cash account: notes are handed over into the open wallet, which folds shut.
  function walletScript(o) {
    wallet.visible = true;
    wallet.position.set(0, 0, 0.1); wallet.rotation.set(0, -0.12, 0); wallet.scale.setScalar(1);
    lid.rotation.x = LID_OPEN;
    noteScale = 1;
    const plan = cashPlan(o.amount);
    const moved = useAtmNotes(plan), coinMeshes = pickCoins(plan.coinItems);
    const nN = moved.length, nC = coinMeshes.length;
    const spots = moved.map((m, i) => walletSpot(i));
    const gap = nN ? Math.min(0.45, 1.5 / nN) : 0;
    const noteT0 = moved.map((m, i) => 0.45 + i * gap);
    const notesEnd = nN ? noteT0[nN - 1] + 0.75 : 0.3;
    const coinT0 = coinMeshes.map((c, i) => notesEnd - (nN ? 0.2 : 0) + 0.2 + i * 0.14);
    const coinSpots = coinMeshes.map((c, i) => walletCoinSpot(i, nN));
    const coinsEnd = nC ? coinT0[nC - 1] + 0.6 : 0;
    const close = Math.max(2.55, notesEnd + 0.2, coinsEnd + 0.2);
    const A = { close, closed: close + 0.5, T: close + 2.05 };
    const from = V3(2.2, 1.5, 1.2);
    const shot = shotPath([
      { t: 0, pos: [1.6, 3.0, 3.8], look: [0.05, 0, 0.1] },
      { t: 2.2, pos: [0.7, 2.75, 2.9], look: [0, 0, 0.1] },
      { t: 4.6, pos: [0.45, 3.05, 2.85], look: [0, 0, 0.1] }
    ]);
    return {
      T: A.T, shot,
      anchor: () => wallet.position.clone().add(V3(0, 0.12, 0)),
      update(t) {
        wallet.scale.setScalar(0.85 + 0.15 * E.back(seg(t, 0, 0.6)));
        atmNotes.forEach(m => (m.visible = false));
        coins.forEach(c => (c.visible = false));
        moved.forEach((m, i) => {
          const t0 = noteT0[i], k = seg(t, t0, t0 + 0.75), ke = E.inOut(k);
          m.visible = t >= t0;
          if (k <= 0) return;
          const p = intoWallet(from, V3(0.7 - (i % 3) * 0.15, 1.1, 0.5), spots[i], ke);
          if (k >= 1) { const after = t - (t0 + 0.75); p.y += Math.sin(after * 22) * 0.008 * Math.exp(-after * 9); }
          noteFlight(m, p, -0.12 + [0.05, -0.06, 0.09][i % 3] + 0.03 * Math.sin(i * 2.9) + (1 - ke) * 0.9, ke, t, k < 1);
          o.once('sw' + i, () => sfx.swish());
        });
        // the coins are dropped in after the notes, spinning, and settle flat
        coinMeshes.forEach((c, i) => {
          const t0 = coinT0[i], k = seg(t, t0, t0 + 0.5);
          c.visible = t >= t0;
          if (k <= 0) return;
          c.scale.setScalar(c.userData.d * 0.7 * wallet.scale.x);   // true to size next to the notes
          const land = coinSpots[i].clone().add(V3(0, c.userData.half * 0.7, 0));
          const p = bez(from.clone().add(V3(0, 0.2, 0)), V3(0.5 - i * 0.1, 0.9, 0.5), land, E.in(k) * 0.6 + k * 0.4);
          if (k >= 1) { const after = t - (t0 + 0.5); p.y += Math.abs(Math.sin(after * 26)) * 0.025 * Math.exp(-after * 10); o.once('cl' + i, () => sfx.clink()); }
          c.position.copy(p);
          c.quaternion.setFromEuler(new THREE.Euler((1 - k) * (7 + i), (1 - k) * 5 + i, 0, 'YXZ'));
        });
        if (t >= notesEnd - 0.3) o.once('cash', () => o.showCash());
        lid.rotation.x = lidAngle(t, A.close, A.closed);
        if (t >= A.closed) o.once('thump', () => sfx.thump());
        if (t >= A.closed + 0.1) o.once('okw', () => { sfx.chime(); o.caption('Cash in your wallet', `${o.amountText} · ${o.to}`, true); });
        spark(t, A.closed + 0.1, wallet.position.clone().add(V3(0, 0.2, 0)), 0xffcf6b, 1.3);
      }
    };
  }

  // ---------- player ----------
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function screenPoint(v) {
    const p = v.clone().project(camera);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  }

  // The app's 3D background is fully covered while a scene plays: pause it, so the graphics card
  // only draws one 3D scene at a time.
  const bgHold = on => { if (typeof Scene3D !== 'undefined' && Scene3D.hold) Scene3D.hold('payfx', on); };

  function finish(result = 'approve') {
    if (!active) return;
    const a = active; active = null;
    bgHold(false);
    cancelAnimationFrame(raf);
    clearTimeout(a.safety);
    if (a.unwatch) a.unwatch();
    removeEventListener('keydown', a.onKey);
    overlay.classList.remove('on');
    setTimeout(() => {
      if (active) return;
      overlay.hidden = true;
      overlay.classList.remove('review', 'ok');
      review.className = 'payfx-review'; review.innerHTML = '';
    }, 420);
    a.resolve(result);
  }

  // When the scene ends (or you tap to skip), the receipt lifts off the counter into a readable
  // paper ticket with the real transaction on it, and waits for you to approve it.
  function toReview() {
    const a = active;
    if (!a || a.phase !== 'play') return;
    a.phase = 'review';
    clearTimeout(a.safety);
    if (a.unwatch) a.unwatch();
    // Normally the first drawn frame already showed the overlay. When frames never came (the
    // safety net fired in a background tab), it must be shown here, or the receipt would wait in
    // an invisible layer that blocks every click.
    overlay.classList.add('on');
    cancelAnimationFrame(raf); clearTimeout(a.safety);
    a.render(a.script.T);
    const from = a.script.anchor ? screenPoint(a.script.anchor()) : { x: innerWidth / 2, y: innerHeight * 0.75 };
    const r = a.ticket;
    const rows = r.rows.map(([l, v, c], i) => `<div class="rc-row" style="--d:${i}"><dt>${escH(l)}</dt><dd>${c ? `<i style="--c:${escH(c)}"></i>` : ''}${escH(v || '-')}</dd></div>`).join('');
    let bars = '', x = 0;
    while (x < 236) { const bw = 1 + Math.floor(Math.random() * 4); if (Math.random() > 0.3) bars += `<rect x="${x}" y="0" width="${bw}" height="34"/>`; x += bw + 1 + Math.floor(Math.random() * 3); }
    review.innerHTML = `
      <div class="rc-card" style="--sx:${Math.round(from.x - innerWidth / 2)}px;--sy:${Math.round(from.y - innerHeight / 2)}px">
        <div class="rc-paper">
          <div class="rc-brand">MONEY VAULT</div>
          <div class="rc-copy">Customer copy · ${escH(r.clock)}</div>
          <div class="rc-kind" style="--c:${escH(r.color)}"><i></i>${escH(r.kind)}</div>
          <div class="rc-amount ${r.sign === '+' ? 'in' : r.sign === '-' ? 'out' : ''}">${escH(r.amount)}</div>
          <div class="rc-rule"></div>
          <dl class="rc-rows">${rows}</dl>
          <div class="rc-rule"></div>
          <svg class="rc-bar" viewBox="0 0 236 34" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>
          <div class="rc-foot">${escH(r.foot)}</div>
          <div class="rc-stamp" aria-hidden="true"><span>Approved</span></div>
        </div>
      </div>
      <div class="rc-actions">
        <button type="button" class="rc-btn ghost" data-rc="edit">Edit</button>
        <button type="button" class="rc-btn primary" data-rc="ok"><span>Approve</span><b aria-hidden="true">↵</b></button>
      </div>`;
    overlay.classList.add('review');
    review.hidden = false;
    void review.offsetWidth;
    review.classList.add('in');
    sfx.swish();
    const approve = () => {
      if (a.phase !== 'review') return;
      a.phase = 'closing';
      review.classList.add('stamped');
      sfx.stamp();
      try { navigator.vibrate && navigator.vibrate(14); } catch {}
      setTimeout(() => review.classList.add('out'), 700);
      setTimeout(() => finish('approve'), 900);
    };
    const edit = () => {
      if (a.phase !== 'review') return;
      a.phase = 'closing';
      review.classList.add('out');
      setTimeout(() => finish('edit'), 220);
    };
    review.querySelector('[data-rc="ok"]').addEventListener('click', approve);
    review.querySelector('[data-rc="edit"]').addEventListener('click', edit);
    a.onKey = e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); approve(); } };
    addEventListener('keydown', a.onKey);
    setTimeout(() => { const b = review.querySelector('[data-rc="ok"]'); b && b.focus({ preventScroll: true }); }, 500);
  }

  const KIND_LINE = {
    card: m => (m === 'tap' ? 'Card payment · Contactless' : 'Card payment · Chip + PIN'),
    cash: () => 'Cash payment · Notes and coins',
    withdraw: () => 'ATM · Cash withdrawal',
    deposit: () => 'ATM · Cash deposit',
    transfer: () => 'ATM · Transfer between accounts',
    credit: () => 'Money in · Bank transfer',
    wallet: () => 'Money in · Cash'
  };

  // opts: { kind: 'pay'|'withdraw'|'deposit'|'transfer'|'credit'|'wallet', method: 'card'|'cash' (pay only),
  //         amount, amountText, account, from, to, cardStyle, title, date (ISO), color, sign, rows: [[label, value, colour?]] }
  // init() that never throws: if the graphics card refuses a 3D context (driver, too many
  // contexts, GPU lost), the money animations are simply skipped from then on.
  let broken = false;
  function safeInit() {
    if (broken) return false;
    try { return init(); } catch (err) { broken = true; console.warn('PayFX: 3D scenes unavailable', err); return false; }
  }

  function play(opts) {
    if (reduced || !safeInit()) return Promise.resolve('approve');
    if (active) finish();
    // Every moment of the scene is drawn once before it starts, on a throwaway copy (silent, not
    // shown), so a part that only appears midway (the card at the terminal, the PIN, the receipt)
    // is ready and the scene never stalls on it. A copy, because drawing a moment also fires its
    // one-time events (captions, the printer, sounds), which the real scene must keep for itself.
    // Quick when the scenes were prepared before the vault opened.
    muted = true;
    try {
      const pre = setup({ ...opts, cardStyle: opts.cardStyle || 'insert' });
      for (const f of [0.3, 0.6, 1]) { effectsBegin(); pre.script.update(pre.script.T * f); applyCam(pre.script.shot, pre.script.T * f); syncLights(); R.render(scene, camera); }
    } catch (err) { console.warn('PayFX pre-draw', err); }
    finally { muted = false; }
    const { script, ticket } = setup(opts);
    bgHold(true);
    overlay.hidden = false;
    overlay.classList.remove('review', 'ok');
    review.hidden = true; review.className = 'payfx-review';
    return new Promise(resolve => {
      const render = t => { effectsBegin(); script.update(t); applyCam(script.shot, t); syncLights(); R.render(scene, camera); };
      active = { resolve, phase: 'play', script, render, ticket };
      render(0);
      // The clock adds up the time between frames, at most 50 ms per frame: if the screen hitches
      // the scene pauses and goes on, it never jumps ahead (it used to skip straight to the
      // receipt after a long hitch).
      let last = 0, t = 0;
      const tick = now2 => {
        if (!active || active.frozen || active.phase !== 'play') return;
        if (!last) { last = now2; overlay.classList.add('on'); }
        t += Math.min(now2 - last, 50) / 1000;
        last = now2;
        armSafety();
        if (t >= script.T) return toReview();
        render(t);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      // Safety net: only if the frames really stop (the tab hidden, battery saver), the receipt
      // still shows instead of the scene hanging over the app. A hitch never triggers it.
      const armSafety = () => {
        clearTimeout(active.safety);
        active.safety = setTimeout(() => { if (active && !active.frozen && active.phase === 'play') toReview(); }, document.hidden ? 300 : 6000);
      };
      armSafety();
      const hideWatch = () => { if (document.hidden) armSafety(); };
      document.addEventListener('visibilitychange', hideWatch);
      active.unwatch = () => document.removeEventListener('visibilitychange', hideWatch);
      // test hooks: freeze on one exact moment of the timeline, or jump to the receipt
      active.seek = t => { cancelAnimationFrame(raf); clearTimeout(active.safety); active.frozen = true; overlay.classList.add('on'); render(t); };
    });
  }

  // Draws every scene once, off screen and silent, so the shaders, textures and shadow maps are
  // ready before the first real transaction. Runs one scene per step and calls onStep(done, total)
  // in between, so a loading screen can keep moving. Safe to call more than once.
  // With { idle: true } (used after the vault opens) each scene waits for a quiet moment: the page
  // visible, no tap, key or scroll for 2 seconds, no form or money scene open, and the browser
  // idle. Preparing one scene can hold the screen for a moment, so it must never happen while
  // something is moving because of you (the unlock used to wait for all of them, and stuttered).
  let lastInput = 0;
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(ev => addEventListener(ev, () => (lastInput = Date.now()), { passive: true, capture: true }));
  const quietMoment = (wait = 1200) => new Promise(r => {
    const check = () => {
      const busy = document.hidden || Date.now() - lastInput < 2000 || (overlay && !overlay.hidden)
        || document.querySelector('#modal-root:not([hidden]), #dialog-root:not([hidden]), .vault-shutter');
      if (busy) return setTimeout(check, 700);
      (window.requestIdleCallback || (f => setTimeout(f, 50)))(() => r(), { timeout: 2500 });
    };
    // the first one waits for the opening (total counting up, cards sliding in) to be over
    setTimeout(check, quietMoment.first ? wait : 4000);
    quietMoment.first = true;
  });
  let warmed = null, warmDone = false;
  const builtMats = new Set();   // materials whose graphics program is already built
  function warm(opts) {
    const onStep = typeof opts === 'function' ? opts : null, idle = !!(opts && opts.idle);
    if (warmed) return warmed;
    if (reduced || !supported()) { warmDone = true; return (warmed = Promise.resolve()); }
    const samples = [
      { kind: 'pay', method: 'card', cardStyle: 'insert', amount: 245.8, amountText: '245.80 MAD' },
      { kind: 'pay', method: 'card', cardStyle: 'tap', amount: 245.8, amountText: '245.80 MAD' },
      { kind: 'pay', method: 'cash', amount: 386.5, amountText: '386.50 MAD' },
      { kind: 'pay', method: 'cash', amount: 27.5, amountText: '27.50 MAD' },
      { kind: 'withdraw', amount: 1370, amountText: '1,370.00 MAD' },
      { kind: 'deposit', amount: 500, amountText: '500.00 MAD' },
      { kind: 'credit', amount: 9500, amountText: '9,500.00 MAD' },
      { kind: 'wallet', amount: 386.5, amountText: '386.50 MAD' }
    ];
    const total = samples.length + 1;
    // lets the page paint the progress between scenes; the timer covers a background tab, where
    // animation frames stop
    const pause = idle ? quietMoment : () => new Promise(r => { let go = () => { go = () => {}; setTimeout(r, 0); }; requestAnimationFrame(() => go()); setTimeout(() => go(), 60); });
    warmed = (async () => {
      await pause();
      if (!(idle ? await initQuietly() : safeInit())) { warmDone = true; return; }
      onStep && onStep(1, total);
      muted = true;
      try {
        for (let i = 0; i < samples.length; i++) {
          if (active) break; // a real animation started: it takes priority
          await pause();
          if (active) break;
          const { script } = setup({ title: 'Warm-up', account: 'Bank', from: 'Bank', to: 'Cash', rows: [], ...samples[i] });
          // several moments of the timeline, so parts that only appear midway are prepared too
          for (const f of [0, 0.3, 0.6, 1]) {
            effectsBegin(); script.update(script.T * f); applyCam(script.shot, script.T * f); syncLights();
            if (idle) {
              // one new material at a time (each costs the graphics driver about half a second):
              // only that object is drawn, on layer 1 with every light, so its program is built
              // exactly as the full scene will need it; between two, a quiet moment again. The
              // floating 3D background holds still meanwhile, so a pause is not seen as a stutter.
              const fresh = [];
              stage.traverseVisible(o => { if ((o.isMesh || o.isSprite) && o.material && !builtMats.has(o.material.uuid)) { builtMats.add(o.material.uuid); fresh.push(o); } });
              for (const o of fresh) {
                if (active) break;
                await quietMoment(250);
                if (active) break;
                effectsBegin(); script.update(script.T * f); applyCam(script.shot, script.T * f); syncLights();
                const held = typeof Scene3D !== 'undefined' && Scene3D.hold;
                if (held) Scene3D.hold('fx-warm', true);
                o.layers.enable(1); camera.layers.set(1);
                try { R.render(scene, camera); } finally { o.layers.disable(1); camera.layers.set(0); if (held) Scene3D.hold('fx-warm', false); }
              }
              if (active) break;
            }
            R.render(scene, camera);   // the whole moment: shadows and anything left, now quick
          }
          onStep && onStep(i + 2, total);
        }
      } catch (err) { console.warn('PayFX warm-up', err); }
      finally { muted = false; warmDone = true; }
    })();
    return warmed;
  }

  // Resets the stage and builds one scene (used by play and by warm).
  function setup(opts) {
    const kind = opts.kind || 'pay';
    const method = opts.method === 'cash' ? 'cash' : 'card';
    let mode = opts.cardStyle;
    if (kind === 'pay' && method === 'card' && mode !== 'insert' && mode !== 'tap') {
      let n = 0; try { n = +localStorage.getItem('money-vault:payfx-n') || 0; localStorage.setItem('money-vault:payfx-n', String(n + 1)); } catch {}
      mode = n % 2 ? 'tap' : 'insert';
    }
    const now = new Date();
    const amountText = opts.amountText || '';
    const o = {
      mode, account: opts.account || '', from: opts.from || opts.account || '', to: opts.to || opts.account || '',
      amount: opts.amount ?? 0, amountText, amountFr: frAmount(amountText), masked: !/\d/.test(amountText), cur: (amountText.match(/[A-Za-z]{2,5}$/) || [''])[0],
      clock: now.toTimeString().slice(0, 5),
      fired: new Set(),
      once(key, fn) { if (!this.fired.has(key)) { this.fired.add(key); fn(); } },
      caption(title, sub, ok) { capTitle.textContent = title; capSub.textContent = sub; overlay.classList.toggle('ok', !!ok); },
      showCash() { capCash.classList.toggle('on', !!capCash.firstChild); }
    };
    // the exact notes and coins, for every scene where cash changes hands (never when amounts are hidden)
    const handsCash = (kind === 'pay' && method === 'cash') || kind === 'withdraw' || kind === 'deposit' || kind === 'wallet';
    // only for a dirham vault: the pieces are Moroccan notes and coins
    const bd = handsCash && !o.masked && o.cur.toUpperCase() === 'MAD' ? breakdown(o.amount) : null;
    capCash.className = 'payfx-cash';
    capCash.innerHTML = bd ? bd.parts.map(p => `<span class="pc ${p.coin ? 'coin' : 'note'}" data-v="${p.v}"><i>${dhLabel(p.v)}</i>×${p.n}</span>`).join('') + (bd.rest ? `<span class="pc rest">+${bd.rest.toFixed(2)}</span>` : '') : '';
    const lineKey = kind === 'pay' ? method : kind;
    const kindLine = KIND_LINE[lineKey](mode, o);
    const auth = String(Math.floor(100000 + Math.random() * 900000));
    const dateISO = opts.date || now.toISOString().slice(0, 10);
    const [yy, mm, dd] = dateISO.split('-');
    const how = kind === 'pay'
      ? ['Paid by', method === 'card' ? `Card •••• 4821 · ${mode === 'tap' ? 'Contactless' : 'Chip + PIN'}` : 'Cash']
      : kind === 'credit' ? ['Received by', 'Bank transfer'] : kind === 'wallet' ? ['Received in', 'Cash'] : ['Done at', 'ATM · Money Vault Bank'];
    const rows = (opts.rows || []).concat([how]);
    // the printed receipt has room for a short form only; the paper ticket gets the full line
    const short = bd ? bd.parts.map(p => `${p.n}x${dhLabel(p.v)}`).join(' ') : '';
    const receipt = {
      title: opts.title || 'Payment', dateLine: `${dd}/${mm}/${yy}  ${o.clock}`, amount: o.amountFr,
      lines: rows.map(([l, v]) => [l, short && v === how[1] && l === how[0] ? `${v} ${short}` : v]), auth: (kind === 'pay' && method === 'card') || ['withdraw', 'deposit', 'transfer', 'credit'].includes(kind) ? auth : '',
      status: kind === 'pay' ? (method === 'card' ? 'APPROVED' : 'PAID IN CASH') : kind === 'withdraw' ? 'CASH WITHDRAWN' : kind === 'deposit' ? 'DEPOSIT ACCEPTED' : kind === 'transfer' ? 'TRANSFER DONE' : 'MONEY RECEIVED'
    };
    const ticket = {
      kind: opts.typeLabel ? `${opts.typeLabel} · ${{ card: 'Card', cash: 'Cash', withdraw: 'ATM withdrawal', deposit: 'ATM deposit', transfer: 'At the ATM', credit: 'Bank transfer', wallet: 'Cash' }[lineKey]}` : kindLine, amount: amountText, color: opts.color || '#2fe6b0', sign: opts.sign || '', clock: o.clock,
      rows: bd ? rows.concat([['Notes & coins', breakdownText(bd)]]) : rows,
      foot: receipt.auth ? `Auth ${auth} · ${dd}/${mm}/${yy} ${o.clock}` : `${dd}/${mm}/${yy} ${o.clock}`
    };

    // reset every moving part, then show only what this scene needs
    [tpe, card, tray, slip, wad, atm, wall, wallet].forEach(m => (m.visible = false));
    card.scale.setScalar(1);
    notes.forEach(m => (m.visible = false)); atmNotes.forEach(m => (m.visible = false));
    coins.forEach(c => { c.visible = false; c.scale.setScalar(c.userData.d); });
    paper.visible = false; paper.position.set(0, 0, 0); tpe.rotation.set(0, 0, 0); slip.scale.setScalar(1);
    Object.values(keys).forEach(k => (k.position.y = 0));
    let script;
    if (kind === 'pay' && method === 'card') {
      tpe.visible = card.visible = true;
      drawCard(card.userData.front.g, 1024, 645, { account: opts.account }); card.userData.front.tex.needsUpdate = true;
      drawReceipt(paper.userData.tex.g, 512, 1372, receipt); paper.userData.tex.tex.needsUpdate = true;
      setPaper(0, 0);
      script = cardScript(o);
      script.anchor = () => { paper.geometry.computeBoundingSphere(); return paper.localToWorld(paper.geometry.boundingSphere.center.clone()); };
      o.caption('Card payment', `${amountText} · ${mode === 'tap' ? 'Tap the terminal' : 'Insert the chip'} · ${o.account}`, false);
      keyLight.target.position.set(0, 0.2, 0);
    } else if (kind === 'pay') {
      tray.visible = slip.visible = wad.visible = true;
      drawReceipt(slip.userData.tex.g, 512, 942, receipt); slip.userData.tex.tex.needsUpdate = true;
      script = cashScript(o);
      script.anchor = () => slip.position.clone();
      o.caption('Cash payment', `${amountText} · ${o.account}`, false);
      keyLight.target.position.set(0.2, 0, 0.1);
    } else if (kind === 'wallet') {
      script = walletScript(o);
      o.caption('Cash in', `${amountText} · ${o.to}`, false);
      keyLight.target.position.set(0, 0, 0.1);
    } else {
      atm.visible = wall.visible = true;
      drawCard(card.userData.front.g, 1024, 645, { account: o.from }); card.userData.front.tex.needsUpdate = true;
      drawReceipt(slip.userData.tex.g, 512, 942, receipt); slip.userData.tex.tex.needsUpdate = true;
      script = atmScript(o, kind);
      o.caption({ withdraw: 'Cash withdrawal', deposit: 'Cash deposit', transfer: 'Bank transfer', credit: 'Money in' }[kind],
        `${amountText} · ${kind === 'credit' ? o.to : `${o.from} → ${o.to}`}`, false);
      keyLight.target.position.set(0, 0.9, -0.5);
    }
    portraitPull = kind === 'pay' ? 1.22 : kind === 'wallet' ? 1.35 : 1.55;
    size();
    applyCam(script.shot, 0);
    return { script, ticket };
  }

  // Test hook: does nothing unless a test set window.__MV_TEST__ before loading this file.
  if (window.__MV_TEST__) window.__MV_TEST__.payfx = { breakdown, cashPlan };
  return {
    play,
    warm,
    get warmed() { return warmDone; },
    get programs() { return R && R.info.programs ? R.info.programs.length : 0; },   // how many graphics programs were built (for measuring)
    seek: t => active && active.seek && active.seek(t),
    review: () => { if (active) { active.phase = 'play'; toReview(); } },
    sfx: { tear: () => sfx.tear(), stamp: () => sfx.stamp(), swish: () => sfx.swish(), thump: () => sfx.thump() },
    get playing() { return !!active; }
  };
})();
