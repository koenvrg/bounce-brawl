'use strict';
// LAN play. The host PC runs the real simulation and streams snapshots;
// clients send their paddle input and render what the host sends.
// All traffic goes through the tiny relay in server.py (WebSocket at /ws).
(function (BB) {
  const A = BB.A;
  BB.net = {
    available: location.protocol === 'http:' || location.protocol === 'https:',
  };

  class Conn {
    constructor(hello, onMsg, onClose) {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      this.ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws.onopen = () => this.send(hello);
      this.ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch (err) { return; }
        onMsg(m);
      };
      this.ws.onclose = () => onClose();
      this.ws.onerror = () => {};
    }
    send(m) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
    close() { try { this.ws.close(); } catch (e) { /* ignore */ } }
  }

  const SNAPSHOT_DT = 1 / 30; // host -> client state rate
  const MAX_CPU_DELAY = 1;     // seconds; keeps CPUs playable on terrible connections

  // ---------------------------------------------------------------- host
  const Host = {
    conn: null,
    ok: false,
    error: null,
    peers: new Map(), // id -> { id, name }
    info: null,       // { urls: [...] }
    listener: null,
    sendTimer: 0,
    pingTimer: null,

    get active() { return !!(this.conn && this.ok); },

    start(listener) {
      this.stop();
      this.listener = listener;
      this.error = null;
      // Measure each player's round trip (host -> relay -> player -> relay -> host).
      this.pingTimer = setInterval(() => {
        if (this.active && this.peers.size) this.broadcast({ t: 'ping', k: performance.now() });
      }, 1000);
      this.conn = new Conn({ t: 'hello', role: 'host' }, (m) => this.onMsg(m), () => {
        const was = this.ok;
        this.conn = null;
        this.ok = false;
        this.peers.clear();
        this.emit(was ? 'closed' : 'error', was ? null : (this.error || 'Could not reach the LAN server.'));
      });
      fetch('/info').then((r) => r.json()).then((d) => { this.info = d; this.emit('info'); }).catch(() => {});
    },

    stop() {
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this.conn) { const c = this.conn; this.conn = null; c.close(); }
      this.ok = false;
      this.peers.clear();
    },

    emit(ev, arg) { if (this.listener) this.listener(ev, arg); },

    onMsg(m) {
      switch (m.t) {
        case 'welcome': this.ok = true; this.emit('ok'); break;
        case 'error': this.error = m.msg; break;
        case 'peer-join':
          this.peers.set(m.id, { id: m.id, name: cleanName(m.name) || 'Guest ' + m.id });
          if (BB.audio) BB.audio.join();
          this.emit('join', m.id);
          break;
        case 'peer-leave':
          this.peers.delete(m.id);
          this.emit('leave', m.id);
          break;
        case 'peer': this.onPeer(m.id, m.m || {}); break;
      }
    },

    onPeer(id, m) {
      if (m.t === 'pong') {
        const p = this.peers.get(id);
        const rtt = performance.now() - Number(m.k);
        if (!p || !(rtt >= 0 && rtt < 5000)) return;
        // smooth out jitter so the CPUs' delay doesn't jump around
        p.rtt = p.rtt == null ? rtt : p.rtt * 0.7 + rtt * 0.3;
        this.emit('ping', id);
      } else if (m.t === 'input') {
        const g = BB.App && BB.App.game;
        if (!g) return;
        const s = g.seats.find((x) => x.peer === id && x.type === 'remote');
        if (!s) return;
        s.remote.input = BB.clamp(Number(m.i) || 0, -1, 1);
        s.remote.pointer = m.p == null || !isFinite(m.p) ? null : BB.clamp(Number(m.p), 0, A);
      }
    },

    send(to, m) { if (this.conn) this.conn.send({ t: 'send', to, m }); },
    broadcast(m) { this.send('all', m); },

    // Average lag of the real players in these seats, in seconds. Local players
    // count as 0; a LAN player's lag is their round trip plus the client's
    // one-snapshot interpolation buffer. CPUs use this as their input delay
    // so they don't out-react everybody when the host is far away.
    cpuDelay(seats) {
      let sum = 0, n = 0;
      for (const s of seats) {
        if (s.alive === false) continue;
        if (s.type === 'human') { n++; continue; }
        if (s.type !== 'remote') continue;
        const p = this.peers.get(s.peer);
        if (!p || p.rtt == null) continue; // not measured yet
        sum += p.rtt / 1000 + SNAPSHOT_DT;
        n++;
      }
      return n ? Math.min(MAX_CPU_DELAY, sum / n) : 0;
    },

    // called every frame by the app while hosting a match
    tick(game, dt) {
      game.aiDelay = this.cpuDelay(game.seats);
      this.sendTimer -= dt;
      if (this.sendTimer > 0) return;
      this.sendTimer = SNAPSHOT_DT;
      this.broadcast({ t: 'state', s: game.snapshot(), ev: game.outbox });
      game.outbox = [];
    },
  };

  function cleanName(n) { return String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 12); }

  // ---------------------------------------------------------------- client view
  // Looks like a Game to the renderer, built from host snapshots.
  class ClientView {
    constructor() {
      this.effects = new BB.Effects(true);
      this.seats = BB.SEAT_INFO.map((info, i) => ({
        id: i, info, pid: null, type: 'off', name: '', color: '#ffffff', active: false, alive: false, lives: 0,
        pos: A / 2, len: BB.PADDLE_LEN, fx: {}, hitFlash: 0, stats: { hits: 0, conceded: 0, powerups: 0 }, outAt: null,
      }));
      this.balls = [];
      this.pickups = [];
      this.layoutIdx = -1;
      this.obs = BB.buildObstacles(-1);
      this.gravity = null;
      this.state = 'countdown';
      this.countdown = 3;
      this.time = 0;
      this.rally = 0;
      this.longestRally = 0;
      this.winner = null;
      this.modeKey = 'classic';
      this.prev = null;
      this.cur = null;
      this.recvAt = 0;
      this.interval = 1 / 30;
      this.trails = new Map();
    }

    onState(s, events) {
      const now = performance.now();
      if (this.cur) this.interval = BB.clamp((now - this.recvAt) / 1000, 0.015, 0.12);
      this.prev = this.cur;
      this.cur = s;
      this.recvAt = now;
      for (const ev of events || []) this.effects.apply(ev);
      if (s.li !== this.layoutIdx) {
        this.layoutIdx = s.li;
        this.obs = BB.buildObstacles(s.li);
      }
      this.state = s.st;
      this.countdown = s.cd;
      this.rally = s.ry;
      this.longestRally = s.lr;
      this.winner = s.w;
      this.modeKey = s.md;
      this.gravity = s.gv;
      s.seats.forEach((d, i) => {
        const z = this.seats[i];
        z.pid = d.pid; z.type = d.ty; z.name = d.nm; z.color = d.c; z.active = d.a; z.alive = d.al; z.lives = d.lv;
        z.fx = d.fx; z.hitFlash = d.hf; z.outAt = d.oa;
        z.stats = { hits: d.sh, conceded: d.sc, powerups: d.sp };
      });
      this.pickups = s.pk.map((p) => ({ id: p.id, x: p.x, y: p.y, type: p.ty, t: p.t, life: p.l }));
      this.obs.bumpers.forEach((u, i) => { u.flash = Math.max(u.flash, s.bf[i] || 0); });
    }

    update(dt) {
      this.effects.update(dt);
      const cur = this.cur;
      if (!cur) return;
      const prev = this.prev || cur;
      const a = BB.clamp((performance.now() - this.recvAt) / 1000 / this.interval, 0, 1);
      const lerp = (x, y) => x + (y - x) * a;
      this.time = lerp(prev.tm, cur.tm);
      BB.updateObstacles(this.obs, lerp(prev.ot, cur.ot), dt);
      cur.seats.forEach((d, i) => {
        const p = prev.seats[i] || d;
        this.seats[i].pos = lerp(p.p, d.p);
        this.seats[i].len = lerp(p.l, d.l);
      });
      const prevBalls = new Map(prev.balls.map((b) => [b.id, b]));
      const seen = new Set();
      this.balls = cur.balls.map((b) => {
        const p = prevBalls.get(b.id);
        let x = b.x, y = b.y;
        if (p && Math.abs(p.x - b.x) + Math.abs(p.y - b.y) < 150) { x = lerp(p.x, b.x); y = lerp(p.y, b.y); }
        else if (p) this.trails.delete(b.id); // teleported
        let tr = this.trails.get(b.id);
        if (!tr) { tr = []; this.trails.set(b.id, tr); }
        tr.push(x, y);
        if (tr.length > 28) tr.splice(0, 2);
        seen.add(b.id);
        return { id: b.id, x, y, r: b.r, lastHit: b.lh, ghost: b.g, spawnT: b.sp, trail: tr };
      });
      for (const id of this.trails.keys()) if (!seen.has(id)) this.trails.delete(id);
    }

    placements() {
      const act = this.seats.filter((s) => s.active);
      return act.sort((a, b) => {
        if (a.id === this.winner) return -1;
        if (b.id === this.winner) return 1;
        return (b.outAt == null ? Infinity : b.outAt) - (a.outAt == null ? Infinity : a.outAt);
      });
    }
  }

  // ---------------------------------------------------------------- client
  const SEAT_ROT = [0, Math.PI, -Math.PI / 2, Math.PI / 2];

  const Client = {
    conn: null,
    id: null,
    view: null,
    lobby: null,
    listener: null,
    pointer: null,
    lastSent: null,
    sendTimer: 0,

    get connected() { return !!(this.conn && this.id != null); },

    join(name, listener) {
      this.leave();
      this.listener = listener;
      this.conn = new Conn({ t: 'hello', role: 'player', name: cleanName(name) }, (m) => this.onMsg(m), () => {
        const was = this.id != null;
        this.conn = null;
        this.id = null;
        this.emit(was ? 'closed' : 'error', this.error || 'Could not connect to the host.');
      });
    },

    leave() {
      if (this.conn) { const c = this.conn; this.conn = null; c.close(); }
      this.id = null;
      this.view = null;
      this.lobby = null;
      this.error = null;
    },

    emit(ev, arg) { if (this.listener) this.listener(ev, arg); },

    onMsg(m) {
      switch (m.t) {
        case 'welcome': this.id = m.id; this.emit('welcome'); break;
        case 'error': this.error = m.msg; break;
        case 'ping': if (this.conn) this.conn.send({ t: 'pong', k: m.k }); break;
        case 'host-left': this.view = null; this.emit('hostleft'); break;
        case 'lobby': this.lobby = m; this.view = null; this.emit('lobby'); break;
        case 'state': {
          const fresh = !this.view;
          if (fresh) this.view = new ClientView();
          this.view.onState(m.s, m.ev);
          if (fresh) this.emit('game');
          break;
        }
        case 'start': this.view = null; this.emit('start'); break;
        case 'paused': this.emit('paused', !!m.v); break;
        case 'over': this.emit('over'); break;
      }
    },

    mySeat() {
      if (!this.view) return null;
      const s = this.view.seats.find((z) => z.pid === this.id && z.active);
      return s || null;
    },

    rotation() {
      const s = this.mySeat();
      return s ? SEAT_ROT[s.id] : 0;
    },

    // called every frame while in a LAN match
    tick(dt) {
      if (!this.view) return;
      this.view.update(dt);
      const s = this.mySeat();
      if (!s) return;
      const rot = SEAT_ROT[s.id];
      const right = BB.input.any(['ArrowRight', 'KeyD']) ? 1 : 0;
      const left = BB.input.any(['ArrowLeft', 'KeyA']) ? 1 : 0;
      // which world direction is "right" on this player's (rotated) screen?
      const comp = s.info.axis === 'x' ? Math.cos(rot) : -Math.sin(rot);
      const input = Math.round((right - left) * comp);
      const p = this.pointer;
      const msg = { t: 'input', i: input, p: p == null ? null : Math.round(p) };
      this.sendTimer -= dt;
      const changed = !this.lastSent || this.lastSent.i !== msg.i || this.lastSent.p !== msg.p;
      if (changed || this.sendTimer <= 0) {
        if (this.conn) this.conn.send(msg);
        this.lastSent = msg;
        this.sendTimer = 0.1; // resend at least 10x per second as a heartbeat
      }
    },
  };

  // close sockets when the tab goes away so the server frees the host slot right away
  window.addEventListener('pagehide', () => {
    Host.listener = null;
    Client.listener = null;
    Host.stop();
    Client.leave();
  });

  BB.Host = Host;
  BB.Client = Client;
  BB.ClientView = ClientView;
  BB.SEAT_ROT = SEAT_ROT;
})(window.BB);
