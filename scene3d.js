// Gilded: the original gold coin (same placement, unlock spin and dashboard dock), with the
// low-poly gems replaced by smooth gold and pearl spheres and three thin gold orbit rings that
// circle the coin, each carrying a travelling pearl bead. A transaction makes the rings race.
const Scene3D = (() => {
  let renderer, scene, camera, coin, coinSpin = 0, dust, clock, halo;
  const orbs = [], rings = [];
  let mode = 'lock', pulseT = 0, pulseColor = null, running = false, orbDepth = 0, lockTop = 0.33, ringBoost = 0;
  // Reasons to stop drawing for a while (the payment scene or a form covers the screen). While any
  // is set the last frame simply stays on screen and the graphics card is free for the rest.
  const holds = new Set();
  let lastFrame = 0;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let gold, glow;

  function supported() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch { return false; }
  }

  function envMap() {
    const env = new THREE.Scene();
    env.add(new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), new THREE.MeshBasicMaterial({ color: 0x1c2442, side: THREE.BackSide })));
    const panel = (hex, k, w, h, pos, rot) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(...pos);
      if (rot) m.rotation.set(...rot);
      env.add(m);
    };
    panel(0xffffff, 4, 12, 5, [0, 9.5, 0], [Math.PI / 2, 0, 0]);
    panel(0xfff0d0, 3, 5, 12, [-9.5, 2, 2], [0, Math.PI / 2, 0]);
    panel(0x60ffd0, 2.2, 4, 8, [9.5, 0, -2], [0, -Math.PI / 2, 0]);
    panel(0x8a7dff, 2, 14, 3, [0, -3, -9.5]);
    panel(0xffe2a8, 3.5, 12, 7, [2, 2, 9.5], [0, Math.PI, 0]);
    panel(0xffffff, 1.2, 20, 2, [0, -9.5, 0], [-Math.PI / 2, 0, 0]);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const tex = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
    return tex;
  }

  function faceTexture() {
    const s = 1024, c = document.createElement('canvas');
    c.width = c.height = s;
    const g = c.getContext('2d');
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    g.translate(s / 2, s / 2);
    for (let r = 60; r < 470; r += 7) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.strokeStyle = r % 14 ? '#7a7a7a' : '#868686'; g.lineWidth = 2; g.stroke(); }
    g.beginPath(); g.arc(0, 0, 440, 0, Math.PI * 2); g.strokeStyle = '#ffffff'; g.lineWidth = 18; g.stroke();
    for (let i = 0; i < 72; i++) { g.save(); g.rotate((i / 72) * Math.PI * 2); g.fillStyle = '#d8d8d8'; g.fillRect(-4, -415, 8, 26); g.restore(); }
    g.save(); g.fillStyle = '#ffffff'; g.beginPath();
    for (let i = 0; i < 16; i++) { const rr = i % 2 ? 120 : 270, a = (i / 16) * Math.PI * 2 - Math.PI / 2; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    g.closePath(); g.fill();
    g.fillStyle = '#5a5a5a'; g.beginPath(); g.arc(0, 0, 95, 0, Math.PI * 2); g.fill(); g.restore();
    g.fillStyle = '#ffffff'; g.font = 'bold 64px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('VAULT', 0, 345);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return tex;
  }

  function buildCoin() {
    const group = new THREE.Group();
    const profile = [[0, 0.062], [0.8, 0.062], [0.84, 0.1], [0.95, 0.1], [1, 0.06], [1, -0.06], [0.95, -0.1], [0.84, -0.1], [0.8, -0.062], [0, -0.062]].map(([x, y]) => new THREE.Vector2(x, y));
    gold = new THREE.MeshStandardMaterial({ color: 0xffcf6b, metalness: 1, roughness: 0.2 });
    group.add(new THREE.Mesh(new THREE.LatheGeometry(profile, 96), gold));
    const faceMat = new THREE.MeshStandardMaterial({ color: 0xffcf66, metalness: 1, roughness: 0.28, bumpMap: faceTexture(), bumpScale: 0.02 });
    const face = new THREE.CircleGeometry(0.8, 96);
    const front = new THREE.Mesh(face, faceMat); front.rotation.x = -Math.PI / 2; front.position.y = 0.063;
    const back = new THREE.Mesh(face, faceMat); back.rotation.x = Math.PI / 2; back.position.y = -0.063;
    group.add(front, back);
    group.add(new THREE.Mesh(new THREE.CylinderGeometry(1.002, 1.002, 0.1, 120, 1, true), new THREE.MeshStandardMaterial({ color: 0xe8b04a, metalness: 1, roughness: 0.4 })));
    glow = new THREE.PointLight(0x40ffc0, 0, 6);
    glow.position.set(0, 0, 1.5);
    group.add(glow);
    group.rotation.x = Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(group);
    return holder;
  }

  // Three hair-thin gold rings at different tilts around the coin, each with a pearl bead
  // running along it. They follow the coin wherever it goes (lock screen, unlock, dashboard).
  function buildHalo() {
    halo = new THREE.Group();
    const ringMat = new THREE.MeshStandardMaterial({ color: 0xffd98a, metalness: 1, roughness: 0.25, emissive: 0xffb84d, emissiveIntensity: 0.05 });
    const pearl = new THREE.MeshPhysicalMaterial({ color: 0xe6d6bf, roughness: 0.3, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.8 });
    [[1.3, 1.15, 0.2, 0.55], [1.5, -0.5, 0.9, -0.38], [1.72, 0.25, -0.6, 0.27]].forEach(([r, rx, ry, speed], i) => {
      const pivot = new THREE.Group();
      pivot.rotation.set(rx, ry, 0);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.011, 8, 180), ringMat);
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.06 + i * 0.012, 24, 16), pearl);
      pivot.add(ring, bead);
      halo.add(pivot);
      rings.push({ pivot, bead, r, speed, a: i * 2.1 });
    });
    halo.userData.mat = ringMat;
    halo.scale.setScalar(0.01);
    scene.add(halo);
  }

  // Smooth spheres in gold, pearl, champagne and one mint, drifting in slow orbits behind the coin.
  function buildOrbs() {
    const mats = [
      new THREE.MeshStandardMaterial({ color: 0xffcf6b, metalness: 1, roughness: 0.18 }),
      new THREE.MeshPhysicalMaterial({ color: 0xe6d6bf, metalness: 0.15, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.8 }),
      new THREE.MeshStandardMaterial({ color: 0xf0d9b5, metalness: 0.9, roughness: 0.3 }),
      new THREE.MeshPhysicalMaterial({ color: 0x2fe6b0, metalness: 0.2, roughness: 0.2, clearcoat: 1, emissive: 0x2fe6b0, emissiveIntensity: 0.06 })
    ];
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.12 + Math.random() * 0.13, 40, 28), mats[i % mats.length]);
      m.userData = { a: (i / 8) * Math.PI * 2, r: 2.7 + Math.random() * 1.5, y: (Math.random() - 0.5) * 2.6, speed: 0.04 + Math.random() * 0.05, z: -1.5 - Math.random() * 2.5, ph: Math.random() * 6 };
      orbs.push(m);
      scene.add(m);
    }
  }

  function buildDust() {
    const n = 600, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 22; pos[i * 3 + 1] = (Math.random() - 0.5) * 14; pos[i * 3 + 2] = -2 - Math.random() * 10; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dust = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffe2a8, size: 0.03, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(dust);
  }

  function init(canvas) {
    if (!supported() || !window.THREE) return false;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.3;
    scene = new THREE.Scene();
    scene.environment = envMap();
    camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 0, 6);
    scene.add(new THREE.AmbientLight(0xffffff, 0.25));
    const key = new THREE.DirectionalLight(0xfff2d6, 1.4); key.position.set(3, 4, 5); scene.add(key);
    const rim = new THREE.DirectionalLight(0x5effd2, 0.9); rim.position.set(-4, -2, -3); scene.add(rim);

    coin = buildCoin();
    coin.scale.setScalar(0.01);
    scene.add(coin);
    buildHalo();
    buildOrbs();
    buildDust();

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', e => { mouse.tx = (e.clientX / innerWidth) * 2 - 1; mouse.ty = (e.clientY / innerHeight) * 2 - 1; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) running = false;
      else if (!running) { running = true; clock.getDelta(); requestAnimationFrame(loop); }
    });
    clock = new THREE.Clock();
    running = true;
    requestAnimationFrame(loop);
    return true;
  }

  function resize() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }

  const lerp = (a, b, t) => a + (b - a) * t;
  const HALF_H = 6 * Math.tan((38 / 2) * Math.PI / 180);

  function coinTarget() {
    const aspect = innerWidth / innerHeight, halfW = HALF_H * aspect;
    if (mode === 'lock') {
      const y = HALF_H * (1 - lockTop);
      const s = Math.min(0.7 * lockTop * HALF_H, 0.42 * halfW, 0.95) * 0.78;   // a touch smaller: the rings need room
      return { x: 0, y, z: 0, s };
    }
    if (mode === 'unlocking') return { x: 0, y: 0.2, z: 1.6, s: 1.1 };
    const z = -1, k = (6 - z) / 6;
    if (innerWidth < 760) return { x: halfW * k * 0.74, y: HALF_H * k * 0.7, z, s: halfW * k * 0.12 };
    const contentHalf = Math.min(halfW * k, (1180 / innerWidth) * halfW * k);
    return { x: contentHalf * 0.8, y: HALF_H * k * 0.66, z, s: Math.min(0.4, HALF_H * k * 0.16) };
  }

  function loop(now) {
    if (!running) return;
    requestAnimationFrame(loop);
    if (holds.size) { clock.getDelta(); return; }
    // On the dashboard the scene only drifts slowly, so 30 frames a second look the same and cost
    // half. Full speed comes back for the unlock, a pulse, or while the pointer moves the camera.
    const settled = Math.abs(mouse.tx - mouse.x) < 0.004 && Math.abs(mouse.ty - mouse.y) < 0.004;
    if (mode === 'dash' && pulseT <= 0 && ringBoost <= 0 && settled && now - lastFrame < 30) return;
    lastFrame = now;
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime, k = reduced ? 0.25 : 1;
    mouse.x = lerp(mouse.x, mouse.tx, 0.05);
    mouse.y = lerp(mouse.y, mouse.ty, 0.05);

    const tgt = coinTarget(), ease = mode === 'unlocking' ? 0.09 : 0.04;
    coin.position.x = lerp(coin.position.x, tgt.x, ease);
    coin.position.y = lerp(coin.position.y, tgt.y + Math.sin(t * 1.2) * 0.06 * k, ease);
    coin.position.z = lerp(coin.position.z, tgt.z, ease);
    coin.scale.setScalar(lerp(coin.scale.x, tgt.s, ease));

    let spinSpeed = 0.55 * k;
    if (mode === 'unlocking') spinSpeed = 14;
    if (pulseT > 0) spinSpeed += 18 * pulseT;
    coinSpin += dt * spinSpeed;
    coin.rotation.y = coinSpin;
    coin.rotation.x = mouse.y * 0.35;
    coin.rotation.z = -mouse.x * 0.2;

    if (pulseT > 0) { pulseT = Math.max(0, pulseT - dt * 0.9); glow.color.set(pulseColor); glow.intensity = pulseT * 6; } else glow.intensity = 0;

    // Halo follows the coin exactly; on unlock the rings flare outward, on a pulse they race.
    halo.position.copy(coin.position);
    const flare = mode === 'unlocking' ? 1.35 : 1;
    halo.scale.setScalar(lerp(halo.scale.x, coin.scale.x * flare, 0.08));
    ringBoost = Math.max(0, ringBoost - dt * 0.8);
    halo.rotation.y += dt * 0.12 * k;
    halo.rotation.x = mouse.y * 0.2;
    halo.userData.mat.emissiveIntensity = 0.05 + ringBoost * 1.2;
    rings.forEach(rg => {
      rg.a += dt * rg.speed * (1 + ringBoost * 8 + (mode === 'unlocking' ? 6 : 0)) * k;
      rg.bead.position.set(Math.cos(rg.a) * rg.r, Math.sin(rg.a) * rg.r, 0);
      rg.pivot.rotation.z += dt * 0.05 * k;
    });

    const orbit = Math.min(1, (HALF_H * camera.aspect + 1.2) / 3.6);
    orbDepth = lerp(orbDepth, mode === 'dash' ? -4.5 : 0, 0.03);
    orbs.forEach(o => {
      const u = o.userData, spread = 1 - orbDepth / 7;
      u.a += dt * u.speed * k;
      o.position.set(Math.cos(u.a) * u.r * orbit * spread, (u.y * (orbit < 1 ? 1.6 : 1) + Math.sin(t * 0.6 + u.ph) * 0.22) * spread, u.z + orbDepth + Math.sin(u.a) * 0.7);
    });

    dust.rotation.y = t * 0.01 * k;
    dust.position.x = -mouse.x * 0.4;
    dust.position.y = mouse.y * 0.25;
    camera.position.x = lerp(camera.position.x, mouse.x * 0.35, 0.04);
    camera.position.y = lerp(camera.position.y, -mouse.y * 0.25, 0.04);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  function setMode(m) { mode = m; if (m === 'unlocking') ringBoost = 1; }
  function pulse(kind) { if (!renderer) return; pulseT = 1; ringBoost = 1; pulseColor = kind === 'out' ? 0xff4d6d : 0x2fe6b0; }
  function setLockTop(frac) { lockTop = Math.max(0.12, Math.min(0.6, frac)); }
  function hold(key, on) { if (on) holds.add(key); else holds.delete(key); }

  return { init, setMode, pulse, setLockTop, hold };
})();
