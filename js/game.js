'use strict';
// Bounce Brawl - game simulation. Rendering-agnostic; emits effect events.
(function (BB) {
  const A = BB.A;
  let nextId = 1;

  // ---------- obstacles (shared by host simulation and network clients) ----------
  BB.buildObstacles = function (idx) {
    const L = BB.LAYOUTS[idx];
    const obs = { bumpers: [], blockers: [], portals: [], appear: 0 };
    if (!L) return obs;
    (L.bumpers || []).forEach(([x, y, r]) => obs.bumpers.push({ x, y, r, flash: 0 }));
    (L.blockers || []).forEach((b) => obs.blockers.push(Object.assign({ r: 10, ax: 0, ay: 0, bx: 0, by: 0 }, b)));
    const pc = ['#ff9a1f', '#2ee6ff'];
    (L.portals || []).forEach(([a, b], i) => obs.portals.push({ a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, r: 30, c: pc[i % 2] }));
    return obs;
  };

  BB.updateObstacles = function (obs, t, dt) {
    obs.appear = Math.min(1, obs.appear + dt * 2.5);
    for (const b of obs.blockers) {
      const off = Math.sin(t * b.speed + b.phase) * b.amp;
      const h = b.len / 2;
      if (b.axis === 'x') { const x = b.cx + off; b.ax = x - h; b.bx = x + h; b.ay = b.by = b.cy; }
      else { const y = b.cy + off; b.ay = y - h; b.by = y + h; b.ax = b.bx = b.cx; }
    }
    for (const u of obs.bumpers) u.flash = Math.max(0, u.flash - dt * 4);
  };

  function rotate(vx, vy, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [vx * c - vy * s, vx * s + vy * c];
  }

  class Game {
    constructor(cfg, opts = {}) {
      this.cfg = cfg;
      this.demo = !!opts.demo;
      this.onOver = opts.onOver || null;
      this.net = !!opts.net;
      this.outbox = [];
      this.effects = new BB.Effects(!this.demo);
      this.modeKey = BB.MODES[cfg.mode] ? cfg.mode : 'classic';
      this.mode = BB.MODES[this.modeKey];
      // Host-tuned settings (percentages) applied on top of the mode's values.
      const tune = BB.cleanTune(cfg.tune);
      this.base = this.mode.base * tune.ballSpeed / 100;
      const tm = BB.TUNE.find((d) => d.key === 'maxSpeed');
      this.maxSpeed = tune.maxSpeed >= tm.max ? BB.SPEED_CAP : Math.max(this.base, (this.mode.max || BB.MAX_SPEED) * tune.maxSpeed / 100);
      this.ramp = 1 + (this.mode.ramp - 1) * tune.accel / 100;
      this.paddleLen = BB.PADDLE_LEN * tune.paddleSize / 100;
      this.paddleSpeed = BB.PADDLE_SPEED * tune.paddleSpeed / 100;
      this.ballR = BB.BALL_R * tune.ballSize / 100;
      this.powerList = BB.cleanPowerList(cfg.powerList);
      this.startLives = this.mode.lives || BB.clamp((cfg.lives | 0) || 5, 1, 10);
      this.powerMode = this.powerList.length ? this.mode.powerups || cfg.powerups || 'normal' : 'off';
      this.obstaclesOn = !!(this.mode.obstacles || cfg.obstacles);
      this.lifesteal = !!cfg.lifesteal;
      this.ownGoalLives = this.lifesteal && cfg.ownGoal2 ? 2 : 1; // lives lost to an own goal

      this.seats = BB.SEAT_INFO.map((info, i) => {
        const sc = (cfg.seats && cfg.seats[i]) || { type: 'off' };
        const active = sc.type !== 'off';
        return {
          id: i, info, type: sc.type, name: sc.name || 'Player ' + (i + 1), color: sc.color || BB.COLORS[i],
          active, alive: active, lives: active ? this.startLives : 0, peer: sc.peer == null ? null : sc.peer,
          pos: A / 2, vel: 0, len: this.paddleLen, fx: {}, hitFlash: 0, outAt: null,
          ai: { timer: 0, target: A / 2 },
          pointer: null,                       // local mouse/touch target (axis coordinate)
          remote: { input: 0, pointer: null }, // input from a LAN client
          stats: { hits: 0, conceded: 0, powerups: 0 },
        };
      });

      this.balls = [];
      this.serves = [];
      this.pickups = [];
      this.layoutIdx = -1;
      this.obs = BB.buildObstacles(-1);
      this.obsTime = 0;
      this.gravity = null;
      this.time = 0;
      this.clock = 0;      // real (unscaled) seconds, for the CPUs' input delay
      this.aiDelay = 0;    // seconds; set by the LAN host to the players' average lag
      this.ballHist = [];  // [{ t, balls }] recent ball states the CPUs can "see"
      this.timeScale = 1;
      this.slowmoT = 0;
      this.rally = 0;
      this.longestRally = 0;
      this.state = 'countdown';
      this.countdown = this.demo ? 0.01 : 3;
      this.lastCount = 4;
      this.overT = 0;
      this.overFired = false;
      this.winner = null;
      this.result = null;
      this.pickupTimer = this.nextPickupDelay();
      if (this.obstaclesOn) this.loadLayout();
      for (let i = 0; i < this.mode.balls; i++) this.serves.push({ t: 0.3 + i * 0.8 });
      this.buildPlanes();
    }

    // ---------- events ----------
    emit(ev) { this.effects.apply(ev); if (this.net) this.outbox.push(ev); }
    snd(n, a) { this.emit({ k: 'snd', n, a }); }
    burst(x, y, c, n, sp, sz, l) { this.emit({ k: 'burst', x: Math.round(x), y: Math.round(y), c, n, sp, sz, l }); }
    ring(x, y, c, vr, l, w) { this.emit({ k: 'ring', x: Math.round(x), y: Math.round(y), c, vr, l, w }); }
    text(x, y, text, c, s, l) { this.emit({ k: 'text', x: Math.round(x), y: Math.round(y), text, c, s, l }); }

    aliveSeats() { return this.seats.filter((s) => s.alive); }

    // ---------- setup helpers ----------
    loadLayout() {
      let idx;
      do { idx = Math.floor(Math.random() * BB.LAYOUTS.length); } while (idx === this.layoutIdx && BB.LAYOUTS.length > 1);
      this.layoutIdx = idx;
      this.obs = BB.buildObstacles(idx);
      BB.updateObstacles(this.obs, this.obsTime, 0);
    }

    nextPickupDelay() { return this.powerMode === 'lots' ? BB.rand(2.2, 3.8) : BB.rand(6, 10); }

    buildPlanes() {
      const P = BB.CORNER_PLANES.map((p) => ({ nx: p.nx, ny: p.ny, d: p.d, kind: 'corner' }));
      for (const s of this.seats) {
        const i = s.info;
        if (!s.alive) P.push({ nx: i.nx, ny: i.ny, d: i.d, kind: 'wall' });
        else if (s.fx.shield > 0) P.push({ nx: i.nx, ny: i.ny, d: i.d + 10, kind: 'shield', seat: s.id });
      }
      this.planes = P;
    }

    paddleBounds(s) {
      const h = s.len / 2;
      return [BB.CORNER - 20 + h, A - BB.CORNER + 20 - h];
    }

    paddleSeg(s) {
      const h = s.len / 2, i = s.info;
      return i.axis === 'x' ? [s.pos - h, i.line, s.pos + h, i.line] : [i.line, s.pos - h, i.line, s.pos + h];
    }

    // ---------- main update ----------
    update(dtReal) {
      if (this.slowmoT > 0) {
        this.slowmoT -= dtReal;
        if (this.slowmoT <= 0) this.timeScale = 1;
      }
      const dt = dtReal * this.timeScale;
      this.time += dt;
      this.clock += dtReal;
      this.recordBalls();
      this.effects.update(dt);
      this.obsTime += dt;
      BB.updateObstacles(this.obs, this.obsTime, dt);

      if (this.state === 'countdown') {
        this.countdown -= dtReal;
        const c = Math.max(0, Math.ceil(this.countdown));
        if (c !== this.lastCount) {
          this.lastCount = c;
          if (c > 0) this.snd('countdown', c);
        }
        this.updatePaddles(dt);
        if (this.countdown <= 0) { this.state = 'play'; this.snd('go'); }
        return;
      }

      if (this.state === 'over') {
        this.overT += dtReal;
        this.updatePaddles(dt);
        this.updateBalls(dt);
        if (!this.overFired && this.overT > 2.3) {
          this.overFired = true;
          if (this.onOver) this.onOver(this);
        }
        return;
      }

      this.updateEffects(dt);
      this.buildPlanes();
      this.updatePaddles(dt);
      this.updateServes(dt);
      this.updateBalls(dt);
      this.updatePickups(dt);
    }

    updateEffects(dt) {
      for (const s of this.seats) {
        for (const k in s.fx) {
          s.fx[k] -= dt;
          if (s.fx[k] <= 0) delete s.fx[k];
        }
      }
      if (this.gravity) {
        this.gravity.t -= dt;
        if (this.gravity.t <= 0 || !this.seats[this.gravity.seat].alive) this.gravity = null;
      }
    }

    // ---------- paddles ----------
    updatePaddles(dt) {
      for (const s of this.seats) {
        s.hitFlash = Math.max(0, s.hitFlash - dt * 4);
        if (!s.alive) continue;
        // Never longer than the side between the corner deflectors.
        const target = Math.min(BB.A - 2 * BB.CORNER, this.paddleLen * (s.fx.wide > 0 ? 1.6 : 1) * (s.fx.short > 0 ? 0.6 : 1));
        s.len += (target - s.len) * Math.min(1, dt * 10);
        const [lo, hi] = this.paddleBounds(s);

        if (s.fx.freeze > 0) {
          s.vel = 0;
        } else {
          const rev = s.fx.reverse > 0 ? -1 : 1;
          const isPlayer = (s.type === 'human' || s.type === 'remote') && !(s.fx.auto > 0);
          let ctl = null;
          if (isPlayer) ctl = s.type === 'remote' ? s.remote : { input: this.keyInput(s), pointer: s.pointer };

          if (ctl && ctl.pointer != null) {
            let tgt = rev < 0 ? A - ctl.pointer : ctl.pointer;
            tgt = BB.clamp(tgt, lo, hi);
            const maxV = this.paddleSpeed * 1.6;
            const v = BB.clamp((tgt - s.pos) / Math.max(dt, 1e-4), -maxV, maxV);
            s.vel = v;
            s.pos += v * dt;
          } else {
            let input, mul = 1;
            if (ctl) {
              input = BB.clamp(ctl.input || 0, -1, 1) * rev;
            } else {
              // CPUs can't "un-reverse" like a human would, so instead of inverting
              // their input (which pins them in a corner) they get slow and sloppy.
              const lvl = BB.AI_LEVELS[s.type] || BB.AI_LEVELS.hard;
              input = this.aiInput(s, dt, lvl);
              mul = lvl.speed * (rev < 0 ? 0.55 : 1);
            }
            const tv = input * this.paddleSpeed * mul;
            s.vel += (tv - s.vel) * Math.min(1, dt * 20);
            s.pos += s.vel * dt;
          }
        }
        if (s.pos < lo) { s.pos = lo; if (s.vel < 0) s.vel = 0; }
        if (s.pos > hi) { s.pos = hi; if (s.vel > 0) s.vel = 0; }
      }
    }

    keyInput(s) {
      if (this.demo || !BB.input) return 0;
      const k = s.info.keys;
      return (BB.input.down(k[1]) ? 1 : 0) - (BB.input.down(k[0]) ? 1 : 0);
    }

    aiInput(s, dt, lvl) {
      const ai = s.ai;
      ai.timer -= dt;
      if (ai.timer <= 0) {
        ai.timer = lvl.react * (0.7 + Math.random() * 0.6);
        ai.target = this.aiTarget(s, lvl);
      }
      const diff = ai.target - s.pos;
      if (Math.abs(diff) < 6) return 0;
      return BB.clamp(diff / 45, -1, 1);
    }

    // Keep a short history of ball states so CPUs can react with the same delay
    // as the (networked) human players.
    recordBalls() {
      const h = this.ballHist;
      if (!(this.aiDelay > 0)) { h.length = 0; return; }
      h.push({
        t: this.clock,
        balls: this.balls.map((b) => ({
          x: b.x, y: b.y, vx: b.vx, vy: b.vy, r: b.r, speed: b.speed, ghost: b.ghost, spawnT: b.spawnT, stuck: b.stuck,
        })),
      });
      const keepFrom = this.clock - this.aiDelay - 0.25;
      let drop = 0;
      while (drop < h.length - 1 && h[drop + 1].t <= keepFrom) drop++;
      if (drop) h.splice(0, drop);
    }

    // The balls as the CPUs perceive them: aiDelay seconds in the past.
    aiBalls() {
      const h = this.ballHist;
      if (!(this.aiDelay > 0) || !h.length) return this.balls;
      const want = this.clock - this.aiDelay;
      let e = h[0];
      for (let i = h.length - 1; i >= 0; i--) if (h[i].t <= want) { e = h[i]; break; }
      return e.balls;
    }

    aiTarget(s, lvl) {
      const balls = this.aiBalls();
      const inf = s.info;
      const ax = (b) => (inf.axis === 'x' ? b.x : b.y);
      const av = (b) => (inf.axis === 'x' ? b.vx : b.vy);
      let best = null, bestT = Infinity;
      for (const b of balls) {
        if (b.spawnT > 0 || b.stuck) continue;
        const vn = b.vx * inf.nx + b.vy * inf.ny;
        if (vn >= -1) continue; // not moving toward this goal
        const dn = inf.axis === 'x' ? (b.y - inf.line) * inf.ny : (b.x - inf.line) * inf.nx;
        if (dn < 0) continue;
        const t = dn / -vn;
        if (t < bestT) { bestT = t; best = b; }
      }
      if (!best) {
        if (lvl.idleTrack && balls.length) return A / 2 + (ax(balls[0]) - A / 2) * 0.4;
        return A / 2;
      }
      let p;
      if (lvl.predict) {
        p = ax(best) + av(best) * bestT;
        const lo = best.r, hi = A - best.r, w = hi - lo;
        let q = (p - lo) % (2 * w);
        if (q < 0) q += 2 * w;
        p = q > w ? lo + 2 * w - q : lo + q;
      } else {
        p = ax(best) + av(best) * Math.min(bestT, 0.25);
      }
      let err = lvl.err * (0.5 + best.speed / 700);
      if (best.ghost > 0) err *= 2.5;
      if (s.fx.reverse > 0) err *= 2.2;
      p += BB.rand(-err, err);
      p += BB.rand(-1, 1) * s.len * lvl.aimSpread;
      return p;
    }

    // ---------- balls ----------
    updateServes(dt) {
      for (let i = this.serves.length - 1; i >= 0; i--) {
        this.serves[i].t -= dt;
        if (this.serves[i].t <= 0) { this.serves.splice(i, 1); this.spawnBall(); }
      }
      const want = this.mode.balls;
      if (this.balls.length + this.serves.length < want) this.serves.push({ t: 1.0 });
    }

    spawnBall() {
      const b = {
        id: nextId++, x: A / 2, y: A / 2, vx: 0, vy: 0, speed: this.base, r: this.ballR,
        spin: 0, lastHit: null, big: 0, tiny: 0, ghost: 0, spawnT: 0.8, trail: [], portalCd: 0, idle: 0, idleSeat: null, stuck: null, dead: false,
      };
      this.balls.push(b);
      this.ring(b.x, b.y, '#ffffff', -160, 0.7, 3);
      this.snd('serve');
    }

    launch(b) {
      const alive = this.aliveSeats();
      if (!alive.length) return;
      const s = BB.pick(alive);
      const [vx, vy] = rotate(-s.info.nx, -s.info.ny, BB.rand(-0.45, 0.45));
      b.vx = vx * b.speed; b.vy = vy * b.speed;
      this.fixAngle(b);
    }

    fixAngle(b) {
      const sp = Math.hypot(b.vx, b.vy) || 1;
      let dx = b.vx / sp, dy = b.vy / sp;
      const m = 0.25, mm = Math.sqrt(1 - m * m);
      const sg = (v) => (v < 0 ? -1 : v > 0 ? 1 : Math.random() < 0.5 ? -1 : 1);
      if (Math.abs(dx) < m) { dx = sg(dx) * m; dy = sg(dy) * mm; }
      else if (Math.abs(dy) < m) { dy = sg(dy) * m; dx = sg(dx) * mm; }
      b.vx = dx * b.speed; b.vy = dy * b.speed;
    }

    updateBalls(dt) {
      for (const b of this.balls) {
        if (b.dead) continue;
        b.portalCd = Math.max(0, b.portalCd - dt);
        if (b.big > 0) b.big -= dt;
        if (b.tiny > 0) b.tiny -= dt;
        if (b.ghost > 0) b.ghost -= dt;
        const rt = Math.min(110, this.ballR * (b.big > 0 ? 22 / 12 : b.tiny > 0 ? 7 / 12 : 1));
        b.r += (rt - b.r) * Math.min(1, dt * 8);

        if (b.spawnT > 0) {
          b.spawnT -= dt;
          if (b.spawnT <= 0) { b.spawnT = 0; this.launch(b); }
          continue;
        }

        if (b.stuck) { this.updateStuck(b, dt); this.pushTrail(b); continue; }

        if (Math.abs(b.spin) > 0.001) {
          [b.vx, b.vy] = rotate(b.vx, b.vy, b.spin * dt);
          b.spin *= Math.exp(-1.3 * dt);
        }
        if (this.gravity) {
          const g = this.seats[this.gravity.seat].info;
          b.vx += -g.nx * 560 * dt;
          b.vy += -g.ny * 560 * dt;
        }
        // anti-stall: a ball nobody touched for a while drifts toward a goal
        b.idle += dt;
        if (b.idle > 9) {
          if (b.idleSeat == null || !this.seats[b.idleSeat].alive) {
            const al = this.aliveSeats();
            b.idleSeat = al.length ? BB.pick(al).id : null;
          }
          if (b.idleSeat != null) {
            const g = this.seats[b.idleSeat].info;
            b.vx += -g.nx * 300 * dt;
            b.vy += -g.ny * 300 * dt;
          }
        }
        const sp = Math.hypot(b.vx, b.vy) || 1;
        b.vx = (b.vx / sp) * b.speed;
        b.vy = (b.vy / sp) * b.speed;

        const steps = Math.max(1, Math.ceil((b.speed * dt) / 5));
        const sdt = dt / steps;
        for (let i = 0; i < steps && !b.dead && !b.stuck; i++) {
          b.x += b.vx * sdt;
          b.y += b.vy * sdt;
          this.collide(b);
        }
        if (!b.dead) this.checkPickups(b);
        if (!isFinite(b.x) || !isFinite(b.y) || b.x < -200 || b.x > A + 200 || b.y < -200 || b.y > A + 200) b.dead = true;
        this.pushTrail(b);
      }
      this.balls = this.balls.filter((b) => !b.dead);
    }

    pushTrail(b) {
      b.trail.push(b.x, b.y);
      if (b.trail.length > 28) b.trail.splice(0, 2);
    }

    updateStuck(b, dt) {
      const s = this.seats[b.stuck.seat];
      if (!s.alive) { b.stuck = null; this.fixAngle(b); return; }
      b.stuck.t -= dt;
      const i = s.info, off = b.stuck.off * (s.len / 2);
      const dist = BB.PADDLE_R + b.r + 1;
      if (i.axis === 'x') { b.x = s.pos + off; b.y = i.line + i.ny * dist; }
      else { b.y = s.pos + off; b.x = i.line + i.nx * dist; }
      if (b.stuck.t <= 0) {
        const aim = BB.clamp(b.stuck.off + (s.vel / this.paddleSpeed) * 0.8, -1, 1);
        b.stuck = null;
        this.paddleBounce(b, s, aim, false);
        this.snd('hit', 0.6);
      }
    }

    collide(b) {
      // paddles (capsules)
      for (const s of this.seats) {
        if (!s.alive) continue;
        const [ax, ay, bx, by] = this.paddleSeg(s);
        const c = BB.closestOnSeg(b.x, b.y, ax, ay, bx, by);
        const dx = b.x - c.x, dy = b.y - c.y, d2 = dx * dx + dy * dy, R = b.r + BB.PADDLE_R;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2);
        let nx = s.info.nx, ny = s.info.ny;
        if (d > 0.0001) { nx = dx / d; ny = dy / d; }
        b.x = c.x + nx * R; b.y = c.y + ny * R;
        const front = nx * s.info.nx + ny * s.info.ny > 0.35;
        if (front) {
          const vn = b.vx * s.info.nx + b.vy * s.info.ny;
          if (vn < 0) {
            const along = s.info.axis === 'x' ? b.x : b.y;
            const off = BB.clamp((along - s.pos) / (s.len / 2), -1, 1);
            this.onPaddleHit(b, s, off);
            if (b.stuck) return;
          }
        } else {
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) { b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny; this.fixAngle(b); }
        }
      }

      // walls / corners / shields (half-planes)
      const inside = b.x >= 0 && b.x <= A && b.y >= 0 && b.y <= A;
      for (const p of this.planes) {
        if (p.kind === 'corner' && !inside) continue;
        const sd = b.x * p.nx + b.y * p.ny - p.d;
        if (sd >= b.r) continue;
        b.x += (b.r - sd) * p.nx;
        b.y += (b.r - sd) * p.ny;
        const vn = b.vx * p.nx + b.vy * p.ny;
        if (vn < 0) {
          b.vx -= 2 * vn * p.nx;
          b.vy -= 2 * vn * p.ny;
          this.fixAngle(b);
          if (p.kind === 'shield') {
            const s = this.seats[p.seat];
            delete s.fx.shield;
            this.burst(b.x, b.y, s.color, 30, 420, 4, 0.7);
            this.snd('shield');
            this.text(b.x, b.y - 30, 'BLOCKED!', s.color, 26);
            this.buildPlanes();
            return;
          }
          this.snd('wall');
          this.burst(b.x, b.y, '#b388ff', 5, 160, 2, 0.35);
        }
      }

      // bumpers
      for (const u of this.obs.bumpers) {
        const dx = b.x - u.x, dy = b.y - u.y, R = b.r + u.r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2) || 1, nx = dx / d, ny = dy / d;
        b.x = u.x + nx * R; b.y = u.y + ny * R;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny;
          b.speed = Math.min(this.maxSpeed, Math.max(b.speed * 1.05, this.base));
          u.flash = 1;
          this.fixAngle(b);
          this.snd('bumper');
          this.burst(u.x + nx * u.r, u.y + ny * u.r, '#ff2bd6', 10, 300, 3, 0.45);
        }
      }

      // moving blockers (capsules)
      for (const k of this.obs.blockers) {
        const c = BB.closestOnSeg(b.x, b.y, k.ax, k.ay, k.bx, k.by);
        const dx = b.x - c.x, dy = b.y - c.y, R = b.r + k.r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R) continue;
        const d = Math.sqrt(d2) || 1, nx = dx / d, ny = dy / d;
        b.x = c.x + nx * R; b.y = c.y + ny * R;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny;
          this.fixAngle(b);
          this.snd('wall');
          this.burst(c.x, c.y, '#b388ff', 8, 220, 2.5, 0.4);
        }
      }

      // portals
      if (b.portalCd <= 0) {
        for (const p of this.obs.portals) {
          for (const [from, to] of [[p.a, p.b], [p.b, p.a]]) {
            const dx = b.x - from.x, dy = b.y - from.y;
            if (dx * dx + dy * dy < 20 * 20) {
              this.ring(from.x, from.y, p.c, 260, 0.45, 4);
              b.x = to.x; b.y = to.y;
              [b.vx, b.vy] = rotate(b.vx, b.vy, BB.rand(-0.35, 0.35));
              this.fixAngle(b);
              b.portalCd = 0.6;
              b.trail.length = 0;
              this.ring(to.x, to.y, p.c, 260, 0.45, 4);
              this.snd('portal');
              return;
            }
          }
        }
      }

      // goals
      for (const s of this.seats) {
        if (!s.alive) continue;
        const i = s.info;
        if (b.x * i.nx + b.y * i.ny - i.d < -b.r) { this.onGoal(b, s); return; }
      }
    }

    onPaddleHit(b, s, off) {
      b.lastHit = s.id;
      b.idle = 0;
      b.idleSeat = null;
      s.stats.hits++;
      s.hitFlash = 1;
      this.rally++;
      if (this.rally > this.longestRally) this.longestRally = this.rally;
      if (s.fx.sticky > 0) {
        b.stuck = { seat: s.id, off, t: 0.55 };
        this.snd('stick');
        this.burst(b.x, b.y, '#39ff14', 10, 160, 2.5, 0.4);
        return;
      }
      this.paddleBounce(b, s, off, true);
    }

    paddleBounce(b, s, off, spinFromPaddle) {
      const i = s.info;
      const ang = off * 1.0;
      const axX = i.axis === 'x' ? 1 : 0, axY = i.axis === 'y' ? 1 : 0;
      const dx = i.nx * Math.cos(ang) + axX * Math.sin(ang);
      const dy = i.ny * Math.cos(ang) + axY * Math.sin(ang);
      b.speed = Math.min(this.maxSpeed, b.speed * this.ramp);
      b.vx = dx * b.speed; b.vy = dy * b.speed;
      const cross = i.nx * axY - i.ny * axX;
      b.spin = spinFromPaddle ? BB.clamp((s.vel / this.paddleSpeed) * 0.9 * cross, -0.9, 0.9) : 0;
      this.fixAngle(b);
      const sn = BB.clamp((b.speed - this.base) / Math.max(1, Math.min(this.maxSpeed, this.mode.max || BB.MAX_SPEED) - this.base), 0, 1);
      this.snd('hit', BB.clamp(sn, 0, 1));
      this.burst(b.x, b.y, s.color, 12, 280, 3, 0.45);
      this.emit({ k: 'shake', v: 2 + sn * 3 });
    }

    onGoal(b, s) {
      b.dead = true;
      const i = s.info;
      const gx = BB.clamp(b.x, 0, A), gy = BB.clamp(b.y, 0, A);
      this.burst(gx, gy, s.color, 50, 520, 4, 0.9);
      this.ring(gx, gy, s.color, 700, 0.6, 6);
      if (this.state !== 'play') return;
      const lost = b.lastHit === s.id ? this.ownGoalLives : 1;
      s.lives -= lost;
      s.stats.conceded++;
      this.rally = 0;
      this.emit({ k: 'shake', v: 14 });
      this.emit({ k: 'flash', v: 0.45, c: s.color });
      this.snd('goal');
      const tx = gx + i.nx * 90, ty = gy + i.ny * 90;
      if (s.lives <= 0) this.eliminate(s);
      else this.text(tx, ty, '-' + lost, s.color, 40);
      if (this.lifesteal) this.stealLife(b, s);
      if (this.state === 'play' && this.mode.shuffle && this.obstaclesOn) this.loadLayout();
    }

    // Lifesteal: the player who last hit the ball takes the life. Nobody gets it
    // for a ball straight from the serve, an own goal, or a thief who's out.
    stealLife(b, victim) {
      if (b.lastHit == null || b.lastHit === victim.id) return;
      const t = this.seats[b.lastHit];
      if (!t || !t.alive) return;
      t.lives++;
      const [ax, ay, bx, by] = this.paddleSeg(t);
      const x = (ax + bx) / 2 + t.info.nx * 70, y = (ay + by) / 2 + t.info.ny * 70;
      this.burst(x, y, t.color, 20, 260, 3, 0.6);
      this.text(x, y, '+1', t.color, 40);
      this.snd('pickup');
    }

    eliminate(s) {
      s.alive = false;
      s.lives = 0;
      s.outAt = this.time;
      s.fx = {};
      const [ax, ay, bx, by] = this.paddleSeg(s);
      for (let k = 0; k <= 6; k++) this.burst(ax + ((bx - ax) * k) / 6, ay + ((by - ay) * k) / 6, s.color, 18, 450, 4, 1.1);
      this.text(A / 2 - s.info.nx * 330, A / 2 - s.info.ny * 330, s.name + ' OUT!', s.color, 42, 1.8);
      this.emit({ k: 'shake', v: 24 });
      this.emit({ k: 'flash', v: 0.7, c: s.color });
      this.snd('eliminate');
      for (const b of this.balls) if (b.stuck && b.stuck.seat === s.id) b.stuck = null;
      this.buildPlanes();
      const alive = this.aliveSeats();
      if (alive.length <= 1) this.endMatch(alive[0] || null);
    }

    endMatch(winner) {
      this.state = 'over';
      this.winner = winner ? winner.id : null;
      this.overT = 0;
      this.timeScale = 0.3;
      this.slowmoT = 1.4;
      this.serves.length = 0;
      if (winner) {
        this.text(A / 2, A / 2 - 40, winner.name + ' WINS!', winner.color, 64, 3);
        for (let k = 0; k < 4; k++) this.burst(A / 2, A / 2, BB.pick([winner.color, '#ffffff']), 40, 700, 5, 1.6);
      } else {
        this.text(A / 2, A / 2 - 40, 'DRAW!', '#ffffff', 64, 3);
      }
      this.snd('win');
      if (!this.demo) this.result = BB.Stats.record(this);
    }

    placements() {
      const act = this.seats.filter((s) => s.active);
      return act.sort((a, b) => {
        if (a.id === this.winner) return -1;
        if (b.id === this.winner) return 1;
        return (b.outAt == null ? Infinity : b.outAt) - (a.outAt == null ? Infinity : a.outAt);
      });
    }

    // ---------- pickups ----------
    updatePickups(dt) {
      if (this.powerMode === 'off') return;
      this.pickupTimer -= dt;
      const max = this.powerMode === 'lots' ? 6 : 3;
      if (this.pickupTimer <= 0) {
        this.pickupTimer = this.nextPickupDelay();
        if (this.pickups.length < max) this.spawnPickup();
      }
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const p = this.pickups[i];
        p.t += dt;
        p.life -= dt;
        if (p.life <= 0) { this.pickups.splice(i, 1); this.burst(p.x, p.y, '#666688', 8, 120, 2, 0.4); }
      }
    }

    spawnPickup() {
      for (let tries = 0; tries < 25; tries++) {
        const x = BB.rand(230, 770), y = BB.rand(230, 770);
        const near = (px, py, r) => (x - px) * (x - px) + (y - py) * (y - py) < r * r;
        if (near(A / 2, A / 2, 90)) continue;
        if (this.obs.bumpers.some((u) => near(u.x, u.y, u.r + 60))) continue;
        if (this.obs.portals.some((p) => near(p.a.x, p.a.y, 80) || near(p.b.x, p.b.y, 80))) continue;
        if (this.obs.blockers.some((k) => near(k.cx, k.cy, 90))) continue;
        if (this.pickups.some((p) => near(p.x, p.y, 80))) continue;
        const types = this.powerList;
        let total = 0;
        for (const t of types) total += BB.POWERUPS[t].w;
        let r = Math.random() * total, type = types[0];
        for (const t of types) { r -= BB.POWERUPS[t].w; if (r <= 0) { type = t; break; } }
        this.pickups.push({ id: nextId++, x: Math.round(x), y: Math.round(y), type, t: 0, life: 14 });
        this.ring(x, y, BB.CAT_COLORS[BB.POWERUPS[type].cat], 120, 0.4, 3);
        this.snd('spawn');
        return;
      }
    }

    checkPickups(b) {
      if (b.lastHit == null) return;
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const p = this.pickups[i];
        const dx = b.x - p.x, dy = b.y - p.y, R = b.r + 24;
        if (dx * dx + dy * dy > R * R) continue;
        this.pickups.splice(i, 1);
        const s = this.seats[b.lastHit];
        if (!s.alive) continue;
        const def = BB.POWERUPS[p.type];
        s.stats.powerups++;
        const col = BB.CAT_COLORS[def.cat];
        this.burst(p.x, p.y, col, 24, 340, 3, 0.6);
        this.ring(p.x, p.y, col, 300, 0.5, 4);
        this.text(p.x, p.y - 30, def.name, col, 26);
        this.snd(def.cat === 'sabotage' ? 'sabotage' : 'pickup');
        this.applyPowerup(p.type, s, b);
      }
    }

    applyPowerup(type, s, b) {
      const others = this.seats.filter((o) => o.alive && o !== s);
      switch (type) {
        case 'multi':
          for (const k of [-1, 1]) {
            const nb = Object.assign({}, b, { id: nextId++, trail: [], stuck: null, portalCd: 0.3 });
            [nb.vx, nb.vy] = rotate(b.vx, b.vy, k * 0.4);
            this.fixAngle(nb);
            this.balls.push(nb);
          }
          break;
        case 'big': b.big = 10; b.tiny = 0; break;
        case 'tiny': b.tiny = 10; b.big = 0; break;
        case 'ghost': b.ghost = 4.5; break;
        case 'fast': b.speed = Math.min(this.maxSpeed, b.speed * 1.4); break;
        case 'slow': b.speed = Math.max(this.base * 0.75, b.speed * 0.6); break;
        case 'wide': s.fx.wide = 12; delete s.fx.short; break;
        case 'sticky': s.fx.sticky = 12; break;
        case 'auto': s.fx.auto = 8; break;
        case 'shrink': others.forEach((o) => { o.fx.short = 10; delete o.fx.wide; }); break;
        case 'reverse': others.forEach((o) => { o.fx.reverse = 7; }); break;
        case 'freeze':
          if (others.length) {
            const o = BB.pick(others);
            o.fx.freeze = 2.5;
            this.snd('freeze');
            const [ax, ay, bx, by] = this.paddleSeg(o);
            this.burst((ax + bx) / 2, (ay + by) / 2, '#9be7ff', 30, 260, 3, 0.8);
          }
          break;
        case 'shield': s.fx.shield = 12; this.buildPlanes(); break;
        case 'gravity':
          if (others.length) this.gravity = { seat: BB.pick(others).id, t: 6, from: s.id };
          break;
        case 'life': if (s.lives < 10) s.lives++; break; // never lowers lives gained by lifesteal
      }
    }

    // ---------- networking ----------
    snapshot() {
      const r = (v) => Math.round(v * 10) / 10;
      const fx = (o) => { const out = {}; for (const k in o) out[k] = r(o[k]); return out; };
      return {
        st: this.state, cd: r(this.countdown), tm: r(this.time), ot: r(this.obsTime), w: this.winner, ry: this.rally, lr: this.longestRally,
        md: this.modeKey, li: this.layoutIdx,
        seats: this.seats.map((s) => ({ pid: s.peer, ty: s.type, nm: s.name, c: s.color, a: s.active, al: s.alive, lv: s.lives, p: r(s.pos), l: r(s.len), hf: r(s.hitFlash), fx: fx(s.fx), sh: s.stats.hits, sc: s.stats.conceded, sp: s.stats.powerups, oa: s.outAt })),
        balls: this.balls.map((b) => ({ id: b.id, x: r(b.x), y: r(b.y), r: r(b.r), lh: b.lastHit, g: r(b.ghost), sp: r(b.spawnT) })),
        pk: this.pickups.map((p) => ({ id: p.id, x: p.x, y: p.y, ty: p.type, t: r(p.t), l: r(p.life) })),
        bf: this.obs.bumpers.map((u) => r(u.flash)),
        gv: this.gravity ? { seat: this.gravity.seat, t: r(this.gravity.t) } : null,
      };
    }
  }

  BB.Game = Game;

  // ---------- persistent stats ----------
  BB.Stats = {
    load() {
      const st = BB.store.get('stats', null);
      if (st && st.profiles && st.records) return st;
      return { profiles: {}, records: { longestRally: 0, longestRallyNames: '', matches: 0 } };
    },
    record(g) {
      const st = this.load();
      const players = g.seats.filter((s) => s.active && (s.type === 'human' || s.type === 'remote'));
      st.records.matches++;
      let newRecord = false;
      if (players.length && g.longestRally > st.records.longestRally) {
        st.records.longestRally = g.longestRally;
        st.records.longestRallyNames = players.map((s) => s.name).join(', ');
        newRecord = true;
      }
      for (const s of players) {
        const key = s.name.trim().toLowerCase() || 'player';
        const p = st.profiles[key] || (st.profiles[key] = { name: s.name, matches: 0, wins: 0, hits: 0, powerups: 0, bestRally: 0 });
        p.name = s.name;
        p.matches++;
        if (g.winner === s.id) p.wins++;
        p.hits += s.stats.hits;
        p.powerups += s.stats.powerups;
        p.bestRally = Math.max(p.bestRally, g.longestRally);
      }
      BB.store.set('stats', st);
      return { newRecord };
    },
    reset() { BB.store.remove('stats'); },
  };
})(window.BB);
