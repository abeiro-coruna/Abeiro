// Panel inferior con tres alturas que se arrastra con el dedo. En pantallas anchas es una columna fija.
(function (root) {
  'use strict';

  const WIDE = '(min-width: 900px), (orientation: landscape) and (max-height: 500px)';

  function create(panel, grip, scroller, onSettle) {
    const wide = matchMedia(WIDE);
    let snap = 'peek';
    let offset = null; // px que el panel está desplazado hacia abajo
    let drag = null;

    const height = () => panel.offsetHeight;
    function positions() {
      const full = height();
      const peek = Math.min(full, Number(panel.dataset.peek) || 150);
      return { full: 0, half: Math.max(0, full - Math.round(window.innerHeight * 0.52)), peek: full - peek };
    }

    function place(y, animate) {
      offset = y;
      panel.classList.toggle('moving', !animate);
      panel.style.transform = wide.matches ? '' : `translateY(${y}px)`;
      // El contenido que queda fuera de la pantalla se puede alcanzar desplazando.
      scroller.style.paddingBottom = wide.matches ? '' : `${y + 24}px`;
    }

    // Cuánto mapa tapa el panel por abajo, para encuadrar rutas en lo que queda a la vista.
    const covered = () => (wide.matches ? 0 : height() - (offset ?? 0));

    function to(name, { animate = true } = {}) {
      snap = name;
      panel.dataset.snap = name;
      place(wide.matches ? 0 : positions()[name], animate);
      if (name === 'peek') scroller.scrollTop = 0;
      onSettle?.(name);
    }

    function move(event) {
      if (!drag) return;
      const delta = event.clientY - drag.y;
      if (!drag.moved && Math.abs(delta) < 6) return;
      drag.moved = true;
      drag.speed = (event.clientY - drag.lastY) / Math.max(1, event.timeStamp - drag.lastT);
      drag.lastY = event.clientY;
      drag.lastT = event.timeStamp;
      const p = positions();
      place(Math.max(p.full, Math.min(p.peek, drag.offset + delta)), false);
    }

    function release() {
      if (!drag) return;
      const { moved, speed } = drag;
      drag = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      if (!moved) return;
      const p = positions();
      const aim = offset + speed * 180; // un gesto rápido llega más lejos
      const nearest = Object.keys(p).reduce((a, b) => (Math.abs(p[b] - aim) < Math.abs(p[a] - aim) ? b : a));
      to(nearest);
    }

    grip.addEventListener('pointerdown', (event) => {
      if (wide.matches || event.button > 0) return;
      drag = { y: event.clientY, offset, moved: false, speed: 0, lastY: event.clientY, lastT: event.timeStamp };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
    });
    grip.addEventListener('click', () => {
      if (offset !== positions()[snap]) return; // fue un arrastre
      to(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'peek');
    });

    const again = () => to(snap, { animate: false });
    wide.addEventListener('change', again);
    window.addEventListener('resize', again);

    return { to, covered, refresh: again, get snap() { return snap; }, get wide() { return wide.matches; } };
  }

  root.Sheet = { create };
})(this);
