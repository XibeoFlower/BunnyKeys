// BunnyKeys - mini player logic
(function () {
  const hasBunny = !!window.bunny;
  const $ = (s) => document.querySelector(s);
  let state = { title: '', playing: false, pos: 0, dur: 0, speed: 1, upNext: '' };

  // waveform bars (decorative, reacts to progress)
  const wave = $('#m-wave');
  const BARS = 26;
  for (let i = 0; i < BARS; i++) {
    const b = document.createElement('i');
    b.style.height = (3 + Math.abs(Math.sin(i * 0.9)) * 13) + 'px';
    wave.appendChild(b);
  }
  const bars = Array.from(wave.children);

  function fmt(t) {
    t = Math.max(0, t || 0);
    const m = Math.floor(t / 60), s = Math.floor(t % 60);
    return m + ':' + String(s).padStart(2, '0');
  }

  function render() {
    $('#m-title').textContent = state.title || 'BunnyKeys';
    $('#m-next').textContent = 'up next: ' + (state.upNext || '—');
    $('#m-play').innerHTML = state.playing ? '&#10074;&#10074;' : '&#9654;';
    const pct = state.dur ? (state.pos / state.dur) * 100 : 0;
    $('#m-fill').style.width = pct + '%';
    $('#m-cur').textContent = fmt(state.pos);
    $('#m-total').textContent = fmt(state.dur);
    $('#m-speed').textContent = (state.speed || 1).toFixed(1) + '×';
    const hotCount = Math.round((pct / 100) * BARS);
    bars.forEach((b, i) => b.classList.toggle('hot', i < hotCount));
  }

  $('#m-play').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'play' });
  $('#m-stop').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'stop' });
  $('#m-prev').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'prev' });
  $('#m-next').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'next' });
  $('#m-fast').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'speedup' });
  $('#m-slow').onclick = () => hasBunny && window.bunny.updateState({ __cmd: 'slowdown' });
  $('#m-panic').onclick = () => hasBunny && window.bunny.panic();
  $('#m-open').onclick = () => hasBunny && window.bunny.mainOpen();
  $('#m-close').onclick = () => hasBunny && window.bunny.miniClose();

  $('#m-progress').addEventListener('mousedown', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const p = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    hasBunny && window.bunny.updateState({ __cmd: 'seek', value: p * state.dur });
  });

  if (hasBunny) {
    window.bunny.on('state:changed', (st) => { Object.assign(state, st || {}); render(); });
    window.bunny.getState().then((st) => { Object.assign(state, st || {}); render(); });
  }
  render();
})();
