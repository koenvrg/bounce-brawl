'use strict';
// Visual + audio side effects (particles, floating text, shake, flash, sounds).
// The game simulation only "emits" events; this class turns them into effects.
// Networked clients receive the same events and replay them locally.
(function (BB) {
  const MAX_PARTICLES = 700;

  class Effects {
    constructor(sound = true) {
      this.sound = sound;
      this.particles = [];
      this.texts = [];
      this.shake = 0;
      this.flash = 0;
      this.flashColor = '#ffffff';
    }

    apply(ev) {
      switch (ev.k) {
        case 'burst': this.burst(ev.x, ev.y, ev.c, ev.n || 12, ev.sp || 260, ev.sz || 3, ev.l || 0.6); break;
        case 'ring': this.particles.push({ ring: true, x: ev.x, y: ev.y, r: ev.r || 10, vr: ev.vr || 400, life: ev.l || 0.5, max: ev.l || 0.5, c: ev.c, w: ev.w || 4 }); break;
        case 'text': this.texts.push({ x: ev.x, y: ev.y, text: ev.text, c: ev.c, s: ev.s || 30, t: 0, life: ev.l || 1.3 }); break;
        case 'shake': this.shake = Math.max(this.shake, ev.v); break;
        case 'flash': this.flash = Math.max(this.flash, ev.v); this.flashColor = ev.c || '#ffffff'; break;
        case 'snd': if (this.sound && BB.audio && typeof BB.audio[ev.n] === 'function') BB.audio[ev.n](ev.a); break;
      }
    }

    burst(x, y, c, n, sp, sz, l) {
      for (let i = 0; i < n; i++) {
        if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
        const a = Math.random() * Math.PI * 2;
        const v = sp * (0.25 + Math.random() * 0.75);
        const life = l * (0.5 + Math.random() * 0.5);
        this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life, c, sz: sz * (0.6 + Math.random() * 0.8) });
      }
    }

    update(dt) {
      const ps = this.particles;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.life -= dt;
        if (p.life <= 0) { ps.splice(i, 1); continue; }
        if (p.ring) { p.r += p.vr * dt; continue; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        const drag = Math.exp(-3 * dt);
        p.vx *= drag; p.vy *= drag;
      }
      for (let i = this.texts.length - 1; i >= 0; i--) {
        const t = this.texts[i];
        t.t += dt;
        t.y -= 40 * dt;
        if (t.t >= t.life) this.texts.splice(i, 1);
      }
      this.shake *= Math.exp(-9 * dt);
      if (this.shake < 0.2) this.shake = 0;
      this.flash = Math.max(0, this.flash - dt * 2.2);
    }
  }

  BB.Effects = Effects;
})(window.BB);
