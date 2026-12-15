// BunnyKeys - renderer app logic
(function () {
  const KM = window.BK_KEYMAP;
  const Player = window.BK_PLAYER.Player;
  const makeViz = window.BK_PIANO.makeViz;
  const MIDI = window.BK_MIDI;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const hasBunny = !!window.bunny;

  // ---------------- engine ----------------
  const player = new Player();

  // ---------------- state ----------------
  const playerOpts = { octaves: 0, hands: 'both' };
  let queue = [];
  let songKeys = {};
  let current = { id: null, name: '', path: '' };
  let playingId = null;
  let markPos = 0;
  let loopSeg = { on: false, start: 0, end: 0 };
  let settings = { hotkeys: Object.assign({}, KM.DEFAULT_HOTKEYS), stayInWindow: true };

  // ---------------- persistence ----------------
  function loadLocal() {
    try {
      queue = JSON.parse(localStorage.getItem('bk.queue') || '[]');
      songKeys = JSON.parse(localStorage.getItem('bk.songkeys') || '{}');
    } catch (e) { queue = []; songKeys = {}; }
  }
  function saveLocal() {
    try {
      localStorage.setItem('bk.queue', JSON.stringify(queue));
      localStorage.setItem('bk.songkeys', JSON.stringify(songKeys));
    } catch (e) { /* ignore */ }
  }

  // ---------------- boot / nav / titlebar ----------------
  function boot() {
    loadLocal();
    if (!hasBunny) {
      $('#tb-min').style.display = $('#tb-max').style.display = $('#tb-close').style.display = 'none';
    }
    setTimeout(() => $('#splash').classList.add('hide'), 1400);

    $$('.nav-item[data-page]').forEach((btn) => btn.addEventListener('click', () => {
      $$('.nav-item').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      $$('.page').forEach((p) => p.classList.remove('active'));
      $(`#page-${btn.dataset.page}`).classList.add('active');
      if (btn.dataset.page === 'keys') buildQwertyBoard();
    }));
    $('#side-mini').onclick = () => hasBunny && window.bunny.miniToggle();

    $('#tb-min').onclick = () => hasBunny && window.bunny.winMin();
    $('#tb-max').onclick = () => hasBunny && window.bunny.winMax();
    $('#tb-close').onclick = () => hasBunny && window.bunny.winClose();
    $('#tb-top').onclick = () => hasBunny && window.bunny.winTopmost();
  }

  // ---------------- console ----------------
  function log(line, cls) {
    const box = $('#console');
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'console-line' + (cls ? ` ${cls}` : '');
    div.textContent = line;
    box.appendChild(div);
    while (box.children.length > 150) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  function drumLog(line) {
    const box = $('#drum-console');
    if (!box) return;
    const div = document.createElement('div');
    div.className = 'console-line';
    div.textContent = line;
    box.appendChild(div);
    while (box.children.length > 100) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }
  player.onLog = (l) => log(l);

  // ---------------- time format ----------------
  function fmt(t) {
    t = Math.max(0, t || 0);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `0:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // ---------------- viz instances ----------------
  const viz = makeViz($('#piano-viz'), { min: 36, max: 96 });
  const stageViz = makeViz($('#stage-viz'), { min: 36, max: 96 });
  const practiceViz = makeViz($('#practice-viz'), { min: 36, max: 96 });

  player.onNoteOn = (n) => { viz.press(n); stageViz.press(n); };
  player.onNoteOff = (n) => { viz.release(n); stageViz.release(n); };
  player.onTick = (pos, dur) => {
    $('#time-cur').textContent = fmt(pos);
    $('#time-total').textContent = fmt(dur);
    const pct = dur ? (pos / dur) * 100 : 0;
    $('#progress-fill').style.width = pct + '%';
    $('#progress-knob').style.left = pct + '%';
    if (hasBunny) window.bunny.updateState({ pos, dur, playing: player.playing, title: current.name, speed: player.speed, upNext: player.upNextName });
  };
  player.onEnd = () => {
    setPlayIcon(false);
    if (hasBunny) window.bunny.updateState({ playing: false });
  };

  // render loop
  function renderLoop() {
    const playing = player.playing;
    const pos = playing ? player.cursor : 0;
    const fall = playing ? player.notesAt(pos, 2.6) : [];
    viz.setFall(fall.map((n) => ({ n: n.note, on: n.on, off: n.off })));
    viz.draw(playing ? pos : -2.6);
    stageViz.setFall(fall.map((n) => ({ n: n.note, on: n.on, off: n.off })));
    stageViz.draw(playing ? pos : -2.6);
    practiceTick();
    requestAnimationFrame(renderLoop);
  }
  requestAnimationFrame(renderLoop);

  // ---------------- transport ----------------
  function setPlayIcon(playing) {
    $('#play-ico').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
    $('#drum-ico').innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
  }

  async function loadSongById(id) {
    const item = queue.find((q) => q.id === id);
    if (!item) return false;
    if (hasBunny) {
      const res = await window.bunny.readMidi(item.path);
      if (!res.ok) { log(`Cannot read ${item.name}`, 'muted'); return false; }
      applyParsed(window.BK_MIDI.parse(res.data), item.name, item.path, id);
      return true;
    }
    applyParsed(makeDemoSong(), 'Bunny demo.mid', '', 'demo');
    return true;
  }

  function applyParsed(parsed, name, path, id) {
    player.load(parsed, name);
    current = { id, name, path };
    $('#song-title').textContent = name;
    $('#song-path').textContent = path || 'Built-in demo';
    player.upNextName = upNextOf(id);
    $('#upnext-chip').innerHTML = `Up next: ${player.upNextName ? player.upNextName : '—'}`;
    buildQueueSelect();
    refreshPracticeSongs();
    log(`loaded: ${name} — ${parsed.notes.length} notes, ${fmt(parsed.duration)}`, 'muted');
    markPos = 0;
    loopSeg = { on: false, start: 0, end: 0 };
    $('#btn-loop-seg').textContent = 'Loop: off';
  }

  function upNextOf(id) {
    const idx = queue.findIndex((q) => q.id === id);
    if (idx >= 0 && idx + 1 < queue.length) return queue[idx + 1].name;
    if (queue.length > 1) return queue[0].name;
    return '';
  }

  function playToggle() {
    if (!player.song) {
      applyParsed(makeDemoSong(), 'Bunny demo.mid', '', 'demo');
    }
    if (player.playing) {
      player.pause();
      setPlayIcon(false);
      log('paused — all keys released', 'muted');
    } else {
      player.play();
      setPlayIcon(true);
      log('playing — click into your game now');
    }
    if (hasBunny) window.bunny.updateState({ playing: player.playing, title: current.name, speed: player.speed });
  }

  $('#btn-play').onclick = playToggle;
  $('#btn-stop').onclick = () => {
    player.stop();
    setPlayIcon(false);
    log('stopped', 'muted');
    if (hasBunny) window.bunny.updateState({ playing: false, pos: 0 });
  };
  $('#btn-next').onclick = () => playQueueStep(1);
  $('#btn-prev').onclick = () => playQueueStep(-1);

  function playQueueStep(dir) {
    const ids = queue.map((q) => q.id);
    if (!ids.length) return;
    let i = playingId ? ids.indexOf(playingId) : -1;
    i = (i + dir + ids.length) % ids.length;
    playingId = ids[i];
    loadSongById(playingId).then(() => {
      player.play();
      setPlayIcon(true);
      markPlayingRow();
    });
  }

  // seek
  const progress = $('#progress');
  progress.addEventListener('mousedown', (e) => {
    const r = progress.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    player.seek(p * player.duration);
  });

  // speed
  function setSpeed(v) {
    v = Math.min(5, Math.max(0.1, Math.round(v * 100) / 100));
    player.setSpeed(v);
    $('#speed-chip').textContent = Math.round(v * 100) + '%';
    $('#speed-fill').style.width = (v / 5) * 100 + '%';
    if (hasBunny) window.bunny.updateState({ speed: v });
  }
  $('#speed-up').onclick = () => setSpeed(player.speed + 0.1);
  $('#speed-down').onclick = () => setSpeed(player.speed - 0.1);
  setSpeed(1);

  // mark + loop segment
  $('#btn-mark').onclick = () => {
    markPos = player.cursor;
    log(`mark at ${fmt(markPos)}`, 'muted');
  };
  $('#btn-loop-seg').onclick = () => {
    loopSeg.on = !loopSeg.on;
    if (loopSeg.on) {
      loopSeg.start = Math.min(markPos, player.cursor);
      loopSeg.end = Math.max(markPos, player.cursor);
    }
    player.setOption('loopSegment', loopSeg.on ? loopSeg : null);
    $('#btn-loop-seg').textContent = loopSeg.on ? 'Loop: on' : 'Loop: off';
    log(loopSeg.on ? `loop ${fmt(loopSeg.start)} → ${fmt(loopSeg.end)}` : 'loop off', 'muted');
  };
  $('#console-clear').onclick = () => { $('#console').innerHTML = ''; };

  // open file dialog
  $('#btn-open').onclick = async () => {
    if (!hasBunny) { log('Browser preview: demo only', 'muted'); return; }
    const files = await window.bunny.openMidiDialog();
    for (const f of files) addQueueItem(f.path, f.name);
    if (files.length) {
      playingId = queue[queue.length - 1].id;
      await loadSongById(playingId);
      markPlayingRow();
    }
  };

  // queue select
  function buildQueueSelect() {
    const sel = $('#queue-select');
    sel.innerHTML = '';
    if (!queue.length) { sel.innerHTML = '<option>No songs in queue</option>'; return; }
    queue.forEach((q) => {
      const o = document.createElement('option');
      o.value = q.id;
      o.textContent = q.name;
      if (q.id === current.id) o.selected = true;
      sel.appendChild(o);
    });
  }
  $('#queue-select').onchange = (e) => {
    playingId = e.target.value;
    loadSongById(playingId).then(markPlayingRow);
  };

  // ---------------- options ----------------
  $$('#option-chips .chip.toggle[data-opt]').forEach((chip) => {
    const key = chip.dataset.opt;
    if (key === 'keyLabels') {
      chip.onclick = () => {
        const on = !viz.state.showLabels;
        viz.state.showLabels = on;
        stageViz.state.showLabels = on;
        practiceViz.state.showLabels = on;
        chip.classList.toggle('active', on);
      };
      return;
    }
    if (key === 'stayInWindow') {
      chip.onclick = () => {
        settings.stayInWindow = !settings.stayInWindow;
        chip.classList.toggle('active', settings.stayInWindow);
        if (hasBunny) window.bunny.setSettings({ stayInWindow: settings.stayInWindow });
        saveLocal();
        log(`stay in window: ${settings.stayInWindow ? 'on' : 'off'}`, 'muted');
      };
      return;
    }
    if (key === 'loop' || key === 'keepPlaying') {
      chip.onclick = () => {
        const next = !player.options[key];
        player.setOption(key, next);
        chip.classList.toggle('active', next);
        log(`${key}: ${next ? 'on' : 'off'}`, 'muted');
      };
      if (player.options[key]) chip.classList.add('active');
      return;
    }
    chip.onclick = () => {
      const next = !player.options[key];
      player.setOption(key, next);
      chip.classList.toggle('active', next);
      log(`${key}: ${next ? 'on' : 'off'}`, 'muted');
      if (key === 'use88') {
        viz.setRange(next ? 21 : 36, next ? 108 : 96);
        stageViz.setRange(next ? 21 : 36, next ? 108 : 96);
      }
    };
    if (player.options[key]) chip.classList.add('active');
  });
  // auto-fit: fold + octaves to center the song
  let autoFit = false;
  $('#option-chips [data-opt="autoFit"]').onclick = (e) => {
    autoFit = !autoFit;
    e.currentTarget.classList.toggle('active', autoFit);
    if (autoFit && player.song && player.notes.length) {
      let min = 127, max = 0;
      for (const n of player.notes) { if (n.note < min) min = n.note; if (n.note > max) max = n.note; }
      const span = max - min;
      let shift = 0;
      if (span > 60) { player.setOption('foldRange', true); $('#option-chips [data-opt="foldRange"]').classList.add('active'); }
      else if (max > 96) shift = -Math.ceil((max - 96) / 12);
      else if (min < 36) shift = Math.ceil((36 - min) / 12);
      player.setOption('octaves', shift);
      playerOpts.octaves = shift;
      $('#oct-label').textContent = shift === 0 ? '×1' : `×${shift > 0 ? shift + 1 : 1 + shift}`;
      log(`auto-fit: fold=${span > 60}, octaves ${shift}`, 'muted');
    }
  };

  function setOct(n) {
    playerOpts.octaves = Math.min(3, Math.max(-3, n));
    player.setOption('octaves', playerOpts.octaves);
    $('#oct-label').textContent = playerOpts.octaves === 0 ? '×1' : `×${playerOpts.octaves + 1}`;
  }
  $('#oct-up').onclick = () => setOct(playerOpts.octaves + 1);
  $('#oct-down').onclick = () => setOct(playerOpts.octaves - 1);

  function setHands(h) {
    player.setOption('hands', h);
    ['left', 'both', 'right'].forEach((k) => $(`#hand-${k}`).classList.toggle('active', k === h));
  }
  $('#hand-left').onclick = () => setHands('left');
  $('#hand-both').onclick = () => setHands('both');
  $('#hand-right').onclick = () => setHands('right');

  // presets (Faithful / Balanced / Easy)
  const PRESETS = {
    faithful: { sustain: false, noDoubles: true, velocity: false, use88: true, foldRange: false, shortNotes: false },
    balanced: { sustain: true, noDoubles: true, velocity: false, use88: true, foldRange: false, shortNotes: false },
    easy: { sustain: true, noDoubles: true, velocity: false, use88: false, foldRange: true, shortNotes: true },
  };
  $$('#preset-seg .seg').forEach((seg) => {
    seg.onclick = () => {
      $$('#preset-seg .seg').forEach((s) => s.classList.remove('active'));
      seg.classList.add('active');
      const p = PRESETS[seg.dataset.preset];
      for (const [k, v] of Object.entries(p)) {
        player.setOption(k, v);
        const chip = $(`#option-chips .chip.toggle[data-opt="${k}"]`);
        if (chip) chip.classList.toggle('active', v);
      }
      viz.setRange(p.use88 ? 21 : 36, p.use88 ? 108 : 96);
      stageViz.setRange(p.use88 ? 21 : 36, p.use88 ? 108 : 96);
      log(`preset: ${seg.dataset.preset}`, 'muted');
    };
  });

  // mode segmented (QWERTY / Drums)
  $$('#mode-seg .seg').forEach((seg) => {
    seg.onclick = () => {
      $$('#mode-seg .seg').forEach((s) => s.classList.remove('active'));
      seg.classList.add('active');
      const drums = seg.dataset.mode === 'drums';
      player.setOption('drums', drums);
      log(`mode: ${seg.dataset.mode}`, 'muted');
    };
  });

  // stage
  $('#btn-stage').onclick = () => $('#stage').classList.add('show');
  $('#stage-exit').onclick = () => $('#stage').classList.remove('show');

  // ---------------- queue page ----------------
  function addQueueItem(path, name) {
    const item = { id: 's' + Date.now() + Math.floor(Math.random() * 999), path, name, fav: false, added: Date.now() };
    queue.push(item);
    saveLocal();
    renderQueue();
    buildQueueSelect();
    refreshPracticeSongs();
    return item;
  }
  $('#queue-add').onclick = addFromDialog;
  $('#queue-add-2').onclick = addFromDialog;
  async function addFromDialog() {
    if (!hasBunny) return;
    const files = await window.bunny.openMidiDialog();
    files.forEach((f) => addQueueItem(f.path, f.name));
  }
  $('#queue-clear').onclick = () => { queue = []; saveLocal(); renderQueue(); buildQueueSelect(); refreshPracticeSongs(); };

  function renderQueue() {
    const list = $('#queue-list');
    list.innerHTML = '';
    const filter = $('#queue-filters .chip.active').dataset.filter;
    const shown = queue.filter((q) => (filter === 'all' ? true : q.fav));
    $('#count-all').textContent = queue.length;
    $('#count-fav').textContent = queue.filter((q) => q.fav).length;
    $('#queue-empty').style.display = shown.length ? 'none' : 'block';
    $('#queue-filters').style.display = queue.length ? 'flex' : 'none';
    $('#queue-banner').style.display = queue.length ? 'block' : 'none';
    shown.forEach((q, i) => {
      const row = document.createElement('div');
      row.className = 'q-row' + (q.id === playingId ? ' playing' : '');
      row.innerHTML = `
        <span class="q-handle">⋮⋮</span>
        <span class="q-num">${i + 1}</span>
        ${q.id === playingId ? '<span class="q-icon">◂</span>' : ''}
        <span class="q-name">${escapeHtml(q.name)}</span>
        <div class="q-actions">
          <button class="q-btn play" title="Play">▶</button>
          <button class="q-btn key ${songKeys[q.id] ? 'accent' : ''}" title="Assign a key">${songKeys[q.id] || '⌨'}</button>
          <button class="q-btn fav ${q.fav ? 'accent' : ''}" title="Favorite">★</button>
          <button class="q-btn rm" title="Remove">✕</button>
        </div>`;
      row.querySelector('.play').onclick = () => {
        playingId = q.id;
        loadSongById(q.id).then(() => { player.play(); setPlayIcon(true); markPlayingRow(); });
      };
      row.querySelector('.key').onclick = () => openAssignModal(q.id, q.name);
      row.oncontextmenu = (e) => { e.preventDefault(); openAssignModal(q.id, q.name); };
      row.querySelector('.fav').onclick = () => { q.fav = !q.fav; saveLocal(); renderQueue(); };
      row.querySelector('.rm').onclick = () => {
        queue = queue.filter((x) => x.id !== q.id);
        if (playingId === q.id) playingId = null;
        saveLocal(); renderQueue(); buildQueueSelect(); refreshPracticeSongs();
      };
      list.appendChild(row);
    });
  }
  $$('#queue-filters .chip[data-filter]').forEach((c) => {
    c.onclick = () => {
      $$('#queue-filters .chip[data-filter]').forEach((x) => x.classList.remove('active'));
      c.classList.add('active');
      renderQueue();
    };
  });
  function markPlayingRow() { renderQueue(); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // key-assign modal
  let assignTarget = null;
  function openAssignModal(id, name) {
    assignTarget = id;
    $('#modal-title').textContent = `Assign a key — ${name}`;
    $('#modal').classList.remove('hidden');
    $('#modal-key').textContent = '…';
  }
  $('#modal-cancel').onclick = () => { assignTarget = null; $('#modal').classList.add('hidden'); };
  $('#modal-clear').onclick = () => {
    if (assignTarget) { delete songKeys[assignTarget]; saveLocal(); renderQueue(); applySongKeys(); }
    assignTarget = null;
    $('#modal').classList.add('hidden');
  };
  document.addEventListener('keydown', (e) => {
    if (assignTarget) {
      e.preventDefault();
      const acc = accelFromEvent(e);
      if (acc && acc !== 'Escape') {
        songKeys[assignTarget] = acc;
        saveLocal();
        renderQueue();
        applySongKeys();
        log(`song key: ${acc}`, 'muted');
      }
      assignTarget = null;
      $('#modal').classList.add('hidden');
    }
  });
  function accelFromEvent(e) {
    if (/^F\d{1,2}$/.test(e.key)) return e.key;
    if (e.key.length === 1) return e.key.toUpperCase();
    return null;
  }
  function applySongKeys() {
    if (!hasBunny) return;
    // per-song keys: registered in main as global shortcuts -> broadcast hotkey song:<id>
    const accMap = {};
    for (const [id, acc] of Object.entries(songKeys)) accMap['song:' + id] = acc;
    window.bunny.setSettings({ songKeys: accMap });
  }

  // ---------------- MIDI Hub ----------------
  function renderHub() {
    const list = $('#hub-list');
    list.innerHTML = '';
    const recents = [...queue].reverse().slice(0, 12);
    if (!recents.length) {
      list.innerHTML = '<div class="empty"><div class="empty-ico">◉</div><p>Nothing here yet — open a song or import one by URL.</p></div>';
      return;
    }
    recents.forEach((q) => {
      const card = document.createElement('div');
      card.className = 'hub-card';
      card.innerHTML = `<b>${escapeHtml(q.name)}</b><span>${q.path || 'demo'}</span>
        <div><button class="btn dark">Add to queue</button></div>`;
      card.querySelector('button').onclick = () => { addQueueItem(q.path, q.name); log(`added: ${q.name}`, 'muted'); };
      list.appendChild(card);
    });
  }
  $('#hub-import').onclick = async () => {
    const url = $('#hub-url').value.trim();
    if (!url || !hasBunny) return;
    log(`importing: ${url}`, 'muted');
    const res = await window.bunny.fetchMidi(url);
    if (!res.ok) { log(`import failed: ${res.error}`, 'muted'); return; }
    // save to temp file via read-back: queue stores data in localStorage path marker
    const tmp = addQueueItem(`url:${url}`, res.name);
    saveUrlData(tmp.id, res.data);
    $('#hub-url').value = '';
    renderHub();
    log(`imported: ${res.name}`, 'muted');
  };
  const urlData = {};
  function saveUrlData(id, buf) { urlData[id] = buf; }

  // ---------------- practice page ----------------
  function refreshPracticeSongs() {
    const sel = $('#practice-song');
    sel.innerHTML = '';
    const o = document.createElement('option');
    o.value = 'demo';
    o.textContent = 'Bunny demo.mid';
    sel.appendChild(o);
    queue.forEach((q) => {
      const oo = document.createElement('option');
      oo.value = q.id;
      oo.textContent = q.name;
      sel.appendChild(oo);
    });
  }
  async function loadPracticeSong() {
    const v = $('#practice-song').value;
    if (v === 'demo') player.load(makeDemoSong(), 'Bunny demo.mid');
    else await loadSongById(v);
  }

  // practice piano (DOM)
  function buildPracticePiano() {
    const el = $('#practice-piano');
    el.innerHTML = '';
    const min = 36, max = 96;
    let whites = 0;
    for (let n = min; n <= max; n++) if (window.BK_PIANO._white(n)) whites++;
    const whiteW = 100 / whites;
    let wi = 0;
    for (let n = min; n <= max; n++) {
      const black = !window.BK_PIANO._white(n);
      const ch = KM.noteToKey(n, false);
      if (!black) {
        const k = document.createElement('div');
        k.className = 'pk';
        k.style.left = wi * whiteW + '%';
        k.style.width = whiteW + '%';
        k.style.position = 'absolute';
        k.style.bottom = '0';
        k.style.top = '0';
        k.dataset.note = n;
        if (ch) k.innerHTML = `<span class="pk-label">${ch}</span>`;
        el.appendChild(k);
        wi++;
      } else {
        const k = document.createElement('div');
        k.className = 'pkb';
        k.style.left = (wi * whiteW - whiteW * 0.3) + '%';
        k.style.width = whiteW * 0.6 + '%';
        k.dataset.note = n;
        if (ch) k.innerHTML = `<span class="pk-label">${ch}</span>`;
        el.appendChild(k);
      }
    }
    el.querySelectorAll('.pk, .pkb').forEach((k) => {
      const n = parseInt(k.dataset.note, 10);
      k.addEventListener('mousedown', () => {
        practicePress(n);
        setTimeout(() => practiceRelease(n), 350);
      });
    });
  }

  function practicePress(n) {
    const k = $(`#practice-piano [data-note="${n}"]`);
    if (k) k.classList.add('down');
    practiceViz.press(n);
    if (practiceMode === 'wait' && waitState) stepCheck(n);
  }
  function practiceRelease(n) {
    const k = $(`#practice-piano [data-note="${n}"]`);
    if (k) k.classList.remove('down');
    practiceViz.release(n);
  }

  let practiceMode = 'wait';
  let waitState = null;
  let previewMode = false;

  $$('#practice-mode-seg .seg').forEach((s) => {
    s.onclick = () => {
      $$('#practice-mode-seg .seg').forEach((x) => x.classList.remove('active'));
      s.classList.add('active');
      practiceMode = s.dataset.pmode;
      $('#practice-play').innerHTML = practiceMode === 'free' ? '▶ Play (preview)' : '▶ Start';
      if (practiceMode === 'wait') resetWait();
    };
  });
  $$('.segmented .seg[data-hands]').forEach((s) => {
    s.onclick = () => {
      $$('.segmented .seg[data-hands]').forEach((x) => x.classList.remove('active'));
      s.classList.add('active');
      player.setOption('hands', s.dataset.hands);
    };
  });

  function resetWait() {
    waitState = { idx: 0, score: 0, streak: 0 };
    updateHud();
    judge('');
    updateWaitViz();
  }
  function updateHud() {
    if (!waitState) return;
    $('#hud-score').textContent = waitState.score;
    $('#hud-streak').textContent = waitState.streak;
    $('#hud-combo').textContent = '×' + (1 + Math.floor(waitState.streak / 10));
  }
  function judge(text) {
    const el = $('#hud-judge');
    el.textContent = text || ' ';
  }

  $('#practice-play').onclick = async () => {
    await loadPracticeSong();
    if (practiceMode === 'wait') {
      resetWait();
      player.pause();
      judge('READY');
      log('practice: wait mode — press the right key to advance', 'muted');
    } else {
      if (previewMode) { player.pause(); previewMode = false; setPlayIcon(false); }
      else { player.play(); previewMode = true; setPlayIcon(true); }
      $('#practice-play').innerHTML = previewMode ? '⏸ Stop preview' : '▶ Play (preview)';
    }
  };
  $('#practice-reset').onclick = () => { resetWait(); player.stop(); setPlayIcon(false); };

  // physical keyboard -> practice piano (QWERTY map)
  const BASE_TO_NOTES = {};
  (function buildBaseToNotes() {
    for (const [note, ch] of Object.entries(KM.KEY61)) {
      const b = KM.baseOf(ch);
      (BASE_TO_NOTES[b] = BASE_TO_NOTES[b] || []).push(parseInt(note, 10));
    }
  })();
  function noteForKey(char) {
    const b = char.length === 1 ? char.toLowerCase() : char;
    const list = BASE_TO_NOTES[b];
    if (!list) return null;
    const shifted = char.length === 1 && char >= 'A' && char <= 'Z';
    const candidates = list.filter((n) => {
      const ch = KM.noteToKey(n, false);
      return shifted ? (ch >= 'A' && ch <= 'Z') : (ch === b);
    });
    const pick = (candidates.length ? candidates : list)[0];
    return pick !== undefined ? pick : null;
  }

  document.addEventListener('keydown', (e) => {
    if (assignTarget || e.repeat) return;
    if (!$('#page-practice').classList.contains('active')) return;
    if (e.key === ' ') e.preventDefault();
    const note = noteForKey(e.key);
    if (note === null) return;
    practicePress(note);
  });
  document.addEventListener('keyup', (e) => {
    if (!$('#page-practice').classList.contains('active')) return;
    const note = noteForKey(e.key);
    if (note === null) return;
    practiceRelease(note);
  });

  function stepCheck(note) {
    if (!waitState || !player.song) return;
    const notes = player.notes;
    if (waitState.idx >= notes.length) { judge('CLEAR!'); return; }
    const cur = notes[waitState.idx];
    const group = [cur];
    for (let i = waitState.idx + 1; i < notes.length; i++) {
      if (Math.abs(notes[i].on - cur.on) < 0.04 && notes[i].note !== cur.note) group.push(notes[i]);
      else break;
    }
    const hit = group.find((n) => n.note === note);
    if (hit) {
      waitState.score += 100 * (1 + Math.floor(waitState.streak / 10));
      waitState.streak++;
      judge('PERFECT');
      waitState.idx += group.length;
      updateHud();
      if (waitState.idx >= notes.length) judge('CLEAR!');
    } else {
      waitState.streak = 0;
      waitState.score = Math.max(0, waitState.score - 10);
      judge('MISS');
      updateHud();
    }
    updateWaitViz();
  }

  function updateWaitViz() {
    if (!waitState || !player.song) return;
    const notes = player.notes;
    if (waitState.idx < notes.length) {
      const t = notes[waitState.idx].on;
      const windowN = notes.filter((n) => n.on >= t && n.on <= t + 2.6);
      practiceViz.setFall(windowN.map((n) => ({ n: n.note, on: n.on, off: n.off })));
      practiceViz.state.frozenAt = t;
    } else {
      practiceViz.setFall([]);
      practiceViz.state.frozenAt = null;
    }
  }

  function practiceTick() {
    const pv = $('#practice-viz');
    if (!pv.closest('.page').classList.contains('active')) return;
    if (practiceMode === 'free' && previewMode && player.playing) {
      const pos = player.cursor;
      practiceViz.setFall(player.notesAt(pos, 2.6).map((n) => ({ n: n.note, on: n.on, off: n.off })));
      practiceViz.state.frozenAt = null;
      practiceViz.draw(pos);
    } else if (practiceMode === 'wait' && waitState && player.song) {
      practiceViz.draw(-2.6);
    } else {
      practiceViz.setFall([]);
      practiceViz.state.frozenAt = null;
      practiceViz.draw(-2.6);
    }
  }

  // ---------------- drums page ----------------
  const drumPads = [
    [35, 'Kick'], [36, 'Kick 2'], [38, 'Snare'], [40, 'Snare 2'], [37, 'Side stick'],
    [42, 'Closed hat'], [44, 'Pedal hat'], [46, 'Open hat'],
    [48, 'Tom hi-mid'], [50, 'Tom high'], [45, 'Low tom'], [47, 'Low-mid tom'],
    [49, 'Crash right'], [55, 'Crash left'], [57, 'Splash'], [52, 'China'],
    [51, 'Ride'], [53, 'Ride bell'], [39, 'Cowbell'],
  ];
  function buildDrumPads() {
    const el = $('#drum-pads');
    el.innerHTML = '';
    drumPads.forEach(([note, name]) => {
      const key = KM.DRUM_NOTE_TO_KEY[note];
      const pad = document.createElement('div');
      pad.className = 'pad';
      pad.dataset.note = note;
      pad.innerHTML = `<span class="pad-name">${name}</span><span class="pad-note">GM ${note}</span><span class="pad-key">${key}</span>`;
      pad.onclick = () => hitDrum(note, 110, true);
      el.appendChild(pad);
    });
  }
  function hitDrum(note, vel, local) {
    const pad = $(`.pad[data-note="${note}"]`);
    if (pad) {
      pad.classList.add('hit');
      setTimeout(() => pad.classList.remove('hit'), 90);
    }
    if (local && hasBunny) {
      const key = KM.DRUM_NOTE_TO_KEY[note];
      if (key) {
        window.bunny.keyDown(key);
        setTimeout(() => window.bunny.keyUp(key), 45);
      }
    }
    drumLog(`hit: ${KM.DRUM_NOTES[note] || note} → key ${KM.DRUM_NOTE_TO_KEY[note] || '?'}`);
  }
  player.onPadHit = (n) => {
    if (player.options.drums && $('#page-drums').classList.contains('active')) hitDrum(n, 110, false);
  };

  // drum midi player (worker-pumped)
  const drumSrc = 'let id=null;onmessage=e=>{if(e.data==="start"){if(id===null)id=setInterval(()=>postMessage(1),10);}else{if(id!==null){clearInterval(id);id=null;}}};';
  const drumWorker = new Worker(URL.createObjectURL(new Blob([drumSrc], { type: 'application/javascript' })));
  let drumState = null;
  drumWorker.onmessage = drumPump;

  $('#drum-open').onclick = async () => {
    if (!hasBunny) { drumLog('Browser preview: demo only'); return; }
    const files = await window.bunny.openMidiDialog();
    if (!files.length) return;
    const res = await window.bunny.readMidi(files[0].path);
    if (!res.ok) { drumLog('read failed'); return; }
    const parsed = window.BK_MIDI.parse(res.data);
    const dn = parsed.notes.filter((n) => n.ch === 9);
    if (!dn.length) {
      drumLog('No channel-10 drums in this file — nothing to play');
      return;
    }
    drumState = { notes: dn.sort((a, b) => a.on - b.on), i: 0, startReal: performance.now(), startSong: 0, playing: true, pos: 0 };
    drumWorker.postMessage('start');
    drumLog(`${dn.length} drum hits from ${res.name}`);
    $('#drum-ico').innerHTML = '&#10074;&#10074;';
  };
  $('#drum-play').onclick = () => {
    if (!drumState) return;
    if (drumState.playing) {
      drumState.playing = false;
      drumWorker.postMessage('stop');
      if (hasBunny) window.bunny.panic();
      $('#drum-ico').innerHTML = '&#9654;';
      drumLog('stopped');
    } else {
      drumState.playing = true;
      drumState.startReal = performance.now();
      drumState.startSong = drumState.pos || 0;
      drumWorker.postMessage('start');
      $('#drum-ico').innerHTML = '&#10074;&#10074;';
    }
  };
  $('#drum-console-clear').onclick = () => { $('#drum-console').innerHTML = ''; };
  $('[data-opt="drumLoop"]').onclick = (e) => e.currentTarget.classList.toggle('active');

  function drumPump() {
    if (!drumState || !drumState.playing) return;
    const t = drumState.startSong + (performance.now() - drumState.startReal) / 1000;
    while (drumState.i < drumState.notes.length && drumState.notes[drumState.i].on <= t) {
      const n = drumState.notes[drumState.i++];
      hitDrum(n.note, n.vel, true);
    }
    drumState.pos = t;
    if (drumState.i >= drumState.notes.length) {
      if ($('[data-opt="drumLoop"]').classList.contains('active')) {
        drumState.i = 0;
        drumState.startReal = performance.now();
        drumState.startSong = 0;
      } else {
        drumState.playing = false;
        drumWorker.postMessage('stop');
        $('#drum-ico').innerHTML = '&#9654;';
        if (hasBunny) window.bunny.panic();
        drumLog('done');
      }
    }
  }

  // ---------------- keys page ----------------
  function buildQwertyBoard() {
    const el = $('#qwerty-board');
    if (el.children.length) return;
    KM.QWERTY_ROWS.forEach((chars) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'kb-row';
      chars.forEach((c) => {
        let note = null;
        let shifted = false;
        for (const [n, ch] of Object.entries(KM.KEY61)) {
          if (KM.baseOf(ch) === c) { note = parseInt(n, 10); shifted = ch !== c; break; }
        }
        const k = document.createElement('div');
        k.className = 'kb-key' + (shifted ? ' shift' : '');
        k.dataset.base = c;
        if (note !== null) {
          const ch = KM.noteToKey(note, false);
          const label = shifted ? (KM.noteToKey(note + 1, false) || c.toUpperCase()) : c.toUpperCase();
          k.innerHTML = `<span class="k">${label}</span><span class="n">${note}${shifted ? '/' + (note + 1) : ''}</span>`;
        } else {
          k.innerHTML = `<span class="k">${c.toUpperCase()}</span>`;
        }
        rowEl.appendChild(k);
      });
      el.appendChild(rowEl);
    });
  }

  function flashKey(base, down) {
    const el = $(`.kb-key[data-base="${base}"]`);
    if (el) el.classList.toggle('down', down);
  }

  // ---------------- configs ----------------
  const THEMES = [
    { id: 'bunny', name: 'Bunny Lime', tag: 'DEFAULT', dot: '#b6f23e', accent: '#b6f23e', grad: 'linear-gradient(135deg,#101408,#1e2b0c)' },
    { id: 'deep', name: 'Deep water', tag: '', dot: '#4da3f2', accent: '#4da3f2', grad: 'linear-gradient(135deg,#071120,#0c2a4a)' },
    { id: 'ember', name: 'Ember room', tag: '', dot: '#f2764d', accent: '#f2764d', grad: 'linear-gradient(135deg,#1a0e07,#3a1a0a)' },
    { id: 'late', name: 'Late set', tag: '', dot: '#a86df2', accent: '#a86df2', grad: 'linear-gradient(135deg,#120a1f,#2a1642)' },
    { id: 'rose', name: 'Soft rose', tag: '', dot: '#f26daa', accent: '#f26daa', grad: 'linear-gradient(135deg,#1f0a14,#40142a)' },
    { id: 'mint', name: 'Bunny Mint', tag: '', dot: '#3ef2a0', accent: '#3ef2a0', grad: 'linear-gradient(135deg,#071710,#0d3226)' },
  ];
  function buildConfigs() {
    const grid = $('#cfg-grid');
    grid.innerHTML = '';
    const active = localStorage.getItem('bk.theme') || 'bunny';
    THEMES.forEach((t) => {
      const card = document.createElement('div');
      card.className = 'cfg-card' + (t.id === active ? ' active' : '');
      card.style.background = t.grad;
      card.innerHTML = `
        ${t.tag ? `<span class="cfg-tag">${t.tag}</span>` : ''}
        <span class="cfg-dot" style="background:${t.dot}"></span>
        <b>${t.name}</b>
        <span>BunnyKeys theme</span>`;
      card.onclick = () => applyTheme(t.id);
      grid.appendChild(card);
    });
  }
  function applyTheme(id) {
    const t = THEMES.find((x) => x.id === id);
    if (!t) return;
    document.documentElement.style.setProperty('--accent', t.accent);
    document.documentElement.style.setProperty('--accent-soft', hexToSoft(t.accent));
    document.documentElement.style.setProperty('--accent-border', hexToBorder(t.accent));
    viz.state.accent = t.accent;
    viz.state.accentDim = t.accent.startsWith('#') ? hexToDim(t.accent) : viz.state.accentDim;
    stageViz.state.accent = t.accent;
    stageViz.state.accentDim = viz.state.accentDim;
    practiceViz.state.accent = t.accent;
    practiceViz.state.accentDim = viz.state.accentDim;
    localStorage.setItem('bk.theme', id);
    buildConfigs();
    log(`theme: ${t.name}`, 'muted');
  }
  function hexToSoft(hex) {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},0.14)`;
  }
  function hexToBorder(hex) {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},0.45)`;
  }
  function hexToDim(hex) {
    const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},0.85)`;
  }
  $('#cfg-save').onclick = () => {
    const name = $('#cfg-name').value.trim();
    if (name) {
      log(`Config "${name}" saved locally`, 'muted');
      $('#cfg-name').value = '';
    }
  };

  // ---------------- settings ----------------
  function renderSettings() {
    const rows = $('#hotkey-rows');
    rows.innerHTML = '';
    const labels = { play: 'Play / Pause', pause: 'Pause', stop: 'Stop', speedup: 'Speed up', slowdown: 'Slow down', panic: 'Panic (release all)', mini: 'Mini player' };
    Object.entries(labels).forEach(([k, label]) => {
      const row = document.createElement('div');
      row.className = 'row';
      const code = (settings.hotkeys && settings.hotkeys[k]) || KM.DEFAULT_HOTKEYS[k];
      row.innerHTML = `<span>${label}</span><button class="hotkey-code" data-hk="${k}">${code}</button>`;
      row.querySelector('button').onclick = () => rebindHotkey(k, row.querySelector('button'));
      rows.appendChild(row);
    });
    if (hasBunny) {
      window.bunny.appInfo().then((info) => {
        $('#set-backend').textContent = info.backend;
        $('#set-platform').textContent = info.platform;
        $('#set-version').textContent = 'v' + info.version;
        $('#ver-label').textContent = 'v' + info.version;
        $('#backend-hint').textContent =
          info.platform === 'linux'
            ? 'Linux sends keys through xdotool — install it with: sudo apt install xdotool'
            : info.platform === 'darwin'
              ? 'macOS needs Accessibility permission for BunnyKeys (System Settings → Privacy & Security → Accessibility).'
              : 'Windows sends keys through user32 SendInput — works with games directly.';
      });
    } else {
      $('#set-backend').textContent = 'browser preview';
      $('#set-platform').textContent = 'web';
      $('#set-version').textContent = 'v1.0.0';
    }
  }
  function rebindHotkey(key, btn) {
    btn.textContent = 'press…';
    const handler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const acc = accelFromEvent(e);
      if (acc) {
        settings.hotkeys[key] = acc;
        if (hasBunny) window.bunny.setSettings({ hotkeys: settings.hotkeys });
        saveLocal();
      }
      btn.textContent = settings.hotkeys[key];
      document.removeEventListener('keydown', handler, true);
    };
    document.addEventListener('keydown', handler, true);
  }
  $$('#page-settings .chip.toggle[data-set]').forEach((chip) => {
    chip.onclick = () => {
      const k = chip.dataset.set;
      settings[k] = !settings[k];
      chip.classList.toggle('active', settings[k]);
      if (hasBunny) window.bunny.setSettings({ [k]: settings[k] });
      saveLocal();
    };
  });
  $('#about-link').onclick = (e) => {
    e.preventDefault();
    if (hasBunny) window.bunny.openExternal('https://github.com/NotHammer043/nanoMIDIPlayer');
  };

  // ---------------- events from main ----------------
  if (hasBunny) {
    window.bunny.on('hotkey', (action) => {
      if (action === 'play') playToggle();
      else if (action === 'pause') { if (player.playing) playToggle(); }
      else if (action === 'stop') $('#btn-stop').onclick();
      else if (action === 'speedup') setSpeed(player.speed + 0.1);
      else if (action === 'slowdown') setSpeed(player.speed - 0.1);
      else if (action === 'panic') { player._releaseAllOwned(); log('panic — released everything', 'muted'); }
      else if (typeof action === 'string' && action.startsWith('song:')) {
        const id = action.slice(5);
        playingId = id;
        loadSongById(id).then(() => { player.play(); setPlayIcon(true); markPlayingRow(); });
      }
    });
    window.bunny.on('mini:command', ({ cmd, value }) => {
      if (cmd === 'play') playToggle();
      else if (cmd === 'stop') $('#btn-stop').onclick();
      else if (cmd === 'prev') playQueueStep(-1);
      else if (cmd === 'next') playQueueStep(1);
      else if (cmd === 'speedup') setSpeed(player.speed + 0.1);
      else if (cmd === 'slowdown') setSpeed(player.speed - 0.1);
      else if (cmd === 'seek') player.seek(value);
    });
    window.bunny.on('settings:changed', (s) => {
      settings = Object.assign(settings, s);
      settings.hotkeys = Object.assign({}, KM.DEFAULT_HOTKEYS, s.hotkeys);
      renderSettings();
    });
    window.bunny.appInfo().then((info) => {
      $('#ver-label').textContent = 'v' + info.version;
    });
  }

  // ---------------- demo song (original, composed for BunnyKeys) ----------------
  function makeDemoSong() {
    const notes = [];
    const sus = [];
    const add = (note, on, off, vel, ch, track) => notes.push({ note, on, off, vel: vel || 90, ch: ch || 0, track: track || 0 });
    const q = 0.5;
    const mel = [
      [72, 76, 79, 76, 72, 74, 76, 0],
      [77, 76, 74, 72, 71, 67, 0, 0],
      [72, 76, 79, 81, 79, 76, 74, 0],
      [72, 71, 67, 72, 0, 0, 0, 0],
    ];
    const bass = [
      [36, 43], [38, 45], [41, 48], [43, 50],
      [36, 43], [40, 47], [41, 48], [43, 47],
    ];
    let t = 0;
    for (let bar = 0; bar < 8; bar++) {
      const line = mel[bar % 4];
      for (let i = 0; i < 8; i++) {
        const n = line[i];
        if (n) add(n, t, t + q * 0.85, 96, 0, 0);
        t += q / 2;
      }
    }
    t = 0;
    for (let bar = 0; bar < 8; bar++) {
      const pair = bass[bar % 8];
      add(pair[0], t, t + q * 1.8, 80, 0, 1);
      add(pair[1], t + q * 2, t + q * 3.8, 76, 0, 1);
      for (let b = 0; b < 4; b++) {
        const bt = t + b * q;
        add(35, bt, bt + 0.1, 100, 9, 2);
        if (b % 2 === 1) add(38, bt, bt + 0.1, 95, 9, 2);
        add(42, bt + q / 2, bt + q / 2 + 0.05, 70, 9, 2);
      }
      t += q * 4;
    }
    let dur = 0;
    for (const n of notes) dur = Math.max(dur, n.off);
    return { name: 'Bunny demo.mid', duration: dur, notes, sustain: sus, trackCount: 3 };
  }

  // expose for tests
  window.BK_APP = { makeDemoSong, player, setSpeed, playToggle };

  // ---------------- boot ----------------
  boot();
  buildPracticePiano();
  buildDrumPads();
  buildConfigs();
  renderQueue();
  buildQueueSelect();
  renderSettings();
  renderHub();
  log('BunnyKeys ready. Open a song, click into your game, press play.', 'muted');
})();
