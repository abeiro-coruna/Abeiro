// La ventana al cielo: A Coruña (galerías de la Marina y Torre de Hércules) con el tiempo que hace.
// La lluvia cae con la inclinación que le da el viento y tan tupida como llueva.
(function (root) {
  'use strict';

  const SKIES = {
    clear: ['#2f7fd0', '#a9d8f2'],
    partly: ['#4b83b8', '#bcd6e6'],
    cloudy: ['#647d91', '#b3c3cd'],
    fog: ['#7f909b', '#c6d0d4'],
    drizzle: ['#4f6b80', '#96abb8'],
    rain: ['#3a5268', '#748c9e'],
    heavy: ['#2b3f55', '#5c7488'],
    storm: ['#262d45', '#565f7d'],
    snow: ['#6d8296', '#c3d0da'],
  };
  const NIGHT = {
    clear: ['#071630', '#1d3a63'],
    partly: ['#0a182e', '#223b5a'],
    cloudy: ['#101b29', '#2c3d4e'],
    fog: ['#1b2833', '#46565f'],
    drizzle: ['#0e1a28', '#283b4c'],
    rain: ['#0b1522', '#223445'],
    heavy: ['#08101c', '#1b2b3c'],
    storm: ['#0a0c1b', '#262a45'],
    snow: ['#152131', '#3b4c60'],
  };

  // Azar repetible, para que la ciudad no cambie de forma al redibujar.
  function seeded(seed) {
    let s = seed;
    return () => ((s = (s * 48271) % 2147483647) / 2147483647);
  }

  // ground: píxeles de "mar" por debajo de la ciudad. En la ventana baja solo asoman los soportales.
  function skyline(ctx, w, total, night, ground0) {
    const random = seeded(7);
    const low = total < 120;
    const h = low ? total : total - ground0;
    const base = h;
    // En la ventana baja la temperatura ocupa la esquina: el faro se aparta.
    const tower = { x: w - (low ? 90 : Math.min(64, w * 0.16)), h: h * (low ? 0.6 : 0.54) };
    if (ground0 && !low) {
      ctx.fillStyle = night ? '#0a1b29' : '#2f5d78';
      ctx.fillRect(0, base, w, total - base);
    }

    // La loma de la Torre
    ctx.fillStyle = night ? '#0c1a26' : '#3f6b63';
    ctx.beginPath();
    ctx.moveTo(tower.x - 70, base);
    ctx.quadraticCurveTo(tower.x, base - h * 0.34, tower.x + 80, base);
    ctx.fill();

    // La Torre de Hércules
    const tw = Math.max(13, h * 0.085);
    const top = base - h * 0.17 - tower.h;
    ctx.fillStyle = night ? '#8a9199' : '#e9e2d0';
    ctx.fillRect(tower.x - tw / 2, top + 9, tw, tower.h);
    ctx.fillRect(tower.x - tw * 0.36, top + 2, tw * 0.72, 8);
    ctx.fillStyle = night ? '#ffd67a' : '#b98a3a';
    ctx.fillRect(tower.x - tw * 0.2, top - 3, tw * 0.4, 5);
    ctx.strokeStyle = night ? 'rgba(20,32,44,.7)' : 'rgba(120,104,70,.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let y = top + 16; y < top + 9 + tower.h; y += 11) {
      ctx.moveTo(tower.x - tw / 2, y + 5);
      ctx.lineTo(tower.x + tw / 2, y - 3);
    }
    ctx.stroke();

    // Las galerías de la Marina, con sus soportales abajo
    let x = -6;
    const end = tower.x - 46;
    while (x < end) {
      const width = Math.min(end - x, 34 + random() * 26);
      if (width < 20) break; // no cabe una casa más
      const floors = low ? 0 : 3 + Math.floor(random() * 2);
      const floor = Math.max(9, h * 0.075);
      const ground = low ? 13 : floor * 1.55;
      const height = ground + floors * floor + (low ? 3 : 5);
      const y = base - height;
      ctx.fillStyle = night ? '#152534' : '#f4f7f6';
      ctx.fillRect(x, y, width - 2, height);
      ctx.fillStyle = night ? '#0d1822' : '#c9d6d8';
      ctx.fillRect(x - 0.5, y - 3, width - 1, 3);
      const panes = Math.max(3, Math.round((width - 6) / 7));
      const pane = (width - 6) / panes;
      for (let f = 0; f < floors; f++) {
        for (let p = 0; p < panes; p++) {
          const on = night && random() < 0.3;
          ctx.fillStyle = on ? '#ffd37a' : night ? '#22384a' : '#8fb0bd';
          ctx.fillRect(x + 2 + p * pane + 0.8, y + 4 + f * floor, pane - 1.6, floor - 2.6);
        }
      }
      const arches = Math.max(2, Math.round((width - 6) / 12));
      const arch = (width - 4) / arches;
      ctx.fillStyle = night ? '#e8a52c' : '#4d6a74';
      for (let a = 0; a < arches; a++) {
        const cx = x + 1 + a * arch + arch / 2;
        const r = arch / 2 - 1.6;
        ctx.beginPath();
        ctx.moveTo(cx - r, base);
        ctx.lineTo(cx - r, base - ground + r + 2);
        ctx.arc(cx, base - ground + r + 2, r, Math.PI, 0);
        ctx.lineTo(cx + r, base);
        ctx.fill();
      }
      x += width;
    }
  }

  function create(canvas) {
    const ctx = canvas.getContext('2d');
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let state = { kind: 'cloudy', night: false, mmh: 0, wind: null, ground: 0 };
    let size = { w: 0, h: 0 };
    let backdrop = null;
    let drops = [];
    let frame = 0;
    let last = 0;
    let visible = true;

    function resize() {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      size = { w: box.width, h: box.height };
      canvas.width = Math.round(box.width * ratio);
      canvas.height = Math.round(box.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      backdrop = document.createElement('canvas');
      backdrop.width = canvas.width;
      backdrop.height = canvas.height;
      const pen = backdrop.getContext('2d');
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      const [top, bottom] = (state.night ? NIGHT : SKIES)[state.kind] || SKIES.cloudy;
      const sky = pen.createLinearGradient(0, 0, 0, size.h);
      sky.addColorStop(0, top);
      sky.addColorStop(1, bottom);
      pen.fillStyle = sky;
      pen.fillRect(0, 0, size.w, size.h);
      decorate(pen);
      skyline(pen, size.w, size.h, state.night, state.ground);
      // Un velo detrás del texto para que se lea con cualquier cielo.
      const veil = pen.createLinearGradient(0, 0, 0, size.h * 0.72);
      veil.addColorStop(0, 'rgba(5,18,30,.46)');
      veil.addColorStop(0.6, 'rgba(5,18,30,.28)');
      veil.addColorStop(1, 'rgba(5,18,30,0)');
      pen.fillStyle = veil;
      pen.fillRect(0, 0, size.w, size.h * 0.72);
      return true;
    }

    function decorate(pen) {
      const random = seeded(19);
      const { w, h } = size;
      if (state.night && (state.kind === 'clear' || state.kind === 'partly')) {
        pen.fillStyle = 'rgba(255,255,255,.75)';
        for (let i = 0; i < 40; i++) pen.fillRect(random() * w, random() * h * 0.6, 1.4, 1.4);
      }
      if (state.kind === 'clear' || state.kind === 'partly') {
        const x = w * 0.66;
        const y = h * 0.3;
        const glow = pen.createRadialGradient(x, y, 2, x, y, 46);
        glow.addColorStop(0, state.night ? 'rgba(235,240,255,.9)' : 'rgba(255,236,160,.95)');
        glow.addColorStop(0.28, state.night ? 'rgba(220,230,255,.5)' : 'rgba(255,220,110,.55)');
        glow.addColorStop(1, 'rgba(255,220,110,0)');
        pen.fillStyle = glow;
        pen.fillRect(x - 46, y - 46, 92, 92);
      }
      if (state.kind !== 'clear') {
        const dark = state.night || ['rain', 'heavy', 'storm'].includes(state.kind);
        pen.fillStyle = dark ? 'rgba(190,205,220,.13)' : 'rgba(255,255,255,.26)';
        const count = state.kind === 'partly' ? 3 : 7;
        for (let i = 0; i < count; i++) {
          const x = random() * w;
          const y = h * 0.08 + random() * h * 0.3;
          const r = 16 + random() * 22;
          pen.beginPath();
          pen.arc(x, y, r, 0, 7);
          pen.arc(x + r * 0.9, y + 3, r * 0.78, 0, 7);
          pen.arc(x - r * 0.9, y + 5, r * 0.65, 0, 7);
          pen.fill();
        }
      }
    }

    function amount() {
      if (state.kind === 'drizzle') return 70;
      if (state.mmh < 0.1) return 0;
      return Math.min(240, Math.round(60 + Math.sqrt(state.mmh) * 45));
    }

    // Cuánto se inclina: el viento del oeste empuja la lluvia hacia la derecha (el este).
    function slant() {
      const { wind } = state;
      if (!wind) return 0;
      return Math.max(-0.9, Math.min(0.9, (-Math.sin((wind.from * Math.PI) / 180) * wind.speed) / 55));
    }

    function reset() {
      const random = seeded(31);
      const fine = state.kind === 'drizzle';
      drops = Array.from({ length: amount() }, () => ({
        x: random() * size.w * 1.4 - size.w * 0.2,
        y: random() * size.h,
        len: fine ? 3 + random() * 3 : 8 + random() * 9,
        speed: fine ? 70 + random() * 40 : 260 + random() * 160,
      }));
    }

    function paint(dt) {
      if (!backdrop) return;
      ctx.drawImage(backdrop, 0, 0, size.w, size.h);
      if (!drops.length) return;
      const s = slant();
      ctx.strokeStyle = 'rgba(214,234,255,.62)';
      ctx.lineWidth = state.kind === 'drizzle' ? 1 : 1.25;
      ctx.beginPath();
      for (const d of drops) {
        d.y += d.speed * dt;
        d.x += d.speed * dt * s;
        if (d.y > size.h) { d.y -= size.h + d.len; }
        if (d.x > size.w * 1.2) d.x -= size.w * 1.4;
        if (d.x < -size.w * 0.2) d.x += size.w * 1.4;
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * s, d.y - d.len);
      }
      ctx.stroke();
    }

    function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      paint(dt);
      frame = requestAnimationFrame(tick);
    }

    function run() {
      cancelAnimationFrame(frame);
      frame = 0;
      paint(0);
      if (drops.length && visible && !document.hidden && !still.matches) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    }

    function draw() {
      if (!resize()) return;
      reset();
      run();
    }

    new ResizeObserver(draw).observe(canvas);
    document.addEventListener('visibilitychange', run);
    still.addEventListener('change', run);
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; run(); }).observe(canvas);

    return {
      set(next) {
        const merged = { ...state, ...next };
        if (JSON.stringify(merged) === JSON.stringify(state) && backdrop) return;
        state = merged;
        draw();
      },
    };
  }

  root.Sky = { create, skyline };
})(this);
