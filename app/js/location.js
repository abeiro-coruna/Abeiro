// Posición y brújula del móvil.
(function (root) {
  'use strict';

  const ERRORS = { 1: 'denied', 2: 'unavailable', 3: 'timeout' };

  function create({ onFix, onStatus, onLost }) {
    let watch = null;
    let status = 'off';
    let fix = null;
    let compass = null;
    let listening = false;

    const set = (next) => {
      if (next === status) return;
      status = next;
      onStatus?.(status);
    };

    function orientation(event) {
      // iOS da el rumbo en webkitCompassHeading; el resto, con alpha absoluto.
      let heading = event.webkitCompassHeading;
      if (heading == null && event.absolute && event.alpha != null) heading = 360 - event.alpha;
      if (heading == null) return;
      const turned = (heading + (screen.orientation?.angle || 0)) % 360;
      if (compass != null && Math.abs(((turned - compass + 540) % 360) - 180) < 4) return;
      compass = turned;
      if (fix) onFix?.({ ...fix, heading: compass });
    }

    // En iOS la brújula solo se puede pedir desde un toque del usuario.
    async function askCompass() {
      if (listening || !('DeviceOrientationEvent' in window)) return;
      try {
        const ask = window.DeviceOrientationEvent.requestPermission;
        if (ask && (await ask.call(window.DeviceOrientationEvent)) !== 'granted') return;
      } catch { return; }
      listening = true;
      window.addEventListener('deviceorientationabsolute', orientation);
      window.addEventListener('deviceorientation', orientation);
    }

    function start() {
      if (!('geolocation' in navigator)) return set('unavailable');
      if (watch != null) return;
      set('asking');
      watch = navigator.geolocation.watchPosition(
        ({ coords, timestamp }) => {
          const moving = coords.heading != null && !Number.isNaN(coords.heading) && coords.speed > 0.8;
          fix = {
            lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy,
            heading: moving ? coords.heading : compass, t: timestamp,
          };
          set('on');
          onFix?.(fix);
        },
        (error) => {
          const kind = ERRORS[error.code] || 'unavailable';
          // Un tiempo de espera o un corte con posición ya conocida no apaga el seguimiento.
          if (kind !== 'denied' && fix) return onLost?.();
          set(kind);
          if (kind === 'denied') stop(true);
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
      );
    }

    function stop(keepStatus = false) {
      if (watch != null) navigator.geolocation.clearWatch(watch);
      watch = null;
      if (!keepStatus) { fix = null; set('off'); }
    }

    return { start, stop, askCompass, get status() { return status; }, get fix() { return fix; } };
  }

  // ¿Ya dio permiso otra vez? Entonces se puede empezar sin preguntar.
  async function granted() {
    try {
      return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
    } catch { return false; }
  }

  root.Locator = { create, granted };
})(this);
