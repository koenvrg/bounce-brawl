'use strict';
// Bounce Brawl - shared constants, helpers, storage and data tables.
window.BB = window.BB || {};
(function (BB) {
  const A = 1000; // arena is a 1000 x 1000 logical square
  BB.A = A;
  BB.CORNER = 80;        // size of the cut-off corner deflectors
  BB.INSET = 45;         // distance of each paddle from its edge
  BB.PADDLE_R = 11;      // paddle half-thickness (capsule radius)
  BB.PADDLE_LEN = 170;
  BB.PADDLE_SPEED = 980; // units per second
  BB.BALL_R = 12;
  BB.MAX_SPEED = 1150;

  BB.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  BB.rand = (a, b) => a + Math.random() * (b - a);
  BB.pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  BB.lerp = (a, b, t) => a + (b - a) * t;
  BB.closestOnSeg = (px, py, ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return { x: ax + dx * t, y: ay + dy * t, t };
  };
  BB.esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // localStorage wrapper that never throws (private mode, blocked storage...)
  BB.store = {
    get(key, def) {
      try {
        const v = localStorage.getItem('bounceBrawl.' + key);
        return v == null ? def : JSON.parse(v);
      } catch (e) { return def; }
    },
    set(key, val) {
      try { localStorage.setItem('bounceBrawl.' + key, JSON.stringify(val)); } catch (e) { /* ignore */ }
    },
    remove(key) {
      try { localStorage.removeItem('bounceBrawl.' + key); } catch (e) { /* ignore */ }
    },
  };

  BB.COLORS = ['#00f0ff', '#ff2bd6', '#39ff14', '#ffb800', '#ff4040', '#9d5cff', '#ff8a00', '#f4f4ff'];

  // Seat geometry. n = inward normal of the side, d = edge plane offset (x*nx + y*ny >= d is inside).
  // keys = [minus, plus] along the paddle's axis.
  BB.SEAT_INFO = [
    { id: 0, label: 'Bottom', axis: 'x', line: A - BB.INSET, nx: 0, ny: -1, d: -A, keys: ['KeyA', 'KeyD'], keyLabels: ['A', 'D'] },
    { id: 1, label: 'Top', axis: 'x', line: BB.INSET, nx: 0, ny: 1, d: 0, keys: ['ArrowLeft', 'ArrowRight'], keyLabels: ['←', '→'] },
    { id: 2, label: 'Left', axis: 'y', line: BB.INSET, nx: 1, ny: 0, d: 0, keys: ['KeyR', 'KeyF'], keyLabels: ['R', 'F'] },
    { id: 3, label: 'Right', axis: 'y', line: A - BB.INSET, nx: -1, ny: 0, d: -A, keys: ['KeyO', 'KeyL'], keyLabels: ['O', 'L'] },
  ];

  const S2 = Math.SQRT1_2, C = BB.CORNER;
  BB.CORNER_PLANES = [
    { nx: S2, ny: S2, d: C * S2 },               // top-left
    { nx: -S2, ny: S2, d: (C - A) * S2 },        // top-right
    { nx: -S2, ny: -S2, d: -(2 * A - C) * S2 },  // bottom-right
    { nx: S2, ny: -S2, d: (C - A) * S2 },        // bottom-left
  ];

  BB.AI_LEVELS = {
    easy: { label: 'CPU Easy', react: 0.38, err: 75, speed: 0.55, predict: false, aimSpread: 0.15 },
    normal: { label: 'CPU Normal', react: 0.2, err: 38, speed: 0.78, predict: true, aimSpread: 0.25 },
    hard: { label: 'CPU Hard', react: 0.08, err: 14, speed: 1.0, predict: true, aimSpread: 0.32, idleTrack: true },
  };

  BB.MODES = {
    classic: { name: 'Classic', balls: 1, base: 360, ramp: 1.04, desc: 'One ball, lives, last one standing wins.' },
    twoball: { name: 'Two-Ball', balls: 2, base: 340, ramp: 1.035, desc: 'Two balls in play at all times.' },
    sudden: { name: 'Sudden Death', balls: 1, base: 430, ramp: 1.07, lives: 1, desc: 'One life each. The ball gets fast quickly.' },
    chaos: { name: 'Chaos', balls: 1, base: 480, ramp: 1.07, max: 1450, powerups: 'lots', obstacles: true, shuffle: true, desc: 'Fast ball that speeds up quickly, power-ups everywhere, and the board changes after every goal.' },
  };

  BB.CAT_COLORS = { ball: '#00f0ff', paddle: '#39ff14', sabotage: '#ff3b6b', defense: '#ffb800' };
  BB.CAT_NAMES = { ball: 'Ball', paddle: 'Paddle', sabotage: 'Sabotage', defense: 'Defense' };

  BB.POWERUPS = {
    multi:   { code: '×3',    name: 'Multiball',   cat: 'ball',     w: 3, desc: 'Splits the ball into three.' },
    big:     { code: 'BIG',   name: 'Big Ball',    cat: 'ball',     w: 3, desc: 'The ball grows huge for 10 s.' },
    tiny:    { code: 'MINI',  name: 'Mini Ball',   cat: 'ball',     w: 3, desc: 'The ball shrinks for 10 s.' },
    ghost:   { code: 'GHOST', name: 'Ghost Ball',  cat: 'ball',     w: 2, desc: 'The ball turns almost invisible for 4.5 s.' },
    fast:    { code: 'FAST',  name: 'Speed Up',    cat: 'ball',     w: 3, desc: 'The ball speeds up by 40%.' },
    slow:    { code: 'SLOW',  name: 'Slow Down',   cat: 'ball',     w: 2, desc: 'The ball slows down.' },
    wide:    { code: 'WIDE',  name: 'Wide Paddle', cat: 'paddle',   w: 3, desc: 'Your paddle grows for 12 s.' },
    sticky:  { code: 'GLUE',  name: 'Glue Paddle', cat: 'paddle',   w: 2, desc: 'Your paddle catches the ball and fires it again (12 s). Move while it fires to aim.' },
    auto:    { code: 'AUTO',  name: 'Autopilot',   cat: 'paddle',   w: 2, desc: 'Your paddle steers itself for 8 s.' },
    shrink:  { code: 'SHRNK', name: 'Shrink Ray',  cat: 'sabotage', w: 2, desc: 'All opponents\' paddles shrink for 10 s.' },
    reverse: { code: 'REV',   name: 'Reverse',     cat: 'sabotage', w: 2, desc: 'Opponents\' controls are reversed for 7 s.' },
    freeze:  { code: 'ICE',   name: 'Freeze',      cat: 'sabotage', w: 2, desc: 'Freezes a random opponent for 2.5 s.' },
    shield:  { code: 'WALL',  name: 'Shield',      cat: 'defense',  w: 2, desc: 'A wall guards your goal for 12 s and blocks one goal.' },
    gravity: { code: 'GRAV',  name: 'Gravity',     cat: 'defense',  w: 2, desc: 'Pulls every ball toward a random opponent\'s goal for 6 s.' },
    life:    { code: '+1',    name: 'Extra Life',  cat: 'defense',  w: 1, desc: 'Gain one extra life.' },
  };

  // Obstacle layouts. All are 4-fold symmetric so no seat is favoured.
  // The centre (serve spot) is kept clear.
  BB.LAYOUTS = [
    { name: 'Quad Bumpers', bumpers: [[330, 330, 34], [670, 330, 34], [330, 670, 34], [670, 670, 34]] },
    { name: 'Diamond', bumpers: [[500, 270, 30], [270, 500, 30], [730, 500, 30], [500, 730, 30]] },
    {
      name: 'Sliders',
      blockers: [
        { cx: 500, cy: 320, axis: 'x', len: 120, amp: 170, speed: 0.9, phase: 0 },
        { cx: 500, cy: 680, axis: 'x', len: 120, amp: 170, speed: 0.9, phase: Math.PI },
        { cx: 320, cy: 500, axis: 'y', len: 120, amp: 170, speed: 0.9, phase: Math.PI / 2 },
        { cx: 680, cy: 500, axis: 'y', len: 120, amp: 170, speed: 0.9, phase: Math.PI * 1.5 },
      ],
    },
    {
      name: 'Wormholes',
      portals: [[[235, 235], [765, 765]], [[765, 235], [235, 765]]],
      bumpers: [[500, 300, 24], [300, 500, 24], [700, 500, 24], [500, 700, 24]],
    },
    {
      name: 'Pinball',
      bumpers: [[400, 400, 22], [600, 400, 22], [400, 600, 22], [600, 600, 22]],
      blockers: [
        { cx: 500, cy: 250, axis: 'x', len: 100, amp: 140, speed: 1.3, phase: 0 },
        { cx: 500, cy: 750, axis: 'x', len: 100, amp: 140, speed: 1.3, phase: Math.PI },
        { cx: 250, cy: 500, axis: 'y', len: 100, amp: 140, speed: 1.3, phase: Math.PI / 2 },
        { cx: 750, cy: 500, axis: 'y', len: 100, amp: 140, speed: 1.3, phase: Math.PI * 1.5 },
      ],
    },
    {
      name: 'Crossroads',
      portals: [[[500, 250], [250, 500]], [[750, 500], [500, 750]]],
      bumpers: [[340, 340, 28], [660, 340, 28], [340, 660, 28], [660, 660, 28]],
    },
  ];

  // Host-tunable match settings, as percentages of the mode's normal value (100 = default).
  BB.TUNE = [
    { key: 'ballSpeed',   label: 'Ball start speed',     min: 50, max: 250, step: 10 },
    { key: 'maxSpeed',    label: 'Max ball speed',       min: 50, max: 260, step: 10, inf: true }, // 260 = no limit
    { key: 'accel',       label: 'Speed-up per hit',     min: 0,  max: 300, step: 25 },
    { key: 'paddleSize',  label: 'Paddle size',          min: 50, max: 400, step: 10 },
    { key: 'paddleSpeed', label: 'Paddle speed',         min: 50, max: 200, step: 10 },
    { key: 'ballSize',    label: 'Ball size',            min: 50, max: 500, step: 10 },
  ];
  // Display text for a tune value ('Off' for no speed-up, '∞' for no speed limit).
  BB.tuneText = (d, v) => (d.inf && v >= d.max ? '∞' : d.key === 'accel' && v === 0 ? 'Off' : v + '%');
  // "No limit" still has a safety cap so the physics keeps up (a ball this fast crosses the arena in 0.05 s).
  BB.SPEED_CAP = 20000;
  BB.defaultTune = () => {
    const t = {};
    for (const d of BB.TUNE) t[d.key] = 100;
    return t;
  };
  // Returns a clean tune object (unknown keys dropped, values clamped to the slider range).
  BB.cleanTune = (src) => {
    const t = BB.defaultTune();
    if (src && typeof src === 'object') {
      for (const d of BB.TUNE) {
        const v = Number(src[d.key]);
        if (Number.isFinite(v)) t[d.key] = BB.clamp(Math.round(v), d.min, d.max);
      }
    }
    return t;
  };
  // Returns the list of enabled power-up keys (all of them when the input is missing/invalid).
  BB.cleanPowerList = (src) => {
    const all = Object.keys(BB.POWERUPS);
    return Array.isArray(src) ? all.filter((k) => src.includes(k)) : all;
  };

  BB.DEFAULT_CONFIG = {
    mode: 'classic',
    lives: 5,
    powerups: 'normal',
    obstacles: true,
    lifesteal: false,
    ownGoal2: false,
    tune: BB.defaultTune(),
    powerList: Object.keys(BB.POWERUPS),
    seats: [
      { type: 'human', name: 'Player 1', color: '#00f0ff' },
      { type: 'normal', name: 'Player 2', color: '#ff2bd6' },
      { type: 'normal', name: 'Player 3', color: '#39ff14' },
      { type: 'normal', name: 'Player 4', color: '#ffb800' },
    ],
  };
})(window.BB);
