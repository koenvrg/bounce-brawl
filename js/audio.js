'use strict';
// Procedural sound effects + a small synthwave music sequencer (Web Audio API).
(function (BB) {
  let ctx = null, master, sfxBus, musicBus, noiseBuf;
  const settings = BB.store.get('audio', { music: true, sfx: true });
  const lastPlayed = {};

  const BPM = 112, STEP = 60 / BPM / 4; // 16th notes
  let seqTimer = null, nextT = 0, step = 0, musicT0 = 0, musicMode = 'menu';
  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
  // Am - F - C - G
  const PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 4;
      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(comp);
      comp.connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = settings.sfx ? 0.7 : 0;
      sfxBus.connect(master);
      musicBus = ctx.createGain();
      musicBus.gain.value = settings.music ? 0.3 : 0;
      musicBus.connect(master);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return true;
  }

  function throttled(key, ms) {
    const now = performance.now();
    if (lastPlayed[key] && now - lastPlayed[key] < ms) return true;
    lastPlayed[key] = now;
    return false;
  }

  // o: { f, f2, type, d, v, a, at, delay, lp, bus, detune }
  function tone(o) {
    if (!ctx) return;
    const t = o.at != null ? o.at : ctx.currentTime + (o.delay || 0);
    const osc = ctx.createOscillator();
    osc.type = o.type || 'square';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + o.d);
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    const v = o.v || 0.2, a = o.a || 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.d);
    let node = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lp;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(o.bus || sfxBus);
    osc.start(t);
    osc.stop(t + o.d + 0.05);
  }

  // o: { d, v, ft, ff, ff2, at, delay, bus }
  function noise(o) {
    if (!ctx) return;
    const t = o.at != null ? o.at : ctx.currentTime + (o.delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = o.ft || 'highpass';
    f.frequency.setValueAtTime(o.ff || 1000, t);
    if (o.ff2) f.frequency.exponentialRampToValueAtTime(o.ff2, t + o.d);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.v || 0.2, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.d);
    src.connect(f);
    f.connect(g);
    g.connect(o.bus || sfxBus);
    src.start(t, Math.random() * 0.5);
    src.stop(t + o.d + 0.05);
  }

  // ---------- music ----------
  function playStep(s, t) {
    const bar = Math.floor(s / 16) % 4, sb = s % 16, chord = PROG[bar];
    const game = musicMode === 'game';
    const bus = musicBus;
    if (sb === 0) {
      for (const n of chord) {
        tone({ f: midi(n), type: 'sawtooth', d: STEP * 16, v: 0.035, a: 0.4, lp: 1100, at: t, bus, detune: -8 });
        tone({ f: midi(n), type: 'sawtooth', d: STEP * 16, v: 0.035, a: 0.4, lp: 1100, at: t, bus, detune: 8 });
      }
    }
    if (sb % 2 === 0) {
      const n = chord[0] - 24 + (sb % 4 === 2 ? 12 : 0);
      tone({ f: midi(n), type: 'sawtooth', d: STEP * 1.7, v: game ? 0.2 : 0.12, lp: 420, at: t, bus });
    }
    const arpNotes = [chord[0], chord[1], chord[2], chord[1] + 12];
    if (game || sb % 2 === 0) {
      tone({ f: midi(arpNotes[sb % 4] + 12), type: 'square', d: STEP * 0.9, v: 0.035, lp: 2600, at: t, bus });
    }
    if (game) {
      if (sb % 4 === 0) tone({ f: 150, f2: 40, type: 'sine', d: 0.28, v: 0.75, at: t, bus });
      if (sb === 4 || sb === 12) {
        noise({ d: 0.16, v: 0.22, ft: 'highpass', ff: 1400, at: t, bus });
        tone({ f: 220, f2: 140, type: 'triangle', d: 0.09, v: 0.15, at: t, bus });
      }
      if (sb % 2 === 1) noise({ d: 0.04, v: 0.07, ft: 'highpass', ff: 7500, at: t, bus });
    } else if (sb === 0 || sb === 8) {
      tone({ f: 120, f2: 40, type: 'sine', d: 0.3, v: 0.4, at: t, bus });
    }
  }

  function schedule() {
    if (!ctx) return;
    while (nextT < ctx.currentTime + 0.12) {
      playStep(step, nextT);
      nextT += STEP;
      step = (step + 1) % 64;
    }
  }

  function startMusic() {
    if (!ensure() || seqTimer || !settings.music) return;
    nextT = ctx.currentTime + 0.06;
    musicT0 = nextT;
    step = 0;
    seqTimer = setInterval(schedule, 25);
  }

  function stopMusic() {
    if (seqTimer) clearInterval(seqTimer);
    seqTimer = null;
  }

  const audio = {
    ensure,
    start() { ensure(); startMusic(); },
    get musicOn() { return settings.music; },
    get sfxOn() { return settings.sfx; },
    setMusic(on) {
      settings.music = on;
      BB.store.set('audio', settings);
      if (ctx) musicBus.gain.value = on ? 0.3 : 0;
      if (on) startMusic(); else stopMusic();
    },
    setSfx(on) {
      settings.sfx = on;
      BB.store.set('audio', settings);
      if (ctx) sfxBus.gain.value = on ? 0.7 : 0;
    },
    setMode(m) { musicMode = m; },
    // 0..1 pulse on every beat, for visuals
    beatPulse() {
      if (!ctx || !seqTimer) return 0;
      const beat = STEP * 4;
      const ph = (((ctx.currentTime - musicT0) % beat) + beat) % beat / beat;
      return Math.exp(-ph * 6);
    },

    // ---------- sound effects ----------
    hit(speed) {
      if (throttled('hit', 25)) return;
      const s = speed || 0;
      tone({ f: 330 + s * 520, type: 'square', d: 0.09, v: 0.2, lp: 3500 });
      tone({ f: 165 + s * 260, type: 'triangle', d: 0.12, v: 0.22 });
    },
    wall() {
      if (throttled('wall', 40)) return;
      tone({ f: 190, f2: 120, type: 'triangle', d: 0.08, v: 0.2 });
    },
    bumper() {
      if (throttled('bumper', 30)) return;
      tone({ f: 520, f2: 1250, type: 'sine', d: 0.13, v: 0.25 });
      tone({ f: 260, type: 'square', d: 0.05, v: 0.12, lp: 2000 });
    },
    portal() {
      tone({ f: 180, f2: 1500, type: 'sine', d: 0.25, v: 0.22 });
      tone({ f: 1500, f2: 200, type: 'sawtooth', d: 0.25, v: 0.06, lp: 1800 });
    },
    serve() { tone({ f: 300, f2: 700, type: 'sine', d: 0.22, v: 0.15 }); },
    spawn() {
      if (throttled('spawn', 60)) return;
      tone({ f: 900, f2: 1300, type: 'sine', d: 0.1, v: 0.08 });
    },
    goal() {
      noise({ d: 0.55, v: 0.5, ft: 'lowpass', ff: 3000, ff2: 150 });
      tone({ f: 240, f2: 50, type: 'sawtooth', d: 0.5, v: 0.25, lp: 1600 });
    },
    eliminate() {
      noise({ d: 1.1, v: 0.6, ft: 'lowpass', ff: 4000, ff2: 80 });
      tone({ f: 130, f2: 28, type: 'square', d: 0.9, v: 0.25, lp: 900 });
      [659, 523, 392, 262].forEach((f, i) => tone({ f, type: 'square', d: 0.14, v: 0.1, delay: 0.1 + i * 0.1, lp: 2500 }));
    },
    pickup() {
      [1047, 1319, 1568, 2093].forEach((f, i) => tone({ f, type: 'square', d: 0.07, v: 0.11, delay: i * 0.045, lp: 4000 }));
    },
    sabotage() {
      [880, 740, 587, 440].forEach((f, i) => tone({ f, type: 'sawtooth', d: 0.08, v: 0.1, delay: i * 0.05, lp: 2500 }));
    },
    shield() {
      tone({ f: 900, f2: 450, type: 'triangle', d: 0.3, v: 0.25 });
      noise({ d: 0.25, v: 0.2, ft: 'highpass', ff: 3000 });
    },
    freeze() {
      [2093, 2637, 3136].forEach((f, i) => tone({ f, type: 'sine', d: 0.3, v: 0.07, delay: i * 0.04 }));
    },
    stick() { tone({ f: 200, f2: 90, type: 'sine', d: 0.15, v: 0.25 }); },
    countdown() { tone({ f: 440, type: 'square', d: 0.16, v: 0.16, lp: 3000 }); },
    go() {
      tone({ f: 880, type: 'square', d: 0.4, v: 0.18, lp: 3500 });
      tone({ f: 440, type: 'sawtooth', d: 0.4, v: 0.1, lp: 2000 });
    },
    win() {
      [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone({ f, type: 'sawtooth', d: i === 5 ? 0.6 : 0.16, v: 0.14, delay: 0.3 + i * 0.13, lp: 3000 }));
    },
    menu() {
      if (throttled('menu', 40)) return;
      tone({ f: 660, type: 'square', d: 0.05, v: 0.08, lp: 3000 });
    },
    join() {
      [523, 784].forEach((f, i) => tone({ f, type: 'square', d: 0.1, v: 0.1, delay: i * 0.08, lp: 3000 }));
    },
  };

  BB.audio = audio;
})(window.BB);
