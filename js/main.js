'use strict';
// Main loop, attract-mode demo, and mouse/touch paddle control.
(function (BB) {
  const App = BB.App;
  const canvas = document.getElementById('game');
  const R = new BB.Renderer(canvas);
  BB.renderer = R;

  // ---------- background demo (CPU vs CPU behind the menus) ----------
  let demo = null;
  function newDemo() {
    demo = new BB.Game({
      mode: BB.pick(['classic', 'chaos', 'twoball']),
      lives: 3,
      powerups: 'normal',
      obstacles: true,
      seats: [
        { type: 'hard', name: 'NOVA', color: '#00f0ff' },
        { type: 'normal', name: 'VOLT', color: '#ff2bd6' },
        { type: 'hard', name: 'ZAP', color: '#39ff14' },
        { type: 'normal', name: 'FLUX', color: '#ffb800' },
      ],
    }, { demo: true });
  }

  // ---------- loop ----------
  let last = performance.now();
  function frame(ts) {
    step(ts);
    requestAnimationFrame(frame);
  }
  // Browsers stop requestAnimationFrame (and slow down timers) in background tabs.
  // A LAN host must keep simulating for the other players, so a worker-driven
  // clock takes over when frames stop arriving.
  function backgroundTick() {
    const now = performance.now();
    if (now - last > 120 && App.mode === 'host' && App.game) step(now, true);
  }
  try {
    const src = 'setInterval(function(){postMessage(0)},33)';
    const worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = backgroundTick;
  } catch (err) {
    setInterval(backgroundTick, 33);
  }

  function step(ts, background) {
    let elapsed = Math.max(0, (ts - last) / 1000);
    last = ts;
    if (background && App.game && !App.paused) {
      // catch up in small steps so physics stay stable
      elapsed = Math.min(elapsed, 0.5);
      while (elapsed > 0.05) { App.game.update(0.05); elapsed -= 0.05; }
    }
    const dt = Math.min(0.05, elapsed);
    try {
      if (App.mode === 'client' && BB.Client.view) {
        BB.Client.tick(dt);
        const me = BB.Client.mySeat();
        R.render(BB.Client.view, { rot: me ? BB.SEAT_ROT[me.id] : 0, localSeat: me ? me.id : -1 });
      } else if (App.game) {
        if (!App.paused) App.game.update(dt);
        if (App.mode === 'host' && BB.Host.active) BB.Host.tick(App.game, dt);
        R.render(App.game, {});
      } else {
        if (!demo || (demo.state === 'over' && demo.overT > 2.5)) newDemo();
        demo.update(dt);
        R.render(demo, { demo: true });
      }
    } catch (err) {
      console.error(err);
    }
  }
  requestAnimationFrame(frame);

  // ---------- mouse / touch ----------
  const pointers = new Map(); // pointerId -> { seat } | { client: true }
  BB.clearPointers = () => pointers.clear();

  function seatFromWorld(p) {
    const dx = p.x - BB.A / 2, dy = p.y - BB.A / 2;
    if (Math.abs(dy) > Math.abs(dx)) return dy > 0 ? 0 : 1;
    return dx < 0 ? 2 : 3;
  }
  const axisOf = (seatId, p) => (BB.SEAT_INFO[seatId].axis === 'x' ? p.x : p.y);

  canvas.addEventListener('pointerdown', (e) => {
    BB.audio.start();
    if (App.screen != null) return;
    const p = R.toWorld(e.clientX, e.clientY);
    if (App.mode === 'client') {
      const me = BB.Client.mySeat();
      if (!me) return;
      pointers.set(e.pointerId, { client: true });
      BB.Client.pointer = axisOf(me.id, p);
    } else if (App.game) {
      let s = App.game.seats[seatFromWorld(p)];
      if (!s.alive || s.type !== 'human') {
        // with only one local player, let them steer from anywhere
        const humans = App.game.seats.filter((x) => x.alive && x.type === 'human');
        if (humans.length !== 1) return;
        s = humans[0];
      }
      pointers.set(e.pointerId, { seat: s.id });
      s.pointer = axisOf(s.id, p);
    } else return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    const info = pointers.get(e.pointerId);
    if (!info) return;
    const p = R.toWorld(e.clientX, e.clientY);
    if (info.client) {
      const me = BB.Client.mySeat();
      if (me) BB.Client.pointer = axisOf(me.id, p);
    } else if (App.game) {
      App.game.seats[info.seat].pointer = axisOf(info.seat, p);
    }
  });

  function release(e) {
    const info = pointers.get(e.pointerId);
    if (!info) return;
    pointers.delete(e.pointerId);
    if (info.client) BB.Client.pointer = null;
    else if (App.game) App.game.seats[info.seat].pointer = null;
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
})(window.BB);
