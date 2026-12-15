// BunnyKeys - piano visualization (canvas): falling notes + keyboard
window.BK_PIANO = (function () {
  const KM = window.BK_KEYMAP;
  const WHITE_PATTERN = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0]; // C D E F G A B

  function makeViz(canvas, opts) {
    const ctx2d = canvas.getContext('2d');
    const state = {
      min: 36, max: 96,
      pressed: new Map(),
      fallNotes: [],
      lookSec: 2.6,
      showLabels: true,
      accent: '#b6f23e',
      accentDim: 'rgba(182, 242, 62, 0.85)',
      frozenAt: null,       // practice wait-mode: freeze falling notes at t
      judgeLine: true,
    };
    Object.assign(state, opts || {});

    let whiteCount = 0;
    function whiteIndexFrom(from, n) {
      let c = 0;
      for (let x = from; x < n; x++) if (WHITE_PATTERN[x % 12] === 1) c++;
      return c;
    }
    function recount() {
      whiteCount = whiteIndexFrom(state.min, state.max + 1);
    }
    recount();

    function setRange(min, max) {
      state.min = min;
      state.max = max;
      recount();
    }

    function resizeIfNeeded() {
      const dpr = window.devicePixelRatio || 1;
      const r = canvas.getBoundingClientRect();
      if (r.width && Math.floor(r.width * dpr) !== canvas.width) {
        canvas.width = Math.floor(r.width * dpr);
        canvas.height = Math.floor(r.height * dpr);
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }

    function drawKeyboard(kbH, y0) {
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.width / dpr;
      const ww = W / whiteCount;
      let wi = 0;
      const blacks = [];
      for (let n = state.min; n <= state.max; n++) {
        if (WHITE_PATTERN[n % 12] === 1) {
          const x = wi * ww;
          ctx2d.fillStyle = state.pressed.has(n) ? state.accent : '#f2f2ee';
          ctx2d.fillRect(x, y0 + 1, ww - 1, kbH - 2);
          if (state.showLabels) {
            const ch = KM.noteToKey(n, state.min === 21);
            if (ch) {
              ctx2d.fillStyle = state.pressed.has(n) ? '#101503' : '#8b8b85';
              ctx2d.font = `700 ${Math.min(11, Math.max(7, ww * 0.5))}px system-ui`;
              ctx2d.textAlign = 'center';
              ctx2d.fillText(ch, x + ww / 2, y0 + kbH - 7);
            }
          }
          wi++;
        } else {
          const bx = wi * ww - ww * 0.28;
          blacks.push({ n, x: bx, w: ww * 0.56 });
        }
      }
      for (const b of blacks) {
        ctx2d.fillStyle = state.pressed.has(b.n) ? '#9dcf2e' : '#131316';
        ctx2d.fillRect(b.x, y0 + 1, b.w, kbH * 0.62);
        if (state.showLabels) {
          const ch = KM.noteToKey(b.n, state.min === 21);
          if (ch) {
            ctx2d.fillStyle = state.pressed.has(b.n) ? '#101503' : '#77777e';
            ctx2d.font = `700 ${Math.min(9, Math.max(6, b.w * 0.45))}px system-ui`;
            ctx2d.textAlign = 'center';
            ctx2d.fillText(ch, b.x + b.w / 2, y0 + kbH * 0.62 - 5);
          }
        }
      }
      return ww;
    }

    function roundRect(c, x, y, w, h, r) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.arcTo(x + w, y, x + w, y + h, r);
      c.arcTo(x + w, y + h, x, y + h, r);
      c.arcTo(x, y + h, x, y, r);
      c.arcTo(x, y, x + w, y, r);
      c.closePath();
    }

    function draw(pos) {
      resizeIfNeeded();
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.width / dpr;
      const H = canvas.height / dpr;
      const kbH = Math.min(120, Math.max(70, H * 0.3));
      const y0 = H - kbH;
      ctx2d.clearRect(0, 0, W, H);

      const grad = ctx2d.createLinearGradient(0, 0, 0, y0);
      grad.addColorStop(0, '#0b0b0e');
      grad.addColorStop(1, '#15151a');
      ctx2d.fillStyle = grad;
      ctx2d.fillRect(0, 0, W, y0);

      drawKeyboard(kbH, y0);

      // falling notes
      const drawPos = state.frozenAt !== null ? state.frozenAt : pos;
      const ww = W / whiteCount;
      for (const fn of state.fallNotes) {
        const n = fn.note !== undefined ? fn.note : fn.n;
        if (n < state.min || n > state.max) continue;
        let x0, w0;
        if (WHITE_PATTERN[n % 12] === 1) {
          const wi2 = whiteIndexFrom(state.min, n);
          x0 = wi2 * ww + 0.5;
          w0 = ww - 1.5;
        } else {
          const wi2 = whiteIndexFrom(state.min, n);
          x0 = wi2 * ww - ww * 0.22;
          w0 = ww * 0.44;
        }
        const yOn = y0 - ((drawPos + state.lookSec) - fn.on) / state.lookSec * y0;
        const yOff = y0 - ((drawPos + state.lookSec) - fn.off) / state.lookSec * y0;
        const top = Math.min(yOn, yOff);
        const h = Math.max(4, Math.abs(yOff - yOn));
        if (yOff < -4 || top > y0) continue;
        ctx2d.fillStyle = state.accentDim;
        const clippedTop = Math.max(2, top);
        const clippedH = Math.min(h, y0 - clippedTop);
        if (clippedH > 2) {
          roundRect(ctx2d, x0, clippedTop, Math.max(3, w0), clippedH, 3);
          ctx2d.fill();
        }
      }

      if (state.judgeLine) {
        ctx2d.fillStyle = 'rgba(182, 242, 62, 0.85)';
        ctx2d.fillRect(0, y0, W, 2);
      }
    }

    function press(note) {
      state.pressed.set(note, (state.pressed.get(note) || 0) + 1);
    }
    function release(note) {
      const c = (state.pressed.get(note) || 1) - 1;
      if (c <= 0) state.pressed.delete(note);
      else state.pressed.set(note, c);
    }
    function setFall(notes) { state.fallNotes = notes; }
    function clearPressed() { state.pressed.clear(); }

    return { draw, press, release, setFall, clearPressed, setRange, state };
  }

  return { makeViz, _white: (n) => WHITE_PATTERN[n % 12] === 1 };
})();
