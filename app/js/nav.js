// Guiado a pie: indicaciones de una ruta y seguimiento con el GPS. Funciones puras.
(function (root) {
  'use strict';

  const LOOK = 12; // m antes y después de un cambio de calle para medir el giro
  const TOLERANCE = 25; // m de separación admitidos antes de darte por fuera
  const BRIEF = 30; // m: un tramo más corto que esto no se anuncia si sigues recto
  const UNNAMED = 'Paso sin nombre';

  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

  // Rumbo de brújula: 0 = norte, en el sentido de las agujas del reloj.
  const bearing = (p, q) => ((Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI + 360) % 360;

  function turnKind(before, after) {
    const delta = ((after - before + 540) % 360) - 180;
    const size = Math.abs(delta);
    if (size < 25) return 'straight';
    if (size > 150) return 'back';
    const side = delta > 0 ? 'right' : 'left';
    return size < 55 ? `slight-${side}` : side;
  }

  // Punto de la línea a d metros del principio.
  function pointAt({ coords, acc }, d) {
    const wanted = Math.max(0, Math.min(d, acc[acc.length - 1]));
    let i = 1;
    while (i < acc.length - 1 && acc[i] < wanted) i++;
    const span = acc[i] - acc[i - 1];
    const t = span ? (wanted - acc[i - 1]) / span : 0;
    const [p, q] = [coords[i - 1], coords[i]];
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  }

  function phrase(turn, leg, previous) {
    const unnamed = leg.name === UNNAMED;
    const stairs = leg.name === 'Escaleras';
    const arcade = leg.cls === 'covered' && !unnamed && !stairs;
    const passage = leg.cls === 'passage' && !stairs;
    const side = turn.endsWith('left') ? 'a la izquierda' : 'a la derecha';
    if (turn === 'start') {
      if (arcade) return `Sal por los soportales de ${leg.name}`;
      if (passage) return 'Sal por el paso cubierto';
      if (stairs) return 'Sal por las escaleras';
      return unnamed ? 'Sigue la línea del mapa' : `Sal por ${leg.name}`;
    }
    if (turn === 'straight') {
      if (stairs) return 'Sigue por las escaleras';
      if (arcade && previous.cls !== 'covered') return `Entra en los soportales de ${leg.name}`;
      if (arcade) return `Sigue por los soportales de ${leg.name}`;
      if (passage) return previous.cls === 'passage' ? 'Sigue por el paso cubierto' : 'Entra en el paso cubierto';
      if (previous.cls === 'passage') return unnamed ? 'Sales del paso cubierto: sigue recto' : `Sales del paso cubierto: sigue por ${leg.name}`;
      if (previous.cls === 'covered') return unnamed ? 'Sales de los soportales: sigue recto' : `Sales de los soportales: sigue por ${leg.name}`;
      return unnamed ? 'Sigue recto' : `Sigue recto por ${leg.name}`;
    }
    const start = turn === 'back' ? 'Da la vuelta' : turn.startsWith('slight') ? `Gira un poco ${side}` : `Gira ${side}`;
    if (arcade) return `${start}, a los soportales de ${leg.name}`;
    if (passage) return `${start}, por el paso cubierto`;
    if (stairs) return `${start}, por las escaleras`;
    if (unnamed) return start;
    return `${start} ${turn === 'back' ? 'por' : 'en'} ${leg.name}`;
  }

  function build(route) {
    const coords = route.coords;
    const acc = [0];
    for (let i = 1; i < coords.length; i++) acc.push(acc[i - 1] + dist(coords[i - 1], coords[i]));
    const total = acc[acc.length - 1];
    const line = { coords, acc };
    const listed = route.legs.reduce((sum, leg) => sum + leg.length, 0) || 1;
    const steps = [];
    let walked = 0;
    let lastLength = 0; // longitud del tramo que dio pie al último aviso
    route.legs.forEach((leg, i) => {
      const at = (walked / listed) * total;
      walked += leg.length;
      let turn = 'start';
      const last = steps[steps.length - 1];
      if (i) {
        const here = pointAt(line, at);
        turn = turnKind(bearing(pointAt(line, at - LOOK), here), bearing(here, pointAt(line, at + LOOK)));
      }
      // Una curva suave sin cambiar de calle es seguir recto.
      if (turn.startsWith('slight') && leg.name === last.name && leg.name !== UNNAMED) turn = 'straight';
      if (turn === 'straight') {
        // El aviso anterior era un paso corto sin nombre: se le pone la calle a la que lleva.
        if (last.name === UNNAMED && lastLength < BRIEF && leg.name !== UNNAMED) {
          Object.assign(last, { cls: leg.cls, name: leg.name, text: phrase(last.turn, leg, steps[steps.length - 2]) });
          lastLength = leg.length;
          return;
        }
        // Un cambio de tramo que no se nota al andar no merece un aviso.
        const roof = (cls) => (cls === 'covered' || cls === 'passage' ? cls : '');
        const arcadeChange = roof(leg.cls) !== roof(last.cls);
        if (leg.length < BRIEF / (arcadeChange ? 2 : 1)) return;
        if (!arcadeChange && (leg.name === last.name || leg.name === UNNAMED)) return;
      }
      steps.push({ at, turn, cls: leg.cls, name: leg.name, text: phrase(turn, leg, last) });
      lastLength = leg.length;
    });
    steps.push({ at: total, turn: 'arrive', cls: 'open', name: '', text: 'Has llegado' });
    return { coords, acc, total, steps };
  }

  // La proyección más cercana a la línea, limitada a una ventana de distancias recorridas.
  function closest(plan, p, from = 0, to = Infinity) {
    const found = [];
    for (let i = 1; i < plan.coords.length; i++) {
      if (plan.acc[i] < from || plan.acc[i - 1] > to) continue;
      const [a, b] = [plan.coords[i - 1], plan.coords[i]];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const low = len2 ? Math.max(0, (from - plan.acc[i - 1]) / Math.sqrt(len2)) : 0;
      const high = len2 ? Math.min(1, (to - plan.acc[i - 1]) / Math.sqrt(len2)) : 0;
      let t = len2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
      t = Math.max(low, Math.min(high, t));
      const offset = dist(p, [a[0] + t * dx, a[1] + t * dy]);
      found.push({ offset, along: plan.acc[i - 1] + t * (plan.acc[i] - plan.acc[i - 1]) });
    }
    if (!found.length) return null;
    const least = Math.min(...found.map((f) => f.offset));
    // Entre las igual de cercanas, la de la primera pasada: así una calle de ida y vuelta no te adelanta.
    const near = found.filter((f) => f.offset <= least + 8);
    return near.filter((f) => f.along - near[0].along < 30).reduce((best, f) => (f.offset < best.offset ? f : best));
  }

  // state anterior (o null) + posición {x, y, accuracy} -> nuevo estado.
  function track(plan, state, fix) {
    const p = [fix.x, fix.y];
    const accuracy = fix.accuracy ?? 10;
    const weak = accuracy > 40;
    let hit = state ? closest(plan, p, state.along - 30, state.along + 120) : closest(plan, p);
    if (state && (!hit || hit.offset > TOLERANCE)) {
      const anywhere = closest(plan, p);
      if (anywhere && anywhere.offset < 12) hit = anywhere; // has atajado o el GPS vuelve tras un hueco
    }
    const tolerance = Math.max(TOLERANCE, Math.min(accuracy, 40) + 10);
    const away = !hit || hit.offset > tolerance;
    const strikes = away ? (weak ? state?.strikes ?? 0 : (state?.strikes ?? 0) + 1) : 0;
    const along = away ? state?.along ?? 0 : hit.along;
    const remaining = Math.max(0, plan.total - along);
    const next = plan.steps.find((s) => s.at > along + 5) || plan.steps[plan.steps.length - 1];
    const toEnd = dist(p, plan.coords[plan.coords.length - 1]);
    return {
      along,
      remaining,
      next,
      toNext: Math.max(0, next.at - along),
      offset: hit ? hit.offset : Infinity,
      strikes,
      offRoute: strikes >= 3,
      weak,
      arrived: !away && (remaining < 12 || (remaining < 40 && toEnd < Math.max(12, Math.min(accuracy, 25)))),
    };
  }

  function spoken(metres) {
    if (metres < 12) return 'ahora';
    if (metres < 100) return `en ${Math.round(metres / 10) * 10} metros`;
    if (metres < 1000) return `en ${Math.round(metres / 50) * 50} metros`;
    return `en ${(metres / 1000).toFixed(1).replace('.', ',')} kilómetros`;
  }

  const api = { build, track, turnKind, spoken, pointAt, bearing };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Nav = api;
})(this);
