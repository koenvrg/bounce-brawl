'use strict';
// Neon canvas renderer. Draws any "view" that looks like a Game (host) or a ClientView (LAN client).
(function (BB) {
  const A = BB.A, C = BB.CORNER;
  const WALL = '#c9a6ff';
  const FX_LABELS = { wide: 'WIDE', short: 'SHRUNK', sticky: 'GLUE', auto: 'AUTO', reverse: 'REVERSED', freeze: 'FROZEN', shield: 'SHIELD' };
  const SIDES = [
    [C, A, A - C, A], // bottom
    [C, 0, A - C, 0], // top
    [0, C, 0, A - C], // left
    [A, C, A, A - C], // right
  ];
  const FONT = "'Orbitron', 'Segoe UI', sans-serif";

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.rot = 0;
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      const M = A + 2 * 125;
      this.scale = Math.min(this.w / M, this.h / M);
      this.cx = this.w / 2;
      this.cy = this.h / 2;
    }

    toWorld(px, py) {
      const dx = (px - this.cx) / this.scale, dy = (py - this.cy) / this.scale;
      const c = Math.cos(-this.rot), s = Math.sin(-this.rot);
      return { x: A / 2 + dx * c - dy * s, y: A / 2 + dx * s + dy * c };
    }

    // world direction -> screen direction
    dirToScreen(x, y) {
      const c = Math.cos(this.rot), s = Math.sin(this.rot);
      return [x * c - y * s, x * s + y * c];
    }

    glow(color, mult = 1) {
      const ctx = this.ctx;
      ctx.shadowColor = color;
      ctx.shadowBlur = 20 * this.scale * this.dpr * mult;
    }
    noGlow() { this.ctx.shadowBlur = 0; }

    // text drawn upright regardless of view rotation
    uprightText(str, x, y, size, color, opts = {}) {
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-this.rot);
      ctx.font = `${opts.weight || 700} ${size}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
      if (opts.glow !== false) this.glow(color, opts.glowMult || 0.8);
      ctx.fillStyle = color;
      ctx.fillText(str, 0, 0);
      ctx.restore();
    }

    render(v, opts = {}) {
      this.rot = opts.rot || 0;
      const ctx = this.ctx, S = this.scale, fx = v.effects;
      const beat = BB.audio ? BB.audio.beatPulse() : 0;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

      const bg = ctx.createRadialGradient(this.cx, this.cy, 0, this.cx, this.cy, Math.max(this.w, this.h) * 0.75);
      bg.addColorStop(0, '#170a2e');
      bg.addColorStop(1, '#030008');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, this.w, this.h);

      ctx.save();
      const sh = fx.shake;
      ctx.translate(this.cx + (Math.random() * 2 - 1) * sh * S, this.cy + (Math.random() * 2 - 1) * sh * S);
      ctx.rotate(this.rot);
      ctx.scale(S, S);
      ctx.translate(-A / 2, -A / 2);

      this.drawFloor(v, beat);
      this.drawEdges(v, beat);
      this.drawGravity(v);
      this.drawObstacles(v);
      this.drawPickups(v);
      this.drawPaddles(v, opts);
      this.drawBalls(v);
      this.drawParticles(fx);
      this.drawTexts(fx);
      ctx.restore();

      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawHud(v, opts);
      if (!opts.demo) this.drawCountdown(v);
      if (fx.flash > 0) {
        ctx.globalAlpha = fx.flash * 0.25;
        ctx.fillStyle = fx.flashColor;
        ctx.fillRect(0, 0, this.w, this.h);
        ctx.globalAlpha = 1;
      }
      if (opts.demo) {
        ctx.fillStyle = 'rgba(3,0,10,0.5)';
        ctx.fillRect(0, 0, this.w, this.h);
      }
    }

    octagon() {
      const ctx = this.ctx;
      ctx.beginPath();
      ctx.moveTo(C, 0); ctx.lineTo(A - C, 0); ctx.lineTo(A, C); ctx.lineTo(A, A - C);
      ctx.lineTo(A - C, A); ctx.lineTo(C, A); ctx.lineTo(0, A - C); ctx.lineTo(0, C);
      ctx.closePath();
    }

    drawFloor(v, beat) {
      const ctx = this.ctx;
      ctx.save();
      this.octagon();
      const g = ctx.createRadialGradient(A / 2, A / 2, 50, A / 2, A / 2, 720);
      g.addColorStop(0, 'rgba(40,14,80,0.9)');
      g.addColorStop(1, 'rgba(8,3,20,0.95)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = `rgba(157,92,255,${0.08 + beat * 0.1})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 50; i < A; i += 50) {
        ctx.moveTo(i, 0); ctx.lineTo(i, A);
        ctx.moveTo(0, i); ctx.lineTo(A, i);
      }
      ctx.stroke();
      // centre circle
      ctx.strokeStyle = `rgba(157,92,255,${0.18 + beat * 0.15})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(A / 2, A / 2, 70, 0, Math.PI * 2);
      ctx.stroke();
      if (v.rally >= 5) {
        this.uprightText(String(v.rally), A / 2, A / 2, 70, 'rgba(255,255,255,0.08)', { weight: 900, glow: false });
        this.uprightText('RALLY', A / 2, A / 2 + 55, 18, 'rgba(255,255,255,0.12)', { glow: false });
      }
      ctx.restore();
    }

    drawEdges(v, beat) {
      const ctx = this.ctx;
      ctx.lineCap = 'round';
      // corners
      const corners = [[0, C, C, 0, 0, 0], [A - C, 0, A, C, A, 0], [A, A - C, A - C, A, A, A], [C, A, 0, A - C, 0, A]];
      for (const [x1, y1, x2, y2, x3, y3] of corners) {
        ctx.fillStyle = '#12062a';
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath(); ctx.fill();
        this.glow(WALL);
        ctx.strokeStyle = WALL;
        ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
      for (const s of v.seats) {
        const [x1, y1, x2, y2] = SIDES[s.id];
        if (s.alive) {
          // goal zone glow
          const i = s.info;
          const gx = i.nx * 60, gy = i.ny * 60;
          const grad = ctx.createLinearGradient(x1, y1, x1 + gx, y1 + gy);
          grad.addColorStop(0, hexA(s.color, 0.22 + beat * 0.08));
          grad.addColorStop(1, hexA(s.color, 0));
          this.noGlow();
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x2 + gx, y2 + gy); ctx.lineTo(x1 + gx, y1 + gy);
          ctx.closePath(); ctx.fill();
          this.glow(s.color);
          ctx.strokeStyle = hexA(s.color, 0.8);
          ctx.lineWidth = 4;
          ctx.setLineDash([18, 14]);
          ctx.lineDashOffset = -v.time * 30;
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
          ctx.setLineDash([]);
          if (s.fx.shield > 0) {
            const off = 10;
            const a = 0.6 + Math.sin(v.time * 10) * 0.3;
            this.glow(s.color, 1.5);
            ctx.strokeStyle = hexA(s.color, a);
            ctx.lineWidth = 8;
            ctx.beginPath();
            ctx.moveTo(x1 + i.nx * off, y1 + i.ny * off); ctx.lineTo(x2 + i.nx * off, y2 + i.ny * off);
            ctx.stroke();
          }
        } else {
          this.glow(WALL);
          ctx.strokeStyle = WALL;
          ctx.lineWidth = 8;
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        }
      }
      this.noGlow();
    }

    drawGravity(v) {
      if (!v.gravity) return;
      const ctx = this.ctx, i = v.seats[v.gravity.seat].info;
      const dx = -i.nx, dy = -i.ny; // direction of pull
      const px = -dy, py = dx;     // perpendicular
      const shift = (v.time * 220) % 120;
      ctx.strokeStyle = 'rgba(255,184,0,0.28)';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let a = -360; a <= 360; a += 120) {
        for (let b = -480; b <= 480; b += 120) {
          const cx = A / 2 + px * a + dx * (b + shift), cy = A / 2 + py * a + dy * (b + shift);
          ctx.moveTo(cx - dx * 18 + px * 20, cy - dy * 18 + py * 20);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx - dx * 18 - px * 20, cy - dy * 18 - py * 20);
        }
      }
      ctx.save();
      this.octagon();
      ctx.clip();
      ctx.stroke();
      ctx.restore();
    }

    drawObstacles(v) {
      const ctx = this.ctx, o = v.obs, ap = o.appear == null ? 1 : o.appear;
      for (const p of o.portals) {
        for (const e of [p.a, p.b]) {
          ctx.save();
          ctx.translate(e.x, e.y);
          ctx.scale(ap, ap);
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, p.r);
          g.addColorStop(0, hexA(p.c, 0.55));
          g.addColorStop(1, hexA(p.c, 0));
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill();
          this.glow(p.c);
          ctx.strokeStyle = p.c;
          ctx.lineWidth = 4;
          ctx.setLineDash([12, 9]);
          ctx.rotate(v.time * 2);
          ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.stroke();
          ctx.rotate(-v.time * 4.5);
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(0, 0, p.r * 0.6, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
      }
      for (const k of o.blockers) {
        ctx.lineCap = 'round';
        ctx.globalAlpha = ap;
        this.glow('#9d5cff');
        ctx.strokeStyle = '#9d5cff';
        ctx.lineWidth = k.r * 2;
        ctx.beginPath(); ctx.moveTo(k.ax, k.ay); ctx.lineTo(k.bx, k.by); ctx.stroke();
        this.noGlow();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(k.ax, k.ay); ctx.lineTo(k.bx, k.by); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      for (const u of o.bumpers) {
        ctx.save();
        ctx.translate(u.x, u.y);
        const sc = ap * (1 + 0.2 * u.flash);
        ctx.scale(sc, sc);
        ctx.fillStyle = u.flash > 0 ? `rgba(255,${120 + 135 * u.flash},240,${0.25 + u.flash * 0.6})` : 'rgba(60,8,50,0.85)';
        ctx.beginPath(); ctx.arc(0, 0, u.r, 0, Math.PI * 2); ctx.fill();
        this.glow('#ff2bd6', 1 + u.flash);
        ctx.strokeStyle = '#ff2bd6';
        ctx.lineWidth = 5;
        ctx.stroke();
        this.noGlow();
        ctx.strokeStyle = 'rgba(255,170,240,0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, u.r * 0.55, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      this.noGlow();
    }

    drawPickups(v) {
      const ctx = this.ctx;
      for (const p of v.pickups) {
        const def = BB.POWERUPS[p.type];
        if (!def) continue;
        const col = BB.CAT_COLORS[def.cat];
        const appear = Math.min(1, p.t * 4);
        const pulse = 1 + Math.sin(p.t * 6) * 0.08;
        const alpha = p.life < 3 ? (Math.sin(p.t * 22) > 0 ? 1 : 0.3) : 1;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.scale(appear * pulse, appear * pulse);
        ctx.fillStyle = 'rgba(10,4,24,0.9)';
        ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
        this.glow(col);
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.rotate(p.t * 1.5);
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        const size = def.code.length > 4 ? 10 : def.code.length > 3 ? 12 : 15;
        this.uprightText(def.code, p.x, p.y + 1, size, col, { weight: 900, alpha, glowMult: 0.5 });
      }
      this.noGlow();
    }

    drawPaddles(v, opts) {
      const ctx = this.ctx;
      ctx.lineCap = 'round';
      for (const s of v.seats) {
        if (!s.alive) continue;
        const i = s.info, h = s.len / 2;
        const seg = i.axis === 'x' ? [s.pos - h, i.line, s.pos + h, i.line] : [i.line, s.pos - h, i.line, s.pos + h];
        const frozen = s.fx.freeze > 0;
        const col = frozen ? '#bff4ff' : s.color;
        if (s.fx.sticky > 0) {
          ctx.strokeStyle = 'rgba(57,255,20,0.45)';
          ctx.lineWidth = BB.PADDLE_R * 2 + 12;
          ctx.setLineDash([6, 8]);
          ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.lineTo(seg[2], seg[3]); ctx.stroke();
          ctx.setLineDash([]);
        }
        if (frozen) {
          ctx.strokeStyle = 'rgba(190,240,255,0.35)';
          ctx.lineWidth = BB.PADDLE_R * 2 + 14;
          ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.lineTo(seg[2], seg[3]); ctx.stroke();
        }
        this.glow(col, 1 + s.hitFlash * 1.5);
        ctx.strokeStyle = col;
        ctx.lineWidth = BB.PADDLE_R * 2;
        ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.lineTo(seg[2], seg[3]); ctx.stroke();
        this.noGlow();
        ctx.strokeStyle = `rgba(255,255,255,${0.75 + s.hitFlash * 0.25})`;
        ctx.lineWidth = 5 + s.hitFlash * 4;
        ctx.beginPath(); ctx.moveTo(seg[0], seg[1]); ctx.lineTo(seg[2], seg[3]); ctx.stroke();

        const lx = (seg[0] + seg[2]) / 2 + i.nx * 34, ly = (seg[1] + seg[3]) / 2 + i.ny * 34;
        if (s.fx.reverse > 0) this.uprightText('⇄ REVERSED', lx, ly, 16, '#ff3b6b', { weight: 900 });
        else if (s.fx.auto > 0) this.uprightText('AUTO', lx, ly, 16, '#39ff14', { weight: 900 });
        else if (frozen) this.uprightText('FROZEN', lx, ly, 16, '#bff4ff', { weight: 900 });

        // key hints at the start of a match
        if (v.state === 'countdown' || (v.state === 'play' && v.time < 5)) {
          let hint = null;
          if (opts.localSeat != null) { if (s.id === opts.localSeat) hint = 'YOU'; }
          else if (s.type === 'human' && !opts.demo) hint = i.keyLabels[0] + '   ' + i.keyLabels[1];
          if (hint) this.uprightText(hint, lx + i.nx * 20, ly + i.ny * 20, 22, '#ffffff', { weight: 900, glowMult: 0.6 });
        }
      }
      this.noGlow();
    }

    drawBalls(v) {
      const ctx = this.ctx;
      for (const b of v.balls) {
        const col = b.lastHit != null && v.seats[b.lastHit] ? v.seats[b.lastHit].color : '#ffffff';
        const ghost = b.ghost > 0;
        let alpha = 1;
        if (ghost) alpha = Math.sin(v.time * 9) > 0.8 ? 0.7 : 0.05;
        if (!ghost && b.trail && b.trail.length > 2) {
          ctx.globalCompositeOperation = 'lighter';
          const n = b.trail.length / 2;
          ctx.fillStyle = col;
          for (let k = 0; k < n; k++) {
            const f = (k + 1) / n;
            ctx.globalAlpha = f * 0.35;
            ctx.beginPath();
            ctx.arc(b.trail[k * 2], b.trail[k * 2 + 1], b.r * (0.25 + 0.75 * f), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
        }
        let scale = 1;
        if (b.spawnT > 0) {
          scale = Math.max(0.05, 1 - b.spawnT / 0.8);
          ctx.strokeStyle = 'rgba(255,255,255,0.6)';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(b.x, b.y, b.r + b.spawnT * 70, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.globalAlpha = alpha;
        this.glow(col, 1.3);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r * scale, 0, Math.PI * 2); ctx.fill();
        this.noGlow();
        ctx.strokeStyle = col;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    drawParticles(fx) {
      const ctx = this.ctx;
      ctx.globalCompositeOperation = 'lighter';
      for (const p of fx.particles) {
        const a = Math.max(0, p.life / p.max);
        ctx.globalAlpha = a;
        if (p.ring) {
          ctx.strokeStyle = p.c;
          ctx.lineWidth = p.w * a + 0.5;
          ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0, p.r), 0, Math.PI * 2); ctx.stroke();
        } else {
          ctx.fillStyle = p.c;
          const s = p.sz * (0.5 + a);
          ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    drawTexts(fx) {
      for (const t of fx.texts) {
        const k = t.t / t.life;
        const pop = 1 + Math.max(0, 0.25 - t.t) * 2;
        this.uprightText(t.text, t.x, t.y, t.s * pop, t.c, { weight: 900, alpha: 1 - k * k, glowMult: 1.2 });
      }
    }

    drawHud(v, opts) {
      const ctx = this.ctx, S = this.scale;
      const F = Math.max(13, 28 * S);
      const half = (A / 2) * S;
      const sideRoom = Math.min(this.w / 2 - half, 320);
      for (const s of v.seats) {
        if (!s.active) continue;
        const [sx, sy] = this.dirToScreen(-s.info.nx, -s.info.ny);
        let x, y;
        if (Math.abs(sx) > 0.5) { x = this.cx + Math.sign(sx) * (half + sideRoom / 2); y = this.cy; }
        else { x = this.cx; y = this.cy + Math.sign(sy) * (half + 62 * S); }

        const tags = [];
        for (const k in s.fx) if (FX_LABELS[k]) tags.push(FX_LABELS[k] + ' ' + Math.ceil(s.fx[k]));
        if (v.gravity && v.gravity.seat === s.id) tags.push('GRAVITY ' + Math.ceil(v.gravity.t));
        const sub = [];
        if (opts.localSeat != null && opts.localSeat === s.id) sub.push('YOU');
        else if (BB.AI_LEVELS[s.type]) sub.push('CPU');
        else if (s.type === 'remote') sub.push('LAN');
        else if (s.type === 'human' && opts.localSeat == null) sub.push(s.info.keyLabels.join(' / '));
        const lineH = F * 1.05;
        const footer = sub.concat(tags).join('  ·  ');
        const total = lineH * (footer ? 3 : 2);
        let yy = y - total / 2 + lineH / 2;

        ctx.save();
        ctx.globalAlpha = s.alive ? 1 : 0.35;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${F}px ${FONT}`;
        this.glow(s.color, 0.8);
        ctx.fillStyle = s.color;
        const nm = s.alive ? s.name : s.name + ' — OUT';
        ctx.fillText(nm, x, yy);
        yy += lineH;
        // lives
        const maxShow = Math.max(s.lives, 0);
        const r = F * 0.22, gap = F * 0.62;
        if (s.alive) {
          if (maxShow <= 10) {
            const wTot = (maxShow - 1) * gap;
            this.glow(s.color, 0.6);
            ctx.fillStyle = s.color;
            for (let k = 0; k < maxShow; k++) {
              ctx.beginPath(); ctx.arc(x - wTot / 2 + k * gap, yy, r, 0, Math.PI * 2); ctx.fill();
            }
          } else {
            ctx.font = `700 ${F * 0.7}px ${FONT}`;
            ctx.fillText('♥ ' + s.lives, x, yy);
          }
        }
        yy += lineH * 0.9;
        if (footer) {
          this.noGlow();
          ctx.font = `700 ${F * 0.5}px ${FONT}`;
          ctx.fillStyle = tags.length ? '#ffffff' : 'rgba(255,255,255,0.6)';
          ctx.fillText(footer, x, yy);
        }
        ctx.restore();
      }
      this.noGlow();
    }

    drawCountdown(v) {
      const ctx = this.ctx, S = this.scale;
      let txt = null, k = 0;
      if (v.state === 'countdown' && v.countdown > 0) {
        txt = String(Math.ceil(v.countdown));
        k = v.countdown - Math.floor(v.countdown);
      } else if (v.state === 'play' && v.time < 3.7 && v.time > 2.9) {
        txt = 'GO!';
        k = 1 - (v.time - 2.9) / 0.8;
      }
      if (!txt) return;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${170 * S * (0.8 + k * 0.4)}px ${FONT}`;
      ctx.globalAlpha = Math.min(1, k * 1.5 + 0.2);
      this.glow('#00f0ff', 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, this.cx, this.cy);
      ctx.restore();
    }
  }

  function hexA(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  BB.hexA = hexA;
  BB.Renderer = Renderer;
})(window.BB);
