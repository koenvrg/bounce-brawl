'use strict';
// Menus, screens and app flow (local play, LAN host, LAN client).
(function (BB) {
  const $ = (id) => document.getElementById(id);
  const esc = BB.esc;
  const SCREENS = ['title', 'setup', 'join', 'lobby', 'pause', 'over', 'message', 'stats', 'help'];
  const SEAT_TYPES = [['human', 'Player (this PC)'], ['easy', 'CPU Easy'], ['normal', 'CPU Normal'], ['hard', 'CPU Hard'], ['off', 'Off']];

  // mode: 'menu' | 'local' | 'host' | 'client'
  const App = (BB.App = { mode: 'menu', game: null, paused: false, screen: 'title', backTo: 'title', cfg: null, lastCfg: null });

  // ---------------------------------------------------------------- config
  function loadCfg() {
    const d = JSON.parse(JSON.stringify(BB.DEFAULT_CONFIG));
    const s = BB.store.get('config', null);
    if (s && typeof s === 'object') {
      if (BB.MODES[s.mode]) d.mode = s.mode;
      if (s.lives >= 1 && s.lives <= 10) d.lives = s.lives | 0;
      if (['off', 'normal', 'lots'].includes(s.powerups)) d.powerups = s.powerups;
      if (typeof s.obstacles === 'boolean') d.obstacles = s.obstacles;
      if (typeof s.lifesteal === 'boolean') d.lifesteal = s.lifesteal;
      if (typeof s.ownGoal2 === 'boolean') d.ownGoal2 = s.ownGoal2;
      d.tune = BB.cleanTune(s.tune);
      if (Array.isArray(s.powerList)) d.powerList = BB.cleanPowerList(s.powerList);
      if (Array.isArray(s.seats)) {
        s.seats.slice(0, 4).forEach((x, i) => {
          if (!x) return;
          if (['human', 'easy', 'normal', 'hard', 'off'].includes(x.type)) d.seats[i].type = x.type;
          if (typeof x.name === 'string') d.seats[i].name = x.name.slice(0, 12);
          if (/^#[0-9a-f]{6}$/i.test(x.color)) d.seats[i].color = x.color;
        });
      }
    }
    return d;
  }

  function saveCfg() {
    const c = JSON.parse(JSON.stringify(App.cfg));
    c.seats.forEach((s) => {
      if (s.type === 'remote') s.type = 'normal';
      delete s.peer;
    });
    BB.store.set('config', c);
  }

  function peerName(id) {
    const p = BB.Host.peers.get(id);
    return p ? p.name : 'LAN player';
  }

  // Resolve LAN seats and default names into a config the Game can use.
  function prepareCfg(src) {
    const cfg = JSON.parse(JSON.stringify(src));
    cfg.seats.forEach((s, i) => {
      if (s.type === 'remote') {
        if (App.mode !== 'host' || !BB.Host.active || !BB.Host.peers.has(s.peer)) { s.type = 'normal'; delete s.peer; }
        else s.name = peerName(s.peer);
      }
      s.name = (s.name || '').trim() || 'Player ' + (i + 1);
    });
    return cfg;
  }

  // ---------------------------------------------------------------- screens
  App.show = function (name) {
    for (const s of SCREENS) $('screen-' + s).classList.toggle('active', s === name);
    App.screen = name;
    const inPlay = name == null && App.game && App.mode !== 'client';
    $('btn-pause').classList.toggle('hidden', !inPlay);
    if (name != null && document.activeElement && document.activeElement.blur && name !== 'join') document.activeElement.blur();
  };

  function showMessage(title, text, buttons) {
    $('msg-title').textContent = title;
    $('msg-text').textContent = text;
    const box = $('msg-buttons');
    box.innerHTML = '';
    for (const [label, act, primary] of buttons) {
      const b = document.createElement('button');
      b.className = 'btn' + (primary ? ' primary' : '');
      b.dataset.act = act;
      b.textContent = label;
      box.appendChild(b);
    }
    App.show('message');
  }

  function updateToggles() {
    const m = 'Music: ' + (BB.audio.musicOn ? 'On' : 'Off');
    const s = 'Sound: ' + (BB.audio.sfxOn ? 'On' : 'Off');
    $('t-music').textContent = m; $('p-music').textContent = m;
    $('t-sfx').textContent = s; $('p-sfx').textContent = s;
  }

  // ---------------------------------------------------------------- setup screen
  function openSetup() {
    if (!App.cfg) App.cfg = loadCfg();
    $('setup-title').textContent = App.mode === 'host' ? 'Host LAN Match' : 'Match Setup';
    $('setup-error').textContent = '';
    renderSetup();
    App.show('setup');
  }

  function renderSetup() {
    const cfg = App.cfg, mode = BB.MODES[cfg.mode];

    const ml = $('mode-list');
    ml.innerHTML = '';
    for (const [k, m] of Object.entries(BB.MODES)) {
      const b = document.createElement('button');
      b.className = 'mode-card' + (cfg.mode === k ? ' sel' : '');
      b.innerHTML = `<strong>${esc(m.name)}</strong><span>${esc(m.desc)}</span>`;
      b.onclick = () => { cfg.mode = k; BB.audio.menu(); renderSetup(); };
      ml.appendChild(b);
    }

    const sl = $('seat-list');
    sl.innerHTML = '';
    cfg.seats.forEach((s, i) => {
      const info = BB.SEAT_INFO[i];
      const row = document.createElement('div');
      row.className = 'seat' + (s.type === 'off' ? ' off' : '');

      const sw = document.createElement('button');
      sw.className = 'swatch';
      sw.title = 'Change colour';
      sw.style.setProperty('--c', s.color);
      sw.onclick = () => {
        const used = cfg.seats.filter((o, j) => j !== i).map((o) => o.color);
        let idx = BB.COLORS.indexOf(s.color);
        for (let k = 0; k < BB.COLORS.length; k++) {
          idx = (idx + 1) % BB.COLORS.length;
          if (!used.includes(BB.COLORS[idx])) break;
        }
        s.color = BB.COLORS[idx];
        BB.audio.menu();
        renderSetup();
      };

      const name = document.createElement('input');
      name.type = 'text';
      name.maxLength = 12;
      name.spellcheck = false;
      name.placeholder = 'Player ' + (i + 1);
      if (s.type === 'remote') { name.value = peerName(s.peer); name.disabled = true; }
      else {
        name.value = s.name;
        name.oninput = () => { s.name = name.value; };
        name.onchange = () => broadcastLobby();
      }

      const pos = document.createElement('span');
      pos.className = 'seat-pos';
      let posHtml = esc(info.label);
      if (s.type === 'human') posHtml += ` · <kbd>${esc(info.keyLabels[0])}</kbd><kbd>${esc(info.keyLabels[1])}</kbd>`;
      else if (s.type === 'remote') posHtml += ' · LAN';
      pos.innerHTML = posHtml;

      const sel = document.createElement('select');
      const opts = SEAT_TYPES.slice();
      if (App.mode === 'host') for (const p of BB.Host.peers.values()) opts.push(['remote:' + p.id, 'LAN: ' + p.name]);
      for (const [v, label] of opts) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = label;
        sel.appendChild(o);
      }
      sel.value = s.type === 'remote' ? 'remote:' + s.peer : s.type;
      if (sel.value === '') sel.value = 'normal';
      sel.onchange = () => {
        const v = sel.value;
        if (v.startsWith('remote:')) {
          const id = Number(v.slice(7));
          cfg.seats.forEach((o, j) => { if (j !== i && o.type === 'remote' && o.peer === id) { o.type = 'normal'; delete o.peer; } });
          s.type = 'remote';
          s.peer = id;
        } else {
          s.type = v;
          delete s.peer;
        }
        renderSetup();
      };

      row.append(sw, name, pos, sel);
      sl.appendChild(row);
    });

    const lives = $('opt-lives');
    lives.value = mode.lives || cfg.lives;
    $('lives-val').textContent = mode.lives || cfg.lives;
    lives.disabled = !!mode.lives;
    lives.parentElement.classList.toggle('disabled', !!mode.lives);
    lives.oninput = () => { cfg.lives = Number(lives.value); $('lives-val').textContent = cfg.lives; };
    lives.onchange = () => broadcastLobby();

    setSeg('opt-power', mode.powerups || cfg.powerups, !!mode.powerups, (v) => { cfg.powerups = v; });
    setSeg('opt-obst', String(mode.obstacles || cfg.obstacles), !!mode.obstacles, (v) => { cfg.obstacles = v === 'true'; });
    setSeg('opt-steal', String(!!cfg.lifesteal), false, (v) => { cfg.lifesteal = v === 'true'; });
    setSeg('opt-own', String(!!(cfg.lifesteal && cfg.ownGoal2)), !cfg.lifesteal, (v) => { cfg.ownGoal2 = v === 'true'; });

    renderTune();
    renderPowerList();
    renderLan();
    broadcastLobby();
  }

  // Custom rule sliders (percent of the mode's normal value).
  function renderTune() {
    const cfg = App.cfg;
    cfg.tune = BB.cleanTune(cfg.tune);
    const wrap = $('tune-list');
    wrap.innerHTML = '';
    for (const d of BB.TUNE) {
      const opt = document.createElement('div');
      opt.className = 'opt';
      const label = document.createElement('span');
      label.className = 'opt-label';
      const val = document.createElement('b');
      const show = () => {
        const v = cfg.tune[d.key];
        val.textContent = BB.tuneText(d, v);
        val.classList.toggle('changed', v !== 100);
      };
      label.append(d.label + ' ', val);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = d.min; input.max = d.max; input.step = d.step;
      input.value = cfg.tune[d.key];
      input.setAttribute('aria-label', d.label);
      input.oninput = () => { cfg.tune[d.key] = Number(input.value); show(); };
      input.onchange = () => broadcastLobby();
      show();
      opt.append(label, input);
      wrap.appendChild(opt);
    }
    $('tune-reset').onclick = () => { cfg.tune = BB.defaultTune(); BB.audio.menu(); renderSetup(); };
  }

  // Toggle which power-ups can spawn.
  function renderPowerList() {
    const cfg = App.cfg, mode = BB.MODES[cfg.mode];
    cfg.powerList = BB.cleanPowerList(cfg.powerList);
    const off = (mode.powerups || cfg.powerups) === 'off';
    const all = Object.keys(BB.POWERUPS);
    const wrap = $('power-list');
    wrap.classList.toggle('disabled', off);
    wrap.innerHTML = '';
    for (const k of all) {
      const def = BB.POWERUPS[k];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pw' + (cfg.powerList.includes(k) ? ' on' : '');
      b.style.setProperty('--c', BB.CAT_COLORS[def.cat]);
      b.title = def.desc;
      b.innerHTML = `<span class="code">${esc(def.code)}</span><span class="name">${esc(def.name)}</span>`;
      b.onclick = () => {
        cfg.powerList = cfg.powerList.includes(k) ? cfg.powerList.filter((x) => x !== k) : all.filter((x) => x === k || cfg.powerList.includes(x));
        BB.audio.menu();
        renderSetup();
      };
      wrap.appendChild(b);
    }
    $('power-count').textContent = off ? '(power-ups are off)' : `(${cfg.powerList.length} of ${all.length})`;
    $('power-all').onclick = () => { cfg.powerList = all.slice(); BB.audio.menu(); renderSetup(); };
    $('power-none').onclick = () => { cfg.powerList = []; BB.audio.menu(); renderSetup(); };
  }

  // Short text of the changed custom rules, for the LAN lobby.
  function tuneSummary(cfg) {
    const t = BB.cleanTune(cfg.tune);
    const parts = BB.TUNE.filter((d) => t[d.key] !== 100).map((d) => `${d.label} ${BB.tuneText(d, t[d.key])}`);
    const n = BB.cleanPowerList(cfg.powerList).length, total = Object.keys(BB.POWERUPS).length;
    if (n < total) parts.push(n ? `${n}/${total} power-ups` : 'no power-ups');
    if (cfg.lifesteal) parts.push(cfg.ownGoal2 ? 'Lifesteal (own goals −2)' : 'Lifesteal');
    return parts.join(' · ');
  }

  function setSeg(id, value, disabled, onPick) {
    const seg = $(id);
    seg.parentElement.classList.toggle('disabled', disabled);
    for (const b of seg.querySelectorAll('button')) {
      b.classList.toggle('sel', b.dataset.v === value);
      b.onclick = () => { onPick(b.dataset.v); BB.audio.menu(); renderSetup(); };
    }
  }

  function renderLan() {
    const el = $('lan-panel');
    if (App.mode !== 'host') { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const H = BB.Host;
    if (!H.active) { el.innerHTML = '<div class="muted">Connecting to the LAN server…</div>'; return; }
    const pub = H.info && H.info.public;
    const lan = H.info && H.info.urls ? H.info.urls.filter((u) => u !== pub) : [];
    const peers = [...H.peers.values()];
    const ms = (v) => Math.round(v) + ' ms';
    const cpuSeats = App.cfg.seats.some((s) => BB.AI_LEVELS[s.type]);
    const delay = H.cpuDelay(App.cfg.seats);
    el.innerHTML =
      (pub
        ? '<div class="muted">Friends anywhere (any network) open this link and click <b>Join LAN game</b>:</div>' +
          `<div class="urls">${esc(pub)}</div>` +
          '<div class="muted" style="margin-top:6px">Or on the same Wi-Fi:</div>'
        : '<div class="muted">Friends on the same Wi-Fi / network open this in their browser and click <b>Join LAN game</b>:</div>') +
      `<div class="urls">${lan.length ? lan.map(esc).join('<br>') : 'http://&lt;this-PC-IP&gt;:' + esc(location.port || '8080')}</div>` +
      `<div class="muted" style="margin-top:8px">Connected players (${peers.length}): ${peers.length ? peers.map((p) => '<b>' + esc(p.name) + '</b>' + (p.rtt != null ? ' (' + ms(p.rtt) + ')' : '')).join(', ') : 'none yet'}</div>` +
      (cpuSeats && peers.length ? `<div class="muted">CPU input delay (average player lag): <b>${ms(delay * 1000)}</b></div>` : '') +
      '<div class="muted">New players take a free or CPU seat automatically. Use the seat menus to move them.</div>';
  }

  function broadcastLobby() {
    if (App.mode !== 'host' || !BB.Host.active || App.game) return;
    const cfg = App.cfg;
    BB.Host.broadcast({
      t: 'lobby',
      mode: BB.MODES[cfg.mode].name,
      rules: tuneSummary(cfg),
      seats: cfg.seats.map((s, i) => ({
        label: BB.SEAT_INFO[i].label,
        type: s.type,
        name: s.type === 'remote' ? peerName(s.peer) : (s.name || 'Player ' + (i + 1)),
        color: s.color,
        peer: s.type === 'remote' ? s.peer : null,
      })),
    });
  }

  function hostListener(ev, arg) {
    if (App.mode !== 'host') return;
    if (ev === 'ping') { if (App.screen === 'setup' && !App.game) renderLan(); return; }
    const cfg = App.cfg;
    if (ev === 'join') {
      if (!App.game) {
        const already = cfg.seats.some((s) => s.type === 'remote' && s.peer === arg);
        if (!already) {
          let seat = cfg.seats.find((s) => s.type === 'off') || cfg.seats.find((s) => BB.AI_LEVELS[s.type]);
          if (seat) { seat.type = 'remote'; seat.peer = arg; }
        }
      } else {
        App.game.text(BB.A / 2, BB.A / 2 + 120, peerName(arg) + ' joined (watching)', '#ffffff', 24, 2);
      }
    }
    if (ev === 'leave') {
      cfg.seats.forEach((s) => { if (s.type === 'remote' && s.peer === arg) { s.type = 'normal'; delete s.peer; } });
      if (App.game) {
        const s = App.game.seats.find((x) => x.type === 'remote' && x.peer === arg);
        if (s) {
          s.type = 'normal';
          s.peer = null;
          App.game.text(BB.A / 2, BB.A / 2 + 120, s.name + ' left — CPU takes over', s.color, 26, 2.5);
        }
      }
    }
    if (ev === 'closed' || ev === 'error') {
      App.game = null;
      App.paused = false;
      App.mode = 'menu';
      BB.audio.setMode('menu');
      showMessage(ev === 'error' ? 'Could not host' : 'LAN connection lost',
        arg || 'The LAN server stopped. Start it again with start-server.bat.', [['OK', 'to-title', true]]);
      return;
    }
    if (App.screen === 'setup') renderSetup();
    else broadcastLobby();
  }

  // ---------------------------------------------------------------- matches
  function startFromSetup() {
    const cfg = prepareCfg(App.cfg);
    const active = cfg.seats.filter((s) => s.type !== 'off').length;
    if (active < 2) { $('setup-error').textContent = 'You need at least 2 players (people or CPU).'; return; }
    saveCfg();
    App.startMatch(cfg);
  }

  App.startMatch = function (cfg) {
    App.lastCfg = cfg;
    App.game = new BB.Game(JSON.parse(JSON.stringify(cfg)), { net: App.mode === 'host', onOver: onGameOver });
    App.paused = false;
    BB.input.clear();
    if (BB.clearPointers) BB.clearPointers();
    BB.audio.setMode('game');
    App.show(null);
    if (App.mode === 'host' && BB.Host.active) BB.Host.broadcast({ t: 'start' });
  };

  function onGameOver(g) {
    renderOver(g, false);
    App.show('over');
    if (App.mode === 'host' && BB.Host.active) BB.Host.broadcast({ t: 'over' });
  }

  function renderOver(view, isClient) {
    const w = view.winner != null ? view.seats[view.winner] : null;
    const title = $('over-title');
    title.textContent = w ? w.name + ' wins!' : 'Draw!';
    title.style.textShadow = w ? `0 0 14px ${w.color}, 0 0 34px ${w.color}` : '';
    const mode = BB.MODES[view.modeKey] || BB.MODES.classic;
    $('over-sub').textContent = `${mode.name} · Longest rally: ${view.longestRally}`;
    let html = '<tr><th>#</th><th>Player</th><th class="num">Hits</th><th class="num">Lives lost</th><th class="num">Power-ups</th></tr>';
    view.placements().forEach((s, i) => {
      const kind = BB.AI_LEVELS[s.type] ? ' <span class="seat-pos">(CPU)</span>' : s.type === 'remote' ? ' <span class="seat-pos">(LAN)</span>' : '';
      html += `<tr><td>${i + 1}</td><td class="pname"><span class="dot" style="--c:${esc(s.color)};display:inline-block;margin-right:8px"></span>${esc(s.name)}${kind}</td>` +
        `<td class="num">${s.stats.hits}</td><td class="num">${s.stats.conceded}</td><td class="num">${s.stats.powerups}</td></tr>`;
    });
    $('over-table').innerHTML = html;
    const extra = $('over-extra');
    extra.textContent = !isClient && view.result && view.result.newRecord ? '🏆 New record rally!' : isClient ? 'Waiting for the host to start the next match…' : '';
    const box = $('over-buttons');
    box.innerHTML = isClient
      ? '<button class="btn" data-act="leave">Leave</button>'
      : '<button class="btn" data-act="menu">Main menu</button><button class="btn" data-act="to-setup">Change setup</button><button class="btn primary" data-act="rematch">Rematch</button>';
  }

  App.pause = function () {
    if (!App.game || App.mode === 'client' || App.game.state === 'over' || App.screen != null) return;
    App.paused = true;
    updateToggles();
    App.show('pause');
    if (App.mode === 'host' && BB.Host.active) BB.Host.broadcast({ t: 'paused', v: true });
  };

  App.resume = function () {
    if (!App.game) return;
    App.paused = false;
    BB.input.clear();
    App.show(null);
    if (App.mode === 'host' && BB.Host.active) BB.Host.broadcast({ t: 'paused', v: false });
  };

  function leaveMatchToSetupOrTitle() {
    App.game = null;
    App.paused = false;
    BB.audio.setMode('menu');
    if (App.mode === 'host') openSetup();
    else { App.mode = 'menu'; App.show('title'); }
  }

  // ---------------------------------------------------------------- LAN client
  function showJoin() {
    $('join-name').value = BB.store.get('lanName', '');
    $('join-status').textContent = '';
    App.show('join');
    setTimeout(() => $('join-name').focus(), 50);
  }

  function doJoin() {
    const name = $('join-name').value.trim() || 'Guest';
    BB.store.set('lanName', name);
    $('join-status').textContent = 'Connecting…';
    App.mode = 'client';
    BB.Client.join(name, clientListener);
  }

  function clientListener(ev, arg) {
    if (App.mode !== 'client') return;
    switch (ev) {
      case 'welcome':
        $('lobby-you').textContent = 'Connected! Waiting for the host…';
        $('lobby-seats').innerHTML = '';
        App.show('lobby');
        break;
      case 'lobby':
        renderLobby();
        BB.audio.setMode('menu');
        App.show('lobby');
        break;
      case 'start':
      case 'game':
        BB.audio.setMode('game');
        App.show(null);
        break;
      case 'paused':
        if (arg) showMessage('Paused', 'The host paused the game.', [['Leave', 'leave']]);
        else if (App.screen === 'message') App.show(null);
        break;
      case 'over':
        if (BB.Client.view) { renderOver(BB.Client.view, true); App.show('over'); }
        break;
      case 'hostleft':
      case 'closed':
        BB.Client.leave();
        App.mode = 'menu';
        BB.audio.setMode('menu');
        showMessage(ev === 'hostleft' ? 'Host left' : 'Connection lost', ev === 'hostleft' ? 'The host closed the game.' : 'Lost the connection to the host.', [['OK', 'to-title', true]]);
        break;
      case 'error':
        App.mode = 'menu';
        if (App.screen === 'join') $('join-status').textContent = arg;
        else showMessage('Connection problem', arg, [['OK', 'to-title', true]]);
        break;
    }
  }

  function renderLobby() {
    const L = BB.Client.lobby;
    if (!L) return;
    const me = L.seats.findIndex((s) => s.peer === BB.Client.id);
    $('lobby-you').innerHTML = me >= 0
      ? `You play <b style="color:${esc(L.seats[me].color)}">${esc(L.seats[me].label)}</b> · Mode: <b>${esc(L.mode)}</b>`
      : `You are watching. The host can give you a seat. · Mode: <b>${esc(L.mode)}</b>`;
    if (L.rules) $('lobby-you').innerHTML += `<br><span class="muted-inline">Custom rules: ${esc(L.rules)}</span>`;
    const typeText = (s) => (s.type === 'off' ? 'Empty' : s.type === 'remote' ? 'LAN player' : s.type === 'human' ? 'Host PC player' : BB.AI_LEVELS[s.type] ? BB.AI_LEVELS[s.type].label : s.type);
    $('lobby-seats').innerHTML = L.seats.map((s, i) =>
      `<div class="lobby-seat${i === me ? ' me' : ''}"><span class="dot" style="--c:${esc(s.color)}"></span>` +
      `<span class="who">${esc(s.type === 'off' ? '—' : s.name)}${i === me ? ' (you)' : ''}</span>` +
      `<span class="what">${esc(s.label)} · ${esc(typeText(s))}</span></div>`).join('');
  }

  // ---------------------------------------------------------------- stats & help
  function renderStats() {
    const st = BB.Stats.load();
    const profiles = Object.values(st.profiles).sort((a, b) => b.wins - a.wins || b.matches - a.matches);
    const r = st.records;
    let html = '<div class="records">' +
      `<div class="record"><b>${r.longestRally}</b><span>Longest rally${r.longestRallyNames ? '<br>' + esc(r.longestRallyNames) : ''}</span></div>` +
      `<div class="record"><b>${r.matches}</b><span>Matches played</span></div>` +
      `<div class="record"><b>${profiles.length}</b><span>Players</span></div></div>`;
    if (!profiles.length) html += '<p class="status">No matches played yet. Go brawl!</p>';
    else {
      html += '<table class="table"><tr><th>Player</th><th class="num">Matches</th><th class="num">Wins</th><th class="num">Win %</th><th class="num">Hits</th><th class="num">Power-ups</th><th class="num">Best rally</th></tr>';
      for (const p of profiles) {
        const pct = p.matches ? Math.round((p.wins / p.matches) * 100) : 0;
        html += `<tr><td class="pname">${esc(p.name)}</td><td class="num">${p.matches}</td><td class="num">${p.wins}</td><td class="num">${pct}%</td><td class="num">${p.hits}</td><td class="num">${p.powerups}</td><td class="num">${p.bestRally}</td></tr>`;
      }
      html += '</table>';
    }
    $('stats-body').innerHTML = html;
  }

  function renderHelp() {
    const k = (s) => `<kbd>${esc(s)}</kbd>`;
    let html = '<h3>Goal</h3><p>Each player guards one side of the arena. Let the ball past your paddle and you lose a life. ' +
      'At zero lives your side turns into a wall. The last player standing wins. With <b>Lifesteal</b> on, the lost life goes to whoever hit the ball last (nobody gets it if it came straight from the serve, or if it was an own goal). Turn on <b>Own goals −2 lives</b> as well and an own goal costs two lives instead of one. Hitting the ball near the end of your paddle sends it at a sharper angle, and moving while you hit adds curve.</p>';
    html += '<h3>Controls (one keyboard)</h3><table class="table"><tr><th>Seat</th><th>Keys</th></tr>' +
      BB.SEAT_INFO.map((i) => `<tr><td>${esc(i.label)}</td><td>${k(i.keyLabels[0])} ${k(i.keyLabels[1])}</td></tr>`).join('') +
      '</table><p>Mouse / touch: press and drag on your side of the arena. ' + k('Esc') + ' or ' + k('P') + ' pause · ' + k('M') + ' music on/off.</p>';
    html += '<h3>Modes</h3>' + Object.values(BB.MODES).map((m) => `<p><b>${esc(m.name)}</b> — ${esc(m.desc)}</p>`).join('');
    html += '<h3>Power-ups</h3><p>Power-ups appear on the board. The <b>last player who hit the ball</b> gets the power-up the ball rolls over.</p><div class="help-grid">';
    for (const def of Object.values(BB.POWERUPS)) {
      const c = BB.CAT_COLORS[def.cat];
      html += `<div class="help-item"><span class="pu-badge" style="--c:${c}">${esc(def.code)}</span><p><b>${esc(def.name)}</b> <span class="seat-pos">(${esc(BB.CAT_NAMES[def.cat])})</span><br>${esc(def.desc)}</p></div>`;
    }
    html += '</div>';
    html += '<h3>Obstacles</h3><p><b style="color:#ff2bd6">Bumpers</b> kick the ball away faster. <b style="color:#9d5cff">Sliders</b> move back and forth and block shots. ' +
      '<b style="color:#2ee6ff">Portals</b> send the ball to the portal of the same colour.</p>';
    html += '<h3>LAN play</h3><p>1. On the host PC, run <b>start-server.bat</b> (needs Python). 2. Click <b>Host LAN game</b>. ' +
      '3. Friends on the same network open the address shown, using any browser, and click <b>Join LAN game</b>. ' +
      'The host chooses the seats and starts the match. Remote players steer with ' + k('←') + k('→') + ' / ' + k('A') + k('D') + ' or the mouse, and always see their own paddle at the bottom.</p>';
    $('help-body').innerHTML = html;
  }

  // ---------------------------------------------------------------- actions
  const lanMissing = () => showMessage('LAN needs the server',
    'To play over LAN, start the game with start-server.bat (or "python server.py") and use the address it shows. Then click Host or Join again.',
    [['OK', 'to-title', true]]);

  const actions = {
    play() { App.mode = 'local'; openSetup(); },
    host() {
      if (!BB.net.available) return lanMissing();
      App.mode = 'host';
      BB.Host.start(hostListener);
      openSetup();
    },
    join() {
      if (!BB.net.available) return lanMissing();
      showJoin();
    },
    stats() { App.backTo = App.screen; renderStats(); App.show('stats'); },
    help() { App.backTo = App.screen; renderHelp(); App.show('help'); },
    back() { App.show(App.backTo || 'title'); },
    'stats-reset'() {
      if (window.confirm('Delete all stats and records?')) { BB.Stats.reset(); renderStats(); }
    },
    'toggle-music'() { BB.audio.setMusic(!BB.audio.musicOn); updateToggles(); },
    'toggle-sfx'() { BB.audio.setSfx(!BB.audio.sfxOn); updateToggles(); },
    'setup-back'() {
      if (App.mode === 'host') BB.Host.stop();
      App.mode = 'menu';
      App.show('title');
    },
    start: startFromSetup,
    'join-back'() { BB.Client.leave(); App.mode = 'menu'; App.show('title'); },
    'join-go': doJoin,
    leave() {
      BB.Client.leave();
      App.mode = 'menu';
      BB.audio.setMode('menu');
      App.show('title');
    },
    pause() { App.pause(); },
    resume() { App.resume(); },
    restart() { App.startMatch(prepareCfg(App.lastCfg)); },
    quit: leaveMatchToSetupOrTitle,
    rematch() { App.startMatch(prepareCfg(App.lastCfg)); },
    'to-setup'() {
      App.game = null;
      App.paused = false;
      BB.audio.setMode('menu');
      openSetup();
    },
    menu() {
      if (App.mode === 'host') BB.Host.stop();
      App.game = null;
      App.paused = false;
      App.mode = 'menu';
      BB.audio.setMode('menu');
      App.show('title');
    },
    'to-title'() {
      App.game = null;
      App.paused = false;
      if (App.mode === 'host') BB.Host.stop();
      App.mode = 'menu';
      BB.audio.setMode('menu');
      App.show('title');
    },
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    BB.audio.start();
    const fn = actions[b.dataset.act];
    if (!fn) return;
    BB.audio.menu();
    fn(b);
  });

  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' && e.code === 'Enter' && App.screen === 'join') { doJoin(); return; }
    if (tag === 'INPUT' || tag === 'SELECT') return;
    BB.audio.start();
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (App.screen == null && App.game && App.mode !== 'client') App.pause();
      else if (App.screen === 'pause') App.resume();
    } else if (e.code === 'KeyM') {
      actions['toggle-music']();
    }
  });

  document.addEventListener('visibilitychange', () => {
    // a LAN host keeps running in the background so remote players aren't frozen
    if (document.hidden && App.mode === 'local' && App.game && !App.paused && App.screen == null) App.pause();
  });

  // ---------------------------------------------------------------- init
  updateToggles();
  if (!BB.net.available) $('lan-hint').textContent = 'Tip: for LAN play with friends, start the game with start-server.bat.';
  App.show('title');
})(window.BB);
